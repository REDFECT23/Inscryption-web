// App shell: scenery, screens (title / map / battle / reward / end), progress
// saving in localStorage, rules & deck modals, sound toggle and the rotate hint.
import { CARDS, SIGILS, BATTLES, REWARDS, STARTER_DECK, ASSETS } from './data.js';
import { makeCard } from './rules.js';
import { Sound } from './audio.js';
import * as UI from './ui.js';
import { esc, clamp } from './util.js';

const SAVE_KEY = 'leshy_run_v1';
const STAGE_W = 1280;
const STAGE_H = 920;

const stage = document.getElementById('stage');
let run = freshRun();
let rewardBusy = false;

function freshRun() {
  return {
    started: false,
    battle: 0,
    deck: STARTER_DECK.slice(),
    games: 0,
    wins: 0,
    turns: 0,
  };
}

// ---------------------------------------------------------------- scenery
function makeWood() {
  const c = document.createElement('canvas');
  c.width = 1280; c.height = 920;
  const g = c.getContext('2d');
  g.fillStyle = '#22140b';
  g.fillRect(0, 0, c.width, c.height);
  const planks = 5;
  const ph = c.height / planks;
  for (let p = 0; p < planks; p++) {
    const y0 = p * ph;
    const base = 33 + Math.random() * 9;
    const grad = g.createLinearGradient(0, y0, 0, y0 + ph);
    grad.addColorStop(0, `hsl(${23 + Math.random() * 6}, ${40 + Math.random() * 8}%, ${(base * 0.66).toFixed(1)}%)`);
    grad.addColorStop(0.45, `hsl(${24 + Math.random() * 4}, 42%, ${(base * 0.5).toFixed(1)}%)`);
    grad.addColorStop(1, `hsl(${19 + Math.random() * 4}, 44%, ${(base * 0.32).toFixed(1)}%)`);
    g.fillStyle = grad;
    g.fillRect(0, y0, c.width, ph);

    // wood grain: wavy lines
    for (let i = 0; i < 90; i++) {
      const gy = y0 + Math.random() * ph;
      const amp = 2 + Math.random() * 9;
      const freq = 0.0016 + Math.random() * 0.0042;
      const ph0 = Math.random() * 6.28;
      g.beginPath();
      for (let x = 0; x <= c.width; x += 14) {
        const y = gy + Math.sin(x * freq + ph0) * amp + Math.sin(x * freq * 3.3 + ph0 * 2.1) * amp * 0.28;
        if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      const dark = Math.random() < 0.58;
      g.strokeStyle = dark
        ? `rgba(10,5,2,${(0.05 + Math.random() * 0.17).toFixed(3)})`
        : `rgba(255,190,120,${(0.018 + Math.random() * 0.045).toFixed(3)})`;
      g.lineWidth = 0.6 + Math.random() * 2.4;
      g.stroke();
    }
    // knots
    for (let k = 0; k < 2; k++) {
      const kx = Math.random() * c.width;
      const ky = y0 + 40 + Math.random() * (ph - 80);
      const kr = 8 + Math.random() * 16;
      for (let r = 4; r > 0; r--) {
        g.beginPath();
        g.ellipse(kx, ky, kr * r * 0.6, kr * r * 0.24, 0, 0, Math.PI * 2);
        g.strokeStyle = `rgba(10,5,2,${0.16 / r + 0.04})`;
        g.lineWidth = 1.4;
        g.stroke();
      }
    }
    // seams between planks
    g.fillStyle = 'rgba(5,2,1,.88)';
    g.fillRect(0, y0, c.width, p === 0 ? 2 : 4);
    g.fillStyle = 'rgba(255,205,150,.055)';
    g.fillRect(0, y0 + 5, c.width, 2);
  }
  // vertical joints
  for (let i = 0; i < 7; i++) {
    const x = Math.random() * c.width;
    const p = Math.floor(Math.random() * planks);
    g.fillStyle = 'rgba(5,2,1,.75)';
    g.fillRect(x, p * ph + 2, 3, ph - 4);
    g.fillStyle = 'rgba(255,205,150,.04)';
    g.fillRect(x + 4, p * ph + 4, 2, ph - 8);
  }
  // darkening towards the edges
  const vg = g.createRadialGradient(c.width / 2, c.height * 0.44, c.height * 0.12, c.width / 2, c.height * 0.5, c.height * 0.82);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(0.7, 'rgba(0,0,0,.28)');
  vg.addColorStop(1, 'rgba(0,0,0,.62)');
  g.fillStyle = vg;
  g.fillRect(0, 0, c.width, c.height);
  document.getElementById('bg-wood').style.backgroundImage = `url(${c.toDataURL('image/jpeg', 0.88)})`;
}

function makeDust() {
  const box = document.getElementById('bg-dust');
  const n = 16;
  let html = '';
  for (let i = 0; i < n; i++) {
    const left = Math.random() * 100;
    const top = 20 + Math.random() * 80;
    const dur = 12 + Math.random() * 16;
    const delay = -Math.random() * 24;
    const size = 2 + Math.random() * 3;
    const dx = (Math.random() * 120 - 60).toFixed(0);
    html += `<i style="left:${left.toFixed(1)}%;top:${top.toFixed(1)}%;width:${size.toFixed(1)}px;height:${size.toFixed(1)}px;animation-duration:${dur.toFixed(1)}s;animation-delay:${delay.toFixed(1)}s;--dx:${dx}px"></i>`;
  }
  box.innerHTML = html;
}

function fitStage() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const s = Math.min(vw / STAGE_W, vh / STAGE_H);
  const ox = (vw - STAGE_W * s) / 2;
  const oy = (vh - STAGE_H * s) / 2;
  stage.style.transform = `translate(${ox.toFixed(2)}px, ${oy.toFixed(2)}px) scale(${s.toFixed(4)})`;
  checkRotate();
}

