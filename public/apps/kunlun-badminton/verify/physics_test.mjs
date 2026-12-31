import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COURT, PHYSICS, GAME_SPEED_DEFAULT, GAME_SPEED_OPTIONS, normalizeGameSpeed, getFlightRate,
  SHOT_TYPES, getNetHeightAt, createShuttleState, createPlayerState,
  createMatchState, resetForServe, isInBounds, flightSeconds, stepShuttle, predictLandingPoint,
  attemptSwing, computeShotVelocity, computePositioningScore, evaluateHitWindow, executeHit, resolvePoint, applySoftMoveAssist, updatePlayerMovement,
  detectStrokeHand, getStaminaSpeedFactor, resetForServeDoubles, triggerSplitStep,
  applyLoadoutToPlayer, updatePlayerStamina, canTriggerBurst, addBladeEnergy, replaceShuttle,
} from '../shared/physics.js';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../src/settings.js';
import { CHARACTERS, getEffectiveAttributes, getCharacterBurstSpec, getCombinedLoadoutStats, loadProfile, setLoadout, getEasterEggCareerStats, recordMatchResult } from '../src/profile.js';
import { speedMpsToKmh } from '../src/replay.js';
import { AI_PRESETS, createDoublesAIController, createAIController } from '../src/ai.js';
import { createEasterEggState, checkLinLeeDuel, onEasterEggHit, onEasterEggPoint, getEasterEggSummary } from '../src/easter_eggs.js';

function close(a, b, tolerance = 1e-9) {
  assert.ok(Math.abs(a - b) < tolerance, `${a} 与 ${b} 相差至少 ${tolerance}`);
}

function setup(server = 'near') {
  const near = createPlayerState('near'), far = createPlayerState('far');
  const match = createMatchState({ server }), shuttle = createShuttleState();
  resetForServe(match, near, far, shuttle);
  return { near, far, match, shuttle };
}

function shot(type, pos, aim = 0, quality = 0.7) {
  const lastHitter = pos.z > 0 ? 'near' : 'far';
  const { vx, vy, vz } = computeShotVelocity(lastHitter, pos, type, aim, quality);
  return createShuttleState({
    pos, vel: { x: vx, y: vy, z: vz }, inFlight: true, lastHitter, shotType: type, quality,
  });
}

test('网高、单打边界、半场限制和斜向移动速度', () => {
  close(getNetHeightAt(0), 1.524);
  for (const sign of [-1, 1]) {
    close(getNetHeightAt(sign * 3.05), 1.55);
    const side = sign === 1 ? 'near' : 'far';
    assert.ok(isInBounds(-2.59, 6.7 * sign, side));
    assert.ok(!isInBounds(2.591, 6.7 * sign));
    assert.ok(!isInBounds(0, 6.701 * sign));
    assert.ok(!isInBounds(0, -3 * sign, side));
    const player = createPlayerState(side);
    updatePlayerMovement(player, 1, 1, 0.1);
    close(Math.hypot(player.vx, player.vz), 5.4);
    updatePlayerMovement(player, -1, -sign, 5);
    assert.ok(player.z * sign > 0 && Math.abs(player.x) <= COURT.HALF_DOUBLES_WIDTH);
    updatePlayerMovement(player, 0, sign, 5);
    assert.ok(player.z * sign <= COURT.HALF_LENGTH);
  }
});

test('微吸附朝两侧各自的接球位转向，保留摇杆推幅且斜向不超速', () => {
  const shuttle = createShuttleState({ inFlight: true });
  for (const side of ['near', 'far']) {
    const player = createPlayerState(side);
    const sign = side === 'near' ? 1 : -1;
    const landing = { side, inBounds: true, time: 0.8, x: 1, z: player.z };
    const move = applySoftMoveAssist(player, 0.5, 0, shuttle, landing);
    assert.ok(move.assisted && move.moveX > 0);
    assert.ok(move.moveZ * sign > 0 && move.moveZ * sign < 0.35 * move.moveX);
    close(Math.hypot(move.moveX, move.moveZ), 0.5);
    const diagonal = applySoftMoveAssist(player, 1, sign, shuttle, landing);
    assert.ok(diagonal.assisted && diagonal.moveX > Math.abs(diagonal.moveZ));
    close(Math.hypot(diagonal.moveX, diagonal.moveZ), 1);
  }
});

test('微吸附随距离缩小而衰减，遵守距离、剩余时间和强度设置', () => {
  const player = createPlayerState('near'), shuttle = createShuttleState({ inFlight: true });
  const move = (x, time = 1.25, strength) => applySoftMoveAssist(player, 0.6, 0.8, shuttle,
    { side: 'near', inBounds: true, x, z: 3.25, time: time * PHYSICS.FLIGHT_RATE }, { strength });
  const closeMove = move(0.22), farMove = move(2.5);
  assert.ok(closeMove.assisted && farMove.assisted);
  assert.ok(closeMove.moveX > 0.6 && closeMove.moveX < farMove.moveX);
  close(farMove.moveX, move(2.5, 1.25, 0.30).moveX);
  assert.ok(move(2.5, 1.25, 0.5).moveX > farMove.moveX);
  for (const result of [move(0.21), move(2.51), move(1, 1.26), move(1, 1, 0)]) {
    assert.deepEqual(result, { moveX: 0.6, moveZ: 0.8, assisted: false });
  }
});

test('静止、反向、偏离接球方向或无有效己方落点时原样保留输入', () => {
  const player = createPlayerState('near'), shuttle = createShuttleState({ inFlight: true });
  const landing = { side: 'near', inBounds: true, time: 0.6, x: 1, z: 3.25 };
  for (const [moveX, moveZ] of [[0, 0], [0.15, 0], [-1, 0], [0.1, 0.8]]) {
    assert.deepEqual(applySoftMoveAssist(player, moveX, moveZ, shuttle, landing),
      { moveX, moveZ, assisted: false });
  }
  for (const [p, s, l] of [
    [null, shuttle, landing], [player, null, landing], [player, shuttle, null],
    [player, createShuttleState(), landing], [player, shuttle, { ...landing, inBounds: false }],
    [{ ...player, z: 0.5 }, shuttle, { ...landing, side: 'far', z: -0.5 }],
  ]) {
    assert.deepEqual(applySoftMoveAssist(p, 1, -0.5, s, l), { moveX: 1, moveZ: -0.5, assisted: false });
  }
});

test('120 Hz 固定步长，二次阻力快速减速，高远球末段陡降', () => {
  assert.equal(PHYSICS.DT, 1 / 120);
  assert.equal(PHYSICS.DRAG_K, 0.22);
  const fast = createShuttleState({ pos: { y: 3 }, vel: { x: 60 }, inFlight: true });
  const copy = createShuttleState(fast);
  stepShuttle(fast, 0.25);
  for (let i = 0; i < 36; i++) stepShuttle(copy, 1 / 144);
  assert.deepEqual(fast, copy);
  // 短时间水平飞行的速度接近忽略重力时的解析解。
  close(fast.vel.x, 60 / (1 + 0.22 * 60 * 0.25), 0.05);
  assert.ok(fast.speed < 15 && fast.vel.y < 0);

  const high = shot('clear', { x: 0, y: 2.65, z: 4 });
  const t = predictLandingPoint(high).time;
  stepShuttle(high, t - 0.03);
  assert.ok(high.inFlight && high.pos.y < 0.3);
  assert.ok(-high.vel.y > 4 * Math.abs(high.vel.z));
});

test('高速过网、网带擦碰和撞网判负，同一子步先落地时不再判网', () => {
  for (const y of [1.1, 1.54, 1.7]) {
    const s = createShuttleState({
      pos: { y, z: -0.1 }, vel: { z: 45 }, inFlight: true, lastHitter: 'far',
    });
    const prediction = predictLandingPoint(s);
    const result = stepShuttle(s, PHYSICS.DT);
    assert.equal(result.crossedNet, y === 1.7);
    assert.equal(prediction.crossesNet, result.crossedNet);
    assert.equal(result.netClip, y === 1.54);
    assert.equal(result.hitNet, y < 1.7);
    assert.equal(s.touchedNet, result.hitNet);
    if (result.hitNet) {
      assert.ok(result.landed && !s.inFlight && !prediction.inBounds);
      close(s.pos.z, 0);
      const m = createMatchState({ server: 'far' });
      const point = resolvePoint(m, result, s);
      assert.equal(point.scorer, 'near');
      assert.equal(point.reason, 'net');
      assert.equal(m.server, 'near');
      assert.deepEqual(m.score, { near: 1, far: 0 });
    }
  }
  const low = createShuttleState({
    pos: { y: 0.01, z: 0.1 }, vel: { y: -10, z: -25 }, inFlight: true,
  });
  const result = stepShuttle(low);
  assert.ok(result.landed && result.landPos.z > 0 && !result.hitNet);
});

test('压线得分，边线外、底线外和落在己方均失分', () => {
  for (const [x, z, scorer] of [
    [2.59, -6.7, 'near'], [2.6, -3, 'far'], [0, -6.71, 'far'], [1, 1, 'far'],
  ]) {
    const m = createMatchState();
    const result = resolvePoint(m, { landed: true, landPos: { x, z } }, { lastHitter: 'near' });
    assert.equal(result.scorer, scorer);
    assert.equal(m.server, scorer);
    assert.equal(m.score[scorer], 1);
    assert.equal(m.phase, 'point_over');
  }
  const out = createShuttleState({
    pos: { y: 3, z: 1 }, vel: { x: 12, z: -10 }, lastHitter: 'near', inFlight: true,
  });
  assert.equal(predictLandingPoint(out).inBounds, false);
  const result = stepShuttle(out, 3);
  assert.ok(result.landed && result.crossedNet && !result.hitNet);
  assert.equal(resolvePoint(createMatchState(), result, out).scorer, 'far');
});

test('11 分制，10 平后须领先 2 分，14 平后第 15 分直接获胜', () => {
  for (const [near, far, scorer, won] of [
    [9, 0, 'near', false], [10, 9, 'near', true], [10, 10, 'near', false],
    [10, 11, 'far', true], [13, 13, 'far', false], [14, 14, 'near', true],
  ]) {
    const m = createMatchState({ score: { near, far } });
    const landPos = { x: 0, z: scorer === 'near' ? -4 : 4 };
    const result = resolvePoint(m, { landed: true, landPos }, { lastHitter: scorer });
    assert.equal(result.matchOver, won);
    assert.equal(result.winner, won ? scorer : null);
    assert.equal(m.winner, result.winner);
    assert.equal(m.phase, won ? 'match_over' : 'point_over');
    if (won) {
      const score = { ...m.score };
      resolvePoint(m, { landed: true, landPos }, { lastHitter: scorer });
      assert.deepEqual(m.score, score);
    }
  }
});

