// Stem mixer and vocal effects. Songs are split into vocal, drums and bass; "other" is
// whatever remains, so with every fader at 0 the stems add up to exactly the original.
import { Booth, vocalParams } from './vocal.js';
const BLOCK = 128, lin = d => d <= -80 ? 0 : Math.pow(10, d / 20), tiny = x => Math.abs(x) < 1e-18 ? 0 : x;

export const STEMS = { vocal: 'Vocals', drums: 'Drums', bass: 'Bass', other: 'Everything else' };
export const MIX_DEFAULT = { drums: 0, bass: 0, other: 0, mute: {} }; // the vocal's level lives with the vocal settings
export const MIX_LIMITS = [-12, 12];
// Tone and punch for each stem. The bands sit where each instrument needs them.
export const SHAPE = { vocal: [160, 1800, 8000], drums: [75, 450, 7000], bass: [70, 350, 1500], other: [120, 1000, 7500] };
export const SHAPE_LIMITS = { low: [-9, 9], mid: [-9, 9], high: [-9, 9], punch: [-1, 1] };
const SKEYS = Object.keys(SHAPE), SPARTS = ['low', 'mid', 'high', 'punch'], shapeKey = (s, p) => 'e_' + s + '_' + p;
export const FX_LIMITS = { deess: [0, 1], comp: [0, 1], verb: [0, 1], size: [0, 1], echo: [0, 1], time: [60, 700], dbl: [0, 1], body: [0, 1] };
export const FX_DEFAULT = { on: false, kind: 'natural', deess: 0.3, comp: 0.35, verb: 0.18, size: 0.35, echo: 0, time: 250, dbl: 0, body: 0 };
export const FX_KINDS = {
  natural: { name: 'Natural room', hint: 'Light control and a small room', deess: 0.3, comp: 0.35, verb: 0.18, size: 0.35, echo: 0, time: 250 },
  radio:   { name: 'Radio ready', hint: 'Tight, smooth and close', deess: 0.5, comp: 0.7, verb: 0.1, size: 0.25, echo: 0.06, time: 120 },
  plate:   { name: 'Vintage plate', hint: 'Silky, medium-long reverb', deess: 0.35, comp: 0.45, verb: 0.38, size: 0.6, echo: 0, time: 250 },
  slap:    { name: 'Slapback', hint: 'One quick, vintage echo', deess: 0.3, comp: 0.5, verb: 0.08, size: 0.3, echo: 0.35, time: 115 },
  hall:    { name: 'Big hall', hint: 'Wide and dramatic', deess: 0.4, comp: 0.4, verb: 0.5, size: 0.9, echo: 0.1, time: 420 },
  thick:   { name: 'Thick double', hint: 'Doubled, wide and full', deess: 0.4, comp: 0.5, verb: 0.12, size: 0.3, echo: 0, time: 250, dbl: 0.6, body: 0.55 },
  dream:   { name: 'Dream echo', hint: 'Long echoes floating behind', deess: 0.4, comp: 0.45, verb: 0.35, size: 0.75, echo: 0.42, time: 480 },
};

// Flattens the choices into numbers. has: 0 no stems, 1 vocal only, 3 all stems.
export function stemParams(has, voc, mix, fx, solo) {
  const o = { ...vocalParams(has ? voc : null), sD: 0, sB: 0, sO: 0, fOn: 0, fDeess: 0, fComp: 0, fVerb: 0, fSize: 0.35, fEcho: 0, fTime: 250, fDbl: 0, fBody: 0 };
  for (const s of SKEYS) for (const p of SPARTS) o[shapeKey(s, p)] = 0;
  if (!has) return o;
  for (const s of has > 1 ? SKEYS : ['vocal']) for (const p of SPARTS) o[shapeKey(s, p)] = mix?.shape?.[s]?.[p] || 0;
  const m = mix || MIX_DEFAULT, any = solo && Object.values(solo).some(Boolean), level = (k, v) => any ? (solo[k] ? (m.mute?.[k] ? 0 : v) : -90) : m.mute?.[k] ? -90 : v;
  o.vLevel = level('vocal', voc?.level || 0);
  if (has > 1) { o.sD = level('drums', m.drums); o.sB = level('bass', m.bass); o.sO = level('other', m.other); }
  else if (any) o.sO = -90;
  if (fx?.on) Object.assign(o, { fOn: 1, fDeess: fx.deess, fComp: fx.comp, fVerb: fx.verb, fSize: fx.size, fEcho: fx.echo, fTime: fx.time, fDbl: fx.dbl || 0, fBody: fx.body || 0 });
  return o;
}
// Which separated files a set of numbers needs: 0, 1 (vocal) or 3.
export const stemsNeeded = p => !p ? 0 : p.sD || p.sB || p.sO || ['drums', 'bass', 'other'].some(s => SPARTS.some(x => p[shapeKey(s, x)])) ? 3 : p.vOn || p.fOn || p.vLevel || SPARTS.some(x => p[shapeKey('vocal', x)]) ? 1 : 0;

