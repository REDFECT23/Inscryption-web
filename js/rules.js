// Core rules of the card table. No DOM, no AI, no UI.
// Combat is written as generators: every `yield` hands an event to the caller
// and pauses *before* the next state change. The UI awaits its animations between
// events, the AI and tests just drain the generator synchronously.
import { CARDS } from './data.js';

export const LANES = 4;

let uidSeq = 1;
export function resetUids() { uidSeq = 1; }
export function nextUid() { return 'u' + (uidSeq++); }

export function makeCard(id, owner, overrides = {}) {
  const def = CARDS[id];
  if (!def) throw new Error('Unknown card: ' + id);
  return {
    uid: nextUid(),
    id,
    name: def.name,
    portrait: def.portrait,
    owner,
    atk: def.atk,
    hp: def.hp,
    maxHp: def.hp,
    blood: def.blood,
    sigils: def.sigils.slice(),
    token: !!def.token,
    delay: def.delay || 0,
    justPlayed: false,
    venomKill: false,
  };
}

export function cloneCard(c) {
  return {
    uid: c.uid, id: c.id, name: c.name, portrait: c.portrait, owner: c.owner,
    atk: c.atk, hp: c.hp, maxHp: c.maxHp, blood: c.blood, sigils: c.sigils.slice(),
    token: c.token, delay: c.delay, justPlayed: c.justPlayed, venomKill: c.venomKill,
  };
}

export function cloneState(s) {
  return {
    battleIndex: s.battleIndex,
    title: s.title,
    phase: s.phase,
    result: s.result,
    turn: s.turn,
    board: {
      player: s.board.player.map((c) => (c ? cloneCard(c) : null)),
      opp: s.board.opp.map((c) => (c ? cloneCard(c) : null)),
    },
    queue: s.queue.map((q) => (q ? { card: cloneCard(q.card), timer: q.timer, lane: q.lane } : null)),
    scale: { player: s.scale.player, opp: s.scale.opp },
    hand: s.hand.map(cloneCard),
    deck: s.deck.slice(),
    discard: s.discard.slice(),
    ai: {
      hand: s.ai.hand.map(cloneCard),
      deck: s.ai.deck.slice(),
      discard: s.ai.discard.slice(),
      ritual: s.ai.ritual,
      ritualStart: s.ai.ritualStart,
      ritualGain: s.ai.ritualGain,
      ritualMax: s.ai.ritualMax,
      handStart: s.ai.handStart,
      handMax: s.ai.handMax,
      threatTier: s.ai.threatTier,
      turnCount: s.ai.turnCount,
    },
    stats: { ...s.stats },
  };
}

export function hasSigil(card, sigil) {
  return !!card && card.sigils.includes(sigil);
}

// Lanes a creature attacks from `lane`.
export function targetsFor(card, lane) {
  let lanes;
  if (hasSigil(card, 'split')) lanes = [lane - 1, lane + 1];
  else if (hasSigil(card, 'tristrike')) lanes = [lane - 1, lane, lane + 1];
  else lanes = [lane];
  return lanes.filter((l) => l >= 0 && l < LANES);
}

// What a creature would hit in `lane` if the boards stayed as they are.
// Returns [{ lane, kind: 'creature' | 'scale' }].
export function resolveTargets(state, side, card, lane) {
  const foe = side === 'player' ? 'opp' : 'player';
  const flying = hasSigil(card, 'flying');
  return targetsFor(card, lane).map((t) => {
    const def = state.board[foe][t];
    if (flying) {
      return def && hasSigil(def, 'flying')
        ? { lane: t, kind: 'creature' }
        : { lane: t, kind: 'scale' };
    }
    return def ? { lane: t, kind: 'creature' } : { lane: t, kind: 'scale' };
  });
}

// Pure estimate of direct scale damage a side would deal right now (ignores deaths).
export function directDamage(state, side) {
  const foe = side === 'player' ? 'opp' : 'player';
  let total = 0;
  for (let i = 0; i < LANES; i++) {
    const c = state.board[side][i];
    if (!c || c.atk <= 0) continue;
    for (const t of resolveTargets(state, side, c, i)) {
      if (t.kind === 'scale') total += c.atk;
    }
  }
  return total;
}

