#!/usr/bin/env node
// Project check used by CI and locally: `node tools/check.mjs`
//  1. Every asset referenced from js/ exists in assets/.
//  2. Every JS file passes `node --check`.
//  3. Rule assertions for sigils, scales and sacrifices.
//  4. AI / balance simulation: a greedy bot plays every battle many times.
import { readFile, readdir, access } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CARDS, SIGILS, BATTLES, REWARDS, STARTER_DECK, VOICES } from '../js/data.js';
import { LANES, makeCard, attackPhase, queueTick, drain, cloneState, simulateRound, resetUids } from '../js/rules.js';
import { createBattle, drawCard, playCard, runTurn } from '../js/engine.js';
import { evaluate, planQueues } from '../js/ai.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
const fail = (msg) => { failures++; console.error('  ✗ ' + msg); };
const ok = (msg) => console.log('  ✓ ' + msg);
const assert = (cond, msg) => (cond ? ok(msg) : fail(msg));

// ---------- 1. assets ----------
async function checkAssets() {
  console.log('Assets');
  const refs = new Set();
  const files = (await readdir(join(ROOT, 'js'))).filter((f) => f.endsWith('.js'));
  for (const f of files) {
    const src = await readFile(join(ROOT, 'js', f), 'utf8');
    for (const m of src.matchAll(/assets\/[A-Za-z0-9_\-./]+/g)) refs.add(m[0]);
  }
  // dynamic names built in data.js / ui.js
  for (const [id, c] of Object.entries(CARDS)) {
    refs.add('assets/portraits/' + c.portrait);
    for (const s of c.sigils) refs.add('assets/sigils/' + SIGILS[s].icon);
    if (c.blood > 0) refs.add(`assets/costs/cost_${c.blood}blood.png`);
    void id;
  }
  for (const list of Object.values(VOICES)) for (const v of list) refs.add('assets/audio/' + v);
  let missing = [];
  for (const r of refs) {
    try { await access(join(ROOT, r)); } catch { missing.push(r); }
  }
  assert(missing.length === 0, `${refs.size} asset files referenced, missing: ${missing.length}${missing.length ? ' -> ' + missing.join(', ') : ''}`);
  // every card exists / every battle roster card exists / every reward card exists
  let bad = [];
  for (const b of BATTLES) for (const id of b.roster) if (!CARDS[id]) bad.push(b.id + ':' + id);
  for (const r of REWARDS) for (const id of r) if (!CARDS[id]) bad.push('reward:' + id);
  for (const id of STARTER_DECK) if (!CARDS[id]) bad.push('starter:' + id);
  for (const s of new Set(Object.values(CARDS).flatMap((c) => c.sigils))) if (!SIGILS[s]) bad.push('sigil:' + s);
  assert(bad.length === 0, 'card / roster / reward / sigil ids are valid' + (bad.length ? ' -> ' + bad.join(', ') : ''));
}

// ---------- 2. syntax ----------
async function checkSyntax() {
  console.log('Syntax');
  const files = (await readdir(join(ROOT, 'js'))).filter((f) => f.endsWith('.js')).map((f) => join('js', f));
  for (const f of [...files, 'tools/sync-assets.mjs', 'tools/check.mjs']) {
    try {
      execFileSync(process.execPath, ['--check', join(ROOT, f)], { stdio: 'pipe' });
      ok('node --check ' + f);
    } catch (e) {
      fail('node --check ' + f + ' -> ' + String(e.stderr || e).split('\n').slice(0, 4).join(' '));
    }
  }
}

// ---------- 3. rules ----------
function emptyState() {
  resetUids();
  return {
    battleIndex: 0, phase: 'play', result: null, turn: 1,
    board: { player: [null, null, null, null], opp: [null, null, null, null] },
    queue: [null, null, null, null], scale: { player: 0, opp: 0 },
    hand: [], deck: [], discard: [],
    ai: { hand: [], deck: [], discard: [], ritual: 0, ritualMax: 3, ritualGain: 1, ritualStart: 0, handMax: 4, threatTier: 1, turnCount: 0 },
    stats: { played: 0, sacrificed: 0, turns: 0 },
  };
}
function place(state, side, lane, id) {
  const c = makeCard(id, side);
  state.board[side][lane] = c;
  return c;
}
function round(state) {
  drain(attackPhase(state, 'player'));
  if (state.scale.player >= 5 || state.scale.opp >= 5) return;
  drain(queueTick(state));
  drain(attackPhase(state, 'opp'));
}
function fresh() { return cloneState(emptyState()); }

