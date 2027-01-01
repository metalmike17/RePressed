// Turntables and scratch mixer. Pure JS so the live decks and the tests run the same code.
import { coefs, clamp } from './dsp.js';

// Scripted scratches. Each maps time in beats to [how far the record has moved from the
// cue, in beats of audio; crossfader open (1) or closed (0)].
const tri = x => { x -= Math.floor(x); return x < 0.5 ? x * 2 : 2 - x * 2; }, ease = x => (1 - Math.cos(Math.PI * x)) / 2;
export const SCRATCHES = {
  baby:      { name: 'Baby', beats: 2, f: t => [0.42 * ease(tri(t * 2)), 1] },
  chirp:     { name: 'Chirp', beats: 2, f: t => { const x = tri(t * 2); return [0.45 * ease(x), x < 0.78 ? 1 : 0]; } },
  scribble:  { name: 'Scribble', beats: 1, f: t => [0.12 + 0.09 * Math.sin(2 * Math.PI * t * 6), 1] },
  transform: { name: 'Transformer', beats: 2, f: t => [0.75 * ease(tri(t / 2)), (t * 4) % 1 < 0.55 ? 1 : 0] },
  flare:     { name: 'Flare', beats: 2, f: t => { const x = (t * 2) % 1; return [0.5 * ease(tri(t)), Math.abs(x - 0.5) < 0.07 ? 0 : 1]; } },
  crab:      { name: 'Crab', beats: 2, f: t => { const x = (t * 2) % 1; return [0.55 * ease(tri(t)), x > 0.35 && x < 0.95 ? ((x - 0.35) * 6.67) % 1 < 0.6 ? 1 : 0 : 1]; } },
  tear:      { name: 'Tear', beats: 2, f: t => { const x = (t * 2) % 2; return [x < 1 ? 0.45 * ease(x) : 0.45 - 0.225 * (ease(Math.min(1, (x - 1) / 0.4)) + ease(clamp((x - 1.55) / 0.4, 0, 1))), 1]; } },
  stab:      { name: 'Stab', beats: 1, f: t => { const x = (t * 2) % 1; return [x < 0.5 ? 0.38 * ease(x * 2) : 0.38 * (1 - ease(x * 2 - 1)), x < 0.5 ? 1 : 0]; } },
};

// What a quick tap on the record plays: one short push, then back with the sound cut.
const TAP = { beats: 0.5, f: t => [t < 0.25 ? 0.3 * ease(t * 4) : 0.3 * (1 - ease(t * 4 - 1)), t < 0.25 ? 1 : 0] };

// How the record feels: [grip of the hand, spin-up, spin-down], in seconds.
export const WEIGHTS = { light: [0.002, 0.09, 0.11], medium: [0.003, 0.16, 0.2], heavy: [0.007, 0.32, 0.5] };

