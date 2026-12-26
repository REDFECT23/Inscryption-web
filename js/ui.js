// Battle screen: rendering, input (click + drag & drop), animations and the bell.
// The engine is the only source of truth; this file turns engine events into
// visual actions and waits for them (linear interpolation for the scale and
// the drag ghost, WAAPI for lunges, hits and deaths).
import { BATTLES, SIGILS, QUOTES, ASSETS, SCALE_WIN } from './data.js';
import { LANES } from './rules.js';
import * as Engine from './engine.js';
import { Sound } from './audio.js';
import { wait, lerp, clamp, pick, esc, plural } from './util.js';

const $ = (sel) => document.querySelector(sel);

let hooks = {};
let state = null;
let battle = null;
let busy = true;
let sel = { uid: null, sacs: [], lane: null };
let handEls = new Map();
const slots = { player: [], opp: [], queue: [] };
const queueRects = [];
let drag = null;
let ghostRaf = 0;
let destroyed = false;

let scaleCur = 0;
let scaleTarget = 0;
let scaleRaf = 0;
let shakeAnim = null;
let bubbleTimer = 0;
let hintTimer = 0;
let lastTauntAt = -1e9;
let tauntLocked = false;
let runId = 0; // bumped on start/stop so that stale animation loops abort

const els = {};

// ---------------------------------------------------------------- init
export function init(h) {
  hooks = h || {};
  els.stage = $('#stage');
  els.viewport = $('#viewport');
  els.queueRow = $('#queue-row');
  els.rowOpp = $('#row-opp');
  els.rowPlayer = $('#row-player');
  els.hand = $('#hand');
  els.fx = $('#table-fx');
  els.hint = $('#hint');
  els.bubble = $('#bubble');
  els.overlay = $('#overlay');
  els.thinking = $('#thinking');
  els.title = $('#battle-title');
  els.turn = $('#turn-label');
  els.deckMain = $('#deck-main');
  els.deckSquirrel = $('#deck-squirrel');
  els.deckMainCount = $('#deck-main-count');
  els.bell = $('#btn-bell');
  els.scaleWrap = $('.scale-wrap');
  els.scaleSvg = $('#scale');
  els.beam = $('#scale-beam');
  els.panL = $('#pan-l');
  els.panR = $('#pan-r');

  buildBoard();
  bindEvents();
  applyScale(0);
  destroyed = false;
}

function buildBoard() {
  els.queueRow.innerHTML = '';
  els.rowOpp.innerHTML = '';
  els.rowPlayer.innerHTML = '';
  els.hand.innerHTML = '';
  slots.player = [];
  slots.opp = [];
  slots.queue = [];
  for (let i = 0; i < LANES; i++) {
    const cell = document.createElement('div');
    cell.className = 'queue-cell';
    const q = document.createElement('div');
    q.className = 'queue-slot';
    q.dataset.lane = String(i);
    cell.appendChild(q);
    els.queueRow.appendChild(cell);
    slots.queue.push(q);
  }
  for (const side of ['opp', 'player']) {
    const row = side === 'opp' ? els.rowOpp : els.rowPlayer;
    for (let i = 0; i < LANES; i++) {
      const s = document.createElement('div');
      s.className = 'slot';
      s.dataset.drop = 'slot';
      s.dataset.side = side;
      s.dataset.lane = String(i);
      row.appendChild(s);
      slots[side].push(s);
    }
  }
  // scale beads
  for (const id of ['#pan-l', '#pan-r']) {
    const g = $(id + ' .beads');
    g.innerHTML = '';
    for (let i = 0; i < SCALE_WIN; i++) {
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', String(-24 + i * 12));
      c.setAttribute('cy', '-9.5');
      c.setAttribute('r', '5.3');
      c.setAttribute('class', 'bead');
      g.appendChild(c);
    }
  }
}

// ---------------------------------------------------------------- helpers
function stageScale() {
  const r = els.stage.getBoundingClientRect();
  return r.width / 1280 || 1;
}
function stageRect() {
  return els.stage.getBoundingClientRect();
}
function toStage(clientX, clientY) {
  const r = stageRect();
  const s = r.width / 1280 || 1;
  return { x: (clientX - r.left) / s, y: (clientY - r.top) / s };
}
function elCenterStage(el) {
  const r = el.getBoundingClientRect();
  return toStage(r.left + r.width / 2, r.top + r.height / 2);
}
function cardElByUid(uid) {
  if (!uid) return null;
  const found = els.stage.querySelector(`.card[data-uid="${uid}"]`);
  return found || null;
}

