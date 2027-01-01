import { MICS, PREAMPS, VOCAL_DEFAULT, VOCAL_LIMITS } from './vocal.js';
import { SHAPE_LIMITS, STEMS, MIX_DEFAULT, MIX_LIMITS, FX_DEFAULT, FX_KINDS, FX_LIMITS, stemParams } from './stems.js';
import { STYLES, LIMITS, KEYS, EQ, autoAlbum, clamp, coefs, responseDb } from './dsp.js';
import { createDecks } from './decks.js';
const $ = id => document.getElementById(id), AUDIO = /\.(flac|wav|wave|aiff?|aifc|m4a|mp4|aac|mp3|ogg|oga|opus|wv|ape|tta|wma|alac)$/i;
const CTL = {
  Tone: { bass: ['Bass', 'Weight and kick'], lowmid: ['Low mids', 'Body, or mud'], mid: ['Mids', 'Vocals and guitars'], presence: ['Presence', 'Clarity, or harshness'], air: ['Air', 'Sparkle'] },
  Character: { glue: ['Glue', 'Evens out the sound'], warmth: ['Warmth', 'Analog-style saturation'], width: ['Width', 'Stereo spread'] },
  Level: { lufs: ['Loudness', 'Streaming plays near −14'], ceiling: ['Peak ceiling', '−1 is safe for MP3'] },
};
const pm = v => (v > 0.04 ? '+' : v < -0.04 ? '−' : '') + Math.abs(v).toFixed(1);
const FMT = { glue: v => Math.round(v * 100) + '%', warmth: v => Math.round(v * 100) + '%', width: v => Math.round(v * 100) + '%', lufs: v => pm(v) + ' LUFS' };
const show = (k, v) => (FMT[k] || (x => pm(x) + ' dB'))(v), clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

let tracks = [], cur = null, style = 'balanced', scope = 'album', compare = 'mast', busy = false, pos = 0, playing = false, ctx, node, an, loadedId, loadTrack, loadSeq = 0, lr = null, comp = 0;
const live = () => tracks.filter(t => t.a);
const params = t => ({ ...Object.fromEntries(KEYS.map(k => [k, clamp(t.auto[k] + (t.tweak[k] || 0), ...LIMITS[k])])), ...stemParams(has(t), voc(t), part(t, 'mix'), part(t, 'fx')) });
const has = t => t.stems ? 3 : t.vocal ? 1 : 0; // separated stems on hand: none, vocal, all
const say = (m, bad) => { $('status').textContent = m; $('status').classList.toggle('bad', !!bad); };

// ---------- background workers ----------
const queue = [], running = new Map(); let slots = 2;
const fail = (key, m) => { const j = running.get(key); if (j) { running.delete(key); j.no(new Error(m)); } };
function pump() {
  while (running.size < slots && queue.length) {
    const i = Math.max(0, queue.findIndex(j => j.msg.id === cur?.id)), j = queue.splice(i, 1)[0], key = crypto.randomUUID(); running.set(key, j);
    fetch('/api/jobs', { method: 'POST', body: JSON.stringify({ key, ...j.msg }) }).then(async r => { if (!r.ok) throw new Error((await r.json()).error); }).catch(e => { fail(key, e.message); pump(); });
  }
}
const events = new EventSource('/api/events');
events.onmessage = e => { const { key, threads, ok, error, progress } = JSON.parse(e.data), m = JSON.parse(e.data); if ('setup' in m || 'separator' in m) { setup = m.setup; if ('separator' in m) separator = m.separator; drawBooth(); if (!threads) return; } if (progress) { running.get(key)?.tick?.(progress); return; } if (threads) slots = threads; else if (error) fail(key, error); else { const j = running.get(key); running.delete(key); j?.ok(ok); } pump(); };
events.onerror = () => { queue.splice(0).forEach(j => j.no(new Error('RePressed was closed'))); for (const k of [...running.keys()]) fail(k, 'RePressed was closed'); if (tracks.length) say('RePressed was closed. Start it again, then reload this page. Your work is saved.', true); };
const job = (msg, tick) => new Promise((ok, no) => { queue.push({ msg, ok, no, tick }); pump(); });

