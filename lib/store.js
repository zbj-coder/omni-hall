'use strict';
/**
 * 数据访问层：把 players / users / sessions / matches / audit 的读写收敛到这里，
 * 全部方法异步，SQLite 与 Turso 驱动通用。
 */

const crypto = require('crypto');

function nowIso() { return new Date().toISOString(); }

function isUniqueViolation(err) {
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT|constraint failed/i.test(String(err && err.message || ''));
}

class Store {
  constructor(db) { this.db = db; }

  /* ------------------------------- players ------------------------------- */

  async getPlayer(playerId) {
    if (!playerId) return null;
    return this.db.get('SELECT * FROM players WHERE player_id = ?', [String(playerId)]);
  }

  async getPlayerByUser(userId) {
    return this.db.get('SELECT * FROM players WHERE user_id = ?', [userId]);
  }

  async createPlayer({ playerId, name, secretHash = null, userId = null, rating = 800 }) {
    const at = nowIso();
    await this.db.run(
      `INSERT INTO players (player_id, name, rating, best, wins, draws, losses, user_id, secret_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?)`,
      [playerId, name, rating, rating, userId, secretHash, at, at]
    );
    return this.getPlayer(playerId);
  }

  async touchPlayer(playerId, patch = {}) {
    const fields = [];
    const args = [];
    for (const [key, value] of Object.entries(patch)) {
      fields.push(`${key} = ?`);
      args.push(value);
    }
    if (!fields.length) return;
    args.push(playerId);
    await this.db.run(`UPDATE players SET ${fields.join(', ')} WHERE player_id = ?`, args);
  }

  async leaderboard(limit = 100, includeBots = true) {
    const rows = await this.db.all(
      `SELECT * FROM players ${includeBots ? '' : 'WHERE bot = 0'} ORDER BY rating DESC, wins DESC, name ASC LIMIT ?`,
      [limit]
    );
    return rows;
  }

  async playerRank(playerId) {
    const p = await this.getPlayer(playerId);
    if (!p) return null;
    const row = await this.db.get('SELECT COUNT(*) AS n FROM players WHERE rating > ?', [p.rating]);
    return Number((row && row.n) || 0) + 1;
  }

  /** 把 guestId 的战绩并入 targetId（登录后绑定游客身份） */
  async mergePlayer(sourceId, targetId) {
    if (!sourceId || !targetId || sourceId === targetId) return null;
    const src = await this.getPlayer(sourceId);
    const dst = await this.getPlayer(targetId);
    if (!src || !dst) return null;
    if (src.user_id && dst.user_id && src.user_id !== dst.user_id) return null;

    const merged = {
      rating: Math.max(src.rating, dst.rating),
      best: Math.max(src.best, dst.best, src.rating, dst.rating),
      wins: src.wins + dst.wins,
      draws: src.draws + dst.draws,
      losses: src.losses + dst.losses,
      created_at: src.created_at < dst.created_at ? src.created_at : dst.created_at,
      last_played_at: [src.last_played_at, dst.last_played_at].filter(Boolean).sort().pop() || null
    };

    await this.db.batch([
      {
        sql: `UPDATE players SET rating = ?, best = ?, wins = ?, draws = ?, losses = ?, created_at = ?, last_played_at = ?, updated_at = ? WHERE player_id = ?`,
        args: [merged.rating, merged.best, merged.wins, merged.draws, merged.losses, merged.created_at, merged.last_played_at, nowIso(), targetId]
      },
      {
        sql: 'UPDATE matches SET player_id = ? WHERE player_id = ?',
        args: [targetId, sourceId]
      },
      {
        sql: 'DELETE FROM players WHERE player_id = ?',
        args: [sourceId]
      }
    ]);
    return this.getPlayer(targetId);
  }

  /* -------------------------------- users -------------------------------- */