export class Deck {
  constructor(fs) { this.fs = fs; this.L = this.R = null; this.k = 1; this.pos = 0; this.vel = 0; this.motor = false; this.held = false; this.target = 0; this.pitch = 1; this.slip = 1; this.hp = [0, 0]; this.cues = new Array(8).fill(null); this.routine = null; this.cut = 1; this.out = [0, 0]; this.stay = false; this.ghost = this.gv = 0; this.togo = this.step = 0; this.since = 1e9; this.span = fs * 0.012; this.dip = 1; this.last = [0, 0]; this.now = [0, 0]; this.lock = null; this.clock = 0; this.off = Infinity; this.ts = null; this.home = null; this.hook = null; this.roll = false; this.loop = null; this.feel = WEIGHTS.medium; }
  load(L, R, rate) { this.L = L; this.R = R; this.k = rate / this.fs; this.rate = rate; this.pos = 0; this.vel = 0; this.motor = this.held = false; this.cues.fill(null); this.routine = null; this.togo = 0; this.lock = null; this.home = { L, R, rate, k: this.k }; this.hook = null; this.roll = false; this.loop = null; }
  get time() { return this.L ? this.pos / this.rate : 0; }
  // Jumping keeps the last sound value and fades from it, so a jump never clicks.
  jump(p) { this.pos = clamp(p, 0, Math.max(0, (this.L?.length || 1) - 2)); this.target = this.pos; this.togo = 0; this.dip = 0; this.last[0] = this.now[0]; this.last[1] = this.now[1]; }
  seek(s) { if (this.hook) this.setLock(null); if (this.lock !== null) { this.lock = s * this.rate; return this.jump(this.lock); } this.jump(s * this.rate); this.ghost = this.pos; }
  // With a word locked, every touch starts from its first sample and letting go waits there,
  // while the ghost keeps time for when the lock comes off.
  setLock(s) {
    if (!this.L) return; if (s === null) { if (this.lock === null) return; this.lock = null; this.roll = false; if (this.hook) { Object.assign(this, this.home); this.hook = null; this.jump(this.ghost); this.vel = this.motor ? this.gv : 0; return; } if (!this.held && this.motor && this.stay) { const v = this.gv; this.jump(this.ghost); this.vel = v; } return; }
    if (this.lock === null && !this.held) { this.ghost = this.pos; this.gv = this.vel; } this.lock = clamp(s * this.rate, 0, this.L.length - 2); if (!this.held) { this.jump(this.lock); this.vel = 0; }
  }
  // A hook is a short cut from any song. It sits on the deck like a record of its own, locked
  // to its first word, until the lock comes off and the real record is back in time.
  useHook(h, play) {
    if (!this.home) return; this.routine = null; this.cut = 1; if (this.lock === null && !this.held) { this.ghost = this.pos; this.gv = this.vel; } this.held = false; this.togo = 0;
    const from = [this.now[0], this.now[1]]; this.hook = h.id; this.L = h.L; this.R = h.R; this.rate = h.rate; this.k = h.rate / this.fs; this.lock = h.pre * h.rate; this.now[0] = from[0]; this.now[1] = from[1]; this.jump(this.lock); this.roll = play; this.vel = play ? this.pitch : 0;
  }
  hold() { if (!this.held && this.lock === null) { this.ghost = this.pos; this.gv = this.vel; } this.held = true; } // the ghost is where the song would be without the scratch
  grab() { this.hold(); this.roll = false; if (this.lock !== null) this.jump(this.lock); this.off = Infinity; this.ts = null; this.target = this.pos; this.routine = null; this.cut = 1; this.togo = 0; this.since = 1e9; this.span = this.fs * 0.012; }
  move(seconds, ts) { // finger positions arrive in steps, 60 to 120 a second: glide between them or the steps are heard as a buzz
    if (!this.held || this.routine || !this.L) return; const { fs } = this; if (this.since < fs * 0.05) this.span += (clamp(this.since, fs * 0.002, fs * 0.03) - this.span) * 0.3;
    this.since = 0; this.togo += seconds * this.rate; let left = this.span * 1.15;
    if (Number.isFinite(ts)) { // the hand's own clock: a message that arrives late is caught up, so delivery hiccups do not bend the scratch
      const t = ts / 1000 * fs; if (this.ts !== null && t > this.ts && t - this.ts < fs * 0.05) this.beat += (clamp(t - this.ts, fs * 0.001, fs * 0.02) - this.beat) * 0.3; else if (this.ts === null) this.beat = fs * 0.008;
      this.ts = t; this.off = Math.min(this.off + fs * 0.00005, this.clock - t); left = Math.max(t + this.off + this.beat + fs * 0.0015 - this.clock, fs * 0.0015);
    }
    this.step = Math.abs(this.togo) / left;
  }
  release() { if (!this.held) return; this.held = false; if (this.lock !== null) { this.togo = 0; this.slip = 1; return; } this.slip = 0; this.togo = 0; if (this.stay && this.motor && this.L) { const g = this.ghost, v = this.gv; this.jump(g); this.vel = v; this.slip = 1; } } // the platter keeps turning under the slipmat
  scratch(key, bpm, loop = false, from = null) { const s = key === 'tap' ? TAP : SCRATCHES[key]; if (!s || !this.L) return; this.hold(); this.roll = false; if (this.lock !== null) from = this.lock / this.rate; if (from !== null) this.jump(from * this.rate); this.routine = { s, t: 0, step: bpm / 60 / this.fs, beat: 60 / bpm * this.rate, from: this.pos, loop }; }
  stopScratch() { if (this.routine) { this.target = this.pos; this.routine = null; this.cut = 1; this.release(); } }
  read(a, p) { // cubic interpolation
    const i = p | 0, f = p - i, n = a.length, y0 = a[i > 0 ? i - 1 : 0], y1 = a[i], y2 = a[i + 1 < n ? i + 1 : n - 1], y3 = a[i + 2 < n ? i + 2 : n - 1];
    return y1 + 0.5 * f * (y2 - y0 + f * (2 * y0 - 5 * y1 + 4 * y2 - y3 + f * (3 * (y1 - y2) + y3 - y0)));
  }
  tick() { // one output sample into this.out
    const o = this.out, { fs, k, L, R } = this; if (!L) { o[0] = o[1] = 0; return; }
    let goal; this.clock++;
    if (this.routine) { const r = this.routine, [d, c] = r.s.f(r.t); this.target = clamp(r.from + d * r.beat, 0, L.length - 2); this.cut += (c - this.cut) * 0.03; r.t += r.step; if (r.t >= r.s.beats) { if (r.loop) r.t -= r.s.beats; else this.stopScratch(); } } else this.cut += (1 - this.cut) * 0.03;
    if (this.held || this.lock !== null) { this.gv += ((this.motor ? this.pitch : 0) - this.gv) * (1 - Math.exp(-1 / (fs * this.feel[1]))); this.ghost = Math.min(this.home.L.length - 2, this.ghost + this.gv * this.home.k); if (this.loop && this.ghost >= this.loop.b) this.ghost -= this.loop.b - this.loop.a; }
    this.since++; let ahead = 0; if (this.togo) { const d = Math.abs(this.togo) <= this.step ? this.togo : Math.sign(this.togo) * this.step; this.togo -= d; ahead = d; this.target = clamp(this.target + d, 0, L.length - 2); }
    if (this.held) { goal = clamp((this.target - this.pos) / (k * fs * this.feel[0]) + ahead / k, -24, 24); this.vel += (goal - this.vel) * (1 - Math.exp(-1 / (fs * 0.0008))); }
    else if (this.lock !== null && this.roll) { this.vel = this.pitch; if (this.pos >= L.length - 3) this.roll = false; }
    else if (this.lock !== null) { this.vel *= Math.exp(-1 / (fs * 0.008)); if (Math.abs(this.vel) < 1e-4) this.vel = 0; }
    else { goal = this.motor ? this.pitch : 0; this.slip = Math.min(1, this.slip + 1 / (fs * 0.15)); const tau = this.slip < 1 && this.motor ? 0.035 : this.motor ? this.feel[1] : this.feel[2]; this.vel += (goal - this.vel) * (1 - Math.exp(-1 / (fs * tau))); if (Math.abs(goal - this.vel) < 1e-4) this.vel = goal; }
    const from = this.pos; let to = from + this.vel * k; if (to < 0) { to = 0; this.vel = 0; } if (to > L.length - 2) { to = L.length - 2; this.vel = 0; if (!this.held) this.motor = false; }
    // Moving faster than normal squeezes the sound upward: average the samples passed over.
    const m = Math.min(24, Math.max(1, Math.ceil(Math.abs(to - from)))); let l = 0, r = 0; for (let j = 1; j <= m; j++) { const p = from + (to - from) * j / m; l += this.read(L, p); r += this.read(R, p); }
    this.pos = to; const g = Math.min(1, Math.abs(this.vel) * 5) / m; l *= g; r *= g; // a cartridge only makes sound while the record moves
    this.hp[0] += (l - this.hp[0]) * 0.0025; this.hp[1] += (r - this.hp[1]) * 0.0025; this.dip += (1 - this.dip) * 0.008; for (let c = 0; c < 2; c++) { const x = (c ? r : l) - this.hp[c]; o[c] = this.now[c] = x * this.dip + this.last[c] * (1 - this.dip); }
    if (this.loop && !this.held && this.lock === null && to >= this.loop.b && from < this.loop.b) this.jump(to - (this.loop.b - this.loop.a));
  }
}