// Three-band tone plus a transient shaper: punch compares a fast and a slow envelope, so it
// lifts (or softens) the attack of each hit without changing the overall level much.
class Shaper {
  constructor(fs, name, Biquad, coefs) {
    Object.assign(this, { fs, name, coefs, f: SHAPE[name] }); this.q = ['ls', 'peak', 'hs'].map((t, i) => new Biquad(coefs(t, this.f[i], fs, 0.7, 0))); this.on = false; this.fast = this.slow = 0; this.gain = 1;
    const k = s => 1 - Math.exp(-1 / (fs * s)); this.fa = k(0.0008); this.fr = k(0.05); this.sa = k(0.025); this.sr = k(0.09); this.gk = k(0.0006);
  }
  set(p) { const v = SPARTS.map(x => p[shapeKey(this.name, x)]); this.on = v.some(x => Math.abs(x) > 1e-4); if (this.on) this.q.forEach((b, i) => b.k = this.coefs(['ls', 'peak', 'hs'][i], this.f[i], this.fs, 0.7, v[i])); this.punch = v[3]; }
  run(a, b, n) {
    if (!this.on) { this.fast = this.slow = 0; this.gain = 1; return; }
    for (const q of this.q) { q.run(a, n, 0); q.run(b, n, 1); }
    if (Math.abs(this.punch) < 1e-4) return;
    for (let i = 0; i < n; i++) {
      const e = Math.max(Math.abs(a[i]), Math.abs(b[i])); this.fast += (e - this.fast) * (e > this.fast ? this.fa : this.fr); this.slow += (e - this.slow) * (e > this.slow ? this.sa : this.sr);
      const over = this.fast > 1e-4 ? Math.min(1, Math.max(0, 1 - this.slow / this.fast)) : 0, g = Math.pow(10, this.punch * over * 9 / 20); this.gain += (g - this.gain) * this.gk; a[i] *= this.gain; b[i] *= this.gain;
    }
  }
}