function cardEl(card) {
  const el = document.createElement('div');
  el.className = 'card';
  el.dataset.uid = card.uid;
  el.style.backgroundImage = `url("${ASSETS.cards}card_empty.png")`;
  const cost = card.blood > 0
    ? `<div class="cost"><img src="${ASSETS.costs}cost_${Math.min(3, card.blood)}blood.png" alt=""></div>`
    : '';
  const sigils = card.sigils.length
    ? `<div class="sigils">${card.sigils.map((s) => `<span class="sigil"><img src="${ASSETS.sigils}${SIGILS[s].icon}" alt="${esc(SIGILS[s].name)}"></span>`).join('')}</div>`
    : '';
  el.innerHTML =
    `<div class="portrait"><img src="${ASSETS.portraits}${card.portrait}" alt="" draggable="false"></div>` +
    cost +
    `<div class="atk">${card.atk}</div>` +
    `<div class="hp"><span>${Math.max(0, card.hp)}</span></div>` +
    sigils;
  return el;
}

function updateCardEl(el, card) {
  const atk = el.querySelector('.atk');
  if (atk && atk.textContent !== String(card.atk)) atk.textContent = String(card.atk);
  const hpSpan = el.querySelector('.hp span');
  const hpBox = el.querySelector('.hp');
  const v = String(Math.max(0, card.hp));
  if (hpSpan && hpSpan.textContent !== v) {
    hpSpan.textContent = v;
    if (hpBox) {
      hpBox.classList.remove('hurt');
      void hpBox.offsetWidth;
      hpBox.classList.add('hurt');
    }
  }
}

function updateScaleTarget() {
  if (!state) { scaleTarget = 0; return; }
  if (state.result === 'win') scaleTarget = -18;
  else if (state.result === 'lose') scaleTarget = 18;
  else scaleTarget = clamp((state.scale.opp - state.scale.player) * 3.7, -14, 14);
}

function applyScale(deg) {
  const rad = (deg * Math.PI) / 180;
  const px = 210, py = 29.5, L = 140, hang = 36;
  els.beam.setAttribute('transform', `rotate(${deg.toFixed(2)} ${px} ${py})`);
  const lx = px - L * Math.cos(rad);
  const ly = py - L * Math.sin(rad) + hang;
  const rx = px + L * Math.cos(rad);
  const ry = py + L * Math.sin(rad) + hang;
  els.panL.setAttribute('transform', `translate(${lx.toFixed(2)} ${ly.toFixed(2)})`);
  els.panR.setAttribute('transform', `translate(${rx.toFixed(2)} ${ry.toFixed(2)})`);
}

function scaleLoop() {
  if (destroyed) return;
  scaleCur = lerp(scaleCur, scaleTarget, 0.115);
  if (Math.abs(scaleCur - scaleTarget) < 0.03) scaleCur = scaleTarget;
  applyScale(scaleCur);
  scaleRaf = requestAnimationFrame(scaleLoop);
}

function shake(power = 5) {
  const mag = Math.min(15, power) * stageScale();
  const frames = [];
  for (let i = 0; i < 7; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = mag * (1 - i / 7);
    frames.push({ transform: `translate(${(Math.cos(a) * d).toFixed(1)}px, ${(Math.sin(a) * d * 0.8).toFixed(1)}px)` });
  }
  frames.push({ transform: 'translate(0, 0)' });
  if (shakeAnim) shakeAnim.cancel();
  shakeAnim = els.viewport.animate(frames, { duration: 260 + Math.min(200, power * 25), easing: 'linear' });
}

function floatTextAt(x, y, text, cls = '') {
  const el = document.createElement('div');
  el.className = 'float-text ' + cls;
  el.textContent = text;
  el.style.left = x.toFixed(1) + 'px';
  el.style.top = y.toFixed(1) + 'px';
  els.fx.appendChild(el);
  setTimeout(() => el.remove(), 950);
}

function splat(el) {
  const p = elCenterStage(el);
  const s = document.createElement('div');
  s.className = 'splat';
  s.style.left = p.x.toFixed(1) + 'px';
  s.style.top = p.y.toFixed(1) + 'px';
  els.fx.appendChild(s);
  setTimeout(() => s.remove(), 650);
}

function say(text, ms = 2600) {
  els.bubble.textContent = text;
  els.bubble.classList.add('show');
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => els.bubble.classList.remove('show'), ms);
}

function canTaunt(gap = 6500) {
  if (tauntLocked) return false;
  const now = performance.now();
  if (now - lastTauntAt < gap) return false;
  lastTauntAt = now;
  return true;
}