// ---------- importing ----------
async function entries(items) {
  const out = [], walk = async e => {
    if (e.isFile) out.push(await new Promise((ok, no) => e.file(ok, no)));
    else { const r = e.createReader(); for (;;) { const b = await new Promise((ok, no) => r.readEntries(ok, no)); if (!b.length) break; for (const x of b) await walk(x); } }
  };
  const roots = [...items].map(i => i.webkitGetAsEntry?.()).filter(Boolean); for (const r of roots) await walk(r);
  return [out, roots.find(r => r.isDirectory)?.name];
}
async function add(files, folder) {
  files = files.filter(f => AUDIO.test(f.name)).sort((a, b) => (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name, undefined, { numeric: true }));
  if (!files.length) return say('No songs found there. Try FLAC, WAV, MP3 or M4A files.', true);
  if (busy) return say('Still working on the last songs. Try again in a moment.', true);
  busy = true; const fresh = !albumId;
  if (fresh) try { const r = await fetch('/api/albums', { method: 'POST' }), a = await r.json(); if (!r.ok) throw new Error(a.error); albumId = a.id; } catch (e) { busy = false; return say('The album could not be created: ' + e.message, true); }
  showDesk(true); $('home').disabled = true; let done = 0;
  const added = files.map(f => ({ name: f.name, tweak: {}, state: 'Waiting' })); tracks.push(...added); drawList(); refreshExport();
  const prog = () => say(`Listening to your album: ${done} of ${files.length}`); prog();
  const one = async (f, t) => {
    try {
      t.state = 'Reading'; drawList();
      const r = await fetch(`/api/tracks?album=${albumId}&name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f }), m = await r.json(); if (!r.ok) throw new Error('This file could not be read');
      Object.assign(t, m, titled(m));
      t.state = 'Analyzing'; drawList(); t.a = await job({ op: 'analyze', id: t.id, rate: t.rate, frames: t.frames }); t.a.dur = t.frames / t.rate; t.state = '';
    } catch (e) { t.state = e.message; t.bad = true; }
    done++; prog(); drawList();
  };
  const q = files.map((f, i) => [f, added[i]]); await Promise.all([0, 1, 2].map(async () => { while (q.length) await one(...q.shift()); }));
  const good = live(); // unreadable files go last
  if (good.every(t => t.num)) good.sort((a, b) => a.disc - b.disc || a.num - b.num);
  tracks = [...good, ...tracks.filter(t => !t.a)];
  if (!$('album').value) $('album').value = live()[0]?.tags.album || folder || 'My album';
  // Tweaks made to the whole album also apply to songs added later.
  for (const t of added) t.tweak = { ...albumTweak };
  busy = false; $('home').disabled = false;
  if (!live().length) { const id = albumId; albumId = null; await fetch(`/api/albums/${id}`, { method: 'DELETE' }).catch(() => {}); await goHome(); say('None of those files could be read.', true); return; }
  history.replaceState(null, '', '#' + albumId); save(); retune(); if (!cur) select(live()[0]);
}
let albumTweak = {};

// ---------- mastering ----------
function retune() { const l = live(); autoAlbum(l.map(t => t.a), style).forEach((p, i) => l[i].auto = p); l.forEach(t => recalc(t, 0)); drawAll(); }
function recalc(t, wait = 350) {
  const p = params(t), ver = t.ver = (t.ver || 0) + 1;
  save(); t.ready = false; if (t.mk !== undefined) t.mk += p.lufs - t.lastLufs; t.lastLufs = p.lufs; // quick estimate until measured
  clearTimeout(t.timer); if (t === cur) push(); refreshExport();
  t.timer = setTimeout(async () => {
    for (let i = queue.length; i--;) if (queue[i].msg.id === t.id && queue[i].msg.op === 'master') queue.splice(i, 1);
    try {
      const r = await job({ op: 'master', id: t.id, rate: t.rate, frames: t.frames, dry: t.a.lufs, cal: t.a.cal, params: p }); if (t.ver !== ver) return;
      t.mk = r.makeup; t.res = r; t.ready = true; save(); t.state = ''; t.bad = false;
    } catch (e) { if (t.ver !== ver) return; t.state = e.message; t.bad = true; }
    if (t === cur) { push(); drawNote(); } drawList(); refreshExport();
  }, wait);
}
function refreshExport() {
  const l = live(), n = l.filter(t => t.ready).length, ok = l.length && n === l.length && !busy && !cleaning; $('export').disabled = !ok;
  if (!busy && l.length) say(ok ? 'Mastered. Listen, adjust, then export.' : l.some(t => t.bad) ? 'A song could not be mastered. See the list.' : `Mastering: ${n} of ${l.length} ready`);
}

// ---------- playback ----------
function push() {
  if (!node || !cur?.auto || loadedId !== cur.id) return;
  const wet = cur.res && cur.ready ? cur.res.lufs : params(cur).lufs, dry = cur.repair ? cur.rawLufs ?? cur.a.lufs : cur.a.lufs, ref = Math.min(wet, dry), m = $('match').checked;
  const any = has(cur) && Object.values(soloed).some(Boolean) ? soloed : null;
  node.port.postMessage({ params: { ...params(cur), ...(any && stemParams(has(cur), voc(cur), part(cur, 'mix'), part(cur, 'fx'), any)), makeup: cur.mk ?? params(cur).lufs + 18 }, solo: any, mix: compare === 'mast' ? 1 : 0, gains: m ? [ref - wet, ref - dry] : [0, 0] });
}
async function load(t) {
  const seq = ++loadSeq; loadedId = null; loadTrack = t;
  if (!ctx || ctx.sampleRate !== t.rate) {
    await ctx?.close(); node = null; const c = new AudioContext({ sampleRate: t.rate, latencyHint: 'playback' }); ctx = c; await c.audioWorklet.addModule('worklet.js');
    if (ctx !== c || seq !== loadSeq) { if (ctx === c) { ctx = null; c.close(); } return false; }
    const nd = new AudioWorkletNode(c, 'master', { numberOfInputs: 0, outputChannelCount: [2] }); node = nd; an = new AnalyserNode(c, { fftSize: 8192, smoothingTimeConstant: 0.85, minDecibels: -110 });
    nd.connect(an).connect(c.destination);
    nd.port.onmessage = ({ data: m }) => {
      if (nd !== node) return;
      if ('need' in m) { feed(nd, m); return; }
      if (!loadedId) return;
      if (m.ended) { const l = live(), nx = l[l.indexOf(cur) + 1]; if (nx) select(nx, true); else { setPlay(false); seek(0); } return; }
      if (!playing) return; pos = m.t; lr = m.lr; stemLevels = m.stems; comp = Math.max(...m.comp); $('mL').textContent = m.lufs > -69 ? pm(m.lufs) : '–'; $('mP').textContent = pm(Math.max(m.peak, -99)) + ' dB'; $('mG').textContent = compare === 'mast' ? pm(-m.lim) + ' dB' : 'Off';
    };
  }
  node.port.postMessage({ load: seq, frames: t.frames, raw: !!t.repair, cal: t.a.cal, params: { ...params(t), makeup: t.mk ?? params(t).lufs + 18 } });
  loadedId = t.id; push(); if (pos) node.port.postMessage({ seek: pos }); return true;
}
async function feed(nd, { need, gen }) { // playback streams from disk in small pieces
  const t = loadTrack; if (gen !== loadSeq || !t) return;
  try {
    const C = 65536, get = async part => {
      const r = await fetch(`/api/pcm/${t.id}?from=${need * C}&frames=${C}${part}`); if (!r.ok) throw new Error('Could not read the song');
      const x = new Float32Array(await r.arrayBuffer()), n = x.length >> 1, L = new Float32Array(n), R = new Float32Array(n); for (let i = 0; i < n; i++) { L[i] = x[2 * i]; R[i] = x[2 * i + 1]; } return [L, R];
    };
    const piece = (await Promise.all(['', ...(t.stems ? ['vocal', 'drums', 'bass'] : t.vocal ? ['vocal'] : []), ...(t.repair ? ['raw'] : [])].map(p => get(p && '&part=' + p)))).flat();
    nd.port.postMessage({ piece, at: need, gen }, piece.map(x => x.buffer));
  } catch (e) { if (gen !== loadSeq) return; say('Playback problem: ' + e.message, true); setTimeout(() => nd.port.postMessage({ failed: true, at: need, gen }), 1000); }
}
async function setPlay(on) {
  if (!cur) return;
  playing = on; $('play').textContent = on ? 'Pause' : 'Play'; if (!on) { node?.port.postMessage({ play: false }); return; }
  try { const t = cur; if (loadedId !== t.id && !(await load(t))) return; await ctx.resume(); if (playing && cur === t) node.port.postMessage({ play: true }); }
  catch (e) { playing = false; $('play').textContent = 'Play'; say('Playback failed: ' + e.message, true); }
}
function seek(s) { pos = clamp(s, 0, cur.a.dur); if (loadedId === cur.id) node.port.postMessage({ seek: pos }); }
const titled = m => ({ title: m.tags.title || m.name.replace(/\.[^.]+$/, ''), num: parseInt(m.tags.track) || 0, disc: parseInt(m.tags.disc) || 1 });
function select(t, play = playing) { if (!t?.a || t === cur) return; node?.port.postMessage({ play: false }); cur = t; $('work').inert = false; pos = 0; loadedId = null; loadSeq++; drawAll(); if (play) setPlay(true); }

// ---------- drawing ----------
function drawList() {
  $('tracks').replaceChildren(...tracks.map((t, i) => {
    const li = document.createElement('li'), b = document.createElement('button'), mk = (g, s, c) => { const e = document.createElement(g); e.textContent = s; if (c) e.className = c; return e; };
    b.append(mk('i', i + 1), mk('b', t.title || t.name), mk('i', t.a ? clock(t.a.dur) : ''));
    b.append(mk('small', t.state || (t.ready ? `${pm(t.a.lufs)} → ${pm(t.res.lufs)} LUFS` : t.a ? 'Mastering' : ''), t.bad ? 'bad' : ''));
    b.disabled = !t.a; if (t === cur) b.setAttribute('aria-current', 'true'); b.onclick = () => select(t); li.append(b); return li;
  }));
}
const ctl = {}, ARC = 'M16.800 83.200A47 47 0 1 1 83.200 83.200', HELP = 'Drag a knob up or down. Double-click for automatic, marked in white.';
const TICKS = Array.from({ length: 25 }, (_, i) => `<line class="tk" x1="50" y1="${i % 4 ? 5 : 2}" x2="50" y2="9" transform="rotate(${i * 11.25 - 135} 50 50)"/>`).join('');
const hint = t => { $('hint').textContent = t || HELP; }; hint();
function makeKnob(k, name, tip, [lo, hi], { get, auto, change, big, fader }) {
  const step = hi - lo <= 1.5 ? 0.01 : 0.1, d = document.querySelector(`.ctl[data-k=${k}]`);
  const input = `<input type="range" id="c-${k}" min="${lo}" max="${hi}" step="${step}">`, text = `<label for="c-${k}">${name}</label><output></output>`;
  d.innerHTML = fader ? `<label for="c-${k}">${name}</label><div class="fader"><div><b></b></div>${input}</div><output></output>` : `<div class="knob"><svg viewBox="0 0 100 100" aria-hidden="true">${big ? `<path d="${ARC}"/><path class="val" pathLength="100" d="${ARC}"/><line class="au" x1="50" y1="-2" x2="50" y2="8"/>` : TICKS + '<line class="au" x1="50" y1="0" x2="50" y2="9"/>'}</svg><div class="cap"><i></i></div>${input}</div>${text}`;
  const inp = d.querySelector('input'), face = fader ? inp : d.querySelector('.knob');
  inp.oninput = () => change(+inp.value); face.ondblclick = () => change(auto());
  d.onpointerenter = inp.onfocus = () => hint(`${name}: ${tip}`); d.onpointerleave = inp.onblur = () => hint();
  let x, y, v; // drag up or right to raise; hold Shift for fine moves
  if (!fader) {
  face.onpointerdown = e => { e.preventDefault(); face.setPointerCapture(e.pointerId); inp.focus({ focusVisible: false }); x = e.clientX; y = e.clientY; v = get(); };
  face.onpointermove = e => { if (!face.hasPointerCapture(e.pointerId)) return; v = clamp(v + (e.clientX - x + y - e.clientY) / (e.shiftKey ? 900 : 180) * (hi - lo), lo, hi); x = e.clientX; y = e.clientY; change(Math.round(v / step) * step); };
  }
  return ctl[k] = { lo, hi, draw(v, a, text) { inp.value = v; d.querySelector('output').textContent = text; inp.setAttribute('aria-valuetext', text); d.style.setProperty('--a', (a - lo) / (hi - lo)); d.style.setProperty('--v', (v - lo) / (hi - lo)); } };
}
for (const ks of Object.values(CTL)) for (const [k, [name, tip]] of Object.entries(ks)) makeKnob(k, name, tip, LIMITS[k], {
  big: k === 'lufs', get: () => params(cur)[k], auto: () => cur.auto[k],
  change(v) {
    const delta = v - params(cur)[k]; if (Math.abs(delta) < 1e-6) return;
    if (scope === 'album') albumTweak[k] = (albumTweak[k] || 0) + delta;
    for (const t of scope === 'album' ? live() : [cur]) { t.tweak[k] = t === cur ? v - t.auto[k] : (t.tweak[k] || 0) + delta; recalc(t); }
    drawControls();
  },
});

// ---------- vocal booth ----------
let separator = false, setup = null, lifting = null, soloed = {}, albumSet = {}, tab = 'M', stemLevels = null;
const DEFAULTS = { voc: VOCAL_DEFAULT, mix: MIX_DEFAULT, fx: FX_DEFAULT }, part = (t, k) => ({ ...DEFAULTS[k], ...(t[k] || albumSet[k]) }), voc = t => part(t, 'voc');
function setPart(k, o) { // one place for booth, mixer and effects changes; follows the album/song switch
  if (!cur) return; if (scope === 'album') albumSet[k] = { ...part(cur, k), ...o };
  for (const t of scope === 'album' ? live() : [cur]) { t[k] = { ...part(t, k), ...o }; if (has(t)) recalc(t); else save(); } drawBooth();
}
const setVoc = o => setPart('voc', o);
const dB = v => pm(v) + ' dB', pct = v => Math.round(v * 100) + '%', VT = { amount: ['Mic amount', 'How strongly the mic and preamp colour the voice', pct], drive: ['Preamp drive', 'Pushes the preamp for more grit', pct], level: ['Vocal level', 'Moves the singer forward or back in the mix', dB] };
for (const k in VT) makeKnob(k, VT[k][0], VT[k][1], VOCAL_LIMITS[k], { get: () => voc(cur)[k], auto: () => VOCAL_DEFAULT[k], change: v => { if (Math.abs(v - voc(cur)[k]) > 1e-6) setVoc({ [k]: v }); } });
// Simple drawings of each mic's outline and the front of a preamp.
const METAL = '<linearGradient id="mt"><stop stop-color="#55585f"/><stop offset=".35" stop-color="#d9dbde"/><stop offset=".6" stop-color="#8d9096"/><stop offset="1" stop-color="#3b3d43"/></linearGradient><linearGradient id="dk"><stop stop-color="#17181b"/><stop offset=".35" stop-color="#5a5d64"/><stop offset="1" stop-color="#141518"/></linearGradient><pattern id="ms" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0H3M0 0V3" stroke="#1b1c1f" stroke-width="1.1"/></pattern>';
const SHAPE = { none: [0], u47: [26, 24, 26, 40, 5, 'mt'], m251: [26, 26, 26, 42, 10, 'mt'], u67: [26, 24, 20, 40, 3, 'mt'], u87: [27, 24, 21, 38, 3, 'mt'], c800g: [24, 26, 22, 38, 11, 'dk'], c414: [28, 24, 26, 26, 4, 'dk'], tlm103: [30, 24, 28, 24, 6, 'mt'], sm7b: [24, 32, 22, 30, 11, 'dk'], re20: [20, 30, 20, 40, 8, 'mt'], manley: [32, 26, 24, 38, 14, 'dk'] };
function micPic(k) {
  const [hw, hh, bw, bh, r, c] = SHAPE[k]; if (!hw) return ''; const y = 2 + hh;
  return `<svg viewBox="0 0 42 68" aria-hidden="true"><defs>${METAL}</defs><rect x="${21 - bw / 2}" y="${y}" width="${bw}" height="${Math.min(bh, 64 - y)}" rx="3" fill="url(#${c})"/><rect x="${21 - hw / 2}" y="2" width="${hw}" height="${hh}" rx="${r}" fill="url(#${c})"/><rect x="${21 - hw / 2}" y="2" width="${hw}" height="${hh}" rx="${r}" fill="url(#ms)"/><rect x="${21 - hw / 2 - 1}" y="${y - 1}" width="${hw + 2}" height="2.5" rx="1" fill="#ff6a3d"/></svg>`;
}
const FACE = { none: 0, n1073: '#3d5668', a512: '#26272b', ssl4k: '#56595f', v76: '#7c7f84', ua610: '#a9a79f', avalon: '#b4b7bb', manley: '#4b2f4f', grace: '#2f4a3c' };
const prePic = k => FACE[k] ? `<svg viewBox="0 0 42 68" aria-hidden="true"><rect x="7" y="2" width="28" height="64" rx="2.5" fill="${FACE[k]}" stroke="#090a0b"/><g fill="#1a1b1e" stroke="#d3d5d8" stroke-width="1.2"><circle cx="21" cy="18" r="8.500"/><circle cx="21" cy="40" r="6"/></g><path d="M21 18V10.500M21 40l4-4" stroke="#ff7a50" stroke-width="2" stroke-linecap="round"/><circle cx="21" cy="56" r="2.600" fill="#ff8a4a"/></svg>` : '';
for (const [id, set] of [['mic', MICS], ['pre', PREAMPS]]) {
  const ks = Object.keys(set), hop = d => setVoc({ [id]: ks[(ks.indexOf(voc(cur)[id]) + d + ks.length) % ks.length] });
  for (const k of ks) $(id).add(new Option(set[k].name, k)); $(id).onchange = e => setVoc({ [id]: e.target.value }); $(id + 'Prev').onclick = () => hop(-1); $(id + 'Next').onclick = () => hop(1);
}
$('vOn').onchange = e => setVoc({ on: e.target.checked });

// Stem mixer. Mute is part of the mix and is exported; solo is only for listening.
const setSolo = o => { soloed = o; push(); drawBooth(); }; $('solo').onchange = $('solo2').onchange = e => setSolo(e.target.checked ? { vocal: true } : {});
for (const [k, name] of Object.entries(STEMS)) {
  const strip = document.querySelector(`.strip[data-s=${k}]`), vocal = k === 'vocal';
  makeKnob('m_' + k, name, vocal ? 'The same control as Vocal level in the booth' : 'Level in the mix. 0 is the original', MIX_LIMITS, { fader: true, get: () => vocal ? voc(cur).level : part(cur, 'mix')[k], auto: () => 0, change: v => vocal ? setVoc({ level: v }) : setPart('mix', { [k]: v }) });
  strip.querySelector('.mute').onclick = () => { const m = part(cur, 'mix').mute || {}; setPart('mix', { mute: { ...m, [k]: !m[k] } }); };
  strip.querySelector('.solo').onclick = () => setSolo({ ...soloed, [k]: !soloed[k] });
  strip.querySelector('.shape').setAttribute('aria-label', `EQ and punch for ${name.toLowerCase()}`); strip.querySelector('.shape').onclick = () => { shaping = k; drawBooth(); $('shapeBack').focus(); };
}
// EQ and punch for one stem at a time.
let shaping = null; const stemKeys = Object.keys(STEMS), shapeOf = (t, s) => part(t, 'mix').shape?.[s] || {};
const setShape = o => { const m = part(cur, 'mix'); setPart('mix', { shape: { ...m.shape, [shaping]: o } }); };
const ST = { low: ['Low', 'Weight', dB], mid: ['Mid', 'Body and tone', dB], high: ['High', 'Brightness and detail', dB], punch: ['Punch', 'Right adds attack to each hit, left softens it', v => (v > 0.004 ? '+' : v < -0.004 ? '−' : '') + Math.round(Math.abs(v) * 100) + '%'] };
for (const k in ST) makeKnob('s_' + k, ST[k][0], ST[k][1], SHAPE_LIMITS[k], { get: () => shapeOf(cur, shaping)[k] || 0, auto: () => 0, change: v => setShape({ ...shapeOf(cur, shaping), [k]: v }) });
$('shapeBack').onclick = () => { shaping = null; drawBooth(); }; $('shapeFlat').onclick = () => setShape({});
for (const [id, d] of [['shapePrev', 3], ['shapeNext', 1]]) $(id).onclick = () => { shaping = stemKeys[(stemKeys.indexOf(shaping) + d) % 4]; drawBooth(); };

// ---------- clean-up ----------
const ILLS = {
  loud: ['Too loud or distorted', 'Rebuilds peaks that were chopped flat', { clip: true, crackle: 0, hiss: 0, hum: 0 }],
  vinyl: ['Vinyl record', 'Clicks, crackle and light surface noise', { clip: false, crackle: 0.65, hiss: 0.25, hum: 0 }],
  tape: ['Cassette or tape', 'Steady hiss behind the music', { clip: false, crackle: 0, hiss: 0.6, hum: 0 }],
  old: ['Old, rough recording', 'A bit of everything', { clip: true, crackle: 0.6, hiss: 0.5, hum: 0 }],
  own: ['My own settings', 'Set the controls yourself', null],
};
const CLEAN = { clip: false, crackle: 0, hiss: 0, hum: 0 }, same = (a, b) => ['clip', 'crackle', 'hiss', 'hum'].every(k => (a?.[k] || 0) == (b?.[k] || 0)), isClean = f => same(f, CLEAN);
let cleaning = null; const wish = t => t.wish || t.repair || CLEAN;
const setWish = o => { for (const t of scope === 'album' ? live() : [cur]) t.wish = { ...CLEAN, ...wish(cur), ...o }; drawFix(); };
for (const [k, [name]] of Object.entries(ILLS)) $('ill').add(new Option(name, k)); $('ill').onchange = e => { const v = ILLS[e.target.value][2]; if (v) setWish(v); else $('illHint').textContent = ILLS.own[1]; };
$('rClip').onchange = e => setWish({ clip: e.target.checked }); $('hum').onchange = e => setWish({ hum: +e.target.value });
for (const [k, name, tip] of [['crackle', 'Crackle', 'Removes clicks and pops'], ['hiss', 'Hiss', 'Removes steady background hiss. Too much can sound watery']]) makeKnob(k, name, tip, [0, 1], { get: () => wish(cur)[k], auto: () => 0, change: v => setWish({ [k]: v }) });
const needClean = () => (scope === 'album' ? live() : [cur]).filter(t => !same(t.repair, wish(cur)));
function drawFix() {
  if (!cur) return; const w = wish(cur), todo = needClean(), kind = Object.keys(ILLS).find(k => ILLS[k][2] && same(ILLS[k][2], w)) || 'own';
  $('rClip').checked = !!w.clip; $('hum').value = w.hum; for (const k of ['crackle', 'hiss']) ctl[k].draw(w[k], 0, pct(w[k])); $('ill').value = kind; $('illHint').textContent = ILLS[kind][1];
  $('clean').hidden = !!cleaning; $('clean').disabled = busy || !!lifting || !todo.length || isClean(w); $('clean').textContent = todo.length > 1 ? `Clean ${todo.length} songs` : cur.repair && !todo.length ? 'Cleaned' : 'Clean the song'; $('unclean').hidden = !!cleaning || !cur.repair;
  const r = cur.repair, none = cur.noClip && w.clip;
  $('fixText').textContent = cleaning ? `Cleaning “${cleaning.t.title}”: ${cleaning.pct}%${cleaning.of > 1 ? `, song ${cleaning.i} of ${cleaning.of}` : ''}` : none || r?.clipFound === false ? `No chopped-off peaks found in this song${r ? ', so only the other fixes were used' : ', so there was nothing to rebuild'}.` : r ? 'Cleaned. Original still plays the untouched version.' : cur.vocal ? 'Cleaning works best before splitting into stems.' : 'Clean first, then split into stems and mix.';
}
async function runClean(list, want) {
  if (cleaning || busy) return; const album = albumId; let fails = 0, why = '';
  for (const [i, t] of list.entries()) {
    const me = cleaning = { t, i: i + 1, of: list.length, pct: 0 }; drawFix(); refreshExport();
    try {
      const x = await job({ op: 'repair', id: t.id, want }, p => { me.pct = p; if (cleaning === me) drawFix(); }); if (albumId !== album) return; t.noClip = !!x.nothing;
      t.repair = x.repair || null; t.wish = null; if (x.nothing) t.wish = { ...want }; else { t.rawLufs = x.rawLufs; t.rawClipped = x.rawClipped; }
      const a = await job({ op: 'analyze', id: t.id, rate: t.rate, frames: t.frames }); if (albumId !== album) return; a.dur = t.frames / t.rate; t.a = a;
      if (t === cur && loadedId === t.id) load(t).then(ok => { if (ok && playing && cur === t) node.port.postMessage({ play: true }); });
    } catch (e) { if (albumId !== album) return; fails++; why = e.message; }
  }
  cleaning = null; retune(); drawFix(); if (fails) say(`${fails} of ${list.length} songs could not be cleaned: ${why}`, true);
}
$('clean').onclick = () => runClean(needClean(), { ...wish(cur) }); $('unclean').onclick = () => { const l = (scope === 'album' ? live() : [cur]).filter(t => t.repair); for (const t of l) t.wish = null; runClean(l, null); };

// ---------- splitting a long file ----------
let cut = null; const stamp = s => { const m = Math.floor(s / 60); return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`; }, unstamp = x => { const p = x.trim().split(':').map(Number); return p.length > 3 || p.some(n => !Number.isFinite(n) || n < 0) ? null : p.reduce((a, b) => a * 60 + b, 0); };
// A song ends where the next begins, minus the silence between them.
const endOf = i => { const s = cut.songs, stop = s[i + 1]?.start ?? cut.dur, q = cut.quiet.find(([a, b]) => b >= stop - 0.5 && a < stop - 1 && a > s[i].start + 5); return q ? Math.min(stop, q[0] + 1) : stop; };
$('splitOpen').onclick = async () => {
  const t = cur, me = cut = { t, songs: [], quiet: [], dur: t.a.dur, wave: t.a.wave }; $('pasteBox').hidden = true; $('splitText').textContent = 'Listening for where each song starts'; drawCut(); $('splitter').showModal();
  try {
    const r = await job({ op: 'detect', id: t.id }); if (cut !== me) return; Object.assign(me, r, { songs: r.starts.map((start, i) => ({ start, title: '', sure: r.sure[i] })) }); const n = me.songs.length, unsure = me.songs.filter(s => !s.sure).length;
    $('splitText').textContent = n < 2 ? 'No clear gaps found. Add song starts yourself, or paste a track list with times.' : `Found ${n} songs.${unsure ? ` Check the ${unsure === 1 ? 'one' : unsure} marked in yellow.` : ''} Drag a line to move a start, and press Play to check it.`;
  } catch (e) { if (cut === me) $('splitText').textContent = 'The songs could not be found: ' + e.message; } if (cut === me) drawCut();
};
function drawCut() {
  if (!cut) return; const s = cut.songs, text = (tag, t, c) => { const e = document.createElement(tag); e.textContent = t; if (c) e.className = c; return e; };
  $('songs').replaceChildren(...s.map((x, i) => {
    const li = document.createElement('li'), at = document.createElement('input'), name = document.createElement('input'), play = text('button', 'Play'), del = text('button', '×');
    at.value = stamp(x.start); at.setAttribute('aria-label', `Start of song ${i + 1}`); at.onchange = () => { const v = unstamp(at.value); if (v !== null && v < cut.dur) { x.start = v; x.sure = true; cut.songs.sort((a, b) => a.start - b.start); } drawCut(); };
    name.value = x.title; name.placeholder = `Track ${i + 1}`; name.setAttribute('aria-label', `Title of song ${i + 1}`); name.oninput = () => x.title = name.value;
    play.onclick = () => { if (cur === cut.t) { seek(x.start); setPlay(true); } }; del.title = 'Remove this start'; del.setAttribute('aria-label', `Remove song ${i + 1}`); del.onclick = () => { cut.songs.splice(i, 1); drawCut(); };
    li.append(text('span', i + 1, x.sure === false ? 'maybe' : ''), at, name, text('span', stamp(Math.max(0, endOf(i) - x.start))), play, del); return li;
  }));
  $('splitGo').textContent = s.length ? `Make ${s.length} ${s.length === 1 ? 'song' : 'songs'}` : 'Make songs'; $('splitGo').disabled = !s.length || !!cut.going; drawCutWave();
}
function drawCutWave() {
  if (!cut || !$('splitter').open) return; const [g, w, h] = canvas('splitWave'), W = cut.wave; let mx = 0; for (const v of W) mx = Math.max(mx, v);
  for (let x = 0; x < w; x += 2) { const y = Math.max(1, W[Math.floor(x / w * W.length)] / (mx || 1) * (h - 22)); g.fillStyle = '#7d6455'; g.fillRect(x, 20 + (h - 22 - y) / 2, 1.3, y); }
  cut.songs.forEach((s, i) => { const x = s.start / cut.dur * w; g.fillStyle = s.sure === false ? '#ffc95c' : '#ff6a1f'; g.fillRect(x, 0, 2, h); g.fillRect(x, 0, 18, 15); g.fillStyle = '#170a03'; g.fillText(i + 1, x + 4, 11); });
  if (cur === cut.t && playing) { g.fillStyle = '#fff'; g.fillRect(pos / cut.dur * w, 16, 1.5, h); }
}
$('splitWave').onpointerdown = e => {
  if (!cut?.songs.length) return; const c = $('splitWave'), box = c.getBoundingClientRect(), px = ev => ev.clientX - box.left, near = cut.songs.map(s => [Math.abs(s.start / cut.dur * box.width + (px(e) > s.start / cut.dur * box.width ? 6 : 0) - px(e)), s]).sort((a, b) => a[0] - b[0])[0]; if (near[0] > 16) return;
  c.setPointerCapture(e.pointerId); const s = near[1]; c.onpointermove = ev => { s.start = clamp(px(ev) / box.width * cut.dur, 0, cut.dur - 2); s.sure = true; drawCutWave(); }; c.onpointerup = c.onpointercancel = () => { c.onpointermove = null; cut?.songs.sort((a, b) => a.start - b.start); drawCut(); };
};
$('splitAdd').onclick = () => { const l = cut.songs, at = cur === cut.t && pos > 1 && !l.some(s => Math.abs(s.start - pos) < 2) ? pos : l.length ? (l.at(-1).start + cut.dur) / 2 : 0; l.push({ start: at, title: '', sure: true }); l.sort((a, b) => a.start - b.start); drawCut(); };
$('splitPaste').onclick = () => { $('pasteBox').hidden = !$('pasteBox').hidden; if (!$('pasteBox').hidden) $('pasteText').focus(); };
$('pasteUse').onclick = () => {
  const rows = $('pasteText').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const m = /(?:^|[\s([])(\d{1,2}(?::\d{2}){1,2})(?=$|[\s)\].,-])/.exec(l), title = (m ? l.replace(m[1], '') : l).replace(/[([]\s*[)\]]/g, '').replace(/^\s*\d{1,2}[.)]\s+/, '').replace(/^[\s\-–—.|:]+|[\s\-–—|:]+$/g, ''); return { time: m ? unstamp(m[1]) : null, title }; }); if (!rows.length) return;
  const timed = rows.every(r => r.time !== null) && rows.every((r, i) => !i || r.time > rows[i - 1].time) && rows.at(-1).time < cut.dur; // without times, names fill the songs already found
  if (timed) cut.songs = rows.map(r => ({ start: r.time, title: r.title, sure: true })); else rows.forEach((r, i) => { if (cut.songs[i]) cut.songs[i].title = r.title; });
  $('splitText').textContent = timed ? `Using ${rows.length} songs from your list.` : rows.length === cut.songs.length ? 'Names added.' : `Your list has ${rows.length} names, but there are ${cut.songs.length} songs here. Check that they line up.`; $('pasteBox').hidden = true; drawCut();
};
$('splitCancel').onclick = () => $('splitter').close(); $('splitter').onclose = () => { if (cut && !cut.going) { if (playing) setPlay(false); cut = null; } }; $('splitter').oncancel = e => { if (cut?.going) e.preventDefault(); };
$('splitGo').onclick = async () => {
  const me = cut; me.going = true; $('splitCancel').disabled = true; setPlay(false); drawCut(); const t = me.t, base = $('album').value.trim() || 'My album';
  try {
    $('splitText').textContent = 'Cutting and studying each song: 0%';
    const r = await job({ op: 'split', id: t.id, name: `${base} (songs)`, songs: me.songs.map((s, i) => ({ start: s.start, end: endOf(i), title: s.title.trim() })), settings: { style, preset, albumTweak, albumSet, track: { tweak: t.tweak, voc: t.voc, mix: t.mix, fx: t.fx } } }, p => $('splitText').textContent = `Cutting and studying each song: ${p}%`);
    cut = null; $('splitter').close(); await goHome(); await openAlbum(r.album);
  } catch (e) { me.going = false; $('splitText').textContent = 'The split did not finish: ' + e.message; drawCut(); } $('splitCancel').disabled = false;
};