class Effects {
  constructor(fs, Biquad, coefs) {
    this.fs = fs; this.mk = (t, f) => new Biquad(coefs(t, f, fs)); this.ms = s => 1 - Math.exp(-1 / (fs * s));
    this.at = this.ms(0.001); this.rt = this.ms(0.06); this.ca = this.ms(0.008); this.cr = this.ms(0.16);
    this.reset();
  }
  reset() {
    const { fs } = this, buf = s => new Float32Array(Math.ceil(fs * s)); this.clean = true;
    this.sib = this.mk('hp', 5500); this.h = [new Float64Array(BLOCK), new Float64Array(BLOCK)]; this.eh = this.ef = this.ec = this.sl = this.sr = 0;
    this.dl = [buf(0.75), buf(0.75)]; this.dp = 0; this.dlp = [0, 0]; this.dhp = [0, 0]; this.time = 0;
    this.db = buf(0.1); this.dw = 0; this.ph = [0, 0.5]; this.bl = this.bh = this.be = 0;
    this.pre = buf(0.022); this.pp = 0; this.ihp = 0; this.ilp = 0;
    this.lines = [29.7, 37.1, 41.1, 43.7, 53.3, 59.9, 67.7, 73.1].map(t => new Float32Array(Math.round(fs * t / 1000))); this.lp = new Float64Array(8); this.ix = new Int32Array(8); this.o = new Float64Array(8);
  }
  run(a, b, n, p, inGain) { // in place on the vocal
    const { fs, h } = this; this.clean = false; const wet = p.fOn;
    for (let i = 0; i < n; i++) { h[0][i] = a[i]; h[1][i] = b[i]; } this.sib.run(h[0], n, 0); this.sib.run(h[1], n, 1);
    const thr = -20 - 10 * p.fComp, slope = 1 - 1 / (1 + 4 * p.fComp), mk = Math.max(0, -20 - thr) * slope * 0.8, rt60 = 0.5 + 3.6 * p.fSize * p.fSize;
    const fb = this.lines.map(l => Math.pow(10, -3 * l.length / fs / rt60)), damp = 0.45 - 0.2 * p.fSize, kH = 1 - Math.exp(-2 * Math.PI * 220 / fs), kL = 1 - Math.exp(-2 * Math.PI * 7000 / fs), kD = 1 - Math.exp(-2 * Math.PI * 4500 / fs), kS = 1 - Math.exp(-2 * Math.PI * 3700 / fs), D = this.dl[0].length, B = this.db.length, W = 0.045, kBl = 1 - Math.exp(-2 * Math.PI * 900 / fs), kBh = 1 - Math.exp(-2 * Math.PI * 130 / fs);
    const target = Math.min(D - 2, p.fTime * fs / 1000); if (!this.time) this.time = target;
    for (let i = 0; i < n; i++) {
      let l = a[i], r = b[i]; const sl = h[0][i], sr = h[1][i];
      // De-esser: turns down the top only while it outweighs the rest of the voice.
      // The cut itself uses a gentle one-pole split, which stays in phase with the voice.
      this.sl = tiny(this.sl + (l - this.sl) * kS); this.sr = tiny(this.sr + (r - this.sr) * kS);
      const eh = sl * sl + sr * sr, ef = l * l + r * r; this.eh += (eh - this.eh) * (eh > this.eh ? this.at : this.rt); this.ef += (ef - this.ef) * (ef > this.ef ? this.at : this.rt);
      if (p.fDeess > 0.001) { const ratio = this.eh / (this.ef + 1e-9), cut = ratio > 0.12 ? 1 - Math.pow(0.12 / ratio, 1.2 * p.fDeess) : 0; l -= (l - this.sl) * cut; r -= (r - this.sr) * cut; }
      // Compressor, level-matched so more compression does not simply mean louder.
      const e = (l * l + r * r) / 2 * inGain * inGain; this.ec += (e - this.ec) * (e > this.ec ? this.ca : this.cr);
      if (p.fComp > 0.001) { const over = 10 * Math.log10(this.ec + 1e-9) - thr, g = Math.pow(10, (mk - (over > 0 ? over * slope : 0)) / 20); l *= g; r *= g; }
      // Body: a squashed, warmed copy of the chest range tucked under the voice.
      if (p.fBody > 0.001) {
        const m = (l + r) / 2; this.bl = tiny(this.bl + (m - this.bl) * kBl); this.bh = tiny(this.bh + (this.bl - this.bh) * kBh); const band = this.bl - this.bh, mag = Math.abs(band); this.be += (mag - this.be) * (mag > this.be ? this.ca : this.cr);
        const ref = 0.16 / inGain, sq = band * Math.min(3.6, Math.pow(ref / (this.be + ref * 0.02), 0.6)) * inGain, add = Math.tanh(sq * 2.2) / 2.2 / inGain * p.fBody * 0.7; l += add; r += add;
      }
      let ol = l, or = r; const mono = (l + r) / 2;
      // Doubler: two copies, one a touch flat on the left and one a touch sharp on the right,
      // each a few milliseconds late. Two crossfading read heads do the tiny pitch shift.
      this.db[this.dw] = mono;
      if (p.fDbl > 0.001) {
        for (let c = 0; c < 2; c++) {
          this.ph[c] += (c ? -1 : 1) * 0.0055 / (W * fs); if (this.ph[c] >= 1) this.ph[c] -= 1; else if (this.ph[c] < 0) this.ph[c] += 1;
          let y = 0; for (let h = 0; h < 2; h++) { const u = (this.ph[c] + h * 0.5) % 1, w = Math.sin(Math.PI * u); let q = this.dw - (c ? 0.019 : 0.013) * fs - u * W * fs; if (q < 0) q += B; const q0 = q | 0, fr = q - q0; y += (this.db[q0] * (1 - fr) + this.db[q0 + 1 === B ? 0 : q0 + 1] * fr) * w * w; }
          if (c) or += y * p.fDbl * 0.75; else ol += y * p.fDbl * 0.75;
        }
      }
      this.dw = this.dw + 1 === B ? 0 : this.dw + 1;
      // Ping-pong echo with darkened repeats.
      this.time += (target - this.time) * 0.0004; let q = this.dp - this.time; if (q < 0) q += D; const q0 = q | 0, fr = q - q0, q1 = q0 + 1 === D ? 0 : q0 + 1;
      const e0 = this.dl[0][q0] * (1 - fr) + this.dl[0][q1] * fr, e1 = this.dl[1][q0] * (1 - fr) + this.dl[1][q1] * fr;
      const p0 = this.dlp, h0 = this.dhp;
      p0[0] = tiny(p0[0] + (mono + e1 * 0.38 - p0[0]) * kD); h0[0] = tiny(h0[0] + (p0[0] - h0[0]) * kH); this.dl[0][this.dp] = p0[0] - h0[0];
      p0[1] = tiny(p0[1] + (e0 * 0.8 - p0[1]) * kD); h0[1] = tiny(h0[1] + (p0[1] - h0[1]) * kH); this.dl[1][this.dp] = p0[1] - h0[1];
      this.dp = this.dp + 1 === D ? 0 : this.dp + 1; ol += e0 * p.fEcho; or += e1 * p.fEcho;
      // Reverb: eight delay lines feeding each other (Householder), band-limited at the input.
      const send = mono + (e0 + e1) * p.fEcho * 0.3; this.ihp = tiny(this.ihp + (send - this.ihp) * kH); this.ilp = tiny(this.ilp + (send - this.ihp - this.ilp) * kL);
      const x = this.pre[this.pp]; this.pre[this.pp] = this.ilp; this.pp = this.pp + 1 === this.pre.length ? 0 : this.pp + 1;
      const o = this.o; let sum = 0; for (let k = 0; k < 8; k++) { this.lp[k] = tiny(this.lp[k] + (this.lines[k][this.ix[k]] * fb[k] - this.lp[k]) * (1 - damp)); o[k] = this.lp[k]; sum += o[k]; }
      sum /= 4; for (let k = 0; k < 8; k++) { this.lines[k][this.ix[k]] = o[k] - sum + (k & 1 ? -x : x) * 0.35; if (++this.ix[k] === this.lines[k].length) this.ix[k] = 0; }
      const v = p.fVerb * 1.5; ol += (o[0] - o[2] + o[4] - o[6]) * v; or += (o[1] - o[3] + o[5] - o[7]) * v;
      a[i] += (ol - a[i]) * wet; b[i] += (or - b[i]) * wet;
    }
  }
}