function checkRotate() {
  const portrait = window.innerHeight > window.innerWidth;
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  const hint = document.getElementById('rotate-hint');
  const ok = document.body.classList.contains('rotate-ok');
  hint.classList.toggle('show', portrait && small && !ok);
}

// ---------------------------------------------------------------- sound buttons
const SND_ON = '<svg class="snd-on" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 9.2v5.6h3.8l4.9 4V5.2l-4.9 4H3.5z" fill="currentColor" stroke="none"/><path d="M15.6 8.6a5 5 0 0 1 0 6.8"/><path d="M18.3 6a8.7 8.7 0 0 1 0 12"/></svg>';
const SND_OFF = '<svg class="snd-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 9.2v5.6h3.8l4.9 4V5.2l-4.9 4H3.5z" fill="currentColor" stroke="none"/><path d="M16 9.2l5.2 5.6M21.2 9.2L16 14.8"/></svg>';

function setupSoundButtons() {
  for (const b of document.querySelectorAll('[data-sound-toggle]')) {
    b.innerHTML = SND_ON + SND_OFF;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      Sound.toggle();
    });
  }
}

// ---------------------------------------------------------------- screens
function showScreen(name) {
  if (name !== 'battle') UI.stop();
  for (const s of document.querySelectorAll('.screen')) s.classList.remove('active');
  const el = document.getElementById('screen-' + name);
  if (el) el.classList.add('active');
  stage.dataset.screen = name;
}

function goTitle() {
  Sound.play('click');
  showTitle();
}

function showTitle() {
  const cont = document.getElementById('btn-continue');
  cont.hidden = !(run.started && run.battle < BATTLES.length);
  showScreen('title');
}

function startNewRun() {
  run = freshRun();
  run.started = true;
  run.games = 0;
  saveRun();
  goMap();
}

function goMap() {
  run.started = true;
  saveRun();
  renderMap();
  showScreen('map');
}

function saveRun() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(run)); } catch { /* private mode */ }
}

