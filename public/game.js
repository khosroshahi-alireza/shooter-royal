const $ = id => document.getElementById(id);
const COLORS = ['#ff5a5a', '#4da3ff', '#5be37d', '#ffd23f', '#c77dff', '#ff9f43', '#2ee6d6', '#ff7ac8', '#b8e04a', '#ffffff'];
const TEAM_COLORS = ['#ff5a5a', '#4da3ff'];
const W = 1600, H = 900;
const WALLS = [[0, 0, W, 30], [0, H - 30, W, 30], [0, 0, 30, H], [W - 30, 0, 30, H],
  [300, 200, 40, 200], [1260, 500, 40, 200], [700, 120, 200, 40], [700, 740, 200, 40], [500, 420, 120, 40],
  [980, 440, 120, 40], [780, 350, 40, 200], [150, 600, 200, 40], [1250, 260, 200, 40]];
const BARRELS = [[560, 250], [1040, 650], [400, 700], [1200, 200], [800, 620], [800, 280]];
const SPAWNS = [[100, 100], [1500, 800], [1500, 100], [100, 800], [800, 80], [800, 820], [100, 450], [1500, 450], [450, 300], [1150, 600]];
const BR = 24, PR = 18, SPEED = 230, BSPEED = 650, DMG = 25, COOLDOWN = 0.33;

const MAXAMMO = 12, REGEN = 3, ITEM_EVERY = 5, MAX_ITEMS = 5, ITEM_R = 16;
const ITEMS = {
  ammo: { icon: '🔫', color: '#ffd23f' }, shield: { icon: '🛡️', color: '#4da3ff' },
  speed: { icon: '⚡', color: '#2ee6d6' }, heal: { icon: '❤️', color: '#ff5a5a' }, rapid: { icon: '🔥', color: '#ff9f43' }
};
let items = [], itemTimer = 3;
let slots = 4, teamsMode = false, ws, lobby = {}, players = [], bullets = [], state = 'setup', raf, last = 0;

// ---------- setup ----------
function buildNums() {
  $('nums').innerHTML = '';
  for (let n = 2; n <= 10; n++) {
    const b = document.createElement('button'); b.textContent = n.toLocaleString('fa-IR');
    if (n === slots) b.className = 'on';
    b.onclick = () => { slots = n; buildNums(); };
    $('nums').append(b);
  }
}
buildNums();
function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === id)); }

let reconnecting = false;
function connectHost() {
  ws = new WebSocket(`ws://${location.host}/?role=host`);
  ws.onopen = () => ws.send(JSON.stringify({ t: 'setup', slots, locked: state === 'game' || state === 'over', keep: reconnecting }));
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.t === 'join') { lobby[m.id] = m.name; if (state === 'game') return; renderLobby(); }
    else if (m.t === 'leave') {
      delete lobby[m.id];
      const p = players.find(p => p.id === m.id);
      if (p) p.in = { move: { x: 0, y: 0 }, aim: { x: 0, y: 0 }, fire: false };
      renderLobby();
    } else if (m.t === 'input') {
      const p = players.find(p => p.id === m.id);
      if (p) p.in = m;
    }
  };
  ws.onclose = () => { if (state !== 'setup') { reconnecting = true; setTimeout(connectHost, 1000); } };
}
const to = (id, msg) => ws.send(JSON.stringify({ t: 'to', id, msg }));

