import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once, on } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duplex, Transform } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { createGameServer } from '../server/index.js';
import { buildRoomInviteUrl, createNetClient, getRoomFromUrl } from '../src/net.js';

const timeout = 600;
const reconnectGraceMs = 300;
const testDbDir = await mkdtemp(join(tmpdir(), 'shuttle-blade-test-'));
process.env.PLAYERS_DB_PATH = join(testDbDir, 'players_db.json');
// 进程内随机临时口令，仅供本地测试，绝不使用真实管理员密码。
process.env.ADMIN_PASSWORD = randomBytes(24).toString('hex');
const game = createGameServer({ matchAiTimeoutMs: timeout, reconnectGraceMs });
const sockets = new Set();
let origin, endpoint, createConnection;

async function startServer() {
  try {
    const { port } = await game.start(0, '127.0.0.1');
    origin = 'http://127.0.0.1:' + port;
  } catch (error) {
    if (error.code !== 'EPERM' || error.syscall !== 'listen') throw error;
    // Restricted runners can deny all binds. Keep Node's HTTP parser, upgrade
    // handshake and ws framing, replacing only the transport in that case.
    console.warn('监听端口受限 (EPERM)，通过进程内双向流测试 HTTP 和 WebSocket，未覆盖 TCP 监听');
    origin = 'http://localhost';
    createConnection = () => {
      // Deliver frames asynchronously, like TCP, including during close().
      const pipe = () => new Transform({
        transform(chunk, encoding, done) { setImmediate(done, null, chunk); },
      });
      const toClient = pipe(), toServer = pipe();
      game.server.emit('connection', Duplex.from({ readable: toServer, writable: toClient }));
      return Duplex.from({ readable: toClient, writable: toServer });
    };
  }
  endpoint = origin.replace('http:', 'ws:') + '/ws';
}

class TestSocket extends WebSocket {
  constructor(url) {
    super(url, { createConnection });
  }
}

function http(path, method = 'GET', { headers = {}, body } = {}) {
  return within(new Promise((resolve, reject) => {
    const req = request(origin, { path, method, headers, createConnection }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({
        status: res.statusCode, mime: res.headers['content-type'],
        cacheControl: res.headers['cache-control'], body,
      }));
      res.on('error', reject);
    });
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  }), method + ' ' + path);
}

function api(path, method, body, token) {
  return http(path, method, {
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body,
  });
}

async function within(promise, description) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('等待超时 ' + description)), 4500);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function client(name) {
  const ws = new TestSocket(endpoint);
  sockets.add(ws);
  const messages = on(ws, 'message');
  await within(once(ws, 'open'), name + ' 连接');
  function send(type, data = {}) {
    ws.send(JSON.stringify({ ...data, type }));
  }
  // Read in order, so any duplicate update fails the very next assertion.
  async function next(type) {
    const { value } = await within(messages.next(), name + ' ' + type);
    const msg = JSON.parse(value[0].toString());
    assert.equal(msg.type, type, name + ' 预期 ' + type + '，收到 ' + JSON.stringify(msg));
    return msg;
  }
  async function barrier() {
    send('ping', { t: 12345 });
    assert.equal(checkTime(await next('pong')).t, 12345);
  }
  async function close(abrupt = false) {
    const closed = once(ws, 'close');
    if (abrupt) ws.terminate();
    else ws.close();
    await within(closed, name + ' 断开');
    sockets.delete(ws);
  }
  return { ws, send, next, barrier, close };
}

async function checkPresence() {
  const response = await http('/api/presence');
  assert.equal(response.status, 200);
  assert.equal(response.cacheControl, 'no-store');
  assert.deepEqual(JSON.parse(response.body), { ok: true, onlineCount: 0, users: [] });

  const peers = [], users = [];
  async function state() {
    for (const peer of peers) {
      assert.deepEqual(await peer.next('presence_state'), {
        type: 'presence_state', onlineCount: users.length, users,
      });
    }
  }
  for (const name of ['甲', '乙', '丙']) {
    const peer = await client(name);
    peers.push(peer);
    peer.send('presence_hello', { nickname: ' ' + name + ' ', loggedIn: true });
    const welcome = await peer.next('presence_welcome');
    assert.ok(welcome.clientId && !users.some(u => u.clientId === welcome.clientId));
    users.push({ name, clientId: welcome.clientId, loggedIn: true, status: 'lobby' });
    assert.equal(welcome.onlineCount, users.length);
    assert.deepEqual(welcome.users, users);
    assert.deepEqual((await peer.next('lobby_chat_history')).messages, []);
    await state();
  }
  const [a, b, c] = peers;
  const [alice, bob, charlie] = users;
  b.send('presence_update', { name: '乙二', loggedIn: false, playerId: 'private' });
  Object.assign(bob, { name: '乙二', loggedIn: false });
  await state();
  assert.deepEqual(JSON.parse((await http('/api/presence')).body), { ok: true, onlineCount: 3, users });

  a.send('lobby_chat', { text: '  ' });
  assert.equal((await a.next('error')).code, 'EMPTY_CHAT');
  a.send('lobby_chat', { text: '🏸'.repeat(121) });
  a.send('lobby_chat', { text: '重复' });
  const chat = await a.next('lobby_chat');
  assert.equal(chat.text, '🏸'.repeat(120));
  assert.equal(chat.clientId, alice.clientId);
  assert.equal((await a.next('error')).code, 'RATE_LIMITED');
  for (const peer of [b, c]) assert.deepEqual(await peer.next('lobby_chat'), chat);

  const dm = { toClientId: bob.clientId };
  for (const data of [{ text: '你好' }, { inviteRoomId: ' abc234 ' }]) {
    await delay(730);
    a.send('dm_chat', { ...dm, ...data });
    const message = await a.next('dm_chat');
    assert.deepEqual(await b.next('dm_chat'), message);
    assert.equal(message.fromClientId, alice.clientId);
    assert.equal(message.toClientId, bob.clientId);
    assert.equal(message.text, data.text ?? '邀请你加入房间 ABC234');
    assert.equal(message.inviteRoomId, data.text ? undefined : 'ABC234');
    a.send('dm_chat', { ...dm, text: '重复' });
    assert.equal((await a.next('error')).code, 'RATE_LIMITED');
    await delay(80);
    await c.barrier(); // Any leaked DM would precede pong in C's ordered stream.
  }
  c.send('presence_hello', { name: charlie.name, loggedIn: true });
  assert.equal((await c.next('presence_welcome')).clientId, charlie.clientId);
  assert.deepEqual((await c.next('lobby_chat_history')).messages, [chat]);
  await state();
  await c.close();
  users.pop();
  peers.pop();
  await state();
  await delay(730);
  a.send('dm_chat', { toClientId: charlie.clientId, text: '还在吗' });
  assert.equal((await a.next('error')).code, 'TARGET_OFFLINE');
  a.send('dm_chat', { toClientId: alice.clientId, text: '自己' });
  assert.equal((await a.next('error')).code, 'INVALID_TARGET');
  a.send('dm_chat', { ...dm, text: ' ', inviteRoomId: 'bad' });
  assert.equal((await a.next('error')).code, 'EMPTY_CHAT');
  a.send('quick_match');
  alice.status = 'waiting';
  await state();
  a.send('cancel_match');
  alice.status = 'lobby';
  await state();
  a.send('create_room');
  const { roomId } = await a.next('room_created');
  alice.status = 'waiting';
  await state();
  b.send('join_room', { roomId });
  await starts(a, b);
  await checkHistory(b, roomId);
  alice.status = bob.status = 'playing';
  await state();
  b.send('leave_room');
  await a.next('peer_left');
  alice.status = bob.status = 'lobby';
  await state();
  await Promise.all(peers.map(peer => peer.close()));
  console.log('✓ 在线列表、排队状态、大厅历史、私聊隔离、约战、离线与限流');
}