function loadRun() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return;
    const d = JSON.parse(raw);
    if (!d || typeof d !== 'object') return;
    const deck = Array.isArray(d.deck) ? d.deck.filter((id) => CARDS[id] && !CARDS[id].token) : [];
    run = {
      started: !!d.started,
      battle: clamp(Number(d.battle) || 0, 0, BATTLES.length - 1),
      deck: deck.length ? deck : STARTER_DECK.slice(),
      games: Number(d.games) || 0,
      wins: Number(d.wins) || 0,
      turns: Number(d.turns) || 0,
    };
  } catch {
    run = freshRun();
  }
}

// ---------------------------------------------------------------- map
const MAP_POINTS = [
  [120, 430], [330, 200], [545, 450], [765, 190], [975, 420],
];

function roadPath(pts) {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const dx = x1 - x0;
    d += ` C${(x0 + dx * 0.5).toFixed(0)} ${y0}, ${(x0 + dx * 0.5).toFixed(0)} ${y1}, ${x1} ${y1}`;
  }
  return d;
}

function renderMap() {
  const box = document.getElementById('map-path');
  const cur = run.battle;
  let svg = `<svg viewBox="0 0 1080 640" aria-hidden="true">
    <path d="${roadPath(MAP_POINTS)}" fill="none" stroke="#120a05" stroke-width="26" stroke-linecap="round" opacity=".8"/>
    <path d="${roadPath(MAP_POINTS)}" fill="none" stroke="#6b4c2c" stroke-width="8" stroke-dasharray="2 20" stroke-linecap="round" opacity=".75"/>
  </svg>`;
  let nodes = '';
  BATTLES.forEach((b, i) => {
    const [x, y] = MAP_POINTS[i];
    const cls = i < cur ? 'done' : i === cur ? 'current' : 'locked';
    nodes += `<div class="map-node ${cls}" data-i="${i}" style="left:${x}px;top:${y}px">
      <div class="node-circle">${i < cur ? '★' : i + 1}</div>
      <div class="node-name">${esc(b.title)}</div>
      <div class="node-sub">${esc(b.subtitle)}</div>
      ${cls === 'current' ? '<div class="node-cta">В бой</div>' : ''}
    </div>`;
  });
  box.innerHTML = svg + nodes;
  document.getElementById('map-deck-count').textContent = `(${run.deck.length})`;
}

function bindMap() {
  document.getElementById('map-path').addEventListener('click', (e) => {
    const node = e.target.closest('.map-node');
    if (!node) return;
    if (!node.classList.contains('current')) {
      Sound.play('deny');
      return;
    }
    Sound.play('click');
    startBattle(run.battle);
  });
}

// ---------------------------------------------------------------- battle
function startBattle(index) {
  run.battle = index;
  run.started = true;
  run.games++;
  saveRun();
  UI.resume();
  showScreen('battle');
  UI.start(index, run.deck);
}

function handleWin(state) {
  run.wins++;
  run.turns += state.turn;
  saveRun();
  if (run.battle >= BATTLES.length - 1) {
    showEnd();
    return;
  }
  openReward(run.battle);
}

function handleRetry() {
  startBattle(run.battle);
}

// ---------------------------------------------------------------- reward
function openReward(battleIndex) {
  rewardBusy = false;
  const wrap = document.getElementById('reward-cards');
  const picks = REWARDS[battleIndex] || [];
  document.querySelector('.reward-sub').textContent = 'Возьми одну карту — она останется в колоде до конца пути.';
  document.getElementById('reward-deck-count').textContent = String(run.deck.length + 1);
  document.getElementById('reward-kicker').textContent = `Партия выиграна · ${BATTLES[battleIndex].title}`;
  wrap.innerHTML = '';
  picks.forEach((id) => {
    const def = CARDS[id];
    const btn = document.createElement('button');
    btn.className = 'reward-card';
    btn.dataset.id = id;
    const card = makeCard(id, 'player');
    const inner = UI.buildCard(card);
    btn.appendChild(inner);
    const sig = def.sigils.length ? ' · ' + def.sigils.map((s) => SIGILS[s].name).join(', ') : '';
    btn.insertAdjacentHTML('beforeend',
      `<span class="reward-name">${esc(def.name)}</span><span class="reward-desc">${def.atk}/${def.hp} · ${def.blood} ${def.blood === 1 ? 'кровь' : 'крови'}${esc(sig)}</span>`);
    btn.addEventListener('click', () => pickReward(id, btn));
    wrap.appendChild(btn);
  });
  showScreen('reward');
  setTimeout(() => Sound.voice('trader'), 350);
}

