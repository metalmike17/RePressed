// A record under a finger or the mouse. Sliding turns it by how far the hand travels along
// the groove; a quick tap without sliding is reported on its own.
export const TURN = 1.8; // seconds of music in one turn at 33⅓
// disc: the round part, when the touch area is larger. easy: for fingers on a small screen,
// a slide across the record (not along the groove) also turns it: right or down is forward.
export function handle(el, send, { disc = el, easy = false } = {}) {
  let id = null, x, y, x0, y0, t0, sum, line, R;
  const at = e => { const b = disc.getBoundingClientRect(); R = b.width / 2; return [e.clientX - b.left - R, e.clientY - b.top - b.height / 2]; };
  const along = (px, py, dx, dy) => { const q = Math.hypot(px, py) || 1; return (dx * -py + dy * px) / q; };
  el.addEventListener('pointerdown', e => { if (id !== null || e.button) return; e.preventDefault(); id = e.pointerId; el.setPointerCapture(id); [x, y] = [x0, y0] = at(e); t0 = performance.now(); sum = 0; line = easy ? undefined : null; send('grab'); });
  const move = e => {
    if (e.pointerId !== id) return; const [nx, ny] = at(e);
    if (line === undefined) { const dx = nx - x0, dy = ny - y0, far = Math.hypot(dx, dy); if (far < 5) return; const s = dx + dy < 0 ? -1 : 1; line = Math.abs(along(x0, y0, dx, dy)) / far > 0.6 ? null : [s * dx / far, s * dy / far]; } // decided once per touch, so going back and forth stays true
    const d = line ? ((nx - x) * line[0] + (ny - y) * line[1]) / (R * 0.75) : along(nx, ny, nx - x, ny - y) / (easy ? R * 0.75 : Math.max(Math.hypot(nx, ny), R * 0.35)); x = nx; y = ny; if (!d) return; sum += Math.abs(d); send('move', d / (2 * Math.PI) * TURN, e.timeStamp);
  };
  el.addEventListener(window.isSecureContext && 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove', move);
  const up = e => { if (e.pointerId !== id) return; id = null; send('release'); if (e.type === 'pointerup' && performance.now() - t0 < 220 && sum < 0.09) send('tap'); };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('contextmenu', e => e.preventDefault());
}
// Press and hold, for pads and paddles. Works with several fingers at once.
export function press(el, down, up) {
  const on = new Set(); el.addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); el.setPointerCapture(e.pointerId); on.add(e.pointerId); if (on.size === 1) down(); });
  const off = e => { if (on.delete(e.pointerId) && !on.size) up?.(); }; for (const t of ['pointerup', 'pointercancel']) el.addEventListener(t, off); el.addEventListener('contextmenu', e => e.preventDefault());
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.repeat) { e.preventDefault(); down(); } }); el.addEventListener('keyup', e => { if (e.key === 'Enter') up?.(); });
}