class Filter { // stereo biquad, one sample at a time
  constructor() { this.k = [1, 0, 0, 0, 0]; this.z = new Float64Array(4); }
  run(x, c) { const [b0, b1, b2, a1, a2] = this.k, z = this.z, i = c * 2, y = b0 * x + z[i]; z[i] = b1 * x - a1 * y + z[i + 1]; z[i + 1] = b2 * x - a2 * y; if (Math.abs(z[i]) < 1e-20) z[i] = 0; return y; }
}
export const CHANNEL = { trim: 0, low: 0, mid: 0, high: 0, filter: 0, fader: 1 };
class Strip {
  constructor(fs) { this.fs = fs; this.f = Array.from({ length: 5 }, () => new Filter()); this.g = 1; this.peak = 0; this.set({ ...CHANNEL }); }
  set(p) { // filter: below 0 closes a low-pass, above 0 raises a high-pass
    this.p = p; const fs = this.fs, kill = d => d <= -11.5 ? -36 : d; this.f[0].k = coefs('ls', 220, fs, 0.7, kill(p.low)); this.f[1].k = coefs('peak', 1000, fs, 0.5, kill(p.mid)); this.f[2].k = coefs('hs', 3800, fs, 0.7, kill(p.high));
    const x = p.filter, off = Math.abs(x) < 0.03; this.f[3].k = off ? [1, 0, 0, 0, 0] : coefs(x < 0 ? 'lp' : 'hp', x < 0 ? 18000 * Math.pow(0.008, -x) : 25 * Math.pow(240, x), fs, 1.1); this.want = Math.pow(10, p.trim / 20) * p.fader * p.fader;
  }
  run(o) { this.g += (this.want - this.g) * 0.004; for (let c = 0; c < 2; c++) { let x = o[c] * this.g; for (let i = 0; i < 4; i++) x = this.f[i].run(x, c); o[c] = x; const a = Math.abs(x); if (a > this.peak) this.peak = a; } }
}

// x from 0 (left) to 1 (right). Sharp is a scratch curve: fully open just off the edge.
export function crossfade(x, sharp) { if (!sharp) return [Math.cos(x * Math.PI / 2), Math.sin(x * Math.PI / 2)]; const e = 0.05; return [clamp((1 - x) / e, 0, 1), clamp(x / e, 0, 1)]; }

