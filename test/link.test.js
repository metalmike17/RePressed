// The phone link: the code survives a restart, the computer can prove it knows it, and disconnecting replaces it.
import test from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { createHmac } from 'node:crypto'; import { createLink } from '../link.js';
const PORT = 4783, lan = Object.values(os.networkInterfaces()).flat().some(a => a.family === 'IPv4' && !a.internal), root = path.join(import.meta.dirname, '..', 'public');
const open = async file => { // plays the part of the decks page
  const link = createLink(root, PORT, file), s = http.createServer().on('upgrade', (q, k, h) => link.attach(q, k, h)); await new Promise(r => s.listen(0, '127.0.0.1', r)); const ws = new WebSocket(`ws://127.0.0.1:${s.address().port}/`), got = []; let wake = () => {}; ws.onmessage = e => { got.push(JSON.parse(e.data)); wake(); }; await new Promise(r => ws.onopen = r);
  return { ws, say: m => ws.send(JSON.stringify(m)), until: async f => { for (;;) { const i = got.findIndex(f); if (i >= 0) return got.splice(0, i + 1).pop(); await new Promise(r => wake = r); } }, end: () => { ws.close(); link.stop(); s.close(); s.closeAllConnections(); } };
};
test('a paired phone finds its way back, until phones are disconnected', { skip: !lan && 'no network', timeout: 15000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repressed-link-')), file = path.join(dir, 'code'), links = async d => { d.say({ phone: true }); return new URL((await d.until(m => m.links)).links[0].url); };
  try {
    let d = await open(file), u = await links(d); const code = u.hash.slice(1), n = 'a'.repeat(24), hello = async q => (await fetch(u.origin + '/hello?n=' + q)).text();
    assert.equal(await hello(n), createHmac('sha256', code).update('repressed:' + n).digest('base64url')); assert.equal((await fetch(u.origin + '/hello?n=short')).status, 404); assert.equal((await fetch(u.origin + '/server.js')).status, 404);
    const phone = new WebSocket(`ws://${u.host}/link?k=${code}`); await new Promise(r => phone.onopen = r); phone.send('{"t":"grab","d":0}'); assert.deepEqual((await d.until(m => m.m)).m, { t: 'grab', d: 0 });
    d.end(); d = await open(file); u = await links(d); assert.equal(u.hash.slice(1), code, 'same code after a restart');
    d.say({ phone: false, forget: true }); await d.until(m => m.phones === 0); const fresh = (await links(d)).hash.slice(1); assert.notEqual(fresh, code);
    const old = new WebSocket(`ws://${u.host}/link?k=${code}`); assert.equal(await new Promise(r => { old.onopen = () => r('open'); old.onerror = () => r('refused'); }), 'refused'); d.end();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
