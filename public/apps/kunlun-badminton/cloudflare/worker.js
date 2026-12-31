import { DurableObject } from 'cloudflare:workers';
import { createMatchState, normalizeGameSpeed, resolvePoint, SHOT_TYPES } from '../shared/physics.js';

const VERSION = '3.5.2';
const RUNTIME = 'cloudflare-workers';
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
const MAX_PAYLOAD_BYTES = 16 * 1024;
const MAX_SPECTATORS = 20;
const DEFAULT_MATCH_AI_TIMEOUT_MS = 8000;
const CLAIM_DEDUPE_MS = 150;
const WAITING_GRACE_MS = 300_000;
const LATE_PLAY_GRACE_MS = 1500;
const DEFAULT_RECONNECT_GRACE_MS = 15000;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
const AI_NAMES = [
  '小林爱挑球', '羽球阿哲', '晚风穿堂', '橙子同学',
  '周末打球吗', '网前小许', '林间飞羽', '阿远不熬夜',
];
const DIFFICULTIES = ['rookie', 'club', 'provincial', 'master'];
const VALID_EMOTES = new Set(['nice', 'steady', 'again', 'fire']);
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
const TEXT_ENCODER = new TextEncoder();

function randomInt(max) {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / max) * max;
  let value;
  do {
    crypto.getRandomValues(buf);
    value = buf[0];
  } while (value >= limit);
  return value % max;
}

function pick(list) {
  return list[randomInt(list.length)];
}