// Bring a queued card to the board. Yields {type:'enter'} after the card is placed.
export function* queueTick(state) {
  for (let i = 0; i < LANES; i++) {
    const q = state.queue[i];
    if (q && q.timer > 0) q.timer--;
  }
  for (let i = 0; i < LANES; i++) {
    const q = state.queue[i];
    if (!q || q.timer > 0) continue;
    const lane = findFreeLane(state, q.lane);
    if (lane < 0) continue; // board is full: the card waits in the queue
    const card = q.card;
    card.justPlayed = true;
    state.queue[i] = null;
    state.board.opp[lane] = card;
    yield { type: 'enter', side: 'opp', lane, fromQueue: i, uid: card.uid, name: card.name };
  }
}

export function findFreeLane(state, preferred) {
  if (state.board.opp[preferred] == null) return preferred;
  for (let d = 1; d < LANES; d++) {
    const a = preferred - d;
    const b = preferred + d;
    if (a >= 0 && state.board.opp[a] == null) return a;
    if (b < LANES && state.board.opp[b] == null) return b;
  }
  return -1;
}

function* resolveDeath(state, side, lane) {
  const c = state.board[side][lane];
  if (!c) return;
  if (c.hp > 0 && !c.venomKill) return;
  yield {
    type: 'die', side, lane, uid: c.uid, name: c.name,
    venom: c.venomKill && c.hp > 0, token: c.token,
  };
  state.board[side][lane] = null;
  if (side === 'player' && !c.token) state.discard.push(c.id);
  if (side === 'opp' && !c.token) state.ai.discard.push(c.id);
}

// All creatures of `side` attack, from left to right.
export function* attackPhase(state, side) {
  const foe = side === 'player' ? 'opp' : 'player';
  const order = [];
  for (let i = 0; i < LANES; i++) {
    const c = state.board[side][i];
    if (c && !c.justPlayed) order.push({ lane: i, uid: c.uid });
  }

  for (const { lane, uid } of order) {
    const attacker = state.board[side][lane];
    if (!attacker || attacker.uid !== uid) continue;

    const flying = hasSigil(attacker, 'flying');
    const res = resolveTargets(state, side, attacker, lane);
    const targets = res.map((t) => ({ ...t, dmg: attacker.atk }));
    if (targets.length === 0) continue;

    yield { type: 'attack', side, lane, uid: attacker.uid, name: attacker.name, flying, targets };

    // --- apply the blow (state changes happen while the UI plays the lunge) ---
    const hits = [];
    let counter = 0;
    for (const t of targets) {
      if (t.kind === 'scale') {
        if (attacker.atk > 0) {
          state.scale[side] = Math.min(99, state.scale[side] + attacker.atk);
          hits.push({ type: 'scale', side, who: side, lane: t.lane, amount: attacker.atk, total: state.scale[side] });
        }
        continue;
      }
      const def = state.board[foe][t.lane];
      if (!def) continue;
      if (attacker.atk > 0) {
        def.hp -= attacker.atk;
        if (hasSigil(attacker, 'venom')) def.venomKill = true;
      }
      // the defender strikes back
      if (def.atk > 0) {
        counter += def.atk;
        if (hasSigil(def, 'venom')) attacker.venomKill = true;
      }
      if (hasSigil(def, 'sharp')) counter += 1;
      hits.push({
        type: 'hit', side: foe, lane: t.lane, uid: def.uid, dmg: attacker.atk,
        hpAfter: Math.max(0, def.hp), venom: attacker.atk > 0 && hasSigil(attacker, 'venom'),
      });
    }
    if (counter > 0) {
      attacker.hp -= counter;
      hits.push({
        type: 'hit', side, lane, uid: attacker.uid, dmg: counter,
        hpAfter: Math.max(0, attacker.hp), venom: false, back: true,
      });
    }
    for (const h of hits) yield h;

    for (const t of targets) {
      if (t.kind === 'creature') yield* resolveDeath(state, foe, t.lane);
    }
    yield* resolveDeath(state, side, lane);

    if (state.scale[side] >= 5) return;
  }
}

// Run a generator to the end without pausing.
export function drain(gen) {
  let r = gen.next();
  while (!r.done) r = gen.next();
}

// One full exchange, synchronous: player attacks, queue moves, AI attacks.
// Returns null, 'player' or 'opp' if the battle is over.
export function simulateRound(state) {
  drain(attackPhase(state, 'player'));
  if (state.scale.player >= 5) return 'player';
  drain(queueTick(state));
  drain(attackPhase(state, 'opp'));
  for (let i = 0; i < LANES; i++) {
    const c = state.board.opp[i];
    if (c) c.justPlayed = false;
  }
  if (state.scale.opp >= 5) return 'opp';
  return null;
}