async function checkHttp() {
  const home = await http('/?room=ABC234');
  assert.equal(home.status, 200);
  assert.match(home.mime, /text\/html/);
  assert.equal(home.body, await readFile(new URL('../index.html', import.meta.url), 'utf8'));
  const health = await http('/health');
  assert.equal(health.status, 200);
  assert.deepEqual(JSON.parse(health.body), {
    ok: true, runtime: 'node', version: '3.5.2', connections: 0, rooms: 0, waiting: 0,
  });
  for (const path of ['/src/net.js', '/shared/physics.js', '/vendor/three.module.js', '/styles.css']) {
    const res = await http(path, 'HEAD');
    assert.equal(res.status, 200);
    assert.match(res.mime, /javascript|css/);
  }
  const sfx = await http('/assets/sfx/smash_heavy.mp3');
  assert.equal(sfx.status, 200);
  assert.equal(sfx.mime, 'audio/mpeg');
  for (const path of ['/package.json', '/src/../server/index.js', '/server/index.js', '/src/..%2fserver%2findex.js', '/src/%2e%2e%5cpackage.json']) {
    assert.equal((await http(path)).status, 404, path);
  }
  assert.equal((await http('/src/%GG.js')).status, 400);
  assert.equal((await http('/', 'POST')).status, 405);
  console.log('✓ 静态首页、资源、健康检查和路径访问限制');
}

const hit = {
  shotType: 'serve', isServe: true, quality: 'normal',
  pos: { x: 0.5, y: 1.1, z: 3 }, vel: { x: 1, y: 8, z: -16 },
};

function checkTime({ serverTime, ...message }) {
  assert.ok(Number.isInteger(serverTime) && Math.abs(Date.now() - serverTime) < 4500);
  return message;
}