function pickReward(id, btn) {
  if (rewardBusy) return;
  rewardBusy = true;
  run.deck.push(id);
  run.battle = Math.min(BATTLES.length - 1, run.battle + 1);
  saveRun();
  Sound.play('place');
  btn.classList.add('picked');
  for (const other of document.querySelectorAll('.reward-card')) {
    if (other !== btn) other.classList.add('faded');
  }
  const def = CARDS[id];
  document.querySelector('.reward-sub').textContent = `«${def.name}» отправляется в колоду.`;
  setTimeout(() => goMap(), 1150);
}

// ---------------------------------------------------------------- end screen
function showEnd() {
  document.getElementById('end-quote').textContent = BATTLES[BATTLES.length - 1].winQuote;
  document.getElementById('end-stats').innerHTML = `
    <div class="stat"><b>${run.wins}</b><span>побед</span></div>
    <div class="stat"><b>${run.games}</b><span>${run.games === 1 ? 'партия' : run.games < 5 ? 'партии' : 'партий'}</span></div>
    <div class="stat"><b>${run.deck.length}</b><span>карт в колоде</span></div>
  `;
  const deck = document.getElementById('end-deck');
  deck.innerHTML = '';
  const sorted = run.deck.slice().sort((a, b) => (CARDS[b].blood - CARDS[a].blood) || (CARDS[b].atk - CARDS[a].atk));
  for (const id of sorted) {
    const el = UI.buildCard(makeCard(id, 'player'));
    el.classList.add('mini');
    deck.appendChild(el);
  }
  showScreen('end');
}

// ---------------------------------------------------------------- modals
function openModal(html) {
  const m = document.getElementById('modal');
  document.getElementById('modal-content').innerHTML = html;
  m.classList.remove('hidden');
  Sound.play('page');
}
function closeModal() {
  document.getElementById('modal').classList.add('hidden');
}

function openRules() {
  Sound.play('click');
  const sigils = Object.entries(SIGILS).map(([, s]) => `
    <div class="sigil-row">
      <div class="sigil-ico"><img src="${ASSETS.sigils}${s.icon}" alt=""></div>
      <div><b>${esc(s.name)}</b><span>${esc(s.desc)}</span></div>
    </div>`).join('');
  openModal(`
    <h3>Как играть</h3>
    <p class="lead">Ты играешь против Лешего за старым столом. Побеждает тот, кто первым наберёт 5 очков на своей чаше весов.</p>
    <h4>Ход</h4>
    <ul>
      <li><b>Начало хода.</b> Возьми одну карту: существо из колоды или бесплатную белку. Белки не кончаются.</li>
      <li><b>Жертвы.</b> Чтобы выложить существо, заплати за него кровью: принеси в жертву столько своих существ на столе, сколько капель в углу карты. Белка — идеальная жертва, но подойдёт любой свой зверь.</li>
      <li><b>Как выложить карту.</b> Нажми на карту в руке, затем отметь жертвы на своём столе и выбери свободный слот. Или просто перетащи карту: на существо — чтобы принести его в жертву, на пустой слот — чтобы выложить.</li>
      <li><b>Колокол.</b> Закончив, ударь в колокол: твои существа атакуют слева направо, затем из очереди выходят звери Лешего, затем атакуют они.</li>
      <li><b>Весы.</b> Если напротив атакующего пустой слот, урон уходит на чашу. Когда существа стоят друг напротив друга, они бьются: каждый наносит урон, равный своей атаке.</li>
      <li><b>Очередь Лешего.</b> Верхний ряд показывает, какие звери выйдут на стол и через сколько ходов (число на карте). Только что вышедший зверь не атакует в этот же ход.</li>
      <li><b>Колода.</b> Когда колода существ заканчивается, в неё возвращаются погибшие и принесённые в жертву карты.</li>
    </ul>
    <h4>Сигилы</h4>
    <div class="sigil-list">${sigils}</div>
    <h4>Путь</h4>
    <p>Пять партий нарастающей сложности. После победы выбери одну новую карту в колоду. Проигрыш не отнимает прогресс: партию можно повторить.</p>
  `);
}

