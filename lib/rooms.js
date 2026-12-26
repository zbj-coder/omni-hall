'use strict';
/**
 * 服务端房间中转：SSE 下行 + POST 上行，取代纯 WebRTC 直连。
 *
 * 为什么需要它：P2P 依赖两端同时在线且 NAT 可打洞；公司网络/移动网常常失败。
 * 这里由服务端保存房间与着法序列，**每一步都过棋规引擎校验**，因此：
 *   - 对局不会因为某个客户端改代码而走出非法着法
 *   - 断线重连后从服务端状态恢复，不会和对手局面不一致
 *
 * 接口（由 server.js 暴露）：
 *   POST /api/rooms                     创建房间
 *   POST /api/rooms/:id/join            加入房间
 *   GET  /api/rooms/:id                 查询公开状态
 *   GET  /api/rooms/:id/stream?token=   SSE 事件流
 *   POST /api/rooms/:id/move            { token, uci }
 *   POST /api/rooms/:id/action          { token, type: 'hello'|'reset'|'flag' }
 *   DELETE /api/rooms/:id               { token } 房主关闭
 */

const crypto = require('crypto');
const chess = require('./chess');
const xiangqi = require('../public/xiangqi-engine');

function engineFor(gameType) {
  return gameType === 'xiangqi' ? xiangqi : chess;
}

function initialState(gameType) {
  const engine = engineFor(gameType);
  return engine.parseFen(engine.START_FEN);
}

function initialKeys(gameType, state) {
  return gameType === 'xiangqi' ? [] : [chess.repetitionKey(state)];
}

const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_ROOMS = Number(process.env.MAX_ROOMS || 500);
const MAX_MOVES = 600;
const IDLE_TTL_MS = Number(process.env.ROOM_TTL_MS || 2 * 60 * 60 * 1000);
const HEARTBEAT_MS = 15000;

function newRoomId() {
  let id = '';
  for (let i = 0; i < 6; i++) id += ID_ALPHABET[crypto.randomInt(ID_ALPHABET.length)];
  return id;
}

function newToken() {
  return `r_${crypto.randomBytes(18).toString('base64url')}`;
}

function sanitizeMeta(input) {
  if (!input || typeof input !== 'object') return null;
  const rating = Number(input.rating);
  const clock = input.clock && typeof input.clock === 'object'
    ? {
        enabled: input.clock.enabled !== false,
        minutes: Math.max(1, Math.min(180, Number(input.clock.minutes) || 5)),
        increment: Math.max(0, Math.min(180, Number(input.clock.increment) || 0))
      }
    : null;
  if (!Number.isFinite(rating) && !clock) return null;
  return { rating: Number.isFinite(rating) ? Math.max(100, Math.min(3500, Math.round(rating))) : null, clock };
}

class RoomHub {
  constructor() {
    this.rooms = new Map();
    this.timer = setInterval(() => this.sweep(), 60000);
    if (this.timer.unref) this.timer.unref();
  }

  sweep() {
    const now = Date.now();
    for (const [id, room] of this.rooms) {
      if (room.clients.size > 0) continue;
      if (now - room.updatedAt > IDLE_TTL_MS) {
        this.destroy(id);
      }
    }
  }

  destroy(id) {
    const room = this.rooms.get(id);
    if (!room) return;
    this.broadcast(room, { type: 'closed', reason: '房间已过期或关闭' });
    for (const client of room.clients) {
      try { client.res.end(); } catch { /* ignore */ }
    }
    this.rooms.delete(id);
  }

  get(id) {
    return this.rooms.get(String(id || '').toUpperCase().trim()) || null;
  }

  colorOf(room, token) {
    if (!token) return null;
    if (room.players.w && room.players.w.token === token) return 'w';
    if (room.players.b && room.players.b.token === token) return 'b';
    return null;
  }

  create({ playerId = null, name = '房主', color = 'w', gameType = 'chess', rated = false, source = 'friend' }) {
    if (this.rooms.size >= MAX_ROOMS) {
      return { ok: false, status: 503, error: '房间数量已达上限，请稍后再试' };
    }
    const game = gameType === 'xiangqi' ? 'xiangqi' : 'chess';
    let id = newRoomId();
    let guard = 0;
    while (this.rooms.has(id) && guard++ < 50) id = newRoomId();

    const token = newToken();
    const wanted = color === 'b' ? 'b' : 'w';
    const state = initialState(game);
    const room = {
      id,
      gameType: game,
      rated: Boolean(rated),
      source: String(source || 'friend').slice(0, 24),
      settled: false,
      ratingResult: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      players: {},
      moves: [],
      sans: [],
      meta: { w: null, b: null },
      state,
      keys: initialKeys(game, state),
      status: 'waiting',
      result: null,
      reason: null,
      clients: new Set()
    };
    room.players[wanted] = { token, playerId, name: String(name).slice(0, 16), joinedAt: Date.now() };
    const otherColor = wanted === 'w' ? 'b' : 'w';
    room.players[otherColor] = null;
    this.rooms.set(id, room);
    return {
      ok: true,
      roomId: id,
      token,
      color: wanted,
      room: this.publicState(room, wanted)
    };
  }