function checkRules() {
  console.log('Rules');
  // direct damage
  let s = fresh();
  place(s, 'player', 0, 'wolf');
  place(s, 'opp', 1, 'stoat');
  round(s);
  assert(s.scale.player === 3 && s.scale.opp === 1 && s.board.opp[1].hp === 2 && s.board.player[0].hp === 2, 'Direct hits go to the scale (Wolf +3, Stoat +1); an attack only touches its own lane');
  s = fresh();
  place(s, 'player', 0, 'wolf');
  place(s, 'opp', 0, 'stoat');
  round(s);
  assert(s.board.opp[0] === null && s.board.player[0].hp === 1 && s.scale.player === 0 && s.scale.opp === 0, 'Wolf 3/2 kills Stoat 1/2 in its lane, takes 1 back, and no scale damage is dealt');

  // flying ignores ground, is blocked by flying
  s = fresh();
  place(s, 'player', 0, 'raven'); // 2/3 flying
  place(s, 'opp', 0, 'grizzly');  // 4/5 ground
  drain(attackPhase(s, 'player'));
  assert(s.scale.player === 2 && s.board.player[0].hp === 3 && s.board.opp[0].hp === 5, 'Flying Raven hits the scale over Grizzly and takes no damage');
  s = fresh();
  place(s, 'player', 0, 'raven');
  place(s, 'opp', 0, 'sparrow'); // 1/1 flying
  round(s);
  assert(s.scale.player === 0 && s.board.opp[0] === null && s.board.player[0].hp === 2, 'Flying Raven is blocked by flying Sparrow (Sparrow dies, Raven takes 1 back)');

  // sharp
  s = fresh();
  place(s, 'player', 0, 'wolf');      // 3/2
  place(s, 'opp', 0, 'porcupine');    // 1/2 sharp
  round(s);
  assert(s.board.player[0] === null && s.board.opp[0] === null, 'Wolf into Porcupine: both die (1 counter + 1 sharp = 2)');

  // venom
  s = fresh();
  place(s, 'player', 0, 'adder');     // 1/1 venom
  place(s, 'opp', 0, 'grizzly');      // 4/5
  round(s);
  assert(s.board.opp[0] === null && s.board.player[0] === null, 'Venom kills Grizzly regardless of health (Adder dies to the counter)');
  s = fresh();
  place(s, 'player', 0, 'grizzly');
  place(s, 'opp', 0, 'adder');
  round(s);
  assert(s.board.player[0] === null && s.board.opp[0] === null, 'Venom also kills the attacker when the defender survives the blow');

  // split strike
  s = fresh();
  place(s, 'player', 1, 'mantis'); // 1/1 split
  place(s, 'opp', 1, 'grizzly');
  drain(attackPhase(s, 'player'));
  assert(s.scale.player === 2 && s.board.opp[1].hp === 5 && s.board.player[1].hp === 1, 'Split strike hits diagonals left+right and ignores the card in front');
  s = fresh();
  place(s, 'player', 0, 'mantis');
  round(s);
  assert(s.scale.player === 1, 'Split strike at the edge hits only the existing diagonal');

  // tristrike
  s = fresh();
  place(s, 'player', 1, 'mantisgod'); // 2/2 tristrike
  round(s);
  assert(s.scale.player === 6, 'Tristrike hits left, front and right (3 x 2 = 6, capped display)');

  // queue entry and no attack on arrival
  s = fresh();
  s.queue[2] = { card: makeCard('wolf', 'opp'), timer: 1, lane: 2 };
  place(s, 'player', 0, 'stoat');
  round(s);
  assert(s.board.opp[2] && s.board.opp[2].name === 'Волк' && s.scale.opp === 0 && s.board.player[0].hp === 2, 'A queued card enters on time and does not attack in the same turn');
  s = fresh();
  s.queue[0] = { card: makeCard('wolf', 'opp'), timer: 2, lane: 0 };
  round(s);
  assert(s.board.opp[0] === null && s.queue[0].timer === 1, 'Timer 2 waits one more turn');

  // scale win
  s = fresh();
  s.scale.player = 4;
  place(s, 'player', 0, 'stoat');
  assert(simulateRound(s) === 'player', 'Reaching 5 on the scale ends the battle for the player');

  // sacrifice flow
  s = fresh();
  s.hand.push(makeCard('wolf', 'player'));
  s.hand.push(makeCard('stoat', 'player'));
  const a = place(s, 'player', 0, 'squirrel');
  const b = place(s, 'player', 2, 'stoat');
  let okPlay = drive(playCard(s, 0, 3, [a.uid]));
  assert(okPlay === false && s.hand.length === 2, 'A 2-blood card cannot be played with only one sacrifice');
  okPlay = drive(playCard(s, 0, 3, [a.uid, b.uid]));
  assert(okPlay === true && s.board.player[3].name === 'Волк' && s.board.player[0] === null && s.board.player[2] === null && s.hand.length === 1, 'Playing a card consumes exactly the needed sacrifices');
  assert(s.discard.includes('stoat') && s.discard.length === 1, 'A sacrificed creature returns to the discard pile, a squirrel token does not');
  okPlay = drive(playCard(s, 0, 3, []));
  assert(okPlay === false, 'A card cannot be placed on an occupied lane');

  // AI must not read the player's hand: the same position with different cards in the
  // player's hand must produce exactly the same queues.
  const aiQueueWithHand = (hand) => {
    resetUids();
    const st = createBattle({ battleIndex: 2, deck: STARTER_DECK, rng: seeded(7) });
    st.queue = [null, null, null, null];
    st.ai.hand = ['wolf', 'adder', 'raven'].map((id) => makeCard(id, 'opp'));
    st.ai.ritual = 4;
    st.board.player[0] = makeCard('stoat', 'player');
    st.board.opp[2] = makeCard('porcupine', 'opp');
    st.hand = hand.map((id) => makeCard(id, 'player'));
    return planQueues(st).map((q) => q.name + '@' + q.lane).join(',');
  };
  const a1 = aiQueueWithHand([]);
  const a2 = aiQueueWithHand(['grizzly', 'mantisgod', 'raven', 'adder', 'wolf']);
  assert(a1 === a2 && a1.length > 0, `AI queues do not depend on the player's hidden hand (queued: ${a1})`);
}