// ---------------------------------------------------------------- render
function renderQueueSlot(qs, q) {
  const cur = qs.querySelector('.card');
  const badge = qs.querySelector('.queue-timer');
  if (!q) {
    if (cur) cur.remove();
    if (badge) badge.remove();
    qs.dataset.uid = '';
    return;
  }
  if (cur && qs.dataset.uid === q.card.uid) {
    updateCardEl(cur, q.card);
    if (badge) badge.textContent = String(Math.max(1, q.timer));
    return;
  }
  if (cur) cur.remove();
  if (badge) badge.remove();
  qs.appendChild(cardEl(q.card));
  qs.dataset.uid = q.card.uid;
  const b = document.createElement('div');
  b.className = 'queue-timer';
  b.textContent = String(Math.max(1, q.timer));
  qs.appendChild(b);
}

function renderSlot(slot, card, spawn = true) {
  const cur = slot.firstElementChild;
  if (!card) {
    if (cur) cur.remove();
    slot.dataset.uid = '';
    return;
  }
  if (cur && slot.dataset.uid === card.uid) {
    updateCardEl(cur, card);
    return;
  }
  if (cur) cur.remove();
  const el = cardEl(card);
  if (spawn) el.classList.add('spawn');
  slot.appendChild(el);
  slot.dataset.uid = card.uid;
}

function layoutHand() {
  const n = state.hand.length;
  const cx = 640;
  const spread = n <= 1 ? 0 : Math.min(112, 700 / (n - 1));
  state.hand.forEach((card, i) => {
    const wrap = handEls.get(card.uid);
    if (!wrap) return;
    const off = i - (n - 1) / 2;
    const x = cx + off * spread - 74;
    const y = 2 + off * off * 2.4;
    const rot = off * (n > 1 ? Math.min(4.4, 26 / n) : 0);
    wrap.style.left = x.toFixed(1) + 'px';
    wrap.style.top = y.toFixed(1) + 'px';
    wrap.style.transform = `rotate(${rot.toFixed(2)}deg)`;
  });
}

function renderHand() {
  const seen = new Set();
  for (const card of state.hand) {
    seen.add(card.uid);
    let wrap = handEls.get(card.uid);
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'hand-card new';
      wrap.dataset.uid = card.uid;
      wrap.appendChild(cardEl(card));
      els.hand.appendChild(wrap);
      handEls.set(card.uid, wrap);
      setTimeout(() => wrap.classList.remove('new'), 420);
    } else {
      updateCardEl(wrap.firstElementChild, card);
    }
  }
  for (const [uid, wrap] of handEls) {
    if (!seen.has(uid)) {
      wrap.remove();
      handEls.delete(uid);
    }
  }
  layoutHand();
}

function renderBell() {
  const ready = !!state && state.phase === 'play' && !busy && !state.result;
  els.bell.classList.toggle('ready', ready);
  els.bell.disabled = !ready;
}

function render() {
  if (!state) return;
  els.title.textContent = battle.title;
  els.turn.textContent = `Ход ${state.turn}`;

  // queue (remember where queued cards are, to fly them to the board later)
  for (let i = 0; i < LANES; i++) {
    const q = state.queue[i];
    renderQueueSlot(slots.queue[i], q);
    queueRects[i] = q ? { uid: q.card.uid, rect: slots.queue[i].getBoundingClientRect() } : null;
  }
  // board
  for (let i = 0; i < LANES; i++) {
    renderSlot(slots.opp[i], state.board.opp[i], true);
    renderSlot(slots.player[i], state.board.player[i], true);
  }
  renderHand();

  // decks
  const left = state.deck.length + state.discard.length;
  els.deckMainCount.textContent = String(left);
  const drawPhase = state.phase === 'draw' && !busy;
  els.deckMain.classList.toggle('active', drawPhase && left > 0);
  els.deckMain.classList.toggle('disabled', !drawPhase || left === 0);
  els.deckSquirrel.classList.toggle('active', drawPhase);
  els.deckSquirrel.classList.toggle('disabled', !drawPhase);

  // scale
  const p = Math.min(SCALE_WIN, state.scale.player);
  const o = Math.min(SCALE_WIN, state.scale.opp);
  els.panL.querySelectorAll('.bead').forEach((b, i) => b.classList.toggle('on', i < p));
  els.panR.querySelectorAll('.bead').forEach((b, i) => b.classList.toggle('on', i < o));
  updateScaleTarget();

  renderBell();
  updateHighlights();
  updateHint();
}

// ---------------------------------------------------------------- selection & hints
function selCard() {
  if (!sel.uid || !state) return null;
  return state.hand.find((c) => c.uid === sel.uid) || null;
}

function resetSel() {
  sel = { uid: null, sacs: [], lane: null };
}

function cardInfoHtml(card) {
  const sigs = card.sigils.map((s) => `<b>${esc(SIGILS[s].name)}</b> — ${esc(SIGILS[s].desc)}`).join(' ');
  const cost = card.blood > 0 ? `${card.blood} ${plural(card.blood, 'кровь', 'крови', 'крови')}` : 'бесплатно';
  return `<b>${esc(card.name)}</b> ${card.atk}/${card.hp} · ${cost}${sigs ? ' · ' + sigs : ''}`;
}

