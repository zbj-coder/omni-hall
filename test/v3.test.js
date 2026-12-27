'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FpsCore = require('../public/fps-core.js');
const LabSim = require('../public/lab-sim.js');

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

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

async function runPureTests() {
  await test('FPS 俯仰角统一限制在 ±1.18 弧度', () => {
    assert.strictEqual(FpsCore.clampPitch(9), FpsCore.PITCH_LIMIT);
    assert.strictEqual(FpsCore.clampPitch(-9), -FpsCore.PITCH_LIMIT);
    assert.strictEqual(FpsCore.clampPitch(0.4), 0.4);
  });

  await test('FPS 圆形角色不会穿过矩形墙体', () => {
    const rects = [{ x: 100, y: 100, w: 80, h: 80 }];
    const solved = FpsCore.resolveCircleWorld(98, 140, 14, rects, 1000, 620);
    assert.ok(solved.x <= 86.001, `x=${solved.x}`);
    assert.ok(!FpsCore.circleHitsRect(solved.x, solved.y, 14, rects[0]));
  });

  await test('FPS 射线先命中墙而不是墙后目标', () => {
    const wall = { x: 200, y: 180, w: 40, h: 260 };
    const target = { x: 420, y: 300, r: 16, hp: 100 };
    const hit = FpsCore.hitScan({ x: 100, y: 300 }, 0, 700, [wall], [target]);
    assert.strictEqual(hit.target, null);
    assert.ok(hit.distance > 90 && hit.distance < 110);
  });

  await test('受击方向相对视角计算正确', () => {
    const angle = FpsCore.relativeDamageAngle(0, 0, 0, 0, 100);
    assert.ok(Math.abs(angle - Math.PI / 2) < 1e-6);
  });

  await test('实验室包含至少 35 条精选规则', () => {
    assert.ok(LabSim.REACTIONS.length >= 35, `rules=${LabSim.REACTIONS.length}`);
  });

  await test('大理石制 CO2 并导入石灰水生成沉淀', () => {
    const v = LabSim.createVessel();
    LabSim.connectBag(v, true);
    LabSim.addDose(v, 'hcl', 2);
    LabSim.addDose(v, 'caco3', 1);
    const reaction = LabSim.react(v);
    assert.ok(reaction.fired.some(e => e.ruleId === 'hcl-caco3'), '应触发大理石制气');
    assert.ok(v.bagGasMl > 100, `bag=${v.bagGasMl}`);

    LabSim.addDose(v, 'limewater', 2);
    const before = v.precipitates.caco3 || 0;
    const bubble = LabSim.bubbleGas(v, v, 'co2');
    assert.ok(bubble.ok, bubble.error);
    assert.ok(bubble.precipitateDelta > 0, '石灰水应产生碳酸钙');
    assert.ok((v.precipitates.caco3 || 0) > before);
    assert.ok(LabSim.getReport(v).includes('实验报告'));
  });

  await test('液体倾倒按比例转移体积和溶质', () => {
    const a = LabSim.createVessel();
    const b = LabSim.createVessel();
    LabSim.addDose(a, 'hcl', 2);
    const before = a.liquidMl;
    const result = LabSim.pourLiquid(a, b, 0.5);
    assert.ok(result.ok);
    assert.ok(Math.abs(b.liquidMl - before / 2) < 1e-6);
    assert.ok(b.species.hcl > 0);
    assert.ok(a.liquidMl < before);
  });

  await test('旧实验存档迁移到 v2 并保留原数据', () => {
    const old = { xp: 10, done: { a: true } };
    const migrated = LabSim.migrateProgress(old);
    assert.strictEqual(migrated.labStateVersion, 2);
    assert.strictEqual(migrated.xp, 10);
    assert.ok(Array.isArray(migrated.experiments));
  });
}

