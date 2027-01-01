import test from 'node:test'; import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process'; import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import * as D from '../public/dsp.js';

// Synthetic "song": kick, bass, chords, hats, with quiet and loud parts.
export function song(fs, sec, amp = 0.3) {
  const N = fs * sec, L = new Float32Array(N), R = new Float32Array(N); let s = 1, lp = 0;
  const rnd = () => (s = (s * 16807) % 2147483647) / 1073741823.5 - 1;
  for (let i = 0; i < N; i++) {
    const t = i / fs, b = t % 0.5, sect = t % 8 < 2 ? 0.3 : 1, n = rnd(); lp += (n - lp) * 0.3;
    const kick = Math.sin(2 * Math.PI * (50 * b + 8 * (1 - Math.exp(-b * 30)))) * Math.exp(-b * 9) * 1.4;
    const bass = Math.sin(2 * Math.PI * 82 * t) * 0.5, hat = (n - lp) * Math.exp(-((t + 0.25) % 0.25) * 40) * 0.5;
    let c1 = 0, c2 = 0; for (const f of [220, 277, 330, 660, 1320, 2640]) { c1 += Math.sin(2 * Math.PI * f * t) * 60 / f; c2 += Math.sin(2 * Math.PI * f * 1.003 * t + 1) * 60 / f; }
    L[i] = amp * sect * (kick + bass + c1 + hat); R[i] = amp * sect * (kick + bass + c2 + hat * 0.6);
  }
  return [L, R];
}
const ffLoud = (L, R, fs) => { // independent check with ffmpeg's ebur128
  const d = mkdtempSync(join(tmpdir(), 'am-')), f = join(d, 'x.f32'), x = new Float32Array(L.length * 2);
  for (let i = 0; i < L.length; i++) { x[2 * i] = L[i]; x[2 * i + 1] = R[i]; }
  writeFileSync(f, new Uint8Array(x.buffer));
  const o = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-f', 'f32le', '-ar', String(fs), '-ac', '2', '-i', f, '-af', 'ebur128=peak=true', '-f', 'null', '-']).stderr.toString();
  rmSync(d, { recursive: true });
  const s = o.slice(o.lastIndexOf('Summary')); return { lufs: +/I:\s+(-?[\d.]+)/.exec(s)[1], tp: +/Peak:\s+(-?[\d.]+)/.exec(s)[1] };
};
const flat = { bass: 0, lowmid: 0, mid: 0, presence: 0, air: 0, glue: 0, warmth: 0, width: 1, lufs: -14, ceiling: -1 };

for (const fs of [44100, 96000]) test(`loudness and true peak agree with ffmpeg @${fs}`, async () => {
  const [L, R] = song(fs, 12), m = D.measure(L, R, fs), f = ffLoud(L, R, fs);
  assert.ok(Math.abs(m.lufs - f.lufs) < 0.15, `${m.lufs} vs ${f.lufs}`); assert.ok(Math.abs(m.tp - f.tp) < 0.3, `${m.tp} vs ${f.tp}`);
});

test('neutral settings are transparent (flat response)', async () => {
  const fs = 48000, n = 8192;
  for (const f of [60, 150, 440, 1000, 2500, 8000, 15000]) {
    const c = new D.Chain(fs, { inGain: 0, bandDb: [-20, -20, -20] }); c.set({ ...flat, makeup: 0 });
    let e = 0, r = 0, k = 0;
    for (let b = 0; b < 300; b++) {
      const L = new Float64Array(128), R = new Float64Array(128);
      for (let i = 0; i < 128; i++, k++) { L[i] = R[i] = 0.1 * Math.sin(2 * Math.PI * f * k / fs); if (b > 100) r += L[i] ** 2; }
      c.process(L, R, 128); if (b > 100) for (const x of L) e += x * x;
    }
    const db = 10 * Math.log10(e / r); assert.ok(Math.abs(db) < 0.15, `${f} Hz: ${db} dB`);
  }
});