function updateHint() {
  if (!els.hint) return;
  clearTimeout(hintTimer);
  if (!state || busy || state.phase === 'over') {
    els.hint.innerHTML = '';
    return;
  }
  const card = selCard();
  if (state.phase === 'draw') {
    els.hint.innerHTML = 'Начало хода: возьми карту из <b>колоды существ</b> или <b>белку</b>.';
  } else if (state.phase === 'play') {
    if (!card) {
      els.hint.innerHTML = 'Выбери карту в руке или потяни её на стол. <span class="dim">Колокол справа заканчивает ход.</span>';
    } else {
      const remaining = card.blood - sel.sacs.length;
      if (remaining > 0) {
        els.hint.innerHTML =
          `Жертвы для карты «${esc(card.name)}»: отмечено ${sel.sacs.length} из ${card.blood}. Нажми на своих существ на столе.` +
          (sel.lane != null ? ' <span class="dim">Слот уже выбран.</span>' : '');
      } else {
        els.hint.innerHTML = `<b>${esc(card.name)}</b> ${card.atk}/${card.hp}: выбери свободный слот на своей стороне.`;
      }
    }
  }
}

function flashInfo(card) {
  clearTimeout(hintTimer);
  els.hint.innerHTML = cardInfoHtml(card);
  hintTimer = setTimeout(() => updateHint(), 2800);
}

function updateHighlights() {
  if (!state) return;
  const card = selCard();
  const active = !!card && !busy && state.phase === 'play';
  const need = card ? card.blood : 0;
  const remaining = card ? need - sel.sacs.length : 0;

  for (const [uid, wrap] of handEls) {
    wrap.classList.toggle('selected', active && uid === sel.uid);
    wrap.classList.toggle('unplayable', !!state && active && state.hand.find((c) => c.uid === uid)?.blood > sacTargetsAvailable());
  }
  for (let i = 0; i < LANES; i++) {
    const slot = slots.player[i];
    const c = state.board.player[i];
    slot.classList.toggle('can-sac', active && !!c && remaining > 0);
    slot.classList.toggle('marked', active && !!c && sel.sacs.includes(c.uid));
    slot.classList.toggle('can-place', active && !c && remaining === 0);
    slot.classList.toggle('can-lane', active && !c && remaining > 0);
    slot.classList.toggle('chosen', active && !c && sel.lane === i);
  }
}

function sacTargetsAvailable() {
  if (!state) return 0;
  return state.board.player.filter(Boolean).length;
}

function deny(wrap) {
  Sound.play('deny');
  if (wrap) {
    wrap.classList.remove('deny');
    void wrap.offsetWidth;
    wrap.classList.add('deny');
    setTimeout(() => wrap.classList.remove('deny'), 340);
  }
}

// ---------------------------------------------------------------- player actions
function onHandTap(uid) {
  if (!state) return;
  if (busy) return;
  if (state.phase !== 'play') {
    Sound.play('deny');
    return;
  }
  const wrap = handEls.get(uid);
  if (sel.uid === uid) {
    resetSel();
    Sound.play('cardBack');
    updateHighlights();
    updateHint();
    return;
  }
  const card = state.hand.find((c) => c.uid === uid);
  if (!card) return;
  sel = { uid, sacs: [], lane: null };
  Sound.play('select');
  updateHighlights();
  updateHint();
  void wrap;
}

function toggleSac(lane) {
  const card = selCard();
  if (!card) return;
  const c = state.board.player[lane];
  if (!c) return;
  if (card.blood === 0) {
    deny();
    return;
  }
  if (sel.sacs.includes(c.uid)) {
    sel.sacs = sel.sacs.filter((u) => u !== c.uid);
    Sound.play('cardBack');
    updateHighlights();
    updateHint();
    return;
  }
  if (sel.sacs.length >= card.blood) {
    deny();
    return;
  }
  sel.sacs.push(c.uid);
  Sound.play('select');
  if (sel.sacs.length === card.blood && sel.lane != null) {
    const lane = sel.lane;
    playSelected(lane);
    return;
  }
  updateHighlights();
  updateHint();
}

async function playSelected(lane) {
  const card = selCard();
  if (!card) return;
  if (state.board.player[lane]) {
    deny();
    return;
  }
  const hi = state.hand.findIndex((c) => c.uid === sel.uid);
  const sacs = sel.sacs.slice();
  resetSel();
  await drive(Engine.playCard(state, hi, lane, sacs));
}

