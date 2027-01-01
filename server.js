// Local-only server: decodes any format with ffmpeg and writes the mastered files.
import http from 'node:http'; import { spawn } from 'node:child_process'; import { randomUUID } from 'node:crypto';
import fs from 'node:fs'; import { stemsNeeded } from './public/stems.js'; import { Worker } from 'node:worker_threads'; import { pipeline } from 'node:stream/promises'; import path from 'node:path'; import os from 'node:os'; import { createLink } from './link.js';

const WIN = process.platform === 'win32', LOCAL = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BIN = path.join(import.meta.dirname, 'bin'); if (fs.existsSync(BIN)) process.env.PATH = BIN + path.delimiter + process.env.PATH; // the Windows download brings its own ffmpeg and uv
const PORT = +(process.env.PORT || 4747), ROOT = path.join(import.meta.dirname, 'public');
const OUT = process.env.ALBUM_MASTER_OUT || path.join(os.homedir(), 'Music', 'Mastered');
const cacheRoot = path.join(process.env.XDG_CACHE_HOME || (WIN ? LOCAL : path.join(os.homedir(), '.cache')), 'album-master');
fs.mkdirSync(cacheRoot, { recursive: true });
for (const d of fs.readdirSync(cacheRoot)) { // leftovers from a crashed run
  const pid = /^session-(\d+)-/.exec(d)?.[1]; if (!pid) continue;
  try { process.kill(+pid, 0); } catch (e) { if (e.code === 'ESRCH') fs.rmSync(path.join(cacheRoot, d), { recursive: true, force: true }); }
}
const CACHE = fs.mkdtempSync(path.join(cacheRoot, `session-${process.pid}-`));
const cleanup = () => { try { fs.rmSync(CACHE, { recursive: true, force: true, maxRetries: WIN ? 5 : 0 }); } catch {} }; // anything left is removed at the next start
process.on('exit', cleanup); for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(0));

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const FORMATS = {
  flac24: { ext: 'flac', bits: 24, args: ['-c:a', 'flac', '-sample_fmt', 's32', '-bits_per_raw_sample', '24', '-compression_level', '8'] },
  wav24: { ext: 'wav', bits: 24, args: ['-c:a', 'pcm_s24le'] },
  flac16: { ext: 'flac', bits: 16, args: ['-c:a', 'flac', '-sample_fmt', 's16', '-compression_level', '8'] },
  mp3: { ext: 'mp3', bits: 24, args: ['-c:a', 'libmp3lame', '-b:a', '320k', '-id3v2_version', '3'] },
};
// Windows refuses to replace a file while a virus scanner or a reader still has it open, so try again for a moment.
const rename = (a, b) => { for (let i = 0; ; i++) try { return fs.renameSync(a, b); } catch (e) { if (!WIN || i > 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); } };
const tracks = new Map(), exportsById = new Map();

