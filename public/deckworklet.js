import { Rig } from './deck.js';
registerProcessor('decks', class extends AudioWorkletProcessor {
  constructor() {
    super(); this.rig = new Rig(sampleRate); this.n = 0; this.evs = []; this.rig.onEvent = m => this.evs.push(m); this.tape = null; this.spare = new Float32Array(128);
    const acts = m => { for (const a of m.acts) this.rig.apply(a); };
    this.port.onmessage = ({ data: m }) => {
      if (m.hand) m.hand.onmessage = ({ data }) => acts(data); // the phone's own line
      if (m.acts) acts(m);
      if (m.hook) this.rig.hooks.set(m.hook.id, m.hook);
      if (m.load) { const { d, L, R, rate } = m.load; this.rig.mix.decks[d].load(L, R, rate); this.port.postMessage({ loaded: d }); }
      if (m.start) this.rig.start(m.start.take, m.start.record);
      if (m.stop) this.port.postMessage({ took: this.rig.stop() });
      if ('tape' in m) { if (m.tape) { this.tape = new Float32Array(32768); this.w = 0; } else { this.flush(); this.tape = null; this.port.postMessage({ taped: true }); } }
    };
  }
  flush() { if (this.tape && this.w) { const x = this.tape.slice(0, this.w); this.port.postMessage({ sound: x }, [x.buffer]); this.w = 0; } }
  process(_, [out]) {
    const L = out[0], R = out[1] || this.spare, r = this.rig, x = r.mix; if (r.process(L, R, 128)) this.port.postMessage({ over: true });
    if (this.tape) { for (let i = 0; i < 128; i++) { this.tape[this.w++] = L[i]; this.tape[this.w++] = R[i]; } if (this.w === this.tape.length) this.flush(); }
    if (++this.n % 5 === 0) { this.port.postMessage({ s: x.decks.map(d => [d.time, d.vel, d.motor, d.held, d.home && (d.hook || d.lock !== null) ? d.ghost / d.home.rate : d.time]), pk: x.strips.map(s => s.peak), out: [...x.peak], t: r.t / sampleRate, evs: this.evs }); this.evs = []; x.peak[0] = x.peak[1] = 0; for (const s of x.strips) s.peak = 0; }
    return true;
  }
});
