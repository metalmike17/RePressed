// Runs the real app with its own empty folders: drop in a song, analyze it, export a master.
// REPRESSED_APP tests an installed copy instead. REPRESSED_STEMS=1 also installs the separator and lifts a vocal (slow, large download).
import test from 'node:test'; import assert from 'node:assert/strict'; import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import * as D from '../public/dsp.js';

const APP = process.env.REPRESSED_APP || path.join(import.meta.dirname, '..'), PORT = 4781, U = `http://localhost:${PORT}`, FS = 44100;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'repressed-test-')), out = path.join(home, 'out');
const api = async (p, o) => { const r = await fetch(U + p, o); assert.ok(r.ok, `${p}: ${r.status} ${r.ok ? '' : await r.text()}`); return r.json(); }, post = (p, b) => api(p, { method: 'POST', body: JSON.stringify(b) });
const waits = new Map(); let setupDone;
const job = m => new Promise((ok, no) => { const key = 'k' + Math.random(); waits.set(key, m => m.error ? no(new Error(m.error)) : ok(m.ok)); post('/api/jobs', { key, ...m }).catch(no); });
async function listen() {
  let buf = ''; for await (const d of (await fetch(U + '/api/events')).body) {
    buf += Buffer.from(d).toString(); const l = buf.split('\n\n'); buf = l.pop();
    for (const x of l) { const m = JSON.parse(x.slice(6)); if ('setup' in m && !('threads' in m)) { if (m.setup?.text) console.log(m.setup.text); else setupDone?.(m); } if (waits.has(m.key) && !('progress' in m)) { waits.get(m.key)(m); waits.delete(m.key); } }
  }
}
let srv; test.before(async () => {
  srv = spawn(process.execPath, [path.join(APP, 'server.js')], { env: { ...process.env, PORT, ALBUM_MASTER_OUT: out, XDG_DATA_HOME: path.join(home, 'data'), XDG_CACHE_HOME: path.join(home, 'cache') }, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 100; i++) try { await fetch(U); break; } catch { await new Promise(r => setTimeout(r, 100)); } listen().catch(() => {});
});
test.after(async () => { const gone = new Promise(r => srv.on('close', r)); srv.kill(); await gone; fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

let song;
test('a song goes in, and a louder, safe master comes out', async () => {
  const f = path.join(home, 'in.flac'); spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `aevalsrc='0.2*sin(2*PI*110*t)*exp(-3*mod(t,0.5))+0.06*sin(2*PI*660*t)+0.04*(random(0)-0.5)|0.2*sin(2*PI*110*t)*exp(-3*mod(t,0.5))+0.06*sin(2*PI*880*t)+0.04*(random(1)-0.5)':s=${FS}:d=12`, '-metadata', 'title=Test', f]);
  const album = (await api('/api/albums', { method: 'POST' })).id;
  song = await api(`/api/tracks?album=${album}&name=${encodeURIComponent('Test: song?.flac')}`, { method: 'POST', body: fs.readFileSync(f) }); assert.equal(song.frames, FS * 12);
  await api('/api/albums/' + album, { method: 'PUT', body: JSON.stringify({ v: 1, name: 'Test', tracks: [{ id: song.id }] }) });
  const a = song.a = await job({ op: 'analyze', id: song.id }), [params] = D.autoAlbum([a], 'balanced'), r = await job({ op: 'master', id: song.id, cal: a.cal, params });
  const x = await api('/api/exports?format=flac24&album=' + encodeURIComponent('Nul: album. '), { method: 'POST' }); await job({ op: 'export', id: song.id, cal: a.cal, params, makeup: r.makeup, exp: x.id, n: 1 });
  const files = fs.readdirSync(x.dir); assert.deepEqual(files, ['01 Test_ song_.flac']);
  const s = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', path.join(x.dir, files[0]), '-af', 'ebur128=peak=true', '-f', 'null', '-']).stderr.toString(), end = s.slice(s.lastIndexOf('Summary'));
  const lufs = +/I:\s+(-?[\d.]+)/.exec(end)[1], peak = +/Peak:\s+(-?[\d.]+)/.exec(end)[1]; assert.ok(lufs > a.lufs + 2, `${a.lufs} became ${lufs}`); assert.ok(peak < -0.7, `peak ${peak}`);
});
test('cleaning up replaces the working copy', async () => { await job({ op: 'repair', id: song.id, want: { hiss: 0.5, crackle: 0.5 } }); assert.ok(await job({ op: 'analyze', id: song.id })); });
test('the page, and nothing outside it, is served', async () => {
  assert.match(await (await fetch(U)).text(), /RePressed/); for (const p of ['/..%2fserver.js', '/..%5cserver.js', '/C:%5cWindows%5cwin.ini']) assert.equal((await fetch(U + p)).status, 404, p);
  assert.equal((await fetch(U + '/api/albums', { headers: { origin: 'http://example.com' } })).status, 403);
});
test('the separator installs itself and lifts a vocal', { skip: !process.env.REPRESSED_STEMS }, async () => {
  const done = new Promise(r => setupDone = r); await api('/api/separator', { method: 'POST' }); const m = await done; assert.ok(m.separator, m.setup?.error);
  await job({ op: 'separate', id: song.id, all: true }); const r = await fetch(`${U}/api/pcm/${song.id}?part=drums&from=0&frames=1000`); assert.equal((await r.arrayBuffer()).byteLength, 8000);
});
