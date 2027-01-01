// Lets a phone on the same network work the turntables. Nothing listens on the network until
// the decks ask for it, only the phone page is served there, and control needs the secret in
// the QR code. The phone sends finger movements; sound and songs never leave the computer.
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// ---------- a small WebSocket server ----------
export function accept(req, socket, head, onText, onClose, max = 4096) {
  const key = req.headers['sec-websocket-key']; if (!key || req.headers.upgrade?.toLowerCase() !== 'websocket') { socket.destroy(); return null; }
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
  socket.setNoDelay(true); socket.setTimeout(0); let buf = Buffer.alloc(0), parts = [], size = 0, done = false;
  const frame = (op, b) => { if (done || socket.destroyed) return; const n = b.length, h = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : null; if (!h) { const big = Buffer.alloc(10); big[0] = 0x80 | op; big[1] = 127; big.writeBigUInt64BE(BigInt(n), 2); socket.write(Buffer.concat([big, b])); } else socket.write(Buffer.concat([h, b])); };
  const close = () => { if (done) return; frame(8, Buffer.alloc(0)); done = true; socket.end(); onClose(); };
  const read = d => {
    buf = buf.length ? Buffer.concat([buf, d]) : d;
    while (!done && buf.length >= 2) {
      const fin = buf[0] & 0x80, op = buf[0] & 15, masked = buf[1] & 0x80; let n = buf[1] & 127, at = 2; if (!masked || buf[0] & 0x70) return close();
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; } else if (n === 127) return close();
      if (n + size > max) return close(); if (buf.length < at + 4 + n) return;
      const mask = buf.subarray(at, at + 4), body = Buffer.from(buf.subarray(at + 4, at + 4 + n)); for (let i = 0; i < n; i++) body[i] ^= mask[i & 3]; buf = buf.subarray(at + 4 + n);
      if (op === 8) return close(); if (op === 9) { frame(10, body); continue; } if (op === 10) continue; if (op > 1) return close();
      parts.push(body); size += n; if (fin) { const t = Buffer.concat(parts).toString(); parts = []; size = 0; onText(t); }
    }
  };
  let heard = Date.now(); const beat = setInterval(() => { if (Date.now() - heard > 7000) socket.destroy(); else frame(9, Buffer.alloc(0)); }, 2000); // notices a phone that walked out of range
  socket.on('data', d => { heard = Date.now(); read(d); }); socket.on('error', () => {}); socket.on('end', () => socket.end()); socket.on('close', () => { clearInterval(beat); if (!done) { done = true; onClose(); } }); if (head?.length) read(head);
  return { send: t => { if (socket.writableLength < 65536) frame(1, Buffer.from(t)); }, close }; // a stalled phone misses updates, it does not queue them
}