const FT = { deess: ['De-esser', 'Softens sharp S sounds', pct], comp: ['Compress', 'Evens out quiet and loud words', pct], verb: ['Reverb', 'Places the singer in a space', pct], size: ['Room size', 'From a small booth to a large hall', pct], echo: ['Echo', 'Repeats that bounce left and right', pct], time: ['Echo time', 'The gap between repeats', v => Math.round(v) + ' ms'], dbl: ['Doubler', 'Adds two slightly detuned copies, left and right', pct], body: ['Body', 'Thickens the chest of the voice for more punch', pct] };
const kindOf = f => FX_KINDS[f.kind] || FX_KINDS.natural;
for (const k in FT) makeKnob(k, FT[k][0], FT[k][1], FX_LIMITS[k], { get: () => part(cur, 'fx')[k], auto: () => kindOf(part(cur, 'fx'))[k] ?? 0, change: v => { if (Math.abs(v - part(cur, 'fx')[k]) > 1e-6) setPart('fx', { [k]: v, on: true }); } });
const setKind = kind => { const { name, hint, ...v } = FX_KINDS[kind]; setPart('fx', { dbl: 0, body: 0, ...v, kind, on: true }); }, kinds = Object.keys(FX_KINDS), hopKind = d => setKind(kinds[(kinds.indexOf(part(cur, 'fx').kind) + d + kinds.length) % kinds.length]);
for (const k of kinds) $('kind').add(new Option(FX_KINDS[k].name, k)); $('kind').onchange = e => setKind(e.target.value); $('kindPrev').onclick = () => hopKind(-1); $('kindNext').onclick = () => hopKind(1);
$('fOn').onchange = e => setPart('fx', { on: e.target.checked });