function onPlayerSlotClick(lane) {
  if (!state || busy || state.phase !== 'play') {
    if (state && !busy && state.board.player[lane]) flashInfo(state.board.player[lane]);
    return;
  }
  const c = state.board.player[lane];
  const card = selCard();
  if (c) {
    if (card && card.blood > 0) toggleSac(lane);
    else if (!card) flashInfo(c);
    else deny();
    return;
  }
  // empty lane
  if (!card) {
    deny();
    return;
  }
  const remaining = card.blood - sel.sacs.length;
  if (remaining > 0) {
    sel.lane = sel.lane === lane ? null : lane;
    Sound.play('select');
    updateHighlights();
    updateHint();
    return;
  }
  playSelected(lane);
}

function onOppSlotClick(lane) {
  const c = state && state.board.opp[lane];
  if (c) flashInfo(c);
}

function onDeckClick(kind) {
  if (!state || busy || state.phase !== 'draw') {
    Sound.play('deny');
    return;
  }
  if (kind === 'main' && state.deck.length + state.discard.length === 0) {
    Sound.play('deny');
    return;
  }
  resetSel();
  drive(Engine.drawCard(state, kind));
}

async function onBellClick() {
  if (!state || busy || state.phase !== 'play') return;
  resetSel();
  els.bell.classList.remove('ring');
  void els.bell.offsetWidth;
  els.bell.classList.add('ring');
  setTimeout(() => els.bell.classList.remove('ring'), 560);
  const done = await drive(Engine.runTurn(state));
  if (!done || !state) return;
  if (state.result === 'win') await endSequence('win');
  else if (state.result === 'lose') await endSequence('lose');
}

async function endSequence(result) {
  const myRun = runId;
  tauntLocked = true;
  if (result === 'win') {
    Sound.play('win');
    Sound.voice(state.battleIndex === BATTLES.length - 1 ? 'finalWin' : 'win');
    shake(3);
    say(battle.winQuote, 4200);
    await wait(1400);
    if (myRun !== runId || !state) return;
    if (hooks.onWin) hooks.onWin(state);
  } else {
    Sound.play('lose');
    Sound.voice('lose');
    say(battle.loseQuote, 4200);
    await wait(900);
    if (myRun !== runId || !state) return;
    showLoseOverlay();
  }
}

function showLoseOverlay() {
  els.overlay.querySelector('#overlay-kicker').textContent = 'Весы склонились не в твою пользу';
  els.overlay.querySelector('#overlay-title').textContent = 'Лес победил';
  els.overlay.querySelector('#overlay-text').textContent = battle.loseQuote;
  const box = els.overlay.querySelector('#overlay-buttons');
  box.innerHTML = '';
  const retry = document.createElement('button');
  retry.className = 'btn primary';
  retry.textContent = 'Повторить бой';
  retry.addEventListener('click', () => { Sound.play('click'); hooks.onRetry && hooks.onRetry(); });
  const menu = document.createElement('button');
  menu.className = 'btn ghost';
  menu.textContent = 'В меню';
  menu.addEventListener('click', () => { Sound.play('click'); hooks.onExit && hooks.onExit(); });
  box.appendChild(retry);
  box.appendChild(menu);
  els.overlay.classList.remove('hidden');
}

function hideOverlay() {
  els.overlay.classList.add('hidden');
}

// ---------------------------------------------------------------- event playback
async function drive(gen) {
  const myRun = runId;
  busy = true;
  renderBell();
  updateHighlights();
  updateHint();
  try {
    let r = gen.next();
    while (!r.done) {
      if (myRun !== runId) return false;
      render();
      await playEvent(r.value);
      if (myRun !== runId) return false;
      r = gen.next();
    }
    return myRun === runId;
  } finally {
    if (myRun === runId) {
      busy = false;
      if (state) {
        render();
        renderBell();
        updateHighlights();
        updateHint();
      }
    }
  }
}

function markAttackTargets(side, targets, on) {
  const foe = side === 'player' ? 'opp' : 'player';
  for (const t of targets) {
    const s = slots[foe][t.lane];
    if (!s) continue;
    s.classList.toggle(t.kind === 'creature' ? 'target-hit' : 'target-scale', on);
    if (t.kind === 'scale') els.scaleWrap.classList.toggle('target-scale', on);
  }
}