const run = (cmd, args) => new Promise((ok, no) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); let o = '', e = '';
  p.stdout.on('data', d => o += d); p.stderr.on('data', d => e += d); p.on('error', no);
  p.on('close', c => c ? no(new Error(e.trim().split('\n').pop() || `${cmd} failed`)) : ok(o));
});
const safe = s => String(s).replace(/[\/\\\0-\x1f:*?"<>|]/g, '_').replace(/^\.+/, '').trim().slice(0, 150).replace(/[. ]+$/, '').replace(/^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i, '$1_') || 'Untitled'; // also safe on Windows
const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };

// ---------- saved albums ----------
// DATA/albums/<album>/ holds album.json (settings, written by the page) and, per song,
// a copy of the source file plus <song>.json (format, tags and analysis, written here).
const DATA = path.join(process.env.XDG_DATA_HOME || (WIN ? LOCAL : path.join(os.homedir(), '.local', 'share')), 'repressed'), ALBUMS = path.join(DATA, 'albums'), PRESETS = path.join(DATA, 'presets.json');
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, albums = new Map();
const store = (file, o) => { fs.writeFileSync(file + '.tmp', JSON.stringify(o)); rename(file + '.tmp', file); }; // never leaves a half-written file
const body = async (req, max = 1e6) => { let b = ''; for await (const d of req) { b += d; if (b.length > max) throw new Error('Too large'); } return JSON.parse(b); };
const keep = t => { const { file, pcm, album, decoding, rawDecoding, stemDecoding, ...o } = t; store(t.file + '.json', o); };
const publicTrack = t => { const { file, pcm, album, decoding, rawDecoding, stemDecoding, ...o } = t; return o; };
const pcmPath = id => path.join(CACHE, id + '.pcm'), stemPcm = (t, part) => path.join(CACHE, `${t.id}.${part}.pcm`), stemFile = (t, part) => `${t.file}.${part}.flac`;
const PARTS = ['vocal', 'drums', 'bass'], hasPart = (t, part) => part === 'vocal' ? t.vocal : t.stems; // vocal: lifted alone or with the rest

fs.mkdirSync(ALBUMS, { recursive: true });
for (const id of fs.readdirSync(ALBUMS).filter(d => UUID.test(d))) {
  const dir = path.join(ALBUMS, id), file = path.join(dir, 'album.json');
  try {
    if (!fs.existsSync(file)) { fs.rmSync(dir, { recursive: true, force: true }); continue; } // an import that never finished
    const state = JSON.parse(fs.readFileSync(file, 'utf8')), ids = new Set(state.tracks.map(t => t.id));
    for (const f of fs.readdirSync(dir)) if (UUID.test(f.slice(0, 36)) && !ids.has(f.slice(0, 36))) fs.rmSync(path.join(dir, f), { force: true });
    for (const t of ids) if (UUID.test(t) && fs.existsSync(path.join(dir, t + '.json'))) tracks.set(t, { ...JSON.parse(fs.readFileSync(path.join(dir, t + '.json'), 'utf8')), id: t, album: id, file: path.join(dir, t), pcm: pcmPath(t) });
    albums.set(id, { id, dir, state, updated: fs.statSync(file).mtimeMs });
  } catch (e) { console.error(`Skipped saved album ${id}: ${e.message}`); }
}

function listAlbums() {
  return [...albums.values()].filter(a => a.state).sort((a, b) => b.updated - a.updated).map(a => {
    const ts = a.state.tracks.map(t => tracks.get(t.id)).filter(Boolean);
    return { id: a.id, name: a.state.name, artist: ts[0]?.tags.album_artist || ts[0]?.tags.artist || '', songs: ts.length, cover: ts.find(t => t.cover)?.id || null };
  });
}
async function albumApi(req, res, id) {
  if (!id) {
    if (req.method === 'GET') return json(res, 200, listAlbums());
    const a = { id: randomUUID(), state: null, updated: Date.now() }; a.dir = path.join(ALBUMS, a.id); fs.mkdirSync(a.dir); albums.set(a.id, a); return json(res, 200, { id: a.id });
  }
  const a = albums.get(id); if (!a) return json(res, 404, { error: 'This album is no longer saved' });
  if (req.method === 'PUT') { const s = await body(req); if (!Array.isArray(s.tracks)) return json(res, 400, { error: 'Bad album' }); store(path.join(a.dir, 'album.json'), s); a.state = s; a.updated = Date.now(); return json(res, 200, {}); }
  if (req.method === 'DELETE') { for (const t of [...tracks.values()]) if (t.album === id) { tracks.delete(t.id); fs.rmSync(t.pcm, { force: true }); for (const p of [...PARTS, 'raw']) fs.rmSync(stemPcm(t, p), { force: true }); } albums.delete(id); fs.rmSync(a.dir, { recursive: true, force: true }); return json(res, 200, {}); }
  if (!a.state) return json(res, 404, { error: 'This album is no longer saved' });
  return json(res, 200, { ...a.state, songs: a.state.tracks.map(t => tracks.get(t.id)).filter(Boolean).map(publicTrack) });
}

// Decoded audio lives in the cache only while the app runs; it is rebuilt on demand.
// t.pcm is what gets mastered: the cleaned version when there is one. The raw version is
// kept for the Original button and for redoing the clean-up.
const toPcm = (t, from, to) => run('ffmpeg', ['-v', 'error', '-y', '-i', from, '-map', '0:a:0', '-ac', '2', '-ar', String(t.rate), '-f', 'f32le', to]), cleanFile = t => t.file + '.clean.wv';
function decode(t) {
  return t.decoding ??= toPcm(t, t.repair ? cleanFile(t) : t.file, t.pcm).then(() => { t.frames = Math.floor(fs.statSync(t.pcm).size / 8); }).catch(e => { t.decoding = null; throw e; });
}
const decodeRaw = t => t.rawDecoding ??= toPcm(t, t.file, stemPcm(t, 'raw')).catch(e => { t.rawDecoding = null; throw e; });

// ---------- clean-up ----------
const inner = new Map(); let innerId = 0; // background jobs the server starts for itself
const work = (op, track) => new Promise((ok, no) => { const key = 'inner' + innerId++; inner.set(key, m => m.error ? no(new Error(m.error)) : ok(m.ok)); waiting.push({ key, op, track }); next(); });
const trackJob = (t, pcm = t.pcm) => ({ id: t.id, pcm, stems: [], frames: t.frames, rate: t.rate });
async function repair(key, t, want) {
  try {
    const num = (x, hi) => Math.min(hi, Math.max(0, Number(x) || 0)), q = want && { clip: !!want.clip, crackle: num(want.crackle, 1), hiss: num(want.hiss, 1), hum: [50, 60].includes(want.hum) ? want.hum : 0 };
    await decode(t); await decodeRaw(t); const raw = stemPcm(t, 'raw'); t.rawLufs ??= t.a?.lufs; t.rawClipped ??= t.a?.clipped;
    if (!q || !(q.clip || q.crackle || q.hiss || q.hum)) { const tmp = t.pcm + '.new'; await fs.promises.copyFile(raw, tmp); rename(tmp, t.pcm); delete t.repair; fs.rmSync(cleanFile(t), { force: true }); }
    else {
      const f = []; let level = null;
      if (q.clip) { level = (await work('cliplevel', trackJob(t, raw))).level; if (level) f.push(`volume=${1 / level}:precision=float`, 'aformat=s32', 'aformat=flt', 'volume=0.5:precision=float', 'adeclip=w=55:o=75:t=10', `volume=${2 * level}:precision=float`); }
      if (q.crackle) f.push(`adeclick=w=55:o=75:t=${(12 * Math.pow(0.125, q.crackle)).toFixed(2)}:b=2`);
      if (q.hum) for (let k = 1; k <= 5; k++) f.push(`bandreject=f=${q.hum * k}:width_type=q:w=${25 + 5 * k}`);
      if (q.hiss) { const late = 2 * Math.floor(t.rate / 80); f.push(`apad=pad_len=${late}`, `afftdn=nr=${(4 + 16 * q.hiss).toFixed(1)}:nf=-45:tn=1`, `atrim=start_sample=${late}`, 'asetpts=N/SR/TB'); } // this filter answers 25 ms late
      f.push('apad', `atrim=end_sample=${t.frames}`); const wv = cleanFile(t) + '.tmp', out = t.pcm + '.new';
      if (f.length > 2) {
        await new Promise((ok, no) => {
          const p = spawn('ffmpeg', ['-v', 'error', '-y', '-progress', 'pipe:1', '-f', 'f32le', '-ar', String(t.rate), '-ac', '2', '-i', raw, '-filter_complex', `[0:a]${f.join(',')},asplit=2[a][b]`, '-map', '[a]', '-c:a', 'wavpack', '-sample_fmt', 'fltp', '-f', 'wv', wv, '-map', '[b]', '-f', 'f32le', out], { stdio: ['ignore', 'pipe', 'pipe'] }); let err = '', last = 0;
          p.stderr.on('data', d => err += d); p.stdout.on('data', d => { const m = /out_time_us=(\d+)/.exec(d); if (m) { const pc = Math.min(99, Math.floor(m[1] / 1e4 / (t.frames / t.rate))); if (pc > last) tell(key, { progress: last = pc }); } });
          p.on('error', no); p.on('close', c => c ? no(new Error(err.trim().split('\n').pop() || 'Clean-up failed')) : ok());
        });
        if (!tracks.has(t.id)) throw new Error('The album was removed');
        if (fs.statSync(out).size !== t.frames * 8) throw new Error('The cleaned song came out the wrong length');
        rename(wv, cleanFile(t)); rename(out, t.pcm); t.repair = { ...q, clipFound: q.clip ? !!level : null };
      } else { const tmp = t.pcm + '.new'; await fs.promises.copyFile(raw, tmp); rename(tmp, t.pcm); delete t.repair; fs.rmSync(cleanFile(t), { force: true }); keep(t); return tell(key, { ok: { nothing: true } }); }
    }
    t.decoding = Promise.resolve(); keep(t); tell(key, { ok: { repair: t.repair || null, rawLufs: t.rawLufs, rawClipped: t.rawClipped } });
  } catch (e) { tell(key, { error: e.message }); } finally { busyInner--; }
}

// ---------- splitting one long file into songs ----------
async function split(key, t, req) {
  let a = null;
  try {
    const songs = (req.songs || []).slice(0, 200).map(x => ({ from: Math.max(0, Math.round(x.start * t.rate)), to: Math.min(t.frames, Math.round(x.end * t.rate)), title: String(x.title || '').slice(0, 200) })).filter(x => x.to - x.from > t.rate); if (!songs.length) throw new Error('There are no songs to make');
    await decode(t); await decodeRaw(t); const parts = PARTS.filter(p => hasPart(t, p)); for (const p of parts) await decodeStem(t, p);
    a = { id: randomUUID(), state: null, updated: Date.now() }; a.dir = path.join(ALBUMS, a.id); fs.mkdirSync(a.dir); albums.set(a.id, a);
    if (t.cover) await run('ffmpeg', ['-v', 'error', '-y', '-i', coverFile(t), '-map', '0:v:0', '-frames:v', '1', '-f', 'mjpeg', path.join(a.dir, 'cover.jpg')]);
    const name = String(req.name || 'My album').slice(0, 200), made = []; let done = 0;
    for (const [i, s] of songs.entries()) {
      const id = randomUUID(), file = path.join(a.dir, id), title = s.title || `Track ${i + 1}`;
      const cut = (pcm, out, args) => run('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(t.rate), '-ac', '2', '-skip_initial_bytes', String(s.from * 8), '-i', pcm, '-af', `atrim=end_sample=${s.to - s.from}${args.af || ''}`, ...args.out, out]), wv = { out: ['-c:a', 'wavpack', '-sample_fmt', 'fltp', '-f', 'wv'] };
      await cut(stemPcm(t, 'raw'), file, wv); if (t.repair) await cut(t.pcm, file + '.clean.wv', wv);
      await Promise.all(parts.map(p => cut(stemPcm(t, p), `${file}.${p}.flac`, { af: ',volume=0.5:precision=float', out: ['-c:a', 'flac', '-sample_fmt', 's32', '-bits_per_raw_sample', '24', '-f', 'flac'] })));
      const { title: _t, track: _n, tracktotal: _tt, ...tags } = t.tags, n = { id, album: a.id, file, pcm: pcmPath(id), name: `${String(i + 1).padStart(2, '0')} ${title}`, rate: t.rate, codec: t.codec, bits: t.bits, lossy: t.lossy, cover: false, tags: { ...tags, title, album: name, track: String(i + 1) } };
      if (t.cover) { fs.copyFileSync(path.join(a.dir, 'cover.jpg'), file + '.cover'); n.cover = true; }
      if (t.repair) n.repair = t.repair; if (t.vocal) n.vocal = true; if (t.stems) n.stems = true;
      await decode(n); tracks.set(id, n); made.push(n); keep(n); if (n.repair) { const raw = stemPcm(n, 'raw'); await decodeRaw(n); const x = await work('analyze', { ...trackJob(n, raw), id: null }); n.rawLufs = x.lufs; n.rawClipped = x.clipped; }
      await work('analyze', trackJob(n)); tell(key, { progress: Math.max(1, Math.floor(100 * ++done / songs.length)) });
    }
    fs.rmSync(path.join(a.dir, 'cover.jpg'), { force: true }); const own = req.settings || {}; const state = { ...own, v: 1, name, tracks: made.map(n => ({ ...(own.track || {}), id: n.id })) }; delete state.track;
    store(path.join(a.dir, 'album.json'), state); a.state = state; a.updated = Date.now(); tell(key, { ok: { album: a.id } });
  } catch (e) { if (a && !a.state) { for (const n of [...tracks.values()]) if (n.album === a.id) { tracks.delete(n.id); fs.rmSync(n.pcm, { force: true }); } albums.delete(a.id); fs.rmSync(a.dir, { recursive: true, force: true }); } tell(key, { error: e.message }); } finally { busyInner--; }
}
let busyInner = 0;
const coverFile = t => fs.existsSync(t.file + '.cover') ? t.file + '.cover' : t.file;

// ---------- separated stems ----------
// Kept next to the song as FLAC, 6 dB down so loud peaks are not clipped.
const AIDIR = path.join(DATA, 'ai'), VENV = path.join(AIDIR, 'venv'), AI = path.join(VENV, ...(WIN ? ['Scripts', 'python.exe'] : ['bin', 'python'])), HALF = path.join(AIDIR, 'unfinished');
const canSeparate = () => fs.existsSync(AI) && !fs.existsSync(HALF);
const MODELS = WIN ? { HF_HOME: path.join(AIDIR, 'models'), HF_HUB_DISABLE_SYMLINKS_WARNING: '1' } : {}; // kept with the rest so uninstalling removes them
let setup = null; // the one-time download of the separator, started from the page
const toPages = m => { for (const p of pages) p.write(`data: ${JSON.stringify(m)}\n\n`); };
async function installSeparator() {
  const env = { ...process.env, UV_PYTHON_INSTALL_DIR: path.join(AIDIR, 'python'), UV_PYTHON_PREFERENCE: 'only-managed', ...MODELS };
  const step = (text, cmd, args) => new Promise((ok, no) => {
    setup.text = text; toPages({ setup: { text } }); let err = '';
    const p = setup.p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'], env }); p.stderr.on('data', d => err = (err + d).slice(-4000));
    p.on('error', e => no(e.code === 'ENOENT' ? new Error('This needs a free tool called uv. Install it from docs.astral.sh/uv, then try again') : e));
    p.on('close', c => c ? no(new Error(err.trim().split('\n').filter(l => l.trim()).pop() || 'The download stopped')) : ok());
  });
  setup = { text: '' }; let error;
  try {
    fs.mkdirSync(AIDIR, { recursive: true }); fs.writeFileSync(HALF, '');
    await step('Step 1 of 3: getting Python', 'uv', ['venv', '--clear', '--python', '3.12', VENV]);
    await step('Step 2 of 3: getting the separator. This is the big one', 'uv', ['pip', 'install', '--no-cache', '--python', AI, '--torch-backend', 'auto', 'torch==2.11.0', 'numpy==2.6.0', 'demucs==4.1.0']);
    await step('Step 3 of 3: getting the trained models', AI, ['-c', "from demucs.pretrained import get_model; get_model('htdemucs_ft')"]);
    fs.rmSync(HALF, { force: true });
  } catch (e) { error = e.message; console.error('Separator setup:', e.message); }
  setup = null; toPages({ separator: canSeparate(), setup: error ? { error } : null });
}
function decodeStem(t, part) {
  t.stemDecoding ??= {};
  return t.stemDecoding[part] ??= run('ffmpeg', ['-v', 'error', '-y', '-i', stemFile(t, part), '-af', 'volume=2:precision=float', '-ac', '2', '-ar', String(t.rate), '-f', 'f32le', stemPcm(t, part)]).catch(e => { delete t.stemDecoding[part]; throw e; });
}
let sep = null; const sepJobs = new Map();
function separate(key, t, all) {
  const parts = PARTS.filter(p => !hasPart(t, p) && (all || p === 'vocal')); if (!parts.length) return tell(key, { ok: {} });
  if (!sep) {
    const p = sep = spawn(AI, [path.join(import.meta.dirname, 'separate.py')], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, HF_HUB_OFFLINE: '1', ...MODELS } }); let buf = '', err = '';
    p.stderr.on('data', d => err = (err + d).slice(-2000)); p.stdin.on('error', () => {});
    p.stdout.on('data', d => { buf += d; const l = buf.split('\n'); buf = l.pop(); for (const x of l) if (x) separated(JSON.parse(x)); });
    const gone = m => { if (sep === p) sep = null; for (const [k, j] of sepJobs) if (j.p === p) { sepJobs.delete(k); tell(k, { error: m }); } };
    p.on('error', e => gone(e.message)); p.on('close', () => gone('The stem separator stopped: ' + (err.trim().split('\n').pop() || 'no details')));
  }
  sepJobs.set(key, { t, p: sep, parts }); sep.stdin.write(JSON.stringify({ key, pcm: t.pcm, rate: t.rate, frames: t.frames, out: Object.fromEntries(parts.map(p => [p === 'vocal' ? 'vocals' : p, stemPcm(t, p)])) }) + '\n');
}
async function separated(m) {
  const j = sepJobs.get(m.key); if (!j) return; if ('progress' in m) return tell(m.key, { progress: Math.max(1, m.progress) });
  const t = j.t;
  try {
    if (m.error) throw new Error(m.error); if (!tracks.has(t.id)) throw new Error('The album was removed');
    await Promise.all(j.parts.map(async part => {
      const tmp = stemFile(t, part) + '.tmp';
      await run('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(t.rate), '-ac', '2', '-i', stemPcm(t, part), '-af', 'volume=0.5:precision=float', '-c:a', 'flac', '-sample_fmt', 's32', '-bits_per_raw_sample', '24', '-f', 'flac', tmp]);
      rename(tmp, stemFile(t, part)); (t.stemDecoding ??= {})[part] = Promise.resolve();
    }));
    t.vocal = true; if (j.parts.includes('drums')) t.stems = true; keep(t); tell(m.key, { ok: {} });
  } catch (e) { tell(m.key, { error: e.message }); } finally { sepJobs.delete(m.key); }
}
process.on('exit', () => { sep?.kill(); setup?.p?.kill(); });

async function upload(req, res, url) {
  const a = albums.get(url.searchParams.get('album')); if (!a) return json(res, 404, { error: 'This album is no longer saved' });
  const id = randomUUID(), file = path.join(a.dir, id), name = url.searchParams.get('name') || 'track';
  try {
    await pipeline(req, fs.createWriteStream(file));
    const p = JSON.parse(await run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file]));
    const s = p.streams.find(s => s.codec_type === 'audio'); if (!s) throw new Error('No audio in this file');
    const tags = {};
    for (const [k, v] of Object.entries({ ...p.format.tags, ...s.tags })) tags[k.toLowerCase()] = v;
    const t = {
      id, album: a.id, file, pcm: pcmPath(id), name, rate: +s.sample_rate, codec: s.codec_name, bits: +s.bits_per_raw_sample || +s.bits_per_sample || 0,
      lossy: !/^(flac|alac|pcm_|wavpack|ape|tta|truehd)/.test(s.codec_name),
      cover: p.streams.some(s => s.codec_type === 'video' && s.disposition?.attached_pic), tags,
    };
    await decode(t); keep(t); tracks.set(id, t); json(res, 200, publicTrack(t));
  } catch (e) { fs.rmSync(file, { force: true }); fs.rmSync(pcmPath(id), { force: true }); json(res, 422, { error: e.message }); }
}