test('output lines up with the input sample for sample', async () => {
  const fs = 44100, N = fs, L = new Float32Array(N), R = new Float32Array(N); L[20000] = R[20000] = 0.5;
  const r = await D.master(D.arraySource(L, R), fs, { inGain: 0, bandDb: [-20, -20, -20] }, flat, { makeup: 0, render: true });
  let at = 0; for (let i = 0; i < N; i++) if (Math.abs(r.out[0][i]) > Math.abs(r.out[0][at])) at = i;
  assert.equal(r.out[0].length, N); assert.ok(Math.abs(at - 20000) <= 2, `peak at ${at}`);
});

for (const style of Object.keys(D.STYLES)) for (const amp of [0.02, 0.9]) test(`${style}, source amp ${amp}: hits loudness, never exceeds ceiling`, async () => {
  const fs = 44100, [L, R] = song(fs, 16, amp), a = await D.analyze(D.arraySource(L, R), fs), [p] = D.autoAlbum([a], style);
  const r = await D.master(D.arraySource(L, R), fs, a.cal, p, { render: true }), f = ffLoud(...r.out, fs);
  assert.ok(Math.abs(f.lufs - p.lufs) < 0.5, `target ${p.lufs}, got ${f.lufs}`);
  assert.ok(f.tp <= p.ceiling + 0.1, `true peak ${f.tp}`);
});

test('live processing matches the export', async () => {
  const fs = 44100, [L, R] = song(fs, 10), a = await D.analyze(D.arraySource(L, R), fs), [p] = D.autoAlbum([a], 'punchy');
  const r = await D.master(D.arraySource(L, R), fs, a.cal, p, { render: true }), c = new D.Chain(fs, a.cal); c.set({ ...p, makeup: r.makeup });
  let worst = 0;
  for (let i = 0; i + 128 <= L.length; i += 128) {
    const x = Float64Array.from(L.subarray(i, i + 128)), y = Float64Array.from(R.subarray(i, i + 128)); c.process(x, y, 128);
    for (let j = 0; j < 128; j++) { const o = i + j - c.latency; if (o >= 0) worst = Math.max(worst, Math.abs(x[j] - r.out[0][o])); }
  }
  assert.ok(worst < 1e-5, `difference ${worst}`);
});

test('silence and very short files survive', async () => {
  for (const n of [0, 50, 44100]) {
    const z = new Float32Array(n), a = await D.analyze(D.arraySource(z, z), 44100), [p] = D.autoAlbum([a], 'hifi'), r = await D.master(D.arraySource(z, z), 44100, a.cal, p, { render: true });
    assert.equal(r.out[0].length, n); assert.ok(r.out[0].every(x => x === 0)); assert.ok(Object.values(p).every(Number.isFinite), JSON.stringify(p));
  }
});

test('24-bit quantising is exact in float32', async () => {
  const x = new Float32Array(1000).map((_, i) => Math.sin(i) * 0.9); D.quantize(x, 24);
  assert.ok(x.every(v => Number.isInteger(v * 2 ** 23)));
});

test('streamed export matches the in-memory render', async () => {
  const fs = 44100, [L, R] = song(fs, 10), a = await D.analyze(D.arraySource(L, R), fs), [p] = D.autoAlbum([a], 'punchy');
  const r = await D.master(D.arraySource(L, R), fs, a.cal, p, { render: true }); let at = 0, worst = 0;
  await D.renderStream(D.arraySource(L, R), fs, a.cal, p, r.makeup, (l) => { for (const v of l) worst = Math.max(worst, Math.abs(v - r.out[0][at++])); });
  assert.equal(at, L.length); assert.ok(worst < 1e-5, `difference ${worst}`);
});

