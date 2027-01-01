// Mastering engine. Pure JS with no browser APIs, so the live preview
// (AudioWorklet), the export (Worker) and the tests (Node) run the same code.

import { StemStage, stemParams } from './stems.js';

export const BLOCK = 128;
const db2lin = d => Math.pow(10, d / 20);
const lin2db = x => 20 * Math.log10(Math.max(x, 1e-12));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export { db2lin, lin2db, clamp };

// ---------- filters ----------
export function coefs(type, f, fs, q = Math.SQRT1_2, gain = 0) {
  const w = 2 * Math.PI * Math.min(f, fs * 0.48) / fs, c = Math.cos(w), s = Math.sin(w);
  const al = s / (2 * q), A = Math.pow(10, gain / 40), r = 2 * Math.sqrt(A) * al;
  let b0, b1, b2, a0, a1, a2;
  switch (type) {
    case 'lp': b1 = 1 - c; b0 = b2 = b1 / 2; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
    case 'hp': b1 = -(1 + c); b0 = b2 = -b1 / 2; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
    case 'ap': b0 = 1 - al; b1 = -2 * c; b2 = 1 + al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
    case 'peak': b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; break;
    case 'ls':
      b0 = A * (A + 1 - (A - 1) * c + r); b1 = 2 * A * (A - 1 - (A + 1) * c); b2 = A * (A + 1 - (A - 1) * c - r);
      a0 = A + 1 + (A - 1) * c + r; a1 = -2 * (A - 1 + (A + 1) * c); a2 = A + 1 + (A - 1) * c - r; break;
    case 'hs':
      b0 = A * (A + 1 + (A - 1) * c + r); b1 = -2 * A * (A - 1 + (A + 1) * c); b2 = A * (A + 1 + (A - 1) * c - r);
      a0 = A + 1 - (A - 1) * c + r; a1 = 2 * (A - 1 - (A + 1) * c); a2 = A + 1 - (A - 1) * c - r; break;
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

export function responseDb(k, f, fs) {
  const w = 2 * Math.PI * f / fs, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const nr = k[0] + k[1] * c1 + k[2] * c2, ni = k[1] * s1 + k[2] * s2;
  const dr = 1 + k[3] * c1 + k[4] * c2, di = k[3] * s1 + k[4] * s2;
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}

class Biquad { // stereo
  constructor(k) { this.k = k; this.z = new Float64Array(4); }
  run(buf, n, ch) {
    const [b0, b1, b2, a1, a2] = this.k, z = this.z, i0 = ch * 2;
    let z1 = z[i0], z2 = z[i0 + 1];
    for (let i = 0; i < n; i++) {
      const x = buf[i], y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2; z2 = b2 * x - a2 * y; buf[i] = y;
    }
    z[i0] = Math.abs(z1) < 1e-25 ? 0 : z1; z[i0 + 1] = Math.abs(z2) < 1e-25 ? 0 : z2;
  }
}

export const XOVER = [150, 2500];

// Three-band Linkwitz-Riley split; the bands sum back to a flat response.
class Split3 {
  constructor(fs) {
    const two = (t, f) => [new Biquad(coefs(t, f, fs)), new Biquad(coefs(t, f, fs))];
    this.lp1 = two('lp', XOVER[0]); this.hp1 = two('hp', XOVER[0]);
    this.lp2 = two('lp', XOVER[1]); this.hp2 = two('hp', XOVER[1]);
    this.ap = new Biquad(coefs('ap', XOVER[1], fs));
    this.bands = [0, 1, 2].map(() => [new Float64Array(BLOCK), new Float64Array(BLOCK)]);
  }
  run(x, n, ch) {
    const lo = this.bands[0][ch], mi = this.bands[1][ch], hi = this.bands[2][ch];
    for (let i = 0; i < n; i++) lo[i] = mi[i] = x[i];
    for (const f of this.lp1) f.run(lo, n, ch);
    this.ap.run(lo, n, ch);
    for (const f of this.hp1) f.run(mi, n, ch);
    for (let i = 0; i < n; i++) hi[i] = mi[i];
    for (const f of this.lp2) f.run(mi, n, ch);
    for (const f of this.hp2) f.run(hi, n, ch);
  }
}

// ---------- loudness (ITU-R BS.1770) ----------
export class Loudness {
  constructor(fs) {
    const mk = (f0, q, g) => {
      const K = Math.tan(Math.PI * f0 / fs);
      if (g === undefined) { const a = 1 + K / q + K * K; return [1, -2, 1, 2 * (K * K - 1) / a, (1 - K / q + K * K) / a]; }
      const Vh = Math.pow(10, g / 20), Vb = Math.pow(Vh, 0.4996667741545416), a = 1 + K / q + K * K;
      return [(Vh + Vb * K / q + K * K) / a, 2 * (K * K - Vh) / a, (Vh - Vb * K / q + K * K) / a, 2 * (K * K - 1) / a, (1 - K / q + K * K) / a];
    };
    this.s = new Biquad(mk(1681.974450955533, 0.7071752369554196, 3.999843853973347));
    this.h = new Biquad(mk(38.13547087602444, 0.5003270373238773));
    this.hop = Math.round(fs / 10); this.c = 0; this.sum = 0; this.bins = [];
    this.t = [new Float64Array(BLOCK), new Float64Array(BLOCK)];
  }
  push(L, R, n) {
    const [a, b] = this.t;
    for (let i = 0; i < n; i++) { a[i] = L[i]; b[i] = R[i]; }
    this.s.run(a, n, 0); this.s.run(b, n, 1); this.h.run(a, n, 0); this.h.run(b, n, 1);
    for (let i = 0; i < n; i++) {
      this.sum += a[i] * a[i] + b[i] * b[i];
      if (++this.c === this.hop) { this.bins.push(this.sum / this.hop); this.sum = 0; this.c = 0; }
    }
  }
  recent(bins) { // 4 = momentary, 30 = short-term
    const b = this.bins.slice(-bins); if (!b.length) return -70;
    return Math.max(-70, -0.691 + 10 * Math.log10(b.reduce((x, y) => x + y, 0) / b.length + 1e-12));
  }
  integrated() {
    const p = [], b = this.bins;
    for (let i = 3; i < b.length; i++) p.push((b[i] + b[i - 1] + b[i - 2] + b[i - 3]) / 4);
    if (!p.length && b.length) p.push(b.reduce((x, y) => x + y, 0) / b.length);
    const lk = x => -0.691 + 10 * Math.log10(x + 1e-15), mean = a => a.reduce((x, y) => x + y, 0) / a.length;
    const g1 = p.filter(x => lk(x) > -70); if (!g1.length) return -70;
    const th = lk(mean(g1)) - 10; return lk(mean(g1.filter(x => lk(x) > th)));
  }
}

// ---------- true peak: 4x interpolation ----------
const TAPS = 12, FIR = [1, 2, 3].map(ph => {
  const h = new Float64Array(TAPS);
  for (let k = 0; k < TAPS; k++) {
    const t = k - 6 + ph / 4, sinc = Math.sin(Math.PI * t) / (Math.PI * t);
    h[k] = sinc * (0.5 + 0.5 * Math.cos(Math.PI * t / 6.5));
  }
  const s = h.reduce((a, b) => a + b, 0); return h.map(x => x / s);
});
const [F1, F2, F3] = FIR;
class TruePeak { // returns the stereo-linked peak around the sample 6 back
  constructor() { this.a = new Float64Array(TAPS * 2); this.b = new Float64Array(TAPS * 2); this.p = 0; }
  next(l, r) {
    const p = this.p = (this.p + TAPS - 1) % TAPS, a = this.a, b = this.b;
    a[p] = a[p + TAPS] = l; b[p] = b[p + TAPS] = r;
    let x1 = 0, x2 = 0, x3 = 0, y1 = 0, y2 = 0, y3 = 0;
    for (let k = 0; k < TAPS; k++) {
      const u = a[p + k], v = b[p + k], f = F1[k], g = F2[k], h = F3[k];
      x1 += u * f; x2 += u * g; x3 += u * h; y1 += v * f; y2 += v * g; y3 += v * h;
    }
    return Math.max(Math.abs(a[p + 6]), Math.abs(b[p + 6]), Math.abs(x1), Math.abs(x2), Math.abs(x3), Math.abs(y1), Math.abs(y2), Math.abs(y3));
  }
}

// ---------- look-ahead true-peak limiter ----------
export class Limiter {
  constructor(fs) {
    this.W = Math.round(fs * 0.004); this.N = this.W + 1; // N: min window, one extra for between-sample peaks
    this.latency = 6 + this.W; this.len = this.latency + 1;
    this.dl = new Float64Array(this.len); this.dr = new Float64Array(this.len); this.w = 0;
    this.tp = new TruePeak();
    this.qv = new Float64Array(this.N + 1); this.qi = new Float64Array(this.N + 1); this.h = 0; this.qn = 0;
    this.box = new Float64Array(this.W).fill(1); this.bp = 0; this.sum = this.W;
    this.env = 1; this.rel = 1 - Math.exp(-1 / (fs * 0.12)); this.t = 0;
    this.ceil = db2lin(-1.1); this.minGain = 1;
  }
  setCeiling(db) { this.ceil = db2lin(db - 0.1); }
  run(L, R, n, gain) {
    const cap = this.N + 1, { qv, qi, N, W, box, dl, dr, len } = this;
    for (let i = 0; i < n; i++) {
      const l = L[i] * gain, r = R[i] * gain, pk = this.tp.next(l, r);
      const need = pk > this.ceil ? this.ceil / pk : 1, t = this.t++;
      while (this.qn && qv[(this.h + this.qn - 1) % cap] >= need) this.qn--;
      const tail = (this.h + this.qn) % cap; qv[tail] = need; qi[tail] = t; this.qn++;
      if (qi[this.h] <= t - N) { this.h = (this.h + 1) % cap; this.qn--; }
      const m = qv[this.h];
      this.env = m < this.env ? m : this.env + (m - this.env) * this.rel;
      this.sum += this.env - box[this.bp]; box[this.bp] = this.env; this.bp = (this.bp + 1) % W;
      const g = Math.min(1, this.sum / W);
      if (g < this.minGain) this.minGain = g;
      dl[this.w] = l; dr[this.w] = r; this.w = (this.w + 1) % len;
      L[i] = dl[this.w] * g; R[i] = dr[this.w] * g;
    }
  }
}

// ---------- the mastering chain ----------
export const EQ = [
  { key: 'bass', type: 'ls', f: 90, q: 0.7 }, { key: 'lowmid', type: 'peak', f: 300, q: 0.8 },
  { key: 'mid', type: 'peak', f: 1000, q: 0.7 }, { key: 'presence', type: 'peak', f: 3500, q: 0.8 },
  { key: 'air', type: 'hs', f: 9000, q: 0.7 },
];
export const KEYS = ['bass', 'lowmid', 'mid', 'presence', 'air', 'glue', 'warmth', 'width', 'lufs', 'ceiling'];
const ATT = [0.03, 0.015, 0.006], REL = [0.25, 0.16, 0.1], STEP = 16;

const NO_STEMS = stemParams(0);

// cal: { inGain (dB), bandDb: [3] } from analyze(). params: one number per KEYS entry, plus makeup (dB).
export class Chain {
  constructor(fs, cal) {
    this.fs = fs; this.cal = cal; this.p = null;
    this.hp = new Biquad(coefs('hp', 22, fs));
    this.eq = EQ.map(e => new Biquad(coefs(e.type, e.f, fs, e.q, 0)));
    this.split = new Split3(fs);
    this.env = new Float64Array(3); this.g = new Float64Array(3).fill(1); this.gr = [0, 0, 0];
    this.sideLp = 0; this.sideK = 1 - Math.exp(-2 * Math.PI * 150 / fs);
    this.lim = new Limiter(fs); this.latency = this.lim.latency;
    this.ak = ATT.map(t => 1 - Math.exp(-1 / (fs * t))); this.rk = REL.map(t => 1 - Math.exp(-1 / (fs * t)));
    this.in = db2lin(cal.inGain); this.stems = new StemStage(fs, Biquad, coefs, responseDb);
  }
  set(p, glide = 1) { // glide < 1 moves part of the way, for click-free live changes
    p = { ...NO_STEMS, ...p }; if (!this.p) { this.p = { ...p }; glide = 1; }
    let moved = glide === 1;
    for (const k in p) {
      const d = p[k] - this.p[k];
      if (d) { moved = true; this.p[k] = Math.abs(d) < 1e-3 ? p[k] : this.p[k] + d * glide; }
    }
    if (!moved) return;
    const q = this.p; this.stems.set(q, this.in);
    EQ.forEach((e, i) => { this.eq[i].k = coefs(e.type, e.f, this.fs, e.q, q[e.key]); });
    const shift = [q.bass * 0.8, (q.lowmid + q.mid) * 0.35, (q.presence + q.air) * 0.4];
    this.slope = 1 - 1 / (1 + 1.5 * q.glue);
    this.ref = this.cal.bandDb.map((b, i) => b + shift[i]);
    this.thr = this.ref.map(b => b + 3 - 6 * q.glue);
    this.mk = this.ref.map((b, i) => this.reduce(b, i));
    this.drive = 0.05 + 2.2 * q.warmth;
    this.lim.setCeiling(q.ceiling); this.out = db2lin(q.makeup || 0);
  }
  reduce(db, b) { // soft-knee gain reduction, dB (positive)
    const o = db - this.thr[b];
    return o <= -3 ? 0 : o >= 3 ? o * this.slope : this.slope * (o + 3) * (o + 3) / 12;
  }
  pre(L, R, n, st) { // everything before the limiter, in place. st: separated stems, if any
    const { env, g, split } = this, q = this.p; if (st?.length) this.stems.run(L, R, st, n);
    for (let i = 0; i < n; i++) { L[i] *= this.in; R[i] *= this.in; }
    this.hp.run(L, n, 0); this.hp.run(R, n, 1);
    for (const e of this.eq) { e.run(L, n, 0); e.run(R, n, 1); }
    split.run(L, n, 0); split.run(R, n, 1);
    L.fill(0, 0, n); R.fill(0, 0, n);
    const sat = q.warmth > 0.001, d = this.drive;
    for (let b = 0; b < 3; b++) {
      const bl = split.bands[b][0], br = split.bands[b][1], ak = this.ak[b], rk = this.rk[b];
      let e = env[b], cur = g[b];
      for (let s = 0; s < n; s += STEP) {
        const end = Math.min(n, s + STEP);
        for (let i = s; i < end; i++) {
          const x = (bl[i] * bl[i] + br[i] * br[i]) / 2; e += (x - e) * (x > e ? ak : rk);
        }
        const red = this.slope > 0 ? this.reduce(10 * Math.log10(e + 1e-12), b) : 0; this.gr[b] = red;
        const tgt = db2lin(this.mk[b] - red), inc = (tgt - cur) / (end - s);
        for (let i = s; i < end; i++) {
          cur += inc;
          let l = bl[i] * cur, r = br[i] * cur;
          // Saturate only below 2.5 kHz so the added harmonics stay under Nyquist.
          if (sat && b < 2) { l = Math.tanh(l * d) / d; r = Math.tanh(r * d) / d; }
          L[i] += l; R[i] += r;
        }
        cur = tgt;
      }
      env[b] = e; g[b] = cur;
    }
    const k = this.sideK, w = q.width; let lp = this.sideLp;
    for (let i = 0; i < n; i++) { // width acts above 150 Hz, leaving the bass image alone
      const m = (L[i] + R[i]) / 2, s = (L[i] - R[i]) / 2; lp += (s - lp) * k;
      const so = lp + (s - lp) * w; L[i] = m + so; R[i] = m - so;
    }
    this.sideLp = lp;
  }
  process(L, R, n, st) { this.pre(L, R, n, st); this.lim.run(L, R, n, this.out); }
}

// ---------- whole-track operations ----------
export function measure(L, R, fs) {
  const ld = new Loudness(fs), tp = new TruePeak(); let pk = 0;
  for (let i = 0; i < L.length; i += BLOCK) { const n = Math.min(BLOCK, L.length - i); ld.push(L.subarray(i, i + n), R.subarray(i, i + n), n); }
  for (let i = 0; i < L.length + 6; i++) { const v = tp.next(L[i] || 0, R[i] || 0); if (v > pk) pk = v; }
  return { lufs: ld.integrated(), tp: lin2db(pk) };
}

function runLimiter(pL, pR, fs, ceiling, gainDb, out) {
  const lim = new Limiter(fs), ld = new Loudness(fs), N = pL.length, lat = lim.latency, g = db2lin(gainDb);
  lim.setCeiling(ceiling);
  const a = new Float64Array(BLOCK), b = new Float64Array(BLOCK);
  let limited = 0, blocks = 0;
  for (let i = 0; i < N + lat; i += BLOCK) {
    const n = Math.min(BLOCK, N + lat - i);
    for (let j = 0; j < n; j++) { a[j] = i + j < N ? pL[i + j] : 0; b[j] = i + j < N ? pR[i + j] : 0; }
    lim.run(a, b, n, g); ld.push(a, b, n);
    blocks++; if (lim.env < 0.944) limited++; // more than 0.5 dB
    if (out) for (let j = 0; j < n; j++) { const o = i + j - lat; if (o >= 0) { out[0][o] = a[j]; out[1][o] = b[j]; } }
  }
  return { lufs: ld.integrated(), maxGr: -lin2db(lim.minGain), limited: limited / blocks };
}

// Finds the gain that lands on the loudness target. Only the processed stereo signal is
// held in memory; the song and its stems are read in pieces.
export async function master(src, fs, cal, params, { makeup = null, render = false } = {}) {
  const N = src.frames, pL = new Float32Array(N), pR = new Float32Array(N), ch = new Chain(fs, cal), ld = new Loudness(fs); ch.set({ ...params, makeup: 0 });
  const a = new Float64Array(BLOCK), b = new Float64Array(BLOCK); let at = 0;
  for await (const [L, R, ...st] of src.chunks()) {
    for (let i = 0; i < L.length; i += BLOCK) {
      const n = Math.min(BLOCK, L.length - i); for (let j = 0; j < n; j++) { a[j] = L[i + j]; b[j] = R[i + j]; }
      ch.pre(a, b, n, st.map(x => x.subarray(i, i + n))); ld.push(a, b, n);
      for (let j = 0; j < n; j++) { pL[at + j] = a[j]; pR[at + j] = b[j]; } at += n;
    }
  }
  const base = ld.integrated(); let g = makeup, r;
  if (g === null) {
    if (base <= -69) g = 0;
    else {
      g = clamp(params.lufs - base, -30, 30);
      for (let pass = 0; pass < 4; pass++) {
        r = runLimiter(pL, pR, fs, params.ceiling, g);
        const miss = params.lufs - r.lufs;
        if (Math.abs(miss) < 0.1 || (miss > 0 && g - (params.lufs - base) > 6)) break;
        g = clamp(g + miss * 1.15, -30, 30);
      }
    }
  }
  const out = render ? [new Float32Array(N), new Float32Array(N)] : null;
  if (render || !r) r = runLimiter(pL, pR, fs, params.ceiling, g, out);
  return { makeup: g, ...r, out };
}

// ---------- analysis ----------
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len / 2;
    for (let k = 0; k < h; k++) {
      const wr = Math.cos(Math.PI * k / h), wi = -Math.sin(Math.PI * k / h);
      for (let i = k; i < n; i += len) {
        const a = re[i + h] * wr - im[i + h] * wi, b = re[i + h] * wi + im[i + h] * wr;
        re[i + h] = re[i] - a; im[i + h] = im[i] - b; re[i] += a; im[i] += b;
      }
    }
  }
}