const PITCH = { X: ['Mix the band yourself', 'AI splits each finished song into vocals, drums, bass and everything else, with a fader for each.'], V: ['Put the singer on a different mic', 'AI lifts the voice out of the finished song so it can go through a classic mic and preamp.'], F: ['Give the vocal its own effects', 'AI lifts the voice out of the finished song so reverb, echo and polish touch only the singer.'] };
const ready = t => tab === 'X' ? !!t.stems : !!t.vocal;
for (const b of $('tabs').children) b.onclick = () => { tab = b.dataset.tab; drawBooth(); };
function drawBooth() {
  for (const b of $('tabs').children) b.setAttribute('aria-pressed', b.dataset.tab === tab);
  $('lower').hidden = tab !== 'M'; $('fix').hidden = tab !== 'R'; $('booth').hidden = tab === 'M' || tab === 'R'; if (!cur) return; $('splitOpen').hidden = cur.a.dur < 480; $('decksOpen').hidden = !cur.vocal; if (tab === 'R') return drawFix();
  const v = voc(cur), m = part(cur, 'mix'), f = part(cur, 'fx'), ok = ready(cur), any = Object.values(soloed).some(Boolean);
  $('lift').hidden = ok; $('vox').hidden = !ok || tab !== 'V'; $('mixer').hidden = !ok || tab !== 'X' || !!shaping; $('shaper').hidden = !ok || tab !== 'X' || !shaping; $('fxp').hidden = !ok || tab !== 'F'; $('vox').classList.toggle('off', !v.on); $('fxp').classList.toggle('off', !f.on);
  if (!ok && tab !== 'M') {
    const n = scope === 'album' ? live().filter(t => !ready(t)).length : 1, [head, text] = PITCH[tab], split = tab === 'X';
    $('liftHead').textContent = head; $('liftGo').hidden = !!lifting || !separator && !!setup?.text; $('liftGo').textContent = !separator ? setup?.error ? 'Try again' : 'Set it up' : n > 1 ? (split ? `Split ${n} songs` : `Lift ${n} vocals`) : split ? 'Split the song' : 'Lift the vocal';
    $('liftText').textContent = lifting ? `Working on “${lifting.t.title}”: ${lifting.pct}%${lifting.of > 1 ? `, song ${lifting.i} of ${lifting.of}` : ''}. You can keep working.` : separator ? `${text} You do this once per song, and everything stays on your computer.` : setup?.text ? `${setup.text}. You can keep working, but leave RePressed open.` : setup?.error ? `That did not work: ${setup.error}.` : 'Lifting vocals and the turntables need a one-time download: about 2 GB, or around 6 GB with an NVIDIA graphics card. After that, everything happens on your computer.';
  }
  $('decksOpen').classList.toggle('hot', !!soloed.vocal);
  $('vOn').checked = v.on; $('fOn').checked = f.on; $('solo').checked = $('solo2').checked = !!soloed.vocal;
  for (const [id, set, pic] of [['mic', MICS, micPic], ['pre', PREAMPS, prePic]]) { const k = set[v[id]] ? v[id] : 'none'; $(id).value = k; $(id + 'Hint').textContent = set[k].hint; if ($(id + 'Pic').dataset.k !== k) { $(id + 'Pic').dataset.k = k; $(id + 'Pic').innerHTML = pic(k); } }
  for (const k in VT) ctl[k].draw(v[k], VOCAL_DEFAULT[k], VT[k][2](v[k]));
  for (const k in STEMS) {
    const x = k === 'vocal' ? v.level : m[k], s = document.querySelector(`.strip[data-s=${k}]`), mute = !!m.mute?.[k]; ctl['m_' + k].draw(x, 0, dB(x));
    s.querySelector('.mute').setAttribute('aria-pressed', mute); s.querySelector('.solo').setAttribute('aria-pressed', !!soloed[k]); s.classList.toggle('silent', mute || any && !soloed[k]); s.querySelector('.shape').classList.toggle('set', Object.values(m.shape?.[k] || {}).some(x => Math.abs(x) > 1e-4));
  }
  if (shaping) { $('shapeName').textContent = STEMS[shaping]; for (const k in ST) { const x = shapeOf(cur, shaping)[k] || 0; ctl['s_' + k].draw(x, 0, ST[k][2](x)); } }
  $('kind').value = FX_KINDS[f.kind] ? f.kind : 'natural'; $('kindHint').textContent = kindOf(f).hint; for (const k in FT) ctl[k].draw(f[k], kindOf(f)[k] ?? 0, FT[k][2](f[k]));
}
$('liftGo').onclick = async () => {
  if (!separator) { setup = { text: 'Starting' }; drawBooth(); fetch('/api/separator', { method: 'POST' }).catch(() => { setup = { error: 'RePressed is not running' }; drawBooth(); }); return; }
  if (lifting || !cur) return; const album = albumId, first = cur, all = tab === 'X', from = tab, list = (scope === 'album' ? [first, ...live().filter(t => t !== first)] : [first]).filter(t => !ready(t)); let fails = 0, why = '';
  for (const [i, t] of list.entries()) {
    const me = lifting = { t, i: i + 1, of: list.length, pct: 0 }; drawBooth();
    try {
      await job({ op: 'separate', id: t.id, all }, p => { me.pct = p; if (lifting === me) drawBooth(); }); if (albumId !== album) return;
      t.vocal = true; if (all) t.stems = true;
      if (!t.voc) t.voc = { ...voc(t), on: albumSet.voc ? voc(t).on : from === 'V' }; if (from === 'F' && !t.fx) t.fx = { ...part(t, 'fx'), on: true };
      recalc(t, 0); if (t === cur && loadedId === t.id) load(t).then(ok => { if (ok && playing && cur === t) node.port.postMessage({ play: true }); });
    } catch (e) { fails++; why = e.message; if (albumId !== album) return; }
  }
  lifting = null; drawBooth(); if (fails) say(`${fails} of ${list.length} songs could not be separated: ${why}`, true);
};

