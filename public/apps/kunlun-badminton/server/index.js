import { pbkdf2Sync, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { createMatchState, normalizeGameSpeed, resolvePoint, SHOT_TYPES } from '../shared/physics.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const ROOM_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
const VERSION = '3.5.2';
const PRESENCE_TIMEOUT_MS = 25_000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const ADMIN_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const ADMIN_NAME_MAX = 24;
const ADMIN_NOTE_MAX = 120;
const PBKDF2_ITERATIONS = 50000;
const SALT_BYTES = 16;
const PLAYER_NAME_MAX = 16;
const PASSWORD_MIN = 4;
const PASSWORD_MAX = 128;
const LEADERBOARD_LIMIT = 20;
const MAX_API_BODY = 16 * 1024;
const MIME = new Map([
  ['.html', 'text/html'], ['.css', 'text/css'], ['.js', 'text/javascript'],
  ['.mjs', 'text/javascript'], ['.json', 'application/json'],
  ['.svg', 'image/svg+xml'], ['.png', 'image/png'],
  ['.mp3', 'audio/mpeg'], ['.ogg', 'audio/ogg'], ['.wav', 'audio/wav'],
]);

function hashPassword(password, salt) {
  return pbkdf2Sync(password, Buffer.from(salt, 'hex'), PBKDF2_ITERATIONS, 32, 'sha256').toString('hex');
}

function createPasswordHash(password) {
  const salt = randomBytes(SALT_BYTES).toString('hex');
  return { salt, hash: hashPassword(password, salt) };
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function publicPlayer(row) {
  return {
    id: row.id,
    name: row.name,
    matches: row.matches,
    wins: row.wins,
    losses: row.losses,
    doubles_wins: row.doubles_wins,
    max_smash_kmh: row.max_smash_kmh,
    created_at: row.created_at,
    last_seen: row.last_seen,
  };
}

function adminPlayer(row) {
  return {
    id: row.id,
    name: row.name,
    note: row.note ?? '',
    disabled: Boolean(row.disabled),
    matches: row.matches,
    wins: row.wins,
    losses: row.losses,
    doublesWins: row.doubles_wins,
    bestSmashKmh: row.max_smash_kmh,
    createdAt: row.created_at,
    lastActiveAt: row.last_seen,
  };
}

function adminNumber(value, fallback = 0, integer = false) {
  if (value === undefined || value === null || value === '' || typeof value === 'boolean') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return integer ? Math.floor(num) : num;
}

function adminStats(body, defaults = {}) {
  return {
    matches: adminNumber(body.matches, defaults.matches ?? 0, true),
    wins: adminNumber(body.wins, defaults.wins ?? 0, true),
    losses: adminNumber(body.losses, defaults.losses ?? 0, true),
    doubles_wins: adminNumber(body.doublesWins, defaults.doubles_wins ?? 0, true),
    max_smash_kmh: adminNumber(body.bestSmashKmh, defaults.max_smash_kmh ?? 0),
  };
}

function adminNote(value, fallback = '') {
  return typeof value === 'string' ? value.trim().slice(0, ADMIN_NOTE_MAX) : fallback;
}

function bearerToken(header) {
  const match = /^Bearer\s+(\S+)$/i.exec(String(header || '').trim());
  return match ? match[1] : null;
}

function createApiHandler(dbPath, getRoomInfo, presence) {
  let db;
  try {
    const parsed = JSON.parse(readFileSync(dbPath, 'utf8'));
    db = {
      players: Array.isArray(parsed.players) ? parsed.players : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      admin_sessions: Array.isArray(parsed.admin_sessions) ? parsed.admin_sessions : [],
    };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    db = { players: [], sessions: [], admin_sessions: [] };
  }

  function save() {
    mkdirSync(dirname(dbPath), { recursive: true });
    const tmp = dbPath + '.tmp';
    writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
    renameSync(tmp, dbPath);
  }

  function json(res, payload, status = 200, headers = {}) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    });
    res.end(JSON.stringify(payload));
  }

  async function readBody(req) {
    let text = '';
    for await (const chunk of req) {
      text += chunk;
      if (text.length > MAX_API_BODY) return null;
    }
    try {
      const body = JSON.parse(text);
      return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
    } catch {
      return null;
    }
  }

  function issueSession(playerId, now) {
    const token = randomBytes(32).toString('hex');
    db.sessions.push({ token, player_id: playerId, created_at: now, expires_at: now + SESSION_TTL_MS });
    save();
    return token;
  }

  function sessionPlayer(header) {
    const token = bearerToken(header);
    if (!token) return null;
    const now = Date.now();
    const session = db.sessions.find(item => item.token === token);
    if (!session) return null;
    if (session.expires_at <= now) {
      db.sessions = db.sessions.filter(item => item.token !== token);
      save();
      return null;
    }
    return db.players.find(item => item.id === session.player_id) || null;
  }

  function adminSession(header) {
    const token = bearerToken(header);
    if (!token) return null;
    const now = Date.now();
    const session = db.admin_sessions.find(item => item.token === token);
    if (!session) return null;
    if (session.expires_at <= now) {
      db.admin_sessions = db.admin_sessions.filter(item => item.token !== token);
      save();
      return null;
    }
    return session;
  }

  async function handleAdminApi(req, res, path, method) {
    const adminPassword = typeof process.env.ADMIN_PASSWORD === 'string' ? process.env.ADMIN_PASSWORD : '';
    if (path === '/api/admin/login') {
      if (method !== 'POST') return json(res, { ok: false, error: '方法不允许' }, 405, { Allow: 'POST' });
      if (!adminPassword) return json(res, { ok: false, error: 'ADMIN_PASSWORD 未配置' }, 503);
      const body = await readBody(req);
      if (!body) return json(res, { ok: false, error: '无效 JSON' }, 400);
      const password = typeof body.password === 'string' ? body.password : '';
      if (!constantTimeEqual(password, adminPassword)) {
        return json(res, { ok: false, error: '管理员口令错误' }, 401);
      }
      const now = Date.now();
      const token = randomBytes(32).toString('hex');
      const expiresAt = now + ADMIN_SESSION_TTL_MS;
      db.admin_sessions.push({ token, created_at: now, expires_at: expiresAt });
      db.admin_sessions = db.admin_sessions.filter(item => item.expires_at > now);
      save();
      return json(res, { ok: true, token, expiresAt });
    }

    if (!adminSession(req.headers.authorization)) {
      return json(res, { ok: false, error: '未授权，请先登录后台' }, 401);
    }

    if (path === '/api/admin/overview') {
      if (method !== 'GET') return json(res, { ok: false, error: '方法不允许' }, 405, { Allow: 'GET' });
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const todayMs = todayStart.getTime();
      let totalMatches = 0, totalWins = 0, topSmashKmh = 0, activeToday = 0, disabledUsers = 0;
      for (const player of db.players) {
        totalMatches += player.matches || 0;
        totalWins += player.wins || 0;
        topSmashKmh = Math.max(topSmashKmh, player.max_smash_kmh || 0);
        if (player.last_seen >= todayMs) activeToday++;
        if (player.disabled) disabledUsers++;
      }
      const roomInfo = getRoomInfo();
      return json(res, {
        ok: true,
        version: VERSION,
        stats: {
          totalUsers: db.players.length,
          activeToday,
          disabledUsers,
          totalMatches,
          totalWins,
          topSmashKmh,
          ...roomInfo,
        },
        rooms: roomInfo.rooms,
      });
    }

    if (path === '/api/admin/users') {
      if (method === 'GET') {
        const q = (new URL('http://localhost' + req.url).searchParams.get('q') ?? '').trim().toLowerCase();
        const users = db.players
          .filter(row => !q || row.name.toLowerCase().includes(q) || (row.note ?? '').toLowerCase().includes(q))
          .sort((a, b) => b.created_at - a.created_at)
          .map(adminPlayer);
        return json(res, { ok: true, users });
      }
      if (method === 'POST') {
        const body = await readBody(req);
        if (!body) return json(res, { ok: false, error: '无效 JSON' }, 400);
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        if (!name || name.length > ADMIN_NAME_MAX) {
          return json(res, { ok: false, error: '姓名需为 1-24 个字符' }, 400);
        }
        if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
          return json(res, { ok: false, error: '密码至少 4 位' }, 400);
        }
        const nameLower = name.toLowerCase();
        if (db.players.some(item => item.name_lower === nameLower)) {
          return json(res, { ok: false, error: '该姓名已被注册' }, 409);
        }
        const { salt, hash } = createPasswordHash(password);
        const now = Date.now();
        const stats = adminStats(body);
        const player = {
          id: randomUUID(), name, name_lower: nameLower, password_hash: hash, salt,
          note: adminNote(body.note), disabled: body.disabled === true ? 1 : 0,
          matches: stats.matches, wins: stats.wins, losses: stats.losses,
          doubles_wins: stats.doubles_wins, max_smash_kmh: stats.max_smash_kmh,
          created_at: now, last_seen: now,
        };
        db.players.push(player);
        save();
        return json(res, { ok: true, user: adminPlayer(player) }, 201);
      }
      return json(res, { ok: false, error: '方法不允许' }, 405, { Allow: 'GET, POST' });
    }

    const userMatch = /^\/api\/admin\/users\/([^/]+)$/.exec(path);
    if (userMatch) {
      let id;
      try { id = decodeURIComponent(userMatch[1]); } catch { return json(res, { ok: false, error: '用户不存在' }, 404); }
      const row = db.players.find(item => item.id === id);
      if (!row) return json(res, { ok: false, error: '用户不存在' }, 404);

      if (method === 'PATCH') {
        const body = await readBody(req);
        if (!body) return json(res, { ok: false, error: '无效 JSON' }, 400);
        const wasDisabled = Boolean(row.disabled);
        let nextHash = null;
        if (typeof body.password === 'string' && body.password !== '') {
          if (body.password.length < PASSWORD_MIN || body.password.length > PASSWORD_MAX) {
            return json(res, { ok: false, error: '密码至少 4 位' }, 400);
          }
          nextHash = createPasswordHash(body.password);
        }
        if (body.name !== undefined) {
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          if (!name || name.length > ADMIN_NAME_MAX) {
            return json(res, { ok: false, error: '姓名需为 1-24 个字符' }, 400);
          }
          const nameLower = name.toLowerCase();
          if (db.players.some(item => item.name_lower === nameLower && item.id !== id)) {
            return json(res, { ok: false, error: '该姓名已被注册' }, 409);
          }
          row.name = name;
          row.name_lower = nameLower;
        }
        if (body.note !== undefined) row.note = adminNote(body.note);
        if (body.disabled !== undefined) row.disabled = body.disabled === true ? 1 : 0;
        const stats = adminStats(body, row);
        row.matches = stats.matches;
        row.wins = stats.wins;
        row.losses = stats.losses;
        row.doubles_wins = stats.doubles_wins;
        row.max_smash_kmh = stats.max_smash_kmh;
        // Disabled users are blocked with 403 by /api/auth/login and /api/auth/me;
        // re-enabling or resetting the password revokes all pre-existing sessions.
        if (nextHash) {
          row.salt = nextHash.salt;
          row.password_hash = nextHash.hash;
        }
        if (nextHash || (wasDisabled && !row.disabled)) {
          db.sessions = db.sessions.filter(item => item.player_id !== id);
        }
        save();
        return json(res, { ok: true, user: adminPlayer(row) });
      }

      if (method === 'DELETE') {
        db.sessions = db.sessions.filter(item => item.player_id !== id);
        db.players = db.players.filter(item => item.id !== id);
        save();
        return json(res, { ok: true, deletedId: id });
      }
      return json(res, { ok: false, error: '方法不允许' }, 405, { Allow: 'PATCH, DELETE' });
    }

    return json(res, { ok: false, error: '接口不存在' }, 404);
  }

  return async function handleApi(req, res, path) {
    const method = req.method;
    try {
      if (path === '/api/presence' && method === 'GET') {
        return json(res, { ok: true, ...presence.snapshot() });
      }
      if (path.startsWith('/api/admin/')) {
        return await handleAdminApi(req, res, path, method);
      }

      if (path === '/api/auth/register') {
        if (method !== 'POST') return json(res, { ok: false, error: '方法不允许' }, 405, { Allow: 'POST' });
        const body = await readBody(req);
        if (!body) return json(res, { ok: false, error: '无效 JSON' }, 400);
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        if (!name || name.length > PLAYER_NAME_MAX) {
          return json(res, { ok: false, error: '姓名需为 1-16 个字符' }, 400);
        }
        if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
          return json(res, { ok: false, error: '密码至少 4 位' }, 400);
        }
        const nameLower = name.toLowerCase();
        if (db.players.some(item => item.name_lower === nameLower)) {
          return json(res, { ok: false, error: '该姓名已被注册' }, 409);
        }
        const { salt, hash } = createPasswordHash(password);
        const now = Date.now();
        const player = {
          id: randomUUID(), name, name_lower: nameLower, password_hash: hash, salt,
          matches: 0, wins: 0, losses: 0, doubles_wins: 0, max_smash_kmh: 0,
          created_at: now, last_seen: now,
        };
        db.players.push(player);
        const token = issueSession(player.id, now);
        return json(res, { ok: true, token, player: publicPlayer(player) });
      }

      if (path === '/api/auth/login') {
        if (method !== 'POST') return json(res, { ok: false, error: '方法不允许' }, 405, { Allow: 'POST' });
        const body = await readBody(req);
        if (!body) return json(res, { ok: false, error: '无效 JSON' }, 400);
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        const row = name ? db.players.find(item => item.name_lower === name.toLowerCase()) : null;
        const hash = row ? hashPassword(password, row.salt) : null;
        if (!row || !constantTimeEqual(hash, row.password_hash)) {
          return json(res, { ok: false, error: '姓名或密码错误' }, 401);
        }
        if (row.disabled) {
          return json(res, { ok: false, error: '账号已被管理员禁用' }, 403);
        }
        const now = Date.now();
        row.last_seen = now;
        const token = issueSession(row.id, now);
        save();
        return json(res, { ok: true, token, player: publicPlayer(row) });
      }

      if (path === '/api/auth/me') {
        if (method !== 'GET') return json(res, { ok: false, error: '方法不允许' }, 405, { Allow: 'GET' });
        const player = sessionPlayer(req.headers.authorization);
        if (!player) return json(res, { ok: false, error: '未登录或登录已过期' }, 401);
        if (player.disabled) return json(res, { ok: false, error: '账号已被管理员禁用' }, 403);
        return json(res, { ok: true, player: publicPlayer(player) });
      }

      if (path === '/api/stats/report') {
        if (method !== 'POST') return json(res, { ok: false, error: '方法不允许' }, 405, { Allow: 'POST' });
        const player = sessionPlayer(req.headers.authorization);
        if (!player) return json(res, { ok: false, error: '未登录或登录已过期' }, 401);
        if (player.disabled) return json(res, { ok: false, error: '账号已被管理员禁用' }, 403);
        const body = await readBody(req);
        if (!body) return json(res, { ok: false, error: '无效 JSON' }, 400);
        const won = body.won === true;
        const isDoubles = body.isDoubles === true;
        const smash = Number.isFinite(body.maxSmashKmh) && body.maxSmashKmh > 0 ? body.maxSmashKmh : 0;
        player.matches += 1;
        player.wins += won ? 1 : 0;
        player.losses += won ? 0 : 1;
        player.doubles_wins += won && isDoubles ? 1 : 0;
        player.max_smash_kmh = Math.max(player.max_smash_kmh, smash);
        player.last_seen = Date.now();
        save();
        return json(res, { ok: true, player: publicPlayer(player) });
      }

      if (path === '/api/leaderboard') {
        if (method !== 'GET') return json(res, { ok: false, error: '方法不允许' }, 405, { Allow: 'GET' });
        const players = [...db.players]
          .sort((a, b) => b.wins - a.wins || b.max_smash_kmh - a.max_smash_kmh)
          .slice(0, LEADERBOARD_LIMIT)
          .map(publicPlayer);
        return json(res, { ok: true, players });
      }

      return json(res, { ok: false, error: '接口不存在' }, 404);
    } catch {
      return json(res, { ok: false, error: 'Internal server error' }, 500);
    }
  };
}

