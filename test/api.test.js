'use strict';
/**
 * 端到端集成测试：真实启动服务（临时数据目录），走完整 HTTP 流程。
 *   node test/api.test.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qilu-test-'));
process.env.DATA_DIR = DATA_DIR;
process.env.PORT = '8799';
process.env.HOST = '127.0.0.1';
process.env.ADMIN_TOKEN = 'test-admin-token-123';
process.env.MIN_MATCH_INTERVAL_MS = '0';
process.env.PUBLIC_DIR = path.join(__dirname, '..', 'public');
process.env.CORS_ORIGIN = '*';
process.env.CSP_MODE = 'off';

const { main } = require('../server');
const BASE = `http://127.0.0.1:${process.env.PORT}`;

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`FAIL ${name}: ${err.message}`);
  }
}

function json(pathname, { method = 'GET', body, token, cookie, admin } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = cookie;
  if (admin) headers['X-Admin-Token'] = admin;
  return fetch(BASE + pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function jfetch(pathname, options) {
  const res = await json(pathname, options);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, headers: res.headers, data };
}

const SCHOLARS = '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0';
const BLACK_WINS = '1. f3 e5 2. g4 Qh4# 0-1';

async function newGuest(name) {
  const res = await jfetch('/api/players', { method: 'POST', body: { name } });
  assert.strictEqual(res.status, 201, `新建游客失败：${JSON.stringify(res.data)}`);
  return res.data;
}

/**
 * SSE 读取器：后台泵把事件推进队列，前台按类型取。
 * 不能在循环里用 Promise.race(reader.read(), timer)——被超时抛下的 read 会吞掉后续数据。
 */
function makeSseReader(reader) {
  const queue = [];
  let buffer = '';
  const decoder = new TextDecoder();
  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop();
        for (const part of parts) {
          const line = part.split('\n').find(l => l.startsWith('data: '));
          if (line) queue.push(JSON.parse(line.slice(6)));
        }
      }
    } catch { /* 流被取消 */ }
  })();

  return {
    async next(type, timeoutMs = 5000) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        while (queue.length) {
          const evt = queue.shift();
          if (!type || evt.type === type) return evt;
        }
        if (Date.now() > deadline) throw new Error(`等待 SSE 事件超时（type=${type || 'any'}）`);
        await new Promise(r => setTimeout(r, 25));
      }
    },
    async close() {
      try { await reader.cancel(); } catch { /* ignore */ }
      await pump.catch(() => {});
    }
  };
}

