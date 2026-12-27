'use strict';

const FpsCore = require('../public/fps-core.js');

const ROOM_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_PLAYERS = 10;
const FIRE_INTERVAL_MS = 110;
const RESPAWN_MS = 3000;
const MAX_SPEED = 8.5;
const PLAYER_RADIUS = 0.45;
const SHOT_RANGE = 120;
const WEAPON_DAMAGE = 26;
const SCORE_LIMIT = 50;

const DEFAULT_WORLD = Object.freeze({
  width: 120,
  depth: 120,
  walls: [
    { x: 28, y: 28, w: 10, h: 34 },
    { x: 82, y: 28, w: 10, h: 34 },
    { x: 28, y: 78, w: 10, h: 14 },
    { x: 82, y: 78, w: 10, h: 14 },
    { x: 55, y: 54, w: 10, h: 12 }
  ]
});

function clampNumber(n, min, max, fallback) {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function distance2(ax, az, bx, bz) {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

class FpsHub {
  constructor() {
    this.rooms = new Map();
    this.results = new Map();
  }

  stats() {
    let players = 0;
    for (const room of this.rooms.values()) players += room.players.size;
    return { rooms: this.rooms.size, players };
  }

  cleanup() {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      if (room.players.size === 0 && now - room.updatedAt > ROOM_TTL_MS) this.rooms.delete(code);
    }
  }

  createRoom({ hostId, name = '玩家', mode = 'tdm' } = {}) {
    if (!hostId) throw Object.assign(new Error('缺少玩家身份'), { statusCode: 401 });
    this.cleanup();
    let code;
    do {
      code = Math.random().toString(36).slice(2, 8).toUpperCase();
    } while (this.rooms.has(code));

    const now = Date.now();
    const room = {
      code,
      mode: ['tdm', 'ffa', 'range'].includes(mode) ? mode : 'tdm',
      hostId: String(hostId),
      status: 'waiting',
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
      matchId: null,
      tick: 0,
      eventSeq: 0,
      world: DEFAULT_WORLD,
      players: new Map(),
      events: []
    };
    this.addPlayer(room, { playerId: hostId, name, team: 'A' });
    this.rooms.set(code, room);
    this.pushEvent(room, 'room-created', { code, mode: room.mode });
    return room;
  }

  getRoom(code) {
    return this.rooms.get(String(code || '').toUpperCase()) || null;
  }

  addPlayer(room, { playerId, name = '玩家', team = null }) {
    if (room.players.has(playerId)) return room.players.get(playerId);
    if (room.players.size >= MAX_PLAYERS) {
      throw Object.assign(new Error('房间已满'), { statusCode: 409, code: 'ROOM_FULL' });
    }
    const spawn = this.spawnPoint(room, room.players.size);
    const p = {
      playerId: String(playerId),
      name: String(name).slice(0, 32) || '玩家',
      team: team || (room.players.size % 2 ? 'B' : 'A'),
      x: spawn.x,
      z: spawn.z,
      yaw: 0,
      pitch: 0,
      hp: 100,
      alive: true,
      kills: 0,
      deaths: 0,
      score: 0,
      ammo: 30,
      reloading: false,
      lastInputAt: 0,
      lastShotAt: 0,
      lastSeq: 0,
      spawnAt: Date.now(),
      deadAt: 0,
      strikes: 0,
      kicked: false
    };
    room.players.set(p.playerId, p);
    room.updatedAt = Date.now();
    this.pushEvent(room, 'player-joined', { playerId: p.playerId, name: p.name, team: p.team });
    return p;
  }

  join(code, identity) {
    const room = this.getRoom(code);
    if (!room) throw Object.assign(new Error('房间不存在'), { statusCode: 404, code: 'ROOM_NOT_FOUND' });
    if (room.status === 'finished') throw Object.assign(new Error('房间已结束'), { statusCode: 409, code: 'ROOM_FINISHED' });
    const p = this.addPlayer(room, identity);
    return { room, player: p };
  }

  leave(code, playerId) {
    const room = this.getRoom(code);
    if (!room || !playerId) return { ok: false };
    const existed = room.players.delete(playerId);
    if (existed) this.pushEvent(room, 'player-left', { playerId });
    if (room.players.size === 0) room.updatedAt = Date.now();
    return { ok: true };
  }

  start(code, playerId) {
    const room = this.requireHost(code, playerId);
    if (room.status !== 'waiting') return room;
    room.status = 'running';
    room.startedAt = Date.now();
    room.matchId = `fps_${room.code}_${room.startedAt}`;
    this.pushEvent(room, 'match-started', { matchId: room.matchId, mode: room.mode });
    return room;
  }

  requireHost(code, playerId) {
    const room = this.getRoom(code);
    if (!room) throw Object.assign(new Error('房间不存在'), { statusCode: 404 });
    if (room.hostId !== playerId) throw Object.assign(new Error('仅房主可操作'), { statusCode: 403 });
    return room;
  }

  spawnPoint(room, index = 0) {
    const side = index % 2 === 0 ? 10 : room.world.depth - 10;
    const col = Math.floor(index / 2);
    return { x: 18 + col * 12, z: side };
  }

  strike(room, player, reason, detail = {}) {
    player.strikes += 1;
    this.pushEvent(room, 'anti-cheat', {
      playerId: player.playerId,
      reason,
      strikes: player.strikes,
      ...detail
    });
    if (player.strikes >= 8) {
      player.kicked = true;
      player.alive = false;
      this.pushEvent(room, 'player-kicked', { playerId: player.playerId, reason });
    }
    return { accepted: false, reason, strikes: player.strikes };
  }

  input(code, playerId, body = {}) {
    const room = this.requireRunning(code, playerId);
    const p = room.players.get(playerId);
    if (!p) throw Object.assign(new Error('不在房间内'), { statusCode: 403 });
    if (p.kicked) throw Object.assign(new Error('已被移出房间'), { statusCode: 403, code: 'KICKED' });

    const now = Date.now();
    const seq = Math.max(0, Math.trunc(Number(body.seq) || 0));
    if (seq && p.lastSeq && seq <= p.lastSeq) {
      return { accepted: true, duplicate: true, player: this.publicPlayer(p) };
    }

    let dt = clampNumber(body.dt ?? (p.lastInputAt ? (now - p.lastInputAt) / 1000 : 0.016), 0, 0.1);
    const requestedSpeed = clampNumber(body.speed, 0, MAX_SPEED * 1.6, 0);
    if (requestedSpeed > MAX_SPEED + 1.2) {
      this.strike(room, p, 'speed-exceeded', { speed: requestedSpeed });
    }

    if (p.alive) {
      const yaw = clampNumber(body.yaw, -Math.PI * 8, Math.PI * 8, p.yaw);
      const pitch = FpsCore.clampPitch(body.pitch);
      let vx = clampNumber(body.vx, -1, 1, 0);
      let vz = clampNumber(body.vz, -1, 1, 0);
      const len = Math.hypot(vx, vz);
      if (len > 1) { vx /= len; vz /= len; }
      const speed = Math.min(MAX_SPEED, requestedSpeed || MAX_SPEED * 0.62);
      // 与 fps-core 的二维射线坐标保持一致：y 轴映射到世界 z 轴。
      const dx = (Math.cos(yaw) * vz + Math.sin(yaw) * vx) * speed * dt;
      const dz = (Math.sin(yaw) * vz - Math.cos(yaw) * vx) * speed * dt;
      const solved = FpsCore.resolveCircleWorld(
        p.x + dx, p.z + dz, PLAYER_RADIUS, room.world.walls, room.world.width, room.world.depth
      );

      const maxMove = MAX_SPEED * dt + PLAYER_RADIUS;
      if (distance2(p.x, p.z, solved.x, solved.y) > maxMove * maxMove * 4) {
        this.strike(room, p, 'position-jump');
      } else {
        p.x = solved.x;
        p.z = solved.y;
      }
      p.yaw = yaw;
      p.pitch = pitch;
    }

    p.lastInputAt = now;
    p.lastSeq = seq || p.lastSeq + 1;
    room.tick += 1;
    room.updatedAt = now;
    return { accepted: true, player: this.publicPlayer(p) };
  }

  requireRunning(code, playerId) {
    const room = this.getRoom(code);
    if (!room) throw Object.assign(new Error('房间不存在'), { statusCode: 404 });
    if (!room.players.has(playerId)) throw Object.assign(new Error('不在房间内'), { statusCode: 403 });
    if (room.status !== 'running') throw Object.assign(new Error('对局尚未开始'), { statusCode: 409, code: 'NOT_RUNNING' });
    return room;
  }

  reload(code, playerId) {
    const room = this.requireRunning(code, playerId);
    const p = room.players.get(playerId);
    if (!p.alive) return { ok: false, error: '死亡中' };
    p.ammo = 30;
    p.reloading = false;
    this.pushEvent(room, 'reload', { playerId });
    return { ok: true, ammo: p.ammo };
  }

  shot(code, playerId, body = {}) {
    const room = this.requireRunning(code, playerId);
    const shooter = room.players.get(playerId);
    if (!shooter) throw Object.assign(new Error('不在房间内'), { statusCode: 403 });
    if (shooter.kicked) throw Object.assign(new Error('已被移出房间'), { statusCode: 403 });
    const now = Date.now();

    if (!shooter.alive) return { accepted: false, reason: 'dead' };
    if (shooter.reloading || shooter.ammo <= 0) {
      shooter.reloading = true;
      return { accepted: false, reason: 'reloading', ammo: 0 };
    }
    if (now - shooter.lastShotAt < FIRE_INTERVAL_MS * 0.82) {
      return this.strike(room, shooter, 'fire-rate');
    }

    const yaw = clampNumber(body.yaw, -Math.PI * 8, Math.PI * 8, shooter.yaw);
    const origin = { x: shooter.x, y: shooter.z };
    const targets = [...room.players.values()]
      .filter(p => p.playerId !== shooter.playerId && p.alive && !p.kicked)
      .filter(p => room.mode === 'ffa' || p.team !== shooter.team)
      .map(p => ({ x: p.x, y: p.z, r: PLAYER_RADIUS + 0.18, hp: p.hp, ref: p }));

    const hit = FpsCore.hitScan(origin, yaw, SHOT_RANGE, room.world.walls, targets);
    shooter.lastShotAt = now;
    shooter.ammo = Math.max(0, shooter.ammo - 1);
    shooter.yaw = yaw;

    let damage = 0;
    let targetId = null;
    let killed = false;
    if (hit.target && hit.distance <= SHOT_RANGE) {
      const target = hit.target.ref;
      damage = WEAPON_DAMAGE;
      if (typeof body.clientDamage === 'number' && Math.abs(body.clientDamage - damage) > 1) {
        this.strike(room, shooter, 'damage-mismatch', { clientDamage: body.clientDamage, serverDamage: damage });
      }
      target.hp = Math.max(0, target.hp - damage);
      targetId = target.playerId;
      this.pushEvent(room, 'hit', {
        shooterId: shooter.playerId,
        targetId,
        damage,
        hp: target.hp,
        at: { x: hit.endX, z: hit.endY }
      });
      if (target.hp <= 0) {
        target.alive = false;
        target.deadAt = now;
        target.deaths += 1;
        shooter.kills += 1;
        shooter.score += 100;
        killed = true;
        this.pushEvent(room, 'kill', {
          shooterId: shooter.playerId,
          targetId,
          weapon: 'server-rifle',
          killCount: shooter.kills
        });
        if (shooter.score >= SCORE_LIMIT || room.mode === 'range') this.finish(room.code, room.hostId, { reason: 'score-limit' });
      }
    } else {
      this.pushEvent(room, 'shot', {
        shooterId: shooter.playerId,
        end: { x: hit.endX, z: hit.endY },
        wall: Boolean(hit.wall)
      });
    }

    return {
      accepted: true,
      ammo: shooter.ammo,
      hit: Boolean(targetId),
      targetId,
      damage,
      killed,
      end: { x: hit.endX, z: hit.endY },
      matchStatus: room.status
    };
  }

  respawn(code, playerId) {
    const room = this.getRoom(code);
    if (!room || !room.players.has(playerId)) throw Object.assign(new Error('不在房间内'), { statusCode: 404 });
    const p = room.players.get(playerId);
    if (p.alive) return { ok: true, player: this.publicPlayer(p) };
    if (Date.now() - p.deadAt < RESPAWN_MS) {
      return { ok: false, retryAfter: RESPAWN_MS - (Date.now() - p.deadAt) };
    }
    const spawn = this.spawnPoint(room, [...room.players.keys()].indexOf(playerId));
    Object.assign(p, spawn, { hp: 100, alive: true, ammo: 30, deadAt: 0, spawnAt: Date.now() });
    this.pushEvent(room, 'respawn', { playerId });
    return { ok: true, player: this.publicPlayer(p) };
  }

  finish(code, playerId, options = {}) {
    const room = this.requireHost(code, playerId);
    if (room.status === 'finished') return room;
    room.status = 'finished';
    room.finishedAt = Date.now();
    const ranking = [...room.players.values()]
      .sort((a, b) => b.score - a.score || b.kills - a.kills)
      .map(p => ({
        playerId: p.playerId, name: p.name, team: p.team,
        kills: p.kills, deaths: p.deaths, score: p.score, winner: false
      }));
    if (ranking[0]) ranking[0].winner = true;
    room.result = {
      matchId: room.matchId || `fps_${room.code}_${room.createdAt}`,
      roomCode: room.code,
      mode: room.mode,
      reason: options.reason || 'host-stop',
      winnerId: ranking[0]?.playerId || null,
      ranking,
      finishedAt: new Date(room.finishedAt).toISOString()
    };
    this.results.set(room.result.matchId, room.result);
    this.pushEvent(room, 'match-finished', room.result);
    return room;
  }

  getResult(matchId) {
    for (const room of this.rooms.values()) {
      if (room.result && room.result.matchId === matchId) return room.result;
    }
    return this.results.get(matchId) || null;
  }

  pushEvent(room, type, data) {
    room.eventSeq += 1;
    room.events.push({ id: room.eventSeq, type, at: Date.now(), ...data });
    if (room.events.length > 160) room.events = room.events.slice(-160);
  }

  publicPlayer(p) {
    return {
      playerId: p.playerId,
      name: p.name,
      team: p.team,
      x: Number(p.x.toFixed(3)),
      z: Number(p.z.toFixed(3)),
      yaw: Number(p.yaw.toFixed(4)),
      pitch: Number(p.pitch.toFixed(4)),
      hp: p.hp,
      alive: p.alive,
      kills: p.kills,
      deaths: p.deaths,
      score: p.score,
      ammo: p.ammo,
      reloading: p.reloading,
      strikes: p.strikes,
      kicked: p.kicked,
      deadAt: p.deadAt
    };
  }

  snapshot(code, playerId, cursor = 0) {
    const room = this.getRoom(code);
    if (!room) throw Object.assign(new Error('房间不存在'), { statusCode: 404 });
    const members = [...room.players.values()].map(p => this.publicPlayer(p));
    const events = room.events.filter(e => e.id > Number(cursor || 0));
    const me = playerId && room.players.has(playerId) ? this.publicPlayer(room.players.get(playerId)) : null;
    return {
      code: room.code,
      mode: room.mode,
      status: room.status,
      hostId: room.hostId,
      matchId: room.matchId,
      world: room.world,
      serverTime: Date.now(),
      players: members,
      me,
      events,
      result: room.result || null
    };
  }
}

module.exports = { FpsHub, DEFAULT_WORLD, FIRE_INTERVAL_MS, RESPAWN_MS, SCORE_LIMIT };