// ---------- 4. simulation / balance ----------
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drive(gen) {
  let r = gen.next();
  while (!r.done) r = gen.next();
  return r.value;
}

function sigilScore(c) {
  let s = 0;
  for (const g of c.sigils) s += { flying: 12, sharp: 8, venom: 16, split: 4, tristrike: 16 }[g] || 0;
  return s;
}
function sacOrder(state) {
  const list = [];
  state.board.player.forEach((c, lane) => {
    if (c) list.push({ lane, c, score: (c.token ? -1000 : 0) + c.atk * 10 + c.hp * 8 + sigilScore(c) });
  });
  list.sort((p, q) => p.score - q.score);
  return list;
}

function botChooseDraw(state) {
  const mainLeft = state.deck.length + state.discard.length;
  if (mainLeft === 0) return 'squirrel';
  if (state.hand.length >= 6) return 'main';
  const sq = state.board.player.filter((c) => c && c.token).length;
  const creatures = state.hand.filter((c) => !c.token).length;
  if (creatures === 0) return 'main';          // always keep a threat in hand
  if (sq === 0) return 'squirrel';             // no fodder, no blood cards
  if (creatures >= 2) return 'main';
  return sq >= 2 ? 'main' : 'squirrel';
}

function botBestPlay(state) {
  const baseVal = (() => {
    const sim = cloneState(state);
    const res = simulateRound(sim);
    return res === 'player' ? 1e6 : res === 'opp' ? -1e6 : -evaluate(sim);
  })();
  let best = null;
  const order = sacOrder(state);
  for (let hi = 0; hi < state.hand.length; hi++) {
    const card = state.hand[hi];
    if (card.blood > order.length) continue;
    const sacs = order.slice(0, card.blood).map((x) => x.c.uid);
    for (let lane = 0; lane < LANES; lane++) {
      if (state.board.player[lane]) continue;
      const sim = cloneState(state);
      if (!drive(playCard(sim, hi, lane, sacs))) continue;
      const res = simulateRound(sim);
      const v = res === 'player' ? 1e6 : res === 'opp' ? -1e6 : -evaluate(sim);
      if (v > baseVal + 1 && (!best || v > best.v)) best = { v, hi, lane, sacs };
    }
  }
  return best;
}

