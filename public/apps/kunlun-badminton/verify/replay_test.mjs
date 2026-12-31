import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HIGHLIGHT_LABELS, createReplayBuffer, createReplayController,
  shouldTriggerHighlight, speedMpsToKmh,
} from '../src/replay.js';

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);
}

function snapshot(t, event = null) {
  return {
    t,
    near: { x: t, z: 4 - t, vx: 1, vz: -1, facing: -1, action: 'idle',
      swingProgress: 0, stamina: 1, energy: 35 },
    far: { x: -t, z: t - 5, vx: -1, vz: 1, facing: 1, action: 'run',
      swingProgress: 0, stamina: 0.6, energy: 10 },
    shuttle: { x: 2 * t, y: 3 - t, z: 6 - 8 * t, vx: 2, vy: -1, vz: -8,
      active: true, inPlay: true, shotType: 'clear', quality: 0.8 },
    netVib: t, event,
  };
}

const smash = shouldTriggerHighlight({ shotType: 'smash', speed: 95, side: 'near' });

test('自定义容量按时间覆盖最旧帧，reset 清空旧事件', () => {
  const buffer = createReplayBuffer({ fps: 4, durationSec: 0.75 });
  for (let i = 0; i < 8; i++) buffer.pushFrame(snapshot(i / 4, smash));
  assert.equal(buffer.getCount(), 3);
  assert.deepEqual(buffer.getFramesOrdered().map(f => f.t), [1.25, 1.5, 1.75]);
  buffer.reset();
  assert.equal(buffer.getCount(), 0);
  assert.deepEqual(buffer.getFramesOrdered(), []);
  buffer.pushFrame(snapshot(0));
  assert.deepEqual(buffer.getFramesOrdered(), [snapshot(0)]);
});

test('默认 180 个槽位、双方球员、球和有序视图在多轮写入后仍复用原对象', () => {
  const buffer = createReplayBuffer();
  const input = snapshot(0);
  for (let i = 0; i < 180; i++) {
    input.t = i / 60;
    buffer.pushFrame(input);
  }
  const view = buffer.getFramesOrdered();
  assert.equal(new Set(view).size, 180);
  const slots = view.map(f => [f, f.near, f.far, f.shuttle]);
  for (const key of ['near', 'far', 'shuttle']) {
    assert.equal(new Set(view.map(f => f[key])).size, 180);
    input[key].x = 42;
    assert.equal(Math.abs(view[0][key].x), 0);
  }
  for (let i = 180; i < 1000; i++) {
    input.t = i / 60;
    buffer.pushFrame(input);
    assert.equal(buffer.getFramesOrdered(), view);
    const last = view.at(-1);
    const slot = slots[i % 180];
    assert.equal(last, slot[0]);
    assert.equal(last.near, slot[1]);
    assert.equal(last.far, slot[2]);
    assert.equal(last.shuttle, slot[3]);
    assert.equal(view[0].t, (i - 179) / 60);
  }
});

test('普通球速按单位换算，精彩球速限制在各自的整数区间', () => {
  assert.equal(speedMpsToKmh(20.2), 73);
  assert.equal(speedMpsToKmh(348 / 3.6, 'smash'), 348);
  for (const [type, min, max] of [
    ['smash', 260, 420], ['blade_burst', 360, 460], ['net_kill', 210, 330],
    ['dive_save', 180, 310], ['parry', 180, 310],
  ]) {
    assert.equal(speedMpsToKmh(1, type), min);
    assert.equal(speedMpsToKmh(200, type), max);
    assert.ok(Number.isInteger(speedMpsToKmh(77.3, type)));
  }
});

test('按球路、质量或标志判定精彩击球，保留原球路和独立击球点', () => {
  assert.ok(Object.isFrozen(HIGHLIGHT_LABELS));
  assert.equal(shouldTriggerHighlight(null), null);
  assert.equal(shouldTriggerHighlight({ shotType: 'drive', quality: 0.9 }), null);
  for (const type of ['smash', 'net_kill', 'dive_save', 'blade_burst']) {
    assert.equal(shouldTriggerHighlight({ shotType: type }).reason, type);
  }
  for (const [extra, reason] of [
    [{ quality: 'perfect' }, 'smash'], [{ quality: 'parry' }, 'parry'],
    [{ quality: 'blade_burst' }, 'blade_burst'], [{ isBladeBurst: true }, 'blade_burst'],
    [{ isParry: true }, 'parry'], [{ isNetKill: true }, 'net_kill'], [{ isDiveSave: true }, 'dive_save'],
  ]) {
    const hit = shouldTriggerHighlight({ shotType: 'drive', ...extra });
    assert.equal(hit.reason, reason);
    assert.equal(hit.shotType, 'drive');
    assert.equal(hit.label, HIGHLIGHT_LABELS[reason]);
  }
  const pos = { x: 1, y: 0.7, z: -2 };
  const hit = shouldTriggerHighlight({ shotType: 'drive', side: 'far', speedMps: 70, isParry: true, pos });
  pos.y = 0;
  assert.deepEqual(hit, { reason: 'parry', label: 'PARRY 极限弹反', shotType: 'drive',
    speedKmh: 252, side: 'far', hitPos: { x: 1, y: 0.7, z: -2 } });
});