import { MICS, PREAMPS, vocalParams, VOCAL_DEFAULT } from '../public/vocal.js';
const sine = (f, fs, N, a) => new Float32Array(N).map((_, i) => a * Math.sin(2 * Math.PI * f * i / fs));
const power = (x, f, fs) => { let c = 0, s = 0, n = 0; for (let i = x.length >> 1; i < x.length; i++, n++) { c += x[i] * Math.cos(2 * Math.PI * f * i / fs); s += x[i] * Math.sin(2 * Math.PI * f * i / fs); } return 20 * Math.log10(2 * Math.hypot(c, s) / n + 1e-9); };
function booth(v, voc, back, fs) { // runs only the booth and returns the left channel
  const ch = new D.Chain(fs, { inGain: 0, bandDb: [-20, -20, -20] }); ch.set({ ...flat, makeup: 0, ...vocalParams(v) }); const out = new Float32Array(voc.length);
  for (let i = 0; i < voc.length; i += 128) { const V = voc.subarray(i, i + 128), a = Float64Array.from(V, (x, j) => x + back[i + j]), b = a.slice(); ch.stems.run(a, b, [V, V], V.length); out.set(a, i); }
  return out;
}
test('vocal booth: off leaves the mix untouched, and the band is never altered', () => {
  const fs = 48000, N = 48000, voc = sine(440, fs, N, 0.2), band = sine(1700, fs, N, 0.3);
  const off = booth({ ...VOCAL_DEFAULT, on: false }, voc, band, fs); assert.ok(off.every((x, i) => Math.abs(x - voc[i] - band[i]) < 1e-6));
  const on = booth(VOCAL_DEFAULT, voc, band, fs); assert.ok(Math.abs(power(on, 1700, fs) - 20 * Math.log10(0.3)) < 0.05);
});
test('vocal booth: voicings differ in tone, stay level-matched, and drive adds harmonics', () => {
  const fs = 48000, N = 24000, z = new Float32Array(N), at = (v, f) => power(booth({ ...VOCAL_DEFAULT, ...v }, sine(f, fs, N, 0.1), z, fs), f, fs) + 20;
  assert.ok(at({ mic: 'c800g', pre: 'none' }, 13000) > 2.5); assert.ok(at({ mic: 'sm7b', pre: 'none' }, 13000) < -3);
  for (const mic in MICS) for (const pre in PREAMPS) { const m = [300, 700, 1500, 3000].reduce((s, f) => s + at({ mic, pre }, f), 0) / 4; assert.ok(Math.abs(m) < 1.3, `${mic}+${pre} changes level by ${m.toFixed(2)} dB`); }
  const h = d => power(booth({ ...VOCAL_DEFAULT, mic: 'none', pre: 'ua610', drive: d }, sine(300, fs, N, 0.3), z, fs), 900, fs); assert.ok(h(1) > h(0) + 15);
});