test('双向七种球路、完美重杀和弹反均过网落在单打区，预测误差 < 0.08 m', t => {
  assert.deepEqual(SHOT_TYPES, ['clear', 'drive', 'drop', 'smash', 'net', 'feint', 'serve']);
  const profiles = [...SHOT_TYPES.map(type => [type, 0.7]), ['smash', 1], ['drive', 1.2]];
  let count = 0, maxError = 0;
  for (const sign of [-1, 1])
  for (const z of [0.5, 1.8, 2.7, 4.5, 6.7])
  for (const y of [0.5, 1.1, 1.8, 2.65, 2.95])
  for (const x of [-2.59, 0, 2.59])
  for (const aim of [-0.85, -0.6, -0.25, 0, 0.25, 0.6, 0.85])
  for (const [type, quality] of profiles) {
    const s = shot(type, { x, y, z: sign * z }, aim, quality);
    const prediction = predictLandingPoint(s);
    const result = stepShuttle(s, 8);
    const side = sign === 1 ? 'far' : 'near';
    assert.ok(result.landed && result.crossedNet && !result.hitNet
      && isInBounds(s.pos.x, s.pos.z, side), JSON.stringify({ type, quality, x, y, z, sign, aim, result }));
    assert.ok(prediction.inBounds && prediction.crossesNet && prediction.side === side);
    if (type === 'clear') assert.ok(Math.abs(s.pos.z) >= 5.6 && Math.abs(s.pos.z) <= COURT.HALF_LENGTH);
    close(s.pos.x, aim * (COURT.HALF_SINGLES_WIDTH - 0.12), 0.004);
    maxError = Math.max(maxError, Math.hypot(prediction.x - s.pos.x, prediction.z - s.pos.z));
    count++;
  }
  assert.ok(maxError < 0.08);
  t.diagnostic(`${count} 组轨迹，最大落点误差 ${maxError.toFixed(6)} m`);
});

test('高远深、平抽快、劈吊短、重杀向下、发球越过前发球线', () => {
  const origin = { x: 0, y: 2.65, z: 4 };
  const clear = shot('clear', origin), drive = shot('drive', origin);
  const drop = shot('drop', origin), smash = shot('smash', origin);
  const serve = shot('serve', { x: 0.8, y: 1.1, z: 2.7 }, -0.5);
  const high = predictLandingPoint(clear), flat = predictLandingPoint(drive);
  assert.ok(high.z < -5.8 && high.apexY > 4.5);
  assert.ok(flat.apexY < 3 && flat.time < high.time * 0.6 && flat.z < -4);
  assert.ok(predictLandingPoint(drop).z > -COURT.SHORT_SERVICE_LINE);
  assert.ok(smash.vel.y < -5 && smash.speed > drive.speed);
  assert.ok(predictLandingPoint(smash).time < flat.time);
  assert.ok(predictLandingPoint(serve).z < -COURT.SHORT_SERVICE_LINE);
  const before = structuredClone(clear);
  assert.equal(predictLandingPoint(clear, 0.1).time, 0.1);
  assert.deepEqual(clear, before);
  stepShuttle(clear, 0.37);
  const mid = predictLandingPoint(clear);
  while (clear.inFlight) stepShuttle(clear, 1 / 57);
  assert.ok(Math.hypot(mid.x - clear.pos.x, mid.z - clear.pos.z) < 0.08);
});

test('发球权、回合重置、击球快照及禁止同方连击', () => {
  const { match, near, far, shuttle } = setup('far');
  assert.ok(!shuttle.inFlight && shuttle.pos.z < 0 && shuttle.pos.x === far.x);
  assert.equal(executeHit(shuttle, near, 'serve', 0, 0, match).ok, false);
  const result = executeHit(shuttle, far, 'clear', 0.4, 250, match);
  assert.ok(result.ok && result.isServe && result.shotType === 'serve');
  assert.equal(result.timingLabel, 'SERVE');
  assert.equal(match.phase, 'rally');
  assert.equal(match.rallyCount, 1);
  assert.equal(result.vel.vz, shuttle.vel.z);
  assert.ok(result.vel.vz > 0);
  assert.equal(executeHit(shuttle, far, 'smash', 0, 260, match).ok, false);
  const land = stepShuttle(shuttle, 4);
  assert.ok(result.pos.z < 0 && shuttle.pos.z > 0);
  resolvePoint(match, land, shuttle);
  resetForServe(match, near, far, shuttle);
  assert.equal(match.score.far, 1);
  assert.equal(match.rallyCount, 0);
  assert.equal(match.stats.longestRally, 1);
  assert.ok(!shuttle.inFlight && shuttle.speed === 0 && match.phase === 'serve');
});

test('手游容错范围、黄金高点击球和低位救杀弹反互斥', () => {
  const player = createPlayerState('near');
  const m = createMatchState();
  m.phase = 'rally';
  const s = createShuttleState({
    pos: { x: 1.54, y: 2.5, z: player.z + 1.44 }, vel: { y: -4, z: 5 },
    lastHitter: 'far', shotType: 'clear', inFlight: true,
  });
  const window = () => evaluateHitWindow(player, s, m);
  assert.ok(window().canHit && !window().isPerfectWindow);
  s.pos.x = 1.56;
  assert.ok(!window().canHit);
  s.pos.x = 0;
  s.pos.z = player.z + 1.46;
  assert.ok(!window().canHit);
  s.pos.z = player.z;
  s.pos.y = 3;
  assert.ok(!window().canHit);
  s.pos.y = 2.5;
  s.vel.y = 2;
  assert.ok(window().canHit && !window().isPerfectWindow);
  s.vel.y = -3;
  assert.ok(window().isPerfectWindow && !window().isParryWindow);
  assert.equal(window().recommendedShot, 'smash');
  const normal = shot('smash', s.pos);
  const perfect = executeHit(s, player, 'smash', 0, 510, m);
  assert.ok(perfect.ok && perfect.quality >= 0.98 && perfect.speed > normal.speed * 1.1);
  assert.equal(perfect.timingLabel, 'PERFECT SMASH!');
  assert.equal(m.stats.nearPerfects, 1);
  assert.equal(m.stats.nearSmashes, 1);

  s.lastHitter = 'far';
  s.pos.y = 0.85;
  s.vel = { x: 0, y: -8, z: 18 };
  s.shotType = 'drive';
  assert.ok(!window().isParryWindow);
  s.shotType = 'smash';
  assert.ok(window().isParryWindow && !window().isPerfectWindow);
  const drive = shot('drive', s.pos);
  const parry = executeHit(s, player, 'drive', 0, 1080, m);
  assert.ok(parry.ok && parry.quality >= 1.15 && parry.speed > drive.speed);
  assert.equal(parry.timingLabel, 'PARRY!');
  assert.equal(m.stats.nearParries, 1);
  assert.equal(predictLandingPoint(s).side, 'far');
});

test('普通击球在 0.65 分时标为 GOOD，低于阈值标为 LATE，未命中无标签', () => {
  const player = createPlayerState('near');
  for (const [y, label] of [[2.5, 'GOOD'], [25 / 24, 'GOOD'], [1, 'LATE'], [3, null]]) {
    const shuttle = createShuttleState({
      pos: { y, z: player.z }, vel: { y: -2 }, inFlight: true, lastHitter: 'far', shotType: 'clear',
    });
    const { timingScore } = evaluateHitWindow(player, shuttle);
    if (y === 25 / 24) close(timingScore, 0.65);
    const result = executeHit(shuttle, player, 'drive');
    assert.equal(result.ok, label !== null);
    assert.equal(result.timingLabel, label);
    if (result.ok) close(result.quality, 0.55 + timingScore * 0.3);
  }
});

test('四档 AI 均能发球、跑位、接发并连续对打，切档后重置反应计时', t => {
  assert.deepEqual(Object.keys(AI_PRESETS), ['rookie', 'club', 'provincial', 'master']);
  // 固定决策样本，避免随机的预判失误造成测试偶发失败。
  t.mock.method(Math, 'random', () => 0.5);
  const dt = 1 / 60;
  for (const id of Object.keys(AI_PRESETS)) {
    const { near, far, match, shuttle } = setup('far');
    const server = createAIController(id), receiver = createAIController();
    receiver.setDifficulty(id);
    assert.equal(server.getDifficulty(), id);
    assert.equal(receiver.getDifficulty(), id);
    let moved = false;
    for (let frame = 0; frame < 1800 && match.rallyCount < 10; frame++) {
      const now = 1000 * frame * dt;
      for (const [ai, player, other] of [[server, far, near], [receiver, near, far]]) {
        const cmd = ai.update(dt, player, other, shuttle, match, now);
        assert.ok(Math.hypot(cmd.moveX, cmd.moveZ) <= AI_PRESETS[id].moveSpeedScale + 1e-9);
        updatePlayerMovement(player, cmd.moveX, cmd.moveZ, dt);
        if (match.rallyCount === 1 && player === near && (cmd.moveX || cmd.moveZ)) moved = true;
        if (!cmd.wantHit) continue;
        assert.ok(evaluateHitWindow(player, shuttle, match).canHit);
        assert.ok(Math.abs(cmd.aimX) <= 0.85);
        if (match.phase === 'serve') {
          assert.equal(player, far);
          assert.equal(cmd.shotType, 'serve');
          assert.ok(now >= AI_PRESETS[id].reactionDelayMs && now < 1500);
        } else {
          assert.notEqual(cmd.shotType, 'serve');
          assert.notEqual(shuttle.lastHitter, player.side);
        }
        const hit = executeHit(shuttle, player, cmd.shotType, cmd.aimX, now, match);
        assert.ok(hit.ok, id);
        const landing = predictLandingPoint(shuttle);
        assert.ok(landing.inBounds && landing.crossesNet && landing.side === other.side);
      }
      const result = stepShuttle(shuttle, dt * PHYSICS.FLIGHT_RATE);
      assert.ok(!result.landed, `${id} 第 ${match.rallyCount} 拍未回球`);
    }
    assert.ok(moved && match.rallyCount >= 10, id);
    assert.equal(match.stats.longestRally, match.rallyCount);
    resetForServe(match, near, far, shuttle);
    server.reset();
    assert.ok(!server.update(dt, far, near, shuttle, match, 30000).wantHit);
  }
});

test('AI 根据对手位置选落点，放过出界来球，死球时不击球', t => {
  t.mock.method(Math, 'random', () => 0.4);
  const { near, far, match } = setup();
  match.phase = 'rally';
  const ai = createAIController('master');
  const incoming = shot('clear', { x: 0, y: 2.6, z: 4 }, 0.8);
  near.x = 2;
  near.z = 1;
  const dt = 1 / 120;
  let sent = false;
  for (let i = 0; i < 300 && incoming.inFlight; i++) {
    const cmd = ai.update(dt, far, near, incoming, match, i * dt * 1000);
    if (cmd.wantHit) {
      assert.ok(cmd.aimX < 0 && cmd.shotType === 'clear');
      sent = true;
      break;
    }
    updatePlayerMovement(far, cmd.moveX, cmd.moveZ, dt);
    stepShuttle(incoming, dt * PHYSICS.FLIGHT_RATE);
  }
  assert.ok(sent);
  const out = createShuttleState({
    pos: { x: far.x, y: 2, z: far.z }, vel: { x: 30, z: -10 },
    lastHitter: 'near', hitTime: 3500, inFlight: true,
  });
  assert.ok(!predictLandingPoint(out).inBounds);
  assert.ok(!ai.update(0.2, far, near, out, match, 3700).wantHit);
  match.phase = 'match_over';
  assert.ok(!ai.update(0.2, far, near, incoming, match, 3900).wantHit);
});

