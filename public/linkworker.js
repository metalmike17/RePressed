// Carries the phone's touches straight to the sound engine, away from the thread that draws
// the screen, so a busy picture never delays a scratch.
let port = null, mute = false, reach = 1; const holds = new Map(); // phone → records its fingers are on
const ws = new WebSocket(`ws://${location.host}/api/link`), go = (...acts) => { if (port && !mute) port.postMessage({ acts }); }, lim = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fast = (id, m) => {
  const d = m.d === 1 ? 1 : 0, h = holds.get(id) || holds.set(id, { on: new Set(), cut: false }).get(id), v = Number(m.v); let act = null;
  switch (m.t) {
    case 'grab': h.on.add(d); go({ t: 'grab', d }); return true;
    case 'move': if (h.on.has(d) && Number.isFinite(v)) go({ t: 'move', d, s: lim(v, -1, 1) * reach, ...(Number.isFinite(m.a) && { a: m.a }) }); return true;
    case 'release': if (h.on.delete(d)) go({ t: 'release', d }); return true;
    case 'x': if (Number.isFinite(v)) act = { t: 'x', v: lim(v, 0, 1) }; break; case 'cut': h.cut = !!m.on; act = { t: 'cut', on: h.cut }; break; case 'vol': if (Number.isFinite(v)) act = { t: 'ch', d, p: { fader: lim(v, 0, 1) } }; break; default: return false;
  }
  if (act) { go(act); if (!mute) postMessage({ seen: act }); } return true;
};
ws.onopen = () => postMessage({ up: true }); ws.onclose = () => postMessage({ up: false });
ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.m) { if (!fast(m.from, m.m)) postMessage(m); return; } if (m.gone) { const h = holds.get(m.gone); holds.delete(m.gone); if (h) { for (const d of h.on) go({ t: 'release', d }); if (h.cut) { go({ t: 'cut', on: false }); postMessage({ seen: { t: 'cut', on: false } }); } } } postMessage(m); };
onmessage = ({ data: m }) => { if (m.port) port = m.port; if ('mute' in m) mute = m.mute; if (m.reach) reach = m.reach; if (m.send && ws.readyState === 1) ws.send(m.send); };
