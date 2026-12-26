'use strict';
/**
 * 身份与鉴权：
 *  - 账号：scrypt 口令散列 + 会话 Cookie（HttpOnly / SameSite=Lax / 生产环境 Secure）
 *  - 游客：服务端签发一次性 secret（只存散列），后续上报必须带它，避免冒充他人 playerId
 *  - 登录后可把游客战绩合并进账号
 */

const crypto = require('crypto');

const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;
const SESSION_COOKIE = 'qilu_sid';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;
const USERNAME_RE = /^[a-z0-9][a-z0-9_-]{2,19}$/;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function scryptAsync(password, salt, keylen = KEY_LEN) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      String(password), salt, keylen,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 256 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key))
    );
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scryptAsync(password, salt);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, N, r, p, saltHex, hashHex] = parts;
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    const key = await new Promise((resolve, reject) => {
      crypto.scrypt(
        String(password), salt, expected.length,
        { N: Number(N), r: Number(r), p: Number(p), maxmem: 256 * 1024 * 1024 },
        (err, out) => (err ? reject(err) : resolve(out))
      );
    });
    return key.length === expected.length && crypto.timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach(part => {
    const idx = part.indexOf('=');
    if (idx < 0) return;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  });
  return out;
}

function isSecureRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  if (proto) return proto === 'https';
  return Boolean(req.socket && req.socket.encrypted);
}

