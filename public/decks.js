// The turntables: two decks, a scratch mixer, pads, paddles, recorded moves and the phone.
import { SCRATCHES, KIT, CHANNEL, onsets, tempo, beatGrid } from './deck.js'; import { clamp } from './dsp.js'; import { handle, press, TURN } from './platter.js';
const PARTS = { vocal: 'Vocals', beat: 'Beat, no vocals', drums: 'Drums', bass: 'Bass', full: 'Whole song' }, SKEYS = Object.keys(SCRATCHES), SIDE = ['Left', 'Right'], LONGEST = 360, PIECE = 1 << 18;
const FX = { echo: ['Echo', 'Z'], flanger: ['Flanger', 'X'], stutter: ['Stutter', 'C'], brake: ['Brake', 'V'] }, EQS = { trim: ['Trim', [-12, 12]], high: ['High', [-12, 6]], mid: ['Mid', [-12, 6]], low: ['Low', [-12, 6]], filter: ['Filter', [-1, 1]] };
const pm = (v, n = 1) => (v > 0.04 ? '+' : v < -0.04 ? '−' : '') + Math.abs(v).toFixed(n), clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function createDecks({ $, knob, ctl, ask, songs, album, kit, keepKit, onClose }) {
  const root = $('decks'), deckHtml = d => `<section class="deck" data-d="${d}" aria-label="${SIDE[d]} deck">
    <div class="load"><select id="src${d}" aria-label="${SIDE[d]} record"></select><span id="tm${d}" class="tm"></span><button id="line${d}" title="Same place and speed as the other deck">Line up</button></div>
    <canvas id="over${d}" class="over" aria-hidden="true"></canvas>
    <div class="plinth"><div class="well" id="well${d}"><div class="platter" id="plat${d}"></div><div class="vinyl"><div class="face" id="face${d}"><i></i><b>RE<br>PRESSED</b></div><div class="shine"></div></div>
      <svg class="arm" viewBox="0 0 150 100" aria-hidden="true"><circle cx="124" cy="16" r="11" fill="#1b1917" stroke="#4a433c"/><circle cx="124" cy="16" r="7" fill="#35312d" stroke="#0b0a09"/><g id="arm${d}"><path d="M124 4V30C124 52 128 60 121 84" fill="none" stroke="#050505" stroke-width="3.4" stroke-linecap="round" opacity=".5" transform="translate(1 1.5)"/><path d="M124 4V30C124 52 128 60 121 84" fill="none" stroke="#c9ccd1" stroke-width="2" stroke-linecap="round"/><rect x="120" y="0" width="8" height="7" rx="1.5" fill="#8d9096"/><path d="M118.500 82l6 1.200-1.600 14-5.400-1z" fill="#16130f" stroke="#ff6a1f" stroke-width=".8"/></g></svg>
      <div class="hand" id="hand${d}" role="img" aria-label="${SIDE[d]} record. Drag to scratch, tap for a stab."></div></div>
      <div class="keys"><button id="go${d}" class="start" aria-pressed="false">Start<br>Stop</button><div class="seg"><button id="r33${d}" aria-pressed="true">33</button><button id="r45${d}" aria-pressed="false">45</button></div></div>
      <div class="pitch"><output id="pv${d}">0.0%</output><input type="range" id="pitch${d}" min="-8" max="8" step="0.1" value="0" aria-label="${SIDE[d]} pitch" title="Double-click for normal speed"><span>Pitch</span></div><div class="looping" id="looping${d}" hidden><b></b><span></span></div><p class="busy" id="busy${d}" role="status"></p></div>
    <div class="under" id="under${d}"></div></section>`;
  root.innerHTML = `<header><h1>Turntables</h1><button id="dBoth" class="primary">Play both</button><label class="bpm">Tempo <input id="dBpm" type="number" min="40" max="220" step="0.1"></label><span id="dSay" role="status"></span><button id="dFree" title="Lets go of both records and turns off every effect">Unstick</button><button id="dPhone">Use your phone</button><button id="dClose">Close</button></header>
    <canvas id="dWave" aria-hidden="true"></canvas>
    <div id="dMain">${deckHtml(0)}<section id="dMix" aria-label="Mixer"><div class="chs">${[0, 1].map(d => `<div class="chan">${Object.keys(EQS).map(k => `<div class="ctl" data-k="d${d}_${k}"></div>`).join('')}</div>`).join('<div class="meters"><canvas id="dMeter" role="img" aria-label="Channel levels"></canvas></div>')}</div>
      <div class="ups">${[0, 1].map(d => `<input type="range" class="up" id="up${d}" min="0" max="1" step="0.01" value="1" aria-label="${SIDE[d]} volume">`).join('<div class="curve"><button id="dSharp" title="Sharp opens fully at the very edge, for cuts. Smooth blends.">Sharp</button><button id="dSwap" aria-pressed="false" title="Flips the crossfader direction">Reverse</button></div>')}</div>
      <div class="cross"><span>Left</span><input type="range" id="dX" min="0" max="1" step="0.005" value="0.5" aria-label="Crossfader"><span>Right</span></div></section>${deckHtml(1)}</div>
    <footer><button id="tRec">Record moves</button><button id="tPlay">Play back</button><button id="tLayer">Add a layer</button><button id="tUndo">Undo layer</button><span id="tTime"></span><select id="tList" aria-label="Recorded moves"></select><button id="tDel">Delete</button><button id="tSave">Save as FLAC</button></footer>`;
  $('under0').innerHTML = `<div class="bar"><div class="seg" role="group" aria-label="Pads">${[['scratch', 'Scratches'], ['drum', 'Drums'], ['hook', 'Hooks'], ['cue', 'Cues']].map(([k, n]) => `<button data-mode="${k}">${n}</button>`).join('')}</div><div class="seg" role="group" aria-label="Pads and effects work on">${[0, 1].map(d => `<button data-hand="${d}">${SIDE[d]}</button>`).join('')}</div></div><div id="pads">${Array.from({ length: 8 }, (_, i) => `<button class="pad" data-i="${i}"><b></b><small>${i + 1}</small></button>`).join('')}</div>`;
  $('under1').innerHTML = `<div id="fxs">${Object.entries(FX).map(([k, [n, q]]) => `<button class="paddle" data-fx="${k}" aria-pressed="false"><b>${n}</b><small>${q}</small></button>`).join('')}</div><div class="seg panes" role="group" aria-label="Settings">${[['loop', 'Beat loop'], ['feel', 'Feel'], ['hooks', 'Hooks']].map(([k, n]) => `<button data-pane="${k}">${n}</button>`).join('')}</div>
    <div class="pane" data-for="loop"><div class="seg" role="group" aria-label="Loop the beat">${[[0, 'Off'], [1, '1 bar'], [2, '2 bars'], [4, '4 bars'], [8, '8 bars']].map(([k, n]) => `<button data-bars="${k}">${n}</button>`).join('')}</div><button id="dOne" title="Press on the first beat of a bar if loops start in the wrong place">This is the one</button><button id="dTap" title="Press along with the beat at least four times">Tap tempo</button><label class="lev">Drum pads <input type="range" id="dDrums" min="0" max="1.5" step="0.01" value="0.8" aria-label="Drum pad volume"></label></div>
    <div class="pane" data-for="feel"><label class="lev">Short slides <input type="range" id="dReach" min="-1" max="1" step="0.02" value="0" aria-label="How far the record moves for each slide" title="Double-click for the normal amount"> Long slides</label><div class="seg" role="group" aria-label="Vinyl weight">${['light', 'medium', 'heavy'].map(k => `<button data-weight="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div><label><input type="checkbox" id="dStay" checked> Stay in time after a scratch</label><label title="Every touch starts from the front of the word"><input type="checkbox" id="dSame"> Lock the word</label><span id="dHop"><button id="dPrev" aria-label="Previous word">‹</button><button id="dNext" aria-label="Next word">›</button></span></div>
    <div class="pane" data-for="hooks"><span id="hookSay"></span><button id="hookName">Rename</button><button id="hookClear">Clear pad</button><button id="hookBack">Back to the record</button></div>`;

  const fresh = () => ({ ch: [{ ...CHANNEL }, { ...CHANNEL }], x: 0.5, sharp: true, swap: false, stay: true, drums: 0.8, pitch: [0, 0], fast: [false, false], hand: 0, mode: 'scratch', bpm: 92, fx: {}, cut: false, lock: [null, null], hook: [null, null], loop: [null, null] });
  let pane = 'loop', hooks = new Array(8).fill(null), grids = [], ears = new Map(), chosen = null, taps = [], feel = { reach: 1, weight: 'medium' }; try { feel = { ...feel, ...JSON.parse(localStorage.feel || '{}') }; } catch {}
  let ui = fresh(), open = false, ctx = null, node = null, st = null, info = [null, null], cues = [[], []], word = [null, null], seq = [0, 0], takes = [], take = null, job = null, lit = new Set(), ang = [0, 0], spin = [0, 0], lastT = 0, ws = null, phones = 0, flash = '', used = new Map(), owner = null;
  const say = t => { $('dSay').textContent = flash = t; }, here = d => st?.s[d][0] || 0, home = d => st?.s[d][4] || 0, shown = d => ui.hook[d] && ears.get(ui.hook[d]) || info[d], running = d => !!st?.s[d][2];

  // ---------- one path for every move, from any hand ----------
  const see = m => { // what the screen shows
    const d = m.d === 1 ? 1 : 0;
    if (m.t === 'free') { ui.fx = {}; ui.cut = false; ui.lock = [null, null]; ui.hook = [null, null]; lit.clear(); } else if (m.t === 'lock') { ui.lock[d] = m.s; if (m.s === null) ui.hook[d] = null; } else if (m.t === 'hook') { if (m.on === false) return; ui.hook[d] = m.h; ui.lock[d] = ears.get(m.h)?.pre ?? 0; if (ui.mode === 'hook') flare(hooks.findIndex(h => h?.id === m.h)); } else if (m.t === 'loop') ui.loop[d] = Number.isFinite(m.a) ? { a: m.a, b: m.b, bars: m.bars || Math.round((m.b - m.a) * ui.bpm / 240) } : null; else if (m.t === 'seek' && ui.hook[d]) { ui.hook[d] = null; ui.lock[d] = null; } else if (m.t === 'seek' && ui.lock[d] !== null) ui.lock[d] = m.s; else if (m.t === 'ch') Object.assign(ui.ch[d], m.p); else if (m.t === 'x') ui.x = m.v; else if (m.t === 'hand') { ui.hand = d; ui.fx = {}; ui.cut = false; } else if (m.t === 'fx') ui.fx[m.n] = m.on; else if (m.t === 'cut') ui.cut = m.on;
    else if (m.t === 'set') { for (const k of ['sharp', 'swap', 'stay', 'drums', 'bpm']) if (k in m) ui[k] = m[k]; } else if (m.t === 'pitch') { ui.fast[d] = m.v > 1.2; ui.pitch[d] = (m.v / (ui.fast[d] ? 1.35 : 1) - 1) * 100; } else if (m.t === 'drum' && ui.mode === 'drum') flare(m.i); else if (m.t === 'scratch' && m.on === true && ui.mode === 'scratch') flare(SKEYS.indexOf(m.k)); else return; draw();
  };
  const act = (...ms) => { if (!node || job?.kind === 'save') return; node.port.postMessage({ acts: ms }); for (const m of ms) see(m); };
  const flare = i => { const p = root.querySelectorAll('.pad')[i]; if (!p) return; p.classList.add('hit'); clearTimeout(p.t); p.t = setTimeout(() => p.classList.remove('hit'), 130); };
  // Scratches start from the front of a word: the one playing, or the next one.
  function wordAt(d) {
    if (ui.lock[d] !== null) return ui.lock[d]; const l = info[d]?.words || [], p = here(d); let hit = null; for (const w of l) { if (w <= p + 0.05) { if (p - w < 1.5) hit = w; } else { if (hit === null && w - p < 1.5) hit = w; break; } } return word[d] = hit;
  }
  const scr = (d, k, loop) => { const s = wordAt(d); act({ t: 'scratch', d, k, ...(loop && { on: true }), ...(s !== null && { s }) }); };
  function pad(i, on) {
    const d = ui.hand; if (ui.mode === 'scratch') { if (on) { lit.add(i); scr(d, SKEYS[i], true); } else if (lit.delete(i) && !lit.size) act({ t: 'scratch', d, on: false }); }
    else if (ui.mode === 'drum') { if (on) act({ t: 'drum', i }); } else if (ui.mode === 'hook') { const h = hooks[i]; if (!on) { if (h) act({ t: 'hook', d, h: h.id, on: false }); } else if (!h) saveHook(i); else if (ears.has(h.id)) { chosen = i; act({ t: 'hook', d, h: h.id, on: true }); } else say('That hook is still loading.'); }
    else if (on && info[d]) { if (cues[d][i] === undefined && ui.hook[d]) return say('Go back to the record first, then set a cue.'); if (cues[d][i] === undefined) { cues[d][i] = here(d); draw(); } else { flare(i); act({ t: 'seek', d, s: cues[d][i] }); } }
  }
  // Lock a word and every touch starts on its front edge: the way to chop a hook.
  const lock = (d, on) => { if (info[d]) act({ t: 'lock', d, s: on ? wordAt(d) ?? here(d) : null }); };
  function hop(d, way) { const l = shown(d)?.words || [], c = ui.lock[d]; if (c === null) return; const n = way > 0 ? l.find(w => w > c + 0.02) : l.findLast(w => w < c - 0.02); if (n !== undefined) { act({ t: 'lock', d, s: n }); scr(d, 'tap'); } }
  const record = (d, what, v, ts) => what === 'tap' ? scr(d, 'tap') : act({ t: what, d, ...(what === 'move' && { s: v * feel.reach, ...(ts && { a: ts }) }) });
  const speed = d => act({ t: 'pitch', d, v: (ui.fast[d] ? 1.35 : 1) * (1 + ui.pitch[d] / 100) });
  const together = () => info[0] && info[1] && info[0].id === info[1].id && info[0].from === info[1].from;
  function both() { const on = !running(0) && !running(1); if (!on) return act({ t: 'motor', d: 0, on: false }, { t: 'motor', d: 1, on: false }); act(...(together() && !ui.loop[1] && !ui.hook[0] && ui.lock[0] === null ? [{ t: 'seek', d: 0, s: home(0) }, { t: 'seek', d: 1, s: home(0) }, { t: 'pitch', d: 1, v: (ui.fast[0] ? 1.35 : 1) * (1 + ui.pitch[0] / 100) }] : []), { t: 'motor', d: 0, on: true }, { t: 'motor', d: 1, on: true }); }
  async function lineUp(d) {
    const o = 1 - d; if (!info[d] || !info[o]) return; const v = (ui.fast[o] ? 1.35 : 1) * (1 + ui.pitch[o] / 100);
    if (together()) return act({ t: 'pitch', d, v }, { t: 'seek', d, s: home(o) + (running(o) ? 0.006 : 0) }, { t: 'motor', d, on: running(o) });
    const a = (await gridAt(d)).bpm, b = (await gridAt(o)).bpm; act({ t: 'pitch', d, v: clamp(v * b / a, 0.5, 1.6) }); say('Speed matched. These are different songs, so nudge the record to line up the beat.');
  }

  // ---------- records ----------
  async function grabPcm(id, part, from, n, tick) {
    const L = new Float32Array(n), R = new Float32Array(n), q = []; for (let k = 0; k < n; k += PIECE) q.push(k);
    await Promise.all([0, 1, 2].map(async () => { while (q.length) { const k = q.shift(), r = await fetch(`/api/pcm/${id}?from=${from + k}&frames=${Math.min(PIECE, n - k)}${part ? '&part=' + part : ''}`); if (!r.ok) throw new Error('The song could not be read'); const x = new Float32Array(await r.arrayBuffer()); for (let i = 0; i < x.length >> 1; i++) { L[k + i] = x[2 * i]; R[k + i] = x[2 * i + 1]; } tick?.(PIECE / n); } })); return [L, R];
  }
  async function fetchPart(id, part, from, n, tick) {
    const [L, R] = await grabPcm(id, part === 'beat' || part === 'full' ? '' : part, from, n, tick); if (part === 'beat') { const [a, b] = await grabPcm(id, 'vocal', from, n, tick); for (let i = 0; i < n; i++) { L[i] -= a[i]; R[i] -= b[i]; } } return [L, R];
  }
  function outline(L, R, rate) { const n = L.length, step = rate / 200, peaks = new Uint8Array(Math.floor(n / step)); let top = 1e-4; for (let i = 0; i < n; i += 97) top = Math.max(top, Math.abs(L[i])); for (let k = 0; k < peaks.length; k++) { let m = 0; for (let i = Math.floor(k * step), e = i + step; i < e; i += 3) { const v = Math.abs(L[i] + R[i]); if (v > m) m = v; } peaks[k] = Math.min(255, m / 2 / top * 255); } return { peaks, words: onsets(L, R, rate) }; }

  // ---------- the beat: tempo, bar lines, loops ----------
  // One long file can hold many songs, so the beat is found around the place being played.
  const nearGrid = (id, at) => grids.filter(g => g.id === id && Math.abs(g.at - at) < 150).sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0], keep = () => keepKit({ hooks, grids });
  const spot = d => (info[d]?.from || 0) + home(d), beatDeck = () => { const beats = [1, 0].filter(d => info[d] && info[d].part !== 'vocal'); return beats.length === 1 ? beats[0] : info[1] ? 1 : 0; }; // never the vocal when there is a beat to loop
  async function findGrid(id, at, guess = null, manual = false) {
    const t = songs().find(t => t.id === id), n = Math.min(t.frames, Math.floor(t.rate * 30)), from = Math.floor(clamp(at * t.rate - n / 2, 0, t.frames - n)), [L, R] = await grabPcm(id, t.stems ? 'drums' : '', from, n), g = beatGrid(L, R, t.rate, guess || tempo(L, R, t.rate), guess ? 2 : 0.4), one = { id, at, bpm: g.bpm, one: from / t.rate + g.one, ...(manual && { manual: true }) };
    grids = [...grids.filter(x => x.id !== id || Math.abs(x.at - at) >= 150), one].slice(-200); return one;
  }
  async function gridAt(d, fresh = false) { const at = spot(d), id = info[d].id, old = nearGrid(id, at); return old && (old.manual || !fresh) ? old : findGrid(id, at); }
  const useGrid = (d, g) => { for (const i of info) if (i?.id === g.id) i.grid = g; act({ t: 'set', bpm: g.bpm }); keep(); };
  async function setLoop(bars) {
    const d = beatDeck(), i = info[d]; if (!i) return say('Put a record on first.'); if (!bars) return act({ t: 'loop', d, a: null });
    try { const old = ui.loop[d], g = await gridAt(d, !old); if (info[d] !== i) return; useGrid(d, g); const bar = 240 / g.bpm; let a = old ? old.a : g.one + Math.floor((spot(d) - g.one + 0.04) / bar) * bar - i.from; while (a < 0) a += bar; if (a + bars * bar > i.dur - 0.05) return say('The record ends before that loop would. Move back a little.'); act({ t: 'loop', d, a, b: a + bars * bar, bars }); say(`Looping ${bars} ${bars === 1 ? 'bar' : 'bars'} at ${g.bpm.toFixed(1)}. If it starts in the wrong place, press “This is the one” on the first beat.`); } catch (e) { say('The beat could not be found: ' + e.message); }
  }
  async function markOne() { const d = beatDeck(), i = info[d]; if (!i) return; const at = spot(d), g = await gridAt(d).catch(() => null); if (!g || info[d] !== i) return; const beat = 60 / g.bpm, n = { ...g, at, one: g.one + Math.round((at - g.one) / beat) * beat, manual: true }; grids = [...grids.filter(x => x !== g), n]; useGrid(d, n); const l = ui.loop[d]; if (l) { let a = n.one - i.from; const len = l.b - l.a, bar = 4 * beat; while (a > l.b - 0.02) a -= bar; while (a < 0) a += bar; if (a + len < i.dur - 0.05) act({ t: 'loop', d, a, b: a + len, bars: l.bars }); } say('Got it. Bars now start there.'); }
  async function tapBeat() {
    const now = performance.now(); if (taps.length && now - taps.at(-1) > 2200) taps = []; taps.push(now); if (taps.length < 4) return say(`Keep tapping: ${taps.length} of 4`); const gaps = taps.slice(1).map((t, i) => t - taps[i]).sort((a, b) => a - b), bpm = clamp(60000 / gaps[gaps.length >> 1], 50, 200), count = taps.length; say(`${bpm.toFixed(0)} beats a minute`);
    setTimeout(async () => { if (taps.length !== count) return; const d = beatDeck(); if (!info[d]) return act({ t: 'set', bpm }); const g = await findGrid(info[d].id, spot(d), bpm, true).catch(() => null); if (g) { useGrid(d, g); say(`Tempo set to ${g.bpm.toFixed(1)}.`); } }, 900);
  }

  // ---------- hooks: short cuts from any song, kept on the pads ----------
  async function loadHook(h) { // half a second before the word, so it can be pulled back
    if (ears.has(h.id)) return; const t = songs().find(t => t.id === h.track); if (!t) return; const from = Math.max(0, Math.floor((h.s - 0.5) * t.rate)), n = Math.min(t.frames - from, Math.floor(t.rate * 6.5)), pre = h.s - from / t.rate, [L, R] = await fetchPart(h.track, h.part, from, n), look = outline(L, R, t.rate); if (!node) return;
    node.port.postMessage({ hook: { id: h.id, L, R, rate: t.rate, pre } }, [L.buffer, R.buffer]); ears.set(h.id, { ...look, dur: n / t.rate, from: 0, pre, title: h.name, hook: true }); draw();
  }
  async function saveHook(i) {
    const d = ui.hand, r = info[d]; if (!r) return say('Put a record on first.'); if (ui.hook[d]) return say('Go back to the record first, then pick a new hook.'); const s = r.from + (wordAt(d) ?? here(d)), h = { id: crypto.randomUUID(), track: r.id, part: r.part, s, name: `Hook ${clock(s)}` }; hooks[i] = h; chosen = i; pane = 'hooks'; draw(); say(`Hook saved on pad ${i + 1}. Hold the pad to play it, or scratch it.`); keep(); try { await loadHook(h); } catch (e) { say('The hook could not be loaded: ' + e.message); }
  }
  async function load(d, id, part, at = 0, from = null) { // at: seconds into the song
    const me = ++seq[d], t = songs().find(t => t.id === id); if (!t) return; const other = info[1 - d]; info[d] = null; cues[d] = []; word[d] = null; ui.lock[d] = ui.hook[d] = ui.loop[d] = null; $('busy' + d).textContent = 'Getting the record'; act({ t: 'motor', d, on: false }); draw();
    try {
      const all = t.frames / t.rate; from ??= other?.id === id ? other.from : all > LONGEST + 40 ? Math.floor(clamp(at - 20, 0, all - LONGEST)) : 0; const n = Math.min(t.frames - from * t.rate, all > LONGEST + 40 ? LONGEST * t.rate : t.frames); let done = 0; const tick = x => { done += x / (part === 'beat' ? 2 : 1); if (seq[d] === me) $('busy' + d).textContent = `Getting the record: ${Math.min(99, Math.round(done * 100))}%`; };
      const [L, R] = await fetchPart(id, part, from * t.rate, n, tick); if (seq[d] !== me || !node) return;
      const { peaks, words } = outline(L, R, t.rate); node.port.postMessage({ load: { d, L, R, rate: t.rate } }, [L.buffer, R.buffer]); info[d] = { id, part, from, dur: n / t.rate, peaks, words, title: t.title, grid: nearGrid(id, at) }; act({ t: 'seek', d, s: clamp(at - from, 0, n / t.rate) }); $('busy' + d).textContent = '';
    } catch (e) { if (seq[d] === me) $('busy' + d).textContent = e.message; } draw();
  }
  function fillSources() { for (const d of [0, 1]) $('src' + d).replaceChildren(...songs().map(t => { const g = document.createElement('optgroup'); g.label = t.title; for (const [k, n] of Object.entries(PARTS)) if (k === 'full' || (k === 'vocal' || k === 'beat' ? t.vocal : t.stems)) g.append(new Option(k === 'full' && !t.vocal ? t.title : `${n}: ${t.title}`, t.id + '|' + k)); return g; })); }

  // ---------- recorded moves ----------
  const mode = () => job?.kind || 'idle', keepTakes = async () => { const r = await fetch('/api/moves/' + owner, { method: 'PUT', body: JSON.stringify(takes) }).catch(() => null); if (!r?.ok) say('The recorded moves could not be saved.'); };
  async function ensure(t) { for (const h of t.hooks || []) await loadHook(h); for (const d of [0, 1]) { const s = t.src[d], i = info[d]; if (s && (!i || i.id !== s.id || i.part !== s.part || i.from !== s.from)) { await load(d, s.id, s.part, s.from, s.from); if (!info[d]) throw new Error('A record from this take is missing'); } } }
  const fit = t => { const k = ctx.sampleRate / t.rate; return { snap: t.snap, end: t.end * k, ev: k === 1 ? t.ev : t.ev.map(([a, m]) => [a * k, m]) }; };
  async function start(kind) {
    if (job || !node) return; if (kind !== 'rec' && !take) return; await ctx.resume(); const old = take; if (!info.some(Boolean)) return say('Put a record on first.');
    try { job = { kind }; draw(); if (kind !== 'rec') await ensure(take); if (kind === 'save') { const r = await fetch('/api/takes', { method: 'POST', body: JSON.stringify({ name: take.name, rate: ctx.sampleRate }) }), x = await r.json(); if (!r.ok) throw new Error(x.error); job.id = x.id; job.up = Promise.resolve(); node.port.postMessage({ tape: true }); } }
    catch (e) { job = null; draw(); return say(e.message); }
    if (kind !== 'rec') { const q = take.snap; ui.ch = q.ch.map(p => ({ ...p })); ui.hook = q.decks.map(k => k.hook ?? null); ui.loop = q.decks.map(k => k.loop ? { ...k.loop, bars: Math.max(1, Math.round((k.loop.b - k.loop.a) * q.set.bpm / 240)) } : null); ui.lock = q.decks.map(k => k.lock ?? null); ui.x = q.x; ui.hand = q.hand; ui.fx = {}; ui.cut = false; lit.clear(); Object.assign(ui, { sharp: q.set.sharp, swap: q.set.swap, bpm: q.set.bpm, drums: q.set.drums, stay: q.set.stay }); q.decks.forEach((k, d) => see({ t: 'pitch', d, v: k.pitch })); }
    if (kind === 'save') ws?.postMessage({ mute: true });
    job.take = old; node.port.postMessage({ start: { take: kind === 'rec' ? null : fit(take), record: kind === 'rec' || kind === 'layer' } }); if (kind === 'rec' || kind === 'layer') say(kind === 'rec' ? 'Recording every move' : 'Recording on top'); else say(kind === 'save' ? 'Playing it through to save the sound' : 'Playing your moves'); draw();
  }
  function stop() { if (!job) return; if (job.kind === 'save' && !job.ending) { job.cancel = true; node.port.postMessage({ stop: true, tape: false }); return; } if (job.kind !== 'save') node.port.postMessage({ stop: true }); }
  async function took(r) { // the worklet hands over what was recorded
    const j = job; if (!j || j.kind === 'save') return; job = null; const scale = m => m; lit.clear(); if (j.kind !== 'rec') { ui.fx = {}; ui.cut = false; ui.lock = [null, null]; ui.hook = [null, null]; act({ t: 'set', weight: feel.weight }); } if (!r) { say(''); return draw(); }
    if (j.kind === 'layer') { const t = j.take, k = t.rate / ctx.sampleRate; if (!r.ev.length) { say('Nothing was added.'); return draw(); } t.layers++; t.ev = [...t.ev, ...r.ev.map(([a, m]) => [a * k, scale(m), t.layers])].sort((a, b) => a[0] - b[0]); t.end = Math.max(t.end, Math.min(r.end * k, (r.ev.at(-1)[0] + 2 * ctx.sampleRate) * k)); say(`Layer ${t.layers} added.`); }
    else { take = { id: crypto.randomUUID(), name: `${info[0]?.title || info[1]?.title || 'Scratch'} take ${1 + Math.max(0, ...takes.map(t => +/ take (\d+)$/.exec(t.name)?.[1] || 0))}`, rate: ctx.sampleRate, src: info.map(i => i && { id: i.id, part: i.part, from: i.from }), hooks: hooks.filter(Boolean), snap: r.snap, ev: r.ev.map(e => [...e, 0]), end: r.end, layers: 0 }; takes.push(take); say('Got it. Play it back, or add a layer on top.'); }
    draw(); await keepTakes();
  }
  async function taped() {
    const j = job; if (j?.kind !== 'save') return; ws?.postMessage({ mute: false }); const url = '/api/takes/' + j.id;
    try { if (!j.cancel) { await j.up; const r = await fetch(url, { method: 'POST' }), x = await r.json(); if (!r.ok) throw new Error(x.error); say('Saved to ' + x.file); } else { await j.up.catch(() => {}); await fetch(url, { method: 'DELETE' }); say('Stopped. Nothing was saved.'); } } catch (e) { say('The sound could not be saved: ' + e.message); fetch(url, { method: 'DELETE' }).catch(() => {}); } job = null; draw();
  }
  const over = () => { if (!job) return; if (job.kind === 'save') { job.ending = true; setTimeout(() => node?.port.postMessage({ tape: false }), 1500); } else { job = null; ui.fx = {}; ui.cut = false; ui.lock = [null, null]; ui.hook = [null, null]; act({ t: 'set', weight: feel.weight }); say(''); draw(); } };

  // ---------- phone ----------
  let links = [], linkUp = false;
  function drawLink(kind) {
    const l = links.find(l => l.kind === kind); $('qr').innerHTML = `<svg viewBox="0 0 ${l.qr.size} ${l.qr.size}" role="img" aria-label="Code to scan with the phone camera"><rect width="100%" height="100%" fill="#fff"/><path d="${l.qr.path}"/></svg>`; $('phoneUrl').textContent = l.url; $('wall').hidden = !l.firewall; $('wallCmd').textContent = l.firewall || '';
    $('ways').hidden = links.length < 2; $('ways').replaceChildren(...links.map(x => { const b = document.createElement('button'); b.textContent = x.kind; b.setAttribute('aria-pressed', x === l); b.onclick = () => drawLink(x.kind); return b; })); $('wayHint').textContent = kind === 'Wi-Fi' ? 'Put the phone on the same Wi-Fi, then scan this with its camera.' : kind === 'USB cable' ? 'With USB tethering on, scan this with the phone camera.' : 'For a phone on this network, or sharing its connection over USB. Scan this with its camera.'; if (l.windows) $('wayHint').textContent += ' If Windows asks about network access, choose Allow.';
  }
  function connect() {
    const s = ws = new Worker('linkworker.js', { type: 'module' }); s.onmessage = ({ data: m }) => {
      if (ws !== s) return; if (m.seen) return see(m.seen); if ('up' in m) { linkUp = m.up; if (!m.up) { if (phones) { phones = 0; for (const id of [...used.keys()]) letGo(id); } draw(); } return; } if (m.links) { links = m.links; drawLink(links[0].kind); }
      if (m.linkError) $('phoneSay').textContent = m.linkError; if ('phones' in m) { if (m.phones > phones) { $('phoneBox').close(); say('Phone connected. Scratch away.'); ctx?.resume(); } phones = m.phones; draw(); }
      if (m.gone) letGo(m.gone); if (m.m) fromPhone(m.from, m.m);
    };
  }
  const hands = id => { if (!used.has(id)) used.set(id, { pads: new Set(), fx: new Set() }); return used.get(id); };
  function letGo(id) { const h = used.get(id); if (!h) return; used.delete(id); for (const i of h.pads) pad(i, false); for (const n of h.fx) act({ t: 'fx', n, on: false }); }
  function fromPhone(id, m) { // only known moves, with checked values
    if (!open) return; const d = m.d === 1 ? 1 : 0, h = hands(id), i = m.i | 0, on = !!m.on, v = Number(m.v);
    switch (m.t) {
      case 'tap': record(d, 'tap'); break; case 'lock': lock(d, ui.lock[d] === null); break; case 'word': hop(d, v < 0 ? -1 : 1); break;
      case 'motor': act({ t: 'motor', d, on: !running(d) }); break; case 'both': both(); break; // touches, fader and cut go through linkworker.js
      case 'fx': if (Object.hasOwn(FX, m.n)) { on ? h.fx.add(m.n) : h.fx.delete(m.n); act({ t: 'fx', n: m.n, on }); } break; case 'pad': if (i >= 0 && i < 8) { on ? h.pads.add(i) : h.pads.delete(i); pad(i, on); } break;
      case 'hand': setHand(d); break; case 'mode': if (['scratch', 'drum', 'hook', 'cue'].includes(m.v)) setMode(m.v); break; case 'take': if (m.v === 'stop') stop(); else if (['rec', 'play', 'layer'].includes(m.v)) start(m.v); break;
    }
  }
  const padNames = () => ui.mode === 'scratch' ? SKEYS.map(k => SCRATCHES[k].name) : ui.mode === 'drum' ? KIT : ui.mode === 'hook' ? hooks.map(h => h ? h.name : 'Save hook') : Array.from({ length: 8 }, (_, i) => cues[ui.hand][i] === undefined ? 'Set' : clock(cues[ui.hand][i] + (info[ui.hand]?.from || 0)));
  let toldAt = 0; function tell(now) { if (!phones || !st || !linkUp || now - toldAt < 40) return; toldAt = now; ws.postMessage({ send: JSON.stringify({ state: { s: st.s.map((x, d) => [+x[0].toFixed(3), +x[1].toFixed(3), x[2], x[3], ui.hook[d] ? shown(d).title : info[d] ? PARTS[info[d].part] : 'Empty', ui.ch[d].fader, ui.lock[d] !== null]), x: ui.x, hand: ui.hand, mode: ui.mode, pads: padNames(), fx: Object.keys(FX).filter(k => ui.fx[k]), job: mode(), take: !!take, t: job ? st.t : 0 } }) }); }

  // ---------- drawing ----------
  const setHand = d => { if (d === ui.hand) return; if (lit.size) { lit.clear(); act({ t: 'scratch', d: ui.hand, on: false }); } act({ t: 'hand', d }); draw(); }, setMode = m => { if (lit.size) { lit.clear(); act({ t: 'scratch', d: ui.hand, on: false }); } ui.mode = m; draw(); };
  function draw() {
    if (!open) return; const on = (el, v) => el.setAttribute('aria-pressed', !!v), m = mode(), saving = m === 'save';
    for (const d of [0, 1]) { for (const k in EQS) { const v = ui.ch[d][k]; ctl[`d${d}_${k}`].draw(v, 0, k === 'filter' ? Math.abs(v) < 0.03 ? 'Off' : (v < 0 ? 'Dull ' : 'Thin ') + Math.round(Math.abs(v) * 100) + '%' : v <= -11.5 && k !== 'trim' ? 'Off' : pm(v) + ' dB'); } $('up' + d).value = ui.ch[d].fader; $('pitch' + d).value = clamp(ui.pitch[d], -8, 8); $('pv' + d).textContent = pm(ui.pitch[d]) + '%'; on($('r33' + d), !ui.fast[d]); on($('r45' + d), ui.fast[d]); if (info[d]) $('src' + d).value = info[d].id + '|' + info[d].part; $('go' + d).disabled = $('line' + d).disabled = !info[d] || saving; drawOver(d); }
    $('dX').value = ui.x; $('dSharp').textContent = ui.sharp ? 'Sharp' : 'Smooth'; on($('dSwap'), ui.swap); $('dStay').checked = ui.stay; $('dSame').checked = ui.lock[ui.hand] !== null; $('dHop').hidden = ui.lock[ui.hand] === null; $('dDrums').value = ui.drums; if (document.activeElement !== $('dBpm')) $('dBpm').value = ui.bpm.toFixed(1); $('dBoth').disabled = saving || !info.some(Boolean); $('dPhone').textContent = phones ? 'Phone connected' : 'Use your phone'; $('dPhone').classList.toggle('linked', !!phones);
    for (const b of root.querySelectorAll('[data-mode]')) on(b, b.dataset.mode === ui.mode); for (const b of root.querySelectorAll('[data-hand]')) on(b, +b.dataset.hand === ui.hand); for (const b of root.querySelectorAll('.paddle')) on(b, ui.fx[b.dataset.fx]); const names = padNames(); root.querySelectorAll('.pad').forEach((p, i) => { p.firstChild.textContent = names[i]; p.classList.toggle('blank', ui.mode === 'cue' && cues[ui.hand][i] === undefined || ui.mode === 'hook' && !hooks[i]); });
    for (const b of root.querySelectorAll('[data-pane]')) on(b, b.dataset.pane === pane); for (const p of root.querySelectorAll('.pane')) p.hidden = p.dataset.for !== pane; for (const b of root.querySelectorAll('[data-bars]')) on(b, +b.dataset.bars === (ui.loop[beatDeck()]?.bars || 0)); for (const b of root.querySelectorAll('[data-weight]')) on(b, b.dataset.weight === feel.weight); $('dReach').value = Math.log2(feel.reach);
    const hk = hooks[chosen]; $('hookSay').textContent = hk ? `Pad ${chosen + 1}: ${hk.name}` : 'Choose Hooks on the pads, then press an empty pad to save the word you hear.'; $('hookName').hidden = $('hookClear').hidden = !hk; $('hookBack').hidden = !ui.hook[ui.hand];
    const rec = m === 'rec' || m === 'layer'; $('tRec').textContent = job ? 'Stop' : 'Record moves'; $('tRec').classList.toggle('live', rec); $('tRec').disabled = !!job?.ending; for (const k of ['tPlay', 'tLayer', 'tSave', 'tDel', 'tList']) $(k).disabled = !!job || !take; $('tUndo').hidden = !take?.layers; $('tUndo').disabled = !!job;
    $('tList').replaceChildren(...(takes.length ? takes.map(t => new Option(`${t.name} (${clock(t.end / t.rate)}${t.layers ? `, ${t.layers} ${t.layers === 1 ? 'layer' : 'layers'}` : ''})`, t.id)) : [new Option('No moves recorded yet', '')])); if (take) $('tList').value = take.id;
  }
  function paint(id) { const c = $(id), r = devicePixelRatio, w = c.clientWidth, h = c.clientHeight; if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); } const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); return [g, w, h]; }
  const HUE = ['#ff6a1f', '#ffd29a'];
  function drawOver(d) { const i = info[d], [g, w, h] = paint('over' + d); if (!i) return; const p = i.peaks; g.fillStyle = HUE[d]; g.globalAlpha = 0.55; for (let x = 0; x < w; x += 2) { let m = 0; for (let k = Math.floor(x / w * p.length), e = Math.floor((x + 2) / w * p.length); k < e; k += 4) m = Math.max(m, p[k]); const y = Math.max(1, m / 255 * h); g.fillRect(x, (h - y) / 2, 1.3, y); } g.globalAlpha = 1; for (const c of cues[d]) if (c !== undefined) { g.fillStyle = '#fff'; g.fillRect(c / i.dur * w, 0, 1.5, h); } i.img = null; }
  function frame(now) {
    if (!open) return; requestAnimationFrame(frame); const dt = Math.min(0.1, (now - lastT) / 1000); lastT = now; if (!st) return;
    const [g, w, h] = paint('dWave'), lane = h / 2, span = 5;
    for (const d of [0, 1]) {
      const [p, , motor, held] = st.s[d], i = shown(d), lp = ui.hook[d] ? null : ui.loop[d]; $('face' + d).style.transform = `rotate(${p / TURN * 360 % 360}deg)`; spin[d] += ((motor ? (ui.fast[d] ? 1.35 : 1) * (1 + ui.pitch[d] / 100) : 0) - spin[d]) * Math.min(1, dt * 7); ang[d] = (ang[d] + spin[d] * 200 * dt) % 360; $('plat' + d).style.transform = `rotate(${ang[d]}deg)`; $('arm' + d).setAttribute('transform', `rotate(${i ? 34.5 + 18.4 * clamp(p / i.dur, 0, 1) : 4} 124 16)`);
      $('go' + d).setAttribute('aria-pressed', motor); $('hand' + d).classList.toggle('held', held); $('looping' + d).hidden = !lp?.bars; $('tm' + d).textContent = i?.hook ? 'Hook' : i ? `${clock(p + i.from)} / ${clock(i.dur + i.from)}` : ''; if (!i) continue;
      const y0 = d * lane, mid = y0 + lane / 2; g.fillStyle = d ? '#100f0e' : '#161311'; g.fillRect(0, y0, w, lane); g.fillStyle = HUE[d]; for (let x = 0; x < w; x += 3) { const k = Math.floor((p + (x / w - 0.5) * span) * 200), v = k >= 0 && k < i.peaks.length ? Math.max(i.peaks[k], i.peaks[k + 1] || 0, i.peaks[k + 2] || 0) : 0; if (v) { const y = Math.max(1, v / 255 * (lane - 6)); g.fillRect(x, mid - y / 2, 2, y); } }
      if (lp && lp.bars) { const b = (lp.b - lp.a) / (lp.bars * 4), n = Math.floor((p - lp.a) / b), el = $('looping' + d); el.firstChild.textContent = `Looping ${lp.bars} ${lp.bars === 1 ? 'bar' : 'bars'}`; el.lastChild.textContent = n < 0 ? 'Coming up' : `Beat ${n % 4 + 1} of bar ${Math.min(lp.bars, Math.floor(n / 4) + 1)}`; el.classList.toggle('on', n >= 0 && (p - lp.a) % b < b * 0.35); }
      if (lp) { const x0 = ((lp.a - p) / span + 0.5) * w, x1 = ((lp.b - p) / span + 0.5) * w; g.fillStyle = 'rgba(255,255,255,.1)'; g.fillRect(x0, y0, x1 - x0, lane); g.fillStyle = '#fff'; for (const x of [x0, x1]) g.fillRect(x - 1, y0, 2, lane); }
      if (i.grid) { const b = 60 / i.grid.bpm, o = i.grid.one - i.from; for (let n = Math.ceil((p - span / 2 - o) / b); o + n * b < p + span / 2; n++) { g.fillStyle = n % 4 ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.6)'; g.fillRect(((o + n * b - p) / span + 0.5) * w, y0, 1, n % 4 ? 8 : 16); } }
      for (const q of i.words) { const x = ((q - p) / span + 0.5) * w; if (x > 0 && x < w) { g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(x, y0 + lane - 7, 1, 7); } } if (!i.hook) cues[d].forEach((c, n) => { const x = ((c - p) / span + 0.5) * w; if (x > 0 && x < w) { g.fillStyle = '#fff'; g.fillRect(x, y0, 1.5, lane); g.fillRect(x, y0, 13, 13); g.fillStyle = '#170a03'; g.font = '700 10px sans-serif'; g.fillText(n + 1, x + 4, y0 + 10); } });
    }
    g.fillStyle = '#fff'; g.fillRect(w / 2 - 1, 0, 2, h);
    { const [g, w, h] = paint('dMeter'); for (const c of [0, 1]) { lv[c] = Math.max(20 * Math.log10((st.pk[c] || 0) + 1e-5), lv[c] - 50 * dt); for (let k = 0; k < 30; k++) { const db = -k * 1.4 + 3; g.fillStyle = db <= lv[c] ? db > -3 ? '#ffe0b8' : db > -14 ? '#ff8a5a' : '#ff5a33' : '#2e2b28'; g.fillRect(c ? w / 2 + 3 : w / 2 - 11, k * h / 30, 8, h / 30 - 1.5); } } }
    const left = job?.take ? job.take.end / job.take.rate : 0; $('tTime').textContent = !job ? '' : job.kind === 'rec' || job.kind === 'layer' && st.t > left ? clock(st.t) : `${clock(Math.min(st.t, left))} / ${clock(left)}`;
  }
  const lv = [-60, -60];

  // ---------- controls ----------
  for (const d of [0, 1]) {
    for (const [k, [name, lim]] of Object.entries(EQS)) knob(`d${d}_${k}`, name, '', lim, { get: () => ui.ch[d][k], auto: () => 0, change: v => act({ t: 'ch', d, p: { [k]: Math.abs(v) < 0.03 ? 0 : v } }) });
    handle($('hand' + d), (what, v, ts) => { ctx?.resume(); record(d, what, v, ts); }); let roll = null; $('hand' + d).addEventListener('wheel', e => { e.preventDefault(); if (!roll) record(d, 'grab'); clearTimeout(roll); roll = setTimeout(() => { roll = null; record(d, 'release'); }, 130); record(d, 'move', clamp(e.deltaY / 1500, -0.2, 0.2)); }, { passive: false });
    $('go' + d).onclick = () => { ctx.resume(); act({ t: 'motor', d, on: !running(d) }); }; $('line' + d).onclick = () => lineUp(d); $('src' + d).onchange = e => { const [id, part] = e.target.value.split('|'), o = info[1 - d]; load(d, id, part, o?.id === id ? here(1 - d) + o.from : 0); };
    $('r33' + d).onclick = () => { ui.fast[d] = false; speed(d); }; $('r45' + d).onclick = () => { ui.fast[d] = true; speed(d); }; $('pitch' + d).oninput = e => { ui.pitch[d] = +e.target.value; speed(d); }; $('pitch' + d).ondblclick = () => { ui.pitch[d] = 0; speed(d); }; $('up' + d).oninput = e => act({ t: 'ch', d, p: { fader: +e.target.value } });
    $('over' + d).onpointerdown = e => { const i = info[d]; if (i) act({ t: 'seek', d, s: e.offsetX / $('over' + d).clientWidth * i.dur }); };
  }
  $('dX').oninput = e => act({ t: 'x', v: +e.target.value }); $('dX').ondblclick = () => act({ t: 'x', v: 0.5 }); $('dSharp').onclick = () => act({ t: 'set', sharp: !ui.sharp }); $('dSwap').onclick = () => act({ t: 'set', swap: !ui.swap }); $('dStay').onchange = e => act({ t: 'set', stay: e.target.checked }); $('dDrums').oninput = e => act({ t: 'set', drums: +e.target.value }); $('dSame').onchange = e => lock(ui.hand, e.target.checked); $('dPrev').onclick = () => hop(ui.hand, -1); $('dNext').onclick = () => hop(ui.hand, 1);
  $('dBpm').onchange = e => { const v = +e.target.value; if (!(v >= 40 && v <= 220)) return draw(); act({ t: 'set', bpm: v }); const d = beatDeck(); if (info[d]) findGrid(info[d].id, spot(d), v, true).then(g => useGrid(d, g), () => {}); };
  for (const b of root.querySelectorAll('[data-pane]')) b.onclick = () => { pane = b.dataset.pane; draw(); }; for (const b of root.querySelectorAll('[data-bars]')) b.onclick = () => setLoop(+b.dataset.bars); $('dOne').onpointerdown = markOne; $('dOne').onkeydown = e => { if (e.key === 'Enter') markOne(); }; $('dTap').onpointerdown = tapBeat; $('dTap').onkeydown = e => { if (e.key === 'Enter' && !e.repeat) tapBeat(); };
  const keepFeel = () => { localStorage.feel = JSON.stringify(feel); ws?.postMessage({ reach: feel.reach }); draw(); }; $('dReach').oninput = e => { feel.reach = 2 ** +e.target.value; keepFeel(); }; $('dReach').ondblclick = () => { feel.reach = 1; keepFeel(); }; for (const b of root.querySelectorAll('[data-weight]')) b.onclick = () => { feel.weight = b.dataset.weight; act({ t: 'set', weight: feel.weight }); keepFeel(); };
  $('hookName').onclick = async () => { const h = hooks[chosen], n = await ask('Name this hook', 'Shown on the pad, here and on your phone.', 'Save', h.name); if (n) { h.name = n; if (ears.has(h.id)) ears.get(h.id).title = n; keep(); draw(); } }; $('hookClear').onclick = () => { for (const d of [0, 1]) if (ui.hook[d] === hooks[chosen].id) act({ t: 'lock', d, s: null }); hooks[chosen] = null; chosen = null; keep(); draw(); }; $('hookBack').onclick = () => act({ t: 'lock', d: ui.hand, s: null }); $('dBoth').onclick = () => { ctx.resume(); both(); };
  for (const b of root.querySelectorAll('[data-mode]')) b.onclick = () => setMode(b.dataset.mode); for (const b of root.querySelectorAll('[data-hand]')) b.onclick = () => setHand(+b.dataset.hand);
  root.querySelectorAll('.pad').forEach((p, i) => { press(p, () => { ctx.resume(); pad(i, true); }, () => pad(i, false)); p.addEventListener('contextmenu', () => { if (ui.mode === 'cue') { delete cues[ui.hand][i]; draw(); } }); });
  // A quick press on a paddle locks the effect on; holding it plays the effect only while held.
  const tapped = {}; const paddle = (n, on) => { if (on) { tapped[n] = ui.fx[n] ? 0 : performance.now(); act({ t: 'fx', n, on: !ui.fx[n] }); } else if (tapped[n] && performance.now() - tapped[n] > 250) act({ t: 'fx', n, on: false }); }; for (const b of root.querySelectorAll('.paddle')) press(b, () => paddle(b.dataset.fx, true), () => paddle(b.dataset.fx, false));
  $('tRec').onclick = () => job ? stop() : start('rec'); $('tPlay').onclick = () => start('play'); $('tLayer').onclick = () => start('layer'); $('tSave').onclick = () => start('save'); $('tList').onchange = e => { take = takes.find(t => t.id === e.target.value); draw(); };
  $('tUndo').onclick = () => { take.ev = take.ev.filter(e => e[2] < take.layers); take.layers--; say('Last layer removed.'); draw(); keepTakes(); }; $('tDel').onclick = async () => { const t = take; if (!(await ask(`Delete “${t.name}”?`, 'Removes the recorded moves. Saved sound files stay.', 'Delete'))) return; takes = takes.filter(x => x !== t); take = takes.at(-1) || null; draw(); keepTakes(); };
  $('dFree').onclick = () => { ctx?.resume(); act({ t: 'free' }); say('Let go of everything.'); }; $('dClose').onclick = () => api.close(); $('dPhone').onclick = () => { $('phoneSay').textContent = ''; $('phoneBox').showModal(); if (linkUp) ws.postMessage({ send: '{"phone":true}' }); else $('phoneSay').textContent = 'The link is not ready. Close this and try again.'; }; $('phoneDone').onclick = () => $('phoneBox').close(); $('phoneOff').onclick = () => { ws?.postMessage({ send: '{"phone":false,"forget":true}' }); $('phoneBox').close(); say('Phones are disconnected. To use one again, scan the new code.'); };
  const down = new Set(); const FK = { KeyZ: 'echo', KeyX: 'flanger', KeyC: 'stutter', KeyV: 'brake' };
  addEventListener('keydown', e => {
    if (!open || document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return; const t = e.target, typing = t.tagName === 'SELECT' || t.type === 'number'; if (e.code === 'Escape') { e.preventDefault(); return api.close(); } if (typing) return;
    const n = /^Digit([1-8])$/.exec(e.code), arrow = { ArrowLeft: -0.1, ArrowRight: 0.1 }[e.code]; if (!(n || e.code === 'Space' || FK[e.code] || arrow && t.type !== 'range')) return; e.preventDefault(); if (arrow) return act({ t: 'x', v: clamp(ui.x + arrow, 0, 1) }); if (down.has(e.code)) return; down.add(e.code); ctx?.resume();
    if (n) pad(n[1] - 1, true); else if (e.code === 'Space') act({ t: 'cut', on: true }); else paddle(FK[e.code], true);
  });
  const lift = c => { if (!down.delete(c)) return; const n = /^Digit(\d)$/.exec(c); if (n) pad(n[1] - 1, false); else if (c === 'Space') act({ t: 'cut', on: false }); else paddle(FK[c], false); };
  addEventListener('keyup', e => { if (!down.has(e.code)) return; e.preventDefault(); lift(e.code); }); addEventListener('blur', () => { for (const c of [...down]) lift(c); });

  const api = {
    get open() { return open; },
    async start(track, at) {
      if (open) return; open = true; ui = fresh(); info = [null, null]; cues = [[], []]; word = [null, null]; st = null; job = null; take = null; takes = []; phones = 0; lit.clear(); owner = album(); { const k = kit(); hooks = Array.from({ length: 8 }, (_, i) => k.hooks?.[i] || null); grids = [...(k.grids || [])]; ears = new Map(); chosen = null; taps = []; } root.hidden = false; say(''); fillSources(); connect(); draw(); requestAnimationFrame(frame);
      try {
        const c = ctx = new AudioContext({ sampleRate: track.rate, latencyHint: 0 }); await c.audioWorklet.addModule('deckworklet.js'); if (ctx !== c) return; node = new AudioWorkletNode(c, 'decks', { numberOfInputs: 0, outputChannelCount: [2] }); node.connect(c.destination); const line = new MessageChannel(); node.port.postMessage({ hand: line.port1 }, [line.port1]); ws.postMessage({ port: line.port2 }, [line.port2]);
        node.port.onmessage = ({ data: m }) => { if (ctx !== c) return; if (m.s) { st = m; for (const e of m.evs) see(e); tell(performance.now()); } if ('took' in m) took(m.took); if (m.over) over(); if (m.sound && job?.kind === 'save') { const j = job; j.up = j.up.then(async () => { const r = await fetch('/api/takes/' + j.id, { method: 'PUT', body: m.sound }); if (!r.ok) throw new Error('writing failed'); }); j.up.catch(() => {}); } if (m.taped) taped(); };
        c.resume(); act({ t: 'set', stay: true, sharp: true, drums: 0.8, weight: feel.weight }); ws.postMessage({ reach: feel.reach }); await Promise.all([load(0, track.id, track.vocal ? 'vocal' : 'full', at), (async () => { const r = await fetch('/api/moves/' + owner); if (r.ok && ctx === c) { takes = await r.json(); take = takes.at(-1) || null; } })()]); if (ctx !== c) return;
        await load(1, track.id, track.vocal ? 'beat' : 'full', at); if (ctx !== c) return; for (const h of hooks) if (h) await loadHook(h).catch(() => {}); if (ctx !== c) return; const g = nearGrid(track.id, at) || await findGrid(track.id, at); if (ctx === c) useGrid(1, g);
      } catch (e) { say('The turntables could not start: ' + e.message); }
    },
    close() {
      if (!open) return; if (job?.kind === 'rec' || job?.kind === 'layer') return say('Press Stop first, so your moves are kept.'); if (job?.kind === 'save') return say('Still saving the sound. Press Stop to cancel it.'); open = false; root.hidden = true; seq = [seq[0] + 1, seq[1] + 1]; ws?.terminate(); ws = null; linkUp = false; node = null; const c = ctx; ctx = null; c?.close(); info = [null, null]; used.clear(); down.clear(); if ($('phoneBox').open) $('phoneBox').close(); onClose();
    },
  }; return api;
}