// ---------- QR code: version 4, low correction, up to 78 characters ----------
export function qr(text) {
  const data = Buffer.from(text), N = 33; if (data.length > 78) throw new Error('Too long for the code'); const bits = [], put = (v, n) => { while (n--) bits.push(v >> n & 1); };
  put(4, 4); put(data.length, 8); for (const b of data) put(b, 8); put(0, Math.min(4, 640 - bits.length)); while (bits.length % 8) bits.push(0); for (let p = 0xec; bits.length < 640; p ^= 0xec ^ 0x11) put(p, 8);
  const words = Array.from({ length: 80 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2)), exp = [], log = []; for (let i = 0, x = 1; i < 255; i++) { exp[i] = x; log[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
  const mul = (a, b) => a && b ? exp[(log[a] + log[b]) % 255] : 0; let gen = [1]; for (let i = 0; i < 20; i++) { const g = new Array(gen.length + 1).fill(0); gen.forEach((c, j) => { g[j] ^= c; g[j + 1] ^= mul(c, exp[i]); }); gen = g; }
  const rest = [...words, ...new Array(20).fill(0)]; for (let i = 0; i < 80; i++) { const c = rest[i]; if (c) gen.forEach((g, j) => rest[i + j] ^= mul(g, c)); }
  const stream = [...words, ...rest.slice(80)].flatMap(w => [7, 6, 5, 4, 3, 2, 1, 0].map(i => w >> i & 1)), m = Array.from({ length: N }, () => new Array(N).fill(null)), set = (x, y, v) => { if (x >= 0 && y >= 0 && x < N && y < N) m[y][x] = v ? 1 : 0; };
  for (const [cx, cy] of [[3, 3], [N - 4, 3], [3, N - 4]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const r = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, r !== 2 && r !== 4); }
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(26 + x, 26 + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  for (let i = 8; i < N - 8; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  let f = 1 << 3; let r = f << 10; for (let i = 14; i >= 10; i--) if (r >> i & 1) r ^= 0x537 << (i - 10); f = (f << 10 | r) ^ 0x5412; const fb = i => f >> i & 1; // low correction, mask 0
  for (let i = 0; i < 6; i++) set(8, i, fb(i)); set(8, 7, fb(6)); set(8, 8, fb(7)); set(7, 8, fb(8)); for (let i = 9; i < 15; i++) set(14 - i, 8, fb(i)); for (let i = 0; i < 8; i++) set(N - 1 - i, 8, fb(i)); for (let i = 8; i < 15; i++) set(8, N - 15 + i, fb(i)); set(8, N - 8, 1);
  let k = 0, up = true; for (let x = N - 1; x > 0; x -= 2) { if (x === 6) x--; for (let j = 0; j < N; j++) { const y = up ? N - 1 - j : j; for (const q of [x, x - 1]) if (m[y][q] === null) m[y][q] = (stream[k++] || 0) ^ ((q + y) % 2 === 0 ? 1 : 0); } up = !up; }
  let d = ''; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (m[y][x]) d += `M${x + 4} ${y + 4}h1v1h-1z`; return { size: N + 8, path: d };
}

// ---------- pairing and relay ----------
const SERVED = { '/': ['phone.html', 'text/html; charset=utf-8'], '/phone.js': ['phone.js', 'text/javascript'], '/platter.js': ['platter.js', 'text/javascript'], '/icon.svg': ['icon.svg', 'image/svg+xml'] };
function places() { // a phone sharing its connection over USB, and the home network; not virtual machines or VPNs
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, l]) => l.filter(a => a.family === 'IPv4' && !a.internal).map(a => ({ name, ...a }))).filter(a => !/^(virbr|docker|br-|veth|vmnet|vbox|virtualbox|vmware|tun|tap|wg|tailscale|zerotier|zt)/i.test(a.name));
  const usb = a => { try { return /^(rndis_host|ipheth|cdc_ncm|cdc_ether|cdc_eem)$/.test(path.basename(fs.readlinkSync(`/sys/class/net/${a.name}/device/driver`))); } catch { return false; } };
  if (process.platform === 'win32') return all.sort((a, b) => /^wi-?fi/i.test(b.name) - /^wi-?fi/i.test(a.name)).slice(0, 3).map(a => ({ ...a, kind: a.name })); // Windows does not say which one is a phone
  const cable = all.find(usb), home = all.filter(a => !usb(a)).sort((a, b) => /^wl/.test(a.name) - /^wl/.test(b.name))[0]; return [cable && { kind: 'USB cable', ...cable }, home && { kind: 'Wi-Fi', ...home }].filter(Boolean);
}
// The pairing code is kept in `file`, so a phone that was paired once can find its way back. "Disconnect phones" makes a new one.
export function createLink(root, port, file) {
  let secret; const renew = () => { secret = randomBytes(12).toString('base64url'); if (file) try { fs.writeFileSync(file, secret, { mode: 0o600 }); } catch {} };
  try { const s = fs.readFileSync(file, 'utf8').trim(); if (/^[\w-]{16}$/.test(s)) secret = s; } catch {} if (!secret) renew();
  const phones = new Map(); let desk = null, next = 1;
  const toDesk = m => desk?.send(JSON.stringify(m)), good = k => { const a = Buffer.from(String(k || '')), b = Buffer.from(secret); return a.length === b.length && timingSafeEqual(a, b); };
  const servers = new Map(); // one per address
  const stop = () => { for (const p of [...phones.values()]) p.close(); phones.clear(); for (const s of servers.values()) { s.close(); s.closeAllConnections(); } servers.clear(); };
  function listen(where) {
    const s = http.createServer((req, res) => { 
      const ask = req.method === 'GET' && /^\/hello\?n=([\w-]{16,64})$/.exec(req.url); // proves to the phone app that this is its computer, without either side saying the code out loud
      if (ask) { const o = createHmac('sha256', secret).update('repressed:' + ask[1]).digest('base64url'); res.writeHead(200, { 'content-type': 'text/plain', 'content-length': o.length, connection: 'close' }); return res.end(o); }
      const f = req.method === 'GET' && SERVED[req.url.split('?')[0]]; if (!f) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': f[1], 'cache-control': 'no-cache', 'referrer-policy': 'no-referrer' }); fs.createReadStream(path.join(root, f[0])).pipe(res); });
    s.on('upgrade', (req, socket, head) => {
      socket.on('error', () => {}); let u; try { u = new URL(req.url, 'http://x'); } catch { return socket.destroy(); } if (u.pathname !== '/link' || !good(u.searchParams.get('k')) || phones.size >= 4) return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      const id = next++, p = accept(req, socket, head, t => { let m; try { m = JSON.parse(t); } catch { return; } if (m && typeof m === 'object' && !Array.isArray(m)) toDesk({ from: id, m }); }, () => { phones.delete(id); toDesk({ gone: id, phones: phones.size }); });
      if (p) { phones.set(id, p); toDesk({ phones: phones.size }); }
    });
    return new Promise((ok, no) => { s.once('error', no); s.listen(port, where, () => { s.on('error', () => {}); ok(s); }); });
  }
  async function start() {
    const all = places(); if (!all.length) throw new Error('This computer is not on a network'); let wall = false; try { wall = /^ENABLED=yes/m.test(fs.readFileSync('/etc/ufw/ufw.conf', 'utf8')); } catch {}
    for (const [at, s] of servers) if (!all.some(a => a.address === at)) { s.close(); servers.delete(at); }
    for (const a of all) if (!servers.has(a.address)) servers.set(a.address, await listen(a.address));
    return all.map(a => { const url = `http://${a.address}:${port}/#${secret}`, mask = a.netmask.split('.').map(Number), base = a.address.split('.').map((x, i) => x & mask[i]).join('.'), bits = mask.reduce((n, b) => n + b.toString(2).replace(/0/g, '').length, 0); return { kind: a.kind, windows: process.platform === 'win32', url, qr: qr(url), firewall: wall ? a.kind === 'Wi-Fi' ? `sudo ufw allow from ${base}/${bits} to any port ${port} proto tcp` : `sudo ufw allow in on ${a.name} to any port ${port} proto tcp` : null }; });
  }
  return {
    attach(req, socket, head) { // the decks page on this computer
      const me = accept(req, socket, head, async t => { let m; try { m = JSON.parse(t); } catch { return; } if (desk !== me) return; if (m.phone === true) { try { toDesk({ links: await start(), phones: phones.size }); } catch (e) { toDesk({ linkError: e.code === 'EADDRINUSE' ? 'Another program is using the phone port' : e.message }); } } else if (m.phone === false) { stop(); if (m.forget) renew(); toDesk({ phones: 0 }); } else if (m.state) { const s = JSON.stringify(m.state); for (const p of phones.values()) p.send(s); } }, () => { if (desk === me) { desk = null; stop(); } }, 65536);
      if (me) { const old = desk; desk = me; old?.close(); }
    }, stop,
  };
}