async function serveHttp(req, res, getStats, handleApi) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  let path;
  try {
    path = decodeURIComponent(req.url.split('?')[0]);
  } catch {
    return res.writeHead(400).end();
  }
  if (path.startsWith('/api/')) return handleApi(req, res, path);
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
  }
  if (path === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ ok: true, runtime: 'node', version: VERSION, ...getStats() }));
  }
  if (path === '/') path = '/index.html';
  if (path === '/admin' || path === '/admin/') path = '/admin.html';
  const mime = MIME.get(extname(path));
  const isPublic = /^\/(index\.html|admin\.html|styles\.css|(src|shared|vendor|assets)\/.+)$/.test(path);
  if (!mime || !isPublic || /[\\\0]/.test(path) || path.split('/').some(part => part.startsWith('.'))) {
    return res.writeHead(404).end();
  }
  try {
    const file = join(ROOT, path);
    // Do not allow a symlink in a public directory to expose other files.
    if (await realpath(file) !== file) return res.writeHead(404).end();
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': mime.startsWith('text/') ? mime + '; charset=utf-8' : mime,
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (error) {
    res.writeHead(['ENOENT', 'ENOTDIR', 'EISDIR', 'EACCES'].includes(error.code) ? 404 : 500).end();
  }
}

const WAITING_GRACE_MS = 300_000;
const LATE_PLAY_GRACE_MS = 1500;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const AI_NAMES = ['小林爱挑球', '羽球阿哲', '晚风穿堂', '橙子同学', '周末打球吗', '网前小许', '林间飞羽', '阿远不熬夜'];
const DIFFICULTIES = ['rookie', 'club', 'provincial', 'master'];
const EMOTES = new Set(['nice', 'steady', 'again', 'fire']);
const SLOTS = Object.freeze(['p1', 'p2', 'p3', 'p4']);
const VALID_SHOT_TYPES = new Set([...SHOT_TYPES, 'net', 'feint']);
const VALID_STROKE_HANDS = new Set(['forehand', 'backhand']);
const VALID_FOOTWORK = new Set(['idle', 'split', 'lunge', 'chasse', 'jump_back', 'recover']);
// Fields owned by the server or by the core position/score protocol, never copied verbatim.
const RESERVED_META = new Set([
  'type', 't', 'serverTime', 'playerToken', 'roomId', 'x', 'z', 'vx', 'vz',
  'side', 'slot', 'rallyId', 'score', 'server', 'phase', 'winner',
  'scorer', 'reason', 'landingResult', 'landing', 'matchOver', 'lastHitter', 'hitter',
]);
const pick = list => list[randomInt(list.length)];
const nickname = name => typeof name === 'string' && name.trim() ? name.trim().slice(0, 24) : '球友';
const slotSide = slot => slot === 'p1' || slot === 'p3' ? 'near' : 'far';
const isDoubles = room => room?.matchFormat === 'doubles';