export class StemStage {
  constructor(fs, Biquad, coefs, responseDb) {
    this.booth = new Booth(fs, Biquad, coefs, responseDb); this.fx = new Effects(fs, Biquad, coefs);
    this.v = [new Float64Array(BLOCK), new Float64Array(BLOCK)]; this.shapers = SKEYS.map(s => new Shaper(fs, s, Biquad, coefs)); this.w = Array.from({ length: 6 }, () => new Float64Array(BLOCK)); this.g = null; this.peaks = [0, 0, 0, 0];
  }
  set(p, inGain) { this.p = p; this.in = inGain; this.booth.set(p, inGain); for (const s of this.shapers) s.set(p); }
  // st: [vocal L, R] or [vocal L, R, drums L, R, bass L, R]. Rewrites the mix in L, R.
  run(L, R, st, n) {
    const p = this.p, to = [lin(p.vLevel), lin(p.sD), lin(p.sB), lin(p.sO)], from = this.g || to, [a, b] = this.v, full = st.length > 2, pk = this.peaks; this.g = to;
    for (let i = 0; i < n; i++) { a[i] = st[0][i]; b[i] = st[1][i]; }
    if (p.vOn > 1e-4) this.booth.run(a, b, n);
    if (p.fOn > 1e-4) this.fx.run(a, b, n, p, this.in); else if (!this.fx.clean) this.fx.reset();
    const [d0, d1, b0, b1, o0, o1] = this.w, [sv, sd, sb, so] = this.shapers;
    for (let i = 0; i < n; i++) { o0[i] = L[i] - st[0][i]; o1[i] = R[i] - st[1][i]; }
    if (full) for (let i = 0; i < n; i++) { o0[i] -= (d0[i] = st[2][i]) + (b0[i] = st[4][i]); o1[i] -= (d1[i] = st[3][i]) + (b1[i] = st[5][i]); }
    sv.run(a, b, n); if (full) { sd.run(d0, d1, n); sb.run(b0, b1, n); so.run(o0, o1, n); }
    for (let c = 0; c < 2; c++) {
      const x = c ? R : L, v = this.v[c], d = c ? d1 : d0, s = c ? b1 : b0, o = c ? o1 : o0;
      for (let i = 0; i < n; i++) {
        const t = (i + 1) / n, vo = v[i] * (from[0] + (to[0] - from[0]) * t), rest = o[i] * (from[3] + (to[3] - from[3]) * t), dr = full ? d[i] * (from[1] + (to[1] - from[1]) * t) : 0, bs = full ? s[i] * (from[2] + (to[2] - from[2]) * t) : 0;
        x[i] = rest + vo + dr + bs;
        if (Math.abs(vo) > pk[0]) pk[0] = Math.abs(vo); if (Math.abs(dr) > pk[1]) pk[1] = Math.abs(dr); if (Math.abs(bs) > pk[2]) pk[2] = Math.abs(bs); if (Math.abs(rest) > pk[3]) pk[3] = Math.abs(rest);
      }
    }
  }
}