function sessionCookie(token, { secure, maxAgeMs = SESSION_TTL_MS }) {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function clearSessionCookie({ secure }) {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

class Auth {
  constructor(store, options = {}) {
    this.store = store;
    this.allowRegistration = options.allowRegistration !== false;
    this.failures = new Map(); // username -> { count, until }
  }

  validateUsername(raw) {
    const username = String(raw || '').trim().toLowerCase();
    if (!USERNAME_RE.test(username)) {
      return { ok: false, error: '用户名需为 3-20 位小写字母、数字、下划线或连字符，且以字母或数字开头' };
    }
    return { ok: true, username };
  }

  validatePassword(raw) {
    const password = String(raw || '');
    if (password.length < 8) return { ok: false, error: '密码至少 8 位' };
    if (password.length > 128) return { ok: false, error: '密码过长' };
    return { ok: true, password };
  }

  validateDisplayName(raw, fallback = '棋手') {
    const name = String(raw || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
    return name || fallback;
  }

  lockStatus(username) {
    const rec = this.failures.get(username);
    if (rec && rec.until && rec.until > Date.now()) {
      return { locked: true, retryAfterMs: rec.until - Date.now() };
    }
    return { locked: false, retryAfterMs: 0 };
  }

  noteFailure(username) {
    const rec = this.failures.get(username) || { count: 0, until: 0 };
    rec.count += 1;
    if (rec.count >= 6) {
      rec.count = 0;
      rec.until = Date.now() + 10 * 60 * 1000;
    }
    this.failures.set(username, rec);
  }

  noteSuccess(username) { this.failures.delete(username); }

  /** 注册：建账号 + 建新玩家；若带 guestPlayerId 则把游客战绩并入 */
  async register({ username, password, displayName, guestPlayerId }, meta = {}) {
    if (!this.allowRegistration) return { ok: false, status: 403, error: '站点已关闭注册' };
    const u = this.validateUsername(username);
    if (!u.ok) return { ok: false, status: 400, error: u.error };
    const p = this.validatePassword(password);
    if (!p.ok) return { ok: false, status: 400, error: p.error };

    const exists = await this.store.getUserByUsername(u.username);
    if (exists) return { ok: false, status: 409, error: '用户名已被占用' };

    const name = this.validateDisplayName(displayName, u.username);
    const pwHash = await hashPassword(p.password);
    const userId = `u_${crypto.randomBytes(9).toString('hex')}`;
    const playerId = `p_${crypto.randomBytes(9).toString('hex')}`;

    await this.store.createPlayer({ playerId, name, userId, rating: 800 });
    let user;
    try {
      user = await this.store.createUser({ userId, username: u.username, displayName: name, pwHash, playerId });
    } catch (err) {
      // 并发注册撞唯一索引：清理刚建的玩家
      await this.store.db.run('DELETE FROM players WHERE player_id = ?', [playerId]).catch(() => {});
      if (/UNIQUE/i.test(String(err.message))) return { ok: false, status: 409, error: '用户名已被占用' };
      throw err;
    }

    let merged = null;
    if (guestPlayerId) {
      const guest = await this.store.getPlayer(guestPlayerId);
      if (guest && !guest.user_id) {
        merged = await this.store.mergePlayer(guest.player_id, playerId);
      }
    }

    await this.store.audit({ kind: 'register', actor: userId, ip: meta.ip, detail: `user=${u.username}` });
    const player = merged || await this.store.getPlayer(playerId);
    return { ok: true, user, player, merged: Boolean(merged) };
  }

  async login({ username, password }, meta = {}) {
    const u = this.validateUsername(username);
    const usernameKey = u.ok ? u.username : String(username || '').trim().toLowerCase();
    const lock = this.lockStatus(usernameKey);
    if (lock.locked) {
      return { ok: false, status: 429, error: `尝试过多，请 ${Math.ceil(lock.retryAfterMs / 60000)} 分钟后再试` };
    }
    const user = await this.store.getUserByUsername(usernameKey);
    const okPassword = user ? await verifyPassword(password, user.pw_hash) : false;
    if (!user || !okPassword) {
      this.noteFailure(usernameKey);
      await this.store.audit({ kind: 'login-fail', actor: usernameKey, ip: meta.ip });
      return { ok: false, status: 401, error: '用户名或密码不正确' };
    }
    this.noteSuccess(usernameKey);
    await this.store.touchUserLogin(user.user_id);
    const player = await this.store.getPlayerByUser(user.user_id);
    await this.store.audit({ kind: 'login', actor: user.user_id, ip: meta.ip });
    return { ok: true, user, player };
  }

  async createSession(userId, meta = {}) {
    const token = `s_${crypto.randomBytes(24).toString('base64url')}`;
    const tokenHash = sha256(token);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    await this.store.createSession({
      tokenHash, userId, expiresAt, ip: meta.ip, ua: meta.ua
    });
    return { token, tokenHash, expiresAt };
  }

  async logout(token) {
    if (!token) return;
    await this.store.deleteSession(sha256(token));
  }

  /** 解析请求身份：会话 Cookie / Bearer 会话令牌 / 游客 secret */
  async authenticate(req, { touch = true } = {}) {
    const cookies = parseCookies(req.headers.cookie);
    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const sessionToken = cookies[SESSION_COOKIE] || (bearer.startsWith('s_') ? bearer : '');
    if (sessionToken) {
      const tokenHash = sha256(sessionToken);
      const session = await this.store.getSession(tokenHash);
      if (session && session.expires_at > new Date().toISOString()) {
        const user = await this.store.getUserById(session.user_id);
        if (user) {
          if (touch) await this.store.touchSession(tokenHash);
          const player = await this.store.getPlayerByUser(user.user_id);
          return { kind: 'user', user, player, sessionToken, tokenHash };
        }
      }
    }
    if (bearer.startsWith('g_')) {
      const secretHash = sha256(bearer);
      const player = await this.store.db.get('SELECT * FROM players WHERE secret_hash = ?', [secretHash]);
      if (player) return { kind: 'guest', user: null, player, tokenHash: null };
    }
    return { kind: 'anon', user: null, player: null };
  }

  /** 签发游客 secret（明文只返回一次） */
  async issueGuestSecret(playerId) {
    const secret = `g_${crypto.randomBytes(24).toString('hex')}`;
    await this.store.touchPlayer(playerId, { secret_hash: sha256(secret) });
    return secret;
  }

  async verifyGuestSecret(playerId, secret) {
    if (!playerId || !secret || !String(secret).startsWith('g_')) return false;
    const player = await this.store.getPlayer(playerId);
    if (!player || !player.secret_hash) return false;
    const a = Buffer.from(sha256(secret), 'hex');
    const b = Buffer.from(player.secret_hash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  async changePassword(userId, oldPassword, newPassword, keepTokenHash = null) {
    const user = await this.store.getUserById(userId);
    if (!user) return { ok: false, status: 404, error: '账号不存在' };
    const okOld = await verifyPassword(oldPassword, user.pw_hash);
    if (!okOld) return { ok: false, status: 403, error: '原密码不正确' };
    const p = this.validatePassword(newPassword);
    if (!p.ok) return { ok: false, status: 400, error: p.error };
    await this.store.setUserPassword(userId, await hashPassword(p.password));
    await this.store.deleteUserSessions(userId, keepTokenHash);
    return { ok: true };
  }
}

module.exports = {
  Auth, hashPassword, verifyPassword, sha256,
  parseCookies, sessionCookie, clearSessionCookie, isSecureRequest,
  SESSION_COOKIE, SESSION_TTL_MS
};
