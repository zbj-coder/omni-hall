'use strict';
/**
 * 棋路 · 国际象棋学习室 —— 服务端
 * 零第三方依赖，Node.js 22+（需要 node:sqlite；也可用 Turso 云端数据库）。
 *
 * 相比最初的“JSON 文件 + 信任客户端”版本，这里补齐了四件事：
 *   1. 账号体系      → lib/auth.js    scrypt 口令 + HttpOnly 会话 Cookie，游客可绑定并合并战绩
 *   2. 服务端仲裁    → lib/verify.js  整局 PGN 重放校验、结果一致性、ELO 服务端重算、防重放
 *   3. 正式存储      → lib/db.js      SQLite(WAL) 或 Turso；含索引、事务、定时备份（lib/backup.js）
 *   4. 实时对战中转  → lib/rooms.js   SSE 下行 + POST 上行，每步过棋规引擎，替代纯 P2P 直连
 *   另加限流（lib/ratelimit.js）、安全响应头、CORS 凭据、可选的本地 HTTPS。
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const { openDB } = require('./lib/db');
const {
  Store, publicPlayer, publicGameRating, publicUser, publicMatch, randomId
} = require('./lib/store');
const {
  Auth, sessionCookie, clearSessionCookie, isSecureRequest, sha256, SESSION_TTL_MS
} = require('./lib/auth');
const { Verifier, clampInt } = require('./lib/verify');
const { RoomHub } = require('./lib/rooms');
const { Matchmaker } = require('./lib/matchmaking');
const { FpsHub } = require('./lib/fps-hub');
const { REWARDS, SHOP_ITEMS, rewardForKey, shopItem, buildRewardClaimId } = require('./lib/economy');
const { settleXiangqiRoom } = require('./lib/rating-service');
const { BackupManager } = require('./lib/backup');
const { createLimiters, clientIp, TokenBucket } = require('./lib/ratelimit');

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = process.env.PUBLIC_DIR || path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const MAX_BODY = Number(process.env.MAX_BODY || 1.5 * 1024 * 1024);
const ADMIN_TOKEN = String(process.env.ADMIN_TOKEN || '').trim();
const ALLOWED_ORIGIN = process.env.CORS_ORIGIN || '';
const ALLOW_REGISTRATION = String(process.env.ALLOW_REGISTRATION || '1') !== '0';
const VERSION = '3.6.1';

const store = new Store(null);
const auth = new Auth(store, { allowRegistration: ALLOW_REGISTRATION });
const verifier = new Verifier(store);
const rooms = new RoomHub();
const matchmaker = new Matchmaker(rooms);
const fpsHub = new FpsHub();
const limiter = createLimiters();
const fpsInputLimiter = new TokenBucket(160, 40);
let backup = null;

/* ------------------------------ 小工具 ------------------------------ */

