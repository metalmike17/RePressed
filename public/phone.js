import { handle, press, TURN } from './platter.js';
const $ = id => document.getElementById(id); let ws = null, s = null, at = 0, tries = 0; const app = /RePressedScratch/.test(navigator.userAgent); if (app) $('mFull').hidden = true; // the app is always full screen
const send = (t, o) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t, d: s?.hand || 0, ...o })); }, buzz = n => navigator.vibrate?.(n);
const show = (t, p, retry) => { $('msg').hidden = !t; $('msgT').textContent = t || ''; $('msgP').textContent = p || ''; $('retry').hidden = !retry; };
function connect() {
  const key = location.hash.slice(1); if (!key) return show('Scan the code again', 'Open the camera and scan the code in RePressed on your computer.');
  let opened = false; const w = ws = new WebSocket(`ws://${location.host}/link?k=${encodeURIComponent(key)}`); w.onopen = () => { opened = true; tries = 0; show(); };
  w.onmessage = e => { s = JSON.parse(e.data); at = performance.now(); draw(); drawStage(); };
  w.onclose = () => { if (ws !== w) return; if (opened || tries < 3) { tries++; show('Reconnecting', 'Keep the turntables open on your computer.'); setTimeout(connect, 900); } else if (app) location.href = 'repressed://find'; else show('Not connected', 'Open the turntables in RePressed, press “Use your phone”, and scan the new code.', true); };
}
$('retry').onclick = () => { tries = 0; show('Connecting'); connect(); };
// Leaving the page lets go of everything; coming back links up again.
const leave = () => { const w = ws; ws = null; w?.close(); }; addEventListener('pagehide', leave); addEventListener('pageshow', e => { if (e.persisted && !ws) connect(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); else if (!ws || ws.readyState > 1) { tries = 0; connect(); } });

// The record a finger lands on stays that finger's record until it lifts.
const vinyl = (el, disc, which) => { let d = 0; handle(el, (what, v, ts) => { if (what === 'grab') { d = which(); el.classList.add('held'); } if (what === 'release') el.classList.remove('held'); if (what === 'tap') buzz(8); send(what, what === 'move' ? { d, v: +v.toFixed(5), a: +ts.toFixed(1) } : { d }); }, { disc, easy: true }); };
vinyl($('rec'), $('rec'), () => s?.hand || 0); for (const d of [0, 1]) vinyl($('k' + d), $('k' + d).firstElementChild, () => d);