function playBotTurn(state, rng) {
  drive(drawCard(state, botChooseDraw(state), rng));
  for (let guard = 0; guard < 10 && state.phase === 'play'; guard++) {
    const best = botBestPlay(state);
    if (!best) break;
    drive(playCard(state, best.hi, best.lane, best.sacs));
  }
}

function runGame(battleIndex, deck, rng) {
  const state = createBattle({ battleIndex, deck, rng });
  let guard = 0;
  while (!state.result && guard++ < 80) {
    if (state.phase !== 'play') drive(drawCard(state, botChooseDraw(state), rng));
    if (state.phase === 'play') playBotTurn(state, rng);
    if (state.phase === 'play') drive(runTurn(state, rng));
    // invariants
    for (const side of ['player', 'opp']) {
      for (const c of state.board[side]) {
        if (c && c.hp <= 0 && !c.venomKill) throw new Error('Dead creature left on the board: ' + c.name);
      }
    }
    for (let i = 0; i < LANES; i++) {
      if (state.queue[i] && state.board.opp[i] && state.queue[i].card.uid === state.board.opp[i].uid) throw new Error('Card in queue and on board at once');
    }
  }
  if (!state.result) throw new Error('Battle did not finish in 80 turns');
  return state;
}

function simulateAll() {
  console.log('AI / balance simulation');
  const rng = seeded(20251226);
  const GAMES = 240;
  for (let b = 0; b < BATTLES.length; b++) {
    let wins = 0, turns = 0, minTurn = 99, maxTurn = 0;
    // every game the player brings the starter deck plus one random reward per won battle
    for (let g = 0; g < GAMES; g++) {
      const deck = STARTER_DECK.slice();
      for (let prev = 0; prev < b; prev++) {
        const pool = REWARDS[prev];
        deck.push(pool[Math.floor(rng() * pool.length)]);
      }
      const st = runGame(b, deck, rng);
      if (st.result === 'win') wins++;
      turns += st.turn;
      minTurn = Math.min(minTurn, st.turn);
      maxTurn = Math.max(maxTurn, st.turn);
    }
    const rate = wins / GAMES;
    console.log(`  ${b + 1}. ${BATTLES[b].title.padEnd(16)} win ${(rate * 100).toFixed(0).padStart(3)}%  turns avg ${(turns / GAMES).toFixed(1)} (${minTurn}-${maxTurn})`);
    if (b === 0 && rate < 0.62) fail(`Battle 1 is too hard for a basic player (${(rate * 100).toFixed(0)}%)`);
    if (rate > 0.95) fail(`Battle ${b + 1} is too easy (${(rate * 100).toFixed(0)}%)`);
    if (rate < 0.18) fail(`Battle ${b + 1} is likely impossible (${(rate * 100).toFixed(0)}%)`);
  }
  ok('all simulated games finished without rule violations');
}

async function main() {
  try {
    await checkAssets();
    await checkSyntax();
    checkRules();
    simulateAll();
  } catch (e) {
    failures++;
    console.error('  ✗ unexpected error: ' + (e && e.stack ? e.stack : e));
  }
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}
main();
