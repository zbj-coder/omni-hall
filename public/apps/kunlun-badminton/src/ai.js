import {
  PHYSICS, getFlightRate, createShuttleState, evaluateHitWindow, predictLandingPoint, stepShuttle,
} from '../shared/physics.js';

const ORIGINAL_PRESETS = Object.freeze({
  rookie: {
    id: 'rookie', name: '新秀', desc: '反应较慢，偏爱高远球',
    moveSpeedScale: 0.64, reactionDelayMs: 320, errorRadius: 0.94,
    smashChance: 0.09, dropChance: 0.1, perfectChance: 0.05,
  },
  club: {
    id: 'club', name: '业余', desc: '稳健跑位，平抽结合劈吊',
    moveSpeedScale: 0.86, reactionDelayMs: 175, errorRadius: 0.48,
    smashChance: 0.25, dropChance: 0.2, perfectChance: 0.3,
  },
  provincial: {
    id: 'provincial', name: '进阶', desc: '快速抢点，善用变线进攻',
    moveSpeedScale: 0.96, reactionDelayMs: 105, errorRadius: 0.24,
    smashChance: 0.45, dropChance: 0.24, perfectChance: 0.62,
  },
  master: {
    id: 'master', name: '宗师', desc: '预判落点，积极抢杀与弹反',
    moveSpeedScale: 1, reactionDelayMs: 48, errorRadius: 0.08,
    smashChance: 0.64, dropChance: 0.29, perfectChance: 0.9,
  },
});

export const AI_PRESETS = Object.freeze({
  rookie: { ...ORIGINAL_PRESETS.rookie, moveSpeedScale: 0.51, reactionDelayMs: 500,
    errorRadius: 1.15, smashChance: 0.06, perfectChance: 0.035 },
  club: { ...ORIGINAL_PRESETS.club, moveSpeedScale: 0.66, reactionDelayMs: 340,
    errorRadius: 0.67, smashChance: 0.17, perfectChance: 0.2 },
  provincial: { ...ORIGINAL_PRESETS.provincial, moveSpeedScale: 0.78, reactionDelayMs: 220,
    errorRadius: 0.36, smashChance: 0.3, perfectChance: 0.42 },
  master: { ...ORIGINAL_PRESETS.master, moveSpeedScale: 0.88, reactionDelayMs: 125,
    errorRadius: 0.16, smashChance: 0.43, perfectChance: 0.61 },
});

const idle = () => ({ moveX: 0, moveZ: 0, wantHit: false, shotType: null, aimX: 0 });