// ---------- turntables ----------
const decks = createDecks({ $, knob: makeKnob, ctl, ask, songs: live, album: () => albumId, kit: () => deckKit, keepKit: k => { deckKit = k; save(); flush(); }, onClose() { for (const q of ['header', '#desk']) document.querySelector(q).inert = false; $('decksOpen').focus(); } });
$('decksOpen').onclick = async () => { setPlay(false); for (const q of ['header', '#desk']) document.querySelector(q).inert = true; await flush(); decks.start(cur, pos); };

// ---------- presets ----------
let mine = [], preset = null; // preset: id of the chosen custom preset, if any
function drawPresets() {
  const grp = (label, opts) => { const g = document.createElement('optgroup'); g.label = label; g.append(...opts); return g; };
  $('style').replaceChildren(grp('Built in', Object.entries(STYLES).map(([k, s]) => new Option(`${s.name}: ${s.hint.toLowerCase()}`, k))));
  if (mine.length) $('style').append(grp('My presets', mine.map(p => new Option(p.name, 'mine:' + p.id))));
}
function setStyle(v) {
  if (busy) return drawControls();
  const p = v.startsWith('mine:') && mine.find(p => 'mine:' + p.id === v);
  if (p) { preset = p.id; style = p.style; albumTweak = { ...p.tweak }; for (const k in DEFAULTS) if (p[k]) albumSet[k] = { ...p[k] }; for (const t of live()) { t.tweak = { ...p.tweak }; for (const k in DEFAULTS) if (p[k]) t[k] = { ...p[k] }; } }
  else { if (preset) { albumTweak = {}; for (const t of live()) t.tweak = {}; } preset = null; style = v; }
  retune();
}
const hop = d => { const a = [...$('style').options].map(o => o.value); setStyle(a[(a.indexOf($('style').value) + d + a.length) % a.length]); };
$('style').onchange = e => setStyle(e.target.value); $('prev').onclick = () => hop(-1); $('next').onclick = () => hop(1);
const storePresets = async () => { const r = await fetch('/api/presets', { method: 'PUT', body: JSON.stringify(mine) }).catch(() => null); if (!r?.ok) say('The preset could not be saved.', true); drawPresets(); drawControls(); };
$('keep').onclick = async () => {
  const name = await ask('Save preset', 'Keeps this style and your knob changes for any album.', 'Save', mine.find(p => p.id === preset)?.name || ''); if (!name || !cur) return;
  const same = mine.find(p => p.name.toLowerCase() === name.toLowerCase()), p = { id: same?.id || crypto.randomUUID(), name, style, tweak: { ...cur.tweak }, ...(cur.vocal && { voc: { ...voc(cur) }, fx: { ...part(cur, 'fx') } }), ...(cur.stems && { mix: { ...part(cur, 'mix') } }) };
  mine = [...mine.filter(x => x !== same), p].sort((a, b) => a.name.localeCompare(b.name)); preset = p.id; await storePresets(); save();
};
$('forget').onclick = async () => { const p = mine.find(p => p.id === preset); if (!p || !(await ask(`Delete “${p.name}”?`, 'Albums that use it keep their sound.', 'Delete'))) return; mine = mine.filter(x => x !== p); preset = null; await storePresets(); save(); };

