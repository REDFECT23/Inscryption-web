// Game engine: builds a battle, handles player actions and runs a full turn
// as a generator of events. The UI animates those events; tests drain them.
import { BATTLES, HAND_MAX } from './data.js';
import { LANES, makeCard, attackPhase, queueTick, drain, simulateRound } from './rules.js';
import { planQueues } from './ai.js';

export { LANES, drain, simulateRound };

export function shuffle(list, rng = Math.random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function emptyRow() {
  return new Array(LANES).fill(null);
}

function aiDraw(state, rng = Math.random) {
  const ai = state.ai;
  if (ai.hand.length >= ai.handMax) return null;
  if (ai.deck.length === 0) {
    if (ai.discard.length === 0) return null;
    ai.deck = shuffle(ai.discard, rng);
    ai.discard = [];
  }
  const card = makeCard(ai.deck.shift(), 'opp');
  ai.hand.push(card);
  return card;
}

// New battle. `deck` is a list of card ids (duplicates allowed).
export function createBattle({ battleIndex, deck, rng = Math.random }) {
  const cfg = BATTLES[battleIndex];
  if (!cfg) throw new Error('Unknown battle ' + battleIndex);
  const state = {
    battleIndex,
    title: cfg.title,
    phase: 'draw',
    result: null,
    turn: 1,
    board: { player: emptyRow(), opp: emptyRow() },
    queue: emptyRow(),
    scale: { player: 0, opp: 0 },
    hand: [],
    deck: shuffle(deck, rng),
    discard: [],
    ai: {
      hand: [], deck: shuffle(cfg.roster, rng), discard: [],
      ritual: cfg.ritualStart, ritualStart: cfg.ritualStart, ritualGain: cfg.ritualGain,
      ritualMax: cfg.ritualMax, handStart: cfg.aiHandStart, handMax: cfg.aiHandMax,
      threatTier: cfg.threatTier, turnCount: 0,
    },
    stats: { played: 0, sacrificed: 0, turns: 0 },
  };
  for (let i = 0; i < cfg.aiHandStart; i++) aiDraw(state, rng);
  state.ai.ritual = cfg.ritualStart;
  planQueues(state);
  return state;
}

// Draw a card from the main deck (reshuffling the discard pile when empty).
export function drawFromDeck(state, rng = Math.random) {
  if (state.deck.length === 0) {
    if (state.discard.length === 0) return null;
    state.deck = shuffle(state.discard, rng);
    state.discard = [];
  }
  return makeCard(state.deck.shift(), 'player');
}

// Draw phase: kind = 'main' | 'squirrel'. Ends the draw phase.
export function* drawCard(state, kind, rng = Math.random) {
  if (state.phase !== 'draw') return null;
  const card = kind === 'squirrel' ? makeCard('squirrel', 'player') : drawFromDeck(state, rng);
  if (!card) return null;
  state.hand.push(card);
  state.phase = 'play';
  yield { type: 'draw', kind, card };
  return card;
}

// Can the card at handIndex be played at all (ignoring sacrifices)?
export function canAfford(state, handIndex) {
  const card = state.hand[handIndex];
  if (!card) return false;
  return state.hand.length > 0;
}

// Play a card from hand to `lane`, sacrificing the creatures with uids `sacUids`.
// Returns true (as generator return value) if the play was legal.
export function* playCard(state, handIndex, lane, sacUids = []) {
  if (state.phase !== 'play') return false;
  const card = state.hand[handIndex];
  if (!card || lane < 0 || lane >= LANES) return false;
  if (state.board.player[lane]) return false;

  const sacs = [...new Set(sacUids)];
  if (sacs.length !== card.blood) return false;
  const lanes = [];
  for (const uid of sacs) {
    const l = state.board.player.findIndex((c) => c && c.uid === uid);
    if (l < 0) return false;
    lanes.push(l);
  }

  state.hand.splice(handIndex, 1);

  for (const l of lanes) {
    const victim = state.board.player[l];
    yield { type: 'sacrifice', side: 'player', lane: l, uid: victim.uid, name: victim.name, token: victim.token };
    state.board.player[l] = null;
    if (!victim.token) state.discard.push(victim.id);
    state.stats.sacrificed++;
  }

  card.justPlayed = false;
  state.board.player[lane] = card;
  state.stats.played++;
  yield { type: 'place', side: 'player', lane, uid: card.uid, name: card.name };
  return true;
}

function* finish(state, result) {
  state.result = result;
  state.phase = 'over';
  yield { type: result, scale: { ...state.scale } };
}

// Full turn after the bell: player attacks -> queue enters -> AI attacks ->
// AI plans -> new draw phase. Yields events for the UI.
export function* runTurn(state, rng = Math.random) {
  if (state.phase !== 'play') return;
  state.phase = 'busy';
  yield { type: 'bell' };

  // 1. Player's creatures attack.
  yield* attackPhase(state, 'player');
  if (state.scale.player >= 5 || state.scale.opp >= 5) {
    yield* finish(state, state.scale.player >= 5 ? 'win' : 'lose');
    return;
  }

  // 2. Queue timers tick down, ready cards enter the board (they cannot attack yet).
  yield* queueTick(state);

  // 3. Opponent's creatures attack.
  yield* attackPhase(state, 'opp');
  if (state.scale.player >= 5 || state.scale.opp >= 5) {
    yield* finish(state, state.scale.player >= 5 ? 'win' : 'lose');
    return;
  }
  for (let i = 0; i < LANES; i++) {
    const c = state.board.opp[i];
    if (c) c.justPlayed = false;
  }

  // 4. Opponent draws, gains blood and queues new cards (AI thinks here).
  state.ai.turnCount++;
  const drawn = aiDraw(state, rng);
  state.ai.ritual = Math.min(state.ai.ritualMax, state.ai.ritual + state.ai.ritualGain);
  yield { type: 'aiThink', ritual: state.ai.ritual, drawn: drawn ? drawn.name : null };
  const queued = planQueues(state);
  if (queued.length) yield { type: 'aiQueue', items: queued };

  // 5. Next player turn.
  state.turn++;
  state.stats.turns++;
  state.phase = state.hand.length >= HAND_MAX ? 'play' : 'draw';
  yield { type: 'drawPhase', turn: state.turn, skipped: state.phase === 'play' };
}
