'use strict';
/**
 * 服务端仲裁：不再相信客户端上报的胜负和 ELO。
 *
 * 流程：
 *   1. 身份校验（登录会话或游客 secret，拒绝冒用他人 playerId）
 *   2. 幂等去重（同一 matchId / 同一棋谱哈希只入账一次，防刷分）
 *   3. 用棋规引擎整局重放 PGN，得到唯一合法的终局结果
 *   4. 声明结果必须与重放结果一致，否则拒收
 *   5. 服务端按同一套 ELO 规则重算分差，并写库
 *   6. 频率与每日上限约束（最小间隔 / 每小时 / 每日）
 */

const crypto = require('crypto');
const chess = require('./chess');

const MODES = new Set(['ai', 'friend-p2p', 'friend-local', 'local', 'puzzle', 'online']);
const RATED_MODES = new Set(['ai', 'friend-p2p', 'online']);
const RESULTS = new Set(['win', 'loss', 'draw']);

const MIN_INTERVAL_MS = Number(process.env.MIN_MATCH_INTERVAL_MS || 3000);
const DAILY_RATED_LIMIT = Number(process.env.DAILY_RATED_LIMIT || 80);
const HOURLY_RATED_LIMIT = Number(process.env.HOURLY_RATED_LIMIT || 20);
const MAX_PGN_LENGTH = Number(process.env.MAX_PGN_LENGTH || 60000);
const MIN_RATED_PLIES = Number(process.env.MIN_RATED_PLIES || 4);
const MAX_DELTA = Number(process.env.MAX_ELO_DELTA || 60);
const RATING_FLOOR = 100;

function expectedScore(rating, opponentRating) {
  return 1 / (1 + Math.pow(10, (opponentRating - rating) / 400));
}

function kFactor(rating) {
  if (rating < 1300) return 32;
  if (rating < 1800) return 26;
  return 20;
}