  join(id, { playerId = null, name = '对手' } = {}) {
    const room = this.get(id);
    if (!room) return { ok: false, status: 404, error: '房间不存在或已关闭' };
    const free = !room.players.w ? 'w' : (!room.players.b ? 'b' : null);
    if (!free) return { ok: false, status: 409, error: '房间已满' };
    const token = newToken();
    room.players[free] = { token, playerId, name: String(name).slice(0, 16), joinedAt: Date.now() };
    room.updatedAt = Date.now();
    if (room.players.w && room.players.b && room.status === 'waiting') {
      room.status = room.moves.length ? room.status : 'playing';
    }
    this.broadcast(room, { type: 'peer-joined', color: free, name: room.players[free].name, playerId: room.players[free].playerId });
    return { ok: true, roomId: room.id, token, color: free, room: this.publicState(room, free) };
  }

  publicState(room, color = null) {
    const st = room.state;
    return {
      roomId: room.id,
      gameType: room.gameType,
      rated: room.rated,
      source: room.source,
      ratingResult: room.ratingResult,
      fen: engineFor(room.gameType).toFen(st),
      turn: st.turn,
      moves: room.moves.slice(),
      sans: room.sans.slice(),
      meta: { w: room.meta.w, b: room.meta.b },
      status: room.status,
      result: room.result,
      reason: room.reason,
      you: color,
      white: room.players.w ? room.players.w.name : null,
      black: room.players.b ? room.players.b.name : null,
      bothPresent: Boolean(room.players.w && room.players.b),
      // 只暴露座位上的公开身份，方便客户端在终局上报时带上真实对手，服务器据此用对手库内分数算分并镜像入账
      players: {
        w: room.players.w ? { playerId: room.players.w.playerId, name: room.players.w.name } : null,
        b: room.players.b ? { playerId: room.players.b.playerId, name: room.players.b.name } : null
      },
      online: {
        w: this.countClients(room, 'w'),
        b: this.countClients(room, 'b')
      }
    };
  }

  countClients(room, color) {
    let n = 0;
    for (const client of room.clients) if (client.color === color) n++;
    return n;
  }

  broadcast(room, message, exceptToken = null) {
    const payload = `data: ${JSON.stringify({ ...message, roomId: room.id, at: Date.now() })}\n\n`;
    for (const client of room.clients) {
      if (exceptToken && client.token === exceptToken) continue;
      try { client.res.write(payload); } catch { /* 断开由 close 处理 */ }
    }
  }

  /** SSE 订阅；返回取消函数 */
  subscribe(id, token, res) {
    const room = this.get(id);
    if (!room) return { ok: false, status: 404, error: '房间不存在' };
    const color = this.colorOf(room, token);
    if (!color) return { ok: false, status: 403, error: '房间令牌无效' };

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 2000\n\n');

    const client = { res, token, color };
    room.clients.add(client);
    room.updatedAt = Date.now();

    const initial = this.publicState(room, color);
    res.write(`data: ${JSON.stringify({ type: 'state', ...initial, at: Date.now() })}\n\n`);

    const heartbeat = setInterval(() => {
      try { res.write(': ping\n\n'); } catch { /* ignore */ }
    }, HEARTBEAT_MS);
    if (heartbeat.unref) heartbeat.unref();

    const cleanup = () => {
      clearInterval(heartbeat);
      room.clients.delete(client);
      room.updatedAt = Date.now();
      this.broadcast(room, { type: 'peer-left', color });
    };
    res.on('close', cleanup);
    res.on('error', cleanup);

    if (room.players.w && room.players.b) {
      const self = room.players[color];
      this.broadcast(room, {
        type: 'peer-online', color,
        playerId: self ? self.playerId : null,
        name: self ? self.name : null
      });
    }
    return { ok: true, color };
  }

