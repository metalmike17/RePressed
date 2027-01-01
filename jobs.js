// Runs in a worker thread: analysis, loudness tuning and export, reading decoded audio from disk.
import { parentPort } from 'node:worker_threads'; import { open, rename, rm } from 'node:fs/promises'; import { spawn } from 'node:child_process';
import { fft, analyze, master, renderStream, quantize, clamp, Loudness, BLOCK } from './public/dsp.js';

const CHUNK = 1 << 18, LONG = 16e6; // frames

async function readAt(fh, from, frames) {
  const x = new Float32Array(frames * 2), b = new Uint8Array(x.buffer);
  for (let got = 0; got < b.length;) { const { bytesRead } = await fh.read(b, got, b.length - got, from * 8 + got); if (!bytesRead) throw new Error('The decoded audio is incomplete'); got += bytesRead; }
  const L = new Float32Array(frames), R = new Float32Array(frames); for (let i = 0; i < frames; i++) { L[i] = x[2 * i]; R[i] = x[2 * i + 1]; }
  return [L, R];
}
const readAll = async (fhs, from, n) => (await Promise.all(fhs.map(f => readAt(f, from, n)))).flat(); // mix, then any stems
const source = (fhs, N, tick) => ({ frames: N, async *chunks() { for (let i = 0; i < N; i += CHUNK) { const n = Math.min(CHUNK, N - i); tick?.(n); yield await readAll(fhs, i, n); } } });

// Long files are tuned on 16 excerpts spread over the whole file, so knobs respond
// quickly. The export then measures every second of it.
async function calibrate(fhs, t, j) {
  if (t.frames <= LONG) { const { out, ...r } = await master(source(fhs, t.frames), t.rate, j.cal, j.params); return r; }
  const parts = 16, size = 2 * CHUNK, fade = Math.round(t.rate * 0.005), dry = new Loudness(t.rate);
  const src = { frames: parts * size, async *chunks() {
    for (let p = 0; p < parts; p++) {
      const got = await readAll(fhs, Math.floor((t.frames - size) * p / (parts - 1)), size);
      for (let i = 0; i < fade; i++) { const g = i / fade, e = size - 1 - i; for (const x of got) { x[i] *= g; x[e] *= g; } }
      yield got;
    }
  } };
  for await (const [L, R] of src.chunks()) for (let i = 0; i < size; i += BLOCK) dry.push(L.subarray(i, i + BLOCK), R.subarray(i, i + BLOCK), BLOCK);
  const shift = dry.integrated() - j.dry; // how much louder the excerpts are than the whole
  const { out, ...r } = await master(src, t.rate, j.cal, { ...j.params, lufs: j.params.lufs + shift });
  return { ...r, lufs: r.lufs - shift };
}

async function exportSong(fhs, t, j) {
  const long = t.frames > LONG; let read = 0, shown = 0;
  const src = source(fhs, t.frames, n => { read += n; const pct = Math.floor(100 * read / t.frames / (long ? 2 : 1)); if (pct > shown) parentPort.postMessage({ progress: shown = pct }); });
  let g = j.makeup;
  if (long) { const miss = j.params.lufs - (await renderStream(src, t.rate, j.cal, j.params, g)).lufs; if (Math.abs(miss) > 0.1 && miss < 3) g = clamp(g + miss * 1.1, -30, 30); }
  const p = spawn('ffmpeg', j.args, { stdio: ['pipe', 'ignore', 'pipe'] }); let err = '';
  p.stderr.on('data', d => err += d); p.stdin.on('error', () => {});
  const done = new Promise((ok, no) => { p.on('error', no); p.on('close', c => c ? no(new Error(err.trim() || 'Encoding failed')) : ok()); }); done.catch(() => {});
  try {
    const r = await renderStream(src, t.rate, j.cal, j.params, g, async (L, R) => {
      const x = new Float32Array(L.length * 2); for (let i = 0; i < L.length; i++) { x[2 * i] = L[i]; x[2 * i + 1] = R[i]; }
      quantize(x, j.bits);
      if (!p.stdin.write(new Uint8Array(x.buffer))) await Promise.race([new Promise(ok => p.stdin.once('drain', ok)), done.then(() => { throw new Error('The encoder stopped early'); })]);
    });
    p.stdin.end(); await done; await rename(j.tmp, j.file); return { ...r, file: j.file };
  } catch (e) { p.kill(); await rm(j.tmp, { force: true }); throw e; }
}