async function playEvent(ev) {
  switch (ev.type) {
    case 'bell': {
      Sound.play('bell');
      await wait(420);
      break;
    }
    case 'draw': {
      Sound.play('draw');
      await wait(170);
      break;
    }
    case 'sacrifice': {
      const el = cardElByUid(ev.uid);
      Sound.play('sacrifice');
      if (el) {
        splat(el);
        el.classList.add('dying');
      }
      if (canTaunt(9000) && Math.random() < 0.35) say(pick(QUOTES.sacrifice), 1900);
      await wait(270);
      break;
    }
    case 'place': {
      Sound.play('place');
      shake(2.2);
      await wait(90);
      break;
    }
    case 'attack': {
      const el = cardElByUid(ev.uid);
      const dir = ev.side === 'player' ? -1 : 1;
      markAttackTargets(ev.side, ev.targets, true);
      Sound.play('whoosh');
      if (el) {
        const prevZ = el.style.zIndex;
        el.style.zIndex = '25';
        const dist = ev.flying ? 86 : 48;
        const anim = el.animate([
          { transform: 'translateY(0) scale(1)' },
          { transform: `translateY(${dir * dist}px) scale(1.07)`, offset: 0.42 },
          { transform: 'translateY(0) scale(1)' },
        ], { duration: ev.flying ? 350 : 300, easing: 'ease-out' });
        await anim.finished.catch(() => {});
        el.style.zIndex = prevZ;
      } else {
        await wait(190);
      }
      markAttackTargets(ev.side, ev.targets, false);
      await wait(30);
      break;
    }
    case 'hit': {
      const el = cardElByUid(ev.uid);
      Sound.play('hit', ev.dmg);
      if (el) {
        el.classList.add('hit');
        el.animate([
          { transform: 'translate(0, 0)' },
          { transform: 'translate(-5px, 3px)' },
          { transform: 'translate(5px, -3px)' },
          { transform: 'translate(-3px, 1px)' },
          { transform: 'translate(0, 0)' },
        ], { duration: 240, easing: 'linear' });
        const p = elCenterStage(el);
        floatTextAt(p.x, p.y - 24, '-' + ev.dmg, 'dmg');
        if (ev.venom) floatTextAt(p.x, p.y - 58, 'ЯД', 'venom');
        setTimeout(() => el.classList.remove('hit'), 290);
      }
      shake(3 + Math.min(6, ev.dmg * 2));
      await wait(250);
      break;
    }
    case 'scale': {
      Sound.play('scale', ev.amount);
      const pan = ev.who === 'player' ? els.panL : els.panR;
      pan.animate([{ filter: 'brightness(2.2)' }, { filter: 'brightness(1)' }], { duration: 480, easing: 'ease-out' });
      const r = stageRect();
      const s = r.width / 1280 || 1;
      const sr = els.scaleSvg.getBoundingClientRect();
      const sx = (sr.left - r.left) / s + (ev.who === 'player' ? 44 : 376);
      const sy = (sr.top - r.top) / s + 52;
      floatTextAt(sx, sy, '+' + ev.amount, 'scale-text');
      if (ev.amount >= 2) shake(4 + ev.amount * 2.2);
      if (ev.who === 'opp') {
        if (ev.total >= 3 && Math.random() < 0.55) Sound.voice('hurt');
        if (ev.amount >= 2 && canTaunt()) say(pick(QUOTES.aiHit), 2300);
      } else if (ev.amount >= 2 && canTaunt()) {
        say(pick(QUOTES.playerHit), 2100);
      }
      await wait(340);
      break;
    }
    case 'die': {
      const el = cardElByUid(ev.uid);
      Sound.play('die');
      if (el) {
        splat(el);
        el.classList.add('dying');
        await wait(300);
      } else {
        await wait(120);
      }
      break;
    }
    case 'enter': {
      const el = cardElByUid(ev.uid);
      const qr = queueRects[ev.fromQueue];
      Sound.play('place');
      if (el) {
        el.classList.remove('spawn');
        const target = el.getBoundingClientRect();
        const s = stageScale();
        let dx = 0, dy = -70, sc = 0.7;
        if (qr) {
          dx = qr.rect.left - target.left;
          dy = qr.rect.top - target.top;
          sc = qr.rect.width / Math.max(1, target.width);
        }
        const anim = el.animate([
          { transform: `translate(${(dx / s).toFixed(1)}px, ${(dy / s + 30).toFixed(1)}px) scale(${sc.toFixed(3)})`, opacity: 0.5, offset: 0 },
          { transform: `translate(${(dx / s * 0.35).toFixed(1)}px, ${(dy / s * 0.35 - 14).toFixed(1)}px) scale(${(sc + (1 - sc) * 0.6).toFixed(3)})`, opacity: 1, offset: 0.55 },
          { transform: 'translate(0, 0) scale(1)', opacity: 1, offset: 1 },
        ], { duration: 440, easing: 'ease-out' });
        await anim.finished.catch(() => {});
        shake(2.4);
      } else {
        await wait(200);
      }
      await wait(60);
      break;
    }
    case 'aiThink': {
      els.thinking.classList.remove('hidden');
      say(pick(QUOTES.think) + '…', 1500);
      Sound.play('cardBack');
      await wait(620);
      els.thinking.classList.add('hidden');
      break;
    }
    case 'aiQueue': {
      Sound.play('queue');
      for (const it of ev.items) {
        const qs = slots.queue[it.slot != null ? it.slot : it.lane];
        if (qs) {
          qs.classList.add('arriving');
          setTimeout(() => qs.classList.remove('arriving'), 430);
        }
      }
      if (ev.items.some((it) => it.big) && Math.random() < 0.6) say(pick(QUOTES.bigQueue), 2200);
      await wait(400);
      break;
    }
    case 'drawPhase': {
      Sound.play('cardBack');
      await wait(140);
      break;
    }
    case 'win':
    case 'lose': {
      await wait(120);
      break;
    }
    default:
      break;
  }
}