// The mixer knows a sideways slide from an up-and-down one. Moves are relative, so a finger
// can land anywhere; a tap near the crossfader jumps it to that side.
const deskAt = { x: 0.5, v: [1, 1] }, mine = { x: 0, v0: 0, v1: 0 }, fingers = new Map(), lim = v => Math.min(1, Math.max(0, v));
const drawDesk = () => { $('cf').firstElementChild.style.left = deskAt.x * 100 + '%'; for (const d of [0, 1]) $('v' + d).firstElementChild.style.top = (1 - deskAt.v[d]) * 100 + '%'; };
const setX = v => { deskAt.x = lim(v); mine.x = performance.now(); send('x', { v: +deskAt.x.toFixed(3) }); drawDesk(); };
$('desk').addEventListener('pointerdown', e => { e.preventDefault(); $('desk').setPointerCapture(e.pointerId); const b = $('desk').getBoundingClientRect(); fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now(), side: e.clientX < b.left + b.width / 2 ? 0 : 1, b, kind: null }); });
$('desk').addEventListener('pointermove', e => {
  const f = fingers.get(e.pointerId); if (!f) return; const dx = e.clientX - f.x, dy = e.clientY - f.y;
  if (!f.kind) { if (Math.hypot(dx, dy) < 6) return; f.kind = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'v' + f.side; f.from = f.kind === 'x' ? deskAt.x : deskAt.v[f.side]; f.x = e.clientX; f.y = e.clientY; $('desk').classList.add(f.kind); return; }
  if (f.kind === 'x') { const v = f.from + dx / (f.b.width * 0.5); setX(v); if (v < 0 || v > 1) { f.from = lim(v); f.x = e.clientX; } } // no dead travel when turning back at the end
  else { const v = f.from - dy / (f.b.height * 0.55), q = lim(v); deskAt.v[f.side] = q; mine[f.kind] = performance.now(); send('vol', { d: f.side, v: +q.toFixed(3) }); if (v !== q) { f.from = q; f.y = e.clientY; } drawDesk(); }
});
for (const t of ['pointerup', 'pointercancel']) $('desk').addEventListener(t, e => { const f = fingers.get(e.pointerId); if (!f) return; fingers.delete(e.pointerId); if (f.kind) $('desk').classList.remove(f.kind); else if (t === 'pointerup' && performance.now() - f.t < 250 && e.clientY > f.b.bottom - 74) { buzz(6); const q = (e.clientX - f.b.left) / f.b.width; setX(q < 0.36 ? 0 : q > 0.64 ? 1 : 0.5); } }); drawDesk();
let fader = null; const slide = e => { const b = $('x').getBoundingClientRect(), v = Math.min(1, Math.max(0, (e.clientX - b.left - 26) / (b.width - 52))); knobAt(v); send('x', { v: +v.toFixed(3) }); }, knobAt = v => { $('x').firstElementChild.style.left = `calc(26px + ${v} * (100% - 52px))`; $('x').setAttribute('aria-valuenow', Math.round(v * 100)); };
$('x').onpointerdown = e => { if (fader !== null) return; fader = e.pointerId; $('x').setPointerCapture(fader); slide(e); }; $('x').onpointermove = e => { if (e.pointerId === fader) slide(e); }; $('x').onpointerup = $('x').onpointercancel = e => { if (e.pointerId === fader) fader = null; };
const hold = (el, down, up) => press(el, () => { el.classList.add('hit'); buzz(6); down(); }, () => { el.classList.remove('hit'); up?.(); });
hold($('cut'), () => send('cut', { on: true }), () => send('cut', { on: false }));
const pads = Array.from({ length: 8 }, (_, i) => { const b = document.createElement('button'); hold(b, () => send('pad', { i, on: true }), () => send('pad', { i, on: false })); $('pads').append(b); return b; });
for (const b of document.querySelectorAll('[data-f]')) hold(b, () => send('fx', { n: b.dataset.f, on: true }), () => send('fx', { n: b.dataset.f, on: false }));
for (const b of document.querySelectorAll('[data-m]')) press(b, () => send('mode', { v: b.dataset.m })); for (const d of [0, 1]) press($('d' + d), () => send('hand', { d })); press($('motor'), () => send('motor'));
press($('job'), () => send('take', { v: s && s.job !== 'idle' ? 'stop' : 'rec' })); press($('play'), () => send('take', { v: 'play' })); press($('layer'), () => send('take', { v: 'layer' }));
function draw() {
  const on = (el, v) => el.setAttribute('aria-pressed', !!v), me = s.s[s.hand], busy = s.job !== 'idle'; on($('d0'), s.hand === 0); on($('d1'), s.hand === 1); on($('motor'), me[2]); $('motor').textContent = me[2] ? 'Stop' : 'Start'; if ($('name').textContent !== me[4]) $('name').textContent = me[4]; if (fader === null) knobAt(s.x);
  $('job').textContent = busy ? `End ${Math.floor(s.t / 60)}:${String(Math.floor(s.t % 60)).padStart(2, '0')}` : 'Record'; $('job').classList.toggle('live', s.job === 'rec' || s.job === 'layer'); $('play').hidden = $('layer').hidden = busy || !s.take; pads.forEach((b, i) => { if (b.textContent !== s.pads[i]) b.textContent = s.pads[i]; }); for (const b of document.querySelectorAll('[data-m]')) on(b, b.dataset.m === s.mode); for (const b of document.querySelectorAll('[data-f]')) on(b, s.fx.includes(b.dataset.f));
}
// Sideways: both records with the mixer between them. Pads take the place of the other record.
let padView = false; const wide = matchMedia('(orientation: landscape)'), kitBox = document.createElement('div'); kitBox.id = 'kitBox'; const kit = $('kit');
function place() { const on = wide.matches && padView, side = s?.hand ? 0 : 1; $('k0').hidden = on && side === 0; $('k1').hidden = on && side === 1; if (on) { kitBox.append(kit); if (side) $('stage').append(kitBox); else $('stage').prepend(kitBox); } else { kitBox.remove(); $('side').append(kit); } $('mPads').setAttribute('aria-pressed', on); }
wide.addEventListener('change', place); press($('mPads'), () => { padView = !padView; place(); });
for (const d of [0, 1]) press($('m' + d), () => { if (s && s.s[s.hand][6] && d === 0) send('word', { v: -1 }); else send('motor', { d }); }); press($('mBoth'), () => { if (s?.s[s.hand][6]) send('word', { v: 1 }); else send('both'); });
for (const id of ['lock', 'mLock']) press($(id), () => { buzz(10); send('lock'); }); hold($('mCut'), () => send('cut', { on: true }), () => send('cut', { on: false }));
press($('mLive'), () => send('take', { v: s && s.job !== 'idle' ? 'stop' : 'rec' })); press($('mPlay'), () => send('take', { v: 'play' })); press($('mLayer'), () => send('take', { v: 'layer' }));
$('mFull').onclick = async () => { try { if (document.fullscreenElement) await document.exitFullscreen(); else { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); await screen.orientation?.lock?.('landscape'); } } catch {} };
let hand = 0; function drawStage() {
  if (s.hand !== hand) { hand = s.hand; place(); } const now = performance.now(), busy = s.job !== 'idle'; if (now - mine.x > 300) deskAt.x = s.x; for (const d of [0, 1]) { const q = s.s[d]; if (now - mine['v' + d] > 300) deskAt.v[d] = q[5]; $('m' + d).textContent = q[2] ? 'Stop' : 'Start'; $('m' + d).setAttribute('aria-pressed', q[2]); const n = $('k' + d).lastElementChild; if (n.textContent !== q[4]) n.textContent = q[4]; }
  const locked = !!s.s[s.hand][6]; for (const id of ['lock', 'mLock']) $(id).setAttribute('aria-pressed', locked); if (locked) { $('m0').textContent = '‹ Word'; $('m0').setAttribute('aria-pressed', false); } $('mBoth').textContent = locked ? 'Word ›' : 'Both';
  drawDesk(); $('mLive').textContent = $('job').textContent; $('mLive').classList.toggle('live', s.job === 'rec' || s.job === 'layer'); $('mPlay').hidden = $('mLayer').hidden = busy || !s.take;
}
const turn = [0, 0], faces = [0, 1].map(d => $('k' + d).querySelector('.disc'));
(function spin(now) {
  requestAnimationFrame(spin); if (!s) return; const ago = Math.min(0.2, Math.max(0, now - at) / 1000);
  for (const d of [0, 1]) { const q = s.s[d], want = q[0] + q[1] * ago, e = want - turn[d]; turn[d] = Math.abs(e) > 0.6 ? want : turn[d] + e * 0.45; const r = `rotate(${turn[d] / TURN * 360 % 360}deg)`; faces[d].style.transform = r; if (d === s.hand) $('disc').style.transform = r; }
})(0);
connect();
