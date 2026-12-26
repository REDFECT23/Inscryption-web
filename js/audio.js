// Sound: synthesized effects and ambience with WebAudio (no audio files needed for SFX)
// plus the voice clips from the repository (trader + player reactions, no Leshy voice).
// Browsers only allow audio after a user gesture, so the context is created on the
// first pointer/key event. The toggle in the corner mutes everything and is saved.
import { ASSETS, VOICES } from './data.js';

const SOUND_KEY = 'leshy_sound_v1';

export const Sound = {
  ctx: null,
  master: null,
  sfxBus: null,
  ambBus: null,
  noiseBuf: null,
  enabled: true,
  voices: [],
  onToggle: null,

  init() {
    try { this.enabled = localStorage.getItem(SOUND_KEY) !== 'off'; } catch { this.enabled = true; }
    const unlock = () => this.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    window.addEventListener('touchend', unlock, { passive: true });
    this.refreshButtons();
  },

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      this.ctx = new Ctx();
    } catch {
      return;
    }
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.enabled ? 1 : 0;
    this.master.connect(c.destination);
    this.sfxBus = c.createGain();
    this.sfxBus.gain.value = 0.75;
    this.sfxBus.connect(this.master);
    this.ambBus = c.createGain();
    this.ambBus.gain.value = 0.5;
    this.ambBus.connect(this.master);

    // 2 seconds of white noise for all noisy effects
    const len = Math.floor(c.sampleRate * 2);
    this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    this.startAmbient();
    if (c.state === 'suspended') c.resume().catch(() => {});
  },

  toggle() {
    this.enabled = !this.enabled;
    try { localStorage.setItem(SOUND_KEY, this.enabled ? 'on' : 'off'); } catch { /* ignore */ }
    if (this.ctx && this.master) {
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(this.enabled ? 1 : 0, t, 0.04);
    }
    if (!this.enabled) for (const v of this.voices) v.pause();
    this.refreshButtons();
    if (this.onToggle) this.onToggle(this.enabled);
    if (this.enabled) this.play('click');
    return this.enabled;
  },

  refreshButtons() {
    for (const b of document.querySelectorAll('[data-sound-toggle]')) {
      b.classList.toggle('muted', !this.enabled);
      b.setAttribute('aria-pressed', String(this.enabled));
      b.setAttribute('title', this.enabled ? 'Звук включён' : 'Звук выключен');
    }
  },

  // ---------- ambient: low drone + wind ----------
  startAmbient() {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime;
    const out = this.ambBus;

    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 230;
    lp.Q.value = 0.6;
    lp.connect(out);

    [55, 82.4, 110.2, 164.6].forEach((f, i) => {
      const o = c.createOscillator();
      o.type = i === 2 ? 'triangle' : 'sawtooth';
      o.frequency.value = f;
      o.detune.value = (i - 1.5) * 5;
      const g = c.createGain();
      g.gain.value = [0.1, 0.055, 0.04, 0.016][i];
      o.connect(g);
      g.connect(lp);
      o.start(t);
      const lfo = c.createOscillator();
      lfo.frequency.value = 0.035 + i * 0.021;
      const lg = c.createGain();
      lg.gain.value = g.gain.value * 0.5;
      lfo.connect(lg);
      lg.connect(g.gain);
      lfo.start(t);
    });

    // brown-ish wind
    const len = Math.floor(c.sampleRate * 5);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.4;
    }
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 380;
    bp.Q.value = 0.7;
    const wg = c.createGain();
    wg.gain.value = 0.05;
    src.connect(bp);
    bp.connect(wg);
    wg.connect(out);
    src.start(t);
    const lfo1 = c.createOscillator();
    lfo1.frequency.value = 0.06;
    const lg1 = c.createGain();
    lg1.gain.value = 0.028;
    lfo1.connect(lg1);
    lg1.connect(wg.gain);
    lfo1.start(t);
    const lfo2 = c.createOscillator();
    lfo2.frequency.value = 0.09;
    const lg2 = c.createGain();
    lg2.gain.value = 140;
    lfo2.connect(lg2);
    lg2.connect(bp.frequency);
    lfo2.start(t);
  },

  // ---------- building blocks ----------
  tone({ freq, to, type = 'sine', dur = 0.2, vol = 0.3, when = 0, attack = 0.004, bus }) {
    const c = this.ctx;
    const t0 = c.currentTime + when;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(bus || this.sfxBus);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  },

  noise({ dur = 0.2, vol = 0.25, type = 'bandpass', from = 800, to, q = 1, when = 0, attack = 0.004, bus }) {
    const c = this.ctx;
    const t0 = c.currentTime + when;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(from, t0);
    if (to) f.frequency.exponentialRampToValueAtTime(Math.max(30, to), t0 + dur);
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(bus || this.sfxBus);
    src.start(t0, Math.random());
    src.stop(t0 + dur + 0.05);
  },

  // ---------- effects ----------
  play(name, arg) {
    if (!this.enabled || !this.ctx) return;
    const fn = this.sfx[name];
    if (fn) {
      try { fn.call(this, arg); } catch { /* never break the game because of audio */ }
    }
  },

  sfx: {
    click() { this.tone({ freq: 520, to: 340, type: 'triangle', dur: 0.07, vol: 0.12 }); },
    select() {
      this.tone({ freq: 300, to: 460, type: 'triangle', dur: 0.1, vol: 0.16 });
      this.noise({ dur: 0.07, vol: 0.07, from: 1800, to: 3200, q: 1.2 });
    },
    deny() {
      this.tone({ freq: 150, to: 110, type: 'square', dur: 0.12, vol: 0.09 });
      this.tone({ freq: 120, to: 90, type: 'square', dur: 0.14, vol: 0.08, when: 0.09 });
    },
    draw() { this.noise({ dur: 0.18, vol: 0.2, from: 700, to: 2600, q: 0.9, attack: 0.05 }); },
    place() {
      this.tone({ freq: 130, to: 55, type: 'sine', dur: 0.16, vol: 0.42 });
      this.noise({ dur: 0.07, vol: 0.2, type: 'lowpass', from: 1400, to: 300, q: 0.6 });
    },
    queue() {
      this.tone({ freq: 90, to: 60, type: 'sine', dur: 0.18, vol: 0.25 });
      this.noise({ dur: 0.1, vol: 0.08, from: 500, to: 250, q: 0.8 });
    },
    sacrifice() {
      this.noise({ dur: 0.16, vol: 0.3, from: 2200, to: 380, q: 1.1, attack: 0.01 });
      this.tone({ freq: 210, to: 70, type: 'sawtooth', dur: 0.22, vol: 0.14, when: 0.02 });
      this.noise({ dur: 0.1, vol: 0.16, type: 'lowpass', from: 500, to: 160, q: 0.7, when: 0.12 });
    },
    whoosh() { this.noise({ dur: 0.2, vol: 0.22, from: 320, to: 1500, q: 1.4, attack: 0.06 }); },
    hit(power = 1) {
      const p = Math.max(1, Math.min(4, power));
      this.tone({ freq: 190 - p * 15, to: 48, type: 'sine', dur: 0.2, vol: 0.4 + p * 0.04 });
      this.noise({ dur: 0.11, vol: 0.22 + p * 0.04, type: 'lowpass', from: 2200, to: 280, q: 0.5 });
      this.tone({ freq: 800, to: 300, type: 'triangle', dur: 0.05, vol: 0.1 });
    },
    die() {
      this.noise({ dur: 0.3, vol: 0.22, from: 900, to: 140, q: 0.6, attack: 0.02 });
      this.tone({ freq: 150, to: 45, type: 'sawtooth', dur: 0.3, vol: 0.14 });
    },
    scale(amount = 1) {
      const a = Math.max(1, Math.min(4, amount));
      // iron clang: inharmonic partials
      [523, 787, 1174, 1650].forEach((f, i) => {
        this.tone({ freq: f * (1 + (a - 1) * 0.02), to: f * 0.985, type: 'sine', dur: 0.75 - i * 0.12, vol: 0.2 / (i + 1) });
        this.tone({ freq: f * 2.01, type: 'triangle', dur: 0.35, vol: 0.05 / (i + 1), when: 0.005 });
      });
      this.tone({ freq: 110, to: 52, type: 'sine', dur: 0.22, vol: 0.34, when: 0.04 });
      this.noise({ dur: 0.1, vol: 0.1, type: 'highpass', from: 3500, q: 0.7 });
    },
    bell() {
      const parts = [1, 2.01, 2.98, 4.07, 5.42];
      parts.forEach((m, i) => {
        this.tone({ freq: 392 * m, to: 392 * m * 0.997, type: 'sine', dur: 1.6 - i * 0.25, vol: 0.22 / (i + 1), attack: 0.003 });
      });
      this.noise({ dur: 0.05, vol: 0.18, type: 'highpass', from: 2500, q: 0.6 });
      this.tone({ freq: 80, to: 45, type: 'sine', dur: 0.5, vol: 0.14, when: 0.05 });
    },
    cardBack() { this.noise({ dur: 0.12, vol: 0.12, from: 1200, to: 500, q: 0.8 }); },
    win() {
      [130.8, 196, 261.6, 392].forEach((f, i) => {
        this.tone({ freq: f, type: 'triangle', dur: 2.2, vol: 0.15, when: i * 0.12, attack: 0.05 });
      });
      this.noise({ dur: 1.4, vol: 0.1, type: 'highpass', from: 3000, q: 0.5, when: 0.1, attack: 0.4 });
    },
    lose() {
      [110, 82.4, 61.7].forEach((f, i) => {
        this.tone({ freq: f, to: f * 0.72, type: 'sawtooth', dur: 1.8, vol: 0.16, when: i * 0.2, attack: 0.08 });
      });
      this.noise({ dur: 1.6, vol: 0.12, type: 'lowpass', from: 400, to: 80, q: 0.6, attack: 0.3 });
    },
    page() { this.noise({ dur: 0.22, vol: 0.14, from: 900, to: 2600, q: 0.7, attack: 0.07 }); },
  },

  // ---------- voice clips ----------
  voice(kind) {
    if (!this.enabled) return;
    const list = VOICES[kind];
    if (!list || !list.length) return;
    let file = list[Math.floor(Math.random() * list.length)];
    if (list.length > 1 && this._lastVoice && this._lastVoice[kind] === file) {
      file = list[(list.indexOf(file) + 1) % list.length];
    }
    this._lastVoice = this._lastVoice || {};
    this._lastVoice[kind] = file;
    try {
      const a = new Audio(ASSETS.audio + file);
      a.volume = kind === 'trader' ? 0.4 : 0.45;
      this.voices.push(a);
      a.addEventListener('ended', () => { this.voices = this.voices.filter((v) => v !== a); });
      while (this.voices.length > 3) this.voices.shift().pause();
      const p = a.play();
      if (p && p.catch) p.catch(() => {});
    } catch { /* ignore */ }
  },
};
