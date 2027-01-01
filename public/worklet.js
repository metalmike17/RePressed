const C = 65536, AHEAD = 10; // frames per piece, pieces kept ready
import { Chain, Loudness, db2lin, lin2db } from './dsp.js';
registerProcessor('master', class extends AudioWorkletProcessor {
  constructor() {
    super(); this.pos = 0; this.playing = false; this.mix = 1; this.wantMix = 1; this.gw = this.gd = 1; this.tw = this.td = 1; this.fade = 0; this.n = 0; this.pk = 0; this.lr = [0, 0];
    this.a = new Float64Array(128); this.b = new Float64Array(128); this.st = Array.from({ length: 6 }, () => new Float64Array(128)); this.sets = { 2: [], 4: this.st.slice(0, 2), 8: this.st }; this.solo = null;
    this.port.onmessage = ({ data: m }) => {
      if (m.load) { this.gen = m.load; this.N = m.frames; this.raw = m.raw; this.bits = new Map(); this.asked = new Set(); this.cal = m.cal; this.p = m.params; this.pos = 0; this.reset(); this.stock(); }
      if (m.unload) { this.N = 0; this.playing = false; this.bits = null; this.gen = -1; }
      if (m.piece && m.gen === this.gen) { this.bits.set(m.at, m.piece); this.asked.delete(m.at); }
      if (m.failed && m.gen === this.gen) this.asked.delete(m.at);
      if (m.params) this.p = m.params;
      if ('play' in m) this.playing = m.play;
      if ('seek' in m) { this.pos = Math.max(0, Math.floor(m.seek * sampleRate / 128) * 128); this.fade = 0; this.reset(); this.stock(); }
      if ('solo' in m) this.solo = m.solo;
      if ('mix' in m) this.wantMix = m.mix;
      if (m.gains) { this.tw = db2lin(m.gains[0]); this.td = db2lin(m.gains[1]); }
    };
  }
  reset() { this.chain = new Chain(sampleRate, this.cal); this.chain.set(this.p); this.ld = new Loudness(sampleRate); }
  soloed(at, k, c, chs, s) { // the untouched version of just the soloed stems
    const v = at(k, 2 + c), d = chs > 4 ? at(k, 4 + c) : 0, b = chs > 4 ? at(k, 6 + c) : 0; return (s.vocal ? v : 0) + (s.drums ? d : 0) + (s.bass ? b : 0) + (s.other ? at(k, c) - v - d - b : 0);
  }
  stock() { // ask for the pieces around the playhead, drop the rest
    const c = Math.floor(this.pos / C), lo = Math.max(0, c - 1), hi = Math.min(c + AHEAD, Math.ceil(this.N / C) - 1);
    for (const k of this.bits.keys()) if (k < lo || k > hi) this.bits.delete(k);
    for (let k = lo; k <= hi; k++) if (!this.bits.has(k) && !this.asked.has(k)) { this.asked.add(k); this.port.postMessage({ need: k, gen: this.gen }); }
  }
  // Past the end, pos can cross into a piece that does not exist; at() returns silence there.
  process(_, [out]) {
    if (!this.N) return true;
    const want = this.playing ? 1 : 0; if (!want && this.fade < 1e-4) { this.fade = 0; return true; }
    const { a, b, chain, N } = this, lat = chain.latency, ol = out[0], or = out[1];
    const c = Math.floor(this.pos / C), cur = this.bits.get(c), prev = this.bits.get(c - 1);
    if (this.n++ % 64 === 0) this.stock();
    if (this.pos < N && (!cur || (c && !prev))) return true; // still loading: wait without losing the place
    const at = (k, ch) => k < 0 || k >= N ? 0 : k >= c * C ? cur[ch][k - c * C] : prev[ch][k - (c - 1) * C];
    for (let i = 0; i < 128; i++) { a[i] = at(this.pos + i, 0); b[i] = at(this.pos + i, 1); }
    const all = (cur || prev)?.length || 2, rawAt = this.raw ? all - 2 : 0, chs = this.raw ? all - 2 : all, { st } = this, solo = this.solo && chs > 2 ? this.solo : null;
    for (let c = 2; c < chs; c++) { const x = st[c - 2]; for (let i = 0; i < 128; i++) x[i] = at(this.pos + i, c); }
    chain.set(this.p, 0.12); chain.process(a, b, 128, this.sets[chs]);
    for (let i = 0; i < 128; i++) {
      const k = this.pos + i - lat, dl = solo ? this.soloed(at, k, 0, chs, solo) : at(k, rawAt), dr = solo ? this.soloed(at, k, 1, chs, solo) : at(k, rawAt + 1);
      this.mix += (this.wantMix - this.mix) * 0.004; this.gw += (this.tw - this.gw) * 0.002; this.gd += (this.td - this.gd) * 0.002; this.fade += (want - this.fade) * 0.006;
      const x = this.mix * this.gw, y = (1 - this.mix) * this.gd;
      a[i] = (a[i] * x + dl * y) * this.fade; b[i] = (b[i] * x + dr * y) * this.fade;
      this.pk = Math.max(this.pk, Math.abs(a[i]), Math.abs(b[i])); this.lr[0] = Math.max(this.lr[0], Math.abs(a[i])); this.lr[1] = Math.max(this.lr[1], Math.abs(b[i])); ol[i] = a[i]; if (or) or[i] = b[i];
    }
    this.ld.push(a, b, 128); this.pos += 128;
    if (this.n % 12 === 0) {
      this.port.postMessage({ t: Math.max(0, this.pos - lat) / sampleRate, peak: lin2db(this.pk), lr: this.lr.map(lin2db), lufs: this.ld.recent(30), lim: -lin2db(chain.lim.minGain), comp: [...chain.gr], stems: chs > 2 ? chain.stems.peaks.map(lin2db) : null });
      chain.stems.peaks.fill(0);
      this.pk = 0; this.lr = [0, 0]; chain.lim.minGain = 1; if (this.ld.bins.length > 300) this.ld.bins.splice(0, 200);
    }
    if (this.pos - lat >= N && this.playing) { this.playing = false; this.port.postMessage({ ended: true }); }
    return true;
  }
});
