// 球场坐标用米，速度用 m/s，dt 用秒。near 向 -Z 击球，far 向 +Z 击球。
export const COURT = Object.freeze({
  LENGTH: 13.4, HALF_LENGTH: 6.7,
  SINGLES_WIDTH: 5.18, HALF_SINGLES_WIDTH: 2.59,
  DOUBLES_WIDTH: 6.10, HALF_DOUBLES_WIDTH: 3.05,
  NET_HEIGHT_CENTER: 1.524, NET_HEIGHT_POST: 1.55,
  SHORT_SERVICE_LINE: 1.98, LONG_SERVICE_DOUBLES: 5.94,
});

export const PHYSICS = Object.freeze({
  DT: 1 / 120, FLIGHT_RATE: 0.84, GRAVITY: 9.81, DRAG_K: 0.22, SHUTTLE_RADIUS: 0.035,
  PLAYER_REACH_X: 1.55, PLAYER_REACH_Z: 1.45, PLAYER_REACH_Y: 2.95,
  PLAYER_SPEED: 5.4, MATCH_WIN_SCORE: 11, MATCH_MAX_SCORE: 15,
});

export const GAME_SPEED_DEFAULT = 0.9;
export const GAME_SPEED_MIN = 0.7;
export const GAME_SPEED_MAX = 1.2;
export const GAME_SPEED_STEP = 0.1;
export const GAME_SPEED_OPTIONS = Object.freeze([0.7, 0.8, 0.9, 1.0, 1.1, 1.2]);

export const SHOT_TYPES = Object.freeze(['clear', 'drive', 'drop', 'smash', 'net', 'feint', 'serve']);

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function normalizeGameSpeed(value) {
  const num = typeof value === 'number'
    ? value
    : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN);
  if (!Number.isFinite(num)) return GAME_SPEED_DEFAULT;
  return Math.round(clamp(num, GAME_SPEED_MIN, GAME_SPEED_MAX) * 10) / 10;
}

export function getFlightRate(gameSpeed = GAME_SPEED_DEFAULT) {
  const speed = normalizeGameSpeed(gameSpeed);
  return speed === GAME_SPEED_DEFAULT
    ? PHYSICS.FLIGHT_RATE
    : PHYSICS.FLIGHT_RATE * (speed / GAME_SPEED_DEFAULT);
}
const sideSign = side => side === 'near' ? 1 : -1;
const opponent = side => side === 'near' ? 'far' : 'near';
const sideAt = z => z > 0 ? 'near' : 'far';
const magnitude = v => Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);

export function getNetHeightAt(x) {
  const t = clamp(x / COURT.HALF_DOUBLES_WIDTH, -1, 1);
  return COURT.NET_HEIGHT_CENTER + (COURT.NET_HEIGHT_POST - COURT.NET_HEIGHT_CENTER) * t * t;
}

export function createShuttleState(overrides = {}) {
  const pos = { x: 0, y: 1.1, z: 3, ...overrides.pos };
  const vel = { x: 0, y: 0, z: 0, ...overrides.vel };
  return {
    durability: 100, frayed: false, needsChange: false, isFrameShot: false, outError: null, timingGrade: null,
    receiveDifficulty: 0.5, opportunityBall: false, burst: false, burstShotType: null,
    positioningScore: null, positioningGrade: null, missedByPosition: false,
    inFlight: false, lastHitter: null, shotType: null, actionType: null, quality: 0,
    strokeHand: null, lastHitMeta: null, netSpin: 0, isFeint: false, feintDeception: 0,
    feintSteps: 0, releaseVelocity: null, matchFormat: 'singles',
    hitTime: 0, speed: magnitude(vel), touchedNet: false, ...overrides, pos, vel,
  };
}

export function replaceShuttle(shuttle, matchState) {
  Object.assign(shuttle, { durability: 100, frayed: false, needsChange: false });
  matchState.shuttleChanges = (matchState.shuttleChanges ?? 0) + 1;
}

const resting = {
  swingCooldown: 0, lastSwingResult: null,
  footworkState: 'idle', footworkTimer: 0, footworkDirX: 0, footworkDirZ: 0,
  feintCooldown: 0, staggerTimer: 0, isExhausted: false, jumpHeightScale: 1,
};

export function createPlayerState(side, options = {}) {
  const sign = sideSign(side);
  const player = {
    side, slot: options.slot ?? side, role: options.role ?? 'singles',
    x: 0, z: sign * 3.6, vx: 0, vz: 0, recentSpeed: 0, facing: -sign,
    swingTimer: 0, swingType: null, stamina: 1, energy: 0, ...resting,
  };
  applyLoadoutToPlayer(player, options);
  return player;
}

export function detectStrokeHand(player, shuttlePos) {
  const dominant = sideSign(player.side) * (player.handedness === 'left' ? -1 : 1);
  return (shuttlePos.x - player.x) * dominant < 0 ? 'backhand' : 'forehand';
}

// 对外按百分制，旧版玩家状态与 HUD 继续使用 0..1。
export function getStaminaSpeedFactor(stamina) {
  const t = clamp(stamina / 60, 0, 1);
  return 0.68 + 0.32 * t * t * (3 - 2 * t);
}

function setStep(player, state, duration, x = 0, z = 0) {
  const length = Math.hypot(x, z) || 1;
  player.footworkState = state;
  player.footworkTimer = duration;
  player.footworkDirX = x / length;
  player.footworkDirZ = z / length;
}

export function triggerSplitStep(player) {
  setStep(player, 'split', 0.22);
}

function statScale(value, min = 0.88, max = 1.37) {
  return Number.isFinite(value) ? clamp(value, min, max) : 1;
}

// 60 分保留旧版 0.8 熟练度，避免原始分值与装备倍率相乘导致提前封顶。
function shotSkill(player) {
  return clamp(0.8 + 0.001 * ((player?.attrs?.technique ?? 60) - 60)
    + 0.5 * (statScale(player?.techniqueScale) - 1), 0, 1);
}

export function applyLoadoutToPlayer(player, stats) {
  player.handedness = stats?.handedness === 'left' ? 'left' : 'right';
  player.attrs = { power: 60, speed: 60, stamina: 60, technique: 60, ...stats?.attrs };
  player.effectiveAttrs = { ...player.attrs, ...stats?.effectiveAttrs };
  player.burstSpec = stats?.burstSpec;
  for (const key of ['sweetSpotScale', 'accuracyScale', 'swingSpeedScale', 'staminaRecoveryScale']) {
    player[key] = statScale(stats?.[key]);
  }
  player.techniqueScale = statScale(stats?.techniqueScale);
  player.deceptionScale = statScale(stats?.deceptionScale);
  player.backhandScale = statScale(stats?.backhandScale);
  player.moveSpeedScale = statScale(stats?.moveSpeedScale);
  player.powerScale = statScale(stats?.powerScale);
  player.netControlScale = statScale(stats?.netControlScale);
  player.staminaDrainScale = statScale(stats?.staminaDrainScale, 0.65, 1.15);
}