test('装备属性独立限幅，异常或缺失值回到基准，换发保留装备和能量', () => {
  const { near, far, match, shuttle } = setup();
  const scales = () => [near.moveSpeedScale, near.powerScale, near.netControlScale, near.staminaDrainScale];
  assert.deepEqual(scales(), [1, 1, 1, 1]);
  assert.equal(near.energy, 0);
  assert.equal(near.stamina, 1);
  applyLoadoutToPlayer(near, { moveSpeedScale: NaN, powerScale: Infinity, staminaDrainScale: '0.9' });
  assert.deepEqual(scales(), [1, 1, 1, 1]);
  for (const value of [-3, 7]) {
    applyLoadoutToPlayer(near, {
      moveSpeedScale: value, powerScale: value, netControlScale: value, staminaDrainScale: value,
      side: 'far', energy: 100,
    });
    assert.deepEqual(scales(), value < 0 ? [0.88, 0.88, 0.88, 0.65] : [1.37, 1.37, 1.37, 1.15]);
  }
  assert.equal(near.side, 'near');
  assert.equal(near.energy, 0);
  addBladeEnergy(near, 76);
  resetForServe(match, near, far, shuttle);
  assert.deepEqual(scales(), [1.37, 1.37, 1.37, 1.15]);
  assert.equal(near.energy, 76);
});

test('移动消耗和慢移恢复按秒结算，低体力平滑减速，移动本身不重复扣体力', () => {
  const p = createPlayerState('near');
  applyLoadoutToPlayer(p, { moveSpeedScale: 1.06, staminaDrainScale: 0.9 });
  updatePlayerStamina(p, 0.3, 0.3, 2);
  close(p.stamina, 1 - 0.085 * 0.9 * 2);
  updatePlayerStamina(p, 0.35, 0, 0.5);
  close(p.stamina, 1 - 0.085 * 0.9 * 2 + 0.12);
  updatePlayerStamina(p, 0, 0, 1);
  assert.equal(p.stamina, 1);
  updatePlayerStamina(p, 1, 0, 20);
  assert.equal(p.stamina, 0);
  updatePlayerStamina(p, 0, 0, 1);
  close(p.stamina, 0.24);
  for (const [stamina, fatigue] of [[1, 1], [0.6, 1], [0.3, 0.84], [0, 0.68]]) {
    p.stamina = stamina;
    updatePlayerMovement(p, 1, 1, 0.05);
    close(Math.hypot(p.vx, p.vz), PHYSICS.PLAYER_SPEED * 1.06 * fatigue);
    close(p.stamina, stamina);
  }
});

function incomingAt(player, y = 1.8, shotType = 'clear') {
  return createShuttleState({
    pos: { x: player.x, y, z: player.z }, vel: { y: -2 }, inFlight: true, shotType,
    lastHitter: player.side === 'near' ? 'far' : 'near',
  });
}

test('网前扑球只接受可达的己方半场来球，含网面和高度边界', () => {
  for (const sign of [-1, 1]) {
    const player = createPlayerState(sign > 0 ? 'near' : 'far');
    player.z = sign * 1.2;
    const s = incomingAt(player);
    for (const [z, y, x, expected] of [
      [0, 2, 0, true], [0.01, 1.48, 0, true], [2.35, 2.85, 0, true],
      [-0.1, 2, 0, false], [2.36, 2, 0, false], [1, 1.47, 0, false],
      [1, 2.86, 0, false], [1, 2, 1.56, false],
    ]) {
      s.pos = { x, y, z: z * sign };
      const hit = evaluateHitWindow(player, s);
      assert.equal(hit.isNetKillWindow, expected);
      if (expected) assert.ok(hit.canHit);
    }
    s.pos.x = 0;
    assert.equal(evaluateHitWindow(player, { ...s, inFlight: false }).isNetKillWindow, false);
    assert.equal(evaluateHitWindow(player, { ...s, lastHitter: player.side }).isNetKillWindow, false);
  }
});

test('高位扑球极速陡压，按子步插值检验球托贴网通过', () => {
  for (const sign of [-1, 1])
  for (const z of [0.25, 1.1, 1.8])
  for (const aim of [-1, 0, 1]) {
    const s = shot('net_kill', { x: 0, y: 2.45, z: sign * z }, aim);
    assert.ok(s.speed > 40 && s.vel.y < -15);
    const prediction = predictLandingPoint(s);
    assert.ok(prediction.crossesNet && prediction.inBounds && prediction.time < 0.25);
    let gap;
    while (s.inFlight) {
      const { x, y, z } = s.pos;
      if (!stepShuttle(s).crossedNet) continue;
      const f = z / (z - s.pos.z);
      gap = y + f * (s.pos.y - y) - getNetHeightAt(x + f * (s.pos.x - x)) - PHYSICS.SHUTTLE_RADIUS;
    }
    assert.ok(gap > 0 && gap < 0.08, String(gap));
    assert.ok(!s.touchedNet && isInBounds(s.pos.x, s.pos.z, sign > 0 ? 'far' : 'near'));
    assert.ok(Math.abs(s.pos.z) < 3.5);
  }
});

test('网面高点和低于网带的边界击球也能回到对方中前场', () => {
  for (const sign of [-1, 1])
  for (const [z, y] of [[0, 2.85], [0.3, 1.48], [2.35, 1.48], [2.35, 2.85]])
  for (const aim of [-1, 1]) {
    const p = createPlayerState(sign > 0 ? 'near' : 'far');
    p.x = 2.59;
    p.z = 1.2 * sign;
    const s = incomingAt(p, y);
    s.pos.z = z * sign;
    assert.equal(executeHit(s, p, 'drive', aim).actionType, 'net_kill');
    const result = stepShuttle(s, 8);
    assert.ok(result.landed && result.crossedNet && !result.hitNet);
    assert.ok(isInBounds(s.pos.x, s.pos.z, sign > 0 ? 'far' : 'near'));
    assert.ok(Math.abs(s.pos.z) < 4);
  }
});

test('重杀、平抽和显式扑球均按扑球结算，必杀和发球优先', () => {
  const { near, far, match, shuttle } = setup();
  assert.equal(executeHit(shuttle, near, 'net_kill', 0, 0, match).actionType, 'normal');
  near.z = 1;
  for (const type of ['smash', 'drive', 'net_kill']) {
    const s = incomingAt(near, 2.5);
    const before = near.stamina;
    const hit = executeHit(s, near, type, 0, 1, match);
    assert.ok(hit.ok && hit.vel.vy < 0);
    assert.equal(hit.actionType, 'net_kill');
    assert.equal(s.actionType, hit.actionType);
    assert.equal(hit.timingLabel, 'NET KILL!');
    close(before - near.stamina, 0.12);
    assert.equal(executeHit(s, near, type).actionType, null);
    assert.equal(s.actionType, 'net_kill');
  }
  near.energy = 100;
  const s = incomingAt(near, 2.5);
  assert.equal(executeHit(s, near, 'burst').actionType, 'burst');
  resetForServe(match, near, far, s);
  assert.equal(s.actionType, null);
  assert.equal(executeHit(incomingAt(near), near, 'smash').actionType, 'jump_smash');
  assert.equal(executeHit(incomingAt(near), near, 'drop').actionType, 'normal');
});

test('鱼跃扩大低球可达半径至 2.35 米，近身急坠可救，普通近身接杀仍可弹反', () => {
  const p = createPlayerState('near');
  const s = incomingAt(p);
  for (const [x, y, vy, dive, canHit] of [
    [1.10, 0.6, -2, false, true], [1.11, 0.6, -2, true, true],
    [2.35, 0.08, -2, true, true], [2.35, 1.15, -2, true, true],
    [2.36, 0.5, -10, false, false], [2, 0.079, -2, false, false],
    [2, 1.151, -2, false, false], [0.5, 0.6, -10, true, true],
  ]) {
    s.pos.x = x;
    s.pos.y = y;
    s.vel.y = vy;
    const hit = evaluateHitWindow(p, s);
    assert.equal(hit.isDiveSaveWindow, dive);
    assert.equal(hit.canHit, canHit);
  }
  assert.equal(evaluateHitWindow(p, { ...s, lastHitter: p.side }).isDiveSaveWindow, false);
  assert.equal(evaluateHitWindow(p, { ...s, inFlight: false }).isDiveSaveWindow, false);
  s.shotType = 'smash';
  s.vel.y = -8;
  assert.equal(evaluateHitWindow(p, s).isDiveSaveWindow, false);
});

test('极低点鱼跃救球高挑过网，双向斜线落在对手中后场', () => {
  for (const sign of [-1, 1])
  for (const z of [0.3, 0.8, 3.5, 6.7])
  for (const y of [0.08, 1.15])
  for (const aim of [-1, 0, 1]) {
    const s = shot('dive_save', { x: 2.59, y, z: sign * z }, aim);
    const prediction = predictLandingPoint(s);
    assert.ok(s.vel.y > 0 && prediction.apexY > 3 && prediction.crossesNet && prediction.inBounds);
    const result = stepShuttle(s, 8);
    assert.ok(result.landed && !result.hitNet && result.crossedNet);
    assert.ok(isInBounds(s.pos.x, s.pos.z, sign > 0 ? 'far' : 'near'));
    assert.ok(Math.abs(s.pos.z) >= 3.5 && Math.abs(s.pos.z) <= 6);
    close(prediction.z, s.pos.z);
  }
});

test('远距救杀与显式鱼跃按高挑额外扣体力，满能必杀不触发鱼跃', () => {
  for (const type of ['clear', 'drop', 'drive', 'smash', 'dive_save', 'burst']) {
    const p = createPlayerState('far');
    p.staminaDrainScale = 0.9;
    p.energy = 100;
    const s = incomingAt(p, 0.4, 'smash');
    if (type !== 'dive_save') s.pos.x += 2.2;
    const hit = executeHit(s, p, type);
    assert.ok(hit.ok);
    assert.equal(hit.actionType, type === 'burst' ? 'burst' : 'dive_save');
    assert.equal(s.actionType, hit.actionType);
    if (type === 'burst') continue;
    assert.equal(hit.timingLabel, 'DIVE SAVE!');
    assert.ok(hit.vel.vy > 0 && predictLandingPoint(s).inBounds);
    close(p.stamina, 1 - (0.045 + 0.22) * 0.9);
  }
});

