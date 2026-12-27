/* 轻量前端错误上报：同源 POST，失败静默，不影响游戏。 */
(function () {
  'use strict';
  if (window.__qiluErrorReport) return;
  window.__qiluErrorReport = true;

  const seen = new Map();
  const gameMatch = location.pathname.match(/^\/([a-z0-9-]+)\.html/i);
  const gameKey = gameMatch ? gameMatch[1].slice(0, 48) : 'portal';

  function report(payload) {
    try {
      const message = String(payload.message || '').slice(0, 900);
      if (!message || /ResizeObserver loop|Script error\.?/i.test(message)) return;
      const key = `${message}:${payload.line || 0}`;
      const now = Date.now();
      const last = seen.get(key) || 0;
      if (now - last < 15000) return;
      seen.set(key, now);
      if (seen.size > 40) seen.delete(seen.keys().next().value);

      const body = JSON.stringify({
        gameKey,
        message,
        source: payload.source || location.href,
        line: payload.line || 0,
        column: payload.column || 0,
        stack: payload.stack || '',
        at: new Date().toISOString()
      });

      if (navigator.sendBeacon) {
        const blob = new Blob([body], { type: 'application/json' });
        if (navigator.sendBeacon('/api/client-errors', blob)) return;
      }
      fetch('/api/client-errors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
        credentials: 'same-origin'
      }).catch(() => {});
    } catch (_) { /* 上报本身不能再抛错 */ }
  }

  window.addEventListener('error', (event) => {
    const err = event.error;
    report({
      message: err && err.message ? err.message : event.message,
      source: event.filename,
      line: event.lineno,
      column: event.colno,
      stack: err && err.stack ? err.stack : ''
    });
  }, true);

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    report({
      message: reason && reason.message ? reason.message : String(reason || 'Unhandled promise rejection'),
      stack: reason && reason.stack ? reason.stack : ''
    });
  });

  window.QiluErrorReport = { report };
})();