// 主循环每帧独立结算一次，包括未调用 updatePlayerMovement 的静止帧。
export function updatePlayerStamina(player, inputX, inputZ, dt) {
  if (!(dt > 0) || !Number.isFinite(dt)) return;
  const rate = Math.hypot(inputX, inputZ) > 0.35 ? -0.085 * (player.staminaDrainScale || 1) : 0.24 * (player.staminaRecoveryScale || 1);
  player.stamina = clamp((player.stamina ?? 1) + rate * dt, 0, 1);
  player.isExhausted = player.stamina < 0.25;
}

export function canTriggerBurst(player) {
  return Boolean(player && (player.energy ?? 0) >= 100);
}

export function addBladeEnergy(player, amount) {
  if (!player || !Number.isFinite(amount)) return;
  player.energy = clamp((player.energy ?? 0) + amount, 0, 100);
}

export function createMatchState(options = {}) {
  return {
    matchFormat: options.matchFormat === 'doubles' ? 'doubles' : 'singles',
    gameSpeed: normalizeGameSpeed(options.gameSpeed),
    shuttleChanges: 0, serveType: ['high', 'flick'].includes(options.serveType) ? options.serveType : 'short',
    score: { near: 0, far: 0, ...options.score },
    winScore: options.winScore ?? PHYSICS.MATCH_WIN_SCORE,
    maxScore: options.maxScore ?? PHYSICS.MATCH_MAX_SCORE,
    server: options.server ?? 'near', phase: 'serve', winner: null, rallyCount: 0,
    stats: { nearSmashes: 0, nearPerfects: 0, nearParries: 0, longestRally: 0 },
  };
}

// 保留不足一个物理帧的时间，避免渲染帧率改变轨迹或给网络消息添加字段。
const participants = new WeakMap();
const remainders = new WeakMap();

export function resetForServe(matchState, nearPlayer, farPlayer, shuttle) {
  participants.set(matchState, [nearPlayer, farPlayer]);
  const server = matchState.server === 'near' ? nearPlayer : farPlayer;
  const serviceX = matchState.score[server.side] % 2 === 0 ? 0.8 : -0.8;
  for (const player of [nearPlayer, farPlayer]) {
    const sign = sideSign(player.side);
    // 换发时恢复体力和站位，保留本场装备和跨回合积攒的能量。
    Object.assign(player, {
      x: sign * serviceX, z: sign * (player === server ? 3.05 : 3.85),
      vx: 0, vz: 0, recentSpeed: 0, facing: -sign, swingTimer: 0, swingType: null, stamina: 1, ...resting,
    });
  }
  Object.assign(shuttle, createShuttleState({
    durability: shuttle.durability ?? 100, frayed: !!shuttle.frayed, needsChange: !!shuttle.needsChange,
    pos: { x: server.x, y: 1.1, z: server.z - sideSign(server.side) * 0.35 },
  }));
  remainders.delete(shuttle);
  matchState.phase = 'serve';
  matchState.rallyCount = 0;
}

export function resetForServeDoubles(matchState, players, shuttle) {
  const order = ['near_1', 'near_2', 'far_1', 'far_2'];
  const slots = Array.isArray(players)
    ? Object.fromEntries(players.map((p, i) => [order.includes(p.slot) ? p.slot : order[i], p]))
    : players;
  const { near_1, near_2, far_1, far_2 } = slots;
  matchState.matchFormat = 'doubles';
  resetForServe(matchState, near_1, far_1, shuttle);
  shuttle.matchFormat = 'doubles';
  participants.set(matchState, [near_1, near_2, far_1, far_2]);
  for (const [front, back] of [[near_1, near_2], [far_1, far_2]]) {
    front.slot = front.side + '_1';
    front.role = 'front';
    Object.assign(back, resting, {
      slot: front.side + '_2', role: 'back', x: -front.x, z: sideSign(front.side) * 5.1,
      vx: 0, vz: 0, recentSpeed: 0, swingTimer: 0, swingType: null, stamina: 1,
    });
  }
}

export function isInBounds(x, z, side, matchFormat = 'singles', isServe = false) {
  const doubles = matchFormat === 'doubles';
  const service = doubles && isServe;
  return Math.abs(x) <= (doubles ? COURT.HALF_DOUBLES_WIDTH : COURT.HALF_SINGLES_WIDTH)
    && Math.abs(z) <= (service ? COURT.LONG_SERVICE_DOUBLES : COURT.HALF_LENGTH)
    && (!service || Math.abs(z) >= COURT.SHORT_SERVICE_LINE)
    && (!side || z * sideSign(side) > 0);
}

// 半步重力 + 整步二次阻力 + 半步重力。纯阻力段的解析解
// v(t) = v0 / (1 + k|v0|t) 同时给出位移，重杀初速很高时也不会反向。
const halfGravity = PHYSICS.GRAVITY * PHYSICS.DT / 2;
function integrate(p, v, wear = 0) {
  v.y -= halfGravity;
  const speed = magnitude(v);
  // 以空间相位模拟羽裙摆动，预测和不同渲染帧率下的实飞共用同一扰动。
  if (wear && speed > 4) {
    v.x += wear * Math.min(2, (speed - 4) * 0.15) * Math.sin(9 * p.z + 5 * p.y) * PHYSICS.DT;
  }
  const drag = PHYSICS.DRAG_K * (1 + 0.24 * wear) * speed;
  const factor = 1 + drag * PHYSICS.DT;
  const travel = drag ? Math.log1p(drag * PHYSICS.DT) / drag : PHYSICS.DT;
  p.x += v.x * travel;
  p.y += v.y * travel;
  p.z += v.z * travel;
  v.x /= factor;
  v.y = v.y / factor - halfGravity;
  v.z /= factor;
}