// ---------------------------------------------------------------- drag & drop
function clearDropMarks() {
  for (const side of ['player', 'opp']) {
    for (const s of slots[side]) s.classList.remove('drop-ok', 'drop-sac', 'drop-dim', 'drop-bad');
  }
}

function onHandPointerDown(e) {
  if (!state || busy) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const wrap = e.target.closest('.hand-card');
  if (!wrap) return;
  const uid = wrap.dataset.uid;
  drag = {
    uid, wrap, pointerId: e.pointerId, sx: e.clientX, sy: e.clientY,
    active: false, ghost: null, tx: 0, ty: 0, gx: 0, gy: 0, offX: 0, offY: 0, rot: 0, w: 0, h: 0,
  };
  try { wrap.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  wrap.addEventListener('pointermove', onHandPointerMove);
  wrap.addEventListener('pointerup', onHandPointerUp);
  wrap.addEventListener('pointercancel', onHandPointerUp);
}

function startDrag(e) {
  const d = drag;
  d.active = true;
  const inner = d.wrap.querySelector('.card');
  const r = inner.getBoundingClientRect();
  const ghost = inner.cloneNode(true);
  ghost.classList.add('drag-ghost');
  ghost.classList.remove('spawn', 'hit', 'dying');
  ghost.style.width = r.width + 'px';
  ghost.style.height = r.height + 'px';
  ghost.style.fontSize = getComputedStyle(inner).fontSize;
  document.body.appendChild(ghost);
  d.ghost = ghost;
  d.w = r.width;
  d.h = r.height;
  d.offX = e.clientX - r.left;
  d.offY = e.clientY - r.top;
  d.tx = r.left;
  d.ty = r.top;
  d.gx = r.left;
  d.gy = r.top;
  d.rot = 0;
  d.wrap.classList.add('dragging');
  if (sel.uid !== d.uid) {
    sel = { uid: d.uid, sacs: [], lane: null };
    updateHighlights();
    updateHint();
  }
  Sound.play('select');
  if (!ghostRaf) ghostRaf = requestAnimationFrame(ghostLoop);
}

function ghostLoop() {
  if (!drag || !drag.active || !drag.ghost) {
    ghostRaf = 0;
    return;
  }
  const d = drag;
  const prevX = d.gx;
  d.gx = lerp(d.gx, d.tx, 0.5);
  d.gy = lerp(d.gy, d.ty, 0.5);
  const vx = d.tx - prevX;
  d.rot = lerp(d.rot, clamp(vx * 1.6, -12, 12), 0.3);
  d.ghost.style.transform = `translate(${d.gx.toFixed(1)}px, ${d.gy.toFixed(1)}px) rotate(${d.rot.toFixed(2)}deg) scale(1.08)`;
  ghostRaf = requestAnimationFrame(ghostLoop);
}

function setGhostTarget(e) {
  if (!drag) return;
  drag.tx = e.clientX - drag.offX;
  drag.ty = e.clientY - drag.offY;
}

function updateDragHover(x, y) {
  clearDropMarks();
  const el = document.elementFromPoint(x, y);
  const target = el && el.closest('[data-drop]');
  if (!target || target.dataset.drop !== 'slot') return;
  const side = target.dataset.side;
  const lane = Number(target.dataset.lane);
  if (side !== 'player') {
    target.classList.add('drop-bad');
    return;
  }
  const card = selCard();
  const occupant = state && state.board.player[lane];
  if (occupant) {
    if (card && card.blood > 0 && !sel.sacs.includes(occupant.uid)) target.classList.add('drop-sac');
    else target.classList.add('drop-bad');
    return;
  }
  if (card && card.blood - sel.sacs.length > 0) target.classList.add('drop-dim');
  else target.classList.add('drop-ok');
}

function onHandPointerMove(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  if (!drag.active) {
    if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 8) return;
    startDrag(e);
  }
  e.preventDefault();
  setGhostTarget(e);
  updateDragHover(e.clientX, e.clientY);
}