function corsHeaders(req) {
  const origin = req.headers.origin;
  const headers = { Vary: 'Origin' };
  if (!ALLOWED_ORIGIN) return headers;
  if (ALLOWED_ORIGIN === '*') {
    headers['Access-Control-Allow-Origin'] = origin || '*';
    headers['Access-Control-Allow-Credentials'] = 'true';
    return headers;
  }
  const list = ALLOWED_ORIGIN.split(',').map(s => s.trim()).filter(Boolean);
  if (origin && list.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

function securityHeaders(req) {
  const secure = isSecureRequest(req);
  const csp = process.env.CSP_MODE === 'off' ? null : [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net https://unpkg.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    "font-src 'self' data: https:",
    "connect-src 'self' blob: data: https: wss:",
    "worker-src 'self' blob:",
    "frame-src 'self' about: blob: data: https://physics-sandbox-881.pages.dev https://deanchen.me",
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'"
  ].join('; ');
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin'
  };
  if (csp) headers['Content-Security-Policy'] = csp;
  if (secure) headers['Strict-Transport-Security'] = 'max-age=15552000; includeSubDomains';
  return headers;
}

function sendJson(req, res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token',
    ...securityHeaders(req),
    ...corsHeaders(req),
    ...extraHeaders
  };
  res.writeHead(status, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('请求体过大'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('JSON 格式错误'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function tooMany(res, req, retryAfterMs = 30000) {
  return sendJson(req, res, 429, {
    ok: false, error: '操作过于频繁，请稍后再试', retryAfter: Math.ceil(retryAfterMs / 1000)
  }, { 'Retry-After': String(Math.max(1, Math.ceil(retryAfterMs / 1000))) });
}

function setCookie(req, res, value) {
  const secure = isSecureRequest(req) || String(process.env.COOKIE_SECURE || '') === '1';
  res.setHeader('Set-Cookie', value || sessionCookie('', { secure }));
  return secure;
}

function requireAdmin(req) {
  if (!ADMIN_TOKEN) return false;
  const header = String(req.headers['x-admin-token'] || '').trim();
  const query = '';
  const supplied = header || query;
  if (!supplied || supplied.length !== ADMIN_TOKEN.length) return false;
  return crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(ADMIN_TOKEN));
}

/* ------------------------------ 静态资源 ------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.webp': 'image/webp',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8'
};

const COMPRESSIBLE = new Set([
  'text/html; charset=utf-8', 'text/javascript; charset=utf-8', 'text/css; charset=utf-8',
  'application/json; charset=utf-8', 'image/svg+xml', 'text/plain; charset=utf-8'
]);

function acceptsGzip(req) {
  return /\bgzip\b/.test(req.headers['accept-encoding'] || '');
}

const ACCOUNT_WIDGET_TAG = '<script src="/account-widget.js?v=3.6.1" defer></script>';
const SAVE_MERGE_TAG = '<script src="/save-merge.js?v=3.6.1" defer></script>';
const CLOUD_SAVE_TAG = '<script src="/cloud-save.js?v=3.6.1" defer></script>';
const SAVE_CONFLICT_UI_TAG = '<script src="/save-conflict-ui.js?v=3.6.1" defer></script>';
const SAVE_MANAGER_TAG = '<script src="/save-manager.js?v=3.6.1" defer></script>';
const ERROR_REPORT_TAG = '<script src="/error-report.js?v=3.6.1" defer></script>';
const REWARD_LEDGER_TAG = '<script src="/reward-ledger.js?v=3.6.1" defer></script>';
const ECONOMY_TAG = '<script src="/economy-client.js?v=3.6.1" defer></script>';
const FPS_NET_TAG = '<script src="/fps-net.js?v=3.6.1" defer></script>';
const HOME_AUTH_TAG = '<script src="/home-auth.js?v=3.6.1" defer></script>';

function injectionTagsFor(filePath) {
  const tags = [];
  const isHtml = /\.html?$/i.test(filePath);
  if (!isHtml) return tags;
  // 第三方完整静态游戏包保持原始运行环境，不注入主站账号/存档脚本。
  if (/(?:^|[\\/])apps[\\/]kunlun-badminton[\\/]/.test(filePath)) return tags;
  tags.push(ERROR_REPORT_TAG);
  if (/(?:^|[\\/])index\.html$/i.test(filePath)) {
    tags.push(HOME_AUTH_TAG);
    return tags;
  }
  if (/(?:^|[\\/])login\.html?$/i.test(filePath)) return tags;
  tags.push(
    ACCOUNT_WIDGET_TAG,
    SAVE_MERGE_TAG,
    CLOUD_SAVE_TAG,
    SAVE_CONFLICT_UI_TAG,
    SAVE_MANAGER_TAG,
    REWARD_LEDGER_TAG,
    ECONOMY_TAG
  );
  if (/(?:^|[\\/])(?:squad-ops|squad-3d)\.html?$/i.test(filePath)) {
    tags.push(FPS_NET_TAG);
  }
  if (/(?:^|[\\/])apps[\\/]apex-dusk\.html$/i.test(filePath)) {
    tags.push('<link rel="stylesheet" href="/apex-race.css?v=3.6.1">', '<script src="/apex-race.js?v=3.6.1" defer></script>');
  }
  if (/(?:^|[\\/])lab\.html$/i.test(filePath)) {
    tags.push(
      '<link rel="stylesheet" href="/lab.css?v=3.6.1">',
      '<script src="/lab-sim.js?v=3.6.1" defer></script>',
      '<script src="/lab.js?v=3.6.1" defer></script>'
    );
  }
  if (/(?:^|[\\/])(?:chess|xiangqi)\.html?$/i.test(filePath)) {
    const reviewKey = /xiangqi/i.test(filePath) ? 'xiangqi-review' : 'chess-review';
    const reviewTitle = /xiangqi/i.test(filePath) ? '中国象棋复习' : '国际象棋复习';
    tags.push(
      '<script src="/study-kit.js?v=2.11.0" defer></script>',
      `<script>window.addEventListener("DOMContentLoaded",function(){if(window.QiluStudyKit)window.QiluStudyKit.mount({gameKey:${JSON.stringify(reviewKey)},title:${JSON.stringify(reviewTitle)}});});</script>`
    );
  }
  return tags;
}

function injectHtmlTags(buffer, tags) {
  let html = buffer.toString('utf8');
  const missing = tags.filter(tag => {
    const src = tag.match(/src="([^"]+)"/);
    return !src || !html.includes(src[1]);
  });
  if (!missing.length) return buffer;
  const injection = missing.join('');
  if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, `${injection}</body>`);
  } else {
    html += injection;
  }
  return Buffer.from(html, 'utf8');
}

function serveStatic(req, res, pathname) {
  if (!fs.existsSync(PUBLIC_DIR)) {
    res.writeHead(200, { 'Content-Type': MIME['.html'], ...securityHeaders(req) });
    res.end('<h1>棋路 API 已启动</h1><p>把网页构建产物复制到 <code>public/</code> 目录即可。</p>');
    return;
  }
  let relative = decodeURIComponent(pathname);
  if (relative === '/') relative = '/index.html';
  let filePath = path.normalize(path.join(PUBLIC_DIR, relative));
  if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, securityHeaders(req));
    res.end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      const index = path.join(PUBLIC_DIR, 'index.html');
      if (fs.existsSync(index)) {
        res.writeHead(200, {
          'Content-Type': MIME['.html'],
          'Cache-Control': 'no-cache',
          ...securityHeaders(req)
        });
        fs.createReadStream(index).pipe(res);
      } else {
        res.writeHead(404, securityHeaders(req));
        res.end('Not found');
      }
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, ...securityHeaders(req) });
      res.end();
      return;
    }
    const injectTags = injectionTagsFor(filePath);
    const shouldInject = injectTags.length > 0;
    const canGzip = acceptsGzip(req) && (shouldInject || stat.size > 1024) && COMPRESSIBLE.has(type);
    const headers = {
      'Content-Type': type,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400',
      ETag: etag,
      ...securityHeaders(req)
    };
    if (canGzip) {
      headers['Content-Encoding'] = 'gzip';
      headers.Vary = 'Accept-Encoding';
    }
    res.writeHead(200, headers);
    if (req.method === 'HEAD') { res.end(); return; }

    if (shouldInject) {
      fs.readFile(filePath, (readErr, raw) => {
        if (readErr) {
          res.destroy();
          return;
        }
        const body = injectHtmlTags(raw, injectTags);
        if (canGzip) {
          zlib.gzip(body, { level: 6 }, (gzipErr, compressed) => {
            if (gzipErr) { res.destroy(); return; }
            res.end(compressed);
          });
        } else {
          res.end(body);
        }
      });
      return;
    }

    const stream = fs.createReadStream(filePath);
    if (canGzip) stream.pipe(zlib.createGzip({ level: 6 })).pipe(res);
    else stream.pipe(res);
  });
}

/* -------------------------------- 路由 -------------------------------- */

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method;
  const ip = clientIp(req);

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      ...securityHeaders(req),
      ...corsHeaders(req),
      'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token',
      'Access-Control-Max-Age': '86400'
    });
    res.end();
    return;
  }

  if (!pathname.startsWith('/api/')) {
    if (method === 'GET' || method === 'HEAD') {
      if (pathname === '/login') return serveStatic(req, res, '/login.html');
      if (pathname === '/xiangqi') return serveStatic(req, res, '/xiangqi.html');
      return serveStatic(req, res, pathname);
    }
    return sendJson(req, res, 405, { ok: false, error: 'Method Not Allowed' });
  }

  // ---------- 探活与配置 ----------
  if (pathname === '/api/health' && method === 'GET') {
    const stats = await store.stats();
    return sendJson(req, res, 200, {
      ok: true,
      app: 'qilu-chess-api',
      version: VERSION,
      driver: store.db.driver,
      uptime: Math.round(process.uptime()),
      time: new Date().toISOString(),
      stats,
      rooms: rooms.stats(),
      matchmaking: matchmaker.stats(),
      fps: fpsHub.stats(),
      backup: backup ? backup.lastSnapshot : null
    });
  }

  if (pathname === '/api/config' && method === 'GET') {
    return sendJson(req, res, 200, {
      ok: true,
      version: VERSION,
      registration: ALLOW_REGISTRATION,
      features: ['accounts', 'engine-arbitration', 'server-elo', 'relay-rooms', 'matchmaking', 'xiangqi', 'backups'],
      limits: {
        minMatchIntervalMs: Number(process.env.MIN_MATCH_INTERVAL_MS || 3000),
        dailyRated: Number(process.env.DAILY_RATED_LIMIT || 80)
      }
    });
  }

  if (pathname === '/api/stats' && method === 'GET') {
    const stats = await store.stats();
    return sendJson(req, res, 200, { ok: true, ...stats, rooms: rooms.stats() });
  }

  if (pathname === '/api/leaderboard' && method === 'GET') {
    const limit = clampInt(url.searchParams.get('limit'), 1, 500, 100);
    const gameType = url.searchParams.get('game') === 'xiangqi' ? 'xiangqi' : 'chess';
    if (gameType === 'xiangqi') {
      const rows = await store.gameLeaderboard('xiangqi', limit);
      return sendJson(req, res, 200, {
        ok: true,
        gameType,
        players: rows.map((r, i) => ({
          rank: i + 1,
          playerId: r.player_id,
          name: r.name,
          rating: r.rating,
          wins: r.wins,
          draws: r.draws,
          losses: r.losses,
          games: r.wins + r.draws + r.losses
        }))
      });
    }
    const includeBots = url.searchParams.get('bots') !== '0';
    const rows = await store.leaderboard(limit, includeBots);
    return sendJson(req, res, 200, {
      ok: true,
      gameType,
      players: rows.map((p, i) => publicPlayer({ ...p, rank: i + 1 }))
    });
  }

  // ---------- 账号 ----------
  if (pathname === '/api/auth/register' && method === 'POST') {
    if (!limiter.register.take(ip)) return tooMany(res, req, 600000);
    const body = await readJson(req);
    const result = await auth.register(body, { ip });
    if (!result.ok) return sendJson(req, res, result.status || 400, { ok: false, error: result.error });
    const session = await auth.createSession(result.user.user_id, { ip, ua: req.headers['user-agent'] });
    setCookie(req, res, sessionCookie(session.token, {
      secure: isSecureRequest(req) || String(process.env.COOKIE_SECURE || '') === '1'
    }));
    return sendJson(req, res, 201, {
      ok: true,
      user: publicUser(result.user),
      player: publicPlayer(result.player),
      merged: result.merged,
      token: session.token,
      expiresAt: session.expiresAt
    });
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    if (!limiter.auth.take(ip)) return tooMany(res, req, 600000);
    const body = await readJson(req);
    const result = await auth.login(body, { ip });
    if (!result.ok) return sendJson(req, res, result.status || 401, { ok: false, error: result.error });
    const session = await auth.createSession(result.user.user_id, { ip, ua: req.headers['user-agent'] });
    setCookie(req, res, sessionCookie(session.token, {
      secure: isSecureRequest(req) || String(process.env.COOKIE_SECURE || '') === '1'
    }));
    return sendJson(req, res, 200, {
      ok: true,
      user: publicUser(result.user),
      player: publicPlayer(result.player),
      token: session.token,
      expiresAt: session.expiresAt
    });
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    await auth.authenticate(req, { touch: false }).then(async identity => {
      if (identity.sessionToken) await auth.logout(identity.sessionToken);
    });
    setCookie(req, res, clearSessionCookie({
      secure: isSecureRequest(req) || String(process.env.COOKIE_SECURE || '') === '1'
    }));
    return sendJson(req, res, 200, { ok: true });
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    const identity = await auth.authenticate(req, { touch: false });
    if (identity.kind !== 'user') {
      return sendJson(req, res, 200, {
        ok: true, authenticated: false,
        player: identity.player ? publicPlayer(identity.player) : null,
        guest: identity.kind === 'guest'
      });
    }
    const rank = await store.playerRank(identity.player.player_id);
    const xiangqiRating = await store.getGameRating(identity.player.player_id, 'xiangqi');
    return sendJson(req, res, 200, {
      ok: true,
      authenticated: true,
      user: publicUser(identity.user),
      player: publicPlayer({ ...identity.player, rank }),
      ratings: {
        chess: publicPlayer({ ...identity.player, rank }),
        xiangqi: publicGameRating(xiangqiRating)
      }
    });
  }

  if (pathname === '/api/auth/password' && method === 'POST') {
    const identity = await auth.authenticate(req);
    if (identity.kind !== 'user') return sendJson(req, res, 401, { ok: false, error: '请先登录' });
    if (!limiter.auth.take(`pw:${identity.user.user_id}`)) return tooMany(res, req, 600000);
    const body = await readJson(req);
    const result = await auth.changePassword(
      identity.user.user_id, body.oldPassword, body.newPassword, identity.tokenHash
    );
    if (!result.ok) return sendJson(req, res, result.status || 400, { ok: false, error: result.error });
    return sendJson(req, res, 200, { ok: true });
  }

  /** 把当前设备上的游客战绩并入已登录账号 */
  if (pathname === '/api/auth/bind' && method === 'POST') {
    const identity = await auth.authenticate(req);
    if (identity.kind !== 'user') return sendJson(req, res, 401, { ok: false, error: '请先登录' });
    const body = await readJson(req);
    const guestId = String(body.guestPlayerId || '').trim();
    if (!guestId) return sendJson(req, res, 400, { ok: false, error: '缺少 guestPlayerId' });
    if (guestId === identity.player.player_id) {
      return sendJson(req, res, 200, { ok: true, merged: false, player: publicPlayer(identity.player) });
    }
    const guest = await store.getPlayer(guestId);
    if (!guest) return sendJson(req, res, 404, { ok: false, error: '游客战绩不存在' });
    if (guest.user_id) return sendJson(req, res, 409, { ok: false, error: '该战绩已绑定其他账号' });
    const merged = await store.mergePlayer(guestId, identity.player.player_id);
    await store.audit({ kind: 'bind-guest', actor: identity.user.user_id, ip, detail: guestId });
    return sendJson(req, res, 200, { ok: true, merged: true, player: publicPlayer(merged) });
  }

  // ---------- 通用游戏存档 ----------
  const saveMatch = pathname.match(/^\/api\/game-saves\/([a-z0-9_-]{1,48})$/i);
  if (saveMatch && (method === 'GET' || method === 'PUT')) {
    const identity = await auth.authenticate(req, { touch: false });
    if (identity.kind !== 'user') return sendJson(req, res, 401, { ok: false, error: '请先登录' });
    const gameKey = saveMatch[1].toLowerCase();
    if (method === 'GET') {
      const save = await store.getGameSave(identity.user.user_id, gameKey);
      return sendJson(req, res, 200, { ok: true, save });
    }
    if (!limiter.post.take(`save:${identity.user.user_id}`)) return tooMany(res, req);
    const body = await readJson(req);
    if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) {
      return sendJson(req, res, 400, { ok: false, error: 'data 必须是对象' });
    }
    if (JSON.stringify(body.data).length > 256000) {
      return sendJson(req, res, 413, { ok: false, error: '存档不能超过 256KB' });
    }
    const version = clampInt(body.version, 1, 2147483647, 1);
    const expectedRevision = body.expectedRevision === undefined || body.expectedRevision === null
      ? null
      : clampInt(body.expectedRevision, 0, 2147483647, -1);
    if (body.expectedRevision !== undefined && expectedRevision < 0) {
      return sendJson(req, res, 400, { ok: false, error: 'expectedRevision 必须是非负整数' });
    }
    try {
      const save = await store.upsertGameSave(identity.user.user_id, gameKey, body.data, version, expectedRevision);
      return sendJson(req, res, 200, { ok: true, save });
    } catch (error) {
      if (error.code === 'SAVE_REVISION_CONFLICT') {
        return sendJson(req, res, 409, {
          ok: false,
          error: '存档已在其他设备更新，请选择保留本端或云端版本',
          code: 'SAVE_REVISION_CONFLICT',
          serverSave: error.serverSave || null
        });
      }
      throw error;
    }
  }

  // ---------- 奖励领取幂等账本（领取动作由客户端业务发起，服务端只保证 claimId 不重复） ----------
  const rewardMatch = pathname.match(/^\/api\/rewards\/([a-z0-9_-]{1,48})\/claim$/i);
  if (rewardMatch && method === 'POST') {
    const identity = await auth.authenticate(req, { touch: false });
    if (identity.kind !== 'user') return sendJson(req, res, 401, { ok: false, error: '请先登录' });
    if (!limiter.post.take(`reward:${identity.user.user_id}`)) return tooMany(res, req);
    const body = await readJson(req);
    const claimId = String(body.claimId || '').trim().slice(0, 120);
    if (!/^[a-z0-9:._-]{4,120}$/i.test(claimId)) {
      return sendJson(req, res, 400, { ok: false, error: 'claimId 格式不正确' });
    }
    const result = await store.claimReward(identity.user.user_id, rewardMatch[1].toLowerCase(), claimId, body.payload || null);
    return sendJson(req, res, result.duplicate ? 200 : 201, { ok: true, ...result });
  }

  // ---------- 前端错误上报 ----------
  if (pathname === '/api/client-errors' && method === 'POST') {
    if (!limiter.post.take(`errors:${ip}`)) return tooMany(res, req, 60000);
    const body = await readJson(req);
    const message = String(body.message || '').slice(0, 1000);
    if (!message) return sendJson(req, res, 400, { ok: false, error: '缺少错误信息' });
    const identity = await auth.authenticate(req, { touch: false }).catch(() => ({ kind: 'anon' }));
    await store.recordClientEvent({
      userId: identity.kind === 'user' ? identity.user.user_id : null,
      eventType: 'web-error',
      gameKey: /^[a-z0-9_-]{1,48}$/i.test(String(body.gameKey || '')) ? String(body.gameKey) : null,
      message,
      detail: {
        source: String(body.source || '').slice(0, 300),
        line: Number(body.line) || null,
        column: Number(body.column) || null,
        stack: String(body.stack || '').slice(0, 4000),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 500)
      },
      ip
    });
    return sendJson(req, res, 202, { ok: true });
  }

  // ---------- v3.1 服务端权威经济 ----------
  if (pathname === '/api/economy/wallet' && method === 'GET') {
    const identity = await auth.authenticate(req, { touch: false });
    if (identity.kind !== 'user') return sendJson(req, res, 401, { ok: false, error: '请先登录' });
    const wallet = await store.getWallet(identity.user.user_id);
    return sendJson(req, res, 200, { ok: true, user: publicUser(identity.user), wallet });
  }

  if (pathname === '/api/economy/transactions' && method === 'GET') {
    const identity = await auth.authenticate(req, { touch: false });
    if (identity.kind !== 'user') return sendJson(req, res, 401, { ok: false, error: '请先登录' });
    const limit = clampInt(url.searchParams.get('limit'), 1, 100, 30);
    const transactions = await store.listWalletTransactions(identity.user.user_id, limit);
    return sendJson(req, res, 200, { ok: true, transactions });
  }

  if (pathname === '/api/economy/claim' && method === 'POST') {
    const identity = await auth.authenticate(req, { touch: false });
    if (identity.kind !== 'user') return sendJson(req, res, 401, { ok: false, error: '请先登录' });
    if (!limiter.post.take(`eco-claim:${identity.user.user_id}`)) return tooMany(res, req);
    const body = await readJson(req);
    const source = String(body.source || '').toLowerCase();
    const rule = rewardForKey(source);
    if (!rule) return sendJson(req, res, 400, { ok: false, error: '不支持的奖励来源' });

    const pid = identity.player.player_id;
    let matchId = body.matchId ? String(body.matchId).slice(0, 120) : '';
    let courseId = body.courseId ? String(body.courseId).slice(0, 120) : '';
    let evidence = null;

    if (rule.window === 'match') {
      if (!matchId) return sendJson(req, res, 400, { ok: false, error: '缺少对局凭证 matchId' });
      if (source.startsWith('fps-')) {
        evidence = fpsHub.getResult(matchId);
        if (!evidence) {
          const stored = await store.getFpsMatch(matchId);
          evidence = stored ? stored.summary : null;
        }
        if (!evidence || !Array.isArray(evidence.ranking)) {
          return sendJson(req, res, 404, { ok: false, error: '未找到服务端确认的 FPS 对局' });
        }
        const row = evidence.ranking.find(p => p.playerId === pid);
        if (!row) return sendJson(req, res, 403, { ok: false, error: '你未参与该对局' });
        if (source === 'fps-match-win' && evidence.winnerId !== pid) {
          return sendJson(req, res, 409, { ok: false, error: '仅获胜玩家可领取胜利奖励' });
        }
        if (source === 'fps-range-complete' && evidence.mode !== 'range') {
          return sendJson(req, res, 409, { ok: false, error: '该凭证不是靶场结算' });
        }
      } else if (source === 'chess-win') {
        const match = await store.getMatch(matchId);
        if (!match || match.player_id !== pid || match.result !== 'win' || !match.verified) {
          return sendJson(req, res, 409, { ok: false, error: '未找到经服务端验证的获胜对局' });
        }
        evidence = { matchId, verified: true };
      } else {
        return sendJson(req, res, 400, { ok: false, error: '该奖励来源尚未接入服务端凭证' });
      }
    }

    if (rule.window === 'course') {
      if (!/^[a-z0-9:._-]{1,120}$/i.test(courseId)) {
        return sendJson(req, res, 400, { ok: false, error: '缺少合法的课程完成凭证 courseId' });
      }
      // 课程进度目前主要保存在云存档/本地，服务端尚不能独立证明每一课完成；
      // 这里保证同一课程只发一次且留痕，不把它描述成强反作弊证明。
      evidence = {
        courseId,
        attested: true,
        completionHash: body.completionHash ? String(body.completionHash).slice(0, 160) : null,
        claimedAt: new Date().toISOString()
      };
    }

    const claimId = buildRewardClaimId(source, {
      userId: identity.user.user_id,
      matchId,
      courseId,
      date: new Date()
    });
    if (!claimId) return sendJson(req, res, 400, { ok: false, error: '奖励幂等键生成失败' });

    try {
      const result = await store.applyWalletTransaction(identity.user.user_id, {
        delta: rule.coins,
        reason: rule.reason,
        idempotencyKey: claimId,
        meta: { source, matchId: matchId || null, courseId: courseId || null, evidence, clientPayload: body.payload || null }
      });
      return sendJson(req, res, result.duplicate ? 200 : 201, {
        ok: true,
        duplicate: result.duplicate,
        wallet: result.wallet,
        transaction: result.transaction,
        reward: rule
      });
    } catch (error) {
      return sendJson(req, res, error.statusCode || 500, { ok: false, code: error.code, error: error.message });
    }
  }

  if (pathname === '/api/economy/purchase' && method === 'POST') {
    const identity = await auth.authenticate(req, { touch: false });
    if (identity.kind !== 'user') return sendJson(req, res, 401, { ok: false, error: '请先登录' });
    if (!limiter.post.take(`eco-buy:${identity.user.user_id}`)) return tooMany(res, req);
    const body = await readJson(req);
    const item = shopItem(body.itemId);
    if (!item) return sendJson(req, res, 404, { ok: false, error: '商品不存在' });
    const purchaseId = String(body.purchaseId || '').trim();
    if (!/^[a-z0-9:._-]{8,160}$/i.test(purchaseId)) {
      return sendJson(req, res, 400, { ok: false, error: 'purchaseId 必须是 8–160 位合法幂等键' });
    }
    try {
      const result = await store.applyWalletTransaction(identity.user.user_id, {
        delta: -item.price,
        reason: `purchase:${body.itemId.toLowerCase()}`,
        idempotencyKey: `buy:${identity.user.user_id}:${body.itemId.toLowerCase()}:${purchaseId}`,
        meta: { itemId: body.itemId.toLowerCase(), item, purchaseId }
      });
      return sendJson(req, res, result.duplicate ? 200 : 201, {
        ok: true,
        duplicate: result.duplicate,
        wallet: result.wallet,
        transaction: result.transaction,
        item
      });
    } catch (error) {
      return sendJson(req, res, error.statusCode || 500, { ok: false, code: error.code, error: error.message });
    }
  }

  if (pathname === '/api/economy/catalog' && method === 'GET') {
    return sendJson(req, res, 200, { ok: true, rewards: REWARDS, items: SHOP_ITEMS });
  }

  // ---------- v3.1 服务端权威 FPS 房间 ----------
  async function fpsPid(req, body = {}) {
    const identity = await auth.authenticate(req, { touch: false });
    if (identity.kind === 'user' && identity.player) {
      return { identity, pid: identity.player.player_id, name: identity.player.name };
    }
    return {
      identity,
      pid: String(body.playerId || '').replace(/[^a-zA-Z0-9_:-]{3,80}/g, '').slice(0, 80),
      name: String(body.name || '游客').slice(0, 32)
    };
  }

  if (pathname === '/api/fps/rooms' && method === 'POST') {
    const body = await readJson(req);
    const { pid, name } = await fpsPid(req, body);
    if (!pid) return sendJson(req, res, 401, { ok: false, error: '缺少玩家身份' });
    if (!limiter.post.take(`fps-create:${pid}`)) return tooMany(res, req);
    const room = fpsHub.createRoom({ hostId: pid, name, mode: body.mode });
    return sendJson(req, res, 201, { ok: true, room: fpsHub.snapshot(room.code, pid) });
  }

  const fpsAction = pathname.match(/^\/api\/fps\/rooms\/([A-Z0-9]{4,10})\/(join|start|leave|input|shot|respawn|finish)$/i);
  if (fpsAction && method === 'POST') {
    const code = fpsAction[1].toUpperCase();
    const action = fpsAction[2].toLowerCase();
    const body = await readJson(req);
    const { pid, name } = await fpsPid(req, body);
    if (!pid) return sendJson(req, res, 401, { ok: false, error: '缺少玩家身份' });

    if ((action === 'input' || action === 'shot') && !fpsInputLimiter.take(`fps:${pid}`).ok) {
      return tooMany(res, req, 1000);
    }

    try {
      let result;
      if (action === 'join') {
        const joined = fpsHub.join(code, { playerId: pid, name });
        result = { room: fpsHub.snapshot(code, pid) };
      } else if (action === 'start') {
        fpsHub.start(code, pid);
        result = { room: fpsHub.snapshot(code, pid) };
      } else if (action === 'leave') {
        fpsHub.leave(code, pid);
        result = { ok: true };
      } else if (action === 'input') {
        result = fpsHub.input(code, pid, body);
        result.room = fpsHub.snapshot(code, pid);
      } else if (action === 'shot') {
        result = fpsHub.shot(code, pid, body);
        result.room = fpsHub.snapshot(code, pid);
      } else if (action === 'respawn') {
        result = fpsHub.respawn(code, pid);
        result.room = fpsHub.snapshot(code, pid);
      } else if (action === 'finish') {
        const room = fpsHub.finish(code, pid, { reason: body.reason || 'host-stop' });
        if (room.result) await store.recordFpsMatch(room.result).catch(() => {});
        result = { room: fpsHub.snapshot(code, pid) };
      }
      return sendJson(req, res, 200, { ok: true, ...result });
    } catch (error) {
      return sendJson(req, res, error.statusCode || 400, { ok: false, code: error.code, error: error.message });
    }
  }

  const fpsState = pathname.match(/^\/api\/fps\/rooms\/([A-Z0-9]{4,10})$/i);
  if (fpsState && method === 'GET') {
    const code = fpsState[1].toUpperCase();
    const identity = await auth.authenticate(req, { touch: false });
    const pid = identity.kind === 'user' && identity.player
      ? identity.player.player_id
      : String(url.searchParams.get('playerId') || '').replace(/[^a-zA-Z0-9_:-]{3,80}/g, '');
    try {
      const room = fpsHub.snapshot(code, pid, Number(url.searchParams.get('cursor') || 0));
      return sendJson(req, res, 200, { ok: true, ...room });
    } catch (error) {
      return sendJson(req, res, error.statusCode || 404, { ok: false, code: error.code, error: error.message });
    }
  }

  // ---------- 玩家 ----------
  if (pathname === '/api/players' && method === 'POST') {
    if (!limiter.post.take(ip)) return tooMany(res, req);
    const body = await readJson(req);
    const identity = await auth.authenticate(req, { touch: false });

    // 已登录：返回账号玩家，不再新建游客
    if (identity.kind === 'user') {
      return sendJson(req, res, 200, {
        ok: true, player: publicPlayer(identity.player), claimed: true, secret: null
      });
    }

    const name = auth.validateDisplayName(body.name, '匿名棋手');
    const playerId = randomId('p', 9);
    const player = await store.createPlayer({ playerId, name });
    const secret = await auth.issueGuestSecret(playerId);
    await store.audit({ kind: 'guest-create', actor: playerId, ip });
    return sendJson(req, res, 201, {
      ok: true, player: publicPlayer(player), claimed: false, secret,
      hint: '请把 secret 保存在本地，后续上报对局需带 Authorization: Bearer <secret>'
    });
  }

  const playerMatch = pathname.match(/^\/api\/players\/([^/]+)$/);
  if (playerMatch && method === 'GET') {
    const id = decodeURIComponent(playerMatch[1]).slice(0, 80);
    const player = await store.getPlayer(id);
    if (!player) return sendJson(req, res, 404, { ok: false, error: '玩家不存在' });
    const rank = await store.playerRank(id);
    return sendJson(req, res, 200, { ok: true, player: publicPlayer({ ...player, rank }) });
  }

  const playerMatches = pathname.match(/^\/api\/players\/([^/]+)\/matches$/);
  if (playerMatches && method === 'GET') {
    const id = decodeURIComponent(playerMatches[1]).slice(0, 80);
    const limit = clampInt(url.searchParams.get('limit'), 1, 200, 50);
    const rows = await store.listMatches({ playerId: id, limit });
    return sendJson(req, res, 200, { ok: true, matches: rows.map(publicMatch) });
  }

  // ---------- 对局上报（服务端仲裁） ----------
  if (pathname === '/api/matches' && method === 'POST') {
    const identity = await auth.authenticate(req, { touch: false });
    const key = identity.player ? identity.player.player_id : ip;
    if (!limiter.match.take(key)) return tooMany(res, req);
    if (!limiter.post.take(ip)) return tooMany(res, req);
    const body = await readJson(req);
    const result = await verifier.submit({ identity, body, ip });
    if (!result.ok) {
      return sendJson(req, res, result.status || 400, {
        ok: false, error: result.error, verdict: result.verdict,
        engineResult: result.engineResult, engineReason: result.engineReason
      });
    }
    return sendJson(req, res, result.duplicate ? 200 : 201, {
      ok: true,
      duplicate: result.duplicate,
      matchId: result.matchId,
      delta: result.delta,
      rating: result.rating,
      player: publicPlayer(result.player),
      verified: result.verified,
      rated: result.rated,
      verdict: result.verdict,
      note: result.note,
      plies: result.plies,
      engineResult: result.engineResult,
      engineReason: result.engineReason
    });
  }

  if (pathname === '/api/matches' && method === 'GET') {
    const playerId = String(url.searchParams.get('playerId') || '').slice(0, 80);
    const limit = clampInt(url.searchParams.get('limit'), 1, 200, 50);
    const rows = await store.listMatches({ playerId: playerId || undefined, limit });
    return sendJson(req, res, 200, { ok: true, matches: rows.map(publicMatch) });
  }

  // ---------- 陌生人匹配 ----------
  if (pathname === '/api/matchmaking/join' && method === 'POST') {
    if (!limiter.post.take(ip)) return tooMany(res, req);
    const identity = await auth.authenticate(req, { touch: false });
    if (identity.kind !== 'user' || !identity.player) {
      return sendJson(req, res, 401, { ok: false, error: '请先登录后再匹配陌生人' });
    }
    const body = await readJson(req);
    const gameType = body.gameType === 'xiangqi' ? 'xiangqi' : 'chess';
    const ratingRow = gameType === 'xiangqi'
      ? await store.getGameRating(identity.player.player_id, gameType)
      : identity.player;
    const result = matchmaker.join({
      playerId: identity.player.player_id,
      name: identity.player.name || identity.user.display_name,
      rating: ratingRow ? ratingRow.rating : 800,
      gameType
    });
    return sendJson(req, res, result.ok ? 200 : (result.status || 400), result);
  }

  if (pathname === '/api/matchmaking/status' && method === 'GET') {
    const identity = await auth.authenticate(req, { touch: false });
    if (!identity.player) return sendJson(req, res, 401, { ok: false, error: '请先登录' });
    return sendJson(req, res, 200, { ok: true, ...matchmaker.status(identity.player.player_id) });
  }

  if (pathname === '/api/matchmaking/leave' && method === 'POST') {
    const identity = await auth.authenticate(req, { touch: false });
    if (identity.player) matchmaker.leave(identity.player.player_id);
    return sendJson(req, res, 200, { ok: true });
  }

  // ---------- 房间中转 ----------
  if (pathname === '/api/rooms' && method === 'POST') {
    if (!limiter.post.take(ip)) return tooMany(res, req);
    const identity = await auth.authenticate(req, { touch: false });
    const body = await readJson(req);
    const created = rooms.create({
      playerId: identity.player ? identity.player.player_id : null,
      name: auth.validateDisplayName(body.name || (identity.player && identity.player.name), '房主'),
      color: body.color,
      gameType: body.gameType === 'xiangqi' ? 'xiangqi' : 'chess',
      rated: body.rated === true,
      source: body.source === 'matchmaking' ? 'matchmaking' : 'friend'
    });
    if (!created.ok) return sendJson(req, res, created.status, { ok: false, error: created.error });
    return sendJson(req, res, 201, { ok: true, ...created });
  }

  const roomJoin = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)\/join$/);
  if (roomJoin && method === 'POST') {
    if (!limiter.post.take(ip)) return tooMany(res, req);
    const identity = await auth.authenticate(req, { touch: false });
    const body = await readJson(req);
    const joined = rooms.join(roomJoin[1], {
      playerId: identity.player ? identity.player.player_id : null,
      name: auth.validateDisplayName(body.name || (identity.player && identity.player.name), '对手')
    });
    if (!joined.ok) return sendJson(req, res, joined.status, { ok: false, error: joined.error });
    return sendJson(req, res, 200, { ok: true, ...joined });
  }

  const roomStream = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)\/stream$/);
  if (roomStream && method === 'GET') {
    if (!limiter.stream.take(ip)) return tooMany(res, req, 60000);
    const token = String(url.searchParams.get('token') || '');
    const result = rooms.subscribe(roomStream[1], token, res);
    if (!result.ok) return sendJson(req, res, result.status, { ok: false, error: result.error });
    return; // SSE 长连接，不结束响应
  }

  const roomMove = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)\/move$/);
  if (roomMove && method === 'POST') {
    const body = await readJson(req);
    const key = body.token ? `t:${String(body.token).slice(-12)}` : `ip:${ip}`;
    const gate = limiter.room.take(key);
    if (!gate.ok) return tooMany(res, req, gate.retryAfterMs);
    const result = rooms.move(roomMove[1], String(body.token || ''), body.uci);
    if (!result.ok) return sendJson(req, res, result.status, { ok: false, error: result.error });
    if (result.end) {
      const room = rooms.get(roomMove[1]);
      const rating = await settleXiangqiRoom(store, room);
      if (rating) {
        result.rating = rating;
        rooms.broadcast(room, { type: 'rating', rating });
      }
    }
    return sendJson(req, res, 200, { ok: true, ...result });
  }

  const roomAction = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)\/action$/);
  if (roomAction && method === 'POST') {
    const body = await readJson(req);
    const key = body.token ? `t:${String(body.token).slice(-12)}` : `ip:${ip}`;
    const gate = limiter.room.take(key, 2);
    if (!gate.ok) return tooMany(res, req, gate.retryAfterMs);
    const actionType = String(body.type || '');
    const result = rooms.action(roomAction[1], String(body.token || ''), actionType, body);
    if (!result.ok) return sendJson(req, res, result.status, { ok: false, error: result.error });
    if (actionType === 'flag') {
      const room = rooms.get(roomAction[1]);
      const rating = await settleXiangqiRoom(store, room);
      if (rating) {
        result.rating = rating;
        rooms.broadcast(room, { type: 'rating', rating });
      }
    }
    return sendJson(req, res, 200, { ok: true, ...result });
  }

  const roomDelete = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)$/);
  if (roomDelete && method === 'DELETE') {
    const body = await readJson(req);
    const result = rooms.close(roomDelete[1], String(body.token || req.headers['x-room-token'] || ''));
    if (!result.ok) return sendJson(req, res, result.status, { ok: false, error: result.error });
    return sendJson(req, res, 200, { ok: true });
  }

  const roomGet = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)$/);
  if (roomGet && method === 'GET') {
    const room = rooms.get(roomGet[1]);
    if (!room) return sendJson(req, res, 404, { ok: false, error: '房间不存在' });
    const token = String(url.searchParams.get('token') || '');
    return sendJson(req, res, 200, { ok: true, room: rooms.publicState(room, rooms.colorOf(room, token)) });
  }

  // ---------- 管理 ----------
  if (pathname.startsWith('/api/admin/')) {
    if (!ADMIN_TOKEN) return sendJson(req, res, 403, { ok: false, error: '未配置 ADMIN_TOKEN，管理接口已关闭' });
    if (!requireAdmin(req)) return sendJson(req, res, 401, { ok: false, error: '管理员令牌无效' });

    if (pathname === '/api/admin/backups' && method === 'GET') {
      return sendJson(req, res, 200, {
        ok: true,
        driver: store.db.driver,
        last: backup.lastSnapshot,
        files: backup.list()
      });
    }
    if (pathname === '/api/admin/backup' && method === 'POST') {
      const snap = await backup.snapshot('manual');
      return sendJson(req, res, 201, { ok: true, snapshot: snap });
    }
    if (pathname === '/api/admin/export' && method === 'GET') {
      const data = await backup.exportJson();
      return sendJson(req, res, 200, { ok: true, data });
    }
    const download = pathname.match(/^\/api\/admin\/backup\/([^/]+)$/);
    if (download && method === 'GET') {
      const file = backup.resolve(decodeURIComponent(download[1]));
      if (!file) return sendJson(req, res, 404, { ok: false, error: '备份不存在' });
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${path.basename(file)}"`,
        'Cache-Control': 'no-store',
        ...securityHeaders(req)
      });
      fs.createReadStream(file).pipe(res);
      return;
    }
    return sendJson(req, res, 404, { ok: false, error: '管理接口不存在' });
  }

  return sendJson(req, res, 404, { ok: false, error: '接口不存在' });
}