function shortText(value, limit = 40) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : null;
}

function matchOptions(msg) {
  const matchFormat = msg?.matchFormat === 'doubles' ? 'doubles' : 'singles';
  return {
    matchFormat,
    teamMode: matchFormat === 'doubles' && msg?.teamMode === 'coop' ? 'coop' : 'versus',
    gameSpeed: normalizeGameSpeed(msg?.gameSpeed),
    characterId: shortText(msg?.characterId),
    racketId: shortText(msg?.racketId),
    partnerCharacterId: shortText(msg?.partnerCharacterId),
  };
}

function forwardedFields(msg, axesAllowed = false) {
  const out = {};
  for (const [key, value] of Object.entries(msg)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (RESERVED_META.has(key) && !(axesAllowed && (key === 'x' || key === 'z' || key === 'vx' || key === 'vz'))) continue;
    if (key === 'pos' || key === 'vel') {
      if (value && typeof value === 'object' && !Array.isArray(value)
        && Object.values(value).every(Number.isFinite)) out[key] = value;
    } else if (value == null || ['string', 'boolean'].includes(typeof value) || Number.isFinite(value)) {
      out[key] = value;
    }
  }
  return out;
}

function send(player, type, fields = {}) {
  if (player?.ws?.readyState === WebSocket.OPEN) {
    if (player.ws.bufferedAmount > 1024 * 1024) return player.ws.terminate();
    player.ws.send(JSON.stringify({ ...fields, type }));
  }
}

function sendSpectators(room, type, fields) {
  for (const spectator of room.spectators) send(spectator, type, fields);
}

function sendPlayers(room, type, fields) {
  if (isDoubles(room)) {
    for (const slot of SLOTS) send(room[slot], type, fields);
  } else {
    send(room.p1, type, fields);
    send(room.p2, type, fields);
  }
}

function seatOf(room, player) {
  for (const slot of SLOTS) if (room[slot] === player) return slot;
  return null;
}

// Doubles: teammates first for local UI, plus opponents; singles: the single rival.
function peersOf(room, player) {
  if (isDoubles(room)) {
    const side = slotSide(seatOf(room, player));
    return SLOTS.map(slot => room[slot]).filter(peer => peer && peer !== player && slotSide(peer.slot) !== side);
  }
  const peer = opponentOf(room, player);
  return peer ? [peer] : [];
}

