import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { COUNTRIES } from './public/data.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'countries.json');
const PORT = Number(process.env.PORT || 3060);

fs.mkdirSync(DATA_DIR, { recursive: true });

let db = {
  countries: COUNTRIES.map((c) => ({ code: c.code, splits: 0, steals: 0 })),
  pairs: {}, // "IN:US" -> { steals: 0, splits: 0 }
};

try {
  if (fs.existsSync(DB_FILE)) {
    const loaded = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (loaded?.countries) db = loaded;
  }
} catch {}

function saveDb() {
  try { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); } catch {}
}

function recordRealRound(countryA, moveA, countryB, moveB) {
  const rowA = db.countries.find((c) => c.code === countryA);
  const rowB = db.countries.find((c) => c.code === countryB);
  if (rowA) rowA[moveA === 'steal' ? 'steals' : 'splits'] += 1;
  if (rowB) rowB[moveB === 'steal' ? 'steals' : 'splits'] += 1;

  const k1 = `${countryA}:${countryB}`;
  const k2 = `${countryB}:${countryA}`;
  if (!db.pairs[k1]) db.pairs[k1] = { splits: 0, steals: 0 };
  if (!db.pairs[k2]) db.pairs[k2] = { splits: 0, steals: 0 };
  db.pairs[k1][moveA === 'steal' ? 'steals' : 'splits'] += 1;
  db.pairs[k2][moveB === 'steal' ? 'steals' : 'splits'] += 1;
  saveDb();
}

function getRivalries() {
  return Object.entries(db.pairs)
    .map(([key, v]) => {
      const [a, b] = key.split(':');
      const total = v.splits + v.steals;
      return { a, b, total, aStealsPct: Math.round((v.steals / Math.max(1, total)) * 100) };
    })
    .filter((r) => r.total > 0)
    .sort((x, y) => y.total - x.total)
    .slice(0, 10);
}

// Real human-vs-human matchmaking queue + live online presence
const queue = [];
const rooms = new Map();
const onlineClients = new Set();

function broadcastOnline() {
  const payload = `data: ${JSON.stringify({ online: onlineClients.size })}\n\n`;
  for (const res of onlineClients) {
    try { res.write(payload); } catch { onlineClients.delete(res); }
  }
}

function createRoom(hostCountry, hostKarma) {
  const code = crypto.randomBytes(5).toString('hex');
  const room = {
    code,
    hostCountry,
    hostKarma,
    guestCountry: null,
    guestKarma: null,
    moves: { host: null, guest: null },
    clients: new Set(),
    updatedAt: Date.now(),
  };
  rooms.set(code, room);
  return room;
}

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (now - room.updatedAt > 20 * 60_000) {
      room.clients.forEach((r) => r.end());
      rooms.delete(code);
    }
  }
}, 60_000).unref();

const hits = new Map();
function rateLimit(ip, limit = 160, windowMs = 60_000) {
  const now = Date.now();
  const entry = hits.get(ip) || { count: 0, resetAt: now + windowMs };
  if (now > entry.resetAt) { entry.count = 0; entry.resetAt = now + windowMs; }
  entry.count += 1;
  hits.set(ip, entry);
  return entry.count <= limit;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 20_000) reject(new Error('Too large')); });
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function broadcast(room, payload) {
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of room.clients) client.write(msg);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

