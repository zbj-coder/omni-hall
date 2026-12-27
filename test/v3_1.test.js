'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LabSim = require('../public/lab-sim.js');
const SaveMerge = require('../public/save-merge.js');
const { FpsHub } = require('../lib/fps-hub.js');
const { buildRewardClaimId } = require('../lib/economy.js');

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.error(`FAIL ${name}: ${err.stack || err.message}`);
  }
}
const wait = ms => new Promise(r => setTimeout(r, ms));

async function pureTests() {
  await test('液路网络转移保持体积与溶质守恒', () => {
    const net = LabSim.createNetwork();
    const a = LabSim.addNode(net, LabSim.createVessel({ id: 'a', capacityMl: 100 }), 'a');
    const b = LabSim.addNode(net, LabSim.createVessel({ id: 'b', capacityMl: 100 }), 'b');
    LabSim.addDose(a, 'hcl', 2);
    LabSim.connectPipe(net, 'a', 'b', 'fluid');
    const before = LabSim.networkTotals(net);
    const result = LabSim.transferLiquid(net, 'a', 'b', { fraction: 0.5 });
    assert.ok(result.ok, result.error);
    const after = LabSim.networkTotals(net);
    assert.ok(Math.abs(LabSim.conservationDelta(before, after).liquidMl) < 1e-8);
    assert.ok(Math.abs(LabSim.conservationDelta(before, after).speciesDelta.hcl || 0) < 1e-8);
    assert.ok(b.liquidMl > 0 && a.liquidMl > 0);
  });

  await test('气路网络可把气囊气体导入另一容器且总量守恒', () => {
    const net = LabSim.createNetwork();
    const source = LabSim.addNode(net, LabSim.createVessel({ id: 'gen', capacityMl: 500 }), 'gen');
    const receiver = LabSim.addNode(net, LabSim.createVessel({ id: 'lime', capacityMl: 500 }), 'lime');
    LabSim.connectBag(source, true);
    LabSim.addDose(source, 'hcl', 2);
    LabSim.addDose(source, 'caco3', 1);
    LabSim.react(source);
    LabSim.addDose(receiver, 'limewater', 2);
    LabSim.connectPipe(net, 'gen', 'lime', 'gas');

    const before = LabSim.networkTotals(net);
    assert.ok(before.gasMl > 100, `gas=${before.gasMl}`);
    const moved = LabSim.transferGas(net, 'gen', 'lime');
    assert.ok(moved.ok, moved.error);
    const after = LabSim.networkTotals(net);
    const delta = LabSim.conservationDelta(before, after);
    assert.ok(Math.abs(delta.gasMl) < 1e-6, `gas delta=${delta.gasMl}`);
    assert.ok(Math.abs(delta.gasDelta.co2 || 0) < 1e-6);
    assert.ok(receiver.gasMl > 50);
  });

  await test('关闭阀门后不能沿管路转移', () => {
    const net = LabSim.createNetwork();
    LabSim.addNode(net, LabSim.createVessel({ id: 'a' }), 'a');
    LabSim.addNode(net, LabSim.createVessel({ id: 'b' }), 'b');
    LabSim.addDose(net.nodes.a, 'water', 1);
    const edge = LabSim.connectPipe(net, 'a', 'b', 'fluid').edge;
    LabSim.setValve(net, edge.id, false);
    const result = LabSim.transferLiquid(net, 'a', 'b');
    assert.strictEqual(result.ok, false);
  });

  await test('存档字段合并支持逐字段选择和智能合并', () => {
    const local = { coins: 2, profile: { name: 'A', level: 3 }, unchanged: 1 };
    const server = { coins: 9, profile: { name: 'B', level: 3 }, extra: true };
    const merged = SaveMerge.mergeData(local, server, {
      coins: 'local',
      'profile.name': 'server'
    }).merged;
    assert.strictEqual(merged.coins, 2);
    assert.strictEqual(merged.profile.name, 'B');
    assert.strictEqual(merged.profile.level, 3);
    assert.strictEqual(merged.unchanged, 1);
    assert.strictEqual(merged.extra, true);

    const auto = SaveMerge.autoMerge(local, server, {
      localUpdatedAt: '2026-12-27T13:00:00Z',
      serverUpdatedAt: '2026-12-27T12:00:00Z'
    });
    assert.strictEqual(auto.merged.coins, 2);
    assert.ok(auto.unresolved.length === 0);
  });

  await test('FPS 权威房间校验移动、射速和命中', async () => {
    const hub = new FpsHub();
    const created = hub.createRoom({ hostId: 'a', name: 'A', mode: 'tdm' });
    const code = created.code;
    hub.join(code, { playerId: 'b', name: 'B' });
    hub.start(code, 'a');
    const room = hub.getRoom(code);

    const moved = hub.input(code, 'a', { x: 18, z: 10, vx: 0, vz: 1, yaw: Math.PI / 2, dt: 0.05, seq: 1 });
    assert.ok(moved.accepted);
    assert.ok(moved.player.z > 10);

    const speedCheat = hub.input(code, 'a', { x: 18, z: 11, vx: 0, vz: 1, speed: 999, dt: 0.016, seq: 99 });
    assert.ok(speedCheat.accepted);
    assert.ok(room.players.get('a').strikes >= 1);

    // B 在 A 正前方远处；服务端按坐标和朝向计算命中，忽略客户端自报伤害。
    hub.input(code, 'b', { x: 18, z: 80, yaw: Math.PI, seq: 1, dt: 0.016 });
    let kills = 0;
    for (let i = 0; i < 5; i++) {
      const shot = hub.shot(code, 'a', { yaw: Math.PI / 2, clientDamage: 999 });
      if (shot.killed) kills++;
      if (shot.killed || shot.matchStatus === 'finished') break;
      await wait(120);
    }
    assert.ok(kills >= 1, '应至少完成一次击杀');
    assert.strictEqual(room.players.get('a').kills, 1);
  });

  await test('奖励幂等键按用户/日期/对局生成', () => {
    const day = new Date('2026-12-27T12:00:00Z');
    assert.match(buildRewardClaimId('daily-login', { userId: 'u1', date: day }), /^eco:daily-login:u1:2026-12-27$/);
    assert.match(buildRewardClaimId('fps-match-win', { userId: 'u1', matchId: 'm1' }), /m1$/);
    assert.strictEqual(buildRewardClaimId('fps-match-win', { userId: 'u1' }), null);
    assert.match(
      buildRewardClaimId('course-complete', { userId: 'u1', courseId: 'xiangqi-1-1' }),
      /course:xiangqi-1-1$/
    );
    assert.notStrictEqual(
      buildRewardClaimId('course-complete', { userId: 'u1', courseId: 'a' }),
      buildRewardClaimId('course-complete', { userId: 'u1', courseId: 'b' })
    );
  });

  await test('v3.4 FPS 使用朝向相对移动、子步碰撞和枪口世界坐标', () => {
    const ops = fs.readFileSync(path.join(__dirname, '..', 'public', 'squad-ops.js'), 'utf8');
    const renderer = fs.readFileSync(path.join(__dirname, '..', 'public', 'squad-3d.js'), 'utf8');
    assert.ok(ops.includes('Math.cos(p.angle) * f - Math.sin(p.angle) * s'));
    assert.ok(ops.includes('moveEntity(p, dx, dy)'));
    assert.ok(ops.includes('target.hitRadius'));
    assert.ok(ops.includes('getMuzzleWorld'));
    assert.ok(renderer.includes('function getMuzzleWorld'));
    assert.ok(renderer.includes('tr.h1'));
  });

  await test('v3.5 FPS 横移不重新追踪鼠标朝向，并提供全屏战斗布局', () => {
    const ops = fs.readFileSync(path.join(__dirname, '..', 'public', 'squad-ops.js'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'squad-ops.css'), 'utf8');
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'squad-ops.html'), 'utf8');
    assert.ok(!ops.includes('Math.atan2(mouse.y - p.y, mouse.x - p.x)'));
    assert.ok(ops.includes("document.body.classList.add('battle-immersive')"));
    assert.ok(css.includes('body.battle-immersive #battle'));
    assert.ok(html.includes('id="canvasFsBtn"'));
  });

  await test('v3.5 主页突出 14 岁、2 年并提供分页导航', () => {
    const home = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const homeJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'home-v35.js'), 'utf8');
    const homeCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'home-v35.css'), 'utf8');
    assert.ok(home.includes('14 岁写下第一行代码'));
    assert.ok(home.includes('两年'));
    assert.ok(home.includes('id="creator-story"'));
    assert.ok(home.includes('/home-v35.css?v=3.6.1'));
    assert.ok(home.includes('/home-v35.js?v=3.6.1'));
    assert.ok(homeJs.includes('sectionDock'));
    assert.ok(homeCss.includes('.creator-story'));
  });

  await test('v3.4 实验室点击器材生成可操作的 2D 器材卡', () => {
    const lab = fs.readFileSync(path.join(__dirname, '..', 'public', 'lab.js'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'lab.css'), 'utf8');
    assert.ok(lab.includes('bench-2d'));
    assert.ok(lab.includes('apparatusInteraction(name)'));
    assert.ok(lab.includes("chip.querySelector('.chip-use')"));
    assert.ok(css.includes('.bench-2d-art svg'));
  });

  await test('v3.4 云存档支持导出、导入和同步状态 API', () => {
    const cloud = fs.readFileSync(path.join(__dirname, '..', 'public', 'cloud-save.js'), 'utf8');
    for (const token of ['async function exportAll', 'async function importAll', 'function getSyncState', 'downloadExport']) {
      assert.ok(cloud.includes(token), token);
    }
    const manager = fs.readFileSync(path.join(__dirname, '..', 'public', 'save-manager.js'), 'utf8');
    assert.ok(manager.includes('qiluSaveFab'));
    assert.ok(manager.includes('importAll'));
  });
}

