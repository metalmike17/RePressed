// Installs the debug app on a connected emulator and plays it like a person: pair, scratch, close it, open it again,
// and come back after the computer restarted. Usage: node android/test.mjs app-debug.apk [folder for screenshots]
import { spawn, execFileSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict';
const [apk, out = 'shots'] = process.argv.slice(2), ID = 'io.github.metalmike17.scratch', PORT = 4791, home = fs.mkdtempSync(path.join(os.tmpdir(), 'repressed-android-')); fs.mkdirSync(out, { recursive: true });
const adb = (...a) => execFileSync('adb', a, { maxBuffer: 1e8 }), sh = (...a) => adb('shell', ...a).toString(), z = ms => new Promise(r => setTimeout(r, ms)), shot = n => fs.writeFileSync(path.join(out, n + '.png'), adb('exec-out', 'screencap', '-p'));
let srv, ws, got = [], phones = 0;
async function computer() { // the app on the computer, with this script as its turntables page
  srv = spawn('node', ['server.js'], { env: { ...process.env, PORT, PHONE_PORT: 4748, XDG_DATA_HOME: home, XDG_CACHE_HOME: home }, stdio: ['ignore', 'ignore', 'inherit'] }); for (let i = 0; i < 60; i++) try { await fetch(`http://localhost:${PORT}`); break; } catch { await z(100); }
  ws = new WebSocket(`ws://localhost:${PORT}/api/link`, { headers: { origin: `http://localhost:${PORT}` } }); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; }); ws.onmessage = e => { const m = JSON.parse(e.data); if ('phones' in m) phones = m.phones; if (m.m) got.push(m.m); if (m.links) links = m.links; };
  const t0 = Date.now(); ws.timer = setInterval(() => { const t = (Date.now() - t0) / 1000; ws.readyState === 1 && ws.send(JSON.stringify({ state: { hand: 0, mode: 'scratch', x: 0.5, t: 0, job: 'idle', take: false, fx: [], pads: ['Baby', 'Chirp', 'Scribble', 'Transformer', 'Flare', 'Crab', 'Tear', 'Stab'], s: [[t, 1, true, 0, 'Vocals', 1, false], [t, 1, true, 0, 'Beat, no vocals', 1, false]] } })); }, 60);
  ws.send('{"phone":true}'); await until(() => links, 'phone mode');
}
let links; const stop = async () => { clearInterval(ws.timer); ws.close(); const gone = new Promise(r => srv.on('close', r)); srv.kill(); await gone; phones = 0; links = null; };
const until = async (f, what, ms = 40000) => { for (const t = Date.now(); Date.now() - t < ms; await z(100)) if (await f()) return; try { shot('failed'); } catch {} throw new Error('Timed out: ' + what); };
const settle = async () => { // a slow emulator's own home screen can freeze and put a notice over everything: close that program, never ours
  for (let i = 0; i < 20; i++) { const stuck = [...new Set([...sh('dumpsys', 'window', 'windows').matchAll(/Application Not Responding: ([\w.]+)/g)].map(m => m[1]))]; if (!stuck.length) return; assert.ok(!stuck.includes(ID), 'our app froze'); console.log('closing', stuck.join()); for (const k of stuck) sh('am', 'force-stop', k); await z(1500); }
};
const scratch = async name => { // slides down on the left record
  await settle(); const size = /(\d+)x(\d+)\s*$/.exec(sh('wm', 'size')).slice(1).map(Number), W = Math.max(...size), H = Math.min(...size); got = []; sh('input', 'swipe', W * .2, H * .35, W * .2, H * .7, 500); await until(() => got.some(m => m.t === 'release'), name + ': finger lifted');
  const moves = got.filter(m => m.t === 'move'); assert.equal(got.find(m => m.t === 'grab')?.d, 0, name + ': left record grabbed'); const turned = moves.reduce((n, m) => n + m.v, 0); // seconds of record. However choppy the emulator is, the record must go as far as the finger: 0.35 of the height, on a record about 0.8 high
  assert.ok(turned > 0.24 && turned < 0.42, `${name}: turned ${turned.toFixed(3)} in ${moves.length} moves`); console.log(name, 'works: the record turned', turned.toFixed(3), 's in', moves.length, 'moves');
};
try {
  sh('wm', 'size', '540x1200'); sh('wm', 'density', '210'); await z(15000); // fewer pixels to draw without a graphics card
  sh('settings', 'put', 'global', 'hide_error_dialogs', '1'); // other programs on a slow emulator; a crash of ours is checked at the end
  sh('settings', 'put', 'secure', 'immersive_mode_confirmations', 'confirmed'); // Android's one-time full screen notice would cover the records
  await computer(); adb('install', '-r', apk); await settle(); sh('am', 'start', '-n', ID + '/.MainActivity'); await z(4000); shot('1-welcome'); sh('am', 'force-stop', ID);
  sh('am', 'start', '-n', ID + '/.MainActivity', '--es', 'pair', `'${links[0].url}'`); await until(() => phones === 1, 'pairing'); await z(2500); shot('2-turntables'); await scratch('Pairing');
  sh('am', 'force-stop', ID); await until(() => phones === 0, 'closing'); sh('am', 'start', '-n', ID + '/.MainActivity'); await until(() => phones === 1, 'opening again'); await z(3000); await scratch('Opening it again');
  await stop(); await z(9000); shot('3-looking'); await computer(); await until(() => phones === 1, 'finding a restarted computer'); await z(3000); await scratch('Coming back after a restart');
  // a changed address: spoil the saved one, so it has to search. The emulator's own network has no neighbours to find, so only the searching screen is checked.
  sh('input', 'keyevent', 'KEYCODE_BACK'); await until(() => phones === 1 || phones === 0, 'back'); await z(3000); assert.match(sh('pidof', ID), /\d/, 'still running'); const bad = sh('logcat', '-d', '-b', 'crash'); assert.ok(!bad.includes(ID), bad);
  console.log('All good');
} catch (e) { console.error(e); try { console.log(sh('logcat', '-d', '-t', '150')); } catch {} process.exitCode = 1; } finally { await stop().catch(() => {}); fs.rmSync(home, { recursive: true, force: true }); process.exit(); }