// 预测和实飞共用事件检测。按子步内先后顺序处理网面和地面交点。
function advance(p, v, steps, result, flight) {
  const wear = flight.frayed ? clamp((35 - flight.durability) / 35, 0, 1) : 0;
  let apexY = p.y;
  for (let i = 0; i < steps; i++) {
    const x = p.x, y = p.y, z = p.z;
    // 假动作先展示反向引拍，停顿结束才释放真实速度。预测使用独立计数副本。
    if (flight.feintSteps > 0) {
      if (--flight.feintSteps === 0) Object.assign(v, flight.releaseVelocity);
      continue;
    }
    if (flight.netSpin) v.x += flight.netSpin * PHYSICS.DT;
    integrate(p, v, wear);
    apexY = Math.max(apexY, p.y);
    const ground = p.y <= 0 ? y / (y - p.y) : Infinity;
    if ((z > 0 && p.z <= 0) || (z < 0 && p.z >= 0) || (z === 0 && p.z !== 0)) {
      const net = z / (z - p.z);
      if (net <= ground) {
        const netX = x + (p.x - x) * net;
        const netY = y + (p.y - y) * net;
        const height = getNetHeightAt(netX);
        if (Math.abs(netX) <= COURT.HALF_DOUBLES_WIDTH && netY <= height + PHYSICS.SHUTTLE_RADIUS) {
          result.hitNet = true;
          result.netClip = netY >= height - PHYSICS.SHUTTLE_RADIUS;
          Object.assign(p, { x: netX, y: netY, z: 0 });
          // 触网即死球，调用方统一在 landed 时结算。
          result.landed = true;
          result.landPos = { ...p };
          return { time: (i + net) * PHYSICS.DT, apexY };
        }
        result.crossedNet = true;
      }
    }
    if (ground <= 1) {
      p.x = x + (p.x - x) * ground;
      p.z = z + (p.z - z) * ground;
      p.y = 0;
      result.landed = true;
      result.landPos = { ...p };
      return { time: (i + ground) * PHYSICS.DT, apexY };
    }
  }
  return { time: steps * PHYSICS.DT, apexY };
}

function emptyResult() {
  return { landed: false, landPos: null, hitNet: false, netClip: false, crossedNet: false };
}

// 仅在实时入口换算，预测、固定步长和球速仍用物理时间。
export function flightSeconds(realSeconds, gameSpeed = GAME_SPEED_DEFAULT) {
  return realSeconds * getFlightRate(gameSpeed);
}

export function stepShuttle(shuttle, dt = PHYSICS.DT) {
  const result = emptyResult();
  if (!shuttle.inFlight || !(dt > 0) || !Number.isFinite(dt)) return result;
  const elapsed = (remainders.get(shuttle) ?? 0) + dt;
  const steps = Math.floor(elapsed / PHYSICS.DT + 1e-10);
  remainders.set(shuttle, elapsed - steps * PHYSICS.DT);
  advance(shuttle.pos, shuttle.vel, steps, result, shuttle);
  if (result.hitNet || result.landed) {
    shuttle.inFlight = false;
    shuttle.touchedNet = result.hitNet;
    Object.assign(shuttle.vel, { x: 0, y: 0, z: 0 });
    remainders.delete(shuttle);
  }
  shuttle.speed = magnitude(shuttle.vel);
  return result;
}

export function predictLandingPoint(shuttle, maxTime = 8) {
  const p = { ...shuttle.pos };
  const result = emptyResult();
  const steps = shuttle.inFlight ? Math.max(0, Math.floor(maxTime / PHYSICS.DT)) : 0;
  const { time, apexY } = advance(p, { ...shuttle.vel }, steps, result, { ...shuttle });
  const side = p.z === 0 ? null : sideAt(p.z);
  return {
    x: p.x, z: p.z, time, side, apexY,
    inBounds: result.landed && !result.hitNet && isInBounds(p.x, p.z, side, shuttle.matchFormat, shuttle.shotType === 'serve'),
    crossesNet: result.crossedNet,
  };
}

// depth 为对方半场的落点深度。rise 表示沿初始切线外推至落点时离地的高度，
// 同一距离下该值越小，允许重力造成的下沉越少，球速越快。
// powerWeight 把力量加成换算为落点深度变化，低弧度重杀对深度更敏感。
const trajectories = {
  clear:   { depth: 6.12, rise: 9.2, net: 2.6, maxRise: 15 },
  net:     { depth: 1.32, rise: 0.65, net: 1.65 },
  feint:   { depth: 2.65, rise: 2.1, net: 1.78 },
  drop:    { depth: 1.32, rise: 2.35, net: 1.73 },
  smash:   { depth: 4.45, rise: 0.52, net: 1.69, powerWeight: 0.35 },
  perfect: { depth: 4.95, rise: 0.24, net: 1.63, powerWeight: 0.20 },
  burst:   { depth: 5.25, rise: 0.14, net: 1.61, powerWeight: 0.25 },
  net_kill:  { depth: 3.65, speed: 55, net: 1.60 },
  dive_save: { depth: 5.45, rise: 8.6, net: 2.3, maxRise: 19 },
  parry:   { depth: 5.65, rise: 0.9, net: 1.68, powerWeight: 0.45 },
  serve:   { depth: 2.4, rise: 2.2, net: 1.61 },
  flick:   { depth: 6.1, rise: 4.2, net: 1.83 },
};

// 在球路所在的竖直平面上用同一积分器试射，比较落地和到达目标的先后。
function reaches(distance, height, slope, horizontalSpeed, wear = 0) {
  const p = { x: 0, y: height, z: 0 };
  const v = { x: 0, y: horizontalSpeed * slope, z: horizontalSpeed };
  while (p.y > 0 && p.z < distance) {
    const z = p.z, y = p.y;
    integrate(p, v, wear);
    if (p.y <= 0) return z + (p.z - z) * y / (y - p.y) >= distance;
  }
  return p.z >= distance;
}

// 沿出球切线估算指定初速下的重力下沉，计入二次阻力。
function estimateSag(length, speed) {
  const k = PHYSICS.DRAG_K;
  const u = 2 * k * length;
  return PHYSICS.GRAVITY * (Math.expm1(u) - u) / (2 * k * speed) ** 2;
}