test('省队和宗师在反应后立即抢扑或鱼跃，不等待常规击球时机', () => {
  for (const id of ['provincial', 'master'])
  for (const type of ['net_kill', 'dive_save']) {
    const { near, far, match } = setup();
    match.phase = 'rally';
    far.x = 0;
    far.z = -1.2;
    const s = incomingAt(far, type === 'net_kill' ? 2.3 : 0.6);
    if (type === 'dive_save') s.pos.x = 2.2;
    const ai = createAIController(id, { seed: 42 });
    const cmd = ai.update(0.36, far, near, s, match, 360);
    assert.ok(cmd.wantHit);
    assert.equal(cmd.shotType, type);
    assert.equal(executeHit(s, far, cmd.shotType, cmd.aimX, 360, match).actionType, type);
  }
});

test('发球和挥空不扣资源，各球种按最终击球结算体力和能量，完美重杀和弹反单独奖励', () => {
  const { near, shuttle, match } = setup();
  near.staminaDrainScale = 1.1;
  assert.ok(executeHit(shuttle, near, 'serve', 0, 0, match).ok);
  assert.equal(near.energy, 0);
  assert.equal(near.stamina, 1);
  for (const [type, y, incoming, cost, gain] of [
    ['clear', 1.8, 'drive', 0.045, 14], ['drive', 1.5, 'clear', 0.045, 14],
    ['drop', 2.5, 'clear', 0.025, 14], ['smash', 1.9, 'clear', 0.16, 18],
    ['smash', 2.5, 'clear', 0.16, 30], ['clear', 0.9, 'smash', 0.045, 34],
  ]) {
    near.energy = 0;
    const before = near.stamina;
    const s = incomingAt(near, y, incoming);
    assert.ok(executeHit(s, near, type, 0, 10, match).ok);
    assert.ok(!executeHit(s, near, type, 0, 20, match).ok);
    close(near.stamina, before - cost * 1.1);
    assert.equal(near.energy, gain);
  }
});

test('未满能必杀降级，满能挥空不消耗，成功释放优先于弹反并清空能量', () => {
  const player = createPlayerState('far');
  assert.equal(canTriggerBurst(null), false);
  addBladeEnergy(player, -50);
  assert.equal(player.energy, 0);
  addBladeEnergy(player, 99);
  assert.equal(canTriggerBurst(player), false);
  const fallback = executeHit(incomingAt(player), player, 'burst');
  assert.ok(fallback.ok && fallback.shotType === 'smash' && fallback.quality !== 'burst');
  close(player.stamina, 0.84);
  assert.equal(player.energy, 100);
  assert.ok(canTriggerBurst(player));
  assert.ok(!executeHit(incomingAt(player, 3.2), player, 'burst').ok);
  assert.equal(player.energy, 100);
  const s = incomingAt(player, 1, 'smash');
  const hit = executeHit(s, player, 'burst', -1);
  assert.ok(hit.ok && hit.shotType === 'burst' && s.shotType === 'burst');
  assert.equal(hit.timingLabel, 'BLADE BURST!');
  assert.equal(hit.quality, 'burst');
  assert.equal(s.quality, 'burst');
  assert.equal(player.energy, 0);
  close(player.stamina, 0.64);
  addBladeEnergy(player, 150);
  assert.equal(player.energy, 100);
  player.stamina = 0.01;
  assert.ok(executeHit(incomingAt(player, 2.5), player, 'burst').ok);
  assert.equal(player.stamina, 0);
  assert.equal(player.energy, 0);
});

test('力量提升高远、平抽和重杀球速，控网提升使劈吊更低更短', () => {
  function play(type, scale, y = 1.9) {
    const player = createPlayerState('near');
    applyLoadoutToPlayer(player, { powerScale: scale, netControlScale: scale });
    const s = incomingAt(player, y);
    const hit = executeHit(s, player, type, 0.6);
    const landing = predictLandingPoint(s);
    assert.ok(hit.ok && landing.inBounds && landing.crossesNet);
    return { speed: hit.speed, depth: -landing.z, apex: landing.apexY };
  }
  for (const [type, y] of [['clear', 1.9], ['drive', 1.9], ['smash', 1.9], ['smash', 2.6]]) {
    const normal = play(type, 1, y).speed;
    const weak = play(type, 0.94, y).speed, strong = play(type, 1.08, y).speed;
    assert.ok(weak < normal && normal < strong);
    assert.ok(weak >= 0.94 * normal && strong <= 1.08 * normal);
  }
  const low = play('drop', 0.94), high = play('drop', 1.08);
  assert.ok(high.depth < low.depth && high.apex < low.apex);
});

test('必杀两种入口等价，向下加速压边线，极限装备与双向球路均过网落界内', t => {
  const pos = { x: 0, y: 2.65, z: 4 };
  const burst = shot('burst', pos, 1), perfect = shot('smash', pos, 1, 1);
  assert.deepEqual(burst.vel, shot('smash', pos, 1, 'burst').vel);
  assert.ok(burst.speed > perfect.speed && burst.vel.y < perfect.vel.y);
  assert.ok(predictLandingPoint(burst).time < predictLandingPoint(perfect).time);
  let count = 0, maxError = 0;
  for (const side of ['near', 'far'])
  for (const scale of [0.88, 0.94, 1.08, 1.37])
  for (const x of [-2.59, 0, 2.59])
  for (const z of [0.05, 0.5, 3.6, 6.7])
  for (const y of [0.01, 1.1, 1.8, 2.65, 2.95])
  for (const aim of [-1, 0, 1])
  for (const type of ['clear', 'drive', 'drop', 'smash', 'burst']) {
    const player = createPlayerState(side);
    player.x = x;
    player.z = side === 'near' ? z : -z;
    player.energy = 100;
    applyLoadoutToPlayer(player, { powerScale: scale, netControlScale: scale });
    const s = incomingAt(player, y);
    const hit = executeHit(s, player, type, aim);
    const prediction = predictLandingPoint(s);
    const result = stepShuttle(s, 8);
    const other = side === 'near' ? 'far' : 'near';
    assert.ok(hit.ok && prediction.crossesNet && prediction.inBounds && prediction.side === other
      && result.landed && result.crossedNet && !result.hitNet && isInBounds(s.pos.x, s.pos.z, other),
    JSON.stringify({ side, type, scale, x, y, z, aim, result }));
    if (type === 'burst') {
      assert.ok(Math.abs(s.pos.x) > 2.3);
      if (aim) assert.equal(Math.sign(s.pos.x), aim);
    }
    maxError = Math.max(maxError, Math.hypot(s.pos.x - prediction.x, s.pos.z - prediction.z));
    count++;
  }
  assert.ok(maxError < 0.08);
  t.diagnostic(`${count} 组轨迹，最大落点误差 ${maxError.toFixed(6)} m`);
});

// 逐帧接一组高远球，记录跑位、击球时机、球种和瞄准方向。
function returnClears(ai, count) {
  const dt = 1 / 60;
  const returns = [];
  for (let i = 0; i < count; i++) {
    const near = createPlayerState('near'), far = createPlayerState('far');
    const match = createMatchState();
    match.phase = 'rally';
    const s = shot('clear', { x: 0, y: 2.65, z: 4 }, (i % 5 - 2) * 0.25);
    s.hitTime = i + 1;
    for (let frame = 0; s.inFlight && frame < 300; frame++) {
      const cmd = ai.update(dt, far, near, s, match, frame * dt * 1000);
      if (cmd.wantHit) {
        const hit = executeHit(s, far, cmd.shotType, cmd.aimX, 0, match);
        assert.ok(hit.ok);
        returns.push({ frame, x: far.x, z: far.z, type: hit.shotType, aim: cmd.aimX, vy: hit.vel.vy });
        break;
      }
      updatePlayerMovement(far, cmd.moveX, cmd.moveZ, dt);
      stepShuttle(s, dt * PHYSICS.FLIGHT_RATE);
    }
  }
  assert.equal(returns.length, count);
  return returns;
}

test('数字和字符串种子重现 AI 跑位、击球和瞄准，setOptions 可重新播种', t => {
  t.mock.method(Math, 'random', () => assert.fail('有种子时不应使用全局随机源'));
  for (const seed of [0, '每日挑战-2026-12-30']) {
    const ai = createAIController('master', { seed });
    const first = returnClears(ai, 12);
    assert.deepEqual(returnClears(createAIController('master', { seed }), 12), first);
    ai.setOptions({ seed: 42 });
    assert.notDeepEqual(returnClears(ai, 12), first);
    ai.setOptions({ seed });
    assert.deepEqual(returnClears(ai, 12), first);
  }
});

test('接杀特训约 85% 向下重杀、15% 平抽，可切回标准模式', t => {
  const seed = 'training-v1.3';
  const ai = createAIController('club', { seed, mode: 'training_smash' });
  const shots = returnClears(ai, 400);
  const smashes = shots.filter(s => s.type === 'smash');
  assert.ok(smashes.every(s => s.vy < 0));
  assert.ok(shots.every(s => s.type === 'smash' || s.type === 'drive'));
  const ratio = smashes.length / shots.length;
  assert.ok(ratio > 0.80 && ratio < 0.90, String(ratio));
  t.diagnostic(`${shots.length} 次特训回球，重杀占比 ${(ratio * 100).toFixed(1)}%`);
  ai.setOptions({ seed, mode: 'standard' });
  assert.deepEqual(returnClears(ai, 12), returnClears(createAIController('club', { seed }), 12));
  ai.setOptions({ mode: 'training_smash' });
  ai.setOptions({ seed });
  assert.deepEqual(returnClears(ai, 12), shots.slice(0, 12));
});

test('档案默认搭档、六人装备与左右手镜像', () => {
  assert.equal(CHARACTERS.length, 6);
  assert.equal(loadProfile().characterId, 'xulei');
  assert.equal(loadProfile().teammateId, 'liyan');
  assert.equal(setLoadout('liyan', 'heavy', 'zhangli').teammateId, 'zhangli');
  for (const c of CHARACTERS) {
    const stats = getCombinedLoadoutStats(c.id, 'heavy');
    assert.ok(Object.keys(c.stats).every(key => Number.isFinite(stats[key])));
    for (const side of ['near', 'far']) {
      const p = createPlayerState(side, stats);
      const x = (side === 'near' ? 1 : -1) * (c.id === 'lindan' ? -1 : 1);
      assert.equal(detectStrokeHand(p, { x }), 'forehand');
      assert.equal(detectStrokeHand(p, { x: -x }), 'backhand');
    }
  }
});

test('假动作停顿、变向、冷却及预测一致性', () => {
  const p = createPlayerState('near');
  const s = incomingAt(p);
  assert.ok(executeHit(s, p, 'feint', 0.7).ok);
  close(p.stamina, 0.86);
  close(p.feintCooldown, 3.2);
  assert.ok(s.isFeint && s.feintDeception >= 0.35 && s.feintDeception <= 0.95);
  assert.equal(executeHit(incomingAt(p), p, 'feint').ok, false);
  const prediction = predictLandingPoint(s);
  stepShuttle(s, 0.05);
  assert.ok(s.vel.x < 0);
  close(s.pos.z, p.z);
  stepShuttle(s, 0.05);
  assert.ok(s.vel.x > 0);
  stepShuttle(s, 8);
  close(s.pos.z, prediction.z);
  close(s.pos.x, prediction.x);
  updatePlayerMovement(p, 0, 0, 3.2);
  close(p.feintCooldown, 0);
});

