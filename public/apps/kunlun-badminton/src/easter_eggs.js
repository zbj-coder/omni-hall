function defineEgg(id, title, badge, tier, color, danmaku) {
  return Object.freeze({ id, title, badge, tier, color, danmaku: Object.freeze(danmaku) });
}

export const EASTER_EGG_DEFS = Object.freeze({
  smash_streak_2: defineEgg('smash_streak_2', '连环重炮!', '🔥 连环重炮', 'epic', '#ff9800',
    ['连环重炮！这拍太炸了！', '连续重杀不讲武德！']),
  smash_streak_3: defineEgg('smash_streak_3', '雷霆三连杀!', '⚡ 雷霆三连杀', 'legendary', '#c084fc',
    ['雷霆三连杀！！球拍要冒烟了！', '三连重杀谁顶得住啊！666！']),
  defense_streak_2: defineEgg('defense_streak_2', '铜墙铁壁!', '🛡️ 铜墙铁壁', 'epic', '#38bdf8',
    ['铜墙铁壁！接杀太稳了！', '这防守滴水不漏！']),
  defense_streak_3: defineEgg('defense_streak_3', '金刚不坏·绝地反击!', '✨ 金刚不坏', 'legendary', '#fbbf24',
    ['这也能救？！金刚不坏绝地反击！', '神级防守！全场起立鼓掌！']),
  epic_rally_15: defineEgg('epic_rally_15', '神仙打架!', '⚔️ 神仙打架', 'legendary', '#f472b6',
    ['15拍神仙打架！眼睛都看花了！', '这回合含金量拉满！神仙打架！']),
  destiny_net_cord: defineEgg('destiny_net_cord', '天命滚网!', '🍀 天命滚网', 'legendary', '#34d399',
    ['天命滚网！！这球有魔力！', '关键分滚网得分！运势拉满！']),
  lin_lee_duel: defineEgg('lin_lee_duel', '林李大战 · 巅峰对决!', '👑 林李大战', 'legendary', '#f59e0b',
    ['林李大战！青春回来了！', '两位宗师巅峰对决，先敬为敬！']),
});

function createRally() {
  return {
    smashStreak: { near: 0, far: 0 }, defenseStreak: { near: 0, far: 0 },
    lastShotWasSmash: false, lastSmashSide: null, rallyHits: 0, epicRallyTriggered: false,
  };
}

export function createEasterEggState() {
  return { rally: createRally(), match: { linLeeTriggered: false, counts: {}, history: [] } };
}

export function resetRallyEasterEggs(state) {
  state.rally = createRally();
}

function record(state, def, side, details) {
  const event = { ...def, side, ...details };
  const { counts, history } = state.match;
  counts[def.id] = (counts[def.id] || 0) + 1;
  history.push(event);
  return event;
}

function hasPlayer(roster, name, ...ids) {
  return roster.some(p => p === name || p?.name === name || ids.includes(p) || ids.includes(p?.id));
}

export function checkLinLeeDuel(state, nearRoster = [], farRoster = []) {
  if (state.match.linLeeTriggered) return null;
  const hasLin = roster => hasPlayer(roster, '林丹', 'lindan');
  const hasLee = roster => hasPlayer(roster, '李宗伟', 'lcw', 'leechongwei');
  if (!(hasLin(nearRoster) && hasLee(farRoster)) && !(hasLee(nearRoster) && hasLin(farRoster))) return null;
  state.match.linLeeTriggered = true;
  return record(state, EASTER_EGG_DEFS.lin_lee_duel, 'both');
}

export function onEasterEggHit(state, info = {}) {
  const { side } = info;
  if (side !== 'near' && side !== 'far') return [];
  const other = side === 'near' ? 'far' : 'near';
  const { rally } = state;
  const events = [];
  if (info.isSmash || info.shotType === 'smash') {
    const streak = ++rally.smashStreak[side];
    rally.smashStreak[other] = 0;
    rally.defenseStreak[side] = 0;
    rally.lastShotWasSmash = true;
    rally.lastSmashSide = side;
    if (streak === 2) events.push(record(state, EASTER_EGG_DEFS.smash_streak_2, side, { streak, energyBonus: 10 }));
    if (streak >= 3) events.push(record(state, EASTER_EGG_DEFS.smash_streak_3, side,
      { streak, energyBonus: 18, cameraShake: 0.45 }));
  } else {
    const returnedSmash = (rally.lastShotWasSmash && rally.lastSmashSide === other) || Boolean(info.isDefense);
    if (returnedSmash) {
      const streak = ++rally.defenseStreak[side];
      rally.defenseStreak[other] = 0;
      if (streak === 2) events.push(record(state, EASTER_EGG_DEFS.defense_streak_2, side, { streak, energyBonus: 12 }));
      if (streak >= 3) events.push(record(state, EASTER_EGG_DEFS.defense_streak_3, side, { streak, energyBonus: 28 }));
    } else {
      rally.defenseStreak[side] = 0;
    }
    rally.smashStreak[side] = 0;
    rally.lastShotWasSmash = false;
    rally.lastSmashSide = null;
  }
  rally.rallyHits = Math.max(rally.rallyHits + 1, Number(info.rallyCount) || 0);
  if (!rally.epicRallyTriggered && rally.rallyHits >= 15) {
    rally.epicRallyTriggered = true;
    events.push(record(state, EASTER_EGG_DEFS.epic_rally_15, 'both', { rallyHits: rally.rallyHits }));
  }
  return events;
}

export function onEasterEggPoint(state, info = {}) {
  const { winner, nearScore, farScore, targetScore = 21, netCordTouched = false, lastHitter = null } = info;
  const isClutch = Boolean(info.isGamePoint)
    || (winner === 'near' && nearScore >= targetScore - 1 && nearScore >= farScore)
    || (winner === 'far' && farScore >= targetScore - 1 && farScore >= nearScore);
  const events = [];
  if (netCordTouched && isClutch && (!lastHitter || lastHitter === winner)) {
    events.push(record(state, EASTER_EGG_DEFS.destiny_net_cord, winner));
  }
  resetRallyEasterEggs(state);
  return events;
}

export function getEasterEggSummary(state) {
  const counts = { ...state.match.counts };
  const items = Object.entries(counts).map(([id, count]) => {
    const { title, badge, tier, color } = EASTER_EGG_DEFS[id];
    return { id, title, badge, tier, color, count };
  }).sort((a, b) => b.count - a.count);
  return { total: state.match.history.length, counts, items };
}