export function computeShotVelocity(hitterSide, originPos, shotType, aimX = 0, quality = 0.7, player, options = {}) {
  const type = options.burst && shotType === 'drive' ? 'drive'
    : shotType === 'net_kill' || shotType === 'dive_save' ? shotType
    : shotType === 'burst' || quality === 'burst' ? 'burst'
    : quality === 'parry' || quality >= 1.15 ? 'parry'
    : shotType === 'smash' && (quality === 'perfect' || quality >= 0.98) ? 'perfect' : shotType;
  const doubles = (options.matchFormat ?? player?.matchFormat) === 'doubles';
  const flick = type === 'serve' && options.serveType === 'flick';
  const highServe = type === 'serve' && options.serveType === 'high';
  const sweet = options.timingGrade === 'sweetspot';
  const drive = type === 'drive';
  const evolved = options.burst === true;
  const power = statScale(player?.powerScale);
  const q = typeof quality === 'number' ? quality : 0.85;
  const profile = evolved && type === 'drop' ? { depth: 1.35, rise: 1.3 / (options.powerMult ?? 1.2), net: 1.61 }
    : evolved && type === 'feint' ? { depth: 2.85, rise: 1.7 / (options.powerMult ?? 1.18), net: 1.68 }
    : drive ? {
      depth: clamp(5.18 + (power - 1) * 2 + (q - 0.7) * 0.6 + (sweet ? 0.1 : 0) + (evolved ? 0.35 : 0), 4, 5.6),
      net: evolved ? 1.70 : clamp(1.85 - (power - 1) * 0.2 - (q - 0.7) * 0.15 - (sweet ? 0.03 : 0), 1.74, 1.89),
      rise: 0.16,
    } : highServe ? { depth: doubles ? 5.55 : 6.2, rise: 12.5, net: 2.6 }
    : flick ? { ...trajectories.flick, depth: doubles ? 5.58 : 6.1 } : trajectories[type] ?? trajectories.clear;
  const y = originPos.y > 0 ? originPos.y : 0.01;
  const fromNet = Math.abs(originPos.z) || 0.01;
  // 先按力量微调目标深度，再求解出球速度，避免直接放大速度导致边线球出界。
  const depthScale = 1 + (statScale(player?.powerScale) - 1) * (profile.powerWeight ?? 0);
  const control = type === 'drop' || type === 'net' ? statScale(player?.netControlScale) : 1;
  const backhand = type !== 'serve' && player && (options.strokeHand ?? detectStrokeHand(player, originPos)) === 'backhand';
  const skill = shotSkill(player);
  const fatigue = 1 - getStaminaSpeedFactor((player?.stamina ?? 1) * 100);
  const stretch = backhand ? Math.min(1, Math.hypot(originPos.x - player.x, originPos.z - player.z) / 1.55) : 0;
  const error = backhand && !sweet ? (1 - skill + fatigue) * (0.04 + 0.16 * stretch) : 0;
  const aim = clamp(aimX + (backhand ? error * Math.sign(originPos.x - player.x) : 0), -1, 1);
  const width = doubles ? COURT.HALF_DOUBLES_WIDTH : COURT.HALF_SINGLES_WIDTH;
  let targetX = type === 'burst'
    ? (Math.sign(aim) || -Math.sign(originPos.x) || sideSign(hitterSide))
      * (COURT.HALF_SINGLES_WIDTH - 0.26 + 0.17 * Math.abs(aim))
    : aim * (width - 0.12);
  if (type === 'serve' && options.diagonalServe) {
    targetX = -(Math.sign(originPos.x) || sideSign(hitterSide)) * Math.max(0.35, Math.abs(targetX));
  }
  // 只在实战误差开启时采样。先移动目标，再求解弹道，得分仍由实际落点决定。
  let outError = null;
  const timing = options.timingScore ?? (typeof quality === 'number' ? quality : 1);
  const deviation = options.positionDeviation;
  const tired = (player?.stamina ?? 1) < 0.3;
  const legacyRisk = (type !== 'drive' || Math.abs(aim) > 0.75) && (timing < 0.65 || tired || skill < 0.65);
  if (options.enableOutRisk && ['clear', 'smash', 'perfect', 'burst', 'drive'].includes(type)
      && (deviation != null || legacyRisk)) {
    const rng = options.rng ?? Math.random;
    const baseRisk = (0.22 * (1 - skill) + 0.3 * (1 - timing) + (tired ? 0.18 : 0)
      + (backhand ? 0.12 : 0) + Math.abs(aim) * 0.08);
    const risk = deviation == null ? baseRisk * (sweet ? 0.35 : 1) : deviation ** 2 * (0.26 + baseRisk * 0.55);
    if (rng() < risk / statScale(player?.accuracyScale)) {
      outError = Math.abs(aim) > 0.65 ? 'wide' : 'long';
      if (outError === 'wide') targetX = Math.sign(aim) * (width + 0.18 + rng() * 0.45);
    }
  }
  // 贴网低位挑球时让球贴近网带通过，必要时收短落点，避免近乎竖直的超高速出拍。
  const net = drive ? profile.net : Math.min(Math.max(1.60, profile.net - (control - 1) * (type === 'net' ? 0.35 : 1)), 1.64 + Math.max(0, fromNet + y - 1.85) * 0.45);
  const dx = targetX - originPos.x;
  const maxRise = profile.maxRise ?? 10;
  const netDepthLimit = y < net ? maxRise * fromNet / (net - y) : Infinity;
  let baseDepth = Math.min(profile.depth, netDepthLimit);
  // 高点击球时贴网切线可能提前触地，预留重力下沉量。
  if (drive && y > net) baseDepth = Math.min(baseDepth, 0.88 * fromNet * net / (y - net));
  if (drive && !outError) {
    // 以给定初速估算过网后的触地点，再用下方统一积分器精确求解。
    const pace = (16 + 3 * fromNet + 5 * (q - 0.7)) * power * (sweet ? 1.05 : 1)
      * (evolved ? options.powerMult ?? 1.22 : 1);
    let lo = Math.min(baseDepth, 4.06, 0.65 * fromNet * net / Math.max(0.01, y - net)), hi = baseDepth;
    for (let i = 0; i < 14; i++) {
      const d = (lo + hi) / 2;
      const length = Math.hypot(dx, fromNet + d);
      const fraction = fromNet / (fromNet + d);
      const height = y + (net - y + estimateSag(length * fraction, pace)) / fraction;
      if (height > estimateSag(length, pace)) lo = d;
      else hi = d;
    }
    baseDepth = lo;
  }
  if (type === 'net_kill' && y > net) {
    const tangentDepth = fromNet * net / (y - net);
    const length = Math.hypot(dx, y, fromNet + Math.min(tangentDepth, profile.depth));
    // 只补偿过网后的下沉，保留约 1/3 的余量给网前段。
    const sag = estimateSag(length, profile.speed) * 2 / 3;
    baseDepth = clamp(tangentDepth * (1 - sag / net), 0.01, profile.depth);
  }
  const clear = type === 'clear';
  if (clear) {
    // 反手、站位和力量先作用于落点，避免求解后再减速使长距离球过短。
    const miss = Math.max(
      clamp(((deviation ?? 0) - 0.55) / 0.35, 0, 1),
      clamp((0.45 - timing) / 0.35, 0, 1),
      clamp((0.2 - (player?.stamina ?? 1)) / 0.15, 0, 1));
    const handPenalty = backhand ? 0.22 * (1 - skill * (player.backhandScale ?? 1)) + 0.06 : 0;
    const deep = clamp(profile.depth + (power - 1) * 2 + (sweet ? 0.12 : 0)
      + 0.14 - 0.6 * (deviation ?? 0.25) - handPenalty, 5.8, 6.43);
    baseDepth = Math.min(netDepthLimit, options.softReturn ? 3.35 : deep - 2.6 * miss);
  }
  const depth = outError === 'long'
    ? COURT.HALF_LENGTH + 0.2 + (options.rng ?? Math.random)() * 0.5
    : clear ? baseDepth : Math.min(COURT.HALF_LENGTH - 0.27, baseDepth * depthScale / control);
  const dz = -sideSign(hitterSide) * depth - originPos.z;
  const distance = Math.hypot(dx, dz);
  // 用水平阻力估算重力下沉量的上界比例。令 s 为水平距离，
  // d²y/ds² = -g / v_horizontal²，纯水平阻力时下沉量正比于 exp(2ks)-1-2ks。
  // 竖直速度会进一步增加后段减速，实际过网点相对切线下沉得更少。
  const f = fromNet / (fromNet + depth);
  const wear = clear || highServe ? options.shuttleWear ?? 0 : 0;
  const u = 2 * PHYSICS.DRAG_K * (1 + 0.24 * wear) * distance;
  const sagFraction = (Math.expm1(u * f) - u * f) / (Math.expm1(u) - u);
  const requiredRise = (net - y * (1 - f)) / (f - sagFraction);
  const rise = profile.speed ? estimateSag(Math.hypot(distance, y), profile.speed) : profile.rise / control;
  const slope = (Math.max(rise, requiredRise) - y) / distance;
  let low = 0, high = 32;
  while (high < (clear ? 4096 : 512) && !reaches(distance, y, slope, high, wear)) high *= 2;
  for (let i = 0; i < 18; i++) {
    const mid = (low + high) / 2;
    if (reaches(distance, y, slope, mid, wear)) high = mid;
    else low = mid;
  }
  if (clear) return { vx: high * dx / distance, vy: high * slope, vz: high * dz / distance, outError };
  const handScale = !drive && backhand && !outError ? clamp(0.87 + 0.08 * skill * (player.backhandScale ?? 1), 0.87, 0.95) : 1;
  // 反手减速增加过网前的下沉量，网前球补足垂直分量，避免系统性撞网。
  const lift = type === 'net' ? Math.max(rise, requiredRise) * sagFraction * (1 / handScale ** 2 - 1) / fromNet : 0;
  high *= handScale;
  if (sweet && !drive) high *= 1.015;
  if (!outError && (shotType === 'smash' || type === 'burst')) high *= 1 - fatigue * 0.75;
  return { vx: high * dx / distance, vy: high * (slope + lift), vz: high * dz / distance, outError };
}