test('按不等间隔的时间戳插值，回放期间继续录像不会改写已选片段', () => {
  const buffer = createReplayBuffer({ fps: 3, durationSec: 1 });
  buffer.pushFrame(snapshot(0));
  buffer.pushFrame(snapshot(0.2));
  const end = snapshot(1, smash);
  end.shuttle.shotType = 'smash';
  buffer.pushFrame(end);
  const controller = createReplayController(buffer);
  assert.ok(controller.start(smash, { durationSec: 1, slowScale: 1 }));
  for (let i = 2; i <= 5; i++) buffer.pushFrame(snapshot(i));
  const { frame } = controller.step(0.4);
  close(frame.near.x, 0.4);
  close(frame.near.z, 3.6);
  close(frame.far.x, -0.4);
  close(frame.far.z, -4.6);
  close(frame.shuttle.x, 0.8);
  close(frame.shuttle.y, 2.6);
  close(frame.shuttle.z, 2.8);
  close(frame.netVib, 0.4);
  assert.equal(frame.shuttle.shotType, 'clear');
  assert.equal(controller.step(0.6).newlyTriggeredEvent, smash);
});

test('默认 0.35 倍速按真实时间结束，跳过事件所在帧也只触发一次', () => {
  const buffer = createReplayBuffer();
  const replay = createReplayController(buffer);
  assert.equal(replay.start(smash), false);
  assert.equal(replay.step(0), null);
  for (let i = 0; i <= 120; i++) buffer.pushFrame(snapshot(i / 60, i === 99 ? smash : null));
  assert.ok(replay.start(smash));
  assert.deepEqual(replay.getInfo(), { active: true, progress: 0, highlight: smash, slowScale: 0.35 });
  const startTime = replay.step(0).frame.t;
  const first = replay.step(1);
  close(first.frame.t - startTime, 0.35);
  close(first.progress, 1 / 2.2);
  assert.equal(first.newlyTriggeredEvent, null);
  assert.equal(replay.step(0.3).newlyTriggeredEvent, smash);
  assert.equal(replay.step(0).newlyTriggeredEvent, null);
  const last = replay.step(10);
  assert.equal(last.newlyTriggeredEvent, null);
  assert.equal(last.finished, true);
  assert.equal(last.active, false);
  assert.equal(last.duration, 2.2);
  assert.equal(last.elapsed, 2.2);
  assert.equal(last.progress, 1);
  assert.equal(replay.isActive(), false);
  assert.equal(replay.getInfo(), null);
  assert.equal(replay.step(0.1), null);
});

test('lookback 边界在两帧之间时仍精确取样，跳过旧事件并支持手动停止', () => {
  const buffer = createReplayBuffer();
  buffer.pushFrame(snapshot(0, smash));
  buffer.pushFrame(snapshot(1));
  const replay = createReplayController(buffer);
  assert.ok(replay.start(smash, { lookbackSec: 0.25 }));
  const first = replay.step(0);
  close(first.frame.t, 0.75);
  close(first.frame.shuttle.z, 0);
  assert.equal(first.newlyTriggeredEvent, null);
  replay.stop();
  assert.equal(replay.isActive(), false);
  assert.equal(replay.step(1), null);
});

test('重启后从头派发事件，单次跨过两拍时按顺序各派发一次', () => {
  const buffer = createReplayBuffer();
  const first = { type: 'hit', shotType: 'clear' };
  buffer.pushFrame(snapshot(0, first));
  buffer.pushFrame(snapshot(0.2, smash));
  buffer.pushFrame(snapshot(0.6));
  const replay = createReplayController(buffer);
  for (let i = 0; i < 2; i++) {
    assert.ok(replay.start(smash));
    assert.equal(replay.step(0.7).newlyTriggeredEvent, first);
    assert.equal(replay.step(0.01).newlyTriggeredEvent, smash);
    assert.equal(replay.step(0.01).newlyTriggeredEvent, null);
    replay.stop();
  }
});

test('空缓冲演示完整播放 1.6 秒素材，重杀一次，以 348 km/h 出拍并过网落界内', () => {
  const buffer = createReplayBuffer();
  const replay = createReplayController(buffer);
  assert.ok(replay.startDemo());
  const { highlight } = replay.getInfo();
  assert.equal(highlight.label, 'SMASH 重杀');
  assert.equal(highlight.speedKmh, 348);
  let hits = 0, crossed = false;
  let previousZ, last;
  for (let i = 0; i < 360 && replay.isActive(); i++) {
    last = replay.step(1 / 60);
    const s = last.frame.shuttle;
    if (last.newlyTriggeredEvent) {
      hits++;
      assert.equal(last.newlyTriggeredEvent.shotType, 'smash');
      assert.equal(last.newlyTriggeredEvent.quality, 'perfect');
      assert.deepEqual(last.newlyTriggeredEvent.pos, { x: 0.85, y: 2.95, z: 3.7 });
      assert.equal(s.shotType, 'smash');
      close(Math.hypot(s.vx, s.vy, s.vz) * 3.6, 348);
    }
    if (previousZ > 0 && s.z <= 0) {
      assert.equal(hits, 1);
      assert.ok(s.y > 1.55);
      crossed = true;
    }
    previousZ = s.z;
  }
  assert.equal(hits, 1);
  assert.ok(crossed && last.finished);
  close(last.frame.t, 1.6);
  close(last.frame.shuttle.y, 0);
  assert.ok(last.frame.shuttle.z >= -6.7 && last.frame.shuttle.z < 0);
  assert.ok(Math.abs(last.frame.shuttle.x) < 2.59);
  assert.equal(buffer.getCount(), 0);
});