function othersOf(room, player) {
  if (isDoubles(room)) {
    return SLOTS.map(slot => room[slot]).filter(peer => peer && peer !== player);
  }
  const peer = opponentOf(room, player);
  return peer ? [peer] : [];
}

function opponentOf(room, player) {
  return player === room.p1 ? room.p2 : room.p1;
}

function relay(room, player, type, fields) {
  for (const peer of othersOf(room, player)) send(peer, type, fields);
  sendSpectators(room, type, fields);
}

function notifyCount(room) {
  sendPlayers(room, 'spectator_count', { roomId: room.id, count: room.spectators.size });
}

function sendChatHistory(player, room) {
  send(player, 'chat_history', { roomId: room.id, messages: room.chatHistory });
}

// Keep this protocol identical in the Node server and the Worker.
function accountHandle(playerId) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < playerId.length; i++) {
    const ch = playerId.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b);
  }
  return 'u_' + (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function createPresence(players, queue, save = () => {}, options = {}) {
  const history = [];
  const heartbeatTtlMs = Number.isFinite(options.heartbeatTtlMs) && options.heartbeatTtlMs > 0
    ? options.heartbeatTtlMs : PRESENCE_TIMEOUT_MS;
  const onPrune = typeof options.onPrune === 'function' ? options.onPrune : null;
  const STATUS_RANK = { lobby: 0, waiting: 1, playing: 2 };
  const statusOf = p => (p.room ?? p.spectatingRoom)?.started ? 'playing'
    : p.room || p.spectatingRoom || queue.has(p) ? 'waiting' : 'lobby';
  const online = (p, now = Date.now()) => Boolean(
    p?.ws?.readyState === 1
    && (now - (p.lastSeenAt ?? 0) <= heartbeatTtlMs)
    && (p.presenceJoined || p.room || p.spectatingRoom),
  );
  const clean = (value, limit) => typeof value === 'string'
    ? Array.from(value.trim()).slice(0, limit).join('') : '';
  const nameOf = p => clean(p.name, 16) || '球友';

  function prune(now) {
    if (onPrune) onPrune(now);
  }

  function snapshot(now = Date.now(), skipPrune = false) {
    if (!skipPrune) prune(now);
    const active = players().filter(p => online(p, now));
    const users = [];
    const byPlayerId = new Map();
    for (const p of active) {
      const status = statusOf(p);
      const entry = {
        clientId: p.clientId, name: nameOf(p), loggedIn: Boolean(p.loggedIn), status,
      };
      if (p.loggedIn && p.playerId) {
        entry.accountId = accountHandle(p.playerId);
        const existing = byPlayerId.get(p.playerId);
        if (!existing) {
          byPlayerId.set(p.playerId, { entry, lastSeenAt: p.lastSeenAt ?? 0 });
          users.push(entry);
        } else {
          if ((p.lastSeenAt ?? 0) >= existing.lastSeenAt) {
            existing.entry.clientId = entry.clientId;
            existing.entry.name = entry.name;
            existing.lastSeenAt = p.lastSeenAt ?? 0;
          }
          if (STATUS_RANK[status] > STATUS_RANK[existing.entry.status]) {
            existing.entry.status = status;
          }
        }
      } else {
        users.push(entry);
      }
    }
    return { onlineCount: users.length, users };
  }

  function broadcast(type, fields, now = Date.now()) {
    for (const p of players()) {
      if (p?.presenceJoined && online(p, now)) send(p, type, fields);
    }
  }

  function publish() {
    const now = Date.now();
    prune(now);
    broadcast('presence_state', snapshot(now, true), now);
  }

  function handle(p, msg) {
    const now = Date.now();
    prune(now);
    if (msg.type === 'presence_hello' || msg.type === 'presence_update') {
      const hello = msg.type === 'presence_hello';
      if (hello) p.presenceJoined = true;
      if (hello || 'name' in msg || 'nickname' in msg) {
        p.name = clean(msg.name ?? msg.nickname, 16) || '球友';
      }
      if (hello || 'loggedIn' in msg) p.loggedIn = Boolean(msg.loggedIn);
      if (hello || 'playerId' in msg) p.playerId = clean(msg.playerId, 128);
      save(p);
      const state = snapshot(now, true);
      if (hello) {
        send(p, 'presence_welcome', {
          clientId: p.clientId,
          ...(p.loggedIn && p.playerId ? { accountId: accountHandle(p.playerId) } : {}),
          ...state,
        });
        send(p, 'lobby_chat_history', { messages: history });
      }
      broadcast('presence_state', state, now);
      return;
    }

    const ts = now;
    if (ts - (p.lastSocialAt ?? 0) < 700) {
      return fail(p, 'RATE_LIMITED', '发言太快了，请稍后再试');
    }
    let text = clean(msg.text, 120);
    let target, inviteRoomId, recipients;
    if (msg.type === 'dm_chat') {
      const id = typeof msg.toClientId === 'string' ? msg.toClientId.trim() : '';
      if (!id || id === p.clientId) return fail(p, 'INVALID_TARGET', '无效的私聊对象');
      const active = players().filter(peer => online(peer, ts));
      target = active.find(peer => peer.clientId === id);
      if (!target && id.startsWith('u_')) {
        target = active.find(peer => peer.loggedIn && peer.playerId && accountHandle(peer.playerId) === id);
      }
      if (!target) return fail(p, 'TARGET_OFFLINE', '对方已离线');
      if (target === p || (p.loggedIn && p.playerId && target.loggedIn && target.playerId === p.playerId)) {
        return fail(p, 'INVALID_TARGET', '无效的私聊对象');
      }
      recipients = target.loggedIn && target.playerId
        ? active.filter(peer => peer.loggedIn && peer.playerId === target.playerId)
        : [target];
      const code = typeof msg.inviteRoomId === 'string' ? msg.inviteRoomId.trim().toUpperCase() : '';
      if (ROOM_CODE_RE.test(code)) {
        inviteRoomId = code;
        if (!text) text = '邀请你加入房间 ' + code;
      }
    }
    if (!text) return fail(p, 'EMPTY_CHAT', '消息不能为空');
    p.lastSocialAt = ts;
    save(p);
    const id = p.clientId + '_' + ts;
    if (target) {
      const message = {
        id, fromClientId: p.clientId, fromName: nameOf(p),
        toClientId: target.clientId, toName: nameOf(target), text, ts,
        ...(p.loggedIn && p.playerId ? { fromAccountId: accountHandle(p.playerId) } : {}),
        ...(target.loggedIn && target.playerId ? { toAccountId: accountHandle(target.playerId) } : {}),
        ...(inviteRoomId ? { inviteRoomId } : {}),
      };
      send(p, 'dm_chat', message);
      for (const peer of recipients) {
        if (peer !== p) send(peer, 'dm_chat', message);
      }
      return;
    }
    const message = {
      type: 'lobby_chat', id, clientId: p.clientId, name: nameOf(p),
      loggedIn: Boolean(p.loggedIn), text, ts,
    };
    history.push(message);
    if (history.length > 40) history.shift();
    broadcast('lobby_chat', message, ts);
  }

  return { handle, publish, snapshot };
}

const presenceCommands = new Set(['presence_hello', 'presence_update', 'lobby_chat', 'dm_chat']);
const roomCommands = new Set([
  'create_room', 'join_room', 'leave_room', 'quick_match', 'cancel_match',
  'reconnect_room', 'spectate_room', 'rematch',
]);

function fail(player, code, message) {
  send(player, 'error', { code, message });
}

function snapshot(room) {
  const { score, server, phase, winner } = room.match;
  const flight = isDoubles(room) && phase === 'rally' && room.currentHit
    ? { currentHit: room.currentHit, flightAgeMs: Date.now() - room.currentHit.serverTime } : {};
  return {
    ...flight, roomId: room.id, rallyId: room.rallyId,
    gameSpeed: normalizeGameSpeed(room.gameSpeed),
    score, server, phase, winner, matchOver: !!winner,
  };
}

function playersList(room) {
  return SLOTS.filter(slot => room[slot]).map(slot => ({
    slot,
    name: room[slot].name,
    characterId: room[slot].characterId ?? null,
    partnerCharacterId: room[slot].partnerCharacterId ?? null,
    side: slotSide(slot),
  }));
}

function doublesFields(room) {
  return isDoubles(room)
    ? { matchFormat: 'doubles', teamMode: room.teamMode, players: playersList(room) }
    : {};
}

function spectatorSnapshot(room) {
  const base = {
    ...snapshot(room), p1Name: room.p1?.name || '房主', p2Name: room.p2?.name || '等待加入',
    spectatorCount: room.spectators.size,
  };
  if (isDoubles(room)) {
    return {
      ...base, ...doublesFields(room),
      p3Name: room.p3?.name || '等待加入', p4Name: room.p4?.name || '等待加入',
    };
  }
  return base;
}

function readyToStart(room) {
  const partner = room.teamMode === 'coop' ? 'p3' : 'p2';
  return Boolean(room.p1 && room[partner]) && SLOTS.every(slot =>
    !room.disconnects[slot] && (!room[slot] || room[slot].ws?.readyState === WebSocket.OPEN));
}

function playerSnapshot(room, player) {
  const role = seatOf(room, player);
  const rivals = peersOf(room, player);
  const opponent = rivals[0]?.name ?? '等待加入';
  const base = {
    ...snapshot(room), role, playerToken: player.playerToken,
    opponent, opponentName: opponent, spectatorCount: room.spectators.size,
  };
  if (isDoubles(room)) {
    return { ...base, ...doublesFields(room), slot: role, side: slotSide(role), team: slotSide(role) };
  }
  return base;
}

function beginMatch(room) {
  const gameSpeed = normalizeGameSpeed(room.gameSpeed);
  room.match = isDoubles(room)
    ? createMatchState({ matchFormat: 'doubles', gameSpeed })
    : createMatchState({ gameSpeed });
  room.lastHitter = null;
  room.rematch.clear();
  room.started = true;
  for (const slot of SLOTS) {
    if (room[slot]) send(room[slot], 'match_start', playerSnapshot(room, room[slot]));
  }
  sendSpectators(room, 'match_start', spectatorSnapshot(room));
}

function broadcastRoomJoined(room, joiner) {
  const players = playersList(room);
  const common = {
    ...(room.started ? snapshot(room) : {}),
    roomId: room.id, slot: joiner.slot, matchFormat: room.matchFormat,
    gameSpeed: normalizeGameSpeed(room.gameSpeed),
    teamMode: room.teamMode, players, started: !!room.started,
    spectatorCount: room.spectators.size,
  };
  for (const slot of SLOTS) {
    const player = room[slot];
    if (!player) continue;
    send(player, 'room_joined', player === joiner
      ? { ...common, role: joiner.slot, playerToken: player.playerToken }
      : common);
    if (player === joiner) sendChatHistory(player, room);
  }
  sendSpectators(room, 'room_joined', common);
}

function timestamps(msg) {
  return { t: Number.isFinite(msg.t) ? msg.t : undefined, serverTime: Date.now() };
}

function validPos({ x, z, vx = 0, vz = 0 }) {
  return [x, z, vx, vz].every(Number.isFinite);
}

function validLanding(landing) {
  return landing.hitNet === true || (Number.isFinite(landing.landPos?.x) && Number.isFinite(landing.landPos?.z));
}

function isRallyMessage(msg) {
  if (msg.type === 'pos') return validPos(msg);
  if (msg.type === 'hit' || msg.type === 'shot') return validHit(msg);
  if (msg.type === 'state') return validState(msg);
  if (msg.type !== 'point_claim' && msg.type !== 'point_result') return false;
  const landing = msg.landingResult ?? msg.landing;
  return landing ? validLanding(landing) : msg.scorer === 'near' || msg.scorer === 'far';
}

function validHit(msg) {
  if (!VALID_SHOT_TYPES.has(msg.shotType)) return false;
  if (msg.strokeHand != null && !VALID_STROKE_HANDS.has(msg.strokeHand)) return false;
  if (msg.footworkState != null && !VALID_FOOTWORK.has(msg.footworkState)) return false;
  // Only scalar metadata and numeric vectors may be forwarded to another browser.
  return Object.entries(msg).every(([key, value]) => {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return false;
    if (key === 'pos' || key === 'vel') {
      return value && typeof value === 'object' && !Array.isArray(value)
        && Object.values(value).every(Number.isFinite);
    }
    return value == null || ['string', 'boolean'].includes(typeof value) || Number.isFinite(value);
  });
}

function validState(msg) {
  return Object.keys(forwardedFields(msg, true)).length > 0
    && Object.entries(msg).every(([key, value]) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') return false;
      if (key === 'pos' || key === 'vel') {
        return value && typeof value === 'object' && !Array.isArray(value)
          && Object.values(value).every(Number.isFinite);
      }
      return value == null || ['string', 'boolean'].includes(typeof value) || Number.isFinite(value);
    });
}

