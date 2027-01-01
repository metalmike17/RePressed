// The vocal booth: re-voices a separated vocal with the character of classic mics and
// preamps. These are voicings by ear from each unit's published traits and reputation,
// not measurements of real units.
const BLOCK = 128;

// Every mic and preamp is a set of gains (dB) on the same bands, so switching glides
// smoothly and mic and preamp simply add up.
//            110 Hz shelf, 260 Hz, 900 Hz, 3 kHz, 6.5 kHz, 12 kHz shelf
export const VBANDS = [['ls', 110, 0.7], ['peak', 260, 0.8], ['peak', 900, 0.8], ['peak', 3000, 0.9], ['peak', 6500, 1], ['hs', 12000, 0.7]];

export const MICS = {
  none:   { name: 'No mic change', hint: 'Keeps the vocal as recorded', g: [0, 0, 0, 0, 0, 0], cut: 20, drive: 0, even: 0 },
  u47:    { name: 'Neumann U 47', hint: 'Tube. Full lows, forward mids, airy top', g: [1.8, 1.6, 0.8, 1.4, 0.8, 1.2], cut: 30, drive: 0.28, even: 0.5 },
  m251:   { name: 'Telefunken ELA M 251', hint: 'Tube. Deep lows, detailed mids, silky top', g: [1.5, 0.3, 0, 0.6, 1.4, 3], cut: 25, drive: 0.2, even: 0.5 },
  u67:    { name: 'Neumann U 67', hint: 'Tube. Smooth, musical, gentle upper mids', g: [0.8, 1.1, 0.7, -0.6, 0.4, 0.6], cut: 35, drive: 0.32, even: 0.5 },
  u87:    { name: 'Neumann U 87 Ai', hint: 'Solid state. Even, with a little top lift', g: [0, 0.3, 0.5, 0.8, 1, 1.4], cut: 40, drive: 0.06, even: 0.1 },
  c800g:  { name: 'Sony C-800G', hint: 'Tube. Ultra clear, bright and up front', g: [0, -1, -0.5, 1.2, 2.6, 3.8], cut: 35, drive: 0.1, even: 0.4 },
  c414:   { name: 'AKG C414 XLII', hint: 'Solid state. Open, with a broad presence lift', g: [0, -0.4, 0, 1.4, 2, 2], cut: 30, drive: 0.03, even: 0.1 },
  tlm103: { name: 'Neumann TLM 103', hint: 'Solid state. Clean, with an airy 5 to 15 kHz rise', g: [0.3, 0, -0.3, 0.6, 2.6, 2.6], cut: 45, drive: 0.02, even: 0 },
  sm7b:   { name: 'Shure SM7B', hint: 'Dynamic. Warm, smooth, soft top', g: [0.8, 1.2, 0.4, 1.6, 0.8, -4.5], cut: 65, drive: 0.1, even: 0.1 },
  re20:   { name: 'Electro-Voice RE20', hint: 'Dynamic. Even lows and mids, never harsh', g: [0.6, -0.3, 0.5, 0.4, 0.2, -2.6], cut: 50, drive: 0.05, even: 0 },
  manley: { name: 'Manley Reference Gold', hint: 'Tube. Transparent, sparkling top', g: [0.6, -0.5, 0, 0.5, 1.8, 3.4], cut: 25, drive: 0.1, even: 0.5 },
};

export const PREAMPS = {
  none:   { name: 'No preamp', hint: 'Mic only', g: [0, 0, 0, 0, 0, 0], cut: 20, drive: 0, even: 0 },
  n1073:  { name: 'Neve 1073', hint: 'Transformer. Thick and warm with a soft sheen', g: [1.2, 0.8, 0, 0.3, 0.3, 0.8], cut: 25, drive: 0.55, even: 0.3 },
  a512:   { name: 'API 512c', hint: 'Transformer. Punchy, forward mids', g: [0.3, -0.3, 0.9, 1.2, 0.3, 0], cut: 25, drive: 0.45, even: 0.1 },
  ssl4k:  { name: 'SSL 4000', hint: 'Solid state. Clear, tight and detailed', g: [-0.3, -0.5, 0, 0.7, 0.9, 0.5], cut: 30, drive: 0.2, even: 0 },
  v76:    { name: 'Telefunken V76', hint: 'Tube. Rich, rounded, vintage', g: [1, 1.1, 0.5, 0, -0.3, -0.6], cut: 30, drive: 0.65, even: 0.6 },
  ua610:  { name: 'Universal Audio 610', hint: 'Tube. Warm and gritty when pushed', g: [1, 0.9, 0.2, 0.2, 0, -0.3], cut: 25, drive: 0.8, even: 0.6 },
  avalon: { name: 'Avalon VT-737sp', hint: 'Tube. Polished, with smooth air', g: [0.4, 0, 0, 0.2, 0.7, 1.6], cut: 20, drive: 0.25, even: 0.5 },
  manley: { name: 'Manley Voxbox', hint: 'Tube. Big, creamy and open', g: [0.8, 0.5, 0, 0.3, 0.5, 1.3], cut: 20, drive: 0.4, even: 0.5 },
  grace:  { name: 'Grace m101', hint: 'Solid state. Clean and uncoloured', g: [0, 0, 0, 0, 0, 0.1], cut: 15, drive: 0, even: 0 },
};