export class Mixer {
  constructor(fs) {
    this.fs = fs; this.decks = [new Deck(fs), new Deck(fs)]; this.strips = [new Strip(fs), new Strip(fs)]; this.x = 0.5; this.sharp = true; this.swap = false; this.xg = [1, 1]; this.bpm = 92; this.master = 0.85; this.peak = [0, 0];
    this.fx = { echo: false, flanger: false, stutter: false, brake: false }; this.fxDeck = 0; this.wet = { echo: 0, flanger: 0 }; const B = Math.ceil(fs * 2.2); this.echo = [new Float32Array(B), new Float32Array(B)]; this.fl = [new Float32Array(2048), new Float32Array(2048)]; this.roll = [new Float32Array(B), new Float32Array(B)]; this.B = B; this.w = this.fw = this.rw = 0; this.lfo = 0; this.rollAt = 0; this.rollLen = 1; this.lim = 1; this.cutting = false; this.drums = new Drums(fs); this.grit = new Grit(fs); this.sum = [0, 0];
  }
  setFx(name, on) { if (name === 'stutter' && on && !this.fx.stutter) { this.rollLen = Math.min(this.B - 1, Math.round(this.fs * 60 / this.bpm / 4)); this.rollAt = 0; } if (name === 'brake' && on !== this.fx.brake) { const d = this.decks[this.fxDeck]; if (on) { this.braked = d.motor ? d : null; d.motor = false; } else if (this.braked) { this.braked.motor = true; this.braked = null; } } this.fx[name] = on; }
  effects(o) {
    const { fs, B, wet, fx } = this; wet.echo += ((fx.echo ? 1 : 0) - wet.echo) * 0.001; wet.flanger += ((fx.flanger ? 1 : 0) - wet.flanger) * 0.002; this.lfo = (this.lfo + 0.25 / fs) % 1;
    const d = Math.min(B - 1, Math.round(fs * 60 / this.bpm * 0.75)), er = (this.w - d + B) % B, fd = (0.0012 + 0.0035 * (1 + Math.sin(2 * Math.PI * this.lfo)) / 2) * fs, fp = (this.fw - fd + 2048) % 2048, f0 = fp | 0, ff = fp - f0;
    for (let c = 0; c < 2; c++) {
      let x = o[c];
      if (fx.stutter) { const i = this.rollAt % this.rollLen; x = this.roll[c][(this.rw - this.rollLen + i + B) % B] * Math.min(1, i / 60, (this.rollLen - i) / 60); } else this.roll[c][this.rw] = x;
      const fv = this.fl[c][f0] * (1 - ff) + this.fl[c][(f0 + 1) % 2048] * ff; this.fl[c][this.fw] = x + fv * 0.55 * wet.flanger; x += fv * 0.8 * wet.flanger;
      const e = this.echo[c][er]; this.echo[c][this.w] = x * wet.echo + e * 0.55; if (Math.abs(this.echo[c][this.w]) < 1e-15) this.echo[c][this.w] = 0; o[c] = x + e * 0.7;
    }
    if (fx.stutter) this.rollAt++; else this.rw = (this.rw + 1) % B; this.w = (this.w + 1) % B; this.fw = (this.fw + 1) % 2048;
  }
  process(L, R, n) {
    const want = crossfade(this.swap ? 1 - this.x : this.x, this.sharp); if (this.cutting) want[this.fxDeck] = 0;
    for (let i = 0; i < n; i++) {
      let l = 0, r = 0;
      for (let d = 0; d < 2; d++) { const k = this.decks[d]; k.tick(); this.strips[d].run(k.out); this.xg[d] += (want[d] - this.xg[d]) * 0.02; const g = this.xg[d] * k.cut; k.out[0] *= g; k.out[1] *= g; if (d === this.fxDeck) this.effects(k.out); l += k.out[0]; r += k.out[1]; }
      const h = this.drums.tick(), o = this.sum; o[0] = l + h[0]; o[1] = r + h[1]; this.grit.run(o, this.decks[0].motor || this.decks[1].motor); l = o[0]; r = o[1]; l *= this.master; r *= this.master; const p = Math.max(Math.abs(l), Math.abs(r)) * this.lim, c = 0.96; if (p > c) this.lim *= c / p; else this.lim += (1 - this.lim) * 0.00004; l *= this.lim; r *= this.lim;
      if (Math.abs(l) > this.peak[0]) this.peak[0] = Math.abs(l); if (Math.abs(r) > this.peak[1]) this.peak[1] = Math.abs(r); L[i] = l; R[i] = r;
    }
  }
}