function generateToken(byteLength = 16) {
  if (byteLength === 16 && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function bytesToHex(bytes) {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey(
    'raw', TEXT_ENCODER.encode(password), 'PBKDF2', false, ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits({
    name: 'PBKDF2',
    salt: hexToBytes(saltHex),
    iterations: PBKDF2_ITERATIONS,
    hash: 'SHA-256',
  }, key, 256);
  return bytesToHex(new Uint8Array(derived));
}

async function createPasswordHash(password) {
  const salt = new Uint8Array(SALT_BYTES);
  crypto.getRandomValues(salt);
  const saltHex = bytesToHex(salt);
  return { salt: saltHex, hash: await hashPassword(password, saltHex) };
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

function apiJson(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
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

function bearerToken(request) {
  const match = /^Bearer\s+(\S+)$/i.exec((request.headers.get('Authorization') || '').trim());
  return match ? match[1] : null;
}

async function readJsonBody(request) {
  try {
    const text = await request.text();
    if (text.length > MAX_PAYLOAD_BYTES) return null;
    const body = JSON.parse(text);
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

function normalizeNickname(name) {
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 24) : '球友';
}

function normalizeRoomId(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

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

function slotSide(slot) {
  return slot === 'p1' || slot === 'p3' ? 'near' : 'far';
}

function isDoubles(room) {
  return room?.matchFormat === 'doubles';
}

function forwardedFields(msg, axesAllowed = false) {
  const out = {};
  for (const [key, value] of Object.entries(msg)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (RESERVED_META.has(key) && !(axesAllowed && (key === 'x' || key === 'z' || key === 'vx' || key === 'vz'))) continue;
    if (key === 'pos' || key === 'vel') {
      if (value && typeof value === 'object' && !Array.isArray(value)
        && Object.values(value).every(Number.isFinite)) out[key] = value;
    } else if (value == null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) {
      out[key] = value;
    }
  }
  return out;
}

function timestamps(msg) {
  return {
    t: Number.isFinite(msg?.t) ? msg.t : undefined,
    serverTime: Date.now(),
  };
}

function isSocketOpen(ws) {
  return Boolean(ws && ws.readyState === 1);
}

function send(target, type, fields = {}) {
  const ws = target?.ws;
  if (!isSocketOpen(ws)) return false;
  try {
    ws.send(JSON.stringify({ ...fields, type }));
    return true;
  } catch {
    return false;
  }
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
  return Object.entries(msg).every(([key, value]) => {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return false;
    if (key === 'pos' || key === 'vel') {
      return Boolean(
        value && typeof value === 'object' && !Array.isArray(value)
        && Object.values(value).every(Number.isFinite)
      );
    }
    return value == null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);
  });
}

function validState(msg) {
  return Object.keys(forwardedFields(msg, true)).length > 0
    && Object.entries(msg).every(([key, value]) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') return false;
      if (key === 'pos' || key === 'vel') {
        return Boolean(
          value && typeof value === 'object' && !Array.isArray(value)
          && Object.values(value).every(Number.isFinite)
        );
      }
      return value == null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);
    });
}

function snapshot(room) {
  const { score, server, phase, winner } = room.match;
  const flight = isDoubles(room) && phase === 'rally' && room.currentHit
    ? { currentHit: room.currentHit, flightAgeMs: Date.now() - room.currentHit.serverTime } : {};
  return {
    ...flight,
    roomId: room.id,
    rallyId: room.rallyId,
    gameSpeed: normalizeGameSpeed(room.gameSpeed),
    score: { near: score.near, far: score.far },
    server,
    phase,
    winner,
    matchOver: Boolean(winner),
  };
}

function playersList(room) {
  return SLOTS.filter(slot => room[slot]).map(slot => ({
    slot,
    name: room.names[slot],
    characterId: room.characters[slot]?.characterId ?? null,
    partnerCharacterId: room.characters[slot]?.partnerCharacterId ?? null,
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
    ...snapshot(room),
    role: 'spectator',
    p1Name: room.names.p1 || '房主',
    p2Name: room.names.p2 || '等待加入',
    spectatorCount: room.spectators.size,
  };
  if (isDoubles(room)) {
    return {
      ...base, ...doublesFields(room),
      p3Name: room.names.p3 || '等待加入',
      p4Name: room.names.p4 || '等待加入',
    };
  }
  return base;
}

function readyToStart(room) {
  const partner = room.teamMode === 'coop' ? 'p3' : 'p2';
  return Boolean(room.p1 && room[partner]) && SLOTS.every(slot =>
    !room.disconnects[slot] && (!room[slot] || isSocketOpen(room[slot].ws)));
}

function playerSnapshot(room, role) {
  const oppRole = role === 'p1' ? 'p2' : 'p1';
  const opponentName = oppRole === 'p1' ? room.names.p1 : room.names.p2;
  const base = {
    ...snapshot(room),
    role,
    playerToken: room.tokens[role],
    opponent: opponentName,
    opponentName,
    spectatorCount: room.spectators.size,
  };
  if (isDoubles(room)) {
    const side = slotSide(role);
    const rivals = SLOTS.filter(slot => room[slot] && slotSide(slot) !== side);
    const name = rivals.length ? room.names[rivals[0]] : '等待加入';
    return {
      ...base, ...doublesFields(room),
      opponent: name, opponentName: name,
      slot: role, side, team: side,
    };
  }
  return base;
}

function parseTimeoutMs(raw, fallback) {
  if (raw == null || raw === '') return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 2147483647 ? parsed : fallback;
}

class BadmintonHubBase extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.players = new Map();
    this.rooms = new Map();
    this.queue = new Set();
    this.presenceTimeoutMs = parseTimeoutMs(env?.PRESENCE_TIMEOUT_MS, PRESENCE_TIMEOUT_MS);
    this.presence = createPresence(
      () => [...this.players.values()],
      this.queue,
      p => this.saveAttachment(p),
      { heartbeatTtlMs: this.presenceTimeoutMs, onPrune: now => this.pruneStalePlayers(now) },
    );
    this.scheduledAlarmAt = null;
    this.matchAiTimeoutMs = parseTimeoutMs(env?.MATCH_AI_TIMEOUT_MS, DEFAULT_MATCH_AI_TIMEOUT_MS);
    this.reconnectGraceMs = parseTimeoutMs(env?.RECONNECT_GRACE_MS, DEFAULT_RECONNECT_GRACE_MS);

    this.sql = this.ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS waiting_rooms (
      room_id TEXT PRIMARY KEY, payload TEXT NOT NULL, expires_at INTEGER NOT NULL
    )`);
    // Include rooms with no surviving sockets when rebuilding the alarm schedule.
    for (const row of this.sql.exec('SELECT payload, expires_at FROM waiting_rooms')) {
      this.hydrateWaitingRoom(row);
    }
    try {
      for (const ws of this.ctx.getWebSockets()) {
        this.restorePlayer(ws);
      }
    } catch {
      // Ignore hibernation recovery errors on fresh instances.
    }
    // An expiry alarm can itself wake the object. Notify surviving guests first.
    for (const room of this.rooms.values()) {
      if (room.expiresAt <= Date.now()) this.destroyRoom(room, null, 'disconnect_timeout');
    }
    this.syncAlarm();
  }

  saveWaitingRoom(room) {
    const { id, matchFormat, teamMode, names, tokens, characters, chatHistory, createdAt } = room;
    // A join or chat must never extend an absent player's grace period.
    const deadlines = Object.values(room.disconnects).filter(Boolean).map(d => d.expiresAt);
    const expiresAt = deadlines.length ? Math.min(...deadlines) : Date.now() + WAITING_GRACE_MS;
    room.expiresAt = expiresAt;
    const payload = {
      id, matchFormat, teamMode, gameSpeed: normalizeGameSpeed(room.gameSpeed),
      names, tokens, characters, chatHistory, createdAt, expiresAt,
      disconnects: room.disconnects,
    };
    this.sql.exec('INSERT OR REPLACE INTO waiting_rooms (room_id, payload, expires_at) VALUES (?, ?, ?)',
      id, JSON.stringify(payload), expiresAt);
    this.syncAlarm();
  }

  findRoom(id) {
    const room = this.rooms.get(id);
    if (room) {
      if (SLOTS.some(slot => room.disconnects[slot]?.expiresAt <= Date.now())) {
        this.destroyRoom(room, null, 'disconnect_timeout');
        return null;
      }
      return room;
    }
    const [row] = this.sql.exec('SELECT payload, expires_at FROM waiting_rooms WHERE room_id = ?', id).toArray();
    if (!row) return null;
    if (row.expires_at <= Date.now()) {
      this.sql.exec('DELETE FROM waiting_rooms WHERE room_id = ?', id);
      return null;
    }
    return this.hydrateWaitingRoom(row);
  }

  hydrateWaitingRoom(row) {
    const data = JSON.parse(row.payload);
    const gameSpeed = normalizeGameSpeed(data.gameSpeed);
    const restored = {
      ...data, gameSpeed, started: false, rallyId: 1,
      match: createMatchState({ matchFormat: data.matchFormat, gameSpeed }),
      spectators: new Set(), rematch: new Set(), disconnects: {},
    };
    for (const slot of SLOTS) {
      const playerToken = data.tokens[slot];
      if (playerToken) {
        restored.disconnects[slot] = data.disconnects?.[slot] ?? {
          playerToken, waiting: true, expiresAt: row.expires_at,
        };
      }
    }
    this.rooms.set(data.id, restored);
    return restored;
  }

  restorePlayer(ws) {
    if (this.players.has(ws)) return this.players.get(ws);
    let att = null;
    try {
      att = ws.deserializeAttachment();
    } catch {
      att = null;
    }
    const player = {
      id: typeof att?.id === 'string' ? att.id : generateToken(8),
      ws,
      clientId: att?.clientId ?? 'c_' + generateToken(),
      presenceJoined: Boolean(att?.presenceJoined),
      loggedIn: Boolean(att?.loggedIn),
      playerId: att?.playerId,
      lastSocialAt: att?.lastSocialAt,
      lastSeenAt: Number.isFinite(att?.lastSeenAt) ? att.lastSeenAt : Date.now(),
      name: normalizeNickname(att?.name),
      lastChatAt: att?.lastChatAt ?? 0,
      room: null,
      role: null,
      token: typeof att?.playerToken === 'string' ? att.playerToken : null,
      spectatingRoom: null,
      queueDeadline: Number.isFinite(att?.queueDeadline) ? att.queueDeadline : null,
      queueOptions: null,
    };
    this.players.set(ws, player);
    if (player.queueDeadline != null) {
      player.queueOptions = att.queueOptions ?? {};
      this.queue.add(player);
    }
    const room = this.rooms.get(att?.roomId ?? att?.spectatingRoomId);
    if (room && !room.started) {
      const role = att.role;
      if (att.spectatingRoomId === room.id) {
        room.spectators.add(player);
        player.spectatingRoom = room;
      } else if (player.token && room.disconnects[role]?.playerToken === player.token) {
        room[role] = player;
        room.disconnects[role] = null;
        player.room = room;
        player.role = role;
        player.name = room.names[role];
      }
    }
    return player;
  }

  saveAttachment(player) {
    if (!player?.ws) return;
    try {
      player.ws.serializeAttachment({
        id: player.id,
        name: player.name,
        clientId: player.clientId,
        presenceJoined: player.presenceJoined,
        loggedIn: player.loggedIn,
        playerId: player.playerId,
        lastSocialAt: player.lastSocialAt,
        lastSeenAt: player.lastSeenAt,
        queueOptions: player.queueOptions,
        lastChatAt: player.lastChatAt,
        roomId: player.room?.id ?? null,
        role: player.role ?? null,
        playerToken: player.token ?? null,
        spectatingRoomId: player.spectatingRoom?.id ?? null,
        queueDeadline: player.queueDeadline ?? null,
      });
    } catch {
      // Ignore attachment serialization errors on closing sockets.
    }
  }

  async fetch(request) {
    try {
      const upgrade = (request.headers.get('Upgrade') || '').toLowerCase();
      if (upgrade !== 'websocket') {
        return new Response('Expected WebSocket upgrade', {
          status: 426,
          headers: { Upgrade: 'websocket' },
        });
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);

      const player = {
        id: generateToken(8),
        ws: server,
        clientId: 'c_' + generateToken(),
        presenceJoined: false,
        lastSeenAt: Date.now(),
        name: '球友',
        lastChatAt: 0,
        room: null,
        role: null,
        token: null,
        spectatingRoom: null,
        queueDeadline: null,
        queueOptions: null,
      };
      this.players.set(server, player);
      this.saveAttachment(player);
      this.syncAlarm();

      return new Response(null, { status: 101, webSocket: client });
    } catch {
      return new Response('WebSocket setup failed', { status: 500 });
    }
  }

  async webSocketMessage(ws, message) {
    try {
      const player = this.restorePlayer(ws);
      if (typeof message !== 'string') {
        return fail(player, 'BAD_MESSAGE', '仅支持文本消息');
      }
      if (message.length > MAX_PAYLOAD_BYTES || TEXT_ENCODER.encode(message).byteLength > MAX_PAYLOAD_BYTES) {
        return fail(player, 'BAD_MESSAGE', '消息体积超出限制');
      }
      let msg;
      try {
        msg = JSON.parse(message);
      } catch {
        return fail(player, 'BAD_MESSAGE', '无效 JSON');
      }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') {
        return fail(player, 'BAD_MESSAGE', '缺少消息类型');
      }
      player.lastSeenAt = Date.now();
      if (msg.type === 'ping') this.saveAttachment(player);
      if (presenceCommands.has(msg.type)) return this.presence.handle(player, msg);
      this.handleMessage(player, msg);
      if (roomCommands.has(msg.type)) this.presence.publish();
    } catch {
      try {
        const player = this.players.get(ws);
        if (player) fail(player, 'INTERNAL_ERROR', '消息处理异常');
      } catch {
        // Swallow secondary errors to keep DO healthy.
      }
    }
  }

  async webSocketClose(ws, code, reason) {
    try {
      this.handleDisconnect(ws);
      this.presence.publish();
    } catch {
      // Ensure cleanup errors never crash the DO.
    }
    try {
      ws.close(typeof code === 'number' ? code : 1000, typeof reason === 'string' ? reason : '');
    } catch {
      // Socket may already be closed.
    }
  }

  async webSocketError(ws) {
    try {
      this.handleDisconnect(ws);
      this.presence.publish();
    } catch {
      // Ensure cleanup errors never crash the DO.
    }
    try {
      ws.close(1011, 'WebSocket error');
    } catch {
      // Socket may already be closed.
    }
  }

  pruneStalePlayers(now = Date.now()) {
    if (this._pruningStale) return false;
    this._pruningStale = true;
    let pruned = false;
    try {
      for (const [ws, player] of [...this.players.entries()]) {
        if (!isSocketOpen(ws) || now - (player.lastSeenAt ?? 0) > this.presenceTimeoutMs) {
          pruned = true;
          this.handleDisconnect(ws);
          this.players.delete(ws);
          try {
            ws.close(4000, 'heartbeat_timeout');
          } catch {
            // Socket may already be closed.
          }
        }
      }
    } finally {
      this._pruningStale = false;
    }
    if (pruned) this.syncAlarm();
    return pruned;
  }

  async alarm() {
    try {
      this.scheduledAlarmAt = null;
      const now = Date.now();
      this.pruneStalePlayers(now);

      for (const player of [...this.queue]) {
        if (player.queueDeadline != null && player.queueDeadline <= now) {
          this.queue.delete(player);
          player.queueDeadline = null;
          player.queueOptions = null;
          this.saveAttachment(player);
          if (isSocketOpen(player.ws)) {
            const name = pick(AI_NAMES);
            const payload = {
              nickname: name,
              opponent: name,
              opponentName: name,
              difficulty: pick(DIFFICULTIES),
              serverTime: now,
            };
            if (player.lastQueueOptions?.matchFormat === 'doubles') {
              const partner = pick(AI_NAMES.filter(item => item !== name));
              payload.matchFormat = 'doubles';
              payload.partnerName = partner;
              payload.partnerCharacterId = player.lastQueueOptions.partnerCharacterId ?? null;
            }
            send(player, 'match_ai', payload);
          }
          player.lastQueueOptions = null;
        }
      }

      for (const room of [...this.rooms.values()]) {
        if (room.pendingClaim && room.pendingClaim.deadline <= now) {
          this.awardPoint(room, room.pendingClaim.msg);
        }
      }

      for (const room of [...this.rooms.values()]) {
        const expired = SLOTS.some(slot => room.disconnects[slot]?.expiresAt <= now);
        if (expired) {
          this.destroyRoom(room, null, 'disconnect_timeout');
        } else if (!room.started && room.expiresAt - WAITING_GRACE_MS / 2 <= now
          && !Object.values(room.disconnects).some(Boolean)) {
          this.saveWaitingRoom(room);
        }
      }

      this.presence.publish();
      await this.syncAlarm();
    } catch {
      // Never allow alarm handler to throw unhandled errors.
    }
  }

  computeNextDeadline() {
    let min = null;
    const consider = ts => {
      if (Number.isFinite(ts) && (min === null || ts < min)) min = ts;
    };
    const now = Date.now();
    for (const player of this.queue) {
      consider(player.queueDeadline);
    }
    for (const player of this.players.values()) {
      consider(Math.max(now + 200, (player.lastSeenAt ?? now) + this.presenceTimeoutMs + 100));
    }
    for (const room of this.rooms.values()) {
      consider(room.pendingClaim?.deadline);
      // Refresh the recovery snapshot while all seated players remain connected.
      if (!room.started && !Object.values(room.disconnects).some(Boolean)) {
        consider(room.expiresAt - WAITING_GRACE_MS / 2);
      }
      for (const slot of SLOTS) consider(room.disconnects[slot]?.expiresAt);
    }
    return min;
  }

  syncAlarm() {
    try {
      const next = this.computeNextDeadline();
      if (next === null) {
        if (this.scheduledAlarmAt !== null) {
          this.scheduledAlarmAt = null;
          return this.ctx.storage.deleteAlarm().catch(() => {});
        }
        return Promise.resolve();
      }
      const target = Math.max(Date.now() + 1, next);
      if (this.scheduledAlarmAt !== target) {
        this.scheduledAlarmAt = target;
        return this.ctx.storage.setAlarm(target).catch(() => {});
      }
      return Promise.resolve();
    } catch {
      return Promise.resolve();
    }
  }

  broadcastSpectators(room, type, fields) {
    if (!room?.spectators?.size) return;
    for (const spectator of [...room.spectators]) {
      if (!send(spectator, type, fields) && !isSocketOpen(spectator.ws)) {
        room.spectators.delete(spectator);
        spectator.spectatingRoom = null;
      }
    }
  }

  broadcastSpectatorCount(room) {
    if (!room) return;
    const count = room.spectators.size;
    const payload = {
      roomId: room.id,
      count,
      spectatorCount: count,
      serverTime: Date.now(),
    };
    if (isDoubles(room)) {
      for (const slot of SLOTS) {
        if (room[slot]) send(room[slot], 'spectator_count', payload);
      }
    } else {
      if (room.p1) send(room.p1, 'spectator_count', payload);
      if (room.p2) send(room.p2, 'spectator_count', payload);
    }
    this.broadcastSpectators(room, 'spectator_count', payload);
  }

  cancelQueue(player) {
    const existed = this.queue.delete(player);
    if (player.queueDeadline !== null) {
      player.queueDeadline = null;
      this.saveAttachment(player);
    }
    player.queueOptions = null;
    player.lastQueueOptions = null;
    if (existed) this.syncAlarm();
  }

  leaveSpectate(player) {
    const room = player.spectatingRoom;
    if (!room) return;
    room.spectators.delete(player);
    player.spectatingRoom = null;
    this.saveAttachment(player);
    if (this.rooms.has(room.id)) {
      this.broadcastSpectatorCount(room);
    }
  }

  clearClaim(room) {
    if (!room?.pendingClaim) return;
    room.pendingClaim = null;
    this.syncAlarm();
  }

  generateRoomId() {
    let id;
    do {
      id = Array.from({ length: 6 }, () => pick(ALPHABET)).join('');
    } while (this.rooms.has(id));
    return id;
  }

  seatPlayer(room, slot, player, options = {}) {
    const token = generateToken();
    room[slot] = player;
    room.names[slot] = player.name;
    room.tokens[slot] = token;
    room.characters[slot] = {
      characterId: options.characterId ?? null, partnerCharacterId: options.partnerCharacterId ?? null,
      racketId: options.racketId ?? null,
    };
    room.disconnects[slot] = null;
    player.room = room;
    player.role = slot;
    player.token = token;
    this.saveAttachment(player);
    return token;
  }

  createRoom(p1, p2 = null, options = {}) {
    const id = this.generateRoomId();
    const gameSpeed = normalizeGameSpeed(options.gameSpeed);
    const room = {
      id,
      p1: null, p2: null, p3: null, p4: null,
      names: { p1: null, p2: null, p3: null, p4: null },
      tokens: { p1: null, p2: null, p3: null, p4: null },
      characters: { p1: null, p2: null, p3: null, p4: null },
      matchFormat: options.matchFormat === 'doubles' ? 'doubles' : 'singles',
      teamMode: options.matchFormat === 'doubles' && options.teamMode === 'coop' ? 'coop' : 'versus',
      gameSpeed,
      match: createMatchState({ gameSpeed }),
      started: Boolean(p2), createdAt: Date.now(),
      rallyId: 1,
      lastHitter: null,
      rematch: new Set(),
      pendingClaim: null,
      spectators: new Set(), chatHistory: [],
      disconnects: { p1: null, p2: null, p3: null, p4: null },
    };
    this.rooms.set(id, room);

    const p1Token = this.seatPlayer(room, 'p1', p1, options);
    if (!p2) this.saveWaitingRoom(room);
    if (isDoubles(room)) {
      if (p2) {
        const slot = room.teamMode === 'coop' ? 'p3' : 'p2';
        this.seatPlayer(room, slot, p2, options.p2Options ?? options);
        this.broadcastRoomJoined(room, slot);
        sendChatHistory(p1, room);
        this.beginMatch(room);
      } else {
        room.match = createMatchState({ matchFormat: 'doubles', gameSpeed });
        send(p1, 'room_created', {
          roomId: id,
          role: 'p1',
          slot: 'p1',
          playerToken: p1Token,
          gameSpeed,
          ...doublesFields(room),
          serverTime: Date.now(),
        });
      }
      return;
    }
    if (p2) {
      const p2Token = this.seatPlayer(room, 'p2', p2);
      room.p2Name = p2.name;
      room.tokens.p2 = p2Token;
      this.beginMatch(room);
      sendChatHistory(p1, room);
      sendChatHistory(p2, room);
    } else {
      room.p1Name = p1.name;
      send(p1, 'room_created', {
        roomId: id,
        role: 'p1',
        playerToken: p1Token,
        gameSpeed,
        serverTime: Date.now(),
      });
    }
  }

  broadcastRoomJoined(room, slot) {
    const now = Date.now();
    const players = playersList(room);
    const common = {
      ...(room.started ? snapshot(room) : {}),
      roomId: room.id, slot, matchFormat: room.matchFormat,
      gameSpeed: normalizeGameSpeed(room.gameSpeed),
      teamMode: room.teamMode, players, started: Boolean(room.started),
      spectatorCount: room.spectators.size, serverTime: now,
    };
    for (const seat of SLOTS) {
      const player = room[seat];
      if (!player) continue;
      send(player, 'room_joined', seat === slot
        ? { ...common, role: slot, playerToken: room.tokens[slot] }
        : common);
      if (seat === slot) sendChatHistory(player, room);
    }
    this.broadcastSpectators(room, 'room_joined', common);
  }

  beginMatch(room) {
    this.clearClaim(room);
    if (!room.started) this.sql.exec('DELETE FROM waiting_rooms WHERE room_id = ?', room.id);
    room.started = true;
    this.syncAlarm();
    const gameSpeed = normalizeGameSpeed(room.gameSpeed);
    room.match = isDoubles(room)
      ? createMatchState({ matchFormat: 'doubles', gameSpeed })
      : createMatchState({ gameSpeed });
    room.lastHitter = null;
    room.rematch.clear();
    const now = Date.now();

    for (const slot of SLOTS) {
      const player = room[slot];
      if (!player) continue;
      send(player, 'match_start', { ...playerSnapshot(room, slot), serverTime: now });
    }
    this.broadcastSpectators(room, 'match_start', { ...spectatorSnapshot(room), serverTime: now });
  }

  claimPoint(room, player, msg) {
    if (!room.lastHitter) return;
    const side = slotSide(player.role);
    if (room.pendingClaim) {
      if (room.pendingClaim.side !== side) {
        this.awardPoint(room, room.pendingClaim.msg);
      }
      return;
    }
    const landing = msg.landingResult ?? msg.landing;
    if (!landing) {
      return this.awardPoint(room, msg);
    }
    if (!validLanding(landing)) {
      return fail(player, 'BAD_LANDING', '无效落点');
    }
    room.pendingClaim = {
      side,
      role: player.role,
      msg: { ...msg, landingResult: landing },
      deadline: Date.now() + CLAIM_DEDUPE_MS,
    };
    this.syncAlarm();
  }

  awardPoint(room, msg) {
    this.clearClaim(room);
    if (!room.started || !room.lastHitter) return;
    const match = room.match;
    const landing = msg.landingResult ?? msg.landing;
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
    const update = {
      ...snapshot(room),
      scorer,
      reason,
      serverTime: Date.now(),
    };
    for (const slot of SLOTS) {
      if (room[slot]) send(room[slot], 'score_update', update);
    }
    this.broadcastSpectators(room, 'score_update', update);
  }

  destroyRoom(room, leavingPlayer = null, reason) {
    if (!room) return;
    this.clearClaim(room);
    if (!room.started) this.sql.exec('DELETE FROM waiting_rooms WHERE room_id = ?', room.id);
    this.rooms.delete(room.id);
    const now = Date.now();
    const payload = { roomId: room.id, ...(reason ? { reason } : {}), serverTime: now };

    for (const slot of SLOTS) {
      const p = room[slot];
      if (!p) continue;
      room[slot] = null;
      p.room = null;
      p.role = null;
      p.token = null;
      this.saveAttachment(p);
      if (isDoubles(room)) {
        if (p !== leavingPlayer) {
          p.latePlayUntil = now + LATE_PLAY_GRACE_MS;
          send(p, 'peer_left', {
            ...payload,
            ...(leavingPlayer ? { slot: leavingPlayer.role, side: slotSide(leavingPlayer.role) } : {}),
          });
        }
      } else if (p !== leavingPlayer) {
        if (room.started) p.latePlayUntil = now + LATE_PLAY_GRACE_MS;
        send(p, 'peer_left', payload);
      }
    }

    for (const spectator of [...room.spectators]) {
      spectator.spectatingRoom = null;
      this.saveAttachment(spectator);
      send(spectator, 'peer_left', payload);
    }
    room.spectators.clear();
    room.p1Name = room.names.p1;
    room.p2Name = room.names.p2;
    for (const slot of SLOTS) room.disconnects[slot] = null;
    this.syncAlarm();
  }

  leaveRoom(player) {
    this.cancelQueue(player);
    if (player.spectatingRoom) {
      this.leaveSpectate(player);
      return;
    }
    if (player.room) {
      this.destroyRoom(player.room, player);
    }
  }

  handleDisconnect(ws) {
    const player = this.players.get(ws);
    this.players.delete(ws);
    if (!player) return;

    this.cancelQueue(player);
    if (player.spectatingRoom) {
      this.leaveSpectate(player);
    }

    const room = player.room;
    if (!room) {
      this.syncAlarm();
      return;
    }

    const role = player.role;
    player.room = null;
    player.role = null;
    player.token = null;

    if (!role || room[role] !== player) return;
    room[role] = null;

    if (room.match?.winner) return this.destroyRoom(room, player);

    const now = Date.now();
    const deadline = now + (room.started ? this.reconnectGraceMs : WAITING_GRACE_MS);
    room.disconnects[role] = {
      playerToken: room.tokens[role], expiresAt: deadline, waiting: !room.started,
    };
    if (!room.started) return this.saveWaitingRoom(room);

    const peers = isDoubles(room)
      ? SLOTS.filter(slot => slot !== role && room[slot]).map(slot => room[slot])
      : [room[role === 'p1' ? 'p2' : 'p1']].filter(Boolean);
    const notifyPayload = isDoubles(room)
      ? {
        roomId: room.id,
        role,
        slot: role,
        side: slotSide(role),
        graceMs: this.reconnectGraceMs,
        deadline,
        serverTime: now,
      }
      : {
        roomId: room.id,
        role,
        side: slotSide(role),
        graceMs: this.reconnectGraceMs,
        deadline,
        serverTime: now,
      };
    for (const peer of peers) send(peer, 'peer_reconnecting', notifyPayload);
    this.broadcastSpectators(room, 'peer_reconnecting', notifyPayload);
    this.syncAlarm();
  }

  quickMatch(player, options = {}) {
    if (this.queue.has(player)) return;
    player.queueOptions = options;
    player.lastQueueOptions = options;
    for (const peer of [...this.queue]) {
      const peerOptions = peer.queueOptions ?? {};
      if ((peerOptions.matchFormat === 'doubles') !== (options.matchFormat === 'doubles')) continue;
      this.queue.delete(peer);
      peer.queueDeadline = null;
      this.saveAttachment(peer);
      if (peer !== player && isSocketOpen(peer.ws)) {
        this.syncAlarm();
        return this.createRoom(peer, player, { ...peerOptions, p2Options: options });
      }
    }
    player.queueDeadline = Date.now() + this.matchAiTimeoutMs;
    this.queue.add(player);
    this.saveAttachment(player);
    this.syncAlarm();
  }

  handleReconnect(player, msg) {
    if (player.room || player.spectatingRoom) {
      return fail(player, 'IN_ROOM', '请先离开当前房间');
    }
    this.cancelQueue(player);

    const id = normalizeRoomId(msg.roomId);
    const token = typeof (msg.playerToken ?? msg.token) === 'string'
      ? (msg.playerToken ?? msg.token).trim()
      : '';
    const room = this.findRoom(id);
    if (!room) return fail(player, 'NO_ROOM', '房间不存在');

    let role = null;
    if (token) {
      for (const slot of SLOTS) {
        if (room.disconnects[slot] && room.tokens[slot] === token) role = slot;
      }
    }
    if (!role) {
      return fail(player, 'BAD_TOKEN', '重连凭证无效或席位未断线');
    }

    room.disconnects[role] = null;
    room[role] = player;
    player.room = room;
    player.role = role;
    player.token = token;
    player.name = room.names[role];
    this.saveAttachment(player);
    if (!room.started) {
      send(player, 'match_reconnected', {
        ...playerSnapshot(room, role), started: false, waiting: true, format: room.matchFormat,
      });
      sendChatHistory(player, room);
      if (readyToStart(room)) return this.beginMatch(room);
      return this.saveWaitingRoom(room);
    }
    this.syncAlarm();

    const now = Date.now();
    const peers = isDoubles(room)
      ? SLOTS.filter(slot => slot !== role && room[slot]).map(slot => room[slot])
      : [room[role === 'p1' ? 'p2' : 'p1']].filter(Boolean);

    send(player, 'match_reconnected', {
      ...playerSnapshot(room, role),
      peerReconnecting: peers.some(peer => {
        const peerRole = peer === room.p1 ? 'p1' : peer === room.p2 ? 'p2' : peer.role;
        return Boolean(room.disconnects[peerRole]);
      }),
      serverTime: now,
    });

    sendChatHistory(player, room);
    const peerPayload = isDoubles(room)
      ? {
        roomId: room.id,
        role,
        slot: role,
        side: slotSide(role),
        serverTime: now,
      }
      : {
        roomId: room.id,
        role,
        side: slotSide(role),
        serverTime: now,
      };
    for (const peer of peers) send(peer, 'peer_reconnected', peerPayload);
    this.broadcastSpectators(room, 'peer_reconnected', peerPayload);
  }

  handleSpectate(player, msg) {
    if (player.room || player.spectatingRoom) {
      return fail(player, 'IN_ROOM', '请先离开当前房间');
    }
    this.cancelQueue(player);

    const name = msg.name ?? msg.nickname;
    player.name = typeof name === 'string' && name.trim() ? normalizeNickname(name) : '观战观众';
    const id = normalizeRoomId(msg.roomId);
    const room = this.findRoom(id);
    if (!room) return fail(player, 'NO_ROOM', '房间不存在');
    if (room.spectators.size >= MAX_SPECTATORS) {
      return fail(player, 'SPECTATORS_FULL', '观战人数已满');
    }

    room.spectators.add(player);
    player.spectatingRoom = room;
    this.saveAttachment(player);

    send(player, 'spectate_joined', {
      ...spectatorSnapshot(room),
      serverTime: Date.now(),
    });
    sendChatHistory(player, room);
    this.broadcastSpectatorCount(room);
  }

  nextDoublesSlot(room) {
    const order = room.teamMode === 'coop' ? ['p3'] : ['p2', 'p3', 'p4'];
    return order.find(slot => !room[slot] && !room.disconnects[slot]) ?? null;
  }

  handleChat(player, msg) {
    const room = player.room ?? player.spectatingRoom;
    const isSpectator = room?.spectators.has(player);
    const seat = room && SLOTS.find(slot => room[slot] === player);
    if (!seat && !isSpectator) return fail(player, 'NOT_IN_ROOM', '当前不在房间内');

    const cleaned = String(msg.text ?? '').replace(/[\r\n\t\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned) return fail(player, 'CHAT_EMPTY', '消息不能为空');
    const text = Array.from(cleaned).slice(0, 60).join('');
    const now = Date.now();
    if (now - (player.lastChatAt || 0) < 800) return fail(player, 'CHAT_RATE_LIMIT', '发言太快，请稍后再发');
    player.lastChatAt = now;
    this.saveAttachment(player);
    const entry = {
      id: crypto.randomUUID(), roomId: room.id, text,
      kind: msg.kind === 'chat' ? 'chat' : 'danmaku',
      sender: player.name?.trim() || (isSpectator ? '观战观众' : '球友'),
      role: isSpectator ? 'spectator' : 'player', seat: isSpectator ? null : seat, ts: now,
    };
    room.chatHistory.push(entry);
    if (room.chatHistory.length > 30) room.chatHistory.shift();
    if (!room.started) this.saveWaitingRoom(room);
    for (const slot of SLOTS) if (room[slot]) send(room[slot], 'chat', entry);
    this.broadcastSpectators(room, 'chat', entry);
  }

  handleMessage(player, msg) {
    const room = player.room;
    // Rally frames can cross peer_left. The client's leave_room or next command ends the grace period.
    if (player.latePlayUntil && msg.type !== 'ping') {
      if (!room && Date.now() < player.latePlayUntil && isRallyMessage(msg)) return;
      player.latePlayUntil = 0;
    }
    switch (msg.type) {
      case 'ping':
        return send(player, 'pong', timestamps(msg));
      case 'leave_room':
        return this.leaveRoom(player);
      case 'cancel_match':
        return this.cancelQueue(player);
      case 'chat': return this.handleChat(player, msg);
      case 'spectate_room':
        return this.handleSpectate(player, msg);
      case 'reconnect_room':
        return this.handleReconnect(player, msg);
      case 'create_room':
      case 'join_room':
      case 'quick_match': {
        if (room || player.spectatingRoom) {
          return fail(player, 'IN_ROOM', '请先离开当前房间');
        }
        player.name = normalizeNickname(msg.nickname ?? msg.name ?? player.name);
        const options = matchOptions(msg);
        if (msg.type === 'quick_match') return this.quickMatch(player, options);
        this.cancelQueue(player);
        if (msg.type === 'create_room') return this.createRoom(player, null, options);

        const id = normalizeRoomId(msg.roomId);
        const target = this.findRoom(id);
        if (!target || (!target.p1 && !target.disconnects.p1)) {
          return fail(player, 'NO_ROOM', '房间不存在');
        }
        const slot = isDoubles(target) ? this.nextDoublesSlot(target)
          : !target.p2 && !target.disconnects.p2 ? 'p2' : null;
        if (!slot) return fail(player, 'ROOM_FULL', '房间已满');
        this.seatPlayer(target, slot, player, options);
        if (!target.started && !readyToStart(target)) {
          this.saveWaitingRoom(target);
          send(player, 'room_joined', {
            roomId: target.id, role: slot, seat: slot, slot, playerToken: player.token,
            waitingForHost: true, message: '房主正在返回，马上开局',
            gameSpeed: normalizeGameSpeed(target.gameSpeed),
            format: target.matchFormat, ...doublesFields(target), started: false,
            spectatorCount: target.spectators.size,
          });
          return sendChatHistory(player, target);
        }
        if (isDoubles(target)) {
          this.broadcastRoomJoined(target, slot);
          if (!target.started) this.beginMatch(target);
          return;
        }
        this.beginMatch(target);
        return sendChatHistory(player, target);
      }
    }

    if (player.spectatingRoom) {
      return fail(player, 'SPECTATOR_ONLY', '观战者不能操作对局');
    }
    if (msg.type === 'set_game_speed') {
      if (!room) return fail(player, 'NO_ROOM', '当前不在房间内');
      if (player.role !== 'p1') return fail(player, 'HOST_ONLY', '仅房主可调整本局速率');
      room.gameSpeed = normalizeGameSpeed(msg.gameSpeed);
      if (room.match) room.match.gameSpeed = room.gameSpeed;
      if (!room.started) this.saveWaitingRoom(room);
      const payload = {
        roomId: room.id, gameSpeed: room.gameSpeed, by: 'p1', serverTime: Date.now(),
      };
      for (const slot of SLOTS) if (room[slot]) send(room[slot], 'room_speed', payload);
      this.broadcastSpectators(room, 'room_speed', payload);
      return;
    }
    if (!room || !room.started) {
      return fail(player, 'NO_MATCH', '尚未开始对战');
    }

    const role = player.role;
    const side = slotSide(role);
    const peers = isDoubles(room)
      ? SLOTS.filter(slot => slot !== role && room[slot]).map(slot => room[slot])
      : [room[role === 'p1' ? 'p2' : 'p1']].filter(Boolean);

    if (msg.type === 'emote') {
      const emote = typeof msg.emote === 'string'
        ? msg.emote
        : typeof msg.key === 'string'
          ? msg.key
          : '';
      if (!VALID_EMOTES.has(emote)) return fail(player, 'BAD_EMOTE', '无效表情');
      const payload = {
        roomId: room.id,
        emote,
        key: emote,
        side,
        fromName: player.name,
        serverTime: Date.now(),
        ...(isDoubles(room) ? { slot: role } : {}),
      };
      for (const peer of peers) send(peer, 'emote', payload);
      this.broadcastSpectators(room, 'emote', payload);
      return;
    }

    if (msg.type === 'rematch') {
      if (!room.match.winner || room.rematch.has(role)) return;
      room.rematch.add(role);
      if (room.rematch.size === SLOTS.filter(slot => room[slot]).length) {
        this.beginMatch(room);
      } else {
        for (const peer of peers) {
          send(peer, 'rematch_requested', isDoubles(room)
            ? { roomId: room.id, by: role, from: side, serverTime: Date.now() }
            : { roomId: room.id, by: role, from: side, serverTime: Date.now() });
        }
      }
      return;
    }

    const peerReconnecting = isDoubles(room)
      ? SLOTS.some(slot => slot !== role && room.disconnects[slot])
      : room.disconnects[role === 'p1' ? 'p2' : 'p1'];
    if (
      peerReconnecting
      || room.match.winner
      || (msg.rallyId != null && msg.rallyId !== room.rallyId)
    ) {
      return;
    }

    switch (msg.type) {
      case 'pos': {
        if (!validPos(msg)) {
          return fail(player, 'BAD_POS', '无效坐标');
        }
        const { x, z, vx = 0, vz = 0 } = msg;
        const payload = {
          x, z, vx, vz, ...forwardedFields(msg),
          ...(isDoubles(room) ? { slot: role } : {}),
          side, ...timestamps(msg),
        };
        for (const peer of peers) send(peer, 'peer_pos', payload);
        this.broadcastSpectators(room, 'peer_pos', payload);
        return;
      }
      case 'hit':
      case 'shot': {
        if (!validHit(msg)) return fail(player, 'BAD_HIT', '无效击球');
        if ((msg.isServe || msg.shotType === 'serve') && (room.lastHitter || room.match.server !== side)) {
          return fail(player, 'BAD_SERVE', '当前没有发球权');
        }
        this.clearClaim(room);
        room.match.phase = 'rally';
        room.lastHitter = side;
        room.lastShotType = msg.shotType;
        const shot = {
          ...forwardedFields(msg), side,
          ...(isDoubles(room) ? { slot: role } : {}),
          rallyId: room.rallyId, ...timestamps(msg),
        };
        if (isDoubles(room)) room.currentHit = shot;
        for (const peer of peers) send(peer, 'peer_hit', shot);
        this.broadcastSpectators(room, 'peer_hit', shot);
        return;
      }
      case 'state': {
        if (!validState(msg)) return fail(player, 'BAD_STATE', '无效状态');
        const state = {
          ...forwardedFields(msg, true), side,
          ...(isDoubles(room) ? { slot: role } : {}),
          ...timestamps(msg),
        };
        for (const peer of peers) send(peer, 'peer_state', state);
        this.broadcastSpectators(room, 'peer_state', state);
        return;
      }
      case 'point_result':
      case 'point_claim':
        return this.claimPoint(room, player, msg);
      default:
        return fail(player, 'UNKNOWN_TYPE', '未知消息类型');
    }
  }
}

export class BadmintonRoom extends BadmintonHubBase {}

export class Matchmaker extends BadmintonHubBase {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    this.initSql();
  }

  initSql() {
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      name_lower TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      matches INTEGER NOT NULL DEFAULT 0,
      wins INTEGER NOT NULL DEFAULT 0,
      losses INTEGER NOT NULL DEFAULT 0,
      doubles_wins INTEGER NOT NULL DEFAULT 0,
      max_smash_kmh REAL NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL
    )`);
    try { sql.exec("ALTER TABLE players ADD COLUMN note TEXT DEFAULT '';"); } catch {}
    try { sql.exec('ALTER TABLE players ADD COLUMN disabled INTEGER DEFAULT 0;'); } catch {}
    sql.exec(`CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      player_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    )`);
    sql.exec(`CREATE TABLE IF NOT EXISTS admin_sessions (
      token TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    )`);
  }

  sqlAll(query, ...args) {
    return this.ctx.storage.sql.exec(query, ...args).toArray();
  }

  sqlOne(query, ...args) {
    return this.sqlAll(query, ...args)[0] ?? null;
  }

  issueSession(playerId, now) {
    const token = generateToken(32);
    this.ctx.storage.sql.exec(
      'INSERT INTO sessions (token, player_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      token, playerId, now, now + SESSION_TTL_MS,
    );
    return token;
  }

  sessionPlayer(token) {
    if (!token) return null;
    const now = Date.now();
    const session = this.sqlOne('SELECT * FROM sessions WHERE token = ?', token);
    if (!session) return null;
    if (session.expires_at <= now) {
      this.ctx.storage.sql.exec('DELETE FROM sessions WHERE token = ?', token);
      return null;
    }
    return this.sqlOne('SELECT * FROM players WHERE id = ?', session.player_id);
  }

  adminSession(token) {
    if (!token) return null;
    const now = Date.now();
    const session = this.sqlOne('SELECT * FROM admin_sessions WHERE token = ?', token);
    if (!session) return null;
    if (session.expires_at <= now) {
      this.ctx.storage.sql.exec('DELETE FROM admin_sessions WHERE token = ?', token);
      return null;
    }
    return session;
  }

  roomInfo() {
    const rooms = [...this.rooms.values()].map(room => ({
      roomId: room.id,
      mode: room.matchFormat,
      playerCount: SLOTS.filter(slot => room[slot]).length,
      spectators: room.spectators.size,
      status: room.started ? 'active' : 'waiting',
      createdAt: room.createdAt ?? 0,
    }));
    return {
      rooms,
      activeRoomsCount: rooms.filter(room => room.status === 'active').length,
      waitingRoomsCount: rooms.filter(room => room.status === 'waiting').length,
      onlinePlayersCount: this.presence.snapshot().onlineCount,
    };
  }

  async handleAdminApi(request, path, method) {
    const adminPassword = typeof this.env?.ADMIN_PASSWORD === 'string' ? this.env.ADMIN_PASSWORD : '';
    if (path === '/api/admin/login') {
      if (method !== 'POST') return apiJson({ ok: false, error: '方法不允许' }, 405, { Allow: 'POST' });
      if (!adminPassword) return apiJson({ ok: false, error: 'ADMIN_PASSWORD 未配置' }, 503);
      const body = await readJsonBody(request);
      if (!body) return apiJson({ ok: false, error: '无效 JSON' }, 400);
      const password = typeof body.password === 'string' ? body.password : '';
      if (!constantTimeEqual(password, adminPassword)) {
        return apiJson({ ok: false, error: '管理员口令错误' }, 401);
      }
      const now = Date.now();
      const token = generateToken(32);
      const expiresAt = now + ADMIN_SESSION_TTL_MS;
      this.ctx.storage.sql.exec(
        'INSERT INTO admin_sessions (token, created_at, expires_at) VALUES (?, ?, ?)',
        token, now, expiresAt,
      );
      return apiJson({ ok: true, token, expiresAt });
    }

    if (!this.adminSession(bearerToken(request))) {
      return apiJson({ ok: false, error: '未授权，请先登录后台' }, 401);
    }

    if (path === '/api/admin/overview') {
      if (method !== 'GET') return apiJson({ ok: false, error: '方法不允许' }, 405, { Allow: 'GET' });
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const [agg] = this.sqlAll(
        `SELECT COUNT(*) AS total_users,
                SUM(CASE WHEN last_seen >= ? THEN 1 ELSE 0 END) AS active_today,
                SUM(CASE WHEN disabled = 1 THEN 1 ELSE 0 END) AS disabled_users,
                COALESCE(SUM(matches), 0) AS total_matches,
                COALESCE(SUM(wins), 0) AS total_wins,
                COALESCE(MAX(max_smash_kmh), 0) AS top_smash_kmh
         FROM players`, todayStart.getTime(),
      );
      const roomInfo = this.roomInfo();
      return apiJson({
        ok: true,
        version: VERSION,
        stats: {
          totalUsers: agg?.total_users ?? 0,
          activeToday: agg?.active_today ?? 0,
          disabledUsers: agg?.disabled_users ?? 0,
          totalMatches: agg?.total_matches ?? 0,
          totalWins: agg?.total_wins ?? 0,
          topSmashKmh: agg?.top_smash_kmh ?? 0,
          ...roomInfo,
        },
        rooms: roomInfo.rooms,
      });
    }

    if (path === '/api/admin/users') {
      if (method === 'GET') {
        const q = (new URL(request.url).searchParams.get('q') ?? '').trim().toLowerCase();
        const rows = this.sqlAll('SELECT * FROM players ORDER BY created_at DESC');
        const users = rows
          .filter(row => !q || row.name.toLowerCase().includes(q) || (row.note ?? '').toLowerCase().includes(q))
          .map(adminPlayer);
        return apiJson({ ok: true, users });
      }
      if (method === 'POST') {
        const body = await readJsonBody(request);
        if (!body) return apiJson({ ok: false, error: '无效 JSON' }, 400);
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        if (!name || name.length > ADMIN_NAME_MAX) {
          return apiJson({ ok: false, error: '姓名需为 1-24 个字符' }, 400);
        }
        if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
          return apiJson({ ok: false, error: '密码至少 4 位' }, 400);
        }
        const nameLower = name.toLowerCase();
        if (this.sqlOne('SELECT id FROM players WHERE name_lower = ?', nameLower)) {
          return apiJson({ ok: false, error: '该姓名已被注册' }, 409);
        }
        const { salt, hash } = await createPasswordHash(password);
        const now = Date.now();
        const id = generateToken(16);
        const stats = adminStats(body);
        try {
          this.ctx.storage.sql.exec(
            `INSERT INTO players
               (id, name, name_lower, password_hash, salt, note, disabled,
                matches, wins, losses, doubles_wins, max_smash_kmh, created_at, last_seen)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            id, name, nameLower, hash, salt, adminNote(body.note), body.disabled === true ? 1 : 0,
            stats.matches, stats.wins, stats.losses, stats.doubles_wins, stats.max_smash_kmh, now, now,
          );
        } catch (error) {
          if (String(error?.message ?? error).includes('UNIQUE')) {
            return apiJson({ ok: false, error: '该姓名已被注册' }, 409);
          }
          throw error;
        }
        return apiJson({ ok: true, user: adminPlayer(this.sqlOne('SELECT * FROM players WHERE id = ?', id)) }, 201);
      }
      return apiJson({ ok: false, error: '方法不允许' }, 405, { Allow: 'GET, POST' });
    }

    const userMatch = /^\/api\/admin\/users\/([^/]+)$/.exec(path);
    if (userMatch) {
      let id;
      try { id = decodeURIComponent(userMatch[1]); } catch { return apiJson({ ok: false, error: '用户不存在' }, 404); }
      const row = this.sqlOne('SELECT * FROM players WHERE id = ?', id);
      if (!row) return apiJson({ ok: false, error: '用户不存在' }, 404);

      if (method === 'PATCH') {
        const body = await readJsonBody(request);
        if (!body) return apiJson({ ok: false, error: '无效 JSON' }, 400);
        const updates = {};
        if (body.name !== undefined) {
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          if (!name || name.length > ADMIN_NAME_MAX) {
            return apiJson({ ok: false, error: '姓名需为 1-24 个字符' }, 400);
          }
          const nameLower = name.toLowerCase();
          const dup = this.sqlOne('SELECT id FROM players WHERE name_lower = ? AND id != ?', nameLower, id);
          if (dup) return apiJson({ ok: false, error: '该姓名已被注册' }, 409);
          updates.name = name;
          updates.name_lower = nameLower;
        }
        if (body.note !== undefined) updates.note = adminNote(body.note);
        if (body.disabled !== undefined) updates.disabled = body.disabled === true ? 1 : 0;
        const stats = adminStats(body, row);
        updates.matches = stats.matches;
        updates.wins = stats.wins;
        updates.losses = stats.losses;
        updates.doubles_wins = stats.doubles_wins;
        updates.max_smash_kmh = stats.max_smash_kmh;
        if (typeof body.password === 'string' && body.password !== '') {
          if (body.password.length < PASSWORD_MIN || body.password.length > PASSWORD_MAX) {
            return apiJson({ ok: false, error: '密码至少 4 位' }, 400);
          }
          const { salt, hash } = await createPasswordHash(body.password);
          updates.salt = salt;
          updates.password_hash = hash;
        }
        const fields = Object.keys(updates);
        this.ctx.storage.sql.exec(
          `UPDATE players SET ${fields.map(field => `${field} = ?`).join(', ')} WHERE id = ?`,
          ...fields.map(field => updates[field]), id,
        );
        // Disabled users are blocked with 403 by /api/auth/login and /api/auth/me;
        // re-enabling or resetting the password revokes all pre-existing sessions.
        if (updates.password_hash !== undefined || (row.disabled && updates.disabled === 0)) {
          this.ctx.storage.sql.exec('DELETE FROM sessions WHERE player_id = ?', id);
        }
        return apiJson({ ok: true, user: adminPlayer(this.sqlOne('SELECT * FROM players WHERE id = ?', id)) });
      }

      if (method === 'DELETE') {
        this.ctx.storage.sql.exec('DELETE FROM sessions WHERE player_id = ?', id);
        this.ctx.storage.sql.exec('DELETE FROM players WHERE id = ?', id);
        return apiJson({ ok: true, deletedId: id });
      }
      return apiJson({ ok: false, error: '方法不允许' }, 405, { Allow: 'PATCH, DELETE' });
    }

    return apiJson({ ok: false, error: '接口不存在' }, 404);
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/api/presence' && request.method === 'GET') {
      return apiJson({ ok: true, ...this.presence.snapshot() });
    }
    if (path.startsWith('/api/')) {
      return this.handleApi(request);
    }
    return super.fetch(request);
  }

  async handleApi(request) {
    const path = new URL(request.url).pathname;
    const method = request.method;

    try {
      if (path.startsWith('/api/admin/')) {
        return await this.handleAdminApi(request, path, method);
      }

      if (path === '/api/auth/register') {
        if (method !== 'POST') return apiJson({ ok: false, error: '方法不允许' }, 405, { Allow: 'POST' });
        const body = await readJsonBody(request);
        if (!body) return apiJson({ ok: false, error: '无效 JSON' }, 400);
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        if (!name || name.length > PLAYER_NAME_MAX) {
          return apiJson({ ok: false, error: '姓名需为 1-16 个字符' }, 400);
        }
        if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
          return apiJson({ ok: false, error: '密码至少 4 位' }, 400);
        }
        const nameLower = name.toLowerCase();
        if (this.sqlOne('SELECT id FROM players WHERE name_lower = ?', nameLower)) {
          return apiJson({ ok: false, error: '该姓名已被注册' }, 409);
        }
        const { salt, hash } = await createPasswordHash(password);
        const now = Date.now();
        const id = generateToken(16);
        try {
          this.ctx.storage.sql.exec(
            `INSERT INTO players (id, name, name_lower, password_hash, salt, created_at, last_seen)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            id, name, nameLower, hash, salt, now, now,
          );
        } catch (error) {
          if (String(error?.message ?? error).includes('UNIQUE')) {
            return apiJson({ ok: false, error: '该姓名已被注册' }, 409);
          }
          throw error;
        }
        const token = this.issueSession(id, now);
        return apiJson({ ok: true, token, player: publicPlayer(this.sqlOne('SELECT * FROM players WHERE id = ?', id)) });
      }

      if (path === '/api/auth/login') {
        if (method !== 'POST') return apiJson({ ok: false, error: '方法不允许' }, 405, { Allow: 'POST' });
        const body = await readJsonBody(request);
        if (!body) return apiJson({ ok: false, error: '无效 JSON' }, 400);
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        const row = name ? this.sqlOne('SELECT * FROM players WHERE name_lower = ?', name.toLowerCase()) : null;
        const hash = row ? await hashPassword(password, row.salt) : null;
        if (!row || !constantTimeEqual(hash, row.password_hash)) {
          return apiJson({ ok: false, error: '姓名或密码错误' }, 401);
        }
        if (row.disabled) {
          return apiJson({ ok: false, error: '账号已被管理员禁用' }, 403);
        }
        const now = Date.now();
        this.ctx.storage.sql.exec('UPDATE players SET last_seen = ? WHERE id = ?', now, row.id);
        const token = this.issueSession(row.id, now);
        return apiJson({ ok: true, token, player: publicPlayer(this.sqlOne('SELECT * FROM players WHERE id = ?', row.id)) });
      }

      if (path === '/api/auth/me') {
        if (method !== 'GET') return apiJson({ ok: false, error: '方法不允许' }, 405, { Allow: 'GET' });
        const player = this.sessionPlayer(bearerToken(request));
        if (!player) return apiJson({ ok: false, error: '未登录或登录已过期' }, 401);
        if (player.disabled) return apiJson({ ok: false, error: '账号已被管理员禁用' }, 403);
        return apiJson({ ok: true, player: publicPlayer(player) });
      }

      if (path === '/api/stats/report') {
        if (method !== 'POST') return apiJson({ ok: false, error: '方法不允许' }, 405, { Allow: 'POST' });
        const player = this.sessionPlayer(bearerToken(request));
        if (!player) return apiJson({ ok: false, error: '未登录或登录已过期' }, 401);
        if (player.disabled) return apiJson({ ok: false, error: '账号已被管理员禁用' }, 403);
        const body = await readJsonBody(request);
        if (!body) return apiJson({ ok: false, error: '无效 JSON' }, 400);
        const won = body.won === true;
        const isDoubles = body.isDoubles === true;
        const smash = Number.isFinite(body.maxSmashKmh) && body.maxSmashKmh > 0 ? body.maxSmashKmh : 0;
        const now = Date.now();
        this.ctx.storage.sql.exec(
          `UPDATE players SET
             matches = matches + 1,
             wins = wins + ?,
             losses = losses + ?,
             doubles_wins = doubles_wins + ?,
             max_smash_kmh = MAX(max_smash_kmh, ?),
             last_seen = ?
           WHERE id = ?`,
          won ? 1 : 0, won ? 0 : 1, won && isDoubles ? 1 : 0, smash, now, player.id,
        );
        return apiJson({ ok: true, player: publicPlayer(this.sqlOne('SELECT * FROM players WHERE id = ?', player.id)) });
      }

      if (path === '/api/leaderboard') {
        if (method !== 'GET') return apiJson({ ok: false, error: '方法不允许' }, 405, { Allow: 'GET' });
        const players = this.sqlAll(
          `SELECT id, name, matches, wins, losses, doubles_wins, max_smash_kmh, created_at, last_seen
           FROM players ORDER BY wins DESC, max_smash_kmh DESC LIMIT ?`,
          LEADERBOARD_LIMIT,
        ).map(publicPlayer);
        return apiJson({ ok: true, players });
      }

      return apiJson({ ok: false, error: '接口不存在' }, 404);
    } catch {
      return apiJson({ ok: false, error: 'Internal server error' }, 500);
    }
  }
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const method = request.method;

      if (url.pathname === '/health') {
        if (method !== 'GET' && method !== 'HEAD') {
          return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
        }
        const body = JSON.stringify({ ok: true, runtime: RUNTIME, version: VERSION });
        return new Response(method === 'HEAD' ? null : body, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      if (url.pathname === '/ws') {
        if (method !== 'GET') {
          return new Response(null, { status: 405, headers: { Allow: 'GET' } });
        }
        const upgrade = (request.headers.get('Upgrade') || '').toLowerCase();
        if (upgrade !== 'websocket') {
          return new Response('Expected WebSocket upgrade', {
            status: 426,
            headers: { Upgrade: 'websocket' },
          });
        }

        const shard = url.searchParams.get('shard');
        const roomCode = normalizeRoomId(url.searchParams.get('room'));
        if (shard === '1' && ROOM_CODE_RE.test(roomCode) && env?.BADMINTON_ROOM) {
          const stub = env.BADMINTON_ROOM.get(env.BADMINTON_ROOM.idFromName(roomCode));
          return stub.fetch(request);
        }

        if (!env?.MATCHMAKER) {
          return new Response('Matchmaker binding unavailable', { status: 503 });
        }
        const hub = env.MATCHMAKER.get(env.MATCHMAKER.idFromName('global-hub'));
        return hub.fetch(request);
      }

      if (url.pathname.startsWith('/api/')) {
        if (!env?.MATCHMAKER) {
          return apiJson({ ok: false, error: 'Matchmaker binding unavailable' }, 503);
        }
        const hub = env.MATCHMAKER.get(env.MATCHMAKER.idFromName('global-hub'));
        return hub.fetch(request);
      }

      if (method !== 'GET' && method !== 'HEAD') {
        return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
      }

      if (!env?.ASSETS) {
        return new Response('Static assets binding unavailable', {
          status: 404,
          headers: { 'Cache-Control': 'no-store' },
        });
      }

      if (url.pathname === '/admin' || url.pathname === '/admin/') {
        let res = await env.ASSETS.fetch(new Request(new URL('/admin', url), request));
        if (res.status === 404) {
          res = await env.ASSETS.fetch(new Request(new URL('/admin.html', url), request));
        }
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get('Location');
          if (loc) {
            let target = null;
            try {
              target = new URL(loc, url);
            } catch {
              // Ignore malformed Location header.
            }
            if (target && (target.pathname === '/admin' || target.pathname === '/admin/'
              || target.pathname === '/admin.html')) {
              res = await env.ASSETS.fetch(new Request(target, request));
            }
          }
        }
        const headers = new Headers(res.headers);
        headers.set('Content-Type', 'text/html; charset=utf-8');
        if (res.status >= 200 && res.status < 300) {
          return new Response(res.body, { status: 200, headers });
        }
        headers.delete('Location');
        return new Response(res.body, {
          status: res.status >= 300 && res.status < 400 ? 404 : res.status,
          headers,
        });
      }

      const response = await env.ASSETS.fetch(request);
      if (response.status === 404 && url.pathname === '/') {
        const indexRequest = new Request(new URL('/index.html', url), request);
        return env.ASSETS.fetch(indexRequest);
      }
      return response;
    } catch {
      return new Response(JSON.stringify({ ok: false, error: 'Internal server error' }), {
        status: 500,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }
  },
};