$('go').onclick = async () => {
  teamsMode = $('teams').checked; lobby = {}; state = 'lobby';
  const info = await (await fetch('/api/info')).json();
  $('qr').src = info.qr; $('url').textContent = info.joinUrl;
  show('lobby'); reconnecting = false; connectHost(); renderLobby();
};
$('back').onclick = () => { reconnecting = false; state = 'setup'; if (ws) ws.close(); show('setup'); };
function renderLobby() {
  const n = Object.keys(lobby).length;
  $('count').textContent = `${n.toLocaleString('fa-IR')} از ${slots.toLocaleString('fa-IR')} بازیکن وصل شدند`;
  $('slots').innerHTML = '';
  for (let i = 1; i <= slots; i++) {
    const d = document.createElement('div'); d.className = 'slot';
    if (lobby[i]) { d.className += ' in'; d.style.borderColor = COLORS[i - 1]; d.textContent = '📱 ' + lobby[i]; }
    else d.textContent = 'منتظر گوشی…';
    $('slots').append(d);
  }
  $('start').disabled = n < 2;
  if (state === 'lobby' && n === slots) setTimeout(() => { if (state === 'lobby' && Object.keys(lobby).length === slots) startGame(); }, 1200);
}
$('start').onclick = startGame;

// ---------- game ----------
const cv = $('cv'), ctx = cv.getContext('2d');
function startGame() {
  const ids = Object.keys(lobby).map(Number).sort((a, b) => a - b);
  if (ids.length < 2) return;
  state = 'game';
  ws.send(JSON.stringify({ t: 'lock', locked: true }));
  const spawns = SPAWNS.slice().sort(() => Math.random() - .5);
  players = ids.map((id, i) => ({
    id, name: lobby[id], team: teamsMode ? i % 2 : i, color: teamsMode ? TEAM_COLORS[i % 2] : COLORS[id - 1],
    x: spawns[i][0], y: spawns[i][1], hp: 100, ammo: MAXAMMO, regen: 0, shield: 0, speedT: 0, rapidT: 0, cd: 0, ang: 0, in: { move: { x: 0, y: 0 }, aim: { x: 0, y: 0 }, fire: false }
  }));
  bullets = []; items = []; itemTimer = 3; $('over').style.display = 'none';
  show('game'); resize();
  ws.send(JSON.stringify({ t: 'all', msg: { t: 'hide' } }));
  players.forEach(sync);
  last = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
}
function sync(p) {
  to(p.id, { t: 'state', name: p.name, color: p.color, hp: p.hp, alive: p.hp > 0, ammo: p.ammo, maxAmmo: MAXAMMO,
    shield: p.shield, speed: p.speedT > 0, rapid: p.rapidT > 0 });
}
function freeSpot() {
  for (let i = 0; i < 50; i++) {
    const x = 80 + Math.random() * (W - 160), y = 80 + Math.random() * (H - 160), q = { x, y };
    if (!WALLS.some(w => circleRect(x, y, ITEM_R + 6, w)) && !BARRELS.some(([bx, by]) => Math.hypot(x - bx, y - by) < BR + ITEM_R + 6)
      && !items.some(it => Math.hypot(it.x - x, it.y - y) < 80)) return q;
  }
  return null;
}
function pickup(p, it) {
  if (it.type === 'ammo') p.ammo = MAXAMMO;
  else if (it.type === 'shield') p.shield = 50;
  else if (it.type === 'speed') p.speedT = 6;
  else if (it.type === 'heal') p.hp = Math.min(100, p.hp + 50);
  else if (it.type === 'rapid') p.rapidT = 6;
  to(p.id, { t: 'vibrate', ms: 40 });
}
function resize() { cv.width = innerWidth; cv.height = innerHeight; }
addEventListener('resize', resize);

