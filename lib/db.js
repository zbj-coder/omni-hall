'use strict';
/**
 * 存储层：默认 SQLite（node:sqlite，本地/持久磁盘），可选 Turso(libSQL) 云端 HTTP 驱动。
 *
 * 两个驱动共享同一套 SQL 方言与异步 API：
 *   await db.all(sql, args)   -> 行数组
 *   await db.get(sql, args)   -> 单行或 undefined
 *   await db.run(sql, args)   -> { changes, lastId }
 *   await db.exec(sql)        -> 执行多语句（建表）
 *   await db.batch(list)      -> 事务内顺序执行 [{sql,args}]
 *   await db.backup(file)     -> 生成一致性快照
 *   db.driver                 -> 'sqlite' | 'turso'
 *
 * 环境变量：
 *   DATA_DIR             数据目录（默认 ./data）
 *   DB_FILE              SQLite 文件路径（默认 $DATA_DIR/qilu.db）
 *   TURSO_DATABASE_URL   设置后改用 Turso（形如 https://xxx.turso.io）
 *   TURSO_AUTH_TOKEN     Turso 访问令牌
 */

const fs = require('fs');
const path = require('path');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS players (
  player_id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '匿名棋手',
  rating INTEGER NOT NULL DEFAULT 800,
  best INTEGER NOT NULL DEFAULT 800,
  wins INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  user_id TEXT,
  secret_hash TEXT,
  bot INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_played_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_players_rating ON players(rating DESC);

CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  pw_hash TEXT NOT NULL,
  player_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_player ON users(player_id);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT,
  ip TEXT,
  ua TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL,
  name TEXT,
  game_type TEXT NOT NULL DEFAULT 'chess',
  mode TEXT,
  result TEXT,
  delta INTEGER NOT NULL DEFAULT 0,
  rating_before INTEGER,
  rating INTEGER,
  opponent_rating INTEGER,
  expected REAL,
  reason TEXT,
  pgn TEXT,
  pgn_hash TEXT,
  plies INTEGER NOT NULL DEFAULT 0,
  player_color TEXT,
  opponent_id TEXT,
  pair_key TEXT,
  verified INTEGER NOT NULL DEFAULT 0,
  verdict TEXT,
  elo_applied INTEGER NOT NULL DEFAULT 0,
  at TEXT,
  server_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_matches_player ON matches(player_id, server_at DESC);
CREATE INDEX IF NOT EXISTS idx_matches_time ON matches(server_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_matches_pair ON matches(pair_key);
CREATE UNIQUE INDEX IF NOT EXISTS idx_matches_player_pgn ON matches(player_id, pgn_hash);

CREATE TABLE IF NOT EXISTS game_ratings (
  player_id TEXT NOT NULL,
  game_type TEXT NOT NULL,
  rating INTEGER NOT NULL DEFAULT 800,
  best INTEGER NOT NULL DEFAULT 800,
  wins INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (player_id, game_type)
);
CREATE INDEX IF NOT EXISTS idx_game_ratings_board ON game_ratings(game_type, rating DESC);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  actor TEXT,
  ip TEXT,
  detail TEXT,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_time ON audit(at DESC);

CREATE TABLE IF NOT EXISTS game_saves (
  user_id TEXT NOT NULL,
  game_key TEXT NOT NULL,
  data_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, game_key)
);
CREATE INDEX IF NOT EXISTS idx_game_saves_user ON game_saves(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS reward_claims (
  user_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  claim_id TEXT NOT NULL,
  payload_json TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, scope, claim_id)
);
CREATE INDEX IF NOT EXISTS idx_reward_claims_user ON reward_claims(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS client_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  event_type TEXT NOT NULL,
  game_key TEXT,
  message TEXT,
  detail_json TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_client_events_time ON client_events(created_at DESC);

CREATE TABLE IF NOT EXISTS wallets (
  user_id TEXT PRIMARY KEY,
  coins INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  reason TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  meta_json TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_user ON wallet_transactions(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS fps_match_results (
  match_id TEXT PRIMARY KEY,
  room_code TEXT NOT NULL,
  mode TEXT NOT NULL,
  winner_id TEXT,
  summary_json TEXT NOT NULL,
  finished_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fps_results_room ON fps_match_results(room_code, finished_at DESC);

CREATE TABLE IF NOT EXISTS kv (
  k TEXT PRIMARY KEY,
  v TEXT
);
`;

/* ------------------------------ 参数规范化 ------------------------------ */

function norm(v) {
  if (v === undefined) return null;
  if (v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return v.toISOString();
  if (Buffer.isBuffer(v)) return v;
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}

/* ------------------------------ SQLite 驱动 ------------------------------ */

class SqliteDriver {
  constructor(file) {
    this.driver = 'sqlite';
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // 抑制 node:sqlite 的 ExperimentalWarning，其余警告照常输出
    const original = process.emitWarning;
    process.emitWarning = (warning, ...rest) => {
      const text = typeof warning === 'string' ? warning : warning && warning.message;
      if (text && text.includes('SQLite is an experimental feature')) return;
      return original.call(process, warning, ...rest);
    };
    try {
      const { DatabaseSync } = require('node:sqlite');
      this.db = new DatabaseSync(file);
    } finally {
      process.emitWarning = original;
    }
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
  }

  async exec(sql) { this.db.exec(sql); }

  async all(sql, args = []) {
    const stmt = this.db.prepare(sql);
    return stmt.all(...args.map(norm));
  }

  async get(sql, args = []) {
    const rows = await this.all(sql, args);
    return rows[0];
  }

  async run(sql, args = []) {
    const stmt = this.db.prepare(sql);
    const r = stmt.run(...args.map(norm));
    return { changes: Number(r.changes || 0), lastId: Number(r.lastInsertRowid || 0) };
  }

  async batch(list) {
    this.db.exec('BEGIN');
    try {
      const out = [];
      for (const item of list) out.push(await this.run(item.sql, item.args || []));
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  async backup(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.rmSync(file, { force: true });
    // VACUUM INTO 生成一致性快照，不阻塞读
    this.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    return file;
  }

  async close() { try { this.db.close(); } catch { /* ignore */ } }
}

/* --------------------------- Turso(libSQL) 驱动 --------------------------- */

function tursoValue(v) {
  const n = norm(v);
  if (n === null) return { type: 'null' };
  if (typeof n === 'number') {
    return Number.isInteger(n) ? { type: 'integer', value: String(n) } : { type: 'real', value: n };
  }
  if (Buffer.isBuffer(n)) return { type: 'blob', base64: n.toString('base64') };
  return { type: 'text', value: String(n) };
}

function fromTurso(cell) {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer') {
    const n = Number(cell.value);
    return Number.isSafeInteger(n) ? n : cell.value;
  }
  if (cell.type === 'real') return Number(cell.value);
  if (cell.type === 'blob') return Buffer.from(cell.base64 || '', 'base64');
  return cell.value;
}

class TursoDriver {
  constructor(url, token) {
    this.driver = 'turso';
    this.url = String(url).replace(/\/+$/, '');
    this.token = token;
  }

  async request(requests) {
    const res = await fetch(`${this.url}/v2/pipeline`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.token}`
      },
      body: JSON.stringify({ requests: requests.concat([{ type: 'close' }]) })
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Turso ${res.status}: ${text.slice(0, 200)}`);
    }
    const data = await res.json();
    const results = data.results || [];
    return results.slice(0, requests.length).map(r => {
      if (r.type === 'error') throw new Error(`Turso: ${r.error && r.error.message}`);
      return r.response && r.response.result;
    });
  }

  buildStmt(sql, args) {
    return { sql, args: (args || []).map(tursoValue) };
  }

  async exec(sql) {
    await this.request([{ type: 'execute', stmt: this.buildStmt(sql, []) }]);
  }

  async all(sql, args = []) {
    const [result] = await this.request([{ type: 'execute', stmt: this.buildStmt(sql, args) }]);
    const cols = (result && result.cols) || [];
    return ((result && result.rows) || []).map(row => {
      const obj = {};
      cols.forEach((c, i) => { obj[c.name] = fromTurso(row[i]); });
      return obj;
    });
  }

  async get(sql, args = []) {
    const rows = await this.all(sql, args);
    return rows[0];
  }

  async run(sql, args = []) {
    const [result] = await this.request([{ type: 'execute', stmt: this.buildStmt(sql, args) }]);
    return {
      changes: Number((result && result.affected_row_count) || 0),
      lastId: Number((result && result.last_insert_rowid) || 0)
    };
  }

  async batch(list) {
    if (!list.length) return [];
    const results = await this.request(list.map(item => ({
      type: 'execute',
      stmt: this.buildStmt(item.sql, item.args)
    })));
    return results.map(result => ({
      changes: Number((result && result.affected_row_count) || 0),
      lastId: Number((result && result.last_insert_rowid) || 0)
    }));
  }

  async backup() { return null; }

  async close() { /* HTTP 无连接 */ }
}

/* -------------------------------- 打开数据库 -------------------------------- */

async function openDB(options = {}) {
  const env = process.env;
  const tursoUrl = options.tursoUrl || env.TURSO_DATABASE_URL;
  const tursoToken = options.tursoToken || env.TURSO_AUTH_TOKEN;
  let driver;
  if (tursoUrl && tursoToken) {
    driver = new TursoDriver(tursoUrl, tursoToken);
  } else {
    const dataDir = options.dataDir || env.DATA_DIR || path.join(__dirname, '..', 'data');
    const file = options.file || env.DB_FILE || path.join(dataDir, 'qilu.db');
    driver = new SqliteDriver(file);
  }
  await driver.exec(SCHEMA);
  // 旧库增量迁移：CREATE TABLE IF NOT EXISTS 不会给已存在的 matches 补列。
  try {
    await driver.exec(`ALTER TABLE matches ADD COLUMN game_type TEXT NOT NULL DEFAULT 'chess'`);
  } catch (err) {
    if (!/duplicate column|already exists/i.test(String(err && err.message))) throw err;
  }
  try {
    await driver.exec(`ALTER TABLE game_saves ADD COLUMN revision INTEGER NOT NULL DEFAULT 1`);
  } catch (err) {
    if (!/duplicate column|already exists/i.test(String(err && err.message))) throw err;
  }
  return driver;
}

module.exports = { openDB, SCHEMA, SqliteDriver, TursoDriver };