  move(id, token, uci) {
    const room = this.get(id);
    if (!room) return { ok: false, status: 404, error: '房间不存在' };
    const color = this.colorOf(room, token);
    if (!color) return { ok: false, status: 403, error: '房间令牌无效' };
    if (room.status === 'over') return { ok: false, status: 409, error: '对局已结束' };
    if (room.moves.length >= MAX_MOVES) return { ok: false, status: 409, error: '着法过多' };
    if (room.state.turn !== color) return { ok: false, status: 409, error: '还没轮到你走棋' };

    const game = room.gameType || 'chess';
    const engine = engineFor(game);
    const tokenText = String(uci || '').trim();
    const res = game === 'xiangqi'
      ? engine.applyToken(room.state, tokenText)
      : engine.applyToken(room.state, tokenText);
    if (!res.ok) return { ok: false, status: 400, error: res.error };

    const moveToken = game === 'xiangqi' ? res.move.token : chess.moveToUci(res.move);
    room.state = res.state;
    room.moves.push(moveToken);
    room.sans.push(res.san || moveToken);
    room.updatedAt = Date.now();
    if (room.status === 'waiting') room.status = 'playing';

    const st = game === 'xiangqi'
      ? engine.statusOf(room.state)
      : (room.keys.push(chess.repetitionKey(room.state)), chess.statusOf(room.state, room.keys));
    const message = {
      type: 'move',
      uci: moveToken,
      san: res.san || moveToken,
      ply: room.moves.length,
      fen: engine.toFen(room.state),
      turn: room.state.turn
    };
    if (st.over) {
      room.status = 'over';
      room.result = st.winner === 'w' ? '1-0' : st.winner === 'b' ? '0-1' : '1/2-1/2';
      room.reason = st.reason;
      message.end = { result: room.result, reason: st.reason, detail: st.detail };
    }
    this.broadcast(room, message);
    return { ok: true, ...message, status: room.status };
  }

  action(id, token, type, extra = {}) {
    const room = this.get(id);
    if (!room) return { ok: false, status: 404, error: '房间不存在' };
    const color = this.colorOf(room, token);
    if (!color) return { ok: false, status: 403, error: '房间令牌无效' };

    if (type === 'hello' || type === 'ping') {
      room.updatedAt = Date.now();
      const meta = sanitizeMeta(extra.meta || extra.peer);
      if (meta) room.meta[color] = meta;
      this.broadcast(room, { type: 'hello', color, meta: room.meta[color] }, token);
      return { ok: true, state: this.publicState(room, color) };
    }

    if (type === 'reset') {
      const canReset = room.status === 'over' || room.status === 'waiting' || extra.force === true;
      if (!canReset) return { ok: false, status: 409, error: '对局进行中，结束或双方同意后才能重开' };
      const resetGame = room.gameType || 'chess';
      room.moves = [];
      room.sans = [];
      room.meta = { w: null, b: null };
      room.state = initialState(resetGame);
      room.keys = initialKeys(resetGame, room.state);
      room.status = room.players.w && room.players.b ? 'playing' : 'waiting';
      room.result = null;
      room.reason = null;
      room.settled = false;
      room.ratingResult = null;
      room.updatedAt = Date.now();
      const state = this.publicState(room, color);
      this.broadcast(room, { type: 'reset', ...state });
      return { ok: true, state };
    }

    if (type === 'flag') {
      if (room.status !== 'playing') return { ok: false, status: 409, error: '当前没有进行中的对局' };
      const winner = color === 'w' ? 'b' : 'w';
      room.status = 'over';
      room.result = winner === 'w' ? '1-0' : '0-1';
      room.reason = 'resign';
      room.updatedAt = Date.now();
      this.broadcast(room, {
        type: 'flag', color, result: room.result, reason: 'resign',
        detail: `${color === 'w' ? '白方' : '黑方'}认输`
      });
      return { ok: true, result: room.result, reason: 'resign' };
    }

    return { ok: false, status: 400, error: '未知操作' };
  }

  close(id, token) {
    const room = this.get(id);
    if (!room) return { ok: false, status: 404, error: '房间不存在' };
    const isHost = (room.players.w && room.players.w.token === token) ||
      (room.players.b && room.players.b.token === token);
    if (!isHost) return { ok: false, status: 403, error: '无权关闭该房间' };
    this.destroy(room.id);
    return { ok: true };
  }

  stats() {
    let playing = 0;
    for (const room of this.rooms.values()) if (room.status === 'playing') playing++;
    return { rooms: this.rooms.size, playing };
  }
}

module.exports = { RoomHub, newRoomId };