export function positioningGrade(score) {
  return score >= 0.78 ? 'good' : score >= 0.45 ? 'mid' : 'poor';
}

export function computePositioningScore(player, shuttle, hitWindow) {
  const { pos } = shuttle;
  const backhand = detectStrokeHand(player, pos) === 'backhand';
  const lateral = Math.abs(pos.x - player.x);
  const offset = backhand ? 0.27 : 0.42;
  // 两侧贴身时惩罚相同，向外伸拍则按实际米数衰减。
  const dx = (lateral - offset) / (lateral < offset ? offset / 0.5 : 1);
  const dz = (player.z - pos.z) * sideSign(player.side) - 0.32;
  const speed = Math.hypot(player.vx ?? 0, player.vz ?? 0);
  const motion = Math.max(speed, player.recentSpeed ?? 0);
  const stability = 1 - 0.14 * motion ** 2 / (16 + motion ** 2);
  const score = stability * Math.exp(-1.2 * dx ** 2 - 1.45 * dz ** 2);
  return hitWindow?.isDiveSaveWindow ? Math.min(0.5, score) : score;
}

export function evaluateHitWindow(player, shuttle, matchState, strictTiming = false) {
  const { pos, vel } = shuttle;
  const dx = Math.abs(pos.x - player.x), dz = Math.abs(pos.z - player.z);
  const distance = Math.hypot(dx, dz);
  const serving = matchState?.phase === 'serve' && matchState.server === player.side && !shuttle.inFlight
    && (matchState.matchFormat !== 'doubles' || player.slot === player.side + '_1');
  const incoming = (!matchState || matchState.phase === 'rally') && shuttle.inFlight
    && shuttle.lastHitter !== player.side && pos.z * sideSign(player.side) >= 0;
  const reachable = incoming && (!strictTiming || distance <= 1.56) && dx <= PHYSICS.PLAYER_REACH_X
    && dz <= (pos.y >= 2.1 ? PHYSICS.PLAYER_REACH_Z : 1.22)
    && (pos.y >= 2.1 || distance <= 1.48) && pos.y > 0 && pos.y <= PHYSICS.PLAYER_REACH_Y;
  const isNetKillWindow = reachable && Math.abs(pos.z) <= 2.35 && pos.y >= 1.48 && pos.y <= 2.85;
  // 近身接杀保留弹反，远距救杀则必须鱼跃。两种救法都不能越网或连续击球。
  const isDiveSaveWindow = incoming && pos.y >= 0.08 && pos.y <= 1.15 && distance <= 2.35
    && (distance > 1.10 || (vel.y <= -6 && shuttle.shotType !== 'smash'));
  const canHit = serving || reachable || isDiveSaveWindow;
  const descending = canHit && incoming && vel.y <= 0;
  const isParryWindow = descending && !isDiveSaveWindow && shuttle.shotType === 'smash' && pos.y <= 1.25;
  const isPerfectWindow = descending && pos.y >= (strictTiming ? 2.02 : 2.1) && dx <= 1.15 && dz <= 1.1;
  const targetY = isParryWindow ? 0.8 : 2.5;
  const timingScore = canHit ? clamp(1 - distance * 0.18 - Math.abs(pos.y - targetY) * 0.24, 0, 1) : 0;
  const recommendedShot = serving ? 'serve' : isParryWindow ? 'drive' : isPerfectWindow ? 'smash'
    : pos.y < 1.35 ? 'clear' : 'drive';
  const sweetspotScore = descending ? timingScore : 0;
  const timingGrade = serving ? 'good' : vel.y > 0 ? 'early' : sweetspotScore >= 0.94 ? 'sweetspot'
    : timingScore >= 0.65 ? 'good' : 'late';
  const front = (player.z - pos.z) * sideSign(player.side);
  const radius = player.sweetSpotScale || 1;
  // strictTiming 用于玩家手动挥拍及其界面提示。
  const margin = strictTiming ? 0.08 : 0;
  const late = pos.y < (isParryWindow ? 0.45 : 1.25 - margin) || front < -(0.42 + margin) * radius;
  const early = vel.y > 0 || pos.y > 2.75 + margin + 0.5 * (radius - 1) || front > (0.9 + margin) * radius;
  const edge = dx > (0.92 + margin) * radius;
  const timingTag = !canHit ? 'whiff' : serving ? 'sweet' : late ? 'late'
    : early || edge ? 'early' : 'sweet';
  const timingQuality = !canHit ? 0 : serving ? 1 : clamp(timingScore * radius * (timingTag === 'sweet' ? 1 : 0.7), 0, 1);
  return { timingQuality, timingTag, canHit, timingGrade, sweetspotScore, distance, timingScore, isPerfectWindow, isParryWindow, isNetKillWindow, isDiveSaveWindow, recommendedShot };
}

