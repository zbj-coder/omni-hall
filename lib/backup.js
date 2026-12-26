'use strict';
/**
 * 备份：
 *  - SQLite：定时用 VACUUM INTO 生成一致性快照（不会因为写入中途而损坏），滚动保留 N 份
 *  - Turso：数据库自带 point-in-time / `turso db dump`，这里只做导出 JSON 兜底
 *  - 管理员可通过 ADMIN_TOKEN 下载快照
 */

const fs = require('fs');
const path = require('path');

function stamp(date = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

class BackupManager {
  constructor(store, options = {}) {
    this.store = store;
    this.dir = options.dir || path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'backups');
    this.keep = Number(options.keep || process.env.BACKUP_KEEP || 8);
    this.intervalMs = Number(options.intervalMs || process.env.BACKUP_INTERVAL_MS || 6 * 60 * 60 * 1000);
    this.timer = null;
    this.lastSnapshot = null;
    this.lastError = null;
  }

  get enabled() { return this.store.db.driver === 'sqlite'; }

  start() {
    if (!this.enabled) {
      console.log('[backup] Turso 模式：依赖平台自带备份，跳过本地快照');
      return;
    }
    // 启动 30 秒后先打一份，之后按 intervalMs 滚动
    this._schedule(30 * 1000);
  }

  _schedule(delay) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      try {
        await this.snapshot('auto');
      } catch (err) {
        this.lastError = err.message;
        console.error('[backup] 快照失败：', err.message);
      }
      this._schedule(this.intervalMs);
    }, delay);
    if (this.timer.unref) this.timer.unref();
  }

  async snapshot(reason = 'manual') {
    if (!this.enabled) {
      throw Object.assign(new Error('当前为 Turso 模式，请使用平台备份或导出 JSON'), { statusCode: 400 });
    }
    fs.mkdirSync(this.dir, { recursive: true });
    const name = `qilu-${stamp()}-${reason}.db`;
    const file = path.join(this.dir, name);
    await this.store.db.backup(file);
    const stat = fs.statSync(file);
    this.lastSnapshot = { name, size: stat.size, at: new Date().toISOString(), reason };
    await this.prune();
    return this.lastSnapshot;
  }

  async exportJson() {
    const players = await this.store.db.all('SELECT * FROM players');
    const matches = await this.store.db.all('SELECT * FROM matches ORDER BY server_at DESC LIMIT 20000');
    const users = await this.store.db.all(
      'SELECT user_id, username, display_name, player_id, created_at, last_login_at FROM users'
    );
    return {
      exportedAt: new Date().toISOString(),
      driver: this.store.db.driver,
      players, matches, users
    };
  }

  async prune() {
    if (!fs.existsSync(this.dir)) return;
    const files = fs.readdirSync(this.dir)
      .filter(f => /^qilu-.*\.db$/.test(f))
      .map(f => ({ f, t: fs.statSync(path.join(this.dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const item of files.slice(this.keep)) {
      try { fs.unlinkSync(path.join(this.dir, item.f)); } catch { /* ignore */ }
    }
  }

  list() {
    if (!fs.existsSync(this.dir)) return [];
    return fs.readdirSync(this.dir)
      .filter(f => /^qilu-.*\.db$/.test(f))
      .map(f => {
        const stat = fs.statSync(path.join(this.dir, f));
        return { name: f, size: stat.size, at: stat.mtime.toISOString() };
      })
      .sort((a, b) => b.at.localeCompare(a.at));
  }

  resolve(name) {
    const safe = path.basename(String(name || ''));
    if (!/^qilu-.*\.db$/.test(safe)) return null;
    const file = path.join(this.dir, safe);
    return fs.existsSync(file) ? file : null;
  }
}

module.exports = { BackupManager };
