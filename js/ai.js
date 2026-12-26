// Opponent AI: it does not cheat (it never looks at the player's hand or deck).
// For every card in its hand and every free queue lane it asks a simulated
// question: "If I queue this card here, how will the next three turns look?"
// Each turn of the simulation is played out with the real rules; the player is
// modelled by a typical threat for the current battle that picks its own best
// lane. The AI keeps the line with the best score, card by card, while its
// blood budget allows. It can also decide to save blood for a bigger card.
import { LANES, cloneState, simulateRound, makeCard, hasSigil, directDamage } from './rules.js';

const W = {
  scale: 150,        // per point of scale difference
  closeWin: 95,      // extra tension near 5
  atk: 18, hp: 10,
  flying: 14, sharp: 9, venom: 16, split: 5, tristrike: 16,
  direct: 30,        // per point of direct damage potential
  queueWeight: 0.92,
  handWeight: 0.72,
};

// Typical player creatures per battle tier (the AI's expectation, not the real deck).
const THREATS = {
  1: ['stoat', 'opossum'],
  2: ['wolf', 'stoat', 'sparrow'],
  3: ['wolf', 'raven', 'mantis', 'fieldmice'],
  4: ['wolf', 'raven', 'porcupine', 'adder'],
  5: ['direwolf', 'raven', 'adder', 'mantisgod'],
};

const TERMINAL = 4000;

// Blood the AI pays for a card. Zero-cost creatures still cost one blood for the AI,
// otherwise free bodies would double its tempo.
export function aiCost(card) {
  return Math.max(1, card.blood) + (card.aiExtra || 0);
}

export function cardValue(c) {
  let v = c.atk * W.atk + c.hp * W.hp;
  if (hasSigil(c, 'flying')) v += W.flying + c.atk * 4;
  if (hasSigil(c, 'sharp')) v += W.sharp + c.hp * 2;
  if (hasSigil(c, 'venom')) v += W.venom;
  if (hasSigil(c, 'split')) v += W.split + c.atk * 3;
  if (hasSigil(c, 'tristrike')) v += W.tristrike + c.atk * 6;
  return v;
}

// Score of a position from the AI's point of view. Positive = good for the AI.
export function evaluate(state) {
  if (state.scale.opp >= 5) return TERMINAL;
  if (state.scale.player >= 5) return -TERMINAL;
  return staticEval(state);
}

// Position score without the terminal clause (used inside rollouts).
export function staticEval(state) {
  let s = 0;
  s += (state.scale.opp - state.scale.player) * W.scale;
  if (state.scale.opp >= 4) s += (state.scale.opp - 3) * W.closeWin;
  if (state.scale.player >= 4) s -= (state.scale.player - 3) * W.closeWin * 1.15;

  for (let i = 0; i < LANES; i++) {
    const a = state.board.opp[i];
    const p = state.board.player[i];
    if (a) s += cardValue(a) + (a.justPlayed ? 0 : a.atk * 4);
    if (p) s -= cardValue(p) + p.atk * 4;
  }

  // How much direct damage each side could push through if nothing else changed.
  s += (directDamage(state, 'opp') - directDamage(state, 'player')) * W.direct;

  for (let i = 0; i < LANES; i++) {
    const q = state.queue[i];
    if (q) s += W.queueWeight * cardValue(q.card) * (q.timer <= 1 ? 1 : 0.8);
  }
  for (const c of state.ai.hand) s += W.handWeight * cardValue(c);
  return s;
}

// The player model: plays one typical creature every second turn into its best
// free lane (the real player also has to draw fodder before playing a blood card).
function playerModelPlay(sim, round) {
  if (round % 2 === 1) return;
  const ids = THREATS[sim.ai.threatTier] || THREATS[3];
  const id = ids[(round >> 1) % ids.length];
  const free = [];
  for (let i = 0; i < LANES; i++) if (!sim.board.player[i]) free.push(i);
  if (free.length === 0) return;

  let bestLane = -1;
  let bestVal = Infinity;
  for (const lane of free) {
    const test = cloneState(sim);
    const c = makeCard(id, 'player');
    c.uid = 'tp' + lane; // never collides with real units
    test.board.player[lane] = c;
    const res = simulateRound(test);
    const v = res === 'opp' ? TERMINAL : res === 'player' ? -TERMINAL : staticEval(test);
    if (v < bestVal) { bestVal = v; bestLane = lane; }
  }
  if (bestLane >= 0) {
    const c = makeCard(id, 'player');
    c.uid = 'tp' + bestLane;
    sim.board.player[bestLane] = c;
  }
}

// Simulate `rounds` full turns from now and score the final position.
export function rolloutValue(state, rounds = 3) {
  const sim = cloneState(state);
  for (let r = 0; r < rounds; r++) {
    playerModelPlay(sim, r);
    const res = simulateRound(sim);
    if (res === 'opp') return TERMINAL + staticEval(sim);
    // Losing is bad, but losing later (or with a better scale) is less bad:
    // that gradient is what teaches the AI to block and to fight back.
    if (res === 'player') return -TERMINAL + r * 150 + staticEval(sim) * 0.6;
  }
  return staticEval(sim);
}

// Best single card + lane for the current AI hand, or null to keep saving blood.
function bestChoice(state) {
  const ai = state.ai;
  const passValue = rolloutValue(state);
  let best = null;
  const threshold = 1; // gain must beat "do nothing" by at least this much
  for (let hi = 0; hi < ai.hand.length; hi++) {
    const card = ai.hand[hi];
    if (aiCost(card) > ai.ritual) continue;
    for (let lane = 0; lane < LANES; lane++) {
      if (state.queue[lane]) continue;
      const sim = cloneState(state);
      sim.ai.hand.splice(hi, 1);
      sim.ai.ritual -= aiCost(card);
      // copy the card into the simulation so combat never touches the real one
      const placed = { ...card, sigils: card.sigils.slice() };
      sim.queue[lane] = { card: placed, timer: 1 + (card.delay || 0), lane };
      const v = rolloutValue(sim);
      const gain = v - passValue;
      if (gain > threshold && (!best || gain > best.gain)) {
        best = { handIndex: hi, lane, gain, value: v };
      }
    }
  }
  return best;
}

// Queues as many cards as are worth queueing right now. Mutates `state`
// (hand, ritual, queue) and returns the list of queued entries for the UI.
export function planQueues(state) {
  const queued = [];
  for (let guard = 0; guard < LANES; guard++) {
    if (state.ai.hand.length === 0) break;
    const choice = bestChoice(state);
    if (!choice) break;
    const card = state.ai.hand.splice(choice.handIndex, 1)[0];
    state.ai.ritual -= aiCost(card);
    const timer = 1 + (card.delay || 0);
    state.queue[choice.lane] = { card, timer, lane: choice.lane };
    queued.push({ uid: card.uid, lane: choice.lane, slot: choice.lane, timer, name: card.name, big: timer > 1 || aiCost(card) >= 2 });
  }
  return queued;
}