const REGIONS = [[40, 125], [180, 500], [600, 1800], [2500, 5000], [8000, 14000]];

// A source is { frames, chunks() }, where chunks() yields [L, R] pieces. Every piece
// except the last is a multiple of BLOCK long, so songs of any length use little memory.
export const arraySource = (L, R, st = [], size = 65536) => ({
  frames: L.length,
  async *chunks() { for (let i = 0; i < L.length; i += size) yield [L, R, ...st].map(x => x.subarray(i, i + size)); },
});

export async function analyze(src, fs, wavePoints = 1200) {
  const N = src.frames, ld = new Loudness(fs), tpm = new TruePeak(), wave = new Float32Array(wavePoints);
  let pk = 0, mm = 0, ss = 0, clipped = 0, run = 0, pos = 0;
  for await (const [L, R] of src.chunks()) {
    const len = L.length;
    for (let i = 0; i < len; i += BLOCK) { const n = Math.min(BLOCK, len - i); ld.push(L.subarray(i, i + n), R.subarray(i, i + n), n); }
    for (let i = 0; i < len; i++, pos++) {
      const l = L[i], r = R[i], v = tpm.next(l, r), m = l + r, s = l - r; if (v > pk) pk = v; mm += m * m; ss += s * s;
      const a = Math.max(Math.abs(l), Math.abs(r)), w = Math.min(wavePoints - 1, Math.floor(pos * wavePoints / N));
      if (a > wave[w]) wave[w] = a;
      if (a >= 0.999) { if (++run === 3) clipped++; } else run = 0;
    }
  }
  for (let i = 0; i < 6; i++) pk = Math.max(pk, tpm.next(0, 0));
  const lufs = ld.integrated(), tp = lin2db(pk), inGain = lufs <= -69 ? 0 : clamp(-18 - lufs, -24, 36), g = db2lin(inGain);

  // Second pass: compressor band levels while the music plays, and the average spectrum.
  const sp = new Split3(fs), a = new Float64Array(BLOCK), b = new Float64Array(BLOCK), sum = [0, 0, 0]; let cnt = 0;
  const F = 8192, psd = new Float64Array(F / 2), hop = Math.max(F, Math.floor(N / 500)), re = new Float64Array(F), im = new Float64Array(F);
  const win = new Float64Array(F).map((_, j) => 0.5 - 0.5 * Math.cos(2 * Math.PI * j / F));
  const spectrum = () => {
    let e = 0; for (let j = 0; j < F; j++) e += re[j] * re[j] + im[j] * im[j];
    if (e / F < 1e-4) return;
    fft(re, im);
    for (let k = 1; k < F / 2; k++) psd[k] += re[k] * re[k] + im[k] * im[k] + re[F - k] * re[F - k] + im[F - k] * im[F - k];
  };
  pos = 0;
  for await (const [L, R] of src.chunks()) {
    const len = L.length;
    for (let i = 0; i + BLOCK <= len; i += BLOCK) {
      for (let j = 0; j < BLOCK; j++) { a[j] = L[i + j] * g; b[j] = R[i + j] * g; }
      sp.run(a, BLOCK, 0); sp.run(b, BLOCK, 1);
      const e = sp.bands.map(([x, y]) => { let q = 0; for (let j = 0; j < BLOCK; j++) q += x[j] * x[j] + y[j] * y[j]; return q / (2 * BLOCK); });
      if (e[0] + e[1] + e[2] > 1e-4) { cnt++; for (let k = 0; k < 3; k++) sum[k] += e[k]; }
    }
    for (let i = 0; i < len; i++, pos++) {
      const k = pos % hop; if (k >= F) continue;
      re[k] = L[i] * g * win[k]; im[k] = R[i] * g * win[k]; if (k === F - 1) spectrum();
    }
  }
  const bandDb = sum.map(x => 10 * Math.log10(x / Math.max(1, cnt) + 1e-9));
  const tone = REGIONS.map(([lo, hi]) => {
    let s = 0, c = 0;
    for (let f = lo * 1.1225; f <= hi; f *= 1.26) {
      let e = 0; const k0 = Math.max(1, Math.round(f / 1.1225 * F / fs)), k1 = Math.min(F / 2 - 1, Math.round(f * 1.1225 * F / fs));
      for (let k = k0; k <= k1; k++) e += psd[k];
      s += 10 * Math.log10(e + 1e-9); c++;
    }
    return s / c;
  });
  return { lufs, tp, plr: tp - lufs, clipped, side: 10 * Math.log10((ss + 1e-12) / (mm + 1e-12)), tone, wave, cal: { inGain, bandDb } };
}