  async createUser({ userId, username, displayName, pwHash, playerId }) {
    const at = nowIso();
    await this.db.run(
      `INSERT INTO users (user_id, username, display_name, pw_hash, player_id, created_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [userId, username, displayName, pwHash, playerId, at, at]
    );
    return this.getUserById(userId);
  }

  async getUserById(userId) {
    return this.db.get('SELECT * FROM users WHERE user_id = ?', [userId]);
  }

  async getUserByUsername(username) {
    return this.db.get('SELECT * FROM users WHERE username = ?', [String(username).toLowerCase()]);
  }

  async touchUserLogin(userId) {
    await this.db.run('UPDATE users SET last_login_at = ? WHERE user_id = ?', [nowIso(), userId]);
  }

  async setUserPassword(userId, pwHash) {
    await this.db.run('UPDATE users SET pw_hash = ? WHERE user_id = ?', [pwHash, userId]);
  }

  async countUsers() {
    const row = await this.db.get('SELECT COUNT(*) AS n FROM users');
    return Number((row && row.n) || 0);
  }

  /* ------------------------------- sessions ------------------------------- */

  async createSession({ tokenHash, userId, expiresAt, ip, ua }) {
    const at = nowIso();
    await this.db.run(
      `INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at, ip, ua)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [tokenHash, userId, at, expiresAt, at, ip, String(ua || '').slice(0, 200)]
    );
  }

  async getSession(tokenHash) {
    return this.db.get('SELECT * FROM sessions WHERE token_hash = ?', [tokenHash]);
  }

  async touchSession(tokenHash) {
    await this.db.run('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?', [nowIso(), tokenHash]);
  }

  async deleteSession(tokenHash) {
    await this.db.run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
  }

  async deleteUserSessions(userId, exceptTokenHash = null) {
    if (exceptTokenHash) {
      await this.db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', [userId, exceptTokenHash]);
    } else {
      await this.db.run('DELETE FROM sessions WHERE user_id = ?', [userId]);
    }
  }

  async purgeExpiredSessions() {
    await this.db.run('DELETE FROM sessions WHERE expires_at < ?', [nowIso()]);
  }

  /* -------------------------------- matches ------------------------------- */

  async insertMatch(row) {
    try {
      await this.db.run(
        `INSERT INTO matches (id, player_id, name, game_type, mode, result, delta, rating_before, rating, opponent_rating,
           expected, reason, pgn, pgn_hash, plies, player_color, opponent_id, pair_key, verified, verdict,
           elo_applied, at, server_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.id, row.player_id, row.name, row.game_type || 'chess', row.mode, row.result, row.delta, row.rating_before, row.rating,
          row.opponent_rating, row.expected, row.reason, row.pgn, row.pgn_hash, row.plies, row.player_color,
          row.opponent_id, row.pair_key, row.verified ? 1 : 0, row.verdict, row.elo_applied ? 1 : 0,
          row.at, row.server_at
        ]
      );
      return { ok: true };
    } catch (err) {
      if (isUniqueViolation(err)) return { ok: false, duplicate: true, error: String(err.message) };
      throw err;
    }
  }

  async getMatch(id) {
    return this.db.get('SELECT * FROM matches WHERE id = ?', [id]);
  }

  async listMatches({ playerId, limit = 50 } = {}) {
    if (playerId) {
      return this.db.all(
        'SELECT * FROM matches WHERE player_id = ? ORDER BY server_at DESC LIMIT ?',
        [playerId, limit]
      );
    }
    return this.db.all('SELECT * FROM matches ORDER BY server_at DESC LIMIT ?', [limit]);
  }

  async countMatchesSince(playerId, sinceIso) {
    const row = await this.db.get(
      'SELECT COUNT(*) AS n FROM matches WHERE player_id = ? AND server_at >= ?',
      [playerId, sinceIso]
    );
    return Number((row && row.n) || 0);
  }

  async lastMatchAt(playerId) {
    // 只统计玩家自己上报的对局：对手上报时镜像写入的行不算「本人在频繁上报」，
    // 否则一局结束双方同时上报，后上报的一方会被自己的镜像记录挡成 429。
    const row = await this.db.get(
      `SELECT server_at FROM matches
        WHERE player_id = ? AND verdict <> 'engine-verified-mirror'
        ORDER BY server_at DESC LIMIT 1`,
      [playerId]
    );
    return row ? row.server_at : null;
  }

  async setMatchEloApplied(id, applied) {
    await this.db.run('UPDATE matches SET elo_applied = ? WHERE id = ?', [applied ? 1 : 0, id]);
  }

  async applyResult(playerId, { rating, best, outcome }) {
    const column = outcome === 'win' ? 'wins' : outcome === 'loss' ? 'losses' : 'draws';
    await this.db.run(
      `UPDATE players SET rating = ?, best = ?, ${column} = ${column} + 1, updated_at = ?, last_played_at = ? WHERE player_id = ?`,
      [rating, best, nowIso(), nowIso(), playerId]
    );
  }

  /* ----------------------------- 分棋种 ELO ----------------------------- */

  async getGameRating(playerId, gameType = 'chess') {
    if (!playerId) return null;
    const game = gameType === 'xiangqi' ? 'xiangqi' : 'chess';
    await this.db.run(
      `INSERT OR IGNORE INTO game_ratings (player_id, game_type, rating, best, wins, draws, losses, updated_at)
       VALUES (?, ?, 800, 800, 0, 0, 0, ?)`,
      [playerId, game, nowIso()]
    );
    return this.db.get('SELECT * FROM game_ratings WHERE player_id = ? AND game_type = ?', [playerId, game]);
  }

  async applyGameResult(playerId, gameType, { rating, best, outcome }) {
    const game = gameType === 'xiangqi' ? 'xiangqi' : 'chess';
    const column = outcome === 'win' ? 'wins' : outcome === 'loss' ? 'losses' : 'draws';
    await this.getGameRating(playerId, game);
    await this.db.run(
      `UPDATE game_ratings
         SET rating = ?, best = ?, ${column} = ${column} + 1, updated_at = ?
       WHERE player_id = ? AND game_type = ?`,
      [rating, best, nowIso(), playerId, game]
    );
    return this.getGameRating(playerId, game);
  }

  async gameLeaderboard(gameType = 'xiangqi', limit = 100) {
    const game = gameType === 'xiangqi' ? 'xiangqi' : 'chess';
    return this.db.all(
      `SELECT g.*, p.name, p.user_id
         FROM game_ratings g
         JOIN players p ON p.player_id = g.player_id
        WHERE g.game_type = ?
        ORDER BY g.rating DESC, g.wins DESC, p.name ASC
        LIMIT ?`,
      [game, limit]
    );
  }

  /* ------------------------------ 通用游戏云存档 ----------------------------- */

  async getGameSave(userId, gameKey) {
    if (!userId || !gameKey) return null;
    const row = await this.db.get(
      'SELECT * FROM game_saves WHERE user_id = ? AND game_key = ?',
      [userId, gameKey]
    );
    if (!row) return null;
    try {
      return {
        gameKey: row.game_key,
        version: Number(row.version || 1),
        revision: Number(row.revision || 1),
        data: JSON.parse(row.data_json || '{}'),
        updatedAt: row.updated_at
      };
    } catch (_) {
      return { gameKey: row.game_key, version: Number(row.version || 1), revision: Number(row.revision || 1), data: {}, updatedAt: row.updated_at, corrupted: true };
    }
  }

  async upsertGameSave(userId, gameKey, data, version = 1, expectedRevision = null) {
    const current = await this.getGameSave(userId, gameKey);
    if (expectedRevision !== null && expectedRevision !== undefined) {
      const expected = Number(expectedRevision);
      const actual = current ? Number(current.revision || 1) : 0;
      if (Number.isInteger(expected) && expected !== actual) {
        const error = new Error('存档版本冲突');
        error.code = 'SAVE_REVISION_CONFLICT';
        error.statusCode = 409;
        error.serverSave = current;
        throw error;
      }
    }

    const at = nowIso();
    const json = JSON.stringify(data || {});
    const nextRevision = current ? Number(current.revision || 1) + 1 : 1;
    await this.db.run(
      `INSERT INTO game_saves (user_id, game_key, data_json, version, revision, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, game_key) DO UPDATE SET
         data_json = excluded.data_json,
         version = excluded.version,
         revision = game_saves.revision + 1,
         updated_at = excluded.updated_at`,
      [userId, gameKey, json, Math.max(1, Number(version) || 1), nextRevision, at]
    );
    return this.getGameSave(userId, gameKey);
  }

  async claimReward(userId, scope, claimId, payload = null) {
    const createdAt = nowIso();
    const json = payload === null || payload === undefined ? null : JSON.stringify(payload).slice(0, 12000);
    const result = await this.db.run(
      `INSERT OR IGNORE INTO reward_claims (user_id, scope, claim_id, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [userId, scope, claimId, json, createdAt]
    );
    const row = await this.db.get(
      'SELECT * FROM reward_claims WHERE user_id = ? AND scope = ? AND claim_id = ?',
      [userId, scope, claimId]
    );
    return {
      duplicate: result.changes === 0,
      claim: row ? {
        scope: row.scope,
        claimId: row.claim_id,
        createdAt: row.created_at,
        payload: (() => { try { return row.payload_json ? JSON.parse(row.payload_json) : null; } catch { return null; } })()
      } : null
    };
  }

  async recordClientEvent({ userId = null, eventType, gameKey = null, message = '', detail = null, ip = null }) {
    const detailJson = detail === null || detail === undefined ? null : JSON.stringify(detail).slice(0, 12000);
    await this.db.run(
      `INSERT INTO client_events (user_id, event_type, game_key, message, detail_json, ip, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [userId, String(eventType || 'error').slice(0, 40), gameKey ? String(gameKey).slice(0, 48) : null, String(message || '').slice(0, 1000), detailJson, ip, nowIso()]
    );
  }

  /* ------------------------------ 服务端经济钱包 ----------------------------- */

  async ensureWallet(userId, initialCoins = 0) {
    if (!userId) return null;
    const at = nowIso();
    await this.db.run(
      `INSERT OR IGNORE INTO wallets (user_id, coins, version, created_at, updated_at)
       VALUES (?, ?, 1, ?, ?)`,
      [userId, Math.max(0, Math.trunc(Number(initialCoins) || 0)), at, at]
    );
    return this.db.get('SELECT * FROM wallets WHERE user_id = ?', [userId]);
  }

  async getWallet(userId) {
    if (!userId) return null;
    return this.ensureWallet(userId);
  }

  async getWalletTransaction(userId, idempotencyKey) {
    return this.db.get(
      'SELECT * FROM wallet_transactions WHERE user_id = ? AND idempotency_key = ?',
      [userId, String(idempotencyKey)]
    );
  }

  /**
   * 原子记账。idempotencyKey 是客户端领取/购买动作的唯一键；重复请求返回首笔流水。
   * 负数扣款由服务端余额约束拒绝，避免本地改档刷金币。
   */
  async applyWalletTransaction(userId, { delta, reason, idempotencyKey, meta = null }) {
    if (!userId) throw Object.assign(new Error('请先登录'), { statusCode: 401, code: 'LOGIN_REQUIRED' });
    const amount = Math.trunc(Number(delta));
    if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 1000000) {
      throw Object.assign(new Error('交易金额不合法'), { statusCode: 400, code: 'INVALID_AMOUNT' });
    }
    const key = String(idempotencyKey || '').trim();
    if (!/^[a-z0-9:._-]{4,160}$/i.test(key)) {
      throw Object.assign(new Error('幂等键格式不正确'), { statusCode: 400, code: 'INVALID_IDEMPOTENCY_KEY' });
    }
    const reasonCode = String(reason || 'adjustment').slice(0, 48);
    const existing = await this.getWalletTransaction(userId, key);
    if (existing) {
      return { duplicate: true, wallet: await this.getWallet(userId), transaction: existing };
    }

    await this.ensureWallet(userId);
    const at = nowIso();
    const metaJson = meta === null || meta === undefined ? null : JSON.stringify(meta).slice(0, 12000);
    const noExisting = `NOT EXISTS (
      SELECT 1 FROM wallet_transactions WHERE user_id = ? AND idempotency_key = ?
    )`;
    const balanceOk = amount >= 0 ? '' : ' AND coins + ? >= 0';
    const updateArgs = amount >= 0
      ? [amount, at, userId, userId, key]
      : [amount, at, userId, userId, key, amount];
    const insertArgs = amount >= 0
      ? [userId, amount, amount, reasonCode, key, metaJson, at, userId, userId, key]
      : [userId, amount, amount, reasonCode, key, metaJson, at, userId, userId, key, amount];

    const results = await this.db.batch([
      {
        sql: `UPDATE wallets SET coins = coins + ?, version = version + 1, updated_at = ?
              WHERE user_id = ? AND ${noExisting}${balanceOk}`,
        args: updateArgs
      },
      {
        sql: `INSERT INTO wallet_transactions
          (user_id, delta, balance_after, reason, idempotency_key, meta_json, created_at)
          SELECT ?, ?, coins + ?, ?, ?, ?, ? FROM wallets
          WHERE user_id = ? AND ${noExisting}${balanceOk}`,
        args: insertArgs
      }
    ]);
    if (!results[1] || Number(results[1].changes || 0) === 0) {
      const racedExisting = await this.getWalletTransaction(userId, key);
      if (racedExisting) {
        return { duplicate: true, wallet: await this.getWallet(userId), transaction: racedExisting };
      }
      throw Object.assign(new Error('金币余额不足或交易未生效'), { statusCode: 409, code: 'WALLET_TX_REJECTED' });
    }
    const transaction = await this.getWalletTransaction(userId, key);
    return { duplicate: false, wallet: await this.getWallet(userId), transaction };
  }

  async listWalletTransactions(userId, limit = 30) {
    return this.db.all(
      `SELECT id, delta, balance_after AS balanceAfter, reason, idempotency_key AS idempotencyKey,
              meta_json AS metaJson, created_at AS createdAt
         FROM wallet_transactions WHERE user_id = ? ORDER BY id DESC LIMIT ?`,
      [userId, Math.max(1, Math.min(100, Math.trunc(limit) || 30))]
    );
  }

  async recordFpsMatch(match) {
    const at = nowIso();
    await this.db.run(
      `INSERT OR REPLACE INTO fps_match_results (match_id, room_code, mode, winner_id, summary_json, finished_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [match.matchId, match.roomCode, match.mode || 'range', match.winnerId || null, JSON.stringify(match).slice(0, 24000), at]
    );
    return this.getFpsMatch(match.matchId);
  }

  async getFpsMatch(matchId) {
    const row = await this.db.get('SELECT * FROM fps_match_results WHERE match_id = ?', [String(matchId)]);
    if (!row) return null;
    try {
      return {
        matchId: row.match_id,
        roomCode: row.room_code,
        mode: row.mode,
        winnerId: row.winner_id,
        finishedAt: row.finished_at,
        summary: JSON.parse(row.summary_json || '{}')
      };
    } catch {
      return { matchId: row.match_id, roomCode: row.room_code, mode: row.mode, finishedAt: row.finished_at, summary: {} };
    }
  }

  /* --------------------------------- audit -------------------------------- */

  async audit({ kind, actor = null, ip = null, detail = null }) {
    await this.db.run(
      'INSERT INTO audit (kind, actor, ip, detail, at) VALUES (?, ?, ?, ?, ?)',
      [kind, actor, ip, detail ? String(detail).slice(0, 500) : null, nowIso()]
    );
  }

  async stats() {
    const [players, users, matches, today] = await Promise.all([
      this.db.get('SELECT COUNT(*) AS n FROM players'),
      this.db.get('SELECT COUNT(*) AS n FROM users'),
      this.db.get('SELECT COUNT(*) AS n FROM matches'),
      this.db.get(
        'SELECT COUNT(*) AS n FROM matches WHERE server_at >= ?',
        [new Date(Date.now() - 86400000).toISOString()]
      )
    ]);
    return {
      players: Number(players.n || 0),
      users: Number(users.n || 0),
      matches: Number(matches.n || 0),
      matches24h: Number(today.n || 0)
    };
  }
}

/* --------------------------- 对外展示用的字段裁剪 --------------------------- */

function publicPlayer(p) {
  if (!p) return null;
  return {
    playerId: p.player_id,
    name: p.name,
    rating: p.rating,
    wins: p.wins,
    draws: p.draws,
    losses: p.losses,
    games: p.wins + p.draws + p.losses,
    best: p.best,
    rank: p.rank,
    claimed: Boolean(p.user_id),
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    lastPlayedAt: p.last_played_at || null
  };
}

function publicGameRating(r) {
  if (!r) return null;
  return {
    playerId: r.player_id,
    gameType: r.game_type,
    rating: r.rating,
    best: r.best,
    wins: r.wins,
    draws: r.draws,
    losses: r.losses,
    games: r.wins + r.draws + r.losses,
    updatedAt: r.updated_at
  };
}

function publicUser(u) {
  if (!u) return null;
  return {
    userId: u.user_id,
    username: u.username,
    displayName: u.display_name,
    createdAt: u.created_at,
    lastLoginAt: u.last_login_at || null
  };
}

function publicMatch(m) {
  if (!m) return null;
  return {
    id: m.id,
    playerId: m.player_id,
    name: m.name,
    gameType: m.game_type || 'chess',
    mode: m.mode,
    result: m.result,
    delta: m.delta,
    ratingBefore: m.rating_before,
    rating: m.rating,
    opponentRating: m.opponent_rating,
    expected: m.expected,
    reason: m.reason,
    pgn: m.pgn,
    plies: m.plies,
    verified: Boolean(m.verified),
    verdict: m.verdict,
    at: m.at,
    serverAt: m.server_at
  };
}

function randomId(prefix, bytes = 8) {
  return `${prefix}_${crypto.randomBytes(bytes).toString('hex')}`;
}

module.exports = {
  Store, publicPlayer, publicGameRating, publicUser, publicMatch,
  randomId, nowIso, isUniqueViolation
};