const staminaCosts = {
  net: 0.03, feint: 0.14, smash: 0.16, burst: 0.20, clear: 0.045, drive: 0.045, drop: 0.025,
  net_kill: 0.12, dive_save: 0.045 + 0.22,
};
const localShotTypes = [...SHOT_TYPES, 'burst', 'net_kill', 'dive_save'];

export function attemptSwing(shuttle, player, shotType, aimX = 0, nowMs = 0, matchState, options = {}) {
  const serve = matchState ? matchState.phase === 'serve' : shotType === 'serve' && !shuttle.inFlight;
  if (!serve && player.swingCooldown > 0) return { hit: false, swung: false, reason: 'cooldown' };
  player.swingCooldown = serve ? 0 : clamp(0.31 / (player.swingSpeedScale || 1), 0.22, 0.38);
  player.swingTimer = 0.28 / (player.swingSpeedScale || 1);
  player.swingType = shotType;
  const result = executeHit(shuttle, player, shotType, aimX, nowMs, matchState, {
    ...options, strictTiming: true,
  });
  if (!result.ok) player.swingCooldown *= 0.255 / 0.31;
  player.lastSwingResult = result.ok ? { ...result, hit: true, swung: true, whiff: false }
    : { hit: false, swung: true, whiff: true, reason: 'whiff', timingTag: 'whiff', shotType };
  return player.lastSwingResult;
}