function circleRect(x, y, r, [rx, ry, rw, rh]) {
  const cx = Math.max(rx, Math.min(x, rx + rw)), cy = Math.max(ry, Math.min(y, ry + rh));
  const dx = x - cx, dy = y - cy, d2 = dx * dx + dy * dy;
  if (d2 >= r * r) return null;
  if (d2 === 0) return { x: 0, y: -1, d: r };
  const d = Math.sqrt(d2); return { x: dx / d, y: dy / d, d: r - d };
}
function push(p, r) {
  for (const w of WALLS) { const c = circleRect(p.x, p.y, r, w); if (c) { p.x += c.x * c.d; p.y += c.y * c.d; } }
  for (const [bx, by] of BARRELS) {
    const dx = p.x - bx, dy = p.y - by, d = Math.hypot(dx, dy), m = r + BR;
    if (d < m && d > 0) { p.x = bx + dx / d * m; p.y = by + dy / d * m; }
  }
}
function step(dt) {
  for (const p of players) {
    if (p.hp <= 0) continue;
    if (p.speedT > 0) p.speedT -= dt;
    if (p.rapidT > 0) p.rapidT -= dt;
    if (p.ammo < MAXAMMO && (p.regen += dt) >= REGEN) { p.regen = 0; p.ammo++; }
    const i = p.in, mv = Math.hypot(i.move.x, i.move.y), k = Math.min(1, mv);
    if (mv > .05) { const sp = SPEED * (p.speedT > 0 ? 1.6 : 1); p.x += i.move.x / mv * k * sp * dt; p.y += i.move.y / mv * k * sp * dt; }
    push(p, PR);
    const am = Math.hypot(i.aim.x, i.aim.y);
    if (am > .1) p.ang = Math.atan2(i.aim.y, i.aim.x);
    else if (mv > .05) p.ang = Math.atan2(i.move.y, i.move.x);
    p.cd -= dt;
    if (i.fire && p.cd <= 0 && p.ammo > 0) {
      p.cd = p.rapidT > 0 ? COOLDOWN / 2 : COOLDOWN; p.ammo--;
      bullets.push({ x: p.x + Math.cos(p.ang) * 26, y: p.y + Math.sin(p.ang) * 26, vx: Math.cos(p.ang) * BSPEED, vy: Math.sin(p.ang) * BSPEED, from: p, life: 1.2 });
    }
    if (!p.syncT || (p.syncT -= dt) <= 0) { p.syncT = 0.25; sync(p); }
  }
  for (const b of bullets) {
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (WALLS.some(w => circleRect(b.x, b.y, 4, w)) || BARRELS.some(([x, y]) => Math.hypot(b.x - x, b.y - y) < BR + 4)) b.life = 0;
    for (const p of players) {
      if (p.hp > 0 && p.team !== b.from.team && Math.hypot(b.x - p.x, b.y - p.y) < PR + 4) {
        b.life = 0; let d = DMG; if (p.shield > 0) { const a = Math.min(p.shield, d); p.shield -= a; d -= a; }
        p.hp = Math.max(0, p.hp - d); sync(p);
        to(p.id, { t: 'vibrate', ms: p.hp > 0 ? 80 : 400 });
        break;
      }
    }
  }
  bullets = bullets.filter(b => b.life > 0);
  itemTimer -= dt;
  if (itemTimer <= 0) { itemTimer = ITEM_EVERY; if (items.length < MAX_ITEMS) { const q = freeSpot(), ks = Object.keys(ITEMS); if (q) items.push({ ...q, type: ks[Math.floor(Math.random() * ks.length)], age: 0 }); } }
  for (const it of items) { it.age += dt; for (const p of players) if (p.hp > 0 && !it.taken && Math.hypot(p.x - it.x, p.y - it.y) < PR + ITEM_R) { it.taken = true; pickup(p, it); sync(p); } }
  items = items.filter(it => !it.taken && it.age < 25);
  const alive = players.filter(p => p.hp > 0), teams = new Set(alive.map(p => p.team));
  if (teams.size <= 1) endGame(alive[0]);
}
function endGame(w) {
  state = 'over';
  $('winner').textContent = !w ? 'مساوی!' : teamsMode ? `تیم ${w.team ? 'آبی' : 'قرمز'} برنده شد! 🏆` : `${w.name} برنده شد! 🏆`;
  $('winner').style.color = w ? w.color : '#fff';
  $('over').style.display = 'flex';
  players.forEach(p => to(p.id, { t: 'msg', text: w && w.team === p.team ? '🏆 بردی!' : 'باختی 😅' }));
}
$('again').onclick = () => { $('over').style.display = 'none'; if (ws.readyState === 1) startGame(); };
$('menu').onclick = () => { reconnecting = false; $('over').style.display = 'none'; state = 'setup'; ws.close(); show('setup'); };