// Level at which peaks were chopped off, or null. Clipping piles samples up just under the
// ceiling; MP3 smears that pile, so look for a bump and not for perfectly flat tops.
async function clipLevel(fhs, t) {
  const h = new Float64Array(400); let n = 0; // bins of 0.005
  for await (const c of source(fhs, t.frames).chunks()) for (const x of c) for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > 0.05) { h[Math.min(399, (a * 200) | 0)]++; n++; } }
  let top = 399; while (top > 0 && h[top] < Math.max(2, n * 1e-6)) top--; if (top < 30) return { level: null };
  const w = Math.max(3, Math.round(top * 0.05)), mean = (a, b) => { let s = 0, c = 0; for (let i = Math.max(0, a); i < b && i < 400; i++) { s += h[i]; c++; } return s / Math.max(1, c); };
  let best = 0, at = 0; for (let i = Math.round(top * 0.6); i <= top; i++) { const r = mean(i - 1, i + 2) / (mean(i - 3 * w, i - w) + n * 1e-6); if (r > best) { best = r; at = i; } }
  return best > 1.6 && mean(at - 1, at + 2) * 3 > n * 2e-4 ? { level: Math.max(0.05, (at + 0.5) / 200 * 0.965) } : { level: null };
}

// Finds where songs start. Real gaps come first; only stretches too long to be one song
// are searched again for short dips, then for a change in the music itself.
async function findSongs(fhs, t) {
  const fs = t.rate, hop = Math.round(fs / 20), lev = [], feat = [], F = 4096, every = 10, re = new Float64Array(F), im = new Float64Array(F), points = 3000, wave = new Float32Array(points); let e = 0, c = 0, pos = 0, fill = F;
  for await (const [L, R] of source(fhs, t.frames).chunks()) for (let i = 0; i < L.length; i++, pos++) {
    const m = (L[i] + R[i]) / 2; e += L[i] * L[i] + R[i] * R[i]; const a = Math.abs(m), w = Math.min(points - 1, Math.floor(pos * points / t.frames)); if (a > wave[w]) wave[w] = a;
    if (fill < F) { re[fill] = m * (0.5 - 0.5 * Math.cos(2 * Math.PI * fill / F)); im[fill] = 0; if (++fill === F) { fft(re, im); const v = []; for (let f = 60; f < 14000; f *= 1.32) { let s = 0; for (let k = Math.max(1, f * F / fs | 0), z = Math.min(F / 2, f * 1.32 * F / fs); k < z; k++) s += re[k] * re[k] + im[k] * im[k]; v.push(Math.log10(s + 1e-9)); } feat.push(v); } }
    if (++c === hop) { lev.push(10 * Math.log10(e / 2 / hop + 1e-10)); e = 0; c = 0; if (lev.length % every === 1) fill = 0; }
  }
  const s = [...lev].sort((a, b) => a - b), med = s[s.length >> 1] ?? -60, dur = t.frames / fs, runs = []; let n = 0;
  for (let i = 0; i <= lev.length; i++) { if (i < lev.length && lev[i] < med - 22) n++; else { if (n >= 4) runs.push({ a: (i - n) / 20, b: i / 20, len: n / 20, low: Math.min(...lev.slice(i - n, i)) }); n = 0; } }
  const MIN = 45, cuts = []; // each cut: { end of one song, start of the next }
  const fits = (r, lo, hi) => r.b - lo > MIN && hi - r.a > MIN;
  for (const r of runs.filter(r => r.len >= 1.2 && r.low < med - 30).sort((a, b) => b.len - a.len)) if (r.a > MIN && dur - r.b > MIN / 2 && cuts.every(k => Math.abs(k.b - r.b) > MIN)) cuts.push({ a: r.a, b: r.b, sure: true });
  // How much the sound itself (not its loudness) changes across each half second.
  const W = 36, q = feat.map(v => { const m = v.reduce((x, y) => x + y, 0) / v.length; return v.map(x => x - m); }), D = q[0]?.length || 0, acc = [new Float64Array(D * 2)];
  for (const v of q) { const o = acc.at(-1).slice(); for (let k = 0; k < D; k++) { o[k] += v[k]; o[D + k] += v[k] * v[k]; } acc.push(o); }
  const change = q.map((_, i) => { const a = Math.max(0, i - W), b = Math.min(q.length, i + W); if (i - a < 12 || b - i < 12) return 0; let z = 0; for (let k = 0; k < D; k++) { const x = (acc[i][k] - acc[a][k]) / (i - a), y = (acc[b][k] - acc[i][k]) / (b - i), vx = (acc[i][D + k] - acc[a][D + k]) / (i - a) - x * x, vy = (acc[b][D + k] - acc[i][D + k]) / (b - i) - y * y; z += (x - y) ** 2 / (vx + vy + 0.02); } return Math.sqrt(z / D); });
  const deeper = (lo, hi, left) => {
    if (hi - lo < 480 || !left) return; let best = 0, at = 0;
    for (let i = Math.ceil((lo + 60) * 2); i < (hi - 60) * 2 && i < change.length; i++) { const dip = runs.some(r => r.len >= 0.3 && Math.abs(r.b - i / 2) < 1.5), v = change[i] * (dip ? 1.35 : 1); if (v > best) { best = v; at = i / 2; } }
    if (best < 0.68) return;
    const r = runs.find(r => r.len >= 0.3 && Math.abs(r.b - at) < 1.5); let k = r && { a: r.a, b: r.b };
    if (!k) { let x = Math.round(at * 20); for (let i = x - 20; i < x + 20; i++) if (lev[i] < lev[x]) x = i; k = { a: x / 20, b: x / 20 }; }
    cuts.push({ a: k.a, b: k.b, sure: false }); deeper(lo, k.a, left - 1); deeper(k.b, hi, left - 1);
  };
  const edges = [0, ...cuts.map(k => k.b).sort((a, b) => a - b), dur]; for (let i = 1; i < edges.length; i++) deeper(edges[i - 1], edges[i], 5);
  const lead = runs.find(r => r.a < 0.2), tail = runs.findLast(r => r.b > dur - 0.2), starts = [lead && lead.len > 0.5 ? Math.max(0, lead.b - 0.2) : 0, ...cuts.sort((a, b) => a.b - b.b).map(k => k.b - k.a > 0.4 ? k.b - 0.2 : k.b)];
  return { starts: starts.map(x => +x.toFixed(2)), sure: [true, ...cuts.map(k => k.sure)], quiet: [...runs.filter(r => r.len >= 0.5).map(r => [r.a, r.b]), ...(tail && tail.len < 0.5 ? [] : [])], dur, wave: Array.from(wave, v => +v.toFixed(3)) };
}

parentPort.on('message', async ({ op, track: t, ...j }) => {
  const fhs = [];
  try {
    if (!t.frames) throw new Error('No audio could be decoded');
    for (const f of [t.pcm, ...(t.stems || [])]) fhs.push(await open(f)); let ok;
    if (op === 'analyze') { ok = await analyze(source(fhs, t.frames), t.rate); ok.wave = Array.from(ok.wave, v => +v.toFixed(3)); }
    else if (op === 'cliplevel') ok = await clipLevel(fhs, t);
    else if (op === 'detect') ok = await findSongs(fhs, t);
    else ok = await (op === 'master' ? calibrate : exportSong)(fhs, t, j);
    parentPort.postMessage({ ok });
  } catch (e) { parentPort.postMessage({ error: e.message }); } finally { for (const f of fhs) await f.close(); }
});