function openDeckModal() {
  Sound.play('click');
  const counts = new Map();
  for (const id of run.deck) counts.set(id, (counts.get(id) || 0) + 1);
  const ids = [...counts.keys()].sort((a, b) => (CARDS[b].blood - CARDS[a].blood) || (CARDS[b].atk - CARDS[a].atk));
  let html = `<h3>Твоя колода</h3><p class="lead">${run.deck.length} карт. Символы внизу карты — сигилы, их описание есть в правилах.</p><div class="deck-grid">`;
  for (const id of ids) {
    const def = CARDS[id];
    const el = UI.buildCard(makeCard(id, 'player'));
    html += `<div class="deck-item">${el.outerHTML}<span>${esc(def.name)}${counts.get(id) > 1 ? ' ×' + counts.get(id) : ''}</span></div>`;
  }
  html += '</div>';
  openModal(html);
}

// ---------------------------------------------------------------- boot
function bindStatic() {
  document.getElementById('btn-new').addEventListener('click', () => {
    Sound.play('click');
    startNewRun();
  });
  document.getElementById('btn-continue').addEventListener('click', () => {
    Sound.play('click');
    goMap();
  });
  document.getElementById('btn-howto').addEventListener('click', openRules);
  document.getElementById('btn-rules').addEventListener('click', openRules);
  document.getElementById('btn-map-title').addEventListener('click', goTitle);
  document.getElementById('btn-end-title').addEventListener('click', goTitle);
  document.getElementById('btn-battle-menu').addEventListener('click', goTitle);
  document.getElementById('btn-deck').addEventListener('click', openDeckModal);
  document.getElementById('btn-again').addEventListener('click', () => {
    Sound.play('click');
    startNewRun();
  });
  document.getElementById('btn-rotate-ok').addEventListener('click', () => {
    document.body.classList.add('rotate-ok');
    checkRotate();
  });
  document.getElementById('modal-close').addEventListener('click', () => { Sound.play('cardBack'); closeModal(); });
  document.getElementById('modal').addEventListener('click', (e) => {
    if (e.target.id === 'modal') closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const modal = document.getElementById('modal');
      if (!modal.classList.contains('hidden')) {
        closeModal();
        return;
      }
      UI.handleEscape();
    } else if (e.key === 'm' || e.key === 'M' || e.key === 'ь' || e.key === 'Ь') {
      Sound.toggle();
    }
  });
  bindMap();
}

function boot() {
  makeWood();
  makeDust();
  setupSoundButtons();
  Sound.init();
  UI.init({
    onWin: handleWin,
    onRetry: handleRetry,
    onExit: goTitle,
  });
  bindStatic();
  loadRun();
  if (new URLSearchParams(location.search).has('debug')) {
    // test helpers for tools/manual QA (?debug=1): jump to screens without playing
    window.__leshy = {
      run: () => run,
      win: () => {
        run.wins++;
        run.turns += 8;
        saveRun();
        if (run.battle >= BATTLES.length - 1) showEnd();
        else openReward(run.battle);
      },
      reward: (i) => openReward(i ?? run.battle),
      end: () => showEnd(),
      map: () => goMap(),
      startBattle: (i) => startBattle(i ?? run.battle),
      state: () => UI.getState(),
    };
  }
  fitStage();
  window.addEventListener('resize', fitStage);
  window.addEventListener('orientationchange', () => setTimeout(fitStage, 120));
  showTitle();
}

boot();