import { stemParams, stemsNeeded, FX_KINDS, FX_DEFAULT, MIX_DEFAULT } from '../public/stems.js';
const noise = (N, a, s = 7) => new Float32Array(N).map(() => a * ((s = (s * 16807) % 2147483647) / 1073741823.5 - 1)), rms = (x, i = 0, j = x.length) => Math.sqrt(x.subarray(i, j).reduce((t, v) => t + v * v, 0) / (j - i));
function stage(st, rest, p, fs = 48000, inGain = 0) {
  const ch = new D.Chain(fs, { inGain, bandDb: [-20, -20, -20] }); ch.set({ ...flat, makeup: 0, ...p }); const N = rest.length, out = new Float32Array(N);
  for (let i = 0; i < N; i += 128) { const cut = st.flatMap(x => [x.subarray(i, i + 128), x.subarray(i, i + 128)]), a = Float64Array.from(rest.subarray(i, i + 128), (x, j) => x + st.reduce((t, s) => t + s[i + j], 0)), b = a.slice(); ch.stems.run(a, b, cut, a.length); out.set(a, i); }
  return out;
}
test('stem mixer: zero is the original; mute, solo and levels act on the right stem', () => {
  const N = 9600, v = noise(N, 0.2, 3), d = noise(N, 0.2, 5), b = noise(N, 0.2, 9), o = noise(N, 0.2, 11), V = { on: false, level: 0 }, mix = (m, s, lv = 0) => stage([v, d, b], o, stemParams(3, { ...V, level: lv }, { ...MIX_DEFAULT, ...m }, null, s));
  const near = (x, f) => assert.ok(x.every((y, i) => Math.abs(y - f(i)) < 1e-5)), dB = x => 10 ** (x / 20);
  near(mix({}), i => v[i] + d[i] + b[i] + o[i]); near(mix({ mute: { vocal: true } }), i => d[i] + b[i] + o[i]); near(mix({}, { drums: true }), i => d[i]); near(mix({}, { vocal: true, bass: true }), i => v[i] + b[i]);
  near(mix({ drums: 6, bass: -6, other: 3 }, null, -3), i => v[i] * dB(-3) + d[i] * dB(6) + b[i] * dB(-6) + o[i] * dB(3));
  assert.equal(stemsNeeded(stemParams(3, V, MIX_DEFAULT, FX_DEFAULT)), 0); assert.equal(stemsNeeded(stemParams(1, { ...V, level: 2 }, null, null)), 1); assert.equal(stemsNeeded(stemParams(3, V, { ...MIX_DEFAULT, bass: 1 }, null)), 3);
});
const fxOf = o => stemParams(1, { on: false, level: 0 }, null, { ...FX_DEFAULT, on: true, deess: 0, comp: 0, verb: 0, echo: 0, ...o });
test('vocal effects: each one does its job and the band is untouched', () => {
  const fs = 48000, N = fs, z = new Float32Array(N);
  const voice = new Float32Array(N).map((_, i) => 0.1 * Math.sin(2 * Math.PI * 300 * i / fs)), ess = new Float32Array(N).map((_, i) => 0.1 * Math.sin(2 * Math.PI * 7500 * i / fs)), all = { deess: 1, comp: 1, verb: 1, echo: 1 };
  assert.ok(stage([voice], z, fxOf({})).every((x, i) => Math.abs(x - voice[i]) < 1e-6)); assert.ok(stage([z], voice, fxOf(all)).every((x, i) => Math.abs(x - voice[i]) < 1e-6));
  const cut = x => 20 * Math.log10(rms(stage([x], z, fxOf({ deess: 1 })), N / 2) / rms(x, N / 2)); assert.ok(cut(ess) < -6, `ess ${cut(ess)}`); assert.ok(Math.abs(cut(voice)) < 0.3);
  const steps = voice.map((x, i) => x * (i < N / 2 ? 3 : 0.75)), range = x => 20 * Math.log10(rms(x, N / 4, N / 2) / rms(x, N * 3 / 4)); assert.ok(range(stage([steps], z, fxOf({ comp: 1 }))) < range(steps) - 4);
  const hit = new Float32Array(N * 2); hit[1000] = 0.8; const q = new Float32Array(N * 2), e = stage([hit], q, fxOf({ echo: 1, time: 200 })); let at = 1100; for (let i = 1100; i < 20000; i++) if (Math.abs(e[i]) > Math.abs(e[at])) at = i; assert.ok(Math.abs(at - 1000 - 9600) < 30, `echo at ${at - 1000}`);
  const tail = size => { const r = stage([hit], q, fxOf({ verb: 1, size })); return rms(r, N, N * 2) / rms(r, 3000, 12000); }; assert.ok(tail(1) > tail(0) * 20 && tail(1) < 1, `${tail(0)} ${tail(1)}`);
});
test('vocal effects: every preset stays stable on loud, long input', () => {
  const N = 48000 * 4, v = noise(N, 0.9); for (const k in FX_KINDS) { const o = stage([v], new Float32Array(N), stemParams(1, { on: true, mic: 'u47', pre: 'ua610', amount: 1.5, drive: 1, level: 0 }, null, { ...FX_KINDS[k], on: true, size: 1 }), 48000, 6), a = rms(o, N / 4, N / 2), b = rms(o, N * 3 / 4); assert.ok(o.every(Number.isFinite) && Math.abs(20 * Math.log10(b / a)) < 1, `${k} ${a} ${b}`); }
});

