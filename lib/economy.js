'use strict';

/* 服务端权威经济目录。客户端只能选择目录中的动作/商品，不能自报金币数额。 */

const REWARDS = Object.freeze({
  'daily-login': { coins: 100, reason: 'daily_login', window: 'day', title: '每日登录' },
  'fps-range-complete': { coins: 80, reason: 'fps_range', window: 'match', title: '完成靶场' },
  'fps-match-win': { coins: 200, reason: 'fps_win', window: 'match', title: 'FPS 获胜' },
  'fps-match-join': { coins: 30, reason: 'fps_join', window: 'match', title: '参与对战' },
  'chess-win': { coins: 120, reason: 'chess_win', window: 'match', title: '棋类获胜' },
  'course-complete': { coins: 40, reason: 'course', window: 'course', title: '完成课程' }
});

const SHOP_ITEMS = Object.freeze({
  'fps-scope-basic': { price: 500, type: 'unlock', title: '基础瞄具' },
  'fps-skin-azure': { price: 800, type: 'skin', title: '碧蓝枪皮' },
  'fps-skin-ember': { price: 1200, type: 'skin', title: '余烬枪皮' },
  'lab-pack-advanced': { price: 600, type: 'unlock', title: '进阶实验器材包' },
  'race-car-gt': { price: 1500, type: 'unlock', title: 'GT 赛车' },
  'chess-theme-jade': { price: 300, type: 'cosmetic', title: '玉质棋盘' }
});

function rewardForKey(source) {
  return REWARDS[String(source || '').toLowerCase()] || null;
}

function shopItem(itemId) {
  return SHOP_ITEMS[String(itemId || '').toLowerCase()] || null;
}

/** 生成按日/按局/一次性动作的幂等键，防止重复领取。 */
function buildRewardClaimId(source, { userId, matchId, courseId, scopeId, date = new Date() } = {}) {
  const rule = rewardForKey(source);
  if (!rule) return null;
  const uid = String(userId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  if (rule.window === 'day') {
    const day = date.toISOString().slice(0, 10);
    return `eco:${source}:${uid}:${day}`;
  }
  if (rule.window === 'match') {
    const mid = String(matchId || '').replace(/[^a-zA-Z0-9:._-]/g, '').slice(0, 80);
    if (!mid) return null;
    return `eco:${source}:${uid}:${mid}`;
  }
  if (rule.window === 'course') {
    const cid = String(courseId || scopeId || '').replace(/[^a-zA-Z0-9:._-]/g, '').slice(0, 100);
    if (!cid) return null;
    return `eco:${source}:${uid}:course:${cid}`;
  }
  return `eco:${source}:${uid}:once`;
}

module.exports = { REWARDS, SHOP_ITEMS, rewardForKey, shopItem, buildRewardClaimId };