// A small dialog: resolves to the typed name, true, or null when cancelled.
function ask(title, text, ok, name) {
  const d = $('ask'); $('askTitle').textContent = title; $('askText').textContent = text; $('askOk').textContent = ok; $('askName').hidden = name === undefined; $('askName').required = name !== undefined; $('askName').value = name ?? ''; d.returnValue = '';
  d.showModal(); return new Promise(done => { d.onclose = () => done(d.returnValue !== 'ok' ? null : name === undefined ? true : $('askName').value.trim() || null); });
}
$('askName').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('askOk').click(); } }; // plain Enter would press Cancel, the first button

// ---------- saving ----------
let albumId = null, saveTimer = null, deckKit = {}; // hooks and beat grids, kept with the album
const snapshot = () => JSON.stringify({ v: 1, deckKit, name: $('album').value.trim() || 'My album', style, preset, albumTweak, albumSet, tracks: live().map(t => ({ id: t.id, tweak: t.tweak, voc: t.voc, mix: t.mix, fx: t.fx, res: t.ready ? t.res : null })) });
function save() { if (!albumId || busy) return; $('saved').textContent = 'Saving'; clearTimeout(saveTimer); saveTimer = setTimeout(flush, 500); }
async function flush() {
  clearTimeout(saveTimer); if (!saveTimer || !albumId) return; saveTimer = null; const id = albumId;
  const r = await fetch(`/api/albums/${id}`, { method: 'PUT', body: snapshot(), keepalive: true }).catch(() => null);
  if (id === albumId && !saveTimer) $('saved').textContent = r?.ok ? 'Saved' : 'Not saved';
}
addEventListener('pagehide', flush); $('album').oninput = save;