function finishDrag(pointerup) {
  const d = drag;
  drag = null;
  if (!d) return;
  d.wrap.removeEventListener('pointermove', onHandPointerMove);
  d.wrap.removeEventListener('pointerup', onHandPointerUp);
  d.wrap.removeEventListener('pointercancel', onHandPointerUp);
  try { d.wrap.releasePointerCapture(d.pointerId); } catch { /* ignore */ }
  if (d.ghost) d.ghost.remove();
  d.wrap.classList.remove('dragging');
  clearDropMarks();
  return d;
}

function onHandPointerUp(e) {
  const d = drag;
  if (!d || e.pointerId !== d.pointerId) return;
  if (!d.active) {
    finishDrag();
    if (e.type !== 'pointercancel') onHandTap(d.uid);
    return;
  }
  const x = e.clientX;
  const y = e.clientY;
  finishDrag();
  if (e.type === 'pointercancel') {
    resetSel();
    updateHighlights();
    updateHint();
    return;
  }
  const el = document.elementFromPoint(x, y);
  const target = el && el.closest('[data-drop]');
  if (!target || target.dataset.drop !== 'slot') {
    // dropped on the table / hand / queue – return the card
    resetSel();
    Sound.play('cardBack');
    updateHighlights();
    updateHint();
    return;
  }
  handleDrop(Number(target.dataset.lane), target.dataset.side);
}

function handleDrop(lane, side) {
  if (!state || busy || state.phase !== 'play') {
    resetSel();
    updateHighlights();
    updateHint();
    return;
  }
  if (side !== 'player') {
    deny();
    resetSel();
    updateHighlights();
    updateHint();
    return;
  }
  onPlayerSlotClick(lane);
}

// ---------------------------------------------------------------- public API
function bindEvents() {
  els.hand.addEventListener('pointerdown', onHandPointerDown);
  els.hand.addEventListener('pointerover', (e) => {
    if (busy || !state || state.phase !== 'play' || selCard()) return;
    const wrap = e.target.closest('.hand-card');
    if (!wrap) return;
    const card = state.hand.find((c) => c.uid === wrap.dataset.uid);
    if (card) flashInfo(card);
  });
  els.hand.addEventListener('pointerout', (e) => {
    if (busy || !state || state.phase !== 'play' || selCard()) return;
    if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.hand-card')) return;
    updateHint();
  });

  for (let i = 0; i < LANES; i++) {
    slots.player[i].addEventListener('click', () => onPlayerSlotClick(i));
    slots.opp[i].addEventListener('click', () => onOppSlotClick(i));
  }
  els.deckMain.addEventListener('click', () => onDeckClick('main'));
  els.deckSquirrel.addEventListener('click', () => onDeckClick('squirrel'));
  els.bell.addEventListener('click', onBellClick);
  els.stage.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.hand-card, .slot')) e.preventDefault();
    if (sel.uid) {
      resetSel();
      updateHighlights();
      updateHint();
    }
  });
}

export function handleEscape() {
  if (drag) {
    finishDrag();
    resetSel();
    updateHighlights();
    updateHint();
    return true;
  }
  if (sel.uid) {
    resetSel();
    Sound.play('cardBack');
    updateHighlights();
    updateHint();
    return true;
  }
  return false;
}

export function start(battleIndex, deck) {
  runId++;
  battle = BATTLES[battleIndex];
  state = Engine.createBattle({ battleIndex, deck });
  busy = false;
  tauntLocked = false;
  lastTauntAt = performance.now() - 1e9;
  resetSel();
  hideOverlay();
  handEls.forEach((el) => el.remove());
  handEls.clear();
  els.fx.innerHTML = '';
  els.bubble.classList.remove('show');
  els.thinking.classList.add('hidden');
  for (const side of ['player', 'opp']) for (const s of slots[side]) { s.innerHTML = ''; s.dataset.uid = ''; }
  for (const qs of slots.queue) qs.innerHTML = '';
  scaleCur = 0;
  scaleTarget = 0;
  applyScale(0);
  if (!scaleRaf) scaleRaf = requestAnimationFrame(scaleLoop);
  render();
  Sound.play('page');
  say(battle.startQuote, 5200);
}

export function stop() {
  destroyed = true;
  runId++;
  if (drag) {
    const d = drag;
    drag = null;
    if (d.ghost) d.ghost.remove();
    d.wrap.classList.remove('dragging');
    clearDropMarks();
  }
  cancelAnimationFrame(scaleRaf);
  scaleRaf = 0;
  clearTimeout(bubbleTimer);
  clearTimeout(hintTimer);
  if (shakeAnim) shakeAnim.cancel();
}

export function resume() {
  destroyed = false;
  if (!scaleRaf) scaleRaf = requestAnimationFrame(scaleLoop);
}

export function getState() {
  return state;
}

// card element builder shared with the reward / deck / end screens
export { cardEl as buildCard };