async function starts(a, b) {
  const [one, two] = await Promise.all([a.next('match_start'), b.next('match_start')]);
  assert.equal(one.role, 'p1');
  assert.equal(two.role, 'p2');
  assert.ok(typeof one.playerToken === 'string' && one.playerToken);
  assert.ok(typeof two.playerToken === 'string' && two.playerToken);
  assert.notEqual(one.playerToken, two.playerToken);
  assert.match(one.roomId, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(one.roomId, two.roomId);
  assert.deepEqual(one.score, { near: 0, far: 0 });
  assert.deepEqual(two.score, one.score);
  assert.equal(one.server, 'near');
  assert.equal(two.server, one.server);
  assert.equal(one.phase, 'serve');
  assert.equal(one.winner, null);
  assert.equal(one.rallyId, two.rallyId);
  return one;
}

async function checkRoom(a, b, c) {
  c.ws.send('{');
  assert.equal((await c.next('error')).code, 'BAD_MESSAGE');
  c.send('join_room', { roomId: '000000' });
  assert.equal((await c.next('error')).code, 'NO_ROOM');
  a.send('create_room', { nickname: '小李' });
  const { roomId, playerToken } = await a.next('room_created');
  assert.match(roomId, /^[A-HJ-NP-Z2-9]{6}$/);
  b.send('join_room', { roomId: roomId.toLowerCase(), nickname: '球友乙' });
  let state = await starts(a, b);
  await checkHistory(b, roomId);
  assert.equal(state.roomId, roomId);
  assert.equal(state.playerToken, playerToken);
  assert.equal(state.opponentName, '球友乙');
  c.send('join_room', { roomId });
  assert.equal((await c.next('error')).code, 'ROOM_FULL');
  b.send('hit', hit);
  assert.equal((await b.next('error')).code, 'BAD_SERVE');
  for (const [sender, peer, direction] of [[a, b, 1], [b, a, -1]]) {
    const pos = { x: 1.2, z: direction * 3, vx: -2, vz: 0.3 };
    sender.send('pos', pos);
    assert.deepEqual(checkTime(await peer.next('peer_pos')), { type: 'peer_pos', ...pos });
    const shot = direction === 1 ? hit : {
      ...hit, isServe: false, shotType: 'smash', pos: { x: -0.5, y: 2.4, z: -4 },
      vel: { vx: 2, vy: -1, vz: 31 },
    };
    sender.send('hit', shot);
    assert.deepEqual(checkTime(await peer.next('peer_hit')), {
      type: 'peer_hit', ...shot, side: direction === 1 ? 'near' : 'far', rallyId: state.rallyId,
    });
  }
  console.log('✓ 好友房、角色分配、满房拒绝和双向位置、击球转发');

  async function point(scorer, { alreadyHit, landingResult, singleClaim, winner = null } = {}) {
    const { rallyId, server, score } = state;
    if (!alreadyHit) {
      const [sender, peer] = server === 'near' ? [a, b] : [b, a];
      sender.send('hit', { ...hit, rallyId });
      assert.equal((await peer.next('peer_hit')).rallyId, rallyId);
      // Even after the next serve, a late report from the previous rally cannot score.
      sender.send('point_claim', { scorer, rallyId: rallyId - 1 });
      await sender.barrier();
    }
    const claim = { scorer, rallyId, landingResult, score: { near: 99, far: 99 } };
    if (landingResult) claim.scorer = scorer === 'near' ? 'far' : 'near';
    a.send('point_claim', claim);
    if (!singleClaim) {
      b.send('point_claim', claim);
      a.send('point_claim', claim);
    }
    const [left, right] = await Promise.all([a.next('score_update'), b.next('score_update')]);
    assert.deepEqual(left, right);
    assert.deepEqual(left.score, { ...score, [scorer]: score[scorer] + 1 });
    assert.equal(left.scorer, scorer);
    assert.equal(left.server, scorer);
    assert.equal(left.rallyId, rallyId + 1);
    assert.equal(left.matchOver, !!winner);
    assert.equal(left.winner, winner);
    assert.equal(left.phase, winner ? 'match_over' : 'point_over');
    state = left;
    await Promise.all([a.barrier(), b.barrier()]);
  }

  await point('far', { alreadyHit: true, landingResult: { landed: true, landPos: { x: 1, z: 4 } } });
  await point('near', { landingResult: { hitNet: true, landPos: null }, singleClaim: true });
  for (let i = 1; i < 10; i++) {
    await point('near');
    await point('far');
  }
  await point('near');
  await point('near', { winner: 'near' });
  assert.deepEqual(state.score, { near: 12, far: 10 });
  b.send('hit', hit);
  b.send('point_claim', { scorer: 'far', rallyId: state.rallyId });
  await b.barrier();
  console.log('✓ 双端报分去重、迟到报分、落点与触网判分、换发、10 平后净胜两分');

  async function rematch() {
    c.send('spectate_room', { roomId });
    assert.equal((await c.next('spectate_joined')).winner, state.winner);
    await checkHistory(c, roomId);
    await checkCount(a, b, roomId, 1);
    a.send('rematch');
    a.send('rematch');
    await a.barrier();
    assert.deepEqual(await b.next('rematch_requested'), { type: 'rematch_requested', roomId, by: 'p1' });
    b.send('rematch');
    state = await starts(a, b);
    assert.equal(state.playerToken, playerToken);
    const restart = await c.next('match_start');
    assert.equal(restart.roomId, roomId);
    assert.equal(restart.playerToken, undefined);
    assert.deepEqual(restart.score, { near: 0, far: 0 });
    c.send('leave_room');
    await checkCount(a, b, roomId, 0);
  }
  await rematch();
  for (let i = 0; i < 14; i++) {
    await point('far');
    await point('near');
  }
  await point('far', { winner: 'far' });
  assert.deepEqual(state.score, { near: 14, far: 15 });
  await rematch();
  console.log('✓ 再战请求仅通知一次，观战者同步开局且不接收玩家凭证');
  for (let i = 1; i <= 11; i++) await point('near', { winner: i === 11 ? 'near' : null });
  assert.deepEqual(state.score, { near: 11, far: 0 });
  a.send('leave_room');
  assert.equal((await b.next('peer_left')).roomId, roomId);
  b.send('rematch');
  assert.equal((await b.next('error')).code, 'NO_MATCH');
  assert.equal(game.getStats().rooms, 0);
  console.log('✓ 双方同意再战、15 分封顶、11 分常规胜利和离房回收');
}

async function checkCount(a, b, roomId, count) {
  for (const player of [a, b]) {
    assert.deepEqual(await player.next('spectator_count'), { type: 'spectator_count', roomId, count });
  }
}

async function checkHistory(socket, roomId, messages = []) {
  assert.deepEqual(await socket.next('chat_history'), { type: 'chat_history', roomId, messages });
}

async function checkChat() {
  const members = await Promise.all(['甲', '乙', '观众', '同伴', '迟到观众'].map(client));
  const [a, b, c, d, late] = members;
  c.send('chat', { text: '你好' });
  assert.equal((await c.next('error')).code, 'NOT_IN_ROOM');
  a.send('create_room', { name: '甲' });
  const { roomId } = await a.next('room_created');
  const history = [];
  async function broadcast(receivers, expected) {
    const [first, ...others] = await Promise.all(receivers.map(socket => socket.next('chat')));
    for (const msg of others) assert.deepEqual(msg, first);
    const { type, id, ts, ...fields } = first;
    assert.ok(id && !history.some(entry => entry.id === id));
    assert.ok(Number.isFinite(ts));
    assert.deepEqual(fields, { roomId, ...expected });
    history.push({ id, ts, ...fields });
  }
  async function watch(socket, count) {
    socket.send('spectate_room', { roomId, name: '  看台小羽  ' });
    await socket.next('spectate_joined');
    await checkHistory(socket, roomId, history);
    await checkCount(a, b, roomId, count);
  }

  b.send('join_room', { roomId, name: '乙' });
  await starts(a, b);
  await checkHistory(b, roomId);
  await watch(c, 1);
  await watch(d, 2);
  const current = [a, b, c, d];
  a.send('chat', { text: ' \n\t\u0000 ' });
  assert.equal((await a.next('error')).code, 'CHAT_EMPTY');
  a.send('chat', { text: ' 好\n\t 球！ ', kind: 'danmaku' });
  a.send('chat', { text: '限流' });
  await broadcast(current, { text: '好 球！', kind: 'danmaku', sender: '甲', role: 'player', seat: 'p1' });
  assert.equal((await a.next('error')).code, 'CHAT_RATE_LIMIT');
  await Promise.all(current.map(socket => socket.barrier()));
  c.send('chat', { text: '加油', role: 'player', sender: '甲' });
  await broadcast(current, { text: '加油', kind: 'danmaku', sender: '看台小羽', role: 'spectator', seat: null });
  await watch(late, 3);
  b.send('chat', { text: '🏸'.repeat(65), kind: 'chat' });
  await broadcast(members, { text: '🏸'.repeat(60), kind: 'chat', sender: '乙', role: 'player', seat: 'p2' });
  await Promise.all(members.map(socket => socket.close()));
  console.log('✓ 房间聊天、观战弹幕、历史同步、限流和 Unicode 截断');
}

async function checkSpectators(a, b, c) {
  c.send('spectate_room', { roomId: '000000' });
  assert.equal((await c.next('error')).code, 'NO_ROOM');
  a.send('create_room', { name: '甲' });
  const { roomId } = await a.next('room_created');
  a.send('pos', { x: 0, z: 3 });
  assert.equal((await a.next('error')).code, 'NO_MATCH');
  c.send('spectate_room', { roomId, name: '观众' });
  const waiting = await c.next('spectate_joined');
  await checkHistory(c, roomId);
  assert.equal(waiting.p1Name, '甲');
  assert.equal(waiting.p2Name, '等待加入');
  assert.equal(waiting.spectatorCount, 1);
  assert.equal(waiting.playerToken, undefined);
  assert.equal((await a.next('spectator_count')).count, 1);
  b.send('join_room', { roomId, name: '乙' });
  const state = await starts(a, b);
  await checkHistory(b, roomId);
  const watching = await c.next('match_start');
  assert.equal(watching.p2Name, '乙');
  assert.equal(watching.playerToken, undefined);
  assert.equal(watching.rallyId, state.rallyId);
  const pos = { x: 2, z: -3, vx: 0, vz: 1, t: 123.5 };
  b.send('pos', { ...pos, serverTime: -1 });
  const position = await a.next('peer_pos');
  assert.deepEqual(checkTime(position), { type: 'peer_pos', ...pos });
  assert.deepEqual(await c.next('peer_pos'), { ...position, side: 'far' });
  a.send('hit', { ...hit, t: 0, serverTime: -1, playerToken: state.playerToken });
  const shot = await b.next('peer_hit');
  assert.deepEqual(checkTime(shot), { type: 'peer_hit', ...hit, t: 0, side: 'near', rallyId: state.rallyId });
  assert.deepEqual(await c.next('peer_hit'), shot);
  for (const type of ['pos', 'hit', 'score', 'input', 'serve', 'ready', 'point_result', 'point_claim', 'emote', 'rematch']) {
    c.send(type, { ...pos, ...hit, scorer: 'far', emote: 'nice' });
    assert.equal((await c.next('error')).code, 'SPECTATOR_ONLY');
  }
  a.send('point_claim', { scorer: 'near' });
  const update = await a.next('score_update');
  assert.deepEqual(update.score, { near: 1, far: 0 });
  assert.deepEqual(await b.next('score_update'), update);
  assert.deepEqual(await c.next('score_update'), update);
  console.log('✓ 开局前观战、只读权限、实时位置、击球时间戳和比分同步');

  a.send('emote', { emote: 'invalid' });
  await a.barrier();
  for (const [sender, peer, side, fromName, emotes] of [
    [a, b, 'near', '甲', ['nice', 'steady']], [b, a, 'far', '乙', ['again', 'fire']],
  ]) {
    for (const emote of emotes) {
      sender.send('emote', { emote, side: 'fake', fromName: 'fake' });
      const expected = { type: 'emote', emote, side, fromName };
      assert.deepEqual(await peer.next('emote'), expected);
      assert.deepEqual(await c.next('emote'), expected);
    }
  }
  console.log('✓ 表情白名单、双方身份和观战转发');
  b.send('leave_room');
  // Ensure the server has destroyed the room before A processes peer_left.
  await b.barrier();
  a.send('pos', pos);
  a.send('hit', { ...hit, rallyId: update.rallyId });
  a.send('point_claim', { scorer: 'near', rallyId: update.rallyId });
  for (const receiver of [a, c]) {
    assert.deepEqual(await receiver.next('peer_left'), { type: 'peer_left', roomId });
  }
  await a.barrier();
  for (const sender of [b, c]) {
    sender.send('pos', pos);
    assert.equal((await sender.next('error')).code, 'NO_MATCH');
  }
  a.send('leave_room');
  a.send('pos', pos);
  assert.equal((await a.next('error')).code, 'NO_MATCH');
  assert.equal(game.getStats().rooms, 0);
  console.log('✓ 访客离房后仅忽略对手在途的对局消息，房主确认离房后恢复报错');
}

async function checkSpectatorLimit(a, b, c) {
  a.send('create_room');
  const { roomId } = await a.next('room_created');
  b.send('join_room', { roomId });
  await starts(a, b);
  await checkHistory(b, roomId);
  const viewers = await Promise.all(Array.from({ length: 20 }, (_, i) => client('观众' + i)));
  for (const [i, viewer] of viewers.entries()) {
    viewer.send('spectate_room', { roomId });
    assert.equal((await viewer.next('spectate_joined')).spectatorCount, i + 1);
    await checkHistory(viewer, roomId);
    await checkCount(a, b, roomId, i + 1);
  }
  c.send('spectate_room', { roomId });
  assert.equal((await c.next('error')).code, 'SPECTATORS_FULL');
  await viewers.pop().close();
  await checkCount(a, b, roomId, 19);
  c.send('spectate_room', { roomId });
  assert.equal((await c.next('spectate_joined')).spectatorCount, 20);
  await checkHistory(c, roomId);
  await checkCount(a, b, roomId, 20);
  a.send('leave_room');
  await Promise.all([b, c, ...viewers].map(viewer => viewer.next('peer_left')));
  b.send('pos', { x: 'invalid', z: 3 });
  assert.equal((await b.next('error')).code, 'NO_MATCH');
  await Promise.all(viewers.map(viewer => viewer.close()));
  console.log('✓ 观战上限 20 人，断开后释放名额，离房通知所有观战者');
}

async function checkWaitingReconnect() {
  const host = await client('分享邀请的房主');
  host.send('create_room', { name: '房主甲' });
  const { roomId, playerToken } = await host.next('room_created');
  assert.ok(roomId && playerToken);
  host.send('chat', { text: '马上回来' });
  const { type, ...welcome } = await host.next('chat');
  await host.close(true);

  const friend = await client('受邀球友');
  friend.send('join_room', { roomId, name: '球友乙' });
  const joined = await friend.next('room_joined');
  assert.equal(joined.roomId, roomId);
  assert.equal(joined.role, 'p2');
  assert.ok(joined.playerToken && joined.playerToken !== playerToken);
  assert.equal(joined.waitingForHost, true);
  assert.equal(joined.started, false);
  await checkHistory(friend, roomId, [welcome]);
  await friend.barrier();

  const back = await client('返回的房主');
  back.send('reconnect_room', { roomId, playerToken: 'wrong' });
  assert.equal((await back.next('error')).code, 'BAD_TOKEN');
  back.send('reconnect_room', { roomId, playerToken });
  const restored = await back.next('match_reconnected');
  assert.equal(restored.started, false);
  assert.equal(restored.waiting, true);
  await checkHistory(back, roomId, [welcome]);
  const match = await starts(back, friend);
  assert.equal(match.roomId, roomId);
  assert.equal(match.playerToken, playerToken);
  assert.equal(match.opponentName, '球友乙');
  back.send('hit', hit);
  assert.equal((await friend.next('peer_hit')).side, 'near');
  friend.send('pos', { x: 1, z: -3 });
  assert.equal((await back.next('peer_pos')).z, -3);
  back.send('leave_room');
  await friend.next('peer_left');
  await Promise.all([back.close(), friend.close()]);
  console.log('✓ 分享邀请时房主断线、好友入座等待、房主重连自动开局并双向传输');
}

async function checkReconnect(a, c) {
  const b = await client('断线玩家');
  a.send('create_room', { name: '房主甲' });
  const { roomId } = await a.next('room_created');
  b.send('join_room', { roomId, name: '球友乙' });
  const host = await a.next('match_start');
  const { playerToken } = await b.next('match_start');
  await checkHistory(b, roomId);
  a.send('hit', hit);
  await b.next('peer_hit');
  a.send('point_claim', { scorer: 'far' });
  const state = await a.next('score_update');
  await b.next('score_update');
  c.send('reconnect_room', { roomId, playerToken });
  await c.next('error');
  c.send('spectate_room', { roomId });
  assert.deepEqual((await c.next('spectate_joined')).score, { near: 0, far: 1 });
  await checkHistory(c, roomId);
  await checkCount(a, b, roomId, 1);
  await b.close(true);
  for (const receiver of [a, c]) {
    assert.deepEqual(await receiver.next('peer_reconnecting'), {
      type: 'peer_reconnecting', roomId, graceMs: reconnectGraceMs,
    });
  }
  assert.equal(game.getStats().rooms, 1);
  const restored = await client('重连玩家');
  for (const token of ['wrong', host.playerToken]) {
    restored.send('reconnect_room', { roomId, playerToken: token });
    await restored.next('error');
  }
  restored.send('reconnect_room', { roomId, playerToken, name: '伪造昵称' });
  assert.deepEqual(await restored.next('match_reconnected'), {
    type: 'match_reconnected', roomId, playerToken, role: 'p2', opponent: '房主甲', opponentName: '房主甲',
    gameSpeed: 0.9,
    score: { near: 0, far: 1 }, rallyId: state.rallyId, server: 'far', phase: 'point_over',
    winner: null, matchOver: false, spectatorCount: 1,
  });
  await checkHistory(restored, roomId);
  for (const receiver of [a, c]) {
    assert.deepEqual(await receiver.next('peer_reconnected'), { type: 'peer_reconnected', roomId });
  }
  await delay(reconnectGraceMs + 30);
  assert.equal(game.getStats().rooms, 1);
  restored.send('emote', { emote: 'fire' });
  assert.equal((await a.next('emote')).fromName, '球友乙');
  await c.next('emote');
  restored.send('hit', { ...hit, rallyId: state.rallyId });
  assert.equal((await a.next('peer_hit')).side, 'far');
  await c.next('peer_hit');
  restored.send('leave_room');
  await Promise.all([a.next('peer_left'), c.next('peer_left'), restored.close()]);
  assert.equal(game.getStats().rooms, 0);
  console.log('✓ 拒绝冒领、重连恢复比分与发球权、取消超时并通知观战者');
}

async function checkQueue(a, b, c) {
  a.send('quick_match');
  a.send('cancel_match');
  await a.barrier();
  assert.equal(game.getStats().waiting, 0);
  const start = performance.now();
  c.send('quick_match');
  const ai = await c.next('match_ai');
  assert.ok(performance.now() - start >= timeout - 5);
  assert.match(ai.nickname, /\p{Script=Han}/u);
  assert.ok(['rookie', 'club', 'provincial', 'master'].includes(ai.difficulty));
  await a.barrier();
  a.send('quick_match');
  await a.barrier();
  b.send('quick_match');
  const { roomId } = await starts(a, b);
  await checkHistory(b, roomId);
  await checkHistory(a, roomId);
  assert.equal(game.getStats().waiting, 0);
  c.send('spectate_room', { roomId });
  await c.next('spectate_joined');
  await checkHistory(c, roomId);
  await checkCount(a, b, roomId, 1);
  const disconnected = performance.now();
  await b.close();
  for (const receiver of [a, c]) {
    assert.deepEqual(await receiver.next('peer_reconnecting'), {
      type: 'peer_reconnecting', roomId, graceMs: reconnectGraceMs,
    });
    assert.deepEqual(await receiver.next('peer_left'), {
      type: 'peer_left', roomId, reason: 'disconnect_timeout',
    });
  }
  assert.ok(performance.now() - disconnected >= reconnectGraceMs - 5);
  assert.equal(game.getStats().rooms, 0);
  console.log('✓ 取消排队、超时 AI 补位、真人速配和断线清理');
}

async function checkDoubles() {
  const oldSocket = globalThis.WebSocket;
  const oldLocation = globalThis.location;
  globalThis.WebSocket = TestSocket;
  globalThis.location = new URL(origin);
  const room = Promise.withResolvers();
  const seats = Array.from({ length: 4 }, () => {
    const start = Promise.withResolvers();
    const hit = Promise.withResolvers();
    const score = Promise.withResolvers();
    const net = createNetClient({
      onRoomCreated: room.resolve, onMatchStart: start.resolve,
      onPeerHit: hit.resolve, onScoreUpdate: score.resolve,
    });
    return { net, start, hit, score };
  });
  try {
    const options = { matchFormat: 'doubles', characterId: 'xulei', partnerCharacterId: 'lindan' };
    await seats[0].net.createRoom(options);
    const { roomId } = await within(room.promise, '双打建房');
    await seats[1].net.joinRoom(roomId, options);
    await within(seats[1].start.promise, '双打开局');
    seats[0].net.sendHit({ shotType: 'serve', serveType: 'high', pos: { x: 0.8, y: 1, z: 3 }, vel: { vx: -2, vy: 4, vz: -9 } });
    const serve = await within(seats[1].hit.promise, '双打发球');
    assert.equal(serve.serveType, 'high');
    assert.deepEqual(serve.vel, { vx: 2, vy: 4, vz: 9 });
    for (const i of [2, 3]) {
      await seats[i].net.joinRoom(roomId, options);
      const msg = await within(seats[i].start.promise, '接管双打搭档');
      assert.equal(msg.role, 'p' + (i + 1));
      assert.equal(msg.players.length, i + 1);
      assert.equal(msg.currentHit.serveType, 'high');
      assert.equal(msg.currentHit.vel.vz, i === 3 ? 9 : -9);
      assert.equal(msg.server, i === 3 ? 'far' : 'near');
    }
    // 落点在双打底线内，但超过双打发球长线。
    seats[3].net.sendPointClaim({ landingResult: { landPos: { x: 1, z: 6.2 } } });
    for (const [i, seat] of seats.entries()) {
      const msg = await within(seat.score.promise, '双打发球判界');
      assert.equal(msg.scorer, i % 2 ? 'near' : 'far');
    }
    console.log('✓ 双打四席、回合中接管、第四席镜像和发球长线判分');
  } finally {
    for (const { net } of seats) net.disconnect();
    globalThis.WebSocket = oldSocket;
    if (oldLocation === undefined) delete globalThis.location;
    else globalThis.location = oldLocation;
  }
}

async function checkNet(a) {
  // Exercise the browser module against the same real server with ws as its transport.
  const oldLocation = globalThis.location;
  const oldSocket = globalThis.WebSocket;
  globalThis.location = new URL(origin + '/?room=abC234');
  let transport;
  globalThis.WebSocket = class extends TestSocket {
    constructor(url) {
      super(url);
      transport = this;
    }
  };
  const pending = {};
  const waitFor = key => within(new Promise(resolve => { pending[key] = resolve; }), key);
  const net = createNetClient({
    onRoomCreated: msg => pending.created(msg),
    onReconnected: msg => pending.restored(msg),
    onMatchStart: msg => pending.start(msg),
    onPeerPos: msg => pending.pos(msg),
    onPeerHit: msg => pending.hit(msg),
    onScoreUpdate: msg => pending.score(msg),
    onPing: ms => pending.ping(ms),
    onChat: msg => pending.chat(msg),
    onChatHistory: messages => pending.history(messages),
  });
  try {
    assert.equal(getRoomFromUrl(), 'ABC234');
    assert.equal(buildRoomInviteUrl('DEF567'), origin + '/?room=DEF567');
    const queued = net.quickMatch('取消测试');
    net.cancelMatch();
    assert.equal(await queued, false);
    await net.connect();
    assert.equal(game.getStats().waiting, 0);
    const created = waitFor('created');
    net.createRoom('分享邀请');
    const invite = await created;
    // A second interruption verifies that the first recovery kept the waiting state.
    for (let i = 0; i < 2; i++) {
      const restored = waitFor('restored');
      const replay = waitFor('history');
      transport.terminate();
      const ack = await restored;
      assert.equal(ack.started, false);
      assert.equal(ack.playerToken, invite.playerToken);
      assert.equal(net.getStatus().roomId, invite.roomId);
      assert.deepEqual(await replay, []);
    }
    net.cancelMatch();
    assert.equal(net.getStatus().roomId, null);
    const ping = waitFor('ping');
    a.send('create_room');
    const { roomId } = await a.next('room_created');
    const start = waitFor('start');
    const history = waitFor('history');
    net.joinRoom(roomId, { nickname: '镜像乙' });
    await a.next('match_start');
    const match = await start;
    assert.deepEqual(await history, []);
    const echo = waitFor('chat');
    assert.equal(net.sendChat('乙方', 'chat'), true);
    assert.deepEqual(await echo, await a.next('chat'));
    assert.equal(match.role, 'p2');
    assert.equal(match.server, 'far');
    const pos = { x: 1, z: 2, vx: 3, vz: 4 };
    const mirrored = { x: -1, z: -2, vx: -3, vz: -4 };
    assert.equal(net.sendPos(pos), true);
    assert.equal(net.sendPos(pos), false);
    const { t, ...wirePos } = checkTime(await a.next('peer_pos'));
    if (t !== undefined) assert.ok(Number.isFinite(t));
    assert.deepEqual(wirePos, { type: 'peer_pos', ...mirrored });
    const peerPos = waitFor('pos');
    a.send('pos', pos);
    assert.deepEqual(checkTime(await peerPos), { type: 'peer_pos', ...mirrored });
    const peerHit = waitFor('hit');
    a.send('hit', hit);
    const received = await peerHit;
    assert.deepEqual(received.pos, { x: -0.5, y: 1.1, z: -3 });
    assert.deepEqual(received.vel, { x: -1, y: 8, z: 16 });
    assert.equal(received.side, 'far');
    const position = { positioningScore: 0.84, positioningGrade: 'good', missedByPosition: false };
    net.sendHit({ ...hit, ...position, shotType: 'drive', isServe: false, vel: { vx: 2, vy: 3, vz: -20 } });
    const sent = await a.next('peer_hit');
    assert.deepEqual(sent.vel, { vx: -2, vy: 3, vz: 20 });
    assert.deepEqual(sent.pos, received.pos);
    for (const [key, value] of Object.entries(position)) assert.equal(sent[key], value);
    const score = waitFor('score');
    net.sendPointClaim({ scorer: 'near', reason: 'in' });
    const wire = await a.next('score_update');
    const local = await score;
    assert.equal(wire.server, 'far');
    assert.equal(local.server, 'near');
    assert.equal(local.scorer, 'near');
    assert.deepEqual(local.score, { near: 1, far: 0 });
    // Local p2 serves, then reports an in-bounds landing in the other half.
    net.sendHit(hit);
    assert.equal((await a.next('peer_hit')).side, 'far');
    const nextScore = waitFor('score');
    net.sendPointClaim({ scorer: 'far', landingResult: { landPos: { x: 1, y: 0, z: -4 } } });
    assert.deepEqual((await a.next('score_update')).score, { near: 0, far: 2 });
    assert.deepEqual((await nextScore).score, { near: 2, far: 0 });
    assert.equal(net.sendPos(pos), true);
    await a.next('peer_pos');
    assert.ok(Number.isFinite(await ping) && net.getStatus().pingMs >= 0);
    net.leaveRoom();
    await a.next('peer_left');
    assert.equal(net.getStatus().role, null);
    a.send('create_room');
    const nextRoom = await a.next('room_created');
    a.send('chat', { text: '欢迎' });
    const { type, ...welcome } = await a.next('chat');
    const replay = waitFor('history');
    await net.spectateRoom(nextRoom.roomId, { name: '看台乙' });
    assert.deepEqual(await replay, [welcome]);
    await a.next('spectator_count');
    const reply = waitFor('chat');
    assert.equal(net.sendChat('谢谢'), true);
    const message = await a.next('chat');
    assert.equal(message.sender, '看台乙');
    assert.equal(message.role, 'spectator');
    assert.deepEqual(await reply, message);
    net.disconnect();
    assert.equal(net.sendChat('离线'), false);
    await a.next('spectator_count');
    a.send('leave_room');
    await a.barrier();
    console.log('✓ 邀请链接、p2 双向镜像、位置节流和周期延迟检测');
  } finally {
    net.disconnect();
    globalThis.WebSocket = oldSocket;
    if (oldLocation === undefined) delete globalThis.location;
    else globalThis.location = oldLocation;
  }
}

async function checkAuthAndStats() {
  const name = '杀球Smasher';
  const password = 'secret1234';

  assert.equal((await api('/api/auth/register', 'POST', { name: '', password })).status, 400);
  assert.equal((await api('/api/auth/register', 'POST', { name, password: '123' })).status, 400);

  const register = await api('/api/auth/register', 'POST', { name: '  ' + name + '  ', password });
  assert.equal(register.status, 200);
  assert.equal(register.cacheControl, 'no-store');
  const created = JSON.parse(register.body);
  assert.equal(created.ok, true);
  assert.ok(typeof created.token === 'string' && created.token.length >= 32);
  assert.equal(created.player.name, name);
  assert.equal(created.player.matches, 0);
  assert.equal(created.player.wins, 0);
  assert.equal(created.player.losses, 0);
  assert.equal(created.player.doubles_wins, 0);
  assert.equal(created.player.max_smash_kmh, 0);
  assert.equal(created.player.password_hash, undefined);
  assert.equal(created.player.salt, undefined);

  const dup = await api('/api/auth/register', 'POST', { name: name.toUpperCase(), password });
  assert.equal(dup.status, 409);
  assert.deepEqual(JSON.parse(dup.body), { ok: false, error: '该姓名已被注册' });

  const wrong = await api('/api/auth/login', 'POST', { name, password: 'wrong-password' });
  assert.equal(wrong.status, 401);
  assert.deepEqual(JSON.parse(wrong.body), { ok: false, error: '姓名或密码错误' });

  const login = await api('/api/auth/login', 'POST', { name: name.toLowerCase(), password });
  assert.equal(login.status, 200);
  const logged = JSON.parse(login.body);
  assert.equal(logged.ok, true);
  assert.ok(typeof logged.token === 'string' && logged.token);
  assert.equal(logged.player.id, created.player.id);
  const token = logged.token;

  assert.equal((await api('/api/auth/me', 'GET')).status, 401);
  assert.equal((await api('/api/auth/me', 'GET', undefined, 'invalid-token')).status, 401);
  const me = await api('/api/auth/me', 'GET', undefined, token);
  assert.equal(me.status, 200);
  const meBody = JSON.parse(me.body);
  assert.equal(meBody.ok, true);
  assert.equal(meBody.player.id, created.player.id);
  assert.equal(meBody.player.password_hash, undefined);
  assert.equal(meBody.player.salt, undefined);

  assert.equal((await api('/api/stats/report', 'POST', { won: true })).status, 401);
  const first = JSON.parse((await api('/api/stats/report', 'POST',
    { won: true, isDoubles: true, maxSmashKmh: 326.5 }, token)).body);
  assert.equal(first.ok, true);
  assert.equal(first.player.matches, 1);
  assert.equal(first.player.wins, 1);
  assert.equal(first.player.losses, 0);
  assert.equal(first.player.doubles_wins, 1);
  assert.equal(first.player.max_smash_kmh, 326.5);

  const second = JSON.parse((await api('/api/stats/report', 'POST',
    { won: false, isDoubles: true, maxSmashKmh: 200 }, token)).body);
  assert.equal(second.player.matches, 2);
  assert.equal(second.player.wins, 1);
  assert.equal(second.player.losses, 1);
  assert.equal(second.player.doubles_wins, 1);
  assert.equal(second.player.max_smash_kmh, 326.5);

  const third = JSON.parse((await api('/api/stats/report', 'POST',
    { won: true, isDoubles: false, maxSmashKmh: 350 }, token)).body);
  assert.equal(third.player.matches, 3);
  assert.equal(third.player.wins, 2);
  assert.equal(third.player.losses, 1);
  assert.equal(third.player.doubles_wins, 1);
  assert.equal(third.player.max_smash_kmh, 350);

  const board = await api('/api/leaderboard', 'GET');
  assert.equal(board.status, 200);
  assert.equal(board.cacheControl, 'no-store');
  const boardBody = JSON.parse(board.body);
  assert.equal(boardBody.ok, true);
  assert.ok(Array.isArray(boardBody.players) && boardBody.players.length >= 1);
  assert.deepEqual(boardBody.players.find(player => player.id === created.player.id), third.player);
  for (const player of boardBody.players) {
    assert.equal(player.password_hash, undefined);
    assert.equal(player.salt, undefined);
  }
  const rawDb = await readFile(process.env.PLAYERS_DB_PATH, 'utf8');
  assert.ok(!rawDb.includes(password), '不得持久化明文密码');
  console.log('✓ 注册、登录、会话校验、战绩累计与公开榜单');
}

async function checkAdmin() {
  const adminPassword = process.env.ADMIN_PASSWORD;
  assert.ok(adminPassword && adminPassword.length >= 16);

  const unauthorized = await Promise.all([
    api('/api/admin/overview', 'GET'),
    api('/api/admin/users', 'GET'),
  ]);
  for (const res of unauthorized) {
    assert.equal(res.status, 401);
    assert.deepEqual(JSON.parse(res.body), { ok: false, error: '未授权，请先登录后台' });
  }

  const badLogin = await api('/api/admin/login', 'POST', { password: 'not-the-password' });
  assert.equal(badLogin.status, 401);
  assert.deepEqual(JSON.parse(badLogin.body), { ok: false, error: '管理员口令错误' });

  delete process.env.ADMIN_PASSWORD;
  let unconfigured;
  try {
    unconfigured = await api('/api/admin/login', 'POST', { password: 'anything' });
  } finally {
    process.env.ADMIN_PASSWORD = adminPassword;
  }
  assert.equal(unconfigured.status, 503);
  assert.deepEqual(JSON.parse(unconfigured.body), { ok: false, error: 'ADMIN_PASSWORD 未配置' });

  const login = await api('/api/admin/login', 'POST', { password: adminPassword });
  assert.equal(login.status, 200);
  assert.equal(login.cacheControl, 'no-store');
  const admin = JSON.parse(login.body);
  assert.equal(admin.ok, true);
  assert.match(admin.token, /^[0-9a-f]{64}$/);
  assert.ok(Number.isFinite(admin.expiresAt) && admin.expiresAt - Date.now() > 23 * 3600 * 1000);
  const token = admin.token;
  assert.equal((await api('/api/admin/overview', 'GET', undefined, 'bad-token')).status, 401);

  const host = await client('后台监控房主');
  host.send('create_room', { nickname: '监控房主' });
  const { roomId } = await host.next('room_created');
  const overviewRes = await api('/api/admin/overview', 'GET', undefined, token);
  assert.equal(overviewRes.status, 200);
  const overview = JSON.parse(overviewRes.body);
  assert.equal(overview.ok, true);
  assert.equal(overview.version, '3.5.2');
  for (const key of [
    'totalUsers', 'activeToday', 'disabledUsers', 'totalMatches', 'totalWins',
    'topSmashKmh', 'activeRoomsCount', 'waitingRoomsCount', 'onlinePlayersCount',
  ]) {
    assert.equal(typeof overview.stats[key], 'number', key);
  }
  assert.ok(Array.isArray(overview.rooms));
  const room = overview.rooms.find(item => item.roomId === roomId);
  assert.ok(room, 'overview 应列出当前等待房间');
  assert.equal(room.mode, 'singles');
  assert.equal(room.playerCount, 1);
  assert.equal(room.spectators, 0);
  assert.equal(room.status, 'waiting');
  assert.ok(Number.isFinite(room.createdAt));
  host.send('leave_room');
  await host.barrier();
  await host.close();

  const name = '后台指派球员';
  const initialPassword = 'adminCreated123';
  const createdRes = await api('/api/admin/users', 'POST', {
    name, password: initialPassword, note: '研发一组',
    matches: 7, wins: 5, losses: 2, doublesWins: 3, bestSmashKmh: 318.5,
  }, token);
  assert.equal(createdRes.status, 201);
  const created = JSON.parse(createdRes.body);
  assert.equal(created.ok, true);
  const expectedUser = {
    id: created.user.id, name, note: '研发一组', disabled: false,
    matches: 7, wins: 5, losses: 2, doublesWins: 3, bestSmashKmh: 318.5,
  };
  for (const [key, value] of Object.entries(expectedUser)) {
    assert.equal(created.user[key], value, key);
  }
  assert.ok(Number.isFinite(created.user.createdAt) && Number.isFinite(created.user.lastActiveAt));
  for (const secret of ['password_hash', 'salt', 'passwordHash']) {
    assert.equal(created.user[secret], undefined);
  }
  assert.equal((await api('/api/admin/users', 'POST',
    { name: name.toUpperCase(), password: initialPassword }, token)).status, 409);

  const searchByNote = JSON.parse((await api('/api/admin/users?q=' + encodeURIComponent('研发'), 'GET', undefined, token)).body);
  assert.ok(searchByNote.users.some(user => user.id === created.user.id));
  const searchByName = JSON.parse((await api('/api/admin/users?q=' + encodeURIComponent(name), 'GET', undefined, token)).body);
  assert.ok(searchByName.users.some(user => user.id === created.user.id));
  for (const user of searchByNote.users) {
    assert.equal(user.password_hash, undefined);
    assert.equal(user.salt, undefined);
  }

  const newPassword = 'updatedPass456';
  const patchRes = await api('/api/admin/users/' + created.user.id, 'PATCH', {
    note: '研发二组', matches: 12, wins: 9, losses: 3, doublesWins: 4,
    bestSmashKmh: 340.2, password: newPassword,
  }, token);
  assert.equal(patchRes.status, 200);
  const patched = JSON.parse(patchRes.body);
  assert.equal(patched.ok, true);
  assert.equal(patched.user.note, '研发二组');
  assert.equal(patched.user.matches, 12);
  assert.equal(patched.user.wins, 9);
  assert.equal(patched.user.losses, 3);
  assert.equal(patched.user.doublesWins, 4);
  assert.equal(patched.user.bestSmashKmh, 340.2);
  assert.equal(patched.user.disabled, false);
  assert.equal(patched.user.password_hash, undefined);

  assert.equal((await api('/api/auth/login', 'POST', { name, password: initialPassword })).status, 401);
  const playerLogin = await api('/api/auth/login', 'POST', { name, password: newPassword });
  assert.equal(playerLogin.status, 200);
  const player = JSON.parse(playerLogin.body);
  assert.equal(player.player.matches, 12);
  assert.equal(player.player.wins, 9);
  assert.equal(player.player.losses, 3);
  assert.equal(player.player.doubles_wins, 4);
  assert.equal(player.player.max_smash_kmh, 340.2);

  const disabled = await api('/api/admin/users/' + created.user.id, 'PATCH', { disabled: true }, token);
  assert.equal(disabled.status, 200);
  assert.equal(JSON.parse(disabled.body).user.disabled, true);
  const blocked = await api('/api/auth/login', 'POST', { name, password: newPassword });
  assert.equal(blocked.status, 403);
  assert.deepEqual(JSON.parse(blocked.body), { ok: false, error: '账号已被管理员禁用' });
  const blockedMe = await api('/api/auth/me', 'GET', undefined, player.token);
  assert.equal(blockedMe.status, 403);
  assert.deepEqual(JSON.parse(blockedMe.body), { ok: false, error: '账号已被管理员禁用' });

  const enabled = await api('/api/admin/users/' + created.user.id, 'PATCH', { disabled: false }, token);
  assert.equal(enabled.status, 200);
  assert.equal(JSON.parse(enabled.body).user.disabled, false);
  assert.equal((await api('/api/auth/login', 'POST', { name, password: newPassword })).status, 200);
  assert.equal((await api('/api/auth/me', 'GET', undefined, player.token)).status, 401);

  const delRes = await api('/api/admin/users/' + created.user.id, 'DELETE', undefined, token);
  assert.equal(delRes.status, 200);
  assert.deepEqual(JSON.parse(delRes.body), { ok: true, deletedId: created.user.id });
  const after = JSON.parse((await api('/api/admin/users', 'GET', undefined, token)).body);
  assert.ok(!after.users.some(user => user.id === created.user.id));
  assert.equal((await api('/api/auth/login', 'POST', { name, password: newPassword })).status, 401);

  const page = await http('/admin');
  assert.equal(page.status, 200);
  assert.match(page.mime, /text\/html/);
  assert.equal(page.body, await readFile(new URL('../admin.html', import.meta.url), 'utf8'));
  assert.equal((await http('/admin/')).status, 200);
  assert.equal((await http('/admin.html')).status, 200);
  console.log('✓ 后台鉴权、运营总览、指定注册、战绩编辑、禁用/解禁、删除与 /admin 页面');
}

async function checkGameSpeedSync() {
  const [host, guest, spec, other] = await Promise.all(['速率房主', '速率客队', '速率观众', '另一房间'].map(client));
  try {
    host.send('create_room', { nickname: '房主', gameSpeed: 2.0 });
    const created = await host.next('room_created');
    assert.equal(created.gameSpeed, 1.2, '超界速率应被服务端钳制为 1.2');

    other.send('create_room', { nickname: '他房' });
    const otherCreated = await other.next('room_created');
    assert.equal(otherCreated.gameSpeed, 0.9, '未传速率默认 0.9，且不受其他房间影响');

    guest.send('join_room', { roomId: created.roomId, nickname: '客队', gameSpeed: 0.7 });
    const [hostStart, guestStart] = await Promise.all([host.next('match_start'), guest.next('match_start')]);
    await guest.next('chat_history');
    assert.equal(hostStart.gameSpeed, 1.2);
    assert.equal(guestStart.gameSpeed, 1.2, '客队入房应同步房主速率');

    spec.send('spectate_room', { roomId: created.roomId, name: '观众' });
    const specJoined = await spec.next('spectate_joined');
    await spec.next('chat_history');
    assert.equal(specJoined.gameSpeed, 1.2);
    await host.next('spectator_count');
    await guest.next('spectator_count');

    guest.send('set_game_speed', { gameSpeed: 0.7 });
    assert.equal((await guest.next('error')).code, 'HOST_ONLY');

    spec.send('set_game_speed', { gameSpeed: 0.7 });
    assert.equal((await spec.next('error')).code, 'SPECTATOR_ONLY');

    host.send('set_game_speed', { gameSpeed: 1.1 });
    for (const peer of [host, guest, spec]) {
      const msg = await peer.next('room_speed');
      assert.equal(msg.roomId, created.roomId);
      assert.equal(msg.gameSpeed, 1.1);
      assert.equal(msg.by, 'p1');
    }

    host.send('leave_room');
    other.send('leave_room');
    await Promise.all([guest.next('peer_left'), spec.next('peer_left')]);
    await Promise.all([host.barrier(), guest.barrier(), spec.barrier(), other.barrier()]);
    console.log('✓ 联机房间速率钳制、实时同步、权限校验与多房隔离');
  } finally {
    await Promise.all([host.close(), guest.close(), spec.close(), other.close()]);
  }
}

async function checkPresenceDedupAndTimeout() {
  // 1) 同一 playerId 双端登录在线人数计 1，状态取最高优先级，私聊投递到对方全部活跃连接且使用稳定 accountId
  const [tab1, tab2, sender, outsider] = await Promise.all(['双端1', '双端2', '发件人', '旁观者'].map(client));
  try {
    tab1.send('presence_hello', { name: '小明', loggedIn: true, playerId: 'uid_same' });
    const w1 = await tab1.next('presence_welcome');
    assert.equal(w1.onlineCount, 1);
    assert.ok(typeof w1.accountId === 'string' && w1.accountId.startsWith('u_'));
    await tab1.next('lobby_chat_history');
    await tab1.next('presence_state');

    tab2.send('presence_hello', { name: '小明手机', loggedIn: true, playerId: 'uid_same' });
    const w2 = await tab2.next('presence_welcome');
    assert.equal(w2.onlineCount, 1, '同一 playerId 双连接只计 1 人');
    assert.equal(w2.accountId, w1.accountId, '同一账号多端应返回稳定 accountId');
    await tab2.next('lobby_chat_history');
    await tab1.next('presence_state');
    await tab2.next('presence_state');

    tab2.send('create_room', { nickname: '小明手机' });
    await tab2.next('room_created');
    const st1 = await tab1.next('presence_state');
    await tab2.next('presence_state');
    assert.equal(st1.onlineCount, 1);
    assert.equal(st1.users[0].status, 'waiting', '同账号合并应取最高优先级状态');
    assert.equal(st1.users[0].accountId, w1.accountId);

    const adminLogin = JSON.parse((await api('/api/admin/login', 'POST', { password: process.env.ADMIN_PASSWORD })).body);
    const overview = JSON.parse((await api('/api/admin/overview', 'GET', undefined, adminLogin.token)).body);
    assert.equal(overview.stats.onlinePlayersCount, 1, '后台在线人数应与去重统计一致');

    sender.send('presence_hello', { name: '小红', loggedIn: false });
    await sender.next('presence_welcome');
    await sender.next('lobby_chat_history');
    for (const peer of [tab1, tab2, sender]) await peer.next('presence_state');

    outsider.send('presence_hello', { name: '第三方', loggedIn: false });
    await outsider.next('presence_welcome');
    await outsider.next('lobby_chat_history');
    for (const peer of [tab1, tab2, sender, outsider]) await peer.next('presence_state');

    // 让 tab1 晚于 tab2 发心跳，合并后的 clientId 会切换到 tab1，但 accountId 保持不变
    await delay(20);
    tab1.send('ping', { t: 99 });
    await tab1.next('pong');
    const afterHb = JSON.parse((await http('/api/presence')).body);
    const mergedUser = afterHb.users.find(u => u.accountId === w1.accountId);
    assert.ok(mergedUser, '心跳切换后 accountId 仍稳定存在');
    assert.equal(mergedUser.clientId, w1.clientId);

    // 使用稳定 accountId 发送私聊，双端均收到且不泄露给第三方
    sender.send('dm_chat', { toClientId: w1.accountId, text: '双端都能收到吗' });
    const sent = await sender.next('dm_chat');
    assert.equal(sent.toAccountId, w1.accountId);
    assert.deepEqual(await tab1.next('dm_chat'), sent);
    assert.deepEqual(await tab2.next('dm_chat'), sent);
    await delay(60);
    await outsider.barrier();

    // 断开 tab2 后仍可用同一 accountId 持续发送给 tab1
    tab2.send('leave_room');
    for (const peer of [tab1, tab2, sender, outsider]) await peer.next('presence_state');
    await tab2.close();
    for (const peer of [tab1, sender, outsider]) await peer.next('presence_state');
    await delay(730);
    sender.send('dm_chat', { toClientId: w1.accountId, text: '单端还在吗' });
    const sent2 = await sender.next('dm_chat');
    assert.deepEqual(await tab1.next('dm_chat'), sent2);
    await delay(60);
    await outsider.barrier();
    console.log('✓ 同一 playerId 双连接去重为 1、稳定 accountId、心跳切换后多端私聊不掉线且不泄露给第三方');
  } finally {
    await Promise.all([tab1, tab2, sender, outsider].filter(p => sockets.has(p.ws)).map(p => p.close()));
  }

  // 2) 心跳超时剔除僵尸连接
  const dir = await mkdtemp(join(tmpdir(), 'shuttle-blade-hb-'));
  const hbGame = createGameServer({
    presenceTimeoutMs: 220,
    playersDbPath: join(dir, 'players_db.json'),
  });
  let hbOrigin, hbCreateConnection;
  try {
    try {
      const { port } = await hbGame.start(0, '127.0.0.1');
      hbOrigin = 'http://127.0.0.1:' + port;
    } catch (error) {
      if (error.code !== 'EPERM' || error.syscall !== 'listen') throw error;
      hbOrigin = 'http://localhost';
      hbCreateConnection = () => {
        const pipe = () => new Transform({ transform(chunk, _e, done) { setImmediate(done, null, chunk); } });
        const toClient = pipe(), toServer = pipe();
        hbGame.server.emit('connection', Duplex.from({ readable: toServer, writable: toClient }));
        return Duplex.from({ readable: toClient, writable: toServer });
      };
    }
    const hbGetPresence = () => new Promise((resolve, reject) => {
      const req = request(hbOrigin, { path: '/api/presence', method: 'GET', createConnection: hbCreateConnection }, res => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => resolve(JSON.parse(body)));
      });
      req.on('error', reject);
      req.end();
    });
    const ws = new WebSocket(hbOrigin.replace('http:', 'ws:') + '/ws', { createConnection: hbCreateConnection });
    await within(once(ws, 'open'), '心跳测试连接');
    const msgs = on(ws, 'message');
    ws.send(JSON.stringify({ type: 'presence_hello', name: '僵尸测试', loggedIn: false }));
    await within(msgs.next(), 'presence_welcome');
    assert.equal((await hbGetPresence()).onlineCount, 1);

    await delay(140);
    ws.send(JSON.stringify({ type: 'ping', t: 1 }));
    await delay(140);
    assert.equal((await hbGetPresence()).onlineCount, 1, '有心跳时保持在线');

    await delay(300);
    assert.equal((await hbGetPresence()).onlineCount, 0, '超过心跳超时后不再计入在线人数');
    ws.terminate();
    console.log('✓ 心跳超时剔除僵尸连接不再计入在线人数');
  } finally {
    await hbGame.close();
    await rm(dir, { recursive: true, force: true });
  }
}

try {
  await startServer();
  await checkPresence();
  await checkHttp();
  await checkAuthAndStats();
  await checkAdmin();
  await checkGameSpeedSync();
  await checkPresenceDedupAndTimeout();
  const [a, b, c] = await Promise.all(['A', 'B', 'C'].map(client));
  await checkRoom(a, b, c);
  await checkSpectators(a, b, c);
  await checkSpectatorLimit(a, b, c);
  await checkWaitingReconnect();
  await checkReconnect(a, c);
  await checkQueue(a, b, c);
  await checkNet(a);
  await checkDoubles();
  await checkChat();
  await Promise.all([a.close(), c.close()]);
} finally {
  for (const ws of sockets) ws.terminate();
  await within(game.close(), '关闭服务');
  await rm(testDbDir, { recursive: true, force: true });
}
assert.deepEqual(game.getStats(), { connections: 0, rooms: 0, waiting: 0 });
assert.equal(game.server.listening, false);
console.log('✓ 所有连接与服务已关闭，联机测试全部通过');