// The sound of an old 12-bit sampler fed from a worn record.
class Grit {
  constructor(fs) { this.fs = fs; this.amount = 0; this.dust = 0; this.reset(); }
  reset() { this.ph = 1; this.hold = [0, 0]; this.lp = [0, 0]; this.seed = 11; this.pop = 0; this.ps = 1; this.pan = 0; this.h = 0; }
  rnd() { this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff; return this.seed / 0x80000000; }
  run(o, spinning) {
    const a = this.amount; if (a > 0.004) { const rate = 30000 - 12000 * a, steps = 2 ** (12 - 4.5 * a), c = 1 - Math.exp(-2 * Math.PI * (16000 - 8500 * a) / this.fs), push = 1 + 1.6 * a, mix = Math.min(1, a * 2.5); this.ph += rate / this.fs; const take = this.ph >= 1; if (take) this.ph %= 1; for (let i = 0; i < 2; i++) { if (take) this.hold[i] = Math.round(Math.tanh(o[i] * push) / push * 1.1 * steps) / steps; this.lp[i] += (this.hold[i] - this.lp[i]) * c; o[i] += (this.lp[i] - o[i]) * mix; } }
    if (this.dust > 0.004 && spinning) { const d = this.dust, r = this.rnd(); if (r < d * 22 / this.fs) { this.pop = (0.03 + 0.25 * this.rnd() ** 4) * (0.4 + d); this.ps = this.rnd() < 0.5 ? -1 : 1; this.pan = this.rnd() - 0.5; } else if (r < d * 190 / this.fs) this.pop = Math.max(this.pop, 0.018 * this.rnd() * (0.4 + d)); const n = this.rnd() * 2 - 1; this.h += (n - this.h) * 0.3; const x = this.pop * this.ps * (0.6 + 0.4 * n) + this.h * 0.0022 * d; this.pop *= Math.exp(-1 / (this.fs * 0.0004)); o[0] += x * (1 - this.pan); o[1] += x * (1 + this.pan); }
  }
}

// A dusty boom-bap drum kit, made from scratch: no samples of anyone's records.
export const KIT = ['Kick', 'Snare', 'Hat', 'Open hat', 'Clap', 'Rim', 'Tom', 'Shaker'];
function kit(fs) {
  let seed = 7; const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; }, TAU = 2 * Math.PI;
  const make = (len, f) => { const x = new Float32Array(Math.round(len * fs)), end = x.length; let m = 0; for (let i = 0; i < end; i++) { x[i] = f(i / fs) * Math.min(1, (end - i) / (fs * 0.005)); m = Math.max(m, Math.abs(x[i])); } for (let i = 0; i < end; i++) x[i] /= m; return x; };
  const dirt = x => Math.tanh(x * 1.8), hp = a => { let l = 0; return x => { l += (x - l) * a; return x - l; }; }, lp = a => { let l = 0; return x => l += (x - l) * a; }, k = f => 1 - Math.exp(-TAU * f / fs);
  const sweep = (lo, hi, t, d) => TAU * (lo * t + (hi - lo) * d * (1 - Math.exp(-t / d))), h = k(6500), a = hp(h), b = hp(h), c = hp(k(1100)), c2 = lp(k(5200)), s = hp(k(900)), s2 = lp(k(7500)), q = hp(k(4500)), n = lp(k(3000));
  return [
    make(0.45, t => dirt(1.4 * Math.sin(sweep(52, 165, t, 0.028)) * Math.exp(-t / 0.13) + 0.25 * n(noise()) * Math.exp(-t / 0.006))),
    make(0.3, t => dirt(0.8 * Math.sin(sweep(185, 290, t, 0.015)) * Math.exp(-t / 0.055) + 1.1 * s2(s(noise())) * Math.exp(-t / 0.075))),
    make(0.08, t => a(noise()) * Math.exp(-t / 0.018)), make(0.42, t => b(noise()) * Math.exp(-t / 0.13)),
    make(0.28, t => c2(c(noise())) * (Math.exp(-(t % 0.011) / 0.004) * (t < 0.033) + Math.exp(-Math.max(0, t - 0.033) / 0.06) * (t >= 0.033))),
    make(0.07, t => dirt(Math.sin(TAU * 1720 * t) + 0.7 * Math.sin(TAU * 810 * t)) * Math.exp(-t / 0.012)), make(0.5, t => dirt(1.2 * Math.sin(sweep(92, 170, t, 0.05)) * Math.exp(-t / 0.16))),
    make(0.12, t => q(noise()) * Math.sin(Math.PI * Math.min(1, t / 0.09)) ** 2),
  ];
}
const KITGAIN = [0.95, 0.75, 0.32, 0.3, 0.55, 0.4, 0.7, 0.28], KITPAN = [0, 0, 0.25, 0.25, -0.1, -0.3, -0.2, 0.35];
export class Drums {
  constructor(fs) { this.kit = kit(fs); this.at = new Int32Array(8).fill(-1); this.tail = new Float64Array(8); this.choke = 1; this.level = 0.8; this.out = [0, 0]; this.fall = Math.exp(-1 / (fs * 0.002)); this.now = new Float64Array(8); }
  hit(i) { if (!this.kit[i]) return; this.tail[i] = this.now[i]; this.at[i] = 0; if (i === 2 && this.at[3] >= 0) { this.tail[3] = this.now[3]; this.at[3] = -1; } } // a closed hat stops the open one
  tick() {
    let l = 0, r = 0; for (let i = 0; i < 8; i++) { let x = this.tail[i]; if (x) this.tail[i] = Math.abs(x) < 1e-6 ? 0 : x * this.fall; if (this.at[i] >= 0) { x += this.kit[i][this.at[i]++]; if (this.at[i] >= this.kit[i].length) this.at[i] = -1; } this.now[i] = x; if (x) { const g = x * KITGAIN[i] * this.level; l += g * (1 - KITPAN[i]); r += g * (1 + KITPAN[i]); } }
    this.out[0] = l; this.out[1] = r; return this.out;
  }
}