function clampInt(value, min, max, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/** 由终局结果 + 玩家执色，推出玩家视角的 win/loss/draw */
function perspective(engineResult, color) {
  if (engineResult === '1-0') return color === 'w' ? 'win' : 'loss';
  if (engineResult === '0-1') return color === 'w' ? 'loss' : 'win';
  if (engineResult === '1/2-1/2') return 'draw';
  return null; // 未终局
}

class Verifier {
  constructor(store) {
    this.store = store;
  }

  /**
   * @param {object} params
   * @param {object} params.identity  auth.authenticate 的结果
   * @param {object} params.body      客户端上报体
   * @param {string} params.ip
   */
  async submit({ identity, body = {}, ip = null }) {
    // ---- 1. 身份 ----
    if (!identity || identity.kind === 'anon' || !identity.player) {
      return { ok: false, status: 401, error: '请先获取游客身份或登录后再上报对局' };
    }
    const player = identity.player;

    const claimedId = String(body.playerId || '').trim();
    if (claimedId && claimedId !== player.player_id) {
      await this.store.audit({
        kind: 'match-impersonate', actor: player.player_id, ip, detail: `claimed=${claimedId}`
      });
      return { ok: false, status: 403, error: '上报的 playerId 与当前身份不一致' };
    }

    // ---- 2. 基础字段 ----
    const result = String(body.result || '').trim();
    if (!RESULTS.has(result)) {
      return { ok: false, status: 400, error: 'result 必须是 win/loss/draw' };
    }
    const mode = MODES.has(body.mode) ? body.mode : 'ai';
    const color = body.playerColor === 'b' ? 'b' : 'w';
    const pgn = String(body.pgn || '').slice(0, MAX_PGN_LENGTH);
    const matchId = String(body.matchId || body.id || '').trim() ||
      `m_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    if (!/^[A-Za-z0-9_-]{6,80}$/.test(matchId)) {
      return { ok: false, status: 400, error: 'matchId 格式不合法' };
    }

    // ---- 3. 幂等 ----
    const existing = await this.store.getMatch(matchId);
    if (existing) {
      const current = await this.store.getPlayer(player.player_id);
      return {
        ok: true, duplicate: true, matchId,
        delta: existing.delta, rating: current ? current.rating : existing.rating,
        player: current, verified: Boolean(existing.verified), verdict: existing.verdict
      };
    }

    // ---- 4. 棋谱重放仲裁 ----
    const startFen = typeof body.startFen === 'string' && body.startFen.trim() ? body.startFen.trim() : null;
    let replay = null;
    let verified = false;
    let verdict = 'unverified';

    if (pgn.trim()) {
      replay = chess.replay(pgn, startFen || undefined);
      if (!replay.ok) {
        await this.store.audit({ kind: 'match-bad-pgn', actor: player.player_id, ip, detail: replay.error });
        return { ok: false, status: 400, error: `棋谱不合法：${replay.error}`, verdict: 'rejected' };
      }
      verified = true;
      const enginePerspective = perspective(replay.result, color);
      if (enginePerspective && enginePerspective !== result) {
        await this.store.audit({
          kind: 'match-result-mismatch', actor: player.player_id, ip,
          detail: `claimed=${result} engine=${enginePerspective} (${replay.result}/${replay.status.reason})`
        });
        return {
          ok: false, status: 409,
          error: '上报结果与棋谱不一致，已拒绝入账',
          verdict: 'mismatch',
          engineResult: replay.result,
          engineReason: replay.status.reason
        };
      }
      verdict = 'engine-verified';
    }

    const plies = replay ? replay.plies : 0;
    const ratedMode = RATED_MODES.has(mode);
    let rated = ratedMode && verified && plies >= MIN_RATED_PLIES;
    let note = null;

    if (ratedMode && !verified) {
      rated = false;
      note = 'no-pgn';
      verdict = 'unrated-no-pgn';
    } else if (ratedMode && plies < MIN_RATED_PLIES) {
      rated = false;
      note = 'too-short';
      verdict = 'unrated-too-short';
    }

    // 时间合理性：明显过快的长对局不计分
    const durationMs = Number(body.durationMs);
    if (rated && Number.isFinite(durationMs) && plies >= 20 && durationMs < 4000) {
      rated = false;
      note = 'too-fast';
      verdict = 'unrated-too-fast';
    }

    // ---- 5. 频率与额度（只约束计分对局） ----
    const now = Date.now();
    if (rated) {
      const last = await this.store.lastMatchAt(player.player_id);
      if (last && now - Date.parse(last) < MIN_INTERVAL_MS) {
        return { ok: false, status: 429, error: '对局上报过于频繁，请稍后再试', verdict: 'rate-limited' };
      }
      const hourCount = await this.store.countMatchesSince(
        player.player_id, new Date(now - 3600 * 1000).toISOString()
      );
      if (hourCount >= HOURLY_RATED_LIMIT) {
        rated = false;
        note = 'hourly-cap';
        verdict = 'unrated-hourly-cap';
      }
      const dayCount = await this.store.countMatchesSince(
        player.player_id, new Date(now - 86400 * 1000).toISOString()
      );
      if (rated && dayCount >= DAILY_RATED_LIMIT) {
        rated = false;
        note = 'daily-cap';
        verdict = 'unrated-daily-cap';
      }
    }

    // ---- 6. 服务端 ELO 重算 ----
    const ratingBefore = clampInt(player.rating, RATING_FLOOR, 3500, 800);
    let opponentRating = null;
    let opponentPlayer = null;
    if (body.opponentId) {
      opponentPlayer = await this.store.getPlayer(String(body.opponentId).slice(0, 80));
      if (opponentPlayer) opponentRating = opponentPlayer.rating;
    }
    if (typeof opponentRating !== 'number' || !Number.isFinite(opponentRating)) {
      opponentRating = clampInt(body.opponentRating, 100, 3500, ratingBefore);
    }

    const score = result === 'win' ? 1 : result === 'loss' ? 0 : 0.5;
    const expected = expectedScore(ratingBefore, opponentRating);
    let delta = 0;
    if (rated) {
      delta = Math.round(kFactor(ratingBefore) * (score - expected));
      delta = Math.max(-MAX_DELTA, Math.min(MAX_DELTA, delta));
    }
    const ratingAfter = Math.max(RATING_FLOOR, ratingBefore + delta);

    // 只对走子序列做哈希：双方各自导出的 PGN 头（White/Black 名字）不同，
    // 用整段 PGN 求哈希会让同一局在两边算出两个不同的指纹，去重和镜像都会失效。
    const moveText = pgn.trim()
      ? pgn.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim()
      : '';
    const pgnHash = moveText
      ? crypto.createHash('sha256').update(moveText).digest('hex').slice(0, 32)
      : null;
    const serverAt = new Date(now).toISOString();

    let pairKey = null;
    if (rated && mode === 'friend-p2p' && opponentPlayer && pgnHash) {
      pairKey = [player.player_id, opponentPlayer.player_id].sort().join('|') + '|' + pgnHash;
    }

    const row = {
      id: matchId,
      player_id: player.player_id,
      name: player.name,
      mode,
      result,
      delta,
      rating_before: ratingBefore,
      rating: ratingAfter,
      opponent_rating: opponentRating,
      expected: Number(expected.toFixed(4)),
      reason: replay && replay.status && replay.status.reason
        ? replay.status.reason
        : (String(body.reason || '').slice(0, 40) || null),
      pgn,
      pgn_hash: pgnHash,
      plies,
      player_color: color,
      opponent_id: opponentPlayer ? opponentPlayer.player_id : null,
      pair_key: pairKey,
      verified,
      verdict,
      elo_applied: rated ? 1 : 0,
      at: body.at && !Number.isNaN(Date.parse(body.at)) ? new Date(body.at).toISOString() : serverAt,
      server_at: serverAt
    };

    const inserted = await this.store.insertMatch(row);
    if (!inserted.ok && inserted.duplicate) {
      const current = await this.store.getPlayer(player.player_id);
      await this.store.audit({
        kind: 'match-duplicate', actor: player.player_id, ip, detail: `id=${matchId}`
      });
      return {
        ok: true, duplicate: true, matchId, delta: 0,
        rating: current ? current.rating : ratingBefore,
        player: current, verified, verdict: 'duplicate'
      };
    }

    if (rated) {
      await this.store.applyResult(player.player_id, {
        rating: ratingAfter,
        best: Math.max(player.best, ratingAfter),
        outcome: result
      });
      // 好友 P2P：对手同样计分（用 pair_key 唯一索引防止双方重复入账）
      if (opponentPlayer && pairKey) {
        const reverse = result === 'win' ? 'loss' : result === 'loss' ? 'win' : 'draw';
        const oppScore = reverse === 'win' ? 1 : reverse === 'loss' ? 0 : 0.5;
        const oppExpected = expectedScore(opponentPlayer.rating, ratingBefore);
        let oppDelta = Math.round(kFactor(opponentPlayer.rating) * (oppScore - oppExpected));
        oppDelta = Math.max(-MAX_DELTA, Math.min(MAX_DELTA, oppDelta));
        const oppRating = Math.max(RATING_FLOOR, opponentPlayer.rating + oppDelta);
        await this.store.applyResult(opponentPlayer.player_id, {
          rating: oppRating,
          best: Math.max(opponentPlayer.best, oppRating),
          outcome: reverse
        });
        await this.store.insertMatch({
          ...row,
          id: `m_${crypto.randomBytes(6).toString('hex')}`,
          player_id: opponentPlayer.player_id,
          name: opponentPlayer.name,
          result: reverse,
          delta: oppDelta,
          rating_before: opponentPlayer.rating,
          rating: oppRating,
          opponent_rating: ratingBefore,
          expected: Number(oppExpected.toFixed(4)),
          player_color: color === 'w' ? 'b' : 'w',
          opponent_id: player.player_id,
          pair_key: null,
          verdict: 'engine-verified-mirror'
        });
      }
    } else {
      await this.store.applyResult(player.player_id, {
        rating: ratingBefore,
        best: player.best,
        outcome: result
      });
    }

    const updated = await this.store.getPlayer(player.player_id);
    return {
      ok: true,
      duplicate: false,
      matchId,
      delta,
      rating: updated.rating,
      player: updated,
      verified,
      rated,
      note,
      verdict,
      plies,
      engineResult: replay ? replay.result : null,
      engineReason: replay && replay.status ? replay.status.reason : null
    };
  }
}

module.exports = {
  Verifier, MODES, RATED_MODES, RESULTS,
  expectedScore, kFactor, perspective, clampInt
};