/* -------------------------------- 启动 -------------------------------- */

function createServer() {
  const handler = async (req, res) => {
    try {
      await handle(req, res);
    } catch (err) {
      const status = err.statusCode || 500;
      if (status >= 500) console.error('[api]', err);
      if (!res.headersSent) {
        sendJson(req, res, status, { ok: false, error: status >= 500 ? '服务器错误' : err.message });
      } else {
        try { res.end(); } catch { /* ignore */ }
      }
    }
  };

  const keyPath = process.env.TLS_KEY;
  const certPath = process.env.TLS_CERT;
  if (keyPath && certPath && fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    return {
      server: https.createServer({ key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) }, handler),
      protocol: 'https'
    };
  }
  return { server: http.createServer(handler), protocol: 'http' };
}

async function main() {
  const db = await openDB({ dataDir: DATA_DIR });
  store.db = db;
  backup = new BackupManager(store, { dir: path.join(DATA_DIR, 'backups') });

  const { server, protocol } = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`[api] 棋路服务已启动 ${protocol}://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
    console.log(`[api] 存储驱动：${db.driver}${db.driver === 'sqlite' ? ` (${db.file})` : ''}`);
    console.log(`[api] 静态目录：${PUBLIC_DIR}`);
    console.log(`[api] 注册：${ALLOW_REGISTRATION ? '开启' : '关闭'}；管理接口：${ADMIN_TOKEN ? '开启' : '关闭'}`);
  });
  backup.start();

  // 每小时清理过期会话
  setInterval(() => { store.purgeExpiredSessions().catch(() => {}); }, 3600 * 1000).unref();

  const shutdown = async (signal) => {
    console.log(`[api] 收到 ${signal}，正在优雅退出…`);
    try {
      if (backup.enabled) await backup.snapshot('shutdown');
    } catch (err) {
      console.error('[api] 退出前备份失败：', err.message);
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 8000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

if (require.main === module) {
  main().catch(err => {
    console.error('[api] 启动失败：', err);
    process.exit(1);
  });
}

module.exports = { createServer, handle, store, auth, verifier, rooms, limiter, main };
