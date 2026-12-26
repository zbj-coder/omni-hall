/**
 * 棋路 · 国际象棋学习室 —— 轻量自建 API
 * 零第三方依赖，Node.js 18+ 可直接运行。
 *
 * 接口：
 *   GET  /api/health
 *   POST /api/players
 *   GET  /api/players/:id
 *   POST /api/matches
 *   GET  /api/leaderboard?limit=100
 *   GET  /api/matches?playerId=...&limit=50
 *
 * 说明：这是休闲对局排行榜 API。playerId 由浏览器生成，暂无账号密码、
 * 服务端棋谱仲裁和防作弊；正式公开运营建议替换为数据库并增加鉴权。
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const PUBLIC_DIR = process.env.PUBLIC_DIR || path.join(__dirname, 'public');
const MAX_BODY = 4 * 1024 * 1024;
const MAX_MATCHES_STORED = Number(process.env.MAX_MATCHES_STORED || 5000);

const ALLOWED_ORIGIN = process.env.CORS_ORIGIN || '*';
const VALID_RESULTS = new Set(['win', 'loss', 'draw']);
const VALID_MODES = new Set(['ai', 'friend-p2p', 'friend-local', 'local', 'puzzle']);

// 轻量内存限流：仅限制 POST 写入，按 IP 每分钟计数（休闲局足够，重启清零）
const POST_WINDOW_MS = 60 * 1000;
const POST_MAX_PER_WINDOW = Number(process.env.POST_RATE_LIMIT || 40);
const postHits = new Map();
function isPostRateLimited(req) {
  if (req.method !== 'POST') return false;
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = fwd || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  let hits = postHits.get(ip);
  if (!hits) { hits = []; postHits.set(ip, hits); }
  while (hits.length && now - hits[0] > POST_WINDOW_MS) hits.shift();
  hits.push(now);
  if (postHits.size > 5000) {
    for (const [key, arr] of postHits) {
      if (!arr.length || now - arr[arr.length - 1] > POST_WINDOW_MS) postHits.delete(key);
    }
  }
  return hits.length > POST_MAX_PER_WINDOW;
}

let db = { players: {}, matches: [] };
let saveTimer = null;

function clampInt(value, min, max, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function cleanString(value, max = 64) {
  return String(value ?? '').trim().slice(0, max);
}

function loadDB() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    db = {
      players: parsed.players && typeof parsed.players === 'object' ? parsed.players : {},
      matches: Array.isArray(parsed.matches) ? parsed.matches : []
    };
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('读取 data.json 失败，将使用空数据库：', err.message);
    db = { players: {}, matches: [] };
  }
}

function saveDB() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const tmp = DATA_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
      fs.renameSync(tmp, DATA_FILE);
    } catch (err) {
      console.error('保存 data.json 失败：', err.message);
    }
  }, 120);
}

function publicPlayer(p) {
  return {
    playerId: p.playerId,
    name: p.name,
    rating: p.rating,
    wins: p.wins,
    draws: p.draws,
    losses: p.losses,
    games: p.wins + p.draws + p.losses,
    best: p.best,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    lastPlayedAt: p.lastPlayedAt || null
  };
}

function getOrCreatePlayer(playerId, name) {
  const now = new Date().toISOString();
  if (!db.players[playerId]) {
    db.players[playerId] = {
      playerId,
      name,
      rating: 800,
      best: 800,
      wins: 0,
      draws: 0,
      losses: 0,
      createdAt: now,
      updatedAt: now,
      lastPlayedAt: null
    };
  }
  const p = db.players[playerId];
  if (name) p.name = name;
  return p;
}

function expectedScore(rating, opponentRating) {
  return 1 / (1 + Math.pow(10, (opponentRating - rating) / 400));
}

function kFactor(rating) {
  if (rating < 1300) return 32;
  if (rating < 1800) return 26;
  return 20;
}

function computeElo({ player, result, opponentRating, ratingBefore, clientDelta }) {
  const score = result === 'win' ? 1 : result === 'loss' ? 0 : 0.5;
  const before = clampInt(ratingBefore, 400, 3200, player.rating);
  const opp = clampInt(opponentRating, 100, 3500, before);
  const expected = expectedScore(before, opp);
  const delta = Math.round(kFactor(before) * (score - expected));
  // 服务端按同一套 ELO 规则重算；若客户端没传赛前分，则退回其上报的赛后分。
  const hasBefore = Number.isFinite(Number(ratingBefore));
  const next = hasBefore
    ? Math.max(400, before + delta)
    : clampInt(player.rating + (Number.isFinite(Number(clientDelta)) ? Number(clientDelta) : 0), 400, 3200);
  return { before, opponentRating: opp, expected, delta: hasBefore ? delta : Number(clientDelta) || 0, next };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('请求体过大'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('JSON 格式错误'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function leaderboard(limit = 100) {
  return Object.values(db.players)
    .map(publicPlayer)
    .sort((a, b) => b.rating - a.rating || b.wins - a.wins || a.name.localeCompare(b.name, 'zh-CN'))
    .slice(0, clampInt(limit, 1, 500, 100));
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

const COMPRESSIBLE = new Set([
  'text/html; charset=utf-8',
  'text/javascript; charset=utf-8',
  'text/css; charset=utf-8',
  'application/json; charset=utf-8',
  'image/svg+xml'
]);

function acceptsGzip(req) {
  return /\bgzip\b/.test(req.headers['accept-encoding'] || '');
}

function serveStatic(req, res, pathname) {
  if (!fs.existsSync(PUBLIC_DIR)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h1>棋路 API 已启动</h1><p>把网页构建产物复制到 <code>public/index.html</code>，或由前端填写本 API 地址。</p>');
    return;
  }
  let relative = decodeURIComponent(pathname);
  if (relative === '/') relative = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, relative));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      const index = path.join(PUBLIC_DIR, 'index.html');
      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { ok: false, error: '接口不存在' });
      } else if (fs.existsSync(index)) {
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
        fs.createReadStream(index).pipe(res);
      } else {
        res.writeHead(404); res.end('Not found');
      }
      return;
    }
    const type = MIME[path.extname(filePath)] || 'application/octet-stream';
    const headers = {
      'Content-Type': type,
      'Cache-Control': path.extname(filePath) === '.html' ? 'no-cache' : 'public, max-age=86400'
    };
    const canGzip = acceptsGzip(req) && stat.size > 1024 && COMPRESSIBLE.has(type);
    if (canGzip) {
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
    }
    res.writeHead(200, headers);
    const stream = fs.createReadStream(filePath);
    if (canGzip) stream.pipe(zlib.createGzip({ level: 6 })).pipe(res);
    else stream.pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    res.end();
    return;
  }

  try {
    if (pathname.startsWith('/api/') && isPostRateLimited(req)) {
      sendJson(res, 429, { ok: false, error: '操作过于频繁，请稍后再试' });
      return;
    }

    if (pathname === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, app: 'qilu-chess-api', version: '1.0.0', time: new Date().toISOString() });
      return;
    }

    if (pathname === '/api/leaderboard' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, players: leaderboard(url.searchParams.get('limit')) });
      return;
    }

    const playerMatch = pathname.match(/^\/api\/players\/([^/]+)$/);
    if (playerMatch && req.method === 'GET') {
      const id = cleanString(playerMatch[1], 80);
      const p = db.players[id];
      if (!p) return sendJson(res, 404, { ok: false, error: '玩家不存在' });
      sendJson(res, 200, { ok: true, player: publicPlayer(p) });
      return;
    }

    if (pathname === '/api/players' && req.method === 'POST') {
      const body = await readJson(req);
      const playerId = cleanString(body.playerId, 80);
      if (!playerId) return sendJson(res, 400, { ok: false, error: '缺少 playerId' });
      const name = cleanString(body.name, 24) || '匿名棋手';
      const p = getOrCreatePlayer(playerId, name);
      p.updatedAt = new Date().toISOString();
      saveDB();
      sendJson(res, 200, { ok: true, player: publicPlayer(p) });
      return;
    }

    if (pathname === '/api/matches' && req.method === 'POST') {
      const body = await readJson(req);
      const playerId = cleanString(body.playerId, 80);
      const name = cleanString(body.name, 24) || '匿名棋手';
      const result = cleanString(body.result, 16);
      if (!playerId) return sendJson(res, 400, { ok: false, error: '缺少 playerId' });
      if (!VALID_RESULTS.has(result)) return sendJson(res, 400, { ok: false, error: 'result 必须是 win/loss/draw' });

      const mode = VALID_MODES.has(body.mode) ? body.mode : 'ai';
      const p = getOrCreatePlayer(playerId, name);
      const elo = computeElo({
        player: p,
        result,
        opponentRating: body.opponentRating,
        ratingBefore: body.ratingBefore,
        clientDelta: body.delta
      });
      const now = new Date().toISOString();

      p.rating = elo.next;
      p.best = Math.max(p.best, p.rating);
      if (result === 'win') p.wins++;
      else if (result === 'loss') p.losses++;
      else p.draws++;
      p.updatedAt = now;
      p.lastPlayedAt = body.at && !Number.isNaN(Date.parse(body.at)) ? new Date(body.at).toISOString() : now;

      const match = {
        id: cleanString(body.id, 80) || `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        playerId,
        name: p.name,
        mode,
        result,
        delta: elo.delta,
        ratingBefore: elo.before,
        rating: p.rating,
        opponentRating: elo.opponentRating,
        expected: Number(elo.expected.toFixed(4)),
        reason: cleanString(body.reason, 40) || null,
        pgn: cleanString(body.pgn, 30000) || '',
        at: p.lastPlayedAt,
        serverAt: now
      };
      db.matches.unshift(match);
      if (db.matches.length > MAX_MATCHES_STORED) db.matches.length = MAX_MATCHES_STORED;
      saveDB();

      sendJson(res, 200, { ok: true, delta: elo.delta, rating: p.rating, player: publicPlayer(p), matchId: match.id });
      return;
    }

    if (pathname === '/api/matches' && req.method === 'GET') {
      const playerId = cleanString(url.searchParams.get('playerId'), 80);
      const limit = clampInt(url.searchParams.get('limit'), 1, 200, 50);
      let rows = db.matches;
      if (playerId) rows = rows.filter(m => m.playerId === playerId);
      sendJson(res, 200, { ok: true, matches: rows.slice(0, limit) });
      return;
    }

    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { ok: false, error: '接口不存在' });
      return;
    }

    if (req.method === 'GET') return serveStatic(req, res, pathname);
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  } catch (err) {
    console.error(err);
    sendJson(res, err.statusCode || 500, { ok: false, error: err.message || '服务器错误' });
  }
});

loadDB();
server.listen(PORT, HOST, () => {
  console.log(`棋路 API 已启动：http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`数据文件：${DATA_FILE}`);
  console.log(`静态目录：${PUBLIC_DIR}`);
});