http.createServer(async (req, res) => {
  const ip = req.socket.remoteAddress || 'unknown';
  if (!rateLimit(ip)) return sendJson(res, 429, { error: 'Rate limited' });

  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;

  try {
    if (p === '/api/health') return sendJson(res, 200, { ok: true, online: onlineClients.size, rooms: rooms.size, queued: queue.length });
    if (p === '/api/presence' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      onlineClients.add(res);
      broadcastOnline();
      req.on('close', () => {
        onlineClients.delete(res);
        broadcastOnline();
      });
      return;
    }
    if (p === '/api/region' && req.method === 'GET') {
      const cf = req.headers['cf-ipcountry'] || req.headers['x-vercel-ip-country'] || req.headers['x-country-code'] || '';
      const code = String(cf).toUpperCase();
      const valid = db.countries.some((c) => c.code === code) ? code : null;
      return sendJson(res, 200, { countryCode: valid });
    }
    if (p === '/api/countries' && req.method === 'GET') {
      return sendJson(res, 200, { countries: db.countries, rivalries: getRivalries() });
    }

    // Real Matchmaking Queue
    if (p === '/api/queue/join' && req.method === 'POST') {
      const { countryCode, karma } = await readJson(req);
      const waiting = queue.shift();
      if (waiting) {
        const room = createRoom(waiting.countryCode, waiting.karma);
        room.guestCountry = countryCode || 'US';
        room.guestKarma = karma || '😇 New Player';
        if (waiting.res) {
          waiting.res.write(`data: ${JSON.stringify({
            type: 'matched',
            roomCode: room.code,
            role: 'host',
            oppCountry: room.guestCountry,
            oppKarma: room.guestKarma,
          })}\n\n`);
          waiting.res.end();
        }
        return sendJson(res, 200, {
          matched: true,
          roomCode: room.code,
          role: 'guest',
          oppCountry: room.hostCountry,
          oppKarma: room.hostKarma,
        });
      }
      const queueId = crypto.randomBytes(5).toString('hex');
      queue.push({ id: queueId, countryCode: countryCode || 'IN', karma: karma || '😇 New Player', res: null });
      return sendJson(res, 200, { matched: false, queueId });
    }

    if (p === '/api/queue/leave' && req.method === 'POST') {
      const { queueId } = await readJson(req);
      const idx = queue.findIndex((q) => q.id === queueId);
      if (idx >= 0) queue.splice(idx, 1);
      return sendJson(res, 200, { ok: true });
    }

    const qSse = p.match(/^\/api\/queue\/([a-z0-9]+)\/events$/i);
    if (qSse && req.method === 'GET') {
      const entry = queue.find((q) => q.id === qSse[1]);
      if (!entry) return sendJson(res, 404, { error: 'Not queued' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      entry.res = res;
      req.on('close', () => {
        const idx = queue.findIndex((q) => q.id === qSse[1]);
        if (idx >= 0) queue.splice(idx, 1);
      });
      return;
    }

    // Friend ?vs= rooms
    if (p === '/api/rooms' && req.method === 'POST') {
      const { countryCode, karma } = await readJson(req);
      const room = createRoom(countryCode || 'IN', karma || '😇 New Player');
      return sendJson(res, 201, { code: room.code });
    }

    const joinM = p.match(/^\/api\/rooms\/([a-z0-9]+)\/join$/i);
    if (joinM && req.method === 'POST') {
      const room = rooms.get(joinM[1]);
      if (!room || room.guestCountry) return sendJson(res, 404, { error: 'Room unavailable' });
      const { countryCode, karma } = await readJson(req);
      room.guestCountry = countryCode || 'US';
      room.guestKarma = karma || '😇 New Player';
      room.updatedAt = Date.now();
      broadcast(room, { type: 'start', guestCountry: room.guestCountry, guestKarma: room.guestKarma });
      return sendJson(res, 200, { hostCountry: room.hostCountry, hostKarma: room.hostKarma });
    }

    const sseM = p.match(/^\/api\/rooms\/([a-z0-9]+)\/events$/i);
    if (sseM && req.method === 'GET') {
      const room = rooms.get(sseM[1]);
      if (!room) return sendJson(res, 404, { error: 'Not found' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      room.clients.add(res);
      req.on('close', () => room.clients.delete(res));
      return;
    }

    const bluffM = p.match(/^\/api\/rooms\/([a-z0-9]+)\/bluff$/i);
    if (bluffM && req.method === 'POST') {
      const room = rooms.get(bluffM[1]);
      if (!room) return sendJson(res, 404, { error: 'Not found' });
      const { side, text } = await readJson(req);
      broadcast(room, { type: 'bluff', side, text: String(text || '').slice(0, 32) });
      return sendJson(res, 200, { ok: true });
    }

    const moveM = p.match(/^\/api\/rooms\/([a-z0-9]+)\/move$/i);
    if (moveM && req.method === 'POST') {
      const room = rooms.get(moveM[1]);
      if (!room) return sendJson(res, 404, { error: 'Not found' });
      const { side, move } = await readJson(req);
      if ((side !== 'host' && side !== 'guest') || (move !== 'split' && move !== 'steal')) {
        return sendJson(res, 400, { error: 'Invalid' });
      }
      room.moves[side] = move;
      room.updatedAt = Date.now();
      if (room.moves.host && room.moves.guest) {
        recordRealRound(room.hostCountry, room.moves.host, room.guestCountry, room.moves.guest);
        broadcast(room, { type: 'reveal', hostMove: room.moves.host, guestMove: room.moves.guest });
        room.moves = { host: null, guest: null };
      }
      return sendJson(res, 200, { ok: true });
    }

    const relPath = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
    const filePath = path.resolve(PUBLIC_DIR, relPath);
    if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
      return fs.createReadStream(filePath).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(path.join(PUBLIC_DIR, 'index.html')).pipe(res);
  } catch (err) {
    return sendJson(res, 500, { error: err.message });
  }
}).listen(PORT, () => {
  console.log(`Split or Steal running at http://localhost:${PORT}`);
});