test('stem EQ and punch change only their own stem', () => {
  const fs = 48000, N = fs, z = new Float32Array(N), sn = (f, a = 0.1) => sine(f, fs, N, a), V = { on: false, level: 0 }, shape = o => stemParams(3, V, { ...MIX_DEFAULT, shape: o }, null);
  const run = (st, rest, o) => stage(st, rest, shape(o)), gain = (s, f, o) => { const st = [z, z, z], i = ['vocal', 'drums', 'bass'].indexOf(s), x = sn(f); let r = x; if (i >= 0) { st[i] = x; r = z; } return power(run(st, r, o), f, fs) + 20; };
  for (const s of ['vocal', 'drums', 'bass', 'other']) { assert.ok(gain(s, 30, { [s]: { low: 6 } }) > 4.5, s); assert.ok(gain(s, 14000, { [s]: { high: -6 } }) < -4.5, s); for (const q of ['vocal', 'drums', 'bass', 'other']) if (q !== s) assert.ok(Math.abs(gain(q, 30, { [s]: { low: 9, mid: 9, high: 9, punch: 1 } })) < 0.02, `${s} leaks into ${q}`); }
  const hits = new Float32Array(N).map((_, i) => { const t = (i % 12000) / fs; return 0.3 * Math.exp(-t * 14) * Math.sin(2 * Math.PI * 180 * t); }), att = x => { let p = 0; for (let i = 24000; i < 24900; i++) p = Math.max(p, Math.abs(x[i])); return p / rms(x, 28000, 34000); }, base = att(run([z, hits, z], z, {}));
  assert.ok(att(run([z, hits, z], z, { drums: { punch: 1 } })) > base * 1.3); assert.ok(att(run([z, hits, z], z, { drums: { punch: -1 } })) < base / 1.3);
  assert.equal(stemsNeeded(shape({ vocal: { low: 1 } })), 1); assert.equal(stemsNeeded(shape({ bass: { punch: 0.2 } })), 3);
});
test('doubler widens the voice with slightly detuned copies; body thickens quiet words most', () => {
  const fs = 48000, N = fs * 2, z = new Float32Array(N), v = sine(600, fs, N, 0.1), ch = new D.Chain(fs, { inGain: 0, bandDb: [-20, -20, -20] }); ch.set({ ...flat, makeup: 0, ...fxOf({ dbl: 1 }) }); const l = new Float32Array(N), r = new Float32Array(N);
  for (let i = 0; i < N; i += 128) { const V = v.subarray(i, i + 128), a = Float64Array.from(V), b = a.slice(); ch.stems.run(a, b, [V, V], V.length); l.set(a, i); r.set(b, i); }
  const side = l.map((x, i) => (x - r[i]) / 2); assert.ok(rms(side, N / 2) > rms(v) * 0.2, 'stereo'); const wetL = l.map((x, i) => x - v[i]), wetR = r.map((x, i) => x - v[i]), cents = x => { let n = 0; for (let i = N / 4 + 1; i < N; i++) if (x[i - 1] < 0 && x[i] >= 0) n++; return 1200 * Math.log2(n / (N * 0.75 / fs) / 600); };
  assert.ok(cents(wetL) < -5 && cents(wetL) > -14 && cents(wetR) > 5 && cents(wetR) < 14, `${cents(wetL)} ${cents(wetR)}`);
  const add = a => { const x = sine(300, fs, N, a), o = stage([x], z, fxOf({ body: 1 })); return 20 * Math.log10(rms(o, N / 2) / rms(x, N / 2)); }; assert.ok(add(0.02) > add(0.4) + 1 && add(0.4) < 4 && add(0.02) < 10, `${add(0.02)} ${add(0.4)}`);
});
