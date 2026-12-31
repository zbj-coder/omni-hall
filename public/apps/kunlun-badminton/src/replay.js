import { flightSeconds, createShuttleState, stepShuttle } from '../shared/physics.js';

export const HIGHLIGHT_LABELS = Object.freeze({
  smash: 'SMASH 重杀',
  net_kill: 'NET KILL 扑杀',
  dive_save: 'DIVE SAVE 鱼跃扑救',
  parry: 'PARRY 极限弹反',
  blade_burst: 'BLADE BURST 羽刃必杀',
});

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, u) => a + (b - a) * u;

export function speedMpsToKmh(mps, shotType = 'clear') {
  const kmh = Number.isFinite(mps) ? Math.max(0, Math.round(mps * 3.6)) : 0;
  switch (shotType) {
    case 'smash': return clamp(kmh, 260, 420);
    case 'blade_burst': return clamp(kmh, 360, 460);
    case 'net_kill': return clamp(kmh, 210, 330);
    case 'dive_save':
    case 'parry': return clamp(kmh, 180, 310);
    default: return kmh;
  }
}

export function shouldTriggerHighlight(hitInfo) {
  if (!hitInfo) return null;
  const { shotType, quality, isBladeBurst, isParry, isDiveSave, isNetKill } = hitInfo;
  let reason;
  if (isBladeBurst || shotType === 'blade_burst' || quality === 'blade_burst') reason = 'blade_burst';
  else if (isParry || quality === 'parry') reason = 'parry';
  else if (isDiveSave || shotType === 'dive_save') reason = 'dive_save';
  else if (isNetKill || shotType === 'net_kill') reason = 'net_kill';
  else if (shotType === 'smash' || quality === 'perfect') reason = 'smash';
  else return null;

  const pos = hitInfo.hitPos ?? hitInfo.pos;
  const speed = hitInfo.speedMps ?? hitInfo.speed ?? hitInfo.speedKmh / 3.6;
  return {
    reason, label: HIGHLIGHT_LABELS[reason], shotType: shotType ?? reason,
    speedKmh: speedMpsToKmh(speed, reason), side: hitInfo.side ?? 'near',
    hitPos: { x: pos?.x ?? 0, y: pos?.y ?? 0, z: pos?.z ?? 0 },
  };
}

function playerFrame(facing) {
  return { x: 0, z: 0, vx: 0, vz: 0, facing, action: 'idle', swingProgress: 0, stamina: 1, energy: 0 };
}

function createFrame() {
  return {
    t: 0, near: playerFrame(-1), far: playerFrame(1),
    shuttle: { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
      active: false, inPlay: false, shotType: null, quality: 0 },
    netVib: 0, event: null,
  };
}

function copyPlayer(out, p, facing) {
  out.x = p.x;
  out.z = p.z;
  out.vx = p.vx ?? 0;
  out.vz = p.vz ?? 0;
  out.facing = p.facing ?? facing;
  out.action = p.action ?? 'idle';
  out.swingProgress = p.swingProgress ?? 0;
  out.stamina = p.stamina ?? 1;
  out.energy = p.energy ?? 0;
}

function copyFrame(out, src) {
  out.t = src.t;
  copyPlayer(out.near, src.near, -1);
  copyPlayer(out.far, src.far, 1);
  for (const key of ['nearPartner', 'farPartner']) {
    if (src[key]) copyPlayer(out[key] ??= {}, src[key], key === 'nearPartner' ? -1 : 1);
    else out[key] = null;
  }
  const s = src.shuttle, dest = out.shuttle;
  dest.x = s.x;
  dest.y = s.y;
  dest.z = s.z;
  dest.vx = s.vx ?? 0;
  dest.vy = s.vy ?? 0;
  dest.vz = s.vz ?? 0;
  dest.active = s.active ?? true;
  dest.inPlay = s.inPlay ?? true;
  dest.shotType = s.shotType ?? null;
  dest.quality = s.quality ?? 0;
  out.netVib = src.netVib ?? 0;
  // 事件由击球时创建，视为只读。录像不持有可变的球员或球对象。
  out.event = src.event ?? null;
}