// The whole rig. Everything a hand can do arrives as a small message through apply(), so a
// performance can be recorded as moves and played back exactly, with more layers on top.
export const SCRATCHING = new Set(['grab', 'move', 'release', 'scratch', 'lock', 'hook', 'x', 'cut', 'fx', 'let']);
const num = (x, lo, hi, or = lo) => Number.isFinite(x) ? clamp(x, lo, hi) : or;
export class Rig {
  constructor(fs) { this.fs = fs; this.mix = new Mixer(fs); this.pitch = [1, 1]; this.log = null; this.t = 0; this.play = null; this.onEvent = null; this.hooks = new Map(); this.punch = false; this.missed = new Map(); }
  apply(m, replayed = false) {
    const x = this.mix, d = m.d === 1 ? 1 : 0, k = x.decks[d], start = m.t === 'grab' || m.t === 'scratch' && m.on !== false || m.t === 'hook' && m.on !== false || m.t === 'lock', loose = start && k.L && !k.held && k.lock === null;
    if (replayed) { if (loose && Number.isFinite(m.p) && Math.abs(m.p - k.time) > 0.002) { const v = k.vel; k.jump(m.p * k.rate); k.vel = v; } } // each gesture begins where it was played, whatever was changed before it
    else if (this.log) { const c = x.decks[x.decks[1].motor ? 1 : 0], held = c.held || c.lock !== null; this.log.push([this.t, loose ? { ...m, p: k.time } : m.t === 'drum' && c.motor ? { ...m, g: [c === x.decks[1] ? 1 : 0, held ? c.ghost / c.home.rate : c.time, held ? c.gv : c.vel] } : m]); }
    switch (m.t) {
      case 'grab': if (k.L) k.grab(); break; case 'move': k.move(num(m.s, -1, 1, 0), m.a); break; case 'lock': k.setLock(m.s === null || !Number.isFinite(m.s) ? null : Math.max(0, m.s)); break; case 'release': k.release(); break;
      case 'motor': k.motor = !!m.on && !!k.L; break; case 'pitch': k.pitch = num(m.v, 0.3, 2, 1); break; case 'seek': if (k.L) k.seek(num(m.s, 0, 1e6, 0)); break;
      case 'scratch': if (m.on === false) { if (k.routine) k.routine.loop = false; } else k.scratch(m.k, x.bpm, m.on === true, Number.isFinite(m.s) ? m.s : null); break;
      case 'ch': x.strips[d].set({ ...x.strips[d].p, ...m.p }); break; case 'x': x.x = num(m.v, 0, 1, 0.5); break; case 'cut': x.cutting = !!m.on; break;
      case 'fx': if (Object.hasOwn(x.fx, m.n)) x.setFx(m.n, !!m.on); break; case 'hand': for (const n in x.fx) if (x.fx[n]) x.setFx(n, false); x.cutting = false; x.fxDeck = d; break;
      case 'set': for (const n of ['sharp', 'swap']) if (n in m) x[n] = !!m[n]; if ('bpm' in m) x.bpm = num(m.bpm, 40, 220, 92); if ('master' in m) x.master = num(m.master, 0, 1.5, 0.85); if ('drums' in m) x.drums.level = num(m.drums, 0, 1.5, 0.8); if ('grit' in m) x.grit.amount = num(m.grit, 0, 1, 0); if ('dust' in m) x.grit.dust = num(m.dust, 0, 1, 0); if (Object.hasOwn(WEIGHTS, m.weight)) for (const q of x.decks) { q.feel = WEIGHTS[m.weight]; q.weight = m.weight; } if ('stay' in m) for (const q of x.decks) q.stay = !!m.stay; break;
      case 'drum': x.drums.hit(m.i | 0); break; case 'free': this.settle(true); break;
      case 'hook': if (m.on === false) k.roll = false; else if (this.hooks.has(m.h)) k.useHook(this.hooks.get(m.h), m.on === true); break;
      case 'loop': k.loop = k.home && Number.isFinite(m.a) && m.b > m.a + 0.05 && m.b * k.home.rate < k.home.L.length - 2 ? { a: m.a * k.home.rate, b: m.b * k.home.rate } : null; break;
      case 'let': for (const n in x.fx) if (x.fx[n]) x.setFx(n, false); x.cutting = false; for (const q of x.decks) { q.routine = null; q.cut = 1; q.setLock(null); q.release(); } break;
    }
  }
  snapshot() { const x = this.mix; return { decks: x.decks.map(d => ({ hook: d.hook, loop: d.loop && { a: d.loop.a / d.home.rate, b: d.loop.b / d.home.rate }, s: d.hook ? d.ghost / d.home.rate : d.time, v: d.vel, motor: d.motor, pitch: d.pitch, lock: d.lock === null ? null : d.lock / d.rate, ghost: d.ghost })), ch: x.strips.map(s => ({ ...s.p })), x: x.x, hand: x.fxDeck, set: { sharp: x.sharp, swap: x.swap, bpm: x.bpm, master: x.master, drums: x.drums.level, grit: x.grit.amount, dust: x.grit.dust, weight: x.decks[0].weight || 'medium', stay: x.decks[0].stay } }; }
  settle(spin = false) { const x = this.mix; for (const n in x.fx) x.setFx(n, false); x.cutting = false; for (const d of x.decks) { d.routine = null; d.cut = 1; d.setLock(null); if (!spin) d.motor = false; d.release(); } } // hands off; motors off too unless told to keep spinning
  restore(s) { this.settle(); this.mix.grit.reset(); this.apply({ t: 'set', grit: 0, dust: 0, weight: 'medium' }, true); this.punch = false; this.missed.clear(); const x = this.mix; x.fxDeck = s.hand; x.x = s.x; s.ch.forEach((p, i) => x.strips[i].set({ ...p })); this.apply({ t: 'set', ...s.set }, true); s.decks.forEach((q, i) => { const d = x.decks[i]; if (!d.L) return; d.seek(q.s); d.loop = null; if (q.loop) this.apply({ t: 'loop', d: i, ...q.loop }, true); d.vel = q.v; d.motor = q.motor; d.pitch = q.pitch; if (q.hook && this.hooks.has(q.hook)) { d.useHook(this.hooks.get(q.hook), false); d.ghost = q.ghost; } else if (q.lock != null) { d.setLock(q.lock); d.ghost = q.ghost; } }); }
  // Replacing one part of a take: inside it the old scratching is skipped and the hands are
  // live; drums, knobs and everything before and after stay as they were.
  fix(on) {
    if (!this.play || !this.log || on === this.punch) return; this.apply({ t: 'let' }); this.punch = on; if (on) { this.missed.clear(); this.window = [this.t, null]; return; }
    this.window[1] = this.t; this.cuts.push(this.window); for (const m of this.missed.values()) this.apply(m); this.missed.clear();
  }
  // take: { snap, ev, end } with times in samples
  start(take, record) { if (take) this.restore(take.snap); this.t = 0; this.play = take ? { take, i: 0 } : null; this.log = record ? [] : null; this.first = record && !take ? this.snapshot() : null; this.cuts = []; }
  stop() { if (this.punch) { this.fix(false); this.punch = false; } const r = this.log && { snap: this.first, ev: this.log, end: this.t, cuts: this.cuts }, played = this.play; this.log = null; this.play = null; if (played) this.settle(); return r; }
  process(L, R, n) { // returns true when a played take has just ended
    const p = this.play; let over = false;
    if (p) { while (p.i < p.take.ev.length && p.take.ev[p.i][0] <= this.t) { const m = p.take.ev[p.i++][1]; if (this.punch && SCRATCHING.has(m.t)) { if (m.t === 'x') this.missed.set('x', m); else if (m.t === 'lock' || m.t === 'hook' && m.on !== false) this.missed.set('l' + (m.d || 0), m.t === 'hook' ? { ...m, on: null } : m); continue; } this.apply(m, true); this.onEvent?.(m); } if (this.t >= p.take.end && !this.log) { this.play = null; this.settle(); over = true; } }
    this.mix.process(L, R, n); this.t += n; return over;
  }
}

