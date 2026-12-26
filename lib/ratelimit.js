'use strict';
/**
 * 限流：滑动窗口 + 令牌桶，按 IP / 账号 / 房间三维度计数。
 * 纯内存实现，单实例足够；多实例部署需换成 Redis（接口保持一致即可）。
 */

class SlidingWindow {
  constructor(limit, windowMs) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.hits = new Map();
    this.lastSweep = Date.now();
  }

  /** 记录一次并返回是否放行 */
  take(key) {
    const now = Date.now();
    let arr = this.hits.get(key);
    if (!arr) { arr = []; this.hits.set(key, arr); }
    while (arr.length && now - arr[0] > this.windowMs) arr.shift();
    arr.push(now);
    this.sweep(now);
    return arr.length <= this.limit;
  }

  /** 只读查询，不计数 */
  peek(key) {
    const arr = this.hits.get(key);
    if (!arr) return { used: 0, limit: this.limit, retryAfterMs: 0 };
    const now = Date.now();
    while (arr.length && now - arr[0] > this.windowMs) arr.shift();
    const retryAfterMs = arr.length >= this.limit ? Math.max(0, this.windowMs - (now - arr[0])) : 0;
    return { used: arr.length, limit: this.limit, retryAfterMs };
  }

  reset(key) { this.hits.delete(key); }

  sweep(now = Date.now()) {
    if (now - this.lastSweep < 30000) return;
    this.lastSweep = now;
    for (const [key, arr] of this.hits) {
      if (!arr.length || now - arr[arr.length - 1] > this.windowMs) this.hits.delete(key);
    }
  }
}

class TokenBucket {
  constructor(capacity, refillPerSecond) {
    this.capacity = capacity;
    this.refill = refillPerSecond;
    this.buckets = new Map();
    this.lastSweep = Date.now();
  }

  take(key, cost = 1) {
    const now = Date.now();
    let b = this.buckets.get(key);
    if (!b) { b = { tokens: this.capacity, at: now }; this.buckets.set(key, b); }
    b.tokens = Math.min(this.capacity, b.tokens + ((now - b.at) / 1000) * this.refill);
    b.at = now;
    if (b.tokens < cost) {
      return { ok: false, retryAfterMs: Math.ceil(((cost - b.tokens) / this.refill) * 1000) };
    }
    b.tokens -= cost;
    this.sweep(now);
    return { ok: true, retryAfterMs: 0 };
  }

  sweep(now = Date.now()) {
    if (now - this.lastSweep < 60000) return;
    this.lastSweep = now;
    for (const [key, b] of this.buckets) {
      if (now - b.at > 600000) this.buckets.delete(key);
    }
  }
}

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = fwd || (req.socket && req.socket.remoteAddress) || 'unknown';
  return ip.replace(/^::ffff:/, '');
}

/** 全局限流策略表：每个名字一个窗口/桶，路由按名字取用 */
function createLimiters() {
  return {
    // 写接口：POST/PUT 总量
    post: new SlidingWindow(Number(process.env.RATE_POST || 40), 60 * 1000),
    // 登录/注册：防撞库
    auth: new SlidingWindow(Number(process.env.RATE_AUTH || 10), 10 * 60 * 1000),
    // 注册：更严格
    register: new SlidingWindow(Number(process.env.RATE_REGISTER || 5), 60 * 60 * 1000),
    // 对局上报
    match: new SlidingWindow(Number(process.env.RATE_MATCH || 30), 60 * 1000),
    // 房间转发（实时落子频率高，用令牌桶）
    room: new TokenBucket(Number(process.env.RATE_ROOM_BURST || 30), Number(process.env.RATE_ROOM_RATE || 4)),
    // SSE 连接建立
    stream: new SlidingWindow(Number(process.env.RATE_STREAM || 30), 60 * 1000)
  };
}

module.exports = { SlidingWindow, TokenBucket, createLimiters, clientIp };