test('反手搓网带旋、跨步回位与低体力起跳', () => {
  const p = createPlayerState('near', getCombinedLoadoutStats('lindan', 'carbon'));
  p.z = 2.4;
  const s = incomingAt(p, 1.5);
  s.pos.x = 0.6;
  assert.ok(executeHit(s, p, 'net').ok);
  assert.equal(s.lastHitMeta.strokeHand, 'backhand');
  assert.ok(s.netSpin);
  const prediction = predictLandingPoint(s);
  assert.ok(prediction.z >= -2 && prediction.z <= -0.8);
  stepShuttle(s, 4);
  close(s.pos.x, prediction.x);
  assert.equal(p.footworkState, 'lunge');
  updatePlayerMovement(p, 0, 0, 0.3);
  assert.equal(p.footworkState, 'recover');
  updatePlayerMovement(p, 1, 0, 0.2);
  assert.equal(p.footworkState, 'chasse');
  triggerSplitStep(p);
  close(p.footworkTimer, 0.22);
  p.z = 4;
  p.stamina = 1;
  const full = executeHit(incomingAt(p, 2.5), p, 'smash');
  p.stamina = 0.2;
  const tired = executeHit(incomingAt(p, 2.5), p, 'smash');
  assert.ok(tired.speed < full.speed && p.isExhausted);
  assert.equal(p.footworkState, 'jump_back');
  close(p.jumpHeightScale, getStaminaSpeedFactor(20));
});

test('双打发球站位、垫步、长短线和回合边线判分', () => {
  const m = createMatchState({ matchFormat: 'doubles' });
  const players = ['near_1', 'near_2', 'far_1', 'far_2'].map(slot => createPlayerState(slot.split('_')[0], { slot }));
  const s = createShuttleState();
  resetForServeDoubles(m, players, s);
  assert.equal(new Set(players.map(p => p.z)).size, 4);
  assert.equal(executeHit(s, players[1], 'serve', 0, 0, m).ok, false);
  assert.ok(executeHit(s, players[0], 'serve', -0.5, 0, m).ok);
  assert.ok(players.slice(2).every(p => p.footworkState === 'split'));
  for (const z of [1.98, 5.94]) assert.ok(isInBounds(3.05, -z, 'far', 'doubles', true));
  assert.ok(!isInBounds(3, -1.97, 'far', 'doubles', true));
  const result = { landPos: { x: 3, z: -6 } };
  assert.equal(resolvePoint(m, result, s).reason, 'out');
  s.shotType = 'clear';
  assert.equal(resolvePoint(createMatchState({ matchFormat: 'doubles' }), result, s).reason, 'in');
});

test('打框降低初速、抬高仰角并偏转，疲惫时低质量击球可随机打框', () => {
  function play(y, stamina, options) {
    const p = createPlayerState('near');
    p.stamina = stamina;
    const s = incomingAt(p, y);
    const hit = executeHit(s, p, 'drive', 0, 0, null, { rng: () => 0, ...options });
    assert.equal(hit.isFrameShot, s.isFrameShot);
    return { ...hit, durability: s.durability };
  }
  const clean = play(2.5, 1), frame = play(2.5, 1, { forceFrameShot: true });
  assert.ok(!clean.isFrameShot && frame.isFrameShot);
  assert.ok(frame.speed / clean.speed >= 0.57999 && frame.speed / clean.speed <= 0.74);
  assert.ok(frame.vel.vy / frame.speed > clean.vel.vy / clean.speed && frame.vel.vx !== 0);
  assert.equal(frame.durability, 86);
  assert.ok(play(0.8, 0.1).isFrameShot);
  assert.ok(!play(0.8, 0.1, { enableRealism: false }).isFrameShot);
});

test('连续重杀磨损、呲毛减速、换发保留磨损，换球恢复耐久', () => {
  const { near, far, match, shuttle } = setup();
  for (let i = 1; i <= 8; i++) {
    const { pos, vel } = incomingAt(near, 2.5);
    Object.assign(shuttle, { pos, vel, lastHitter: 'far', inFlight: true });
    executeHit(shuttle, near, 'smash');
    assert.equal(shuttle.durability, Math.max(0, 100 - 13 * i));
    assert.equal(shuttle.frayed, i >= 5);
  }
  const fresh = createShuttleState({ ...shuttle, durability: 100, frayed: false });
  const prediction = predictLandingPoint(shuttle);
  stepShuttle(fresh, 0.15);
  stepShuttle(shuttle, 0.15);
  assert.ok(shuttle.speed < fresh.speed && shuttle.vel.x !== fresh.vel.x);
  stepShuttle(shuttle, 8);
  close(shuttle.pos.x, prediction.x);
  resetForServe(match, near, far, shuttle);
  assert.ok(shuttle.needsChange);
  replaceShuttle(shuttle, match);
  assert.equal(shuttle.durability, 100);
  assert.ok(!shuttle.frayed && !shuttle.needsChange);
  assert.equal(match.shuttleChanges, 1);
});

test('疲惫反手压线出现真实出界，按实飞落点判对方得分', () => {
  const p = createPlayerState('near'), s = incomingAt(p, 1.4);
  p.stamina = 0.1;
  s.pos.x -= 1.3;
  const hit = executeHit(s, p, 'clear', -1, 0, null,
    { enableOutRisk: true, forceFrameShot: false, rng: () => 0 });
  assert.ok(hit.outError && hit.strokeHand === 'backhand');
  const landing = stepShuttle(s, 8);
  assert.ok(landing.landed && landing.crossedNet && Math.abs(s.pos.x) > COURT.HALF_SINGLES_WIDTH);
  const point = resolvePoint(createMatchState(), landing, s);
  assert.equal(point.reason, 'out');
  assert.equal(point.scorer, 'far');
});

test('单双打两侧短发与偷后场均落入对应发球区', () => {
  for (const side of ['near', 'far']) for (const doubles of [false, true]) {
    for (const flick of [false, true]) {
      const { near, far, match, shuttle } = setup(side);
      if (doubles) resetForServeDoubles(match, [near, createPlayerState('near'), far, createPlayerState('far')], shuttle);
      match.serveType = 'flick';
      const p = side === 'near' ? near : far;
      executeHit(shuttle, p, 'serve', 0, 0, match, flick ? {} : { serveType: 'short' });
      const landing = predictLandingPoint(shuttle);
      const [min, max] = !flick ? [2.15, 2.65] : doubles ? [5.35, 5.8] : [5.85, 6.35];
      assert.ok(landing.inBounds && landing.crossesNet && Math.abs(landing.z) >= min && Math.abs(landing.z) <= max);
    }
  }
});

test('甜区、良好、晚点与早点击球评级，甜区提升初速', () => {
  const p = createPlayerState('near');
  for (const [y, grade] of [[2.5, 'sweetspot'], [1.8, 'good'], [0.8, 'late'], [2.5, 'early']]) {
    const s = incomingAt(p, y);
    if (grade === 'early') s.vel.y = 3;
    const hit = evaluateHitWindow(p, s);
    assert.equal(hit.timingGrade, grade);
    assert.ok(hit.sweetspotScore >= 0 && hit.sweetspotScore <= 1);
    const base = computeShotVelocity('near', s.pos, 'drive', 0, 0.85, p);
    const result = executeHit(s, p, 'drive');
    assert.equal(s.timingGrade, grade);
    if (grade === 'sweetspot') assert.ok(result.speed > Math.hypot(base.vx, base.vy, base.vz));
  }
});

test('v3.2 舒适区两侧偏差单调降分，左右手镜像且急停后逐渐站稳', () => {
  const p = createPlayerState('near'), s = incomingAt(p);
  for (const [x, z] of [[1, 0], [-0.4, 0], [0, 1], [0, -1], [1, 1]]) {
    let last = 2;
    for (let i = 0; i <= 20; i++) {
      s.pos.x = p.x + 0.42 + x * i / 20;
      s.pos.z = p.z - 0.32 + z * i / 20;
      const score = computePositioningScore(p, s);
      assert.ok(score >= 0 && score <= 1 && score < last);
      last = score;
    }
  }
  s.pos.x = -0.42;
  s.pos.z = p.z - 0.32;
  p.handedness = 'left';
  close(computePositioningScore(p, s), 1);
  p.vx = 5;
  const running = computePositioningScore(p, s);
  updatePlayerMovement(p, 0, 0, 1 / 60);
  const stopped = computePositioningScore(p, s);
  updatePlayerMovement(p, 0, 0, 0.5);
  assert.ok(running < stopped && stopped < computePositioningScore(p, s));
});

test('v3.2 固定种子各千次重杀，到位提升成功率、甜区率和速度，减少挥空、打框和出界', t => {
  function sample(offset) {
    let seed = 320;
    const rng = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    let hits = 0, misses = 0, frames = 0, outs = 0, sweet = 0, speed = 0;
    for (let i = 0; i < 1000; i++) {
      const p = createPlayerState('near'), s = incomingAt(p, 2.3);
      s.pos.x = 0.42;
      s.pos.z -= 0.32;
      p.x -= offset;
      const h = executeHit(s, p, 'smash', 0.85, i, null, { enableRealism: true, rng });
      if (h.missedByPosition) { misses++; continue; }
      assert.ok(h.ok);
      for (const key of ['positioningScore', 'positioningGrade', 'missedByPosition']) {
        assert.equal(s[key], h[key]);
        assert.equal(s.lastHitMeta[key], h[key]);
      }
      hits++;
      frames += Number(h.isFrameShot);
      outs += Number(!!h.outError);
      sweet += Number(h.timingGrade === 'sweetspot');
      speed += h.speed;
    }
    return { hits, misses, frames, outs, sweet, speed: speed / hits };
  }
  const good = sample(0), poor = sample(1.1);
  t.diagnostic(JSON.stringify({ good, poor }));
  assert.equal(good.misses, 0);
  assert.ok(good.hits > poor.hits + 60 && poor.misses > good.misses + 60);
  assert.ok(good.sweet > poor.sweet + 500 && good.speed > poor.speed * 1.15);
  assert.ok(good.frames + 100 < poor.frames && good.outs + 50 < poor.outs);
});

test('v3.2 挥空保留来球、体力及回合，传统模式不采样走位随机数', () => {
  const { near, match } = setup();
  match.phase = 'rally';
  const s = incomingAt(near, 2.5);
  s.pos.x += 1.5;
  const before = structuredClone({ s, near, match });
  const h = executeHit(s, near, 'drive', 0, 10, match, { enableRealism: true, rng: () => 0 });
  assert.ok(!h.ok && h.missedByPosition && h.positioningGrade === 'poor');
  assert.deepEqual({ s, near, match }, before);
  for (const enableRealism of [false, undefined]) {
    const result = executeHit(structuredClone(s), near, 'drive', 0, 10, null,
      { enableRealism, rng: () => assert.fail('不应采样') });
    assert.ok(result.ok && !result.missedByPosition);
  }
});