export function executeHit(shuttle, player, shotType, aimX = 0, nowMs = 0, matchState, options = {}) {
  const isServe = matchState ? matchState.phase === 'serve' : shotType === 'serve' && !shuttle.inFlight;
  const hit = evaluateHitWindow(player, shuttle, matchState, options.strictTiming);
  if (isServe) shotType = 'serve';
  if ((!hit.canHit && !(isServe && !matchState)) || !localShotTypes.includes(shotType)
      || (shotType === 'feint' && player.feintCooldown > 0)
      || (!isServe && shotType === 'serve')) {
    return { ok: false, actionType: null, quality: null, timingLabel: null, shotType, pos: null, vel: null, speed: 0, hitTime: nowMs, isServe };
  }
  if (shotType === 'burst' && !canTriggerBurst(player)) shotType = 'smash';
  const evolve = options.burst ?? ((options.strictTiming === true || options.enableRealism === true) && player.burstSpec?.shotType === shotType);
  const burst = shotType === 'burst' || (evolve && canTriggerBurst(player)
    && ['smash', 'drive', 'drop', 'feint'].includes(shotType));
  const powerMult = options.powerMult ?? player.burstSpec?.powerMult ?? 1.22;
  if (!isServe && !burst) {
    if (hit.isDiveSaveWindow) shotType = 'dive_save';
    else if (hit.isNetKillWindow && (shotType === 'smash' || shotType === 'drive')) shotType = 'net_kill';
    else if (hit.isParryWindow && shotType !== 'dive_save' && shotType !== 'net_kill') shotType = 'drive';
  }
  const parry = hit.isParryWindow && shotType === 'drive';
  const perfect = hit.isPerfectWindow && shotType === 'smash';
  const actionType = shotType === 'smash' ? 'jump_smash'
    : burst || shotType === 'net_kill' || shotType === 'dive_save' ? shotType : 'normal';
  const quality = burst && (shotType === 'burst' || shotType === 'smash') ? 'burst' : burst ? 1 : parry ? 1.2 : perfect ? 1 : 0.55 + hit.timingScore * 0.3;
  const timingLabel = isServe ? 'SERVE' : burst ? 'BLADE BURST!'
    : shotType === 'net_kill' ? 'NET KILL!' : shotType === 'dive_save' ? 'DIVE SAVE!' : perfect ? 'PERFECT SMASH!'
    : parry ? 'PARRY!' : hit.timingScore >= 0.65 ? 'GOOD' : 'LATE';
  if (isServe) {
    const sign = sideSign(player.side);
    shuttle.pos = { x: player.x, y: 1.1, z: sign * Math.max(0.4, sign * player.z - 0.35) };
  }
  const rng = options.rng ?? Math.random;
  const coupled = options.enableRealism === true && !isServe;
  const dive = shotType === 'dive_save';
  const score = isServe ? 1 : Math.min(dive ? 0.5 : 1, computePositioningScore(player, shuttle, hit));
  const timingTag = isServe ? 'sweet' : hit.timingTag;
  const underhit = timingTag === 'early' || timingTag === 'late';
  const aiPressure = options.aiOpponent && !isServe ? options.aiPressure ?? 0 : 0;
  const pressure = Math.max(aiPressure, (shuttle.receiveDifficulty ?? 0.5) - 0.7);
  const weakClear = options.aiOpponent && shotType === 'clear' && pressure > 0 && rng() < pressure * 1.2;
  const opportunityBall = !isServe && (underhit || score < 0.45 || weakClear);
  const receiveDifficulty = isServe ? 0.5 : opportunityBall ? 0.1 + 0.28 * score
    : burst ? 0.98 : clamp(0.12 + 0.8 * score + (['drive', 'smash'].includes(shotType) ? 0.06 : 0), 0, 0.98);
  const position = { timingTag, timingQuality: hit.timingQuality, underhit, opportunityBall, receiveDifficulty,
    burst, burstShotType: burst ? shotType : null, positioningScore: score, positioningGrade: positioningGrade(score), missedByPosition: false };
  const strict = options.strictTiming === true || coupled;
  const softReturn = strict && opportunityBall && !dive && !burst;
  const deviation = Math.max(1 - score, strict && underhit ? 0.55 : 0);
  const skill = shotSkill(player);
  const missRisk = !dive && score < 0.45 ? (0.58 - 0.16 * skill) * (1 - score / 0.45) ** 2 : 0;
  if (coupled && options.forceFrameShot !== true
      && ((aiPressure > 0 && rng() < aiPressure * 0.65) || (missRisk > 0 && rng() < missRisk))) {
    return { ...position, ok: false, missedByPosition: true, shotType, actionType, hitTime: nowMs, isServe, speed: 0 };
  }
  player.matchFormat = matchState?.matchFormat ?? 'singles';
  const exhausted = player.isExhausted || player.stamina < 0.25;
  // 保留旧版 quality 的特技标记和保底分，失误概率使用未加保底的接触质量。
  const contact = options.quality ?? hit.timingScore;
  const desperate = hit.isDiveSaveWindow && hit.distance > 2;
  const protectedHit = (options.quality ?? (burst ? 1 : quality)) >= 0.65 && !exhausted;
  const risky = !protectedHit && (contact < 0.45 || (exhausted && contact < 0.62) || desperate);
  const frameRisk = 0.12 + (1 - contact) * 0.3 + (exhausted ? 0.18 : 0);
  const timingRisk = strict && underhit && options.enableRealism !== false;
  const isFrameShot = !isServe && (options.forceFrameShot ?? (coupled || timingRisk
    ? rng() < pressure * deviation * (options.aiOpponent ? 0.85 : 0.6) + deviation ** 2.5 * (0.42 + frameRisk * 0.5) * (dive ? 0.32 : 1)
    : options.enableRealism !== false && risky && rng() < frameRisk));
  const sweetspotScore = coupled && shuttle.vel.y <= 0
    ? clamp(hit.sweetspotScore + 0.13 * score ** 2 - 0.12 * deviation ** 2, 0, 1) : hit.sweetspotScore;
  const timingGrade = isServe ? 'good' : !coupled ? hit.timingGrade : sweetspotScore >= 0.94 ? 'sweetspot'
    : hit.timingGrade === 'sweetspot' ? 'good' : hit.timingGrade;
  if (coupled) aimX += (2 * rng() - 1) * (0.008 + 0.58 * deviation ** 2) * (2.6 - 2 * skill) / player.accuracyScale;
  if (softReturn) aimX *= 0.38;
  else if ((strict && score >= 0.78 && !isServe) || (burst && shotType !== 'burst')) {
    aimX = (Math.sign(aimX) || -Math.sign(shuttle.pos.x) || 1) * (0.8 + 0.2 * Math.min(1, Math.abs(aimX)));
  }
  const wear = burst || shotType === 'smash' ? 13 : shotType === 'drive' ? 6 : 4;
  const durability = Math.max(0, (shuttle.durability ?? 100) - wear - (isFrameShot ? 8 : 0));
  let { vx, vy, vz, outError } = computeShotVelocity(player.side, shuttle.pos, shotType, aimX, quality, player, {
    burst, powerMult, diagonalServe: isServe, serveType: options.serveType ?? matchState?.serveType, timingGrade, timingScore: contact, rng,
    softReturn, shuttleWear: clamp((35 - durability) / 35, 0, 1),
    positionDeviation: coupled || timingRisk ? deviation : undefined,
    enableOutRisk: !isFrameShot && (options.enableOutRisk ?? (coupled || timingRisk)),
  });
  if (burst && shotType === 'smash') {
    const boost = powerMult / 1.22;
    vx *= boost;
    vy *= boost;
    vz *= boost;
  }
  if (softReturn && !outError && shotType !== 'clear') {
    // 固定减速后的总速，在低弧支上寻找落在中路半场的仰角。
    const speed = Math.hypot(vx, vy, vz) * (0.64 + 0.14 * hit.timingQuality);
    const { x, y, z } = shuttle.pos;
    const dx = aimX * COURT.HALF_SINGLES_WIDTH - x;
    const dz = -sideSign(player.side) * 3.35 - z;
    const distance = Math.hypot(dx, dz);
    const toNet = distance * Math.abs(z / dz);
    let low = Math.atan2(1.82 - y + estimateSag(toNet, speed), toNet);
    let high = Math.max(low, 0.68);
    for (let i = 0; i < 12; i++) {
      const pitch = (low + high) / 2;
      if (reaches(distance, y, Math.tan(pitch), speed * Math.cos(pitch))) high = pitch;
      else low = pitch;
    }
    vx = speed * Math.cos(high) * dx / distance;
    vz = speed * Math.cos(high) * dz / distance;
    vy = speed * Math.sin(high);
  } else if (coupled && shotType !== 'clear' && shotType !== 'drive' && !burst) {
    const scale = dive ? 0.78 + 0.09 * skill + 0.06 * player.stamina
      : 1.03 - 0.28 * deviation ** 1.5;
    vx *= scale;
    vz *= scale;
    vy = vy * scale + (dive ? 2 : 1.8 * deviation ** 2);
  }
  if (isFrameShot) {
    const speed = Math.hypot(vx, vy, vz) * (0.58 + 0.16 * rng());
    const pitch = Math.min(1.48, Math.atan2(vy, Math.hypot(vx, vz)) + 0.18 + rng() * 0.2);
    const yaw = Math.atan2(vx, vz) + (rng() < 0.5 ? -1 : 1) * (0.09 + rng() * 0.2);
    vx = speed * Math.cos(pitch) * Math.sin(yaw);
    vy = speed * Math.sin(pitch);
    vz = speed * Math.cos(pitch) * Math.cos(yaw);
  }
  const strokeHand = detectStrokeHand(player, shuttle.pos);
  const isFeint = shotType === 'feint' || (isServe && options.feintServe === true);
  const feintDeception = isFeint
    ? burst ? 1 : clamp(0.822 + 0.4 * (statScale(player.deceptionScale) - 1), 0.35, 0.95) : 0;
  const netSpin = shotType === 'net' ? (Math.sign(aimX) || sideSign(player.side)) * 0.12 * player.netControlScale : 0;
  const releaseVelocity = { x: vx, y: vy, z: vz };
  const vel = isFeint ? { x: -Math.sign(vx || 1) * 0.6, y: 0, z: 0 } : releaseVelocity;
  if (isFeint) player.feintCooldown = 3.2;
  player.jumpHeightScale = getStaminaSpeedFactor((player.stamina ?? 1) * 100);
  const sign = sideSign(player.side);
  if (!isServe && (Math.abs(shuttle.pos.z) < 2.7 || shotType === 'net')) {
    setStep(player, 'lunge', 0.3, shuttle.pos.x - player.x, -sign);
  } else if (shotType === 'smash' || burst || (shotType === 'clear' && player.vz * sign > 0)) {
    setStep(player, 'jump_back', 0.42, player.vx, sign);
  } else setStep(player, 'recover', 0.18);
  for (const other of participants.get(matchState) ?? []) {
    if (other.side !== player.side) triggerSplitStep(other);
  }
  const speed = magnitude(vel);
  Object.assign(shuttle, {
    ...position, durability, frayed: durability <= 35, needsChange: durability === 0, isFrameShot, outError, timingGrade,
    strokeHand, isFeint, feintDeception, netSpin, matchFormat: matchState?.matchFormat ?? 'singles',
    feintSteps: isFeint ? (burst ? 18 : 10) : 0, releaseVelocity: isFeint ? releaseVelocity : null,
    lastHitMeta: { ...position, strokeHand, shotType, actionType, quality, hitTime: nowMs, slot: player.slot, isFeint, feintDeception, netSpin },
    vel, speed, quality, shotType, actionType, hitTime: nowMs, lastHitter: player.side,
    inFlight: true, touchedNet: false,
  });
  remainders.delete(shuttle);
  player.swingTimer = 0.28 / (player.swingSpeedScale || 1);
  player.swingType = shotType;
  if (!isServe) {
    const cost = staminaCosts[shotType] * (player.staminaDrainScale || 1);
    player.stamina = clamp((player.stamina ?? 1) - cost, 0, 1);
    player.isExhausted = player.stamina < 0.25;
    if (burst) player.energy = 0;
    else addBladeEnergy(player, parry ? 34 : perfect ? 30 : shotType === 'smash' ? 18 : 14);
  }
  if (matchState) {
    matchState.phase = 'rally';
    matchState.rallyCount++;
    const stats = matchState.stats;
    stats.longestRally = Math.max(stats.longestRally, matchState.rallyCount);
    if (player.side === 'near') {
      if (shotType === 'smash') stats.nearSmashes++;
      if (perfect) stats.nearPerfects++;
      if (parry) stats.nearParries++;
    }
  }
  return { ...position, ok: true, isFrameShot, outError, timingGrade, sweetspotScore, actionType, quality, timingLabel, shotType, pos: { ...shuttle.pos }, vel: { vx: vel.x, vy: vel.y, vz: vel.z }, strokeHand, speed, hitTime: nowMs, isServe };
}