export function createReplayBuffer({ fps = 60, durationSec = 3.0 } = {}) {
  const capacity = Math.max(1, Math.round(fps * durationSec));
  const ring = Array.from({ length: capacity }, createFrame);
  const ordered = [];
  let next = 0, count = 0;

  function pushFrame(snapshot) {
    copyFrame(ring[next], snapshot);
    next = (next + 1) % capacity;
    if (count < capacity) count++;
  }

  // 返回借用的视图。只在读取时整理引用，写入始终为 O(1)。
  function getFramesOrdered() {
    const first = count === capacity ? next : 0;
    for (let i = 0; i < count; i++) ordered[i] = ring[(first + i) % capacity];
    return ordered;
  }

  function reset() {
    for (let i = 0; i < count; i++) ring[i].event = null;
    next = count = ordered.length = 0;
  }

  return { reset, pushFrame, getCount: () => count, getFramesOrdered };
}

function interpolatePlayer(out, a, b, u) {
  out.x = lerp(a.x, b.x, u);
  out.z = lerp(a.z, b.z, u);
  if (a.action === b.action) out.swingProgress = lerp(a.swingProgress, b.swingProgress, u);
}

function sample(out, a, b, t) {
  // 球路、速度与动作在击球帧切换，避免提前显示反向的出球速度。
  copyFrame(out, a);
  if (a.t >= b.t) return;
  const u = clamp((t - a.t) / (b.t - a.t), 0, 1);
  out.t = t;
  interpolatePlayer(out.near, a.near, b.near, u);
  interpolatePlayer(out.far, a.far, b.far, u);
  for (const key of ['nearPartner', 'farPartner']) {
    if (a[key] && b[key]) interpolatePlayer(out[key], a[key], b[key], u);
  }
  out.shuttle.x = lerp(a.shuttle.x, b.shuttle.x, u);
  out.shuttle.y = lerp(a.shuttle.y, b.shuttle.y, u);
  out.shuttle.z = lerp(a.shuttle.z, b.shuttle.z, u);
  out.netVib = lerp(a.netVib, b.netVib, u);
}

const DEMO_FPS = 60;
const DEMO_SECONDS = 1.6;
const SLOW_SCALE = 0.35;
const TIME_EPSILON = 1e-9;

function buildDemo(frames, fallbackState) {
  const hit = { x: 0.85, y: 2.95, z: 3.7 };
  const speed = 348 / 3.6;
  const event = { type: 'hit', side: 'near', shotType: 'smash', quality: 'perfect',
    speedMps: speed, speedKmh: 348, pos: hit };
  const highlight = shouldTriggerHighlight(event);
  const flight = createShuttleState({
    pos: { ...hit }, inFlight: true,
    vel: { x: -24, y: -24, z: -Math.sqrt(speed * speed - 2 * 24 * 24) },
  });
  const near = fallbackState?.near ?? fallbackState?.nearPlayer;
  const far = fallbackState?.far ?? fallbackState?.farPlayer;
  const contact = 72; // 1.2 秒腾空重杀，余下 0.4 秒由实战物理计算。
  for (let i = 0; i <= DEMO_SECONDS * DEMO_FPS; i++) {
    const f = frames[i] ??= createFrame();
    const t = f.t = i / DEMO_FPS;
    const dt = (i - contact) / DEMO_FPS;
    f.event = i === contact ? event : null;
    f.netVib = 0;
    const windup = clamp((dt + 0.22) / 0.44, 0, 1);
    const approach = Math.min(t, 1);
    const chase = Math.max(0, dt);
    copyPlayer(f.near, {
      x: lerp(-0.5, 0.55, approach), z: lerp(3.1, 4, approach),
      vx: approach < 1 ? 1.05 : 0, vz: approach < 1 ? 0.9 : 0,
      action: windup > 0 && windup < 1 ? 'jump_smash' : approach < 1 ? 'run' : 'idle',
      swingProgress: windup < 1 ? windup : 0, stamina: near?.stamina, energy: near?.energy,
    }, -1);
    copyPlayer(f.far, {
      x: 0.4 - 3.5 * chase, z: -4 - 1.5 * chase,
      vx: dt < 0 ? 0 : -3.5, vz: dt < 0 ? 0 : -1.5,
      action: dt < 0 ? 'idle' : 'run', stamina: far?.stamina, energy: far?.energy,
    }, 1);
    const s = f.shuttle;
    if (dt < 0) {
      // 高远来球在击球点连续衔接出拍轨迹。
      const flightDt = flightSeconds(dt);
      s.x = hit.x + flightDt;
      s.y = hit.y - 4 * flightDt - 4.905 * flightDt * flightDt;
      s.z = hit.z + 6 * flightDt;
      s.vx = 1;
      s.vy = -4 - 9.81 * flightDt;
      s.vz = 6;
      s.shotType = 'clear';
      s.quality = 0.8;
    } else {
      if (i > contact) stepShuttle(flight, flightSeconds(1 / DEMO_FPS));
      s.x = flight.pos.x;
      s.y = flight.pos.y;
      s.z = flight.pos.z;
      s.vx = flight.vel.x;
      s.vy = flight.vel.y;
      s.vz = flight.vel.z;
      s.shotType = 'smash';
      s.quality = 'perfect';
    }
    s.active = true;
    s.inPlay = flight.inFlight;
  }
  return highlight;
}