test('v3.2 发球免罚，远距鱼跃不挥空且消耗体力', () => {
  const { near, match, shuttle } = setup();
  const options = { enableRealism: true, rng: () => 0 };
  near.vx = 5;
  const serve = executeHit(shuttle, near, 'serve', 0, 1, match, options);
  assert.ok(serve.ok && serve.positioningScore === 1 && !serve.isFrameShot && !serve.missedByPosition);
  const s = incomingAt(near, 0.6);
  s.pos.x -= 2.2;
  const dive = executeHit(s, near, 'clear', 0, 2, match, options);
  assert.ok(dive.ok && dive.shotType === 'dive_save' && !dive.missedByPosition);
  assert.ok(dive.positioningScore <= 0.5 && dive.vel.vy > 0 && near.stamina < 0.8);
});

test('六人四维、宗师和持拍手与阵容一致', () => {
  assert.deepEqual(CHARACTERS.map(c => [c.name, ...Object.values(c.attrs)]), [
    ['徐磊', 74, 56, 58, 54], ['李岩', 62, 61, 63, 60],
    ['黄玲生', 52, 58, 56, 75], ['张力', 53, 74, 70, 55],
    ['林丹', 97, 95, 96, 98], ['李宗伟', 95, 99, 96, 96],
  ]);
  assert.deepEqual(CHARACTERS.filter(c => c.master).map(c => c.name), ['林丹', '李宗伟']);
  assert.deepEqual(CHARACTERS.filter(c => c.handedness === 'left').map(c => c.name), ['林丹']);
});

test('同拍同落点条件下，专项选手的实际球速、移动、晃骗和搓球领先', () => {
  for (const racket of ['carbon', 'heavy', 'aero', 'flex']) {
    const results = CHARACTERS.map(c => {
      const make = () => createPlayerState('near', getCombinedLoadoutStats(c.id, racket));
      const move = make();
      updatePlayerMovement(move, 1, 0, 0.05);
      const shot = (type, y) => {
        const p = make();
        if (type === 'net') p.z = 1.5;
        p.energy = 100;
        const s = incomingAt(p, y);
        const hit = executeHit(s, p, type, 0.4);
        assert.ok(hit.ok);
        return { ...s, speed: hit.speed };
      };
      const net = shot('net', 1.5);
      return { id: c.id, move: move.vx, smash: shot('smash', 2.6).speed,
        burst: shot('burst', 2.6).speed, feint: shot('feint', 1.8).feintDeception,
        spin: net.netSpin, tightness: predictLandingPoint(net).z };
    });
    for (const [metric, id] of Object.entries({ move: 'zhangli', smash: 'xulei', burst: 'xulei',
      feint: 'huanglingsheng', spin: 'huanglingsheng', tightness: 'huanglingsheng' })) {
      const best = results.find(r => r.id === id)[metric];
      for (const master of results.slice(4)) assert.ok(master[metric] > best, racket + metric + JSON.stringify(results));
      assert.ok(results.slice(0, 4).every(r => r.id === id || r[metric] < best), racket + metric + JSON.stringify(results));
    }
  }
});

test('旧档回退、自建选手保存重载、应用装备和删除', async () => {
  const store = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => store.get(key), setItem: (key, value) => store.set(key, value),
  } });
  try {
    for (const id of ['linfeng', 'leizhen', 'qingyu', 'bailu']) {
      store.set('shuttle_blade_profile_v1', JSON.stringify({ characterId: id, teammateId: id, wins: 7 }));
      assert.equal(loadProfile().characterId, 'xulei');
      assert.equal(loadProfile().teammateId, 'liyan');
      assert.equal(loadProfile().wins, 7);
    }
    const api = await import('../src/profile.js?create');
    const input = { name: '  小 羽 ', handedness: 'left', templateId: 'zhangli',
      attrs: { power: 95, speed: 99, stamina: 96, technique: 82 }, primaryColor: 0, accentColor: 0xffff00 };
    for (const template of CHARACTERS.slice(0, 4)) {
      const attrs = api.templateAttrs(template.id);
      assert.deepEqual(attrs, template.attrs);
      const player = api.addCustomPlayer({ ...input, templateId: template.id, attrs });
      const spec = api.getCharacterBurstSpec(player.id);
      assert.deepEqual(spec, api.getCharacterBurstSpec(template));
      const custom = createPlayerState('near', api.getCombinedLoadoutStats(player.id, 'carbon'));
      custom.energy = 100;
      const burst = executeHit(incomingAt(custom, 2.3), custom, spec.shotType, 0.7, 0, null, { burst: true });
      assert.ok(burst.ok && burst.burst && burst.burstShotType === spec.shotType && custom.energy === 0);
      assert.ok(player.specialty && player.specialty === template.specialty);
      api.deleteCustomPlayer(player.id);
    }
    for (const power of [39, 40.5, 100]) {
      assert.throws(() => api.addCustomPlayer({ ...input, attrs: { ...input.attrs, power } }), /40.*99/);
    }
    for (const value of [40, 60, 99]) {
      const attrs = { power: value, speed: value, stamina: value, technique: value };
      const player = api.addCustomPlayer({ ...input, attrs });
      if (value === 60) for (const scale of Object.values(player.stats)) close(scale, 1);
      api.deleteCustomPlayer(player.id);
    }
    const c = api.addCustomPlayer(input);
    assert.throws(() => api.addCustomPlayer(input));
    assert.throws(() => api.addCustomPlayer({ ...input, name: '甲', attrs: { ...input.attrs, power: 100 } }));
    api.setLoadout(c.id, 'carbon', 'liyan');
    const reload = await import('../src/profile.js?reload');
    assert.equal(reload.loadProfile().characterId, c.id);
    const stats = reload.getCombinedLoadoutStats(c.id, 'carbon');
    assert.equal(stats.character.name, '小羽');
    assert.equal(stats.character.primaryColor, 0);
    assert.equal(stats.character.accentColor, 0xffff00);
    const p = createPlayerState('near', stats);
    assert.equal(p.handedness, 'left');
    assert.deepEqual(p.attrs, input.attrs);
    assert.ok(p.moveSpeedScale > getCombinedLoadoutStats('zhangli', 'carbon').moveSpeedScale);
    assert.ok(p.powerScale > 1 && p.staminaDrainScale < 1 && p.techniqueScale > 1);
    reload.deleteCustomPlayer(c.id);
    assert.equal(reload.loadProfile().characterId, 'xulei');
    assert.deepEqual(JSON.parse(store.get('kunlun_custom_players')), []);
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});

test('标准拍下专项与宗师的系数分档', () => {
  const [xu, li, huang, zhang, ...masters] = CHARACTERS.map(c =>
    createPlayerState('near', getCombinedLoadoutStats(c.id, 'carbon')));
  assert.ok(zhang.moveSpeedScale > li.moveSpeedScale + 0.09);
  assert.ok(xu.powerScale > li.powerScale + 0.09);
  for (const p of masters) {
    assert.ok(p.moveSpeedScale > zhang.moveSpeedScale + 0.14);
    assert.ok(p.powerScale > xu.powerScale + 0.14);
    assert.ok(p.staminaDrainScale < zhang.staminaDrainScale - 0.15);
    for (const key of ['techniqueScale', 'deceptionScale', 'netControlScale']) {
      assert.ok(huang[key] > 1.08 && p[key] > huang[key] + 0.14);
    }
  }
});

test('相同走位和随机采样下，技巧越高落点横向偏差越小', () => {
  function spread(id) {
    const { attrs, techniqueScale } = getCombinedLoadoutStats(id, 'carbon');
    const landing = roll => {
      const p = createPlayerState('near', { attrs, techniqueScale });
      const s = incomingAt(p);
      s.pos.x += 0.85;
      const hit = executeHit(s, p, 'drive', 0, 10, null, {
        enableRealism: true, enableOutRisk: false, forceFrameShot: false, rng: () => roll,
      });
      assert.ok(hit.ok);
      return predictLandingPoint(s).x;
    };
    return Math.abs(landing(1) - landing(0));
  }
  const specialist = spread('huanglingsheng');
  assert.ok(specialist < spread('liyan') * 0.9);
  for (const id of ['lindan', 'leechongwei']) assert.ok(spread(id) < specialist * 0.8);
});

// v3.3 彩蛋与生涯统计
test('连续重杀按拍数奖励，改打普通球中断连杀', () => {
  const state = createEasterEggState();
  const smash = () => onEasterEggHit(state, { side: 'near', shotType: 'smash' });
  assert.deepEqual(smash(), []);
  const [second] = onEasterEggHit(state, { side: 'near', isSmash: true });
  assert.equal(second.id, 'smash_streak_2');
  assert.equal(second.energyBonus, 10);
  const [third] = smash();
  assert.equal(third.id, 'smash_streak_3');
  assert.equal(third.cameraShake, 0.45);
  assert.equal(third.energyBonus, 18);
  assert.equal(smash()[0].streak, 4);
  onEasterEggHit(state, { side: 'near', shotType: 'drop' });
  assert.deepEqual(smash(), []);
});

test('交替重杀与接杀时双方分别累计连击', () => {
  const state = createEasterEggState();
  function defend() {
    onEasterEggHit(state, { side: 'far', isSmash: true });
    return onEasterEggHit(state, { side: 'near', shotType: 'clear' });
  }
  assert.deepEqual(defend(), []);
  const [second] = defend();
  assert.equal(second.id, 'defense_streak_2');
  assert.equal(second.energyBonus, 12);
  const [third] = defend();
  assert.equal(third.id, 'defense_streak_3');
  assert.equal(third.energyBonus, 28);
  assert.equal(third.side, 'near');
  assert.equal(state.match.counts.smash_streak_3, 1);
});

test('神仙打架每回合仅在首次达到 15 拍时触发', () => {
  const state = createEasterEggState();
  for (let i = 1; i <= 17; i++) {
    const events = onEasterEggHit(state, { side: i % 2 ? 'near' : 'far' });
    assert.deepEqual(events.map(e => e.id), i === 15 ? ['epic_rally_15'] : []);
  }
  onEasterEggPoint(state, { winner: 'near' });
  const [event] = onEasterEggHit(state, { side: 'far', rallyCount: 16 });
  assert.equal(event.rallyHits, 16);
  assert.equal(state.match.counts.epic_rally_15, 2);
});