async function httpTests() {
  let base = process.env.BASE_URL || '';
  if (!base) {
    const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qilu-v31-test-'));
    process.env.DATA_DIR = DATA_DIR;
    process.env.PORT = '8811';
    process.env.HOST = '127.0.0.1';
    process.env.ADMIN_TOKEN = 'v31-admin';
    process.env.CSP_MODE = 'off';
    process.env.PUBLIC_DIR = path.join(__dirname, '..', 'public');

    const { main } = require('../server.js');
    await main();
    await wait(450);
    base = 'http://127.0.0.1:8811';
  }

  async function api(url, options = {}) {
    const res = await fetch(base + url, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }
    return { status: res.status, headers: res.headers, data };
  }

  let cookie = '';
  await test('v3.1 健康检查包含 FPS 房间状态', async () => {
    const h = await api('/api/health');
    assert.strictEqual(h.status, 200);
    assert.strictEqual(h.data.version, '3.6.1');
    assert.ok(h.data.fps);
  });

  await test('注册并初始化钱包', async () => {
    const reg = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username: `v31${Date.now()}`, password: 'passw0rd!', displayName: 'V31' })
    });
    assert.strictEqual(reg.status, 201, JSON.stringify(reg.data));
    cookie = reg.headers.get('set-cookie');
    const wallet = await api('/api/economy/wallet', { headers: { Cookie: cookie } });
    assert.strictEqual(wallet.status, 200);
    assert.strictEqual(wallet.data.wallet.coins, 0);
  });

  await test('每日奖励服务端记账且重复请求幂等', async () => {
    const first = await api('/api/economy/claim', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ source: 'daily-login' })
    });
    assert.strictEqual(first.status, 201, JSON.stringify(first.data));
    assert.strictEqual(first.data.wallet.coins, 100);
    const second = await api('/api/economy/claim', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ source: 'daily-login' })
    });
    assert.strictEqual(second.status, 200);
    assert.strictEqual(second.data.duplicate, true);
    assert.strictEqual(second.data.wallet.coins, 100);
  });

  await test('课程奖励按 courseId 幂等发放', async () => {
    const payload = { source: 'course-complete', courseId: `course-${Date.now()}-1` };
    const first = await api('/api/economy/claim', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify(payload)
    });
    assert.strictEqual(first.status, 201, JSON.stringify(first.data));
    assert.strictEqual(first.data.wallet.coins, 140);
    const second = await api('/api/economy/claim', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify(payload)
    });
    assert.strictEqual(second.status, 200);
    assert.strictEqual(second.data.duplicate, true);
    assert.strictEqual(second.data.wallet.coins, 140);

    const invalid = await api('/api/economy/claim', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ source: 'course-complete' })
    });
    assert.strictEqual(invalid.status, 400);
  });

  await test('余额不足时购买被拒绝且不产生负数', async () => {
    const buy = await api('/api/economy/purchase', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ itemId: 'fps-skin-ember', purchaseId: `buy-test-${Date.now()}` })
    });
    assert.strictEqual(buy.status, 409);
    assert.strictEqual(buy.data.code, 'WALLET_TX_REJECTED');
    const wallet = await api('/api/economy/wallet', { headers: { Cookie: cookie } });
    assert.strictEqual(wallet.data.wallet.coins, 140);
  });

  let roomCode = '';
  let matchId = '';
  await test('FPS 权威房间创建、开局、结算并发放胜利奖励', async () => {
    const created = await api('/api/fps/rooms', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ mode: 'tdm', name: 'Host' })
    });
    assert.strictEqual(created.status, 201, JSON.stringify(created.data));
    roomCode = created.data.room.code;
    const hostId = created.data.room.hostId;

    const join = await api(`/api/fps/rooms/${roomCode}/join`, {
      method: 'POST',
      body: JSON.stringify({ playerId: 'guest-b-001', name: 'GuestB' })
    });
    assert.strictEqual(join.status, 200);

    const start = await api(`/api/fps/rooms/${roomCode}/start`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ playerId: hostId })
    });
    assert.strictEqual(start.status, 200);
    assert.strictEqual(start.data.room.status, 'running');

    const input = await api(`/api/fps/rooms/${roomCode}/input`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ seq: 1, dt: 0.05, vx: 0, vz: 1, yaw: Math.PI / 2 })
    });
    assert.strictEqual(input.status, 200);
    assert.ok(input.data.room.players.find(p => p.playerId === hostId).z > 10);

    const finish = await api(`/api/fps/rooms/${roomCode}/finish`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ playerId: hostId, reason: 'test' })
    });
    assert.strictEqual(finish.status, 200);
    assert.strictEqual(finish.data.room.status, 'finished');
    matchId = finish.data.room.matchId;

    const claim = await api('/api/economy/claim', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ source: 'fps-match-win', matchId })
    });
    assert.strictEqual(claim.status, 201, JSON.stringify(claim.data));
    assert.strictEqual(claim.data.wallet.coins, 340);

    const duplicate = await api('/api/economy/claim', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ source: 'fps-match-win', matchId })
    });
    assert.strictEqual(duplicate.status, 200);
    assert.strictEqual(duplicate.data.duplicate, true);
    assert.strictEqual(duplicate.data.wallet.coins, 340);
  });
}

(async () => {
  if (process.env.SKIP_PURE !== '1') await pureTests();
  if (process.env.PURE_ONLY === '1') {
    console.log(`\nv3.1 pure tests: ${passed} passed, ${failures.length} failed`);
    process.exit(failures.length ? 1 : 0);
  }
  await httpTests();
  console.log(`\nv3.1 tests: ${passed} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