function clearClaim(room) {
  clearTimeout(room.pendingClaim?.timer);
  room.pendingClaim = null;
}

function claimPoint(room, player, msg) {
  if (!room.lastHitter) return;
  const side = slotSide(seatOf(room, player));
  if (room.pendingClaim) {
    if (room.pendingClaim.side !== side) awardPoint(room, room.pendingClaim.msg);
    return;
  }
  const landing = msg.landingResult;
  if (!landing) return awardPoint(room, msg);
  if (!validLanding(landing)) {
    return fail(player, 'BAD_LANDING', '无效落点');
  }
  // The remote simulation starts later. Give it time to finish the same
  // landing before announcing point_over, without depending on a second claim.
  room.pendingClaim = { player, side, msg, timer: setTimeout(() => awardPoint(room, msg), 150) };
}

function awardPoint(room, msg) {
  clearClaim(room);
  const match = room.match;
  const landing = msg.landingResult;
  let scorer = msg.scorer;
  let reason = typeof msg.reason === 'string' ? msg.reason.slice(0, 64) : '';
  if (landing) {
    const result = resolvePoint(match, landing, { lastHitter: room.lastHitter, shotType: room.lastShotType });
    scorer = result.scorer;
    reason = result.reason;
  } else {
    if (scorer !== 'near' && scorer !== 'far') return;
    const points = ++match.score[scorer];
    const other = match.score[scorer === 'near' ? 'far' : 'near'];
    match.server = scorer;
    if (points >= match.maxScore || (points >= match.winScore && points - other >= 2)) {
      match.winner = scorer;
    }
    match.phase = match.winner ? 'match_over' : 'point_over';
  }
  room.lastHitter = null;
  room.rallyId++;
  const update = { ...snapshot(room), scorer, reason };
  sendPlayers(room, 'score_update', update);
  sendSpectators(room, 'score_update', update);
}