function showDesk(on) { $('work').inert = !cur; $('empty').hidden = on; for (const id of ['desk', 'album', 'exportbox', 'home']) $(id).hidden = !on; }
async function goHome() {
  await flush(); setPlay(false); node?.port.postMessage({ unload: true }); for (const t of tracks) { clearTimeout(t.timer); t.ver = -1; } queue.length = 0;
  tracks = []; cur = null; loadedId = null; loadTrack = null; loadSeq++; albumId = null; deckKit = {}; albumTweak = {}; albumSet = {}; lifting = null; soloed = {}; shaping = null; cleaning = null; tab = 'M'; preset = null; style = 'balanced'; pos = 0; scope = 'album'; compare = 'mast'; $('album').value = ''; $('saved').textContent = ''; $('cover').dataset.id = '';
  history.replaceState(null, '', location.pathname); say(''); showDesk(false); await drawShelf();
}
$('home').onclick = () => { if (!busy) goHome(); };
async function drawShelf() {
  const r = await fetch('/api/albums').catch(() => null), list = r?.ok ? await r.json() : []; $('recent').hidden = !list.length;
  $('shelf').replaceChildren(...list.map(a => {
    const li = document.createElement('li'), b = document.createElement('button'), x = document.createElement('button'), txt = document.createElement('span'), n = document.createElement('b'), m = document.createElement('small'), art = document.createElement(a.cover ? 'img' : 'span');
    art.className = a.cover ? 'art' : 'disc'; if (a.cover) { art.alt = ''; art.src = `/api/cover/${a.cover}`; }
    n.textContent = a.name; m.textContent = [a.artist, `${a.songs} ${a.songs === 1 ? 'song' : 'songs'}`].filter(Boolean).join(', '); txt.append(n, m);
    b.className = 'open'; b.append(art, txt); b.onclick = () => openAlbum(a.id);
    x.className = 'del'; x.textContent = '×'; x.title = 'Remove'; x.setAttribute('aria-label', `Remove ${a.name}`);
    x.onclick = async () => { if (await ask(`Remove “${a.name}”?`, 'Deletes the saved settings and RePressed’s copy of the songs. Your original files and exports stay.', 'Remove')) { await fetch(`/api/albums/${a.id}`, { method: 'DELETE' }); drawShelf(); } };
    li.append(b, x); return li;
  }));
}
async function openAlbum(id) {
  if (busy) return; busy = true;
  try {
    const r = await fetch(`/api/albums/${id}`), s = await r.json(); if (!r.ok) throw new Error(s.error);
    const by = new Map(s.songs.map(m => [m.id, m]));
    albumId = id; deckKit = s.deckKit || {}; style = STYLES[s.style] ? s.style : 'balanced'; preset = mine.some(p => p.id === s.preset) ? s.preset : null; albumTweak = s.albumTweak || {}; albumSet = s.albumSet || (s.albumVoc ? { voc: s.albumVoc } : {}); lifting = null; $('album').value = s.name;
    tracks = s.tracks.filter(t => by.get(t.id)?.a).map(t => { const m = by.get(t.id); m.a.dur = m.frames / m.rate; return { ...m, ...titled(m), tweak: t.tweak || {}, voc: t.voc, mix: t.mix, fx: t.fx, state: '', res: s.v === 1 ? t.res : null }; });
    if (!tracks.length) throw new Error('its songs are missing');
    autoAlbum(tracks.map(t => t.a), style).forEach((p, i) => { const t = tracks[i]; t.auto = p; if (t.res) { t.mk = t.res.makeup; t.lastLufs = params(t).lufs; t.ready = true; } });
    busy = false; history.replaceState(null, '', '#' + id); cur = tracks[0]; showDesk(true); $('saved').textContent = 'Saved'; drawAll(); refreshExport(); for (const t of tracks) if (!t.ready) recalc(t, 0);
  } catch (e) { busy = false; await goHome(); say('That album could not be opened: ' + e.message, true); }
}