function loop(t) {
  const dt = Math.min(.05, (t - last) / 1000); last = t;
  if (state === 'game') step(dt);
  draw();
  if (state === 'game' || state === 'over') raf = requestAnimationFrame(loop);
}
function draw() {
  const s = Math.min(cv.width / W, cv.height / H);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#120a26'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.setTransform(s, 0, 0, s, (cv.width - W * s) / 2, (cv.height - H * s) / 2);
  ctx.fillStyle = '#e2a94a'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#00000012'; for (let x = 0; x < W; x += 80) for (let y = 0; y < H; y += 80) if ((x + y) / 80 % 2) ctx.fillRect(x, y, 80, 80);
  for (const [x, y, w, h] of WALLS) { ctx.fillStyle = '#b5532f'; ctx.fillRect(x, y, w, h); ctx.strokeStyle = '#7a2f17'; ctx.lineWidth = 3; ctx.strokeRect(x, y, w, h); }
  for (const [x, y] of BARRELS) { ctx.fillStyle = '#8a4a22'; ctx.beginPath(); ctx.arc(x, y, BR, 0, 7); ctx.fill(); ctx.strokeStyle = '#4b250d'; ctx.lineWidth = 4; ctx.stroke(); ctx.beginPath(); ctx.arc(x, y, BR * .6, 0, 7); ctx.stroke(); }
  for (const it of items) {
    const pul = 1 + Math.sin(it.age * 5) * .12, I = ITEMS[it.type];
    ctx.globalAlpha = it.age > 20 && Math.floor(it.age * 4) % 2 ? .4 : 1;
    ctx.fillStyle = I.color + '55'; ctx.strokeStyle = I.color; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(it.x, it.y, ITEM_R * pul + 4, 0, 7); ctx.fill(); ctx.stroke();
    ctx.font = '22px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.fillText(I.icon, it.x, it.y + 8); ctx.globalAlpha = 1;
  }
  ctx.fillStyle = '#fff6a0'; for (const b of bullets) { ctx.beginPath(); ctx.arc(b.x, b.y, 5, 0, 7); ctx.fill(); }
  for (const p of players) {
    if (p.hp <= 0) { ctx.globalAlpha = .35; ctx.font = '30px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('💀', p.x, p.y + 10); ctx.globalAlpha = 1; continue; }
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.ang);
    ctx.fillStyle = '#333'; ctx.fillRect(8, -5, 28, 10);
    ctx.restore();
    ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, PR, 0, 7); ctx.fill(); ctx.strokeStyle = '#000a'; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(p.x + Math.cos(p.ang) * 7, p.y + Math.sin(p.ang) * 7, 5, 0, 7); ctx.fill();
    if (p.shield > 0) { ctx.strokeStyle = '#4da3ffcc'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(p.x, p.y, PR + 6, 0, 7); ctx.stroke(); }
    if (p.speedT > 0 || p.rapidT > 0) { ctx.font = '14px sans-serif'; ctx.fillText((p.speedT > 0 ? '⚡' : '') + (p.rapidT > 0 ? '🔥' : ''), p.x, p.y + 38); }
    ctx.fillStyle = '#0008'; ctx.fillRect(p.x - 22, p.y - 36, 44, 7);
    ctx.fillStyle = p.hp > 50 ? '#16b57d' : p.hp > 25 ? '#f5b800' : '#ff4d4d'; ctx.fillRect(p.x - 22, p.y - 36, 44 * p.hp / 100, 7);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 15px Vazirmatn,sans-serif'; ctx.textAlign = 'center'; ctx.fillText(p.name + ' · ' + p.ammo + '🔫', p.x, p.y - 42);
  }
}