// Where words or hits begin, in seconds: a scratch sounds best from the front of a word.
export function onsets(L, R, rate) {
  const hop = Math.round(rate / 100), n = Math.floor(L.length / hop), e = new Float32Array(n), out = []; for (let i = 0; i < n; i++) { let s = 0; for (let k = i * hop, z = k + hop; k < z; k += 2) { const m = L[k] + R[k]; s += m * m; } e[i] = Math.sqrt(s / hop); }
  const loud = Float32Array.from(e).sort()[Math.floor(n * 0.95)] || 0; if (loud < 1e-5) return out; let last = -99;
  for (let i = 6; i < n - 3; i++) { const before = (e[i - 6] + e[i - 5] + e[i - 4] + e[i - 3] + e[i - 2]) / 5, now = (e[i] + e[i + 1] + e[i + 2]) / 3; if (now > loud * 0.25 && now > before * 2.5 && i - last > 15) { let j = i; while (j < i + 2 && e[j] < now / 2) j++; out.push(Math.max(0, (j - 0.5) * hop / rate)); last = i; } }
  return out;
}

// Tempo from the rhythm of the hits: how well the sound lines up with itself a beat, a bar and
// two bars later. Kept in a hip-hop friendly range. Most reliable on a drum stem.
export function tempo(L, R, rate) {
  const hz = 200, hop = rate / hz, n = Math.floor(Math.min(L.length, rate * 90) / hop), on = new Float64Array(n), sm = new Float64Array(n); let lp = 0, pa = 0, pb = 0;
  for (let i = 0; i < n; i++) { let a = 0, b = 0; for (let k = Math.floor(i * hop), e = Math.floor((i + 1) * hop); k < e; k++) { const m = L[k] + R[k]; lp += (m - lp) * 0.02; a += lp * lp; b += (m - lp) ** 2; } const x = Math.log10(a / hop + 1e-4), y = Math.log10(b / hop + 1e-4); on[i] = Math.max(0, x - pa) + Math.max(0, y - pb); pa = x; pb = y; }
  const mean = on.reduce((a, b) => a + b, 0) / n; for (let i = 0; i < n; i++) on[i] -= mean; for (let i = 2; i < n - 2; i++) sm[i] = (on[i - 2] + 2 * on[i - 1] + 3 * on[i] + 2 * on[i + 1] + on[i + 2]) / 9;
  const like = lag => { const a = Math.floor(lag), f = lag - a; if (a + 1 >= n) return 0; let s = 0; for (let i = 0; i + a + 1 < n; i++) s += sm[i] * (sm[i + a] * (1 - f) + sm[i + a + 1] * f); return s / (n - a); };
  let best = 92, top = -Infinity; for (let bpm = 68; bpm < 136; bpm += 0.1) { const g = hz * 60 / bpm, s = (0.6 * like(g) + like(2 * g) + 0.4 * like(3 * g) + 1.3 * like(4 * g) + like(8 * g) + 0.6 * like(g / 2) + 0.3 * like(g / 4)) * Math.exp(-0.5 * (Math.log2(bpm / 92) / 0.6) ** 2); if (s > top) { top = s; best = bpm; } } return best;
}