// Streams a whole song through the chain. sink gets sample-aligned [L, R] pieces
// adding up to the source length; without a sink this only measures.
export async function renderStream(src, fs, cal, params, makeup, sink) {
  const ch = new Chain(fs, cal), ld = new Loudness(fs), a = new Float64Array(BLOCK), b = new Float64Array(BLOCK);
  ch.set({ ...params, makeup }); let skip = ch.latency;
  const go = async (L, R, ...st) => {
    const len = L.length, oL = new Float32Array(len), oR = new Float32Array(len);
    for (let i = 0; i < len; i += BLOCK) {
      const n = Math.min(BLOCK, len - i);
      for (let j = 0; j < n; j++) { a[j] = L[i + j]; b[j] = R[i + j]; }
      ch.process(a, b, n, st.map(x => x.subarray(i, i + n))); ld.push(a, b, n);
      for (let j = 0; j < n; j++) { oL[i + j] = a[j]; oR[i + j] = b[j]; }
    }
    const d = Math.min(skip, len); skip -= d; if (sink && d < len) await sink(oL.subarray(d), oR.subarray(d));
  };
  for await (const c of src.chunks()) await go(...c);
  if (src.frames) { const z = new Float32Array(ch.latency); await go(z, z); }
  return { lufs: ld.integrated() };
}