export const VOCAL_DEFAULT = { on: true, mic: 'u47', pre: 'n1073', amount: 1, drive: 0.35, level: 0 };
export const VOCAL_LIMITS = { amount: [0, 1.5], drive: [0, 1], level: [-12, 12] };

// Turns the choices into plain numbers, which the chain can glide between.
export function vocalParams(v) {
  const o = { vOn: 0, vCut: 20, vDrive: 0, vEven: 0, vLevel: 0 }; VBANDS.forEach((_, i) => o['vb' + i] = 0);
  if (!v?.on) return o;
  const m = MICS[v.mic] || MICS.none, p = PREAMPS[v.pre] || PREAMPS.none, k = v.amount;
  o.vOn = 1; o.vLevel = v.level; o.vCut = 20 + (Math.max(m.cut, p.cut, 20) - 20) * Math.min(1, k);
  VBANDS.forEach((_, i) => o['vb' + i] = (m.g[i] + p.g[i]) * k);
  const a = m.drive * k * 0.6, b = p.drive * v.drive * 2.2; o.vDrive = a + b; o.vEven = a + b ? (a * m.even + b * p.even) / (a + b) : 0;
  return o;
}

// coefs and responseDb are passed in by dsp.js to avoid a circular import.
export class Booth {
  constructor(fs, Biquad, coefs, responseDb) {
    Object.assign(this, { fs, coefs, responseDb }); const flat = (t, f, q) => new Biquad(coefs(t, f, fs, q, 0));
    this.hp = new Biquad(coefs('hp', 20, fs)); this.eq = VBANDS.map(([t, f, q]) => flat(t, f, q));
    this.lp = new Biquad(coefs('lp', 4500, fs)); this.dc = new Biquad(coefs('hp', 25, fs));
    this.a = [new Float64Array(BLOCK), new Float64Array(BLOCK)]; this.s = new Float64Array(BLOCK);
  }
  set(p, inGain) {
    const { fs, coefs, responseDb } = this; this.p = p; this.in = inGain;
    this.hp.k = coefs('hp', p.vCut, fs); VBANDS.forEach(([t, f, q], i) => this.eq[i].k = coefs(t, f, fs, q, p['vb' + i]));
    // Keep the vocal as loud as before, so choosing a mic changes tone and not volume.
    let e = 0, w = 0; for (const [f, g] of [[200, 1], [400, 1.5], [800, 1.5], [1600, 1.3], [3200, 1.2], [6400, 0.5]]) { e += g * this.eq.reduce((s, b) => s + responseDb(b.k, f, fs), 0); w += g; }
    this.out = Math.pow(10, -e / w / 20);
  }
  run(a, b, n) { // re-voices the vocal in place; vOn fades between untouched and re-voiced
    const p = this.p, on = p.vOn, { s, out } = this, d = 0.2 + 5 * p.vDrive, bias = p.vEven * 0.45, tb = Math.tanh(bias), norm = 1 / (d * (1 - tb * tb)), wet = Math.min(1, p.vDrive * 8);
    for (let ch = 0; ch < 2; ch++) {
      const v = ch ? b : a, x = this.a[ch]; for (let i = 0; i < n; i++) x[i] = v[i];
      this.hp.run(x, n, ch); for (const e of this.eq) e.run(x, n, ch);
      // Saturate only below 4.5 kHz so the harmonics stay clean; add just the difference.
      for (let i = 0; i < n; i++) s[i] = x[i]; this.lp.run(s, n, ch);
      for (let i = 0; i < n; i++) { const u = s[i] * this.in; s[i] = ((Math.tanh(d * u + bias) - tb) * norm - u) / this.in * wet; }
      this.dc.run(s, n, ch);
      for (let i = 0; i < n; i++) v[i] += ((x[i] + s[i]) * out - v[i]) * on;
    }
  }
}