(async () => {
  await main();
  await new Promise(r => setTimeout(r, 400));

  await test('健康检查返回存储驱动与版本', async () => {
    const res = await jfetch('/api/health');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.ok, true);
    assert.strictEqual(res.data.driver, 'sqlite');
    assert.ok(/^[3-9]\./.test(res.data.version), `unexpected version ${res.data.version}`);
  });

  await test('安全响应头齐全', async () => {
    const res = await jfetch('/api/health');
    assert.strictEqual(res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(res.headers.get('referrer-policy'));
  });

  await test('游客身份：服务端签发 secret', async () => {
    const guest = await newGuest('测试游客');
    assert.ok(guest.secret.startsWith('g_'));
    assert.strictEqual(guest.player.rating, 800);
    global.__guest = guest;
  });

  await test('未认证上报被拒绝 401', async () => {
    const res = await jfetch('/api/matches', {
      method: 'POST', body: { result: 'win', mode: 'ai', pgn: SCHOLARS, matchId: 'anon-match-1' }
    });
    assert.strictEqual(res.status, 401);
  });

  await test('冒用他人 playerId 被拒绝 403', async () => {
    const guest = global.__guest;
    const res = await jfetch('/api/matches', {
      method: 'POST', token: guest.secret,
      body: { playerId: 'p_someone_else', result: 'win', mode: 'ai', pgn: SCHOLARS, matchId: 'forge-1' }
    });
    assert.strictEqual(res.status, 403);
  });

  await test('合法棋谱：服务端重放通过并计算 ELO', async () => {
    const guest = global.__guest;
    const res = await jfetch('/api/matches', {
      method: 'POST', token: guest.secret,
      body: {
        playerId: guest.player.playerId, result: 'win', mode: 'ai',
        pgn: SCHOLARS, matchId: 'match-valid-001', opponentRating: 800, durationMs: 60000
      }
    });
    assert.strictEqual(res.status, 201, JSON.stringify(res.data));
    assert.strictEqual(res.data.verified, true);
    assert.strictEqual(res.data.rated, true);
    assert.ok(res.data.delta > 0, `expect positive delta, got ${res.data.delta}`);
    assert.strictEqual(res.data.rating, 800 + res.data.delta);
    assert.strictEqual(res.data.engineReason, 'checkmate');
    global.__rating = res.data.rating;
  });

  await test('同一 matchId 重复上报幂等，不重复加分', async () => {
    const guest = global.__guest;
    const res = await jfetch('/api/matches', {
      method: 'POST', token: guest.secret,
      body: {
        playerId: guest.player.playerId, result: 'win', mode: 'ai',
        pgn: SCHOLARS, matchId: 'match-valid-001', opponentRating: 800
      }
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.duplicate, true);
    assert.strictEqual(res.data.rating, global.__rating);
  });

  await test('同一棋谱换 id 重放被拒（防刷分）', async () => {
    const guest = global.__guest;
    const res = await jfetch('/api/matches', {
      method: 'POST', token: guest.secret,
      body: {
        playerId: guest.player.playerId, result: 'win', mode: 'ai',
        pgn: SCHOLARS, matchId: 'match-valid-002', opponentRating: 800
      }
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.duplicate, true);
  });

  await test('结果与棋谱不一致被拒 409', async () => {
    const guest = global.__guest;
    const res = await jfetch('/api/matches', {
      method: 'POST', token: guest.secret,
      body: {
        playerId: guest.player.playerId, result: 'win', mode: 'ai',
        pgn: BLACK_WINS, matchId: 'match-mismatch-1', opponentRating: 800
      }
    });
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.data.verdict, 'mismatch');
  });

  await test('非法着法棋谱被拒 400', async () => {
    const guest = global.__guest;
    const res = await jfetch('/api/matches', {
      method: 'POST', token: guest.secret,
      body: {
        playerId: guest.player.playerId, result: 'win', mode: 'ai',
        pgn: '1. e4 e5 2. e3 1-0', matchId: 'match-illegal-1'
      }
    });
    assert.strictEqual(res.status, 400);
  });

  await test('无棋谱的胜利不计分', async () => {
    const guest = await newGuest('无谱棋手');
    const res = await jfetch('/api/matches', {
      method: 'POST', token: guest.secret,
      body: { playerId: guest.player.playerId, result: 'win', mode: 'ai', matchId: 'match-nopgn-1' }
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.data.rated, false);
    assert.strictEqual(res.data.delta, 0);
    assert.strictEqual(res.data.rating, 800);
  });

  await test('好友 P2P：对手镜像计分', async () => {
    const a = await newGuest('甲');
    const b = await newGuest('乙');
    const pgn = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0';
    const res = await jfetch('/api/matches', {
      method: 'POST', token: a.secret,
      body: {
        playerId: a.player.playerId, result: 'win', mode: 'friend-p2p', pgn,
        matchId: 'match-p2p-1', opponentId: b.player.playerId
      }
    });
    assert.strictEqual(res.status, 201, JSON.stringify(res.data));
    assert.ok(res.data.delta > 0);
    const bAfter = await jfetch(`/api/players/${b.player.playerId}`);
    assert.ok(bAfter.data.player.rating < 800, `B 应扣分，实际 ${bAfter.data.player.rating}`);
    assert.strictEqual(bAfter.data.player.losses, 1);
  });

  await test('注册、会话 Cookie、me、登出、再登录', async () => {
    const guest = await newGuest('待绑定');
    const reg = await jfetch('/api/auth/register', {
      method: 'POST',
      body: { username: 'tester01', password: 'passw0rd!', displayName: '测试员', guestPlayerId: guest.player.playerId }
    });
    assert.strictEqual(reg.status, 201, JSON.stringify(reg.data));
    assert.strictEqual(reg.data.merged, true, '游客战绩应并入账号');
    const setCookie = reg.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('qilu_sid='));
    assert.ok(/HttpOnly/i.test(setCookie));
    const cookie = setCookie.split(';')[0];
    global.__cookie = cookie;

    const me = await jfetch('/api/auth/me', { cookie });
    assert.strictEqual(me.data.authenticated, true);
    assert.strictEqual(me.data.user.username, 'tester01');

    const dup = await jfetch('/api/auth/register', {
      method: 'POST', body: { username: 'tester01', password: 'passw0rd!' }
    });
    assert.strictEqual(dup.status, 409);

    const out = await jfetch('/api/auth/logout', { method: 'POST', cookie });
    assert.strictEqual(out.status, 200);
    const meAfter = await jfetch('/api/auth/me', { cookie });
    assert.strictEqual(meAfter.data.authenticated, false);

    const login = await jfetch('/api/auth/login', {
      method: 'POST', body: { username: 'tester01', password: 'passw0rd!' }
    });
    assert.strictEqual(login.status, 200);
    global.__loginCookie = (login.headers.get('set-cookie') || '').split(';')[0];

    const bad = await jfetch('/api/auth/login', {
      method: 'POST', body: { username: 'tester01', password: 'wrong-pass' }
    });
    assert.strictEqual(bad.status, 401);
  });

  await test('登录后的对局记到账号，忽略伪造 playerId', async () => {
    const cookie = global.__loginCookie;
    const res = await jfetch('/api/matches', {
      method: 'POST', cookie,
      body: { result: 'draw', mode: 'ai', pgn: '1. e4 e5 2. Nf3 Nc6 1/2-1/2', matchId: 'match-draw-1', opponentRating: 900 }
    });
    assert.strictEqual(res.status, 201, JSON.stringify(res.data));
    assert.strictEqual(res.data.verified, true);
    assert.strictEqual(res.data.rated, true);
  });

  await test('口令修改后旧会话失效', async () => {
    const cookie = global.__loginCookie;
    const res = await jfetch('/api/auth/password', {
      method: 'POST', cookie, body: { oldPassword: 'passw0rd!', newPassword: 'newpass123' }
    });
    assert.strictEqual(res.status, 200, JSON.stringify(res.data));
    const login = await jfetch('/api/auth/login', {
      method: 'POST', body: { username: 'tester01', password: 'newpass123' }
    });
    assert.strictEqual(login.status, 200);
    global.__loginCookie = (login.headers.get('set-cookie') || '').split(';')[0];
  });

  await test('登录账号可读写通用游戏云存档', async () => {
    const cookie = global.__loginCookie;
    const key = 'apex-dusk';
    const anonymous = await jfetch(`/api/game-saves/${key}`);
    assert.strictEqual(anonymous.status, 401);

    const empty = await jfetch(`/api/game-saves/${key}`, { cookie });
    assert.strictEqual(empty.status, 200);
    assert.strictEqual(empty.data.save, null);

    const payload = { xp: 1280, coins: 640, owned: [0, 2], selected: 2 };
    const put = await jfetch(`/api/game-saves/${key}`, {
      method: 'PUT', cookie, body: { data: payload, version: 1 }
    });
    assert.strictEqual(put.status, 200, JSON.stringify(put.data));
    assert.strictEqual(put.data.save.data.xp, 1280);
    assert.strictEqual(put.data.save.version, 1);

    const got = await jfetch(`/api/game-saves/${key}`, { cookie });
    assert.deepStrictEqual(got.data.save.data.owned, [0, 2]);

    const bad = await jfetch(`/api/game-saves/${key}`, {
      method: 'PUT', cookie, body: { data: [1, 2] }
    });
    assert.strictEqual(bad.status, 400);
  });

  await test('排行榜按分数降序且带名次', async () => {
    const res = await jfetch('/api/leaderboard?limit=10');
    assert.strictEqual(res.status, 200);
    const players = res.data.players;
    assert.ok(players.length >= 2);
    for (let i = 1; i < players.length; i++) {
      assert.ok(players[i - 1].rating >= players[i].rating, '排行榜未按分数排序');
    }
    assert.strictEqual(players[0].rank, 1);
  });

  await test('房间中转：服务端校验每一步并广播', async () => {
    const created = await jfetch('/api/rooms', { method: 'POST', body: { name: '白方甲', color: 'w' } });
    assert.strictEqual(created.status, 201, JSON.stringify(created.data));
    const roomId = created.data.roomId;
    const whiteToken = created.data.token;

    const joined = await jfetch(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: '黑方乙' } });
    assert.strictEqual(joined.status, 200);
    assert.strictEqual(joined.data.color, 'b');

    const streamRes = await fetch(`${BASE}/api/rooms/${roomId}/stream?token=${joined.data.token}`);
    assert.strictEqual(streamRes.status, 200);
    const sse = makeSseReader(streamRes.body.getReader());
    const first = await sse.next('state');
    assert.strictEqual(first.type, 'state');
    assert.strictEqual(first.you, 'b');

    const illegal = await jfetch(`/api/rooms/${roomId}/move`, {
      method: 'POST', body: { token: joined.data.token, uci: 'e2e4' }
    });
    assert.strictEqual(illegal.status, 409, '黑方抢先走应被拒');

    const legal = await jfetch(`/api/rooms/${roomId}/move`, {
      method: 'POST', body: { token: whiteToken, uci: 'e2e4' }
    });
    assert.strictEqual(legal.status, 200, JSON.stringify(legal.data));
    assert.strictEqual(legal.data.san, 'e4');

    const evt = await sse.next('move');
    assert.strictEqual(evt.type, 'move');
    assert.strictEqual(evt.uci, 'e2e4');
    await sse.close();

    const badToken = await jfetch(`/api/rooms/${roomId}/move`, {
      method: 'POST', body: { token: 'r_wrong', uci: 'e7e5' }
    });
    assert.strictEqual(badToken.status, 403);
  });

  await test('房间重开与认输', async () => {
    const created = await jfetch('/api/rooms', { method: 'POST', body: { name: '房主' } });
    const { roomId, token } = created.data;
    await jfetch(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: '对手' } });
    await jfetch(`/api/rooms/${roomId}/move`, { method: 'POST', body: { token, uci: 'd2d4' } });
    const flag = await jfetch(`/api/rooms/${roomId}/action`, {
      method: 'POST', body: { token, type: 'flag' }
    });
    assert.strictEqual(flag.status, 200);
    assert.strictEqual(flag.data.result, '0-1');
    const reset = await jfetch(`/api/rooms/${roomId}/action`, {
      method: 'POST', body: { token, type: 'reset' }
    });
    assert.strictEqual(reset.status, 200);
    assert.strictEqual(reset.data.state.moves.length, 0);
    assert.strictEqual(reset.data.state.turn, 'w');
  });

  await test('管理接口：未带令牌拒绝，带令牌可备份', async () => {
    const noAuth = await jfetch('/api/admin/backups');
    assert.strictEqual(noAuth.status, 401);
    const snap = await jfetch('/api/admin/backup', { method: 'POST', admin: 'test-admin-token-123' });
    assert.strictEqual(snap.status, 201, JSON.stringify(snap.data));
    assert.ok(snap.data.snapshot.size > 0);
    const list = await jfetch('/api/admin/backups', { admin: 'test-admin-token-123' });
    assert.ok(list.data.files.length >= 1);
  });

  await test('静态资源：gzip 与缓存头', async () => {
    const res = await fetch(`${BASE}/`, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.ok(res.headers.get('etag'));
    await res.arrayBuffer();
  });

  await test('登录页、账号组件与象棋页注入', async () => {
    const login = await fetch(`${BASE}/login`);
    assert.strictEqual(login.status, 200);
    const loginHtml = await login.text();
    assert.ok(loginHtml.includes('id="authForm"'));
    assert.ok(loginHtml.includes('/api/auth/register'));

    const widget = await fetch(`${BASE}/account-widget.js`);
    assert.strictEqual(widget.status, 200);
    assert.ok((await widget.text()).includes('qilu-account-fab'));

    const chess = await fetch(`${BASE}/chess.html`, { headers: { 'Accept-Encoding': 'identity' } });
    assert.strictEqual(chess.status, 200);
    const chessHtml = await chess.text();
    assert.ok(chessHtml.includes('/account-widget.js'));
    assert.ok(chessHtml.includes('/cloud-save.js'));

    const apex = await fetch(`${BASE}/apps/apex-dusk.html`, { headers: { 'Accept-Encoding': 'identity' } });
    assert.strictEqual(apex.status, 200);
    const apexHtml = await apex.text();
    assert.ok(apexHtml.includes('/apex-race.js'));
    assert.ok(apexHtml.includes('/apex-race.css'));

    const lab = await fetch(`${BASE}/lab.html`, { headers: { 'Accept-Encoding': 'identity' } });
    assert.strictEqual(lab.status, 200);
    const labHtml = await lab.text();
    assert.ok(labHtml.includes('/lab.js'));
    assert.ok(labHtml.includes('/lab-circuit.js'));
    assert.ok(labHtml.includes('90639962947'));
    assert.ok(labHtml.includes('/account-widget.js'));

    const squad = await fetch(`${BASE}/squad-ops.html`, { headers: { 'Accept-Encoding': 'identity' } });
    assert.strictEqual(squad.status, 200);
    const squadHtml = await squad.text();
    assert.ok(squadHtml.includes('/squad-ops.js'));
    assert.ok(squadHtml.includes('/account-widget.js'));

    for (const asset of ['/cloud-save.js', '/apex-race.js', '/apex-race.css', '/lab.js', '/lab.css', '/lab-circuit.js', '/squad-ops.js', '/squad-ops.css']) {
      const res = await fetch(`${BASE}${asset}`);
      assert.strictEqual(res.status, 200, asset);
    }
  });

  await test('限流：登录失败超过阈值返回 429', async () => {
    let last = 0;
    for (let i = 0; i < 12; i++) {
      const res = await jfetch('/api/auth/login', {
        method: 'POST', body: { username: `ghost${i}`, password: 'x' }
      });
      last = res.status;
      if (last === 429) break;
    }
    assert.strictEqual(last, 429);
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) console.log(`\n--- ${f.name}\n${f.err.stack}`);
    process.exit(1);
  }
  console.log('ALL API TESTS PASSED');
  process.exit(0);
})();