// ---------- automatic settings ----------
export const STYLES = {
  hifi:     { name: 'Hi-Fi',    hint: 'Open and dynamic',     tone: [0, 0, 0, 0, 0.5],          glue: 0.2,  warmth: 0.1,  width: 0.03, lufs: -14 },
  balanced: { name: 'Balanced', hint: 'Modern, all-round',    tone: [0.5, 0, 0, 0.3, 0.5],      glue: 0.35, warmth: 0.15, width: 0.05, lufs: -12 },
  warm:     { name: 'Warm',     hint: 'Full lows, soft top',  tone: [1, 0.8, 0, -0.8, -0.8],    glue: 0.35, warmth: 0.45, width: 0,    lufs: -13 },
  punchy:   { name: 'Punchy',   hint: 'Tight lows, forward',  tone: [1.2, -0.8, 0, 0.8, 0.5],   glue: 0.5,  warmth: 0.25, width: 0.03, lufs: -10.5 },
  bright:   { name: 'Bright',   hint: 'Crisp and airy',       tone: [0, -0.6, 0, 1, 1.8],       glue: 0.3,  warmth: 0.08, width: 0.08, lufs: -12 },
};
const TARGET = [6.5, 3.5, 0, -4.5, -12]; // typical released-music balance per region, dB
export const LIMITS = {
  bass: [-6, 6], lowmid: [-6, 6], mid: [-6, 6], presence: [-6, 6], air: [-6, 6],
  glue: [0, 1], warmth: [0, 1], width: [0.5, 1.6], lufs: [-20, -7], ceiling: [-3, -0.3],
};

