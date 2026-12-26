'use strict';
/**
 * 陌生人匹配队列（单实例内存版）。
 * 同一会话只保留一个队列项；Railway 单容器部署足够朋友小规模使用。
 * 匹配成功后由 RoomHub 创建服务端仲裁房间，并把房间令牌一次性返回给两端。
 */

const { clampInt } = require('./verify');

const GAME_TYPES = new Set(['chess', 'xiangqi']);
const WAIT_MS = 1500;
const EXPIRE_MS = 5 * 60 * 1000;
const DELIVERED_TTL_MS = 90 * 1000;

class Matchmaker {
  constructor(rooms, options = {}) {
    this.rooms = rooms;
    this.queues = new Map(); // gameType -> array
    this.matched = new Map(); // playerId -> match payload
    this.timer = options.timer || setInterval(() => this.tick(), WAIT_MS);
    if (this.timer.unref) this.timer.unref();
  }

  gameType(value) {
    return GAME_TYPES.has(value) ? value : 'chess';
  }

  ratingOf(entry) {
    return clampInt(entry.rating, 100, 3500, 800);
  }

  join({ playerId, name, rating = 800, gameType = 'chess' }) {
    if (!playerId) return { ok: false, status: 401, error: '请先登录后再匹配' };
    const game = this.gameType(gameType);
    this.leave(playerId, false);
    const entry = {
      playerId: String(playerId),
      name: String(name || '棋手').slice(0, 16),
      rating: this.ratingOf({ rating }),
      gameType: game,
      joinedAt: Date.now()
    };
    if (!this.queues.has(game)) this.queues.set(game, []);
    this.queues.get(game).push(entry);
    return { ok: true, status: 'waiting', gameType: game, position: this.queues.get(game).length };
  }

  leave(playerId, removeMatched = true) {
    for (const [game, list] of this.queues) {
      const next = list.filter(e => e.playerId !== playerId);
      if (next.length !== list.length) this.queues.set(game, next);
    }
    if (removeMatched) this.matched.delete(playerId);
    return { ok: true };
  }

  status(playerId) {
    const match = this.matched.get(playerId);
    if (match) {
      if (Date.now() - match.createdAt > DELIVERED_TTL_MS) {
        this.matched.delete(playerId);
        return { status: 'expired' };
      }
      return { status: 'matched', ...match.payload };
    }
    for (const [game, list] of this.queues) {
      const index = list.findIndex(e => e.playerId === playerId);
      if (index >= 0) {
        const entry = list[index];
        return {
          status: 'waiting',
          gameType: game,
          position: index + 1,
          waitMs: Date.now() - entry.joinedAt
        };
      }
    }
    return { status: 'idle' };
  }

  threshold(waitMs) {
    // 等待越久，允许的分差越大：初始 ±80，最多放宽到 ±500。
    return Math.min(500, 80 + Math.floor(waitMs / 8000) * 45);
  }

  tick() {
    const now = Date.now();
    for (const [game, list] of this.queues) {
      const alive = list.filter(e => now - e.joinedAt < EXPIRE_MS);
      if (alive.length !== list.length) this.queues.set(game, alive);
      const used = new Set();
      for (let i = 0; i < alive.length; i++) {
        const a = alive[i];
        if (used.has(a.playerId)) continue;
        let best = -1;
        let bestDiff = Infinity;
        for (let j = i + 1; j < alive.length; j++) {
          const b = alive[j];
          if (used.has(b.playerId)) continue;
          const wait = Math.max(now - a.joinedAt, now - b.joinedAt);
          const diff = Math.abs(a.rating - b.rating);
          if (diff <= this.threshold(wait) && diff < bestDiff) {
            best = j;
            bestDiff = diff;
          }
        }
        if (best < 0) continue;
        const b = alive[best];
        const paired = this.pair(a, b, game);
        if (paired.ok) {
          used.add(a.playerId);
          used.add(b.playerId);
        }
      }
      if (used.size) {
        this.queues.set(game, alive.filter(e => !used.has(e.playerId)));
      }
    }
  }

  pair(a, b, gameType) {
    // 低分者执红/先手；同分随机。
    const firstIsA = a.rating === b.rating ? Math.random() < 0.5 : a.rating <= b.rating;
    const red = firstIsA ? a : b;
    const black = firstIsA ? b : a;
    const created = this.rooms.create({
      playerId: red.playerId,
      name: red.name,
      color: 'w',
      gameType,
      rated: true,
      source: 'matchmaking'
    });
    if (!created.ok) return created;
    const joined = this.rooms.join(created.roomId, {
      playerId: black.playerId,
      name: black.name
    });
    if (!joined.ok) return joined;

    const base = {
      roomId: created.roomId,
      gameType,
      source: 'matchmaking',
      opponent: null
    };
    this.matched.set(red.playerId, {
      createdAt: Date.now(),
      payload: { ...base, token: created.token, color: 'w', opponent: { playerId: black.playerId, name: black.name, rating: black.rating } }
    });
    this.matched.set(black.playerId, {
      createdAt: Date.now(),
      payload: { ...base, token: joined.token, color: 'b', opponent: { playerId: red.playerId, name: red.name, rating: red.rating } }
    });
    return { ok: true, roomId: created.roomId };
  }

  stats() {
    const queues = {};
    for (const [game, list] of this.queues) queues[game] = list.length;
    return { queues, matched: this.matched.size };
  }
}

module.exports = { Matchmaker, GAME_TYPES };