export function createReplayController(buffer) {
  // 回放独立持有选中片段，联机继续录像也不会覆盖它。后续回放复用这些槽位。
  const frames = [];
  const frame = createFrame();
  let active = false, highlight, startTime, duration, slowScale, elapsed;
  let last, cursor, nextEvent;

  function begin(hit, from, endIndex, seconds, scale) {
    highlight = hit;
    startTime = from;
    duration = seconds;
    slowScale = scale;
    last = endIndex;
    elapsed = cursor = nextEvent = 0;
    while (nextEvent <= last && frames[nextEvent].t < from - TIME_EPSILON) nextEvent++;
    active = true;
    return true;
  }

  function start(hit, { durationSec = 2.2, slowScale = SLOW_SCALE, lookbackSec = 1.6 } = {}) {
    if (!hit || !(durationSec > 0 && slowScale > 0 && lookbackSec > 0)) return false;
    const source = buffer.getFramesOrdered();
    if (source.length < 2) return false;
    const end = source.length - 1;
    const latest = source[end].t;
    const earliest = Math.max(source[0].t, latest - lookbackSec);
    const span = durationSec * slowScale;
    // 在回看范围内尽量让最近一次击球位于中间，无事件时取最后一段。
    let from = Math.max(earliest, latest - span);
    for (let i = end; i >= 0 && source[i].t >= earliest; i--) {
      if (source[i].event) {
        from = clamp(source[i].t - span / 2, earliest, from);
        break;
      }
    }
    let first = end;
    while (first > 0 && source[first].t > from) first--;
    for (let i = first; i <= end; i++) copyFrame(frames[i - first] ??= createFrame(), source[i]);
    return begin(hit, from, end - first, durationSec, slowScale);
  }

  function startDemo(fallbackState) {
    const hit = buildDemo(frames, fallbackState);
    return begin(hit, 0, DEMO_SECONDS * DEMO_FPS, DEMO_SECONDS / SLOW_SCALE, SLOW_SCALE);
  }

  // dt 和 duration 是播放秒数，frame.t 是录像时间。frame 在下一次 step 时复用。
  function step(dt) {
    if (!active) return null;
    if (Number.isFinite(dt) && dt > 0) elapsed += dt;
    if (elapsed + TIME_EPSILON >= duration) {
      elapsed = duration;
      active = false;
    }
    const t = Math.min(frames[last].t, startTime + elapsed * slowScale);
    while (cursor < last && frames[cursor + 1].t <= t + TIME_EPSILON) cursor++;
    sample(frame, frames[cursor], frames[Math.min(last, cursor + 1)], t);
    // 独立事件游标兼顾低帧率跨帧和慢放多次采样同一帧。
    let newlyTriggeredEvent = null;
    while (nextEvent <= cursor && !newlyTriggeredEvent) {
      newlyTriggeredEvent = frames[nextEvent++].event;
    }
    return { active, finished: !active, progress: elapsed / duration, elapsed, duration,
      slowScale, highlight, frame, newlyTriggeredEvent };
  }

  function getInfo() {
    return active ? { active, progress: elapsed / duration, highlight, slowScale } : null;
  }

  return { start, startDemo, step, stop() { active = false; }, isActive: () => active, getInfo };
}