function toneError(tone) { // how far each region sits from the target, ignoring overall level
  const d = tone.map((x, i) => TARGET[i] - x), w = [0.5, 1, 1.5, 1, 0.5];
  const mean = d.reduce((s, x, i) => s + x * w[i], 0) / 4.5; return d.map(x => x - mean);
}

// Each track is corrected half by its own needs and half by the album's, so the
// record sounds like one piece and the songs keep their character.
export function autoAlbum(list, styleKey) {
  const st = STYLES[styleKey], ok = list.filter(a => a.lufs > -69);
  const errs = list.map(a => toneError(a.tone)), okErr = ok.map(a => toneError(a.tone));
  const avg = [0, 1, 2, 3, 4].map(i => okErr.reduce((s, e) => s + e[i], 0) / Math.max(1, ok.length));
  const mid = ok.map(a => a.lufs).sort((x, y) => x - y)[ok.length >> 1] ?? -18;
  const round = (x, s) => Math.round(x / s) * s;
  return list.map((a, t) => {
    const p = {};
    EQ.forEach((e, i) => {
      let c = 0.5 * errs[t][i] + 0.5 * avg[i];
      c = Math.sign(c) * Math.max(0, Math.abs(c) - 1) * 0.5;
      p[e.key] = a.lufs > -69 ? round(clamp(c, -3, i === 4 ? 2.5 : 3) + st.tone[i], 0.1) : 0;
    });
    // Squashed sources get little extra compression; dynamic ones get more.
    p.glue = round(clamp(st.glue * clamp((a.plr - 7) / 7, 0.15, 1.4), 0, 1), 0.01);
    p.warmth = st.warmth;
    p.width = round(a.side < -45 ? 1 : 1 + st.width + (a.side < -14 ? 0.08 : a.side > -4 ? -0.08 : 0), 0.01);
    p.lufs = round(st.lufs + clamp((a.lufs - mid) * 0.5, -2.5, 1), 0.1);
    p.ceiling = -1;
    return p;
  });
}

// TPDF dither to 16 or 24 bits. 24-bit steps are exact in float32.
export function quantize(x, bits) {
  const q = 2 ** (bits - 1), max = q - 1;
  for (let i = 0; i < x.length; i++) x[i] = clamp(Math.round(x[i] * q + Math.random() - Math.random()), -q, max) / q;
}