async function pcm(res, t, url) {
  const q = url.searchParams.get('part'), part = q === 'raw' || PARTS.includes(q) && hasPart(t, q) ? q : null; await (part === 'raw' ? decodeRaw(t) : part ? decodeStem(t, part) : decode(t));
  const from = Math.max(0, Math.floor(+url.searchParams.get('from') || 0)), n = Math.min(t.frames - from, Math.floor(+url.searchParams.get('frames') || 0));
  if (n <= 0) { res.writeHead(200); return res.end(); }
  res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': n * 8, 'cache-control': 'no-store' });
  fs.createReadStream(part ? stemPcm(t, part) : t.pcm, { start: from * 8, end: (from + n) * 8 - 1, highWaterMark: 1 << 20 }).on('error', () => res.destroy()).pipe(res);
}

// ---------- turntables: recorded moves, and mixes saved as sound ----------
const takes = new Map();
async function takeApi(req, res, id) {
  if (!id) { const b = await body(req), t = { name: safe(b.name || 'Scratch mix'), rate: Math.round(+b.rate) }; if (!(t.rate >= 8000 && t.rate <= 384000)) return json(res, 400, { error: 'Bad sample rate' }); id = randomUUID(); t.file = path.join(CACHE, id + '.take'); fs.writeFileSync(t.file, ''); takes.set(id, t); return json(res, 200, { id }); }
  const t = takes.get(id); if (!t) return json(res, 404, { error: 'This recording is gone' });
  if (req.method === 'PUT') { await pipeline(req, fs.createWriteStream(t.file, { flags: 'a' })); return json(res, 200, {}); }
  if (req.method === 'DELETE') { takes.delete(id); fs.rmSync(t.file, { force: true }); return json(res, 200, {}); }
  const dir = path.join(OUT, 'Scratch mixes'), tmp = path.join(dir, `.unfinished-${id}.flac`); fs.mkdirSync(dir, { recursive: true });
  try { await run('ffmpeg', ['-v', 'error', '-n', '-f', 'f32le', '-ar', String(t.rate), '-ac', '2', '-i', t.file, '-metadata', `title=${t.name}`, ...FORMATS.flac24.args, tmp]); let file = path.join(dir, t.name + '.flac'); for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${t.name} ${i}.flac`); rename(tmp, file); json(res, 200, { file }); }
  finally { takes.delete(id); fs.rmSync(t.file, { force: true }); fs.rmSync(tmp, { force: true }); }
}
async function movesApi(req, res, id) { // the recorded hand movements of one album
  const a = albums.get(id); if (!a) return json(res, 404, { error: 'This album is no longer saved' }); const file = path.join(a.dir, 'moves.json');
  if (req.method === 'PUT') { const m = await body(req, 5e7); if (!Array.isArray(m)) return json(res, 400, { error: 'Bad recording' }); store(file, m); return json(res, 200, {}); }
  return json(res, 200, fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []);
}

function exportPlan(ex, t, num) {
  const f = FORMATS[ex.format], n = String(+num || 1).padStart(2, '0');
  let base = safe(path.parse(t.name).name); if (!/^\d/.test(base)) base = `${n} ${base}`;
  let file = path.join(ex.dir, `${base}.${f.ext}`);
  for (let i = 2; ex.files.has(file); i++) file = path.join(ex.dir, `${base} (${i}).${f.ext}`);
  ex.files.add(file);
  const cover = t.cover && f.ext !== 'wav';
  const args = ['-v', 'error', '-n', '-f', 'f32le', '-ar', String(t.rate), '-ac', '2', '-i', 'pipe:0'];
  if (cover) args.push('-i', coverFile(t));
  args.push('-map', '0:a'); if (cover) args.push('-map', '1:v:0', '-c:v', 'copy', '-disposition:v:0', 'attached_pic');
  args.push('-map_metadata', '-1');
  // Old loudness tags describe the unmastered audio and would make players turn it to the wrong level.
  for (const [k, v] of Object.entries(t.tags)) if (!/replaygain|^r128|^encod|itunnorm|itunsmpb|^(major_brand|minor_version|compatible_brands|language|handler_name|vendor_id|creation_time|duration)$/.test(k)) args.push('-metadata', `${k}=${v}`);
  const tmp = path.join(ex.dir, `.unfinished-${path.basename(file)}`); args.push(...f.args, tmp); // renamed once complete
  return { args, tmp, file, bits: f.bits };
}

// ---------- background threads; results go to the page as server-sent events ----------
const THREADS = Math.min(6, Math.max(1, os.availableParallelism() - 2)), idle = [], waiting = [], pages = new Set();
const tell = (key, m) => { if (inner.has(key)) { if (!('progress' in m)) { inner.get(key)(m); inner.delete(key); } return; } for (const p of pages) p.write(`data: ${JSON.stringify({ key, ...m })}\n\n`); };
function thread() {
  const w = new Worker(new URL('./jobs.js', import.meta.url)); let key = null, job = null;
  const send = m => { if (key) tell(key, m); }, finish = m => { send(m); key = null; };
  w.on('message', m => {
    if ('progress' in m) return send(m);
    const t = tracks.get(job.track.id); if (job.op === 'analyze' && m.ok && t) { t.a = m.ok; keep(t); }
    finish(m); idle.push(w); next(); });
  w.on('error', e => { finish({ error: e.message }); thread(); next(); });
  w.start = j => { job = j; key = j.key; w.postMessage(j); }; idle.push(w);
}
function next() { while (idle.length && waiting.length) idle.pop().start(waiting.shift()); }
for (let i = 0; i < THREADS; i++) thread();

async function addJob(req, res) {
  const { key, op, id, cal, params, dry, makeup, exp, n, all, want, ...more } = await body(req), t = tracks.get(id), ex = exportsById.get(exp);
  if (!t || !['analyze', 'master', 'export', 'separate', 'repair', 'split', 'detect'].includes(op) || (op === 'export' && !ex)) return json(res, 404, { error: 'This song is no longer loaded' });
  await decode(t);
  if (op === 'repair' || op === 'split') { busyInner++; json(res, 202, {}); return op === 'repair' ? repair(key, t, want) : split(key, t, more); }
  if (op === 'separate') {
    if (!canSeparate()) return json(res, 501, { error: 'The stem separator is not installed' });
    json(res, 202, {}); return separate(key, t, all);
  }
  const need = op === 'analyze' || op === 'detect' ? 0 : stemsNeeded(params), parts = PARTS.slice(0, need > 1 && !t.stems ? 1 : need).filter(p => hasPart(t, p)); for (const p of parts) await decodeStem(t, p);
  waiting.push({ key, op, track: { id: t.id, pcm: t.pcm, stems: parts.map(p => stemPcm(t, p)), frames: t.frames, rate: t.rate }, cal, params, dry, makeup, ...(op === 'export' && exportPlan(ex, t, n)) });
  json(res, 202, {}); next();
}

function openWindow() {
  const u = `http://localhost:${PORT}`;
  if (process.argv.includes('--open')) {
    // A Chromium-type browser can show the page as a plain app window; otherwise use the normal browser.
    const places = WIN ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], LOCAL].filter(Boolean) : (process.env.PATH || '').split(':');
    const names = WIN ? ['BraveSoftware\\Brave-Browser\\Application\\brave.exe', 'Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe'] : ['brave', 'brave-browser', 'chromium', 'google-chrome-stable', 'google-chrome', 'microsoft-edge'];
    const app = names.flatMap(n => places.map(d => path.join(d, n))).find(f => fs.existsSync(f));
    const [cmd, arg] = app ? [app, `--app=${u}`] : [WIN ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open', u];
    spawn(cmd, [arg], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
}

// Opened from the menu there is no terminal to close, so quit once the window has been gone for a while.
let lastSeen = Date.now();
if (process.argv.includes('--open')) setInterval(() => {
  if (pages.size || waiting.length || sepJobs.size || busyInner || setup || idle.length < THREADS) lastSeen = Date.now();
  else if (Date.now() - lastSeen > 5 * 60e3) process.exit(0);
}, 10e3);

const link = createLink(ROOT, +process.env.PHONE_PORT || PORT + 1, path.join(DATA, 'phone-code')); process.on('exit', link.stop);
http.createServer(async (req, res) => {
  try {
    const host = req.headers.host, origin = req.headers.origin;
    // Keep other websites from reaching this server through the browser.
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(host) || (origin && origin !== `http://${host}`)) return json(res, 403, { error: 'Forbidden' });
    const url = new URL(req.url, `http://${host}`), seg = url.pathname.split('/').filter(Boolean);
    if (seg[0] === 'api') {
      if (req.method === 'POST' && seg[1] === 'tracks') return await upload(req, res, url);
      if (seg[1] === 'albums') return await albumApi(req, res, seg[2]);
      if (seg[1] === 'presets' && req.method === 'GET') return json(res, 200, fs.existsSync(PRESETS) ? JSON.parse(fs.readFileSync(PRESETS, 'utf8')) : []);
      if (seg[1] === 'presets' && req.method === 'PUT') { store(PRESETS, await body(req)); return json(res, 200, {}); }
      if (req.method === 'GET' && seg[1] === 'pcm' && tracks.has(seg[2])) return await pcm(res, tracks.get(seg[2]), url);
      if (req.method === 'POST' && seg[1] === 'exports' && !seg[2]) {
        const format = url.searchParams.get('format'); if (!Object.hasOwn(FORMATS, format)) return json(res, 400, { error: 'Unknown format' });
        const base = path.join(OUT, safe(url.searchParams.get('album') || 'Album')); let dir = base;
        fs.mkdirSync(OUT, { recursive: true });
        for (let i = 2; ; i++) { try { fs.mkdirSync(dir); break; } catch (e) { if (e.code !== 'EEXIST') throw e; dir = `${base} (${i})`; } } // never overwrite
        const id = randomUUID(); exportsById.set(id, { dir, format, files: new Set() }); return json(res, 200, { id, dir, bits: FORMATS[format].bits });
      }
      if (req.method === 'GET' && seg[1] === 'cover' && tracks.get(seg[2])?.cover) {
        const p = spawn('ffmpeg', ['-v', 'error', '-i', coverFile(tracks.get(seg[2])), '-map', '0:v:0', '-frames:v', '1', '-vf', "scale='min(480,iw)':-2", '-f', 'mjpeg', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'] });
        p.on('error', () => res.destroy()); res.writeHead(200, { 'content-type': 'image/jpeg' }); p.stdout.pipe(res); return;
      }
      if (seg[1] === 'takes' && ['POST', 'PUT', 'DELETE'].includes(req.method)) return await takeApi(req, res, seg[2]);
      if (seg[1] === 'moves') return await movesApi(req, res, seg[2]);
      if (req.method === 'POST' && seg[1] === 'separator') { if (!setup && !canSeparate()) installSeparator(); return json(res, 202, {}); }
      if (req.method === 'POST' && seg[1] === 'jobs') return await addJob(req, res);
      if (req.method === 'GET' && seg[1] === 'events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); res.write(`data: ${JSON.stringify({ threads: THREADS, separator: canSeparate(), setup: setup && { text: setup.text } })}\n\n`);
        pages.add(res); res.on('close', () => pages.delete(res)); return;
      }
      return json(res, 404, { error: 'Not found' });
    }
    const f = path.join(ROOT, path.normalize(url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
    if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' }); fs.createReadStream(f).pipe(res);
  } catch (e) { console.error(e); if (!res.headersSent) json(res, 500, { error: e.message }); else res.destroy(); }
}).on('upgrade', (req, socket, head) => { // other websites can open sockets to this computer, so the page's own address is required
  socket.on('error', () => {}); const h = req.headers.host; if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(h) || req.headers.origin !== `http://${h}` || req.url !== '/api/link') return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); link.attach(req, socket, head);
}).on('error', e => {
  if (e.code !== 'EADDRINUSE') { console.error(e.message); process.exit(1); }
  console.log(`RePressed is already running: http://localhost:${PORT}`); openWindow(); setTimeout(() => process.exit(0), 500);
})
  .listen(PORT, '127.0.0.1', () => {
    const u = `http://localhost:${PORT}`; console.log(`RePressed: ${u}\nMasters are saved in ${OUT}\nPress Ctrl+C to quit.`);
    openWindow();
  });