async function runHttpTests() {
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qilu-v3-test-'));
  process.env.DATA_DIR = DATA_DIR;
  process.env.PORT = '8807';
  process.env.HOST = '127.0.0.1';
  process.env.ADMIN_TOKEN = 'v3-admin-token';
  process.env.CORS_ORIGIN = '*';
  process.env.CSP_MODE = 'off';
  process.env.PUBLIC_DIR = path.join(__dirname, '..', 'public');

  const { main } = require('../server.js');
  await main();
  await wait(450);
  const base = 'http://127.0.0.1:8807';

  async function api(url, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    const res = await fetch(base + url, { ...options, headers });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }
    return { status: res.status, headers: res.headers, data };
  }

  let cookie = '';
  await test('v3 健康检查与错误上报', async () => {
    const health = await api('/api/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.data.version, '3.6.0');
    const err = await api('/api/client-errors', {
      method: 'POST',
      body: JSON.stringify({ message: 'v3 test error', gameKey: 'unit-test', stack: 'x' })
    });
    assert.strictEqual(err.status, 202);
  });

  await test('注册测试账号', async () => {
    const reg = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username: `v3user${Date.now()}`, password: 'passw0rd!', displayName: 'V3' })
    });
    assert.strictEqual(reg.status, 201, JSON.stringify(reg.data));
    cookie = reg.headers.get('set-cookie') || '';
    assert.ok(cookie.includes('qilu_sid='));
  });

  await test('云存档 revision 递增且旧版本提交返回 409', async () => {
    const first = await api('/api/game-saves/v3-test', {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ data: { coins: 1 }, version: 3, expectedRevision: 0 })
    });
    assert.strictEqual(first.status, 200, JSON.stringify(first.data));
    assert.strictEqual(first.data.save.revision, 1);

    const conflict = await api('/api/game-saves/v3-test', {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ data: { coins: 2 }, version: 3, expectedRevision: 99 })
    });
    assert.strictEqual(conflict.status, 409);
    assert.strictEqual(conflict.data.code, 'SAVE_REVISION_CONFLICT');
    assert.strictEqual(conflict.data.serverSave.revision, 1);

    const ok = await api('/api/game-saves/v3-test', {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ data: { coins: 3 }, version: 3, expectedRevision: 1 })
    });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.data.save.revision, 2);
    assert.strictEqual(ok.data.save.data.coins, 3);
  });

  await test('同一奖励 claimId 第二次为幂等重复领取', async () => {
    const claimId = `test:reward:${Date.now()}`;
    const payload = { amount: 600, source: 'unit-test' };
    const first = await api('/api/rewards/squad-ops/claim', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ claimId, payload })
    });
    assert.strictEqual(first.status, 201, JSON.stringify(first.data));
    assert.strictEqual(first.data.duplicate, false);

    const second = await api('/api/rewards/squad-ops/claim', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ claimId, payload: { amount: 999 } })
    });
    assert.strictEqual(second.status, 200);
    assert.strictEqual(second.data.duplicate, true);
    assert.strictEqual(second.data.claim.payload.amount, 600);
  });

  await test('奖励 claimId 非法格式被拒绝', async () => {
    const res = await api('/api/rewards/squad-ops/claim', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ claimId: 'a' })
    });
    assert.strictEqual(res.status, 400);
  });

  await test('v3.1 服务端钱包、幂等奖励和余额拦截', async () => {
    const wallet0 = await api('/api/economy/wallet', { headers: { Cookie: cookie } });
    assert.strictEqual(wallet0.status, 200);
    assert.strictEqual(wallet0.data.wallet.coins, 0);

    const daily1 = await api('/api/economy/claim', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ source: 'daily-login' })
    });
    assert.strictEqual(daily1.status, 201, JSON.stringify(daily1.data));
    assert.strictEqual(daily1.data.wallet.coins, 100);

    const daily2 = await api('/api/economy/claim', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ source: 'daily-login' })
    });
    assert.strictEqual(daily2.status, 200);
    assert.strictEqual(daily2.data.duplicate, true);
    assert.strictEqual(daily2.data.wallet.coins, 100);

    const buy = await api('/api/economy/purchase', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ itemId: 'fps-skin-ember', purchaseId: `purchase-${Date.now()}` })
    });
    assert.strictEqual(buy.status, 409);
    assert.strictEqual(buy.data.code, 'WALLET_TX_REJECTED');
  });

  await test('v3.1 FPS 权威房间结算后才能领取胜利金币', async () => {
    const created = await api('/api/fps/rooms', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ mode: 'tdm', name: 'Host' })
    });
    assert.strictEqual(created.status, 201, JSON.stringify(created.data));
    const code = created.data.room.code;
    const hostId = created.data.room.hostId;

    const join = await api(`/api/fps/rooms/${code}/join`, {
      method: 'POST',
      body: JSON.stringify({ playerId: 'guest-v31-001', name: 'Guest' })
    });
    assert.strictEqual(join.status, 200);

    const start = await api(`/api/fps/rooms/${code}/start`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ playerId: hostId })
    });
    assert.strictEqual(start.status, 200);

    const input = await api(`/api/fps/rooms/${code}/input`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ seq: 1, dt: 0.05, vx: 0, vz: 1, yaw: Math.PI / 2 })
    });
    assert.strictEqual(input.status, 200);
    assert.ok(input.data.room.players.find(p => p.playerId === hostId).z > 10);

    const finish = await api(`/api/fps/rooms/${code}/finish`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ playerId: hostId })
    });
    assert.strictEqual(finish.status, 200);
    assert.strictEqual(finish.data.room.status, 'finished');
    const matchId = finish.data.room.matchId;

    const win1 = await api('/api/economy/claim', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ source: 'fps-match-win', matchId })
    });
    assert.strictEqual(win1.status, 201, JSON.stringify(win1.data));
    assert.strictEqual(win1.data.wallet.coins, 300);

    const win2 = await api('/api/economy/claim', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ source: 'fps-match-win', matchId })
    });
    assert.strictEqual(win2.status, 200);
    assert.strictEqual(win2.data.duplicate, true);
    assert.strictEqual(win2.data.wallet.coins, 300);
  });
}

(async () => {
  await runPureTests();
  await runHttpTests();
  console.log(`\nv3 tests: ${passed} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