export function resolvePoint(matchState, landingResult, shuttle) {
  const hitter = shuttle.lastHitter;
  const pos = landingResult.landPos ?? shuttle.pos;
  const net = landingResult.hitNet || shuttle.touchedNet;
  const good = !net && isInBounds(pos.x, pos.z, opponent(hitter), matchState.matchFormat, shuttle.shotType === 'serve');
  const scorer = good ? hitter : opponent(hitter);
  const reason = net ? 'net' : good ? 'in' : 'out';
  if (matchState.phase !== 'match_over') {
    const points = ++matchState.score[scorer];
    matchState.server = scorer;
    const won = points >= matchState.maxScore
      || (points >= matchState.winScore && points - matchState.score[opponent(scorer)] >= 2);
    matchState.phase = won ? 'match_over' : 'point_over';
    if (won) matchState.winner = scorer;
  }
  return { scorer, reason, matchOver: matchState.phase === 'match_over', winner: matchState.winner };
}

export function applySoftMoveAssist(player, inputX, inputZ, shuttle, landing, options = {}) {
  const original = { moveX: inputX, moveZ: inputZ, assisted: false };
  const rate = getFlightRate(options.gameSpeed);
  if (!player || !shuttle?.inFlight || !landing || landing.side !== player.side
      || !landing.inBounds || !(landing.time / rate <= 1.25)) return original;

  const inputLength = Math.hypot(inputX, inputZ);
  if (!(inputLength > 0.15)) return original;
  const dx = landing.x - player.x;
  const dz = landing.z + sideSign(player.side) * 0.35 - player.z;
  const distance = Math.hypot(dx, dz);
  if (!(distance >= 0.22 && distance <= 2.5)) return original;

  const ux = inputX / inputLength, uz = inputZ / inputLength;
  const tx = dx / distance, tz = dz / distance;
  const dot = ux * tx + uz * tz;
  if (!(dot > 0.2)) return original;

  // 越靠近接球位，转向修正越弱。只混合方向，保留摇杆推幅。
  const t = distance / 2.5;
  const weight = clamp(options.strength ?? 0.30, 0, 1) * 0.65 * t * t * (3 - 2 * t);
  if (!weight) return original;
  const x = ux + (tx - ux) * weight;
  const z = uz + (tz - uz) * weight;
  const scale = Math.min(1, inputLength) / Math.hypot(x, z);
  return { moveX: x * scale, moveZ: z * scale, assisted: true };
}

export function updatePlayerMovement(player, inputX, inputZ, dt, speedScale = 1) {
  const sign = sideSign(player.side);
  const fatigueScale = getStaminaSpeedFactor((player.stamina ?? 1) * 100);
  player.isExhausted = player.stamina < 0.25;
  player.swingCooldown = Math.max(0, (player.swingCooldown || 0) - dt);
  player.feintCooldown = Math.max(0, player.feintCooldown - dt);
  player.staggerTimer = Math.max(0, player.staggerTimer - dt);
  player.footworkTimer = Math.max(0, player.footworkTimer - dt);
  if (!player.footworkTimer) {
    if (['lunge', 'jump_back', 'split'].includes(player.footworkState)) {
      setStep(player, 'recover', 0.16, -player.footworkDirX, -player.footworkDirZ);
    } else if (Math.abs(player.z) < 2.7 && inputZ * sign < -0.35) {
      setStep(player, 'lunge', 0.26, inputX, inputZ);
    } else if (Math.abs(inputX) > 0.3) {
      setStep(player, 'chasse', 0.14, inputX, inputZ);
    } else setStep(player, 'idle', 0);
  }
  const speed = PHYSICS.PLAYER_SPEED * speedScale * (player.moveSpeedScale || 1) * fatigueScale;
  const scale = speed / Math.max(1, Math.hypot(inputX, inputZ));
  const x = clamp(player.x + inputX * scale * dt, -COURT.HALF_DOUBLES_WIDTH, COURT.HALF_DOUBLES_WIDTH);
  const z = sign * clamp(sign * (player.z + inputZ * scale * dt), 0.3, COURT.HALF_LENGTH);
  // 急停后保留短暂的移动影响。
  player.recentSpeed = Math.max(player.recentSpeed ?? 0, Math.hypot(player.vx, player.vz)) * Math.exp(-dt / 0.12);
  player.vx = dt > 0 ? (x - player.x) / dt : 0;
  player.vz = dt > 0 ? (z - player.z) / dt : 0;
  player.x = x;
  player.z = z;
  player.swingTimer = Math.max(0, player.swingTimer - dt);
}
