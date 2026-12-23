const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };

function lanIP() {
  const c = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) c.push(i.address);
  return c.find(a => /^192\.168\./.test(a)) || c.find(a => /^10\./.test(a)) || c.find(a => /^172\.(1[6-9]|2\d|3[01])\./.test(a)) || c[0] || 'localhost';
}
const BASE = `http://${lanIP()}:${PORT}`;
const JOIN_URL = `${BASE}/controller.html`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, BASE);
  if (url.pathname === '/api/info') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ joinUrl: JOIN_URL, qr: await QRCode.toDataURL(JOIN_URL, { margin: 1, width: 360 }) }));
  }
  let p = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = path.normalize(path.join(PUB, p));
  if (!file.startsWith(PUB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; return res.end('Not found'); }
  res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

// ---- Relay: one host (laptop) <-> many phones ----
const wss = new WebSocketServer({ server });
let host = null;
let slots = 4;
let locked = false; // no new players once game started
const phones = new Map(); // id -> ws
const send = (ws, m) => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));

wss.on('connection', (ws, req) => {
  const q = new URL(req.url, BASE).searchParams;
  if (q.get('role') === 'host') {
    if (host) { try { host.close(); } catch {} }
    host = ws;
    phones.forEach((p, id) => { send(host, { t: 'join', id, name: p.name }); });
    ws.alive = undefined;
    ws.on('message', raw => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (m.t === 'setup') { slots = m.slots; locked = !!m.locked; if (!m.keep) { phones.forEach(p => p.close()); phones.clear(); } }
      else if (m.t === 'lock') locked = !!m.locked;
      else if (m.t === 'to') send(phones.get(m.id), m.msg);
      else if (m.t === 'all') phones.forEach(p => send(p, m.msg));
    });
    ws.on('close', () => { if (host === ws) host = null; });
    return;
  }
  // phone
  let id = parseInt(q.get('id'));
  const name = (q.get('name') || '').slice(0, 12);
  const existing = phones.get(id);
  if (!host) { send(ws, { t: 'error', msg: 'صفحه اصلی بازی باز نیست' }); return ws.close(); }
  if (!phones.has(id)) {
    if (locked) { send(ws, { t: 'error', msg: 'بازی شروع شده است' }); return ws.close(); }
    id = 1; while (phones.has(id)) id++;
    if (id > slots) { send(ws, { t: 'error', msg: 'ظرفیت بازی پر است' }); return ws.close(); }
  } else { const old = phones.get(id); clearTimeout(old.grace); old.replaced = true; try { old.close(); } catch {} }
  ws.name = name || `بازیکن ${id}`;
  phones.set(id, ws);
  send(ws, { t: 'welcome', id });
  send(host, { t: 'join', id, name: ws.name });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    m.id = id; send(host, m);
  });
  ws.alive = true; ws.on('pong', () => { ws.alive = true; });
  ws.on('close', () => {
    // keep the slot for a while so the phone can reconnect (screen lock, Wi-Fi blip)
    if (phones.get(id) !== ws || ws.replaced) return;
    ws.grace = setTimeout(() => {
      if (phones.get(id) === ws) { phones.delete(id); send(host, { t: 'leave', id }); }
    }, locked ? 30000 : 6000);
  });
});

// heartbeat: keeps connections alive and detects dead ones
setInterval(() => {
  wss.clients.forEach(ws => {
    if (ws.alive === false) return ws.terminate();
    if (ws.alive !== undefined) ws.alive = false;
    try { ws.ping(); } catch {}
  });
}, 10000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  Shooter Royal\n  Open on laptop:  http://localhost:${PORT}\n  Phones join at:  ${JOIN_URL}\n`);
});