// Exact tempo and where the beats fall, near a first guess. Times are seconds into the sound.
export function beatGrid(L, R, rate, guess, around = 0.4) {
  const hz = 400, hop = rate / hz, n = Math.floor(L.length / hop), on = new Float64Array(n), low = new Float64Array(n); let lp = 0, pa = 0, pb = 0;
  for (let i = 0; i < n; i++) { let a = 0, b = 0; for (let k = Math.floor(i * hop), e = Math.floor((i + 1) * hop); k < e; k++) { const m = L[k] + R[k]; lp += (m - lp) * 0.02; a += lp * lp; b += (m - lp) ** 2; } const x = Math.log10(a / hop + 1e-5), y = Math.log10(b / hop + 1e-5); low[i] = Math.max(0, x - pa); on[i] = low[i] * 1.2 + Math.max(0, y - pb); pa = x; pb = y; }
  const pull = bpm => { let sum = 0; for (const [h, w] of [[1, 1], [2, 0.7], [4, 0.5]]) { const step = 2 * Math.PI * bpm / 60 * h / hz, c = Math.cos(step), s = Math.sin(step); let x = 1, y = 0, re = 0, im = 0; for (let i = 0; i < n; i++) { re += on[i] * x; im += on[i] * y; const q = x * c - y * s; y = x * s + y * c; x = q; } sum += w * Math.hypot(re, im); } return sum; };
  let bpm = guess, top = -1; for (const [range, step] of [[around, 0.05], [0.06, 0.01]]) { const mid = bpm; for (let b = mid - range; b <= mid + range; b += step) { const v = pull(b); if (v > top) { top = v; bpm = b; } } }
  const beat = 60 / bpm * hz, B = 200, fold = new Float64Array(B); for (let i = 0; i < n; i++) fold[Math.floor(i % beat / beat * B) % B] += on[i]; const at = i => fold[(i + B) % B], score = i => at(i) + 0.8 * (at(i - 1) + at(i + 1)) + 0.4 * (at(i - 2) + at(i + 2)) + 0.5 * at(i + B / 2); let best = 0; for (let i = 1; i < B; i++) if (score(i) > score(best)) best = i;
  let first = (best + 0.5) / B * beat; const kicks = [0, 0, 0, 0]; for (let q = 0; first + q * beat < n - 8; q++) { const c = Math.round(first + q * beat); for (let i = Math.max(0, c - 6); i < c + 8; i++) kicks[q % 4] += low[i]; } const one = [0, 1].reduce((a, b) => kicks[b] + kicks[b + 2] > kicks[a] + kicks[a + 2] ? b : a), down = kicks[one + 2] > kicks[one] * 1.1 ? one + 2 : one;
  return { bpm: Math.round(bpm * 100) / 100, one: (first + down * beat) / hz };
}

// Moves drum hits toward the sixteenth notes of the beat they were played over. tight 0 to 1,
// swing 0 to 1. grid(deck, seconds) gives { bpm, one } for the record that was keeping time.
export function tighten(ev, rate, grid, tight, swing) {
  if (!(tight > 0)) return ev; return ev.map(e => {
    const [t, m] = e; if (m.t !== 'drum' || !m.g) return e; const [d, p, v] = m.g, g = grid(d, p); if (!g || v < 0.3) return e;
    const q = (p - g.one) * g.bpm / 60 * 4, want = k => k + ((k % 2 + 2) % 2 ? swing / 3 : 0), k = [Math.floor(q) - 1, Math.floor(q), Math.floor(q) + 1, Math.floor(q) + 2].reduce((a, b) => Math.abs(want(b) - q) < Math.abs(want(a) - q) ? b : a); return [Math.max(0, t + (want(k) - q) * tight / 4 * 60 / g.bpm / v * rate), ...e.slice(1)];
  }).sort((a, b) => a[0] - b[0]);
}
