/* 通用登录云存档：HttpOnly Cookie 鉴权，失败时自动回退 localStorage。 */
(function () {
  'use strict';
  if (window.QiluCloudSave) return;

  const authCache = { at: 0, user: null, promise: null };
  const localKey = (game) => `qilu-save:${game}`;

  async function me(force = false) {
    const now = Date.now();
    if (!force && authCache.user && now - authCache.at < 60000) return authCache.user;
    if (!force && authCache.promise) return authCache.promise;
    authCache.promise = fetch('/api/auth/me', { credentials: 'include' })
      .then(r => r.json())
      .then(d => {
        authCache.at = Date.now();
        authCache.user = d && d.authenticated ? d.user : null;
        return authCache.user;
      })
      .catch(() => null)
      .finally(() => { authCache.promise = null; });
    return authCache.promise;
  }

  function readLocal(game) {
    try {
      const raw = localStorage.getItem(localKey(game));
      return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
  }

  function writeLocal(game, payload) {
    try { localStorage.setItem(localKey(game), JSON.stringify(payload)); } catch (_) {}
  }

  async function load(game, fallback = null) {
    const local = readLocal(game);
    const user = await me();
    if (!user) return local ? local.data : fallback;
    try {
      const res = await fetch(`/api/game-saves/${encodeURIComponent(game)}`, { credentials: 'include' });
      if (res.status === 401) return local ? local.data : fallback;
      const json = await res.json();
      if (!res.ok || json.ok === false) throw new Error(json.error || 'load failed');
      const cloud = json.save && json.save.data;
      const cloudUpdated = json.save ? Date.parse(json.save.updatedAt || 0) : 0;
      const localUpdated = local && local.updatedAt ? Date.parse(local.updatedAt) : 0;
      if (cloud && (!local || cloudUpdated >= localUpdated)) {
        const payload = { data: cloud, version: json.save.version, updatedAt: json.save.updatedAt };
        writeLocal(game, payload);
        return cloud;
      }
      if (local && local.data && localUpdated > cloudUpdated) {
        await save(game, local.data, local.version || 1);
        return local.data;
      }
      return cloud || (local ? local.data : fallback);
    } catch (_) {
      return local ? local.data : fallback;
    }
  }

  let timers = new Map();
  function save(game, data, version = 1) {
    const payload = { data, version: Number(version) || 1, updatedAt: new Date().toISOString() };
    writeLocal(game, payload);
    clearTimeout(timers.get(game));
    return new Promise((resolve) => {
      const timer = setTimeout(async () => {
        timers.delete(game);
        const user = await me();
        if (!user) return resolve({ ok: false, local: true });
        try {
          const res = await fetch(`/api/game-saves/${encodeURIComponent(game)}`, {
            method: 'PUT',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ data, version: payload.version })
          });
          const json = await res.json().catch(() => ({}));
          resolve({ ok: res.ok && json.ok !== false, local: false, save: json.save });
        } catch (_) {
          resolve({ ok: false, local: true });
        }
      }, 350);
      timers.set(game, timer);
    });
  }

  window.QiluCloudSave = { me, load, save, readLocal, writeLocal };
})();