export function createGameServer(options = {}) {
  const timeout = Number(options.matchAiTimeoutMs ?? process.env.MATCH_AI_TIMEOUT_MS ?? 8000);
  if (!Number.isInteger(timeout) || timeout < 0 || timeout > 2147483647) {
    throw new RangeError('MATCH_AI_TIMEOUT_MS 必须是有效的非负毫秒数');
  }
  const reconnectGraceMs = Number(options.reconnectGraceMs ?? 15000);
  if (!Number.isInteger(reconnectGraceMs) || reconnectGraceMs < 0 || reconnectGraceMs > 2147483647) {
    throw new RangeError('reconnectGraceMs 必须是有效的非负毫秒数');
  }
  const presenceTimeoutMs = Number(options.presenceTimeoutMs ?? PRESENCE_TIMEOUT_MS);
  if (!Number.isInteger(presenceTimeoutMs) || presenceTimeoutMs < 50 || presenceTimeoutMs > 2147483647) {
    throw new RangeError('presenceTimeoutMs 必须是有效的毫秒数');
  }
  const rooms = new Map();
  const queue = new Set();
  const getStats = () => ({ connections: wss.clients.size, rooms: rooms.size, waiting: queue.size });
  let pruningStale = false;
  function pruneStaleConnections(now = Date.now()) {
    if (pruningStale) return false;
    pruningStale = true;
    let pruned = false;
    try {
      for (const ws of wss.clients) {
        if (ws.player && now - (ws.player.lastSeenAt ?? 0) > presenceTimeoutMs) {
          pruned = true;
          ws.terminate();
        }
      }
    } finally {
      pruningStale = false;
    }
    return pruned;
  }
  const presence = createPresence(
    () => Array.from(wss.clients, ws => ws.player).filter(Boolean),
    queue,
    () => {},
    { heartbeatTtlMs: presenceTimeoutMs, onPrune: pruneStaleConnections },
  );
  const getRoomInfo = () => {
    const list = [...rooms.values()].map(room => ({
      roomId: room.id,
      mode: room.matchFormat,
      playerCount: SLOTS.filter(slot => room[slot]).length,
      spectators: room.spectators.size,
      status: room.started ? 'active' : 'waiting',
      createdAt: room.createdAt ?? 0,
    }));
    return {
      rooms: list,
      activeRoomsCount: list.filter(room => room.status === 'active').length,
      waitingRoomsCount: list.filter(room => room.status === 'waiting').length,
      onlinePlayersCount: presence.snapshot().onlineCount,
    };
  };
  const handleApi = createApiHandler(
    options.playersDbPath || process.env.PLAYERS_DB_PATH || join(ROOT, 'server', 'players_db.json'),
    getRoomInfo, presence,
  );
  const server = createServer((req, res) => serveHttp(req, res, getStats, handleApi));
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
  wss.on('error', error => console.error('WebSocket server:', error.message));
  // TCP may not report a phone losing its network. WebSocket control frames
  // also work when the browser pauses the page's JavaScript ping timer.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) ws.terminate();
      else if (ws.readyState === WebSocket.OPEN) {
        ws.alive = false;
        ws.ping();
      }
    }
  }, 30000);
  heartbeat.unref();
  const sweepIntervalMs = Math.min(10_000, Math.max(50, Math.floor(presenceTimeoutMs / 2)));
  const presenceSweep = setInterval(() => {
    pruneStaleConnections(Date.now());
  }, sweepIntervalMs);
  presenceSweep.unref();

  function seatPlayer(room, slot, player, options = {}) {
    room[slot] = player;
    player.room = room;
    player.slot = slot;
    player.playerToken = randomUUID();
    player.characterId = options.characterId ?? null;
    player.partnerCharacterId = options.partnerCharacterId ?? null;
    player.racketId = options.racketId ?? null;
  }

  function createRoom(p1, p2 = null, options = {}) {
    let id;
    do {
      id = Array.from({ length: 6 }, () => pick(ALPHABET)).join('');
    } while (rooms.has(id));
    const gameSpeed = normalizeGameSpeed(options.gameSpeed);
    const room = {
      id, rallyId: 1, rematch: new Set(), spectators: new Set(), chatHistory: [],
      matchFormat: options.matchFormat === 'doubles' ? 'doubles' : 'singles',
      teamMode: options.matchFormat === 'doubles' && options.teamMode === 'coop' ? 'coop' : 'versus',
      gameSpeed,
      started: false, disconnects: {}, createdAt: Date.now(),
    };
    rooms.set(id, room);
    seatPlayer(room, 'p1', p1, options);
    if (isDoubles(room)) {
      if (p2) {
        // quick_match already seats its peer on the same team in coop mode.
        const slot = options.teamMode === 'coop' ? 'p3' : 'p2';
        seatPlayer(room, slot, p2, options.p2Options ?? options);
        broadcastRoomJoined(room, p2);
        sendChatHistory(p1, room);
        beginMatch(room);
      } else {
        room.match = createMatchState({ matchFormat: 'doubles', gameSpeed });
        send(p1, 'room_created', {
          roomId: id, role: 'p1', slot: 'p1', playerToken: p1.playerToken,
          gameSpeed,
          ...doublesFields(room),
        });
      }
      return;
    }
    if (p2) {
      seatPlayer(room, 'p2', p2);
      beginMatch(room);
      sendChatHistory(p1, room);
      sendChatHistory(p2, room);
    } else {
      // Spectators can request a snapshot before the second player arrives.
      room.match = createMatchState({ gameSpeed });
      send(p1, 'room_created', { roomId: id, role: 'p1', playerToken: p1.playerToken, gameSpeed });
    }
  }

  function nextDoublesSlot(room) {
    const order = room.teamMode === 'coop' ? ['p3'] : ['p2', 'p3', 'p4'];
    return order.find(slot => !room[slot]) ?? null;
  }

  function cancel(player) {
    queue.delete(player);
    clearTimeout(player.timer);
    player.timer = null;
    player.queueOptions = null;
  }

  function destroyRoom(room, leaver, reason) {
    clearClaim(room);
    rooms.delete(room.id);
    if (leaver) {
      const payload = isDoubles(room)
        ? { roomId: room.id, ...(reason ? { reason } : {}), slot: leaver.slot, side: slotSide(leaver.slot) }
        : { roomId: room.id, reason };
      if (isDoubles(room)) {
        for (const slot of SLOTS) {
          const player = room[slot];
          if (!player || player === leaver) continue;
          player.latePlayUntil = Date.now() + LATE_PLAY_GRACE_MS;
          send(player, 'peer_left', payload);
        }
        sendSpectators(room, 'peer_left', payload);
      } else {
        if (room.p2) opponentOf(room, leaver).latePlayUntil = Date.now() + LATE_PLAY_GRACE_MS;
        relay(room, leaver, 'peer_left', payload);
      }
    }
    for (const slot of SLOTS) {
      const player = room[slot];
      if (!player) continue;
      clearTimeout(player.reconnectTimer);
      player.reconnectTimer = null;
      player.room = null;
      player.playerToken = null;
      player.slot = null;
    }
    for (const spectator of room.spectators) spectator.room = null;
    room.spectators.clear();
  }

  function leave(player, disconnected = false) {
    cancel(player);
    const room = player.room;
    if (!room) return;
    if (room.spectators.delete(player)) {
      player.room = null;
      return notifyCount(room);
    }
    if (disconnected && !room.match?.winner) {
      player.ws = null;
      const slot = seatOf(room, player);
      const graceMs = room.started ? reconnectGraceMs : WAITING_GRACE_MS;
      room.disconnects[slot] = {
        playerToken: player.playerToken, expiresAt: Date.now() + graceMs, waiting: !room.started,
      };
      player.reconnectTimer = setTimeout(() => {
        destroyRoom(room, player, 'disconnect_timeout');
        presence.publish();
      }, graceMs);
      if (!room.started) return;
      return relay(room, player, 'peer_reconnecting', isDoubles(room)
        ? { roomId: room.id, slot, side: slotSide(slot), graceMs: reconnectGraceMs }
        : { roomId: room.id, graceMs: reconnectGraceMs });
    }
    destroyRoom(room, player);
  }

  function reconnect(room, connection, token) {
    const slot = SLOTS.find(s => room.disconnects[s] && room.disconnects[s].playerToken === token);
    if (!slot) return fail(connection, 'BAD_TOKEN', '重连凭证无效或席位未断线');
    const seat = room[slot];
    delete room.disconnects[slot];
    clearTimeout(seat.reconnectTimer);
    seat.reconnectTimer = null;
    // Keep the same player object for any pending point claim.
    seat.ws = connection.ws;
    seat.lastChatAt = connection.lastChatAt;
    // Presence belongs to the new socket, even when the room reuses a seat.
    for (const key of ['clientId', 'presenceJoined', 'loggedIn', 'playerId', 'lastSocialAt', 'lastSeenAt']) {
      seat[key] = connection[key];
    }
    seat.ws.player = seat;
    if (!room.started) {
      send(seat, 'match_reconnected', {
        ...playerSnapshot(room, seat), started: false, waiting: true, format: room.matchFormat,
      });
      sendChatHistory(seat, room);
      if (readyToStart(room)) beginMatch(room);
      return;
    }
    send(seat, 'match_reconnected', playerSnapshot(room, seat));
    sendChatHistory(seat, room);
    relay(room, seat, 'peer_reconnected', isDoubles(room)
      ? { roomId: room.id, slot, side: slotSide(slot) }
      : { roomId: room.id });
  }

  function quickMatch(player, options = {}) {
    if (queue.has(player)) return;
    player.queueOptions = options;
    for (const peer of queue) {
      const peerOptions = peer.queueOptions ?? {};
      if ((peerOptions.matchFormat === 'doubles') !== (options.matchFormat === 'doubles')) continue;
      cancel(peer);
      if (peer.ws.readyState === WebSocket.OPEN) {
        return createRoom(peer, player, { ...peerOptions, p2Options: options });
      }
    }
    queue.add(player);
    player.timer = setTimeout(() => {
      cancel(player);
      const name = pick(AI_NAMES);
      const payload = { nickname: name, opponent: name, opponentName: name, difficulty: pick(DIFFICULTIES) };
      if (options.matchFormat === 'doubles') {
        const partner = pick(AI_NAMES.filter(item => item !== name));
        payload.matchFormat = 'doubles';
        payload.partnerName = partner;
        payload.partnerCharacterId = options.partnerCharacterId ?? null;
      }
      send(player, 'match_ai', payload);
      presence.publish();
    }, timeout);
  }

  function handleChat(player, msg) {
    const room = player.room;
    const isSpectator = room?.spectators.has(player);
    const seat = room && seatOf(room, player);
    if (!seat && !isSpectator) return fail(player, 'NOT_IN_ROOM', '当前不在房间内');

    const cleaned = String(msg.text ?? '').replace(/[\r\n\t\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned) return fail(player, 'CHAT_EMPTY', '消息不能为空');
    const text = Array.from(cleaned).slice(0, 60).join('');
    const now = Date.now();
    if (now - (player.lastChatAt || 0) < 800) return fail(player, 'CHAT_RATE_LIMIT', '发言太快，请稍后再发');
    player.lastChatAt = now;
    const entry = {
      id: randomUUID(), roomId: room.id, text,
      kind: msg.kind === 'chat' ? 'chat' : 'danmaku',
      sender: player.name?.trim() || (isSpectator ? '观战观众' : '球友'),
      role: isSpectator ? 'spectator' : 'player', seat: isSpectator ? null : seat, ts: now,
    };
    room.chatHistory.push(entry);
    if (room.chatHistory.length > 30) room.chatHistory.shift();
    sendPlayers(room, 'chat', entry);
    sendSpectators(room, 'chat', entry);
  }

  function handle(player, msg) {
    const room = player.room;
    // Rally frames can cross peer_left. The client's leave_room or next command ends the grace period.
    if (player.latePlayUntil && msg.type !== 'ping') {
      if (!room && Date.now() < player.latePlayUntil && isRallyMessage(msg)) return;
      player.latePlayUntil = 0;
    }
    switch (msg.type) {
      case 'chat': return handleChat(player, msg);
      case 'ping': return send(player, 'pong', timestamps(msg));
      case 'leave_room': return leave(player);
      case 'cancel_match': return cancel(player);
      case 'create_room':
      case 'join_room':
      case 'spectate_room':
      case 'reconnect_room':
      case 'quick_match': {
        if (room) return fail(player, 'IN_ROOM', '请先离开当前房间');
        player.name = nickname(msg.nickname ?? msg.name ?? player.name);
        const options = matchOptions(msg);
        if (msg.type === 'quick_match') return quickMatch(player, options);
        cancel(player);
        if (msg.type === 'create_room') return createRoom(player, null, options);
        const id = typeof msg.roomId === 'string' ? msg.roomId.trim().toUpperCase() : '';
        const target = rooms.get(id);
        const expired = target && SLOTS.find(slot => target.disconnects[slot]?.expiresAt <= Date.now());
        if (expired) destroyRoom(target, target[expired], 'disconnect_timeout');
        if (!target || expired) return fail(player, 'NO_ROOM', '房间不存在');
        if (msg.type === 'reconnect_room') return reconnect(target, player, msg.playerToken);
        if (msg.type === 'spectate_room') {
          if (target.spectators.size >= 20) return fail(player, 'SPECTATORS_FULL', '观战人数已满');
          const name = msg.name ?? msg.nickname;
          player.name = typeof name === 'string' && name.trim() ? nickname(name) : '观战观众';
          player.room = target;
          target.spectators.add(player);
          send(player, 'spectate_joined', spectatorSnapshot(target));
          sendChatHistory(player, target);
          return notifyCount(target);
        }
        const slot = isDoubles(target) ? nextDoublesSlot(target)
          : !target.p2 && !target.disconnects.p2 ? 'p2' : null;
        if (!slot) return fail(player, 'ROOM_FULL', '房间已满');
        seatPlayer(target, slot, player, options);
        if (!target.started && !readyToStart(target)) {
          send(player, 'room_joined', {
            roomId: target.id, role: slot, seat: slot, slot, playerToken: player.playerToken,
            waitingForHost: true, message: '房主正在返回，马上开局',
            gameSpeed: normalizeGameSpeed(target.gameSpeed),
            format: target.matchFormat, ...doublesFields(target), started: false,
            spectatorCount: target.spectators.size,
          });
          return sendChatHistory(player, target);
        }
        if (isDoubles(target)) {
          broadcastRoomJoined(target, player);
          if (!target.started) beginMatch(target);
          return;
        }
        beginMatch(target);
        return sendChatHistory(player, target);
      }
    }
    if (room?.spectators.has(player)) return fail(player, 'SPECTATOR_ONLY', '观战者不能操作对局');
    if (msg.type === 'set_game_speed') {
      if (!room) return fail(player, 'NO_ROOM', '当前不在房间内');
      const seat = seatOf(room, player);
      if (seat !== 'p1') return fail(player, 'HOST_ONLY', '仅房主可调整本局速率');
      room.gameSpeed = normalizeGameSpeed(msg.gameSpeed);
      if (room.match) room.match.gameSpeed = room.gameSpeed;
      const payload = {
        roomId: room.id, gameSpeed: room.gameSpeed, by: 'p1', serverTime: Date.now(),
      };
      sendPlayers(room, 'room_speed', payload);
      sendSpectators(room, 'room_speed', payload);
      return;
    }
    if (!room?.started) return fail(player, 'NO_MATCH', '尚未开始对战');
    const slot = seatOf(room, player);
    const role = slot;
    const side = slotSide(role);
    if (msg.type === 'emote') {
      if (!EMOTES.has(msg.emote)) return;
      return relay(room, player, 'emote', isDoubles(room)
        ? { emote: msg.emote, side, slot, fromName: player.name }
        : { emote: msg.emote, side, fromName: player.name });
    }
    if (msg.type === 'rematch') {
      if (!room.match.winner || room.rematch.has(player)) return;
      room.rematch.add(player);
      if (room.rematch.size === SLOTS.filter(s => room[s]).length) return beginMatch(room);
      for (const peer of othersOf(room, player)) {
        send(peer, 'rematch_requested', isDoubles(room)
          ? { roomId: room.id, by: role, from: side }
          : { roomId: room.id, by: role });
      }
      return;
    }
    const peerReconnecting = isDoubles(room)
      ? othersOf(room, player).some(peer => peer.reconnectTimer)
      : opponentOf(room, player).reconnectTimer;
    if (peerReconnecting || room.match.winner || (msg.rallyId != null && msg.rallyId !== room.rallyId)) return;
    switch (msg.type) {
      case 'pos': {
        if (!validPos(msg)) return fail(player, 'BAD_POS', '无效坐标');
        const { x, z, vx = 0, vz = 0 } = msg;
        const position = {
          x, z, vx, vz, ...forwardedFields(msg),
          ...(isDoubles(room) ? { slot } : {}), ...timestamps(msg),
        };
        // Spectators see wire coordinates from p1's view; peer_pos already carries side.
        if (isDoubles(room)) {
          for (const peer of othersOf(room, player)) send(peer, 'peer_pos', position);
          return sendSpectators(room, 'peer_pos', { ...position, side });
        }
        send(opponentOf(room, player), 'peer_pos', position);
        return sendSpectators(room, 'peer_pos', { ...position, side });
      }
      case 'hit':
      case 'shot': {
        if (!validHit(msg)) return fail(player, 'BAD_HIT', '无效击球');
        if ((msg.isServe || msg.shotType === 'serve') && (room.lastHitter || room.match.server !== side)) {
          return fail(player, 'BAD_SERVE', '当前没有发球权');
        }
        clearClaim(room);
        room.match.phase = 'rally';
        room.lastHitter = side;
        room.lastShotType = msg.shotType;
        const shot = {
          ...forwardedFields(msg), side, ...(isDoubles(room) ? { slot } : {}),
          rallyId: room.rallyId, ...timestamps(msg),
        };
        if (isDoubles(room)) room.currentHit = shot;
        return relay(room, player, 'peer_hit', shot);
      }
      case 'state': {
        if (!validState(msg)) return fail(player, 'BAD_STATE', '无效状态');
        const state = {
          ...forwardedFields(msg, true), side, ...(isDoubles(room) ? { slot } : {}), ...timestamps(msg),
        };
        return relay(room, player, 'peer_state', state);
      }
      case 'point_claim':
      case 'point_result': return claimPoint(room, player, msg);
      default: fail(player, 'UNKNOWN_TYPE', '未知消息类型');
    }
  }

  wss.on('connection', ws => {
    ws.player = {
      ws, clientId: 'c_' + randomUUID(), presenceJoined: false,
      lastChatAt: 0, lastSeenAt: Date.now(), room: null, timer: null,
    };
    ws.alive = true;
    ws.on('pong', () => {
      ws.alive = true;
      if (ws.player) ws.player.lastSeenAt = Date.now();
    });
    ws.on('message', (data, binary) => {
      const player = ws.player;
      let msg;
      try {
        if (!binary) msg = JSON.parse(data.toString());
      } catch {
        return fail(player, 'BAD_MESSAGE', '无效 JSON');
      }
      if (typeof msg?.type !== 'string') return fail(player, 'BAD_MESSAGE', '缺少消息类型');
      player.lastSeenAt = Date.now();
      if (presenceCommands.has(msg.type)) return presence.handle(player, msg);
      handle(player, msg);
      if (roomCommands.has(msg.type)) presence.publish();
    });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      leave(ws.player, true);
      presence.publish();
    });
  });

  function start(port = Number(process.env.PORT || 8780), host = '0.0.0.0') {
    return new Promise((resolveStart, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolveStart(server.address());
      });
    });
  }

  let closing;
  function close() {
    if (!closing) {
      clearInterval(heartbeat);
      clearInterval(presenceSweep);
      for (const player of queue) cancel(player);
      for (const room of rooms.values()) destroyRoom(room);
      for (const ws of wss.clients) ws.terminate();
      closing = Promise.all([
        new Promise(done => wss.close(done)),
        new Promise(done => server.close(done)),
      ]).then(() => {});
    }
    return closing;
  }

  return { server, wss, start, close, getStats };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const game = createGameServer();
  const address = await game.start();
  console.log(`羽刃服务已启动 http://${address.address}:${address.port}`);
  process.once('SIGTERM', game.close);
  process.once('SIGINT', game.close);
}