// 字符串种子先用 FNV-1a 折叠为 32 位，每个控制器独立推进 mulberry32。
function seededRandom(seed) {
  let state = seed;
  if (typeof seed === 'string') {
    state = 0x811c9dc5;
    for (let i = 0; i < seed.length; i++) {
      state = Math.imul(state ^ seed.charCodeAt(i), 0x01000193);
    }
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function approach(player, target, scale, dt) {
  const dx = target.x - player.x, dz = target.z - player.z;
  const distance = Math.hypot(dx, dz);
  if (distance < 0.025) return idle();
  const factor = Math.min(scale / distance, 1 / (dt * PHYSICS.PLAYER_SPEED));
  return { ...idle(), moveX: dx * factor, moveZ: dz * factor };
}

// 每拍只预判一次。在落地前拦截，误差在整段移动中保持不变，避免逐帧抖动。
function planReturn(shuttle, player, preset, random, flightRate = PHYSICS.FLIGHT_RATE) {
  const landing = predictLandingPoint(shuttle);
  if (!landing.inBounds || landing.side !== player.side) return null;
  const intercept = createShuttleState(shuttle);
  const pressure = unit(((shuttle.receiveDifficulty ?? 0.5) - 0.5) * 2);
  const rush = shuttle.opportunityBall;
  const delay = landing.time * (rush ? 0.59 : 0.72 + preset.errorRadius * 0.09);
  stepShuttle(intercept, delay);
  const angle = random() * Math.PI * 2;
  const error = (rush ? 0.08 : preset.errorRadius + pressure * 0.48) * Math.sqrt(random());
  // 快球留给引拍的时间短，预判偏晚会错过击球点。
  const timingError = shuttle.shotType === 'serve' ? 0
    : (2 * random() - 1) * preset.errorRadius * 0.28;
  return {
    x: intercept.pos.x + Math.cos(angle) * error,
    z: intercept.pos.z + Math.sin(angle) * error,
    delay: delay / flightRate + (rush ? 0 : timingError + pressure * 0.055), perfect: random() < preset.perfectChance * (1 - pressure * 0.6),
  };
}

const unit = n => Math.max(0, Math.min(1, n));

// 属性支持 0–1 和百分制，未装配角色时使用现有装备倍率。
function attribute(player, key, scale) {
  const value = player.effectiveAttrs?.[key] ?? player.attrs?.[key] ?? player.attributes?.[key] ?? player.stats?.[key] ?? (key === 'stamina' ? undefined : player[key]);
  return Number.isFinite(value) ? unit(value > 1 ? value / 100 : value)
    : unit(0.5 + ((player[scale] ?? 1) - 1) * (key === 'stamina' ? -3 : 3));
}

function selectShot(preset, player, human, shuttle, hit, plan, random) {
  const deep = Math.abs(human.z) > 4.4;
  const atNet = Math.abs(human.z) < 2.2;
  if (shuttle.opportunityBall && !plan.attack) return 'clear';
  if (shuttle.opportunityBall) return hit.isNetKillWindow ? 'net_kill' : shuttle.pos.y >= 1.85 ? 'smash' : 'drive';
  if (shuttle.receiveDifficulty > 0.74 && random() < (shuttle.receiveDifficulty - 0.7) * plan.clearPressure) return 'clear';
  if (hit.isParryWindow) return 'drive';
  const energy = unit(player.stamina ?? 1);
  const endurance = attribute(player, 'stamina', 'staminaDrainScale');
  if (energy < 0.4 && random() < (0.4 - energy) * (3 - endurance)) return 'clear';
  const skill = attribute(player, 'technique', 'netControlScale');
  const speed = attribute(player, 'speed', 'moveSpeedScale');
  const power = attribute(player, 'power', 'powerScale');
  const finesse = (0.15 + preset.perfectChance) * (0.32 + skill * 0.68) * (0.4 + energy * 0.6);
  const depth = Math.abs(shuttle.pos.z);
  if (depth < 2.45 && shuttle.pos.y > 0.65 && !atNet
      && random() < finesse * (0.55 + speed * 0.45 + (deep ? 0.3 : 0))) return 'net';
  if (!(player.feintCooldown > 0) && depth < 4.8 && shuttle.pos.y > 1.12 && hit.timingScore > 0.35
      && random() < finesse * (atNet ? 0.55 : 0.34)) return 'feint';
  if (atNet || shuttle.pos.y < 1.05) return 'clear';
  if (deep && random() < preset.dropChance * 2) return 'drop';
  if (shuttle.pos.y >= 1.85 && random() < preset.smashChance * (0.6 + power) * energy) {
    if (!hit.isPerfectWindow || plan.perfect) return 'smash';
  }
  if (random() < preset.dropChance) return 'drop';
  return random() < preset.moveSpeedScale ** 3 * 0.75 ? 'drive' : 'clear';
}

export function createAIController(difficultyId = 'club', options = {}) {
  const presets = options.ally ? ORIGINAL_PRESETS : AI_PRESETS;
  let preset, phase, hitTime, lastHitter, elapsed, plan, startMs;
  let training = false;
  let onFeintDeceived, staggered, wrongX, wrongZ, staggerDuration;
  let random = Math.random;

  function reset() {
    if (staggered) staggered.staggerTimer = 0;
    staggered = null;
    phase = hitTime = lastHitter = startMs = null;
    plan = undefined;
    elapsed = 0;
  }

  function setDifficulty(id) {
    preset = Object.hasOwn(presets, id) ? presets[id] : presets.club;
    reset();
  }

  function setOptions(next = {}) {
    if (Object.hasOwn(next, 'onFeintDeceived')) onFeintDeceived = next.onFeintDeceived;
    if (Object.hasOwn(next, 'mode')) training = next.mode === 'training_smash';
    // 每拍重置预判时不重播随机序列。显式传入 seed 可从头重赛。
    if (Object.hasOwn(next, 'seed')) {
      random = typeof next.seed === 'string' || Number.isFinite(next.seed) ? seededRandom(next.seed) : Math.random;
    }
    reset();
  }

  setDifficulty(difficultyId);
  setOptions(options);

  function update(dt, aiPlayer, humanPlayer, shuttle, matchState, nowMs) {
    if (phase !== matchState.phase || hitTime !== shuttle.hitTime || lastHitter !== shuttle.lastHitter) {
      reset();
      phase = matchState.phase;
      hitTime = shuttle.hitTime;
      lastHitter = shuttle.lastHitter;
      startMs = nowMs;
      if (phase === 'rally' && shuttle.inFlight && shuttle.isFeint && lastHitter !== aiPlayer.side) {
        const deception = humanPlayer.feintDeception ?? humanPlayer.stats?.feintDeception ?? shuttle.feintDeception ?? 0.65;
        if (random() < unit(deception > 1 ? deception / 100 : deception) * (1 - 0.72 * preset.perfectChance)) {
          const target = predictLandingPoint(shuttle);
          const dx = aiPlayer.x - target.x, dz = aiPlayer.z - target.z;
          const length = Math.hypot(dx, dz);
          wrongX = length ? dx / length : 1;
          wrongZ = length ? dz / length : 0;
          staggered = aiPlayer;
          aiPlayer.staggerTimer = staggerDuration = (shuttle.burst ? 0.44 : 0.25) + random() * 0.13;
          onFeintDeceived?.(aiPlayer.side);
        }
      }
    }
    elapsed += dt;
    if (Number.isFinite(nowMs) && Number.isFinite(startMs)) {
      elapsed = Math.max(elapsed, (nowMs - startMs) / 1000);
    }
    const reaction = preset.reactionDelayMs / 1000;
    if (phase === 'serve' && matchState.server === aiPlayer.side) {
      return {
        ...idle(), wantHit: elapsed >= reaction + 0.43, shotType: 'serve',
        aimX: -Math.sign(aiPlayer.x) * 0.43,
      };
    }
    if (phase !== 'rally' || !shuttle.inFlight) return idle();
    if (shuttle.lastHitter === aiPlayer.side) {
      const base = { x: 0, z: aiPlayer.side === 'near' ? 3.4 : -3.4 };
      return approach(aiPlayer, base, preset.moveSpeedScale, dt);
    }
    if (staggered) {
      const age = Math.max(0, elapsed - dt);
      aiPlayer.staggerTimer = Math.max(0, staggerDuration - age);
      if (aiPlayer.staggerTimer > 0) {
        const step = Math.min(0.52, preset.moveSpeedScale) * unit((0.11 - age) / Math.max(dt, 1e-6));
        return { ...idle(), moveX: wrongX * step, moveZ: wrongZ * step };
      }
      staggered = null;
    }
    const pressure = training ? 0 : unit(((shuttle.receiveDifficulty ?? 0.5) - 0.5) * 2);
    const rush = !training && shuttle.opportunityBall;
    const crossCourt = Math.abs(shuttle.pos.x - aiPlayer.x) > 3.1;
    const latency = rush ? reaction * (options.ally ? 0.42 : 0.82) : reaction + pressure * (crossCourt ? 0.21 : 0.105);
    if (plan === undefined && elapsed < latency) return idle();
    if (plan === undefined) {
      const flightRate = getFlightRate(matchState?.gameSpeed ?? options.gameSpeed);
      plan = planReturn(shuttle, aiPlayer, preset, random, flightRate);
      if (plan) {
        plan.delay += elapsed;
        // 每拍只抽一次，避免逐帧重试变成必扑。
        plan.attack = options.ally || random() < 0.32 + preset.perfectChance * 0.43;
        plan.clearPressure = options.ally ? 2.5 : 3.9;
        plan.pressure = Math.max(unit((Math.abs(plan.x - aiPlayer.x) - 1.8) / 2),
          ['smash', 'burst'].includes(shuttle.shotType) ? 1 : pressure ** 2);
      }
    }
    if (!plan) return idle();

    const hit = evaluateHitWindow(aiPlayer, shuttle, matchState);
    const advanced = !training && (preset.id === 'provincial' || preset.id === 'master');
    const special = advanced && plan.attack && (aiPlayer.stamina ?? 1) > 0.3 && hit.isNetKillWindow ? 'net_kill'
      : advanced && hit.isDiveSaveWindow ? 'dive_save' : null;
    const earlyAttack = training ? hit.isPerfectWindow : (hit.isPerfectWindow || hit.isParryWindow) && plan.perfect;
    if (!hit.canHit || (elapsed < plan.delay && !earlyAttack && !special && !(rush && hit.timingTag === 'sweet'))) {
      return approach(aiPlayer, plan, preset.moveSpeedScale * (rush ? 1 : 0.97 - pressure * 0.16), dt);
    }
    const aiPressure = options.ally || training ? 0
      : Math.max(plan.pressure, hit.timingTag === 'late' ? 1 : 0) * (0.33 - preset.perfectChance * 0.09);
    const shotType = training ? (random() < 0.85 ? 'smash' : 'drive')
      : aiPressure > 0 && random() < aiPressure ? 'clear' : special ?? selectShot(preset, aiPlayer, humanPlayer, shuttle, hit, plan, random);
    const direction = shotType === 'feint' && Math.abs(shuttle.pos.x) > 0.4
      ? -Math.sign(shuttle.pos.x) : Math.abs(humanPlayer.x) > 0.45 ? -Math.sign(humanPlayer.x)
      : random() < 0.5 ? -1 : 1;
    const width = Math.min(0.85, (0.64 + 0.28 * random() + (rush ? 0.1 : 0))
      * preset.moveSpeedScale * (1 - pressure * 0.4));
    return { ...idle(), wantHit: true, shotType, aiPressure, aimX: direction * width };
  }

  return { setDifficulty, getDifficulty: () => preset.id, setOptions, reset, update };
}

// 同一场比赛共用 shuttle。按拍锁定接球权和站位，避免穿越中线时双方同时换位。
const rotations = new WeakMap();
function rotation(shuttle, first, second, opponent) {
  const cached = rotations.get(first);
  if (cached && cached.shuttle === shuttle && cached.second === second
      && cached.time === shuttle.hitTime && cached.hitter === shuttle.lastHitter) return cached;
  const landing = predictLandingPoint(shuttle);
  const own = shuttle.lastHitter === first.side;
  const front = Math.abs(first.z) <= Math.abs(second.z) ? first : second;
  const left = first.x <= second.x ? first : second;
  const short = Math.abs(landing.z) < 2.65;
  function cost(p) {
    const distance = Math.hypot(p.x - landing.x, p.z - landing.z);
    return distance - ((p === front) === short ? 0.65 : 0);
  }
  const receiver = cost(first) <= cost(second) ? first : second;
  const smash = shuttle.shotType === 'smash' || shuttle.shotType === 'burst'
    || shuttle.shotType === 'jump_smash' || shuttle.actionType === 'jump_smash';
  const defend = own ? Math.abs(landing.z) > 4.3 && landing.apexY > 3.5 && !smash
    : smash || opponent.actionType === 'jump_smash';
  const attack = Math.max(Math.abs(first.z), Math.abs(second.z)) > 3.4
    || (own && (smash || shuttle.shotType === 'drop' || shuttle.shotType === 'net'));
  const state = { shuttle, second, time: shuttle.hitTime, hitter: shuttle.lastHitter,
    front, left, receiver, landing, defend: defend || !attack };
  rotations.set(first, state);
  return state;
}

// 每个 AI 槽位一个实例。update 与单打参数相同，末尾追加同队球员 teammate。
// 第三个参数传对手击球者。队友也可通过 options.teammate 提供。
export function createDoublesAIController(difficultyId = 'club', options = {}) {
  if (typeof difficultyId === 'object') {
    options = difficultyId;
    difficultyId = options.difficultyId ?? 'club';
  }
  const singles = createAIController(difficultyId, options);
  let tacticMode = options.tacticMode ?? 'auto';
  function setOptions(next = {}) {
    options = { ...options, ...next };
    tacticMode = options.tacticMode ?? 'auto';
    singles.setOptions(next);
  }
  function update(dt, player, opponent, shuttle, match, nowMs, teammate = options.teammate) {
    const side = player.side;
    const slot = options.slot ?? player.slot ?? (side === 'near' ? 'near_2' : 'far_1');
    if (match.phase !== 'rally' || !shuttle.inFlight) {
      rotations.delete(player);
      if (teammate) rotations.delete(teammate);
      if (match.phase === 'serve' && slot !== (match.serverSlot ?? side + '_1')) {
        singles.reset();
        return idle();
      }
      return singles.update(dt, player, opponent, shuttle, match, nowMs);
    }
    if (!teammate) return idle();
    const first = slot.endsWith('_1') ? player : teammate;
    const second = first === player ? teammate : player;
    const r = rotation(shuttle, first, second, opponent);
    const incoming = shuttle.lastHitter !== side;
    const receiving = incoming && r.landing.inBounds && r.landing.side === side;
    if (receiving && r.receiver === player) {
      return singles.update(dt, player, opponent, shuttle, match, nowMs);
    }
    singles.reset();
    const defend = tacticMode === 'defend' || (tacticMode === 'auto' && r.defend);
    const sign = side === 'near' ? 1 : -1;
    const front = receiving ? Math.abs(r.landing.z) >= 2.65 : player === r.front;
    let x = defend ? (r.left === player ? -1.45 : 1.45)
      : front ? Math.max(-1, Math.min(1, shuttle.pos.x * 0.36)) : 0;
    const z = sign * (defend ? 3.55 : front ? 2.05 : 4.65);
    // 接球者跨区时让出其落点，近身时沿外侧绕行。
    if (receiving && Math.hypot(x - r.landing.x, z - r.landing.z) < 1.15) x = -Math.sign(x || 1) * 1.45;
    if (Math.hypot(player.x - teammate.x, player.z - teammate.z) < 0.95) {
      x = Math.max(-2.5, Math.min(2.5, teammate.x + (r.left === player ? -1.2 : 1.2)));
    }
    return approach(player, { x, z }, (options.ally ? ORIGINAL_PRESETS : AI_PRESETS)[singles.getDifficulty()].moveSpeedScale, dt);
  }
  return { ...singles, update, setOptions, setTacticMode: mode => setOptions({ tacticMode: mode }) };
}