test('关键分滚网兼容加分前后比分，每分结束均清空回合', () => {
  const state = createEasterEggState();
  function point(info) {
    onEasterEggHit(state, { side: 'near', isSmash: true });
    const events = onEasterEggPoint(state, { winner: 'near', netCordTouched: true, ...info });
    assert.deepEqual(state.rally, createEasterEggState().rally);
    return events;
  }
  assert.equal(point({ nearScore: 20, farScore: 18, lastHitter: 'near' })[0].id, 'destiny_net_cord');
  assert.equal(point({ winner: 'far', nearScore: 9, farScore: 11, targetScore: 11 })[0].side, 'far');
  assert.equal(point({ isGamePoint: true }).length, 1);
  assert.deepEqual(point({ nearScore: 12, farScore: 10 }), []);
  assert.deepEqual(point({ nearScore: 20, farScore: 21 }), []);
  assert.deepEqual(point({ isGamePoint: true, lastHitter: 'far' }), []);
});

test('林李大战支持姓名、角色 ID 和双打阵容，须分处两侧且每场仅一次', () => {
  const state = createEasterEggState();
  assert.equal(checkLinLeeDuel(state, ['lindan', 'lcw'], ['xulei']), null);
  assert.equal(checkLinLeeDuel(state, ['李宗伟'], ['林丹']).id, 'lin_lee_duel');
  onEasterEggPoint(state, { winner: 'far' });
  assert.equal(checkLinLeeDuel(state, ['lindan'], ['lcw']), null);
  assert.equal(state.match.history.length, 1);
  for (const id of ['lcw', 'leechongwei']) {
    assert.equal(checkLinLeeDuel(createEasterEggState(), ['lindan'], [id]).side, 'both');
  }
  assert.equal(checkLinLeeDuel(createEasterEggState(), [{ id: 'lcw' }], ['liyan', { name: '林丹' }]).side, 'both');
});

test('跨回合彩蛋汇总按次数降序，返回独立计数副本', () => {
  const state = createEasterEggState();
  checkLinLeeDuel(state, ['lindan'], ['lcw']);
  for (let i = 0; i < 2; i++) {
    onEasterEggHit(state, { side: 'near', isDefense: true });
    onEasterEggHit(state, { side: 'near', isDefense: true });
    onEasterEggPoint(state, { winner: 'near' });
  }
  const summary = getEasterEggSummary(state);
  assert.equal(summary.total, 3);
  assert.deepEqual(summary.counts, { lin_lee_duel: 1, defense_streak_2: 2 });
  assert.deepEqual(summary.items[0], { id: 'defense_streak_2', title: '铜墙铁壁!', badge: '🛡️ 铜墙铁壁',
    tier: 'epic', color: '#38bdf8', count: 2 });
  assert.equal(summary.items[1].id, 'lin_lee_duel');
  summary.counts.lin_lee_duel = 0;
  assert.equal(state.match.counts.lin_lee_duel, 1);
});

test('生涯档案兼容旧数据，过滤异常计数并累加两种赛后统计格式', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let data = '{}';
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: () => data, setItem: (_, value) => { data = value; },
  } });
  try {
    assert.deepEqual(loadProfile().easterEggs, {});
    data = JSON.stringify({ easterEggs: { smash_streak_2: 1, bad: -2, invalid: '3' } });
    recordMatchResult({ won: true, easterEggs: { counts: { smash_streak_2: 2 }, total: 2 } });
    recordMatchResult({ easterEggs: { smash_streak_2: 1, epic_rally_15: 2, bad: 1.5, zero: 0 } });
    assert.deepEqual(getEasterEggCareerStats(loadProfile()), {
      total: 6, counts: { smash_streak_2: 4, epic_rally_15: 2 },
    });
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});

test('v3.4 双向平抽贴网且比高远、劈吊更快，必杀进一步压低过网点', () => {
  for (const sign of [-1, 1]) {
    const pos = { x: 0, y: 2.1, z: sign * 3.3 };
    function flight(type, burst = false) {
      const { vx, vy, vz } = computeShotVelocity(sign > 0 ? 'near' : 'far', pos, type, 0.65, 0.8, null, { burst });
      const s = createShuttleState({ pos, vel: { x: vx, y: vy, z: vz }, inFlight: true });
      const landing = predictLandingPoint(s);
      assert.ok(landing.crossesNet && landing.inBounds);
      while (s.inFlight && sign * s.pos.z > 0) {
        const { y, z } = s.pos;
        stepShuttle(s);
        if (sign * s.pos.z <= 0) return {
          height: y + (s.pos.y - y) * z / (z - s.pos.z), speed: Math.hypot(vx, vz), depth: Math.abs(landing.z),
        };
      }
      assert.fail('未过网');
    }
    const flat = flight('drive'), high = flight('clear'), burst = flight('drive', true);
    assert.ok(flat.height >= 1.68 && flat.height <= 1.92 && flat.height < high.height - 1);
    assert.ok(flat.depth >= 3.8 && flat.depth <= 5.6);
    assert.ok(flat.speed > 1.15 * Math.max(high.speed, flight('drop').speed));
    assert.ok(burst.height >= 1.68 && burst.height < flat.height && burst.speed > flat.speed);
  }
});

test('v3.4 球拍四维融合改变实测移速、球速、恢复和甜区', () => {
  const stats = id => getCombinedLoadoutStats('liyan', id);
  const heavy = stats('heavy'), aero = stats('aero'), flex = stats('flex');
  assert.deepEqual(getEffectiveAttributes(CHARACTERS[1], 'heavy').total,
    { power: 72, speed: 57, stamina: 59, technique: 60 });
  assert.deepEqual(aero.effectiveAttrs, { power: 59, speed: 70, stamina: 69, technique: 61 });
  assert.ok(aero.swingSpeedScale > heavy.swingSpeedScale && flex.accuracyScale > heavy.accuracyScale);
  const measure = stats => {
    const p = createPlayerState('near', stats), s = incomingAt(p, 1.9);
    s.pos.x = 0.96;
    const tag = evaluateHitWindow(p, s).timingTag;
    const speed = executeHit(s, p, 'drive', 0.5).speed;
    updatePlayerMovement(p, 1, 0, 0.05);
    p.stamina = 0.5;
    updatePlayerStamina(p, 0, 0, 1);
    return { speed, tag, vx: p.vx, stamina: p.stamina };
  };
  const h = measure(heavy), a = measure(aero);
  assert.ok(h.speed > a.speed * 1.05 && h.vx < a.vx && h.stamina < a.stamina);
  assert.equal(h.tag, 'early');
  assert.equal(measure(flex).tag, 'sweet');
});

test('v3.4 六位选手满能标准键进化，命中才扣能', () => {
  const types = ['smash', 'drive', 'feint', 'drop', 'smash', 'drive'];
  const names = ['重炮爆杀', '疾风连抽', '鬼手二次骗', '闪电劈吊', '超级重杀', '闪电突击'];
  for (const [i, c] of CHARACTERS.entries()) {
    const spec = getCharacterBurstSpec(c.id);
    assert.deepEqual([spec.shotType, spec.name], [types[i], names[i]]);
    const p = createPlayerState('near', getCombinedLoadoutStats(c, 'carbon'));
    p.energy = 100;
    const s = incomingAt(p, 2.3);
    s.pos.x += 0.42;
    s.pos.z -= 0.32;
    const hit = attemptSwing(s, p, types[i], 0.75);
    assert.ok(hit.hit && hit.burst && hit.burstShotType === types[i] && p.energy === 0);
    assert.ok(predictLandingPoint(s).inBounds && s.receiveDifficulty === 0.98);
    if (spec.shotType === 'feint') assert.ok(s.feintSteps > 10 && s.feintDeception === 1);
  }
});

test('v3.4 挥空保留来球和能量，冷却结束才可再挥', () => {
  const p = createPlayerState('near'), s = incomingAt(p);
  p.energy = 100;
  s.pos.z = -1;
  const before = structuredClone(s);
  const miss = attemptSwing(s, p, 'smash', 0, 0, null, { burst: true });
  assert.ok(miss.swung && miss.whiff && !miss.hit && p.swingCooldown === 0.255 && p.energy === 100);
  assert.deepEqual(s, before);
  assert.deepEqual(attemptSwing(s, p, 'drive'), { hit: false, swung: false, reason: 'cooldown' });
  updatePlayerMovement(p, 0, 0, 0.4);
  assert.ok(attemptSwing(incomingAt(p), p, 'drive').hit);
});

test('v3.4 早晚挥拍和失位送机会球，甜区压线提高接球难度', () => {
  function play(vy, offset = 0) {
    const p = createPlayerState('near'), s = incomingAt(p, 2.2);
    s.pos.x += 0.42;
    s.pos.z -= 0.32;
    p.z += offset;
    s.vel.y = vy;
    const hit = attemptSwing(s, p, 'drive', 0.85, 0, null, { rng: () => 0.9 });
    assert.equal(hit.receiveDifficulty, s.receiveDifficulty);
    assert.equal(hit.opportunityBall, s.opportunityBall);
    return { ...hit, landing: predictLandingPoint(s) };
  }
  const good = play(-2), early = play(2), late = play(-2, -0.9);
  assert.ok(good.positioningScore >= 0.78 && good.receiveDifficulty > 0.7 && !good.opportunityBall && !good.underhit);
  assert.equal(early.timingTag, 'early');
  assert.equal(late.timingTag, 'late');
  assert.ok(late.positioningScore < 0.45);
  for (const h of [early, late]) {
    assert.ok(h.hit && h.underhit && h.opportunityBall && h.receiveDifficulty < 0.45);
    assert.ok(h.speed < good.speed * 0.8 && Math.abs(h.landing.x) < 1.2);
    assert.ok(h.landing.z < -2.4 && h.landing.z > -4.2);
  }
});

test('三档 AI 等待反应后按概率抢杀机会球，高压来球延迟反应', () => {
  for (const id of ['club', 'provincial', 'master']) {
    const { near, far, match } = setup();
    match.phase = 'rally';
    const s = incomingAt(far, 2.3);
    const respond = () => createAIController(id, { seed: 12 }).update(0.1, far, near, s, match, 100);
    s.receiveDifficulty = 0.98;
    assert.ok(!respond().wantHit);
    s.receiveDifficulty = 0.2;
    s.opportunityBall = true;
    assert.equal(respond().wantHit, false);
    const attacks = Array.from({ length: 64 }, (_, seed) => createAIController(id, { seed })
      .update(0.5, far, near, s, match, 500).shotType).filter(type => type === 'smash').length;
    assert.ok(attacks > 0 && attacks < 48);
  }
});

test('四档对手逐级增强，双打队友保留原跑速和发球反应', () => {
  let previous;
  for (const [i, p] of Object.values(AI_PRESETS).entries()) {
    const speed = [0.64, 0.86, 0.96, 1][i], delay = [320, 175, 105, 48][i];
    assert.ok(p.moveSpeedScale < speed && p.reactionDelayMs > delay);
    assert.ok(p.errorRadius > [0.94, 0.48, 0.24, 0.08][i]);
    close(p.smashChance, [0.06, 0.17, 0.3, 0.43][i]);
    close(p.moveSpeedScale, [0.51, 0.66, 0.78, 0.88][i]);
    assert.equal(p.reactionDelayMs, [500, 340, 220, 125][i]);
    if (previous) {
      for (const k of ['moveSpeedScale', 'perfectChance', 'smashChance']) assert.ok(p[k] > previous[k]);
      for (const k of ['reactionDelayMs', 'errorRadius']) assert.ok(p[k] < previous[k]);
    }
    previous = p;
    const { near, far, match, shuttle } = setup('near');
    const bot = createDoublesAIController(p.id, { ally: true, slot: 'near_1' });
    assert.ok(bot.update((delay + 431) / 1000, near, far, shuttle, match).wantHit);
    match.phase = 'rally';
    shuttle.inFlight = true;
    shuttle.lastHitter = 'near';
    near.z = 6;
    const cmd = bot.update(1 / 60, near, far, shuttle, match, 0, createPlayerState('near'));
    close(Math.hypot(cmd.moveX, cmd.moveZ), speed);
  }
});