function drawControls() {
  if (!cur?.auto) return; const p = params(cur);
  for (const k of KEYS) ctl[k].draw(p[k], cur.auto[k], show(k, p[k]));
  drawBooth();
  $('style').value = preset ? 'mine:' + preset : style; $('forget').hidden = !preset;
  $('sAlbum').setAttribute('aria-pressed', scope === 'album'); $('sTrack').setAttribute('aria-pressed', scope === 'track');
  document.body.dataset.compare = compare;
  $('orig').setAttribute('aria-pressed', compare === 'orig'); $('mast').setAttribute('aria-pressed', compare === 'mast');
}
function drawNote() {
  const t = cur, n = []; if (!t?.a) return;
  if (t.a.dur > 1200) n.push('This looks like a whole album in one file. Use “Split into songs” on the left so each song gets its own master.');
  if (t.a.clipped > 20 && !t.repair && !t.noClip) n.push('This recording hits full scale. “Fix clipping” under Clean up can rebuild peaks that were chopped off.');
  if (t.a.plr < 8) n.push('This song is already heavily limited, probably from an earlier master, so expect a subtle change.');
  if (t.lossy) n.push(`The source is ${t.codec.toUpperCase()}, a lossy format. A FLAC, WAV or ALAC source will sound better.`);
  if (t.ready && t.res.limited > 0.25) n.push('The limiter is working hard. Lower the loudness for more punch.');
  if (t.ready && t.a.lufs > -69 && Math.abs(t.res.lufs - params(t).lufs) > 0.6) n.push('This song cannot reach that loudness cleanly.');
  $('note').textContent = n.join(' ');
}
function drawAll() {
  drawList(); drawControls(); drawNote(); if (!cur) return;
  $('title').textContent = cur.title + (cur.tags.artist ? ` · ${cur.tags.artist}` : ''); $('info').textContent = `${cur.codec.replace(/^pcm_.*/, 'wav').toUpperCase()} ${cur.bits && !cur.lossy ? cur.bits + '-bit ' : ''}${cur.rate / 1000} kHz`;
  if ($('cover').dataset.id !== cur.id) { // the record shows when a song has no artwork
    const box = $('cover'), id = box.dataset.id = cur.id; box.className = 'disc'; box.replaceChildren();
    if (cur.cover) { const im = new Image(); im.alt = ''; im.onload = () => { if (box.dataset.id === id) { box.className = 'art'; box.replaceChildren(im); } }; im.src = `/api/cover/${id}`; }
  }
  $('wave').setAttribute('aria-valuemax', Math.round(cur.a.dur));
}
function canvas(id) { const c = $(id), r = devicePixelRatio, w = c.clientWidth, h = c.clientHeight; if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); } const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); g.font = '11px sans-serif'; return [g, w, h]; }
let bins, caps = [], levels = [-60, -60], holds = [-60, -60], squeeze = 0, stemShown = [];
// Orange means mastered. The original plays in grey, so a glance tells you which one you hear.
function frame() {
  requestAnimationFrame(frame); if (cut && playing) drawCutWave(); if (!cur?.a || $('desk').hidden || decks.open) return;
  const on = compare === 'mast', ramp = (g, h) => { const r = g.createLinearGradient(0, h, 0, 0); (on ? ['#b93a06', '#ff6a1f', '#ffc07a'] : ['#4b453f', '#857b71', '#c4bab0']).forEach((c, i) => r.addColorStop(i / 2, c)); return r; };
  let [g, w, h] = canvas('wave'); const W = cur.a.wave, at = pos / cur.a.dur * w; let mx = 0; for (const v of W) if (v > mx) mx = v;
  const lit = ramp(g, h);
  for (let x = 0; x < w; x += 4) { let v = 0; for (let i = Math.floor(x / w * W.length), e = Math.max(i + 1, Math.floor((x + 4) / w * W.length)); i < e && i < W.length; i++) v = Math.max(v, W[i]); const y = Math.max(2, v / (mx || 1) * h * 0.96); g.fillStyle = x < at ? lit : '#453d36'; g.beginPath(); g.roundRect(x, (h - y) / 2, 2.6, y, 1.3); g.fill(); }
  g.fillStyle = '#fff'; g.fillRect(Math.min(at, w - 2), 0, 2, h);
  $('time').textContent = `${clock(pos)} / ${clock(cur.a.dur)}`; $('wave').setAttribute('aria-valuenow', Math.round(pos)); $('wave').setAttribute('aria-valuetext', clock(pos));

  [g, w, h] = canvas('spec'); const B = h - 18, fx = f => Math.log(f / 25) / Math.log(20000 / 25) * w, xf = x => 25 * (20000 / 25) ** (x / w), ey = d => B / 2 - d / 14 * B;
  g.lineWidth = 1; g.fillStyle = '#9a8f84'; g.strokeStyle = 'rgba(255,255,255,.06)';
  for (const [f, s] of [[50, '50'], [100, '100'], [200, '200'], [500, '500'], [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k']]) { const x = Math.round(fx(f)) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, B); g.stroke(); g.fillText(s, x - 8, h - 3); }
  for (const d of [-4, 0, 4]) { const y = Math.round(ey(d)) + 0.5; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  const step = 9, n = Math.floor(w / step); if (an && playing) { bins ??= new Float32Array(an.frequencyBinCount); an.getFloatFrequencyData(bins); }
  const hz = an ? ctx.sampleRate / an.fftSize : 1; g.fillStyle = ramp(g, B);
  for (let b = 0; b < n; b++) {
    const x = b * step; let v = 0;
    if (an && playing) { const i0 = Math.max(1, Math.floor(xf(x) / hz)), i1 = Math.max(i0, Math.floor(xf(x + step) / hz)); let m = -200; for (let i = i0; i <= i1 && i < bins.length; i++) m = Math.max(m, bins[i]); v = clamp((m + 96 + 3 * Math.log2(xf(x) / 1000)) / 84, 0, 1); }
    caps[b] = Math.max(v, (caps[b] || 0) - 0.006); const y = Math.max(2, v * B);
    g.globalAlpha = 0.85; g.beginPath(); g.roundRect(x, B - y, step - 3, y, [2, 2, 0, 0]); g.fill();
    if (caps[b] > 0.02) { g.globalAlpha = 1; g.fillRect(x, B - caps[b] * B - 3, step - 3, 2); }
  }
  g.globalAlpha = 1;
  if (cur.auto) {
    const p = params(cur), ks = EQ.map(e => coefs(e.type, e.f, cur.rate, e.q, p[e.key])); g.beginPath(); for (let x = 0; x <= w; x += 3) g.lineTo(x, ey(ks.reduce((s, k) => s + responseDb(k, Math.min(xf(x), cur.rate * 0.49), cur.rate), 0)));
    g.lineJoin = 'round'; g.strokeStyle = 'rgba(13,12,11,.75)'; g.lineWidth = 7; g.stroke(); g.strokeStyle = on ? '#fff3e6' : '#7a7068'; g.lineWidth = 2.5; g.stroke();
  }
  g.fillStyle = '#c9beb3'; for (const d of [-4, 0, 4]) g.fillText((d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d) + ' dB', 3, ey(d) - 4);

  const hue = d => !on ? '#a89d92' : d > -3 ? '#ffe0b8' : d > -12 ? '#ff8a5a' : '#ff5a33', off = '#3a3c42';
  [g, w, h] = canvas('led'); const rows = 27, seg = (h - 4) / rows, y = d => 2 + -d / 36 * (h - 4); g.font = '10px sans-serif'; g.textAlign = 'center'; g.fillStyle = '#9b9da3';
  for (const d of [0, -6, -12, -18, -24, -30]) g.fillText(d ? '−' + -d : '0', w / 2, y(d) + 7);
  for (const c of [0, 1]) {
    levels[c] = Math.max(playing && lr ? lr[c] : -60, levels[c] - 0.7); holds[c] = Math.max(levels[c], holds[c] - 0.15); const x = c ? w - 16 : 2;
    g.shadowColor = '#ff4a1a';
    for (let k = 0; k < rows; k++) { const d = -k * 36 / rows, lit = d <= levels[c] || Math.abs(d - holds[c]) < 0.67; g.shadowBlur = lit && on ? 5 : 0; g.fillStyle = lit ? hue(d) : off; g.fillRect(x, 2 + k * seg, 14, seg - 1.8); }
    g.shadowBlur = 0;
  }
  if (!$('mixer').hidden) document.querySelectorAll('.strip').forEach((el, i) => {
    const c = el.querySelector('canvas'); c.id ||= 'st' + i; stemShown[i] = Math.max(playing && on && stemLevels ? stemLevels[i] : -60, (stemShown[i] ?? -60) - 0.8); [g, w, h] = canvas(c.id);
    for (let k = 0; k < 28; k++) { const d = -k * 42 / 28; g.fillStyle = d <= stemShown[i] ? hue(d) : off; g.fillRect(1, k * h / 28, 10, h / 28 - 1.6); }
  });
  [g, w, h] = canvas('gr'); squeeze += ((playing && on ? comp : 0) - squeeze) * 0.25; g.shadowColor = '#ff4a1a'; // fills downward as compression increases, 0 to 8 dB
  for (let k = 0; k < 20; k++) { const lit = squeeze > k * 0.4 + 0.1; g.shadowBlur = lit ? 5 : 0; g.fillStyle = lit ? '#ff6a40' : off; g.fillRect(2, k * h / 20, 8, h / 20 - 1.8); } g.shadowBlur = 0;
}
requestAnimationFrame(frame);

// ---------- export ----------
$('export').onclick = async () => {
  const l = live(), fmt = $('format').value; busy = true; $('home').disabled = $('export').disabled = true; $('work').inert = true; $('add').disabled = true; let n = 0, fails = 0;
  try {
    const part = new Map(), prog = () => say(`Exporting: ${n} of ${l.length} done (${Math.floor([...part.values()].reduce((a, b) => a + b, 0) / l.length)}%)`); prog();
    const r = await fetch(`/api/exports?album=${encodeURIComponent($('album').value || 'My album')}&format=${fmt}`, { method: 'POST' }), x = await r.json(); if (!r.ok) throw new Error(x.error);
    await Promise.all(l.map((t, i) => job({ op: 'export', id: t.id, rate: t.rate, frames: t.frames, cal: t.a.cal, params: params(t), makeup: t.mk, exp: x.id, bits: x.bits, n: i + 1 }, pct => { part.set(t, pct); prog(); })
      .then(() => { t.state = 'Exported'; }, e => { fails++; t.bad = true; t.state = 'Export failed: ' + e.message; }).then(() => { n++; part.set(t, 100); prog(); drawList(); })));
    say(fails ? `${fails} of ${l.length} songs failed to export. The rest are in ${x.dir}` : `Saved ${l.length} ${l.length === 1 ? 'song' : 'songs'} to ${x.dir}`, fails);
  } catch (e) { say('Export failed: ' + e.message, true); }
  busy = false; $('home').disabled = $('export').disabled = false; $('work').inert = false; $('add').disabled = false;
};

// ---------- controls ----------
$('play').onclick = () => setPlay(!playing);
const setCompare = c => { compare = c; push(); drawControls(); }; $('orig').onclick = () => setCompare('orig'); $('mast').onclick = () => setCompare('mast'); $('match').onchange = push;
$('sAlbum').onclick = () => { scope = 'album'; drawControls(); }; $('sTrack').onclick = () => { scope = 'track'; drawControls(); };
$('reset').onclick = () => { if (scope === 'album') preset = null; if (scope === 'album') { albumTweak = {}; albumSet = {}; } for (const t of scope === 'album' ? live() : [cur]) { t.tweak = {}; for (const k in DEFAULTS) t[k] = { ...DEFAULTS[k], ...(k !== 'mix' && { on: part(t, k).on }) }; recalc(t, 0); } drawControls(); };
$('wave').onpointerdown = e => { if (!cur) return; const go = v => seek((v.clientX - $('wave').getBoundingClientRect().left) / $('wave').clientWidth * cur.a.dur); go(e); $('wave').setPointerCapture(e.pointerId); $('wave').onpointermove = go; $('wave').onpointerup = $('wave').onpointercancel = () => $('wave').onpointermove = null; };
$('wave').onkeydown = e => { const d = { ArrowLeft: -5, ArrowRight: 5 }[e.key]; if (d && cur) { seek(pos + d); e.preventDefault(); } };
addEventListener('keydown', e => { if (e.code === 'Space' && cur && !decks.open && !/INPUT|SELECT|BUTTON/.test(e.target.tagName)) { e.preventDefault(); setPlay(!playing); } });
$('pickdir').onclick = () => $('dir').click(); $('pickfiles').onclick = $('add').onclick = () => $('files').click();
for (const id of ['dir', 'files']) $(id).onchange = e => { const f = [...e.target.files]; e.target.value = ''; add(f, f[0]?.webkitRelativePath?.split('/')[0]); };
let depth = 0; addEventListener('dragenter', () => { depth++; document.body.classList.add('over'); }); addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; document.body.classList.remove('over'); } });
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', async e => { e.preventDefault(); depth = 0; document.body.classList.remove('over'); const [f, n] = await entries(e.dataTransfer.items); add(f, n); });

// ---------- start ----------
{ const r = await fetch('/api/presets').catch(() => null); mine = r?.ok ? await r.json() : []; drawPresets(); if (location.hash.length > 1) await openAlbum(location.hash.slice(1)); else await drawShelf(); }