test('玩家甜区略宽，电脑仍按原窗口判断', () => {
  const p = createPlayerState('near'), s = incomingAt(p, 2.81);
  assert.equal(evaluateHitWindow(p, s).timingTag, 'early');
  assert.equal(attemptSwing(s, p, 'drive').timingTag, 'sweet');
});

test('刁钻来球只增加电脑对手回高远机会球的概率', () => {
  function clear(aiOpponent, receiveDifficulty) {
    const p = createPlayerState('far'), s = incomingAt(p, 2.3);
    s.pos.x += 0.42;
    s.pos.z += 0.32;
    s.receiveDifficulty = receiveDifficulty;
    return executeHit(s, p, 'clear', 0, 0, null,
      { aiOpponent, enableRealism: true, rng: () => 0.25 }).opportunityBall;
  }
  assert.equal(clear(true, 0.98), true);
  assert.equal(clear(false, 0.98), false);
  assert.equal(clear(true, 0.5), false);
});

test('手动挥拍下降到 2.04 米仍可完美扣杀，电脑窗口不变', () => {
  const p = createPlayerState('near'), s = incomingAt(p, 2.04);
  assert.equal(evaluateHitWindow(p, s).isPerfectWindow, false);
  assert.equal(evaluateHitWindow(p, s, null, true).isPerfectWindow, true);
});

test('两侧高远球补偿磨损阻力，精准站位压底线，失位、晚拍或力竭回短', () => {
  for (const sign of [-1, 1])
  for (const z of [0.5, 3, 6])
  for (const durability of [100, 12]) {
    function play(dx, y = 2, stamina = 1) {
      const p = createPlayerState(sign === 1 ? 'near' : 'far');
      Object.assign(p, { x: 0, z: sign * (z + 0.32), powerScale: 0.94, stamina });
      const s = incomingAt(p, y);
      s.durability = durability;
      s.pos.x = sign * dx;
      s.pos.z = sign * z;
      const hit = executeHit(s, p, 'clear', 0.6, 0, null, { enableRealism: true, rng: () => 0.5 });
      const result = stepShuttle(s, 8);
      assert.ok(hit.ok && result.landed && result.crossedNet && !result.hitNet);
      return -sign * s.pos.z;
    }
    const accurate = play(0.42);
    for (const depth of [accurate, play(-0.55), play(0.42, 2.5)]) {
      assert.ok(depth >= 5.6 && depth <= COURT.HALF_LENGTH);
    }
    assert.ok(accurate > play(0.85));
    for (const depth of [play(1.2), play(0.42, 1), play(0.42, 2, 0.08)]) {
      assert.ok(depth > 0 && depth < 5);
    }
  }
});

test('双方左右区高远发球越网后深落对角发球区', () => {
  for (const side of ['near', 'far']) for (const doubles of [false, true]) {
    for (const score of [0, 1]) {
      const { near, far, match, shuttle } = setup(side);
      match.score[side] = score;
      if (doubles) resetForServeDoubles(match, [near, createPlayerState('near'), far, createPlayerState('far')], shuttle);
      else resetForServe(match, near, far, shuttle);
      const p = side === 'near' ? near : far;
      executeHit(shuttle, p, 'serve', doubles ? -Math.sign(p.x) * 0.43 : 0, 0, match, { serveType: 'high' });
      const { apexY, x, z, inBounds, crossesNet } = predictLandingPoint(shuttle);
      console.log(match.matchFormat, side, score, '峰值', apexY.toFixed(3), '落点', x.toFixed(3), z.toFixed(3));
      assert.ok(apexY >= 6 && apexY <= 7.5);
      assert.ok(inBounds && crossesNet && p.x * x < 0 && p.z * z < 0);
      const [min, max] = doubles ? [5.25, 5.75] : [5.85, 6.45];
      assert.ok(Math.abs(z) >= min && Math.abs(z) <= max);
    }
  }
});

test('实时飞行按 0.84 倍推进，轨迹、落点和测速保持物理值', () => {
  close(PHYSICS.FLIGHT_RATE, 0.84);
  const { near, shuttle, match } = setup();
  executeHit(shuttle, near, 'serve', 0, 0, match, { serveType: 'high' });
  for (const ball of [shuttle, shot('clear', { x: 0, y: 2.6, z: 4 }),
    shot('drive', { x: 0, y: 1.8, z: 4 }), shot('net', { x: 0, y: 1.45, z: 1 })]) {
    const ref = createShuttleState(ball);
    const landing = predictLandingPoint(ref);
    let frames = 0;
    while (ball.inFlight && frames < 300) {
      stepShuttle(ball, flightSeconds(1 / 60));
      stepShuttle(ref, 0.014);
      assert.deepEqual(ball.pos, ref.pos);
      assert.deepEqual(ball.vel, ref.vel);
      close(speedMpsToKmh(Math.hypot(...Object.values(ball.vel))), Math.round(Math.hypot(...Object.values(ref.vel)) * 3.6));
      frames++;
    }
    close(frames / 60, landing.time / 0.84, 0.03);
    close(ball.pos.z, landing.z);
  }
});

test('玩家加速 5%，受压失误只作用于电脑对手', () => {
  const player = createPlayerState('near'), bot = createPlayerState('far');
  updatePlayerMovement(player, 1, 0, 1 / 60, 1.05);
  updatePlayerMovement(bot, 1, 0, 1 / 60);
  close(player.vx, bot.vx * 1.05);
  for (const aiOpponent of [true, false]) {
    const p = createPlayerState('far');
    const result = executeHit(incomingAt(p, 2.3), p, 'clear', 0, 0, null,
      { aiOpponent, aiPressure: 0.35, enableRealism: true, rng: () => 0.2 });
    assert.equal(result.missedByPosition, aiOpponent);
  }
});

test('对局速率规范化、钳制与飞行时间倍率精确映射', () => {
  assert.equal(GAME_SPEED_DEFAULT, 0.9);
  assert.deepEqual(GAME_SPEED_OPTIONS, [0.7, 0.8, 0.9, 1.0, 1.1, 1.2]);
  assert.equal(normalizeGameSpeed(undefined), 0.9);
  assert.equal(normalizeGameSpeed(null), 0.9);
  assert.equal(normalizeGameSpeed(''), 0.9);
  assert.equal(normalizeGameSpeed('bad'), 0.9);
  assert.equal(normalizeGameSpeed(NaN), 0.9);
  assert.equal(normalizeGameSpeed(Infinity), 0.9);
  assert.equal(normalizeGameSpeed(true), 0.9);
  assert.equal(normalizeGameSpeed(2.0), 1.2);
  assert.equal(normalizeGameSpeed(0.1), 0.7);
  assert.equal(normalizeGameSpeed('1.14'), 1.1);
  assert.equal(normalizeGameSpeed(1.16), 1.2);

  assert.equal(getFlightRate(0.9), 0.84);
  assert.equal(getFlightRate(undefined), 0.84);
  close(getFlightRate(0.7), 0.84 * (0.7 / 0.9));
  close(getFlightRate(1.0), 0.84 * (1.0 / 0.9));
  close(getFlightRate(1.1), 0.84 * (1.1 / 0.9));
  close(getFlightRate(1.2), 0.84 * (1.2 / 0.9));
  assert.equal(getFlightRate(2.0), getFlightRate(1.2));

  assert.equal(DEFAULT_SETTINGS.gameSpeed, 0.9);
  assert.equal(createMatchState().gameSpeed, 0.9);
  assert.equal(createMatchState({ gameSpeed: 2.0 }).gameSpeed, 1.2);
  assert.equal(saveSettings({ gameSpeed: 2.0 }).gameSpeed, 1.2);
  assert.equal(loadSettings().gameSpeed, 0.9);
});

test('1.2x 严格快于 0.9x 且落点一致精准界内，软吸附随速率换算', () => {
  const { near, shuttle, match } = setup();
  executeHit(shuttle, near, 'serve', 0, 0, match, { serveType: 'high' });
  for (const base of [
    shuttle,
    shot('clear', { x: 0, y: 2.6, z: 4 }),
    shot('drive', { x: 0, y: 1.8, z: 4 }),
    shot('net', { x: 0, y: 1.45, z: 1 }),
  ]) {
    const landing = predictLandingPoint(base);
    assert.ok(landing.inBounds, `${base.shotType} 基准落点应界内`);
    const slow = createShuttleState(base);
    const fast = createShuttleState(base);
    let slowFrames = 0, fastFrames = 0;
    while (slow.inFlight && slowFrames < 400) {
      stepShuttle(slow, flightSeconds(1 / 60, 0.9));
      slowFrames++;
    }
    while (fast.inFlight && fastFrames < 400) {
      stepShuttle(fast, flightSeconds(1 / 60, 1.2));
      fastFrames++;
    }
    assert.ok(fastFrames < slowFrames, `${base.shotType} 1.2x 应快于 0.9x`);
    close(fastFrames / slowFrames, 0.9 / 1.2, 0.05);
    close(slow.pos.z, landing.z, 1e-6);
    close(fast.pos.z, landing.z, 1e-6);
    close(speedMpsToKmh(Math.hypot(...Object.values(base.vel))),
      Math.round(Math.hypot(...Object.values(base.vel)) * 3.6));
  }

  const player = createPlayerState('near');
  player.x = 0;
  player.z = 3.6;
  const active = createShuttleState({ inFlight: true, lastHitter: 'far', vel: { x: 0, y: 0, z: 5 } });
  const border = { side: 'near', inBounds: true, x: 1.2, z: 3.25, time: 1.25 * getFlightRate(0.9) };
  assert.equal(applySoftMoveAssist(player, 0.6, 0.8, active, border, { gameSpeed: 0.9 }).assisted, true);
  assert.equal(applySoftMoveAssist(player, 0.6, 0.8, active, border, { gameSpeed: 1.2 }).assisted, true);
  const lateForSlow = { ...border, time: 1.25 * getFlightRate(1.1) };
  assert.equal(applySoftMoveAssist(player, 0.6, 0.8, active, lateForSlow, { gameSpeed: 0.9 }).assisted, false);
  assert.equal(applySoftMoveAssist(player, 0.6, 0.8, active, lateForSlow, { gameSpeed: 1.2 }).assisted, true);
});
