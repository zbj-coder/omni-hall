/* 通用登录云存档：HttpOnly Cookie 鉴权，失败时自动回退 localStorage。 */
(function () {
  'use strict';
  if (window.QiluCloudSave) return;

  const authCache = { at: 0, user: null, promise: null };
  const localKey = (game) => `qilu-save:${game}`;
  const errorKey = 'qilu-cloud-save-errors';
  const games = new Map();
  const KNOWN_GAMES = ['lab-progress', 'squad-ops', 'apex-dusk', 'chess-review', 'xiangqi-review', 'xiangqi-courses'];

  function meta(game) {
    if (!games.has(game)) {
      games.set(game, {
        timer: null,
        inflight: false,
        dirty: false,
        revision: 0,
        serverRevision: 0,
        conflict: null,
        data: null,
        schemaVersion: 1,
        waiters: [],
        failures: 0
      });
    }
    return games.get(game);
  }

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
    } catch (error) {
      recordError(game, 'local-read', error);
      return null;
    }
  }

  function writeLocal(game, payload) {
    try {
      localStorage.setItem(localKey(game), JSON.stringify(payload));
      return true;
    } catch (error) {
      recordError(game, 'local-write', error);
      return false;
    }
  }

  function backupCloud(game, save) {
    try {
      if (save && save.data) {
        localStorage.setItem(`${localKey(game)}:cloud-backup`, JSON.stringify({
          data: save.data,
          version: save.version,
          updatedAt: save.updatedAt,
          backedUpAt: new Date().toISOString()
        }));
      }
    } catch (_) { /* 备份失败不阻断主流程 */ }
  }

  function recordError(game, type, error) {
    try {
      const list = JSON.parse(localStorage.getItem(errorKey) || '[]');
      list.unshift({
        game, type,
        message: String(error && (error.message || error) || error),
        at: new Date().toISOString()
      });
      localStorage.setItem(errorKey, JSON.stringify(list.slice(0, 20)));
    } catch (_) { /* 忽略日志写入失败 */ }
  }

  function settleWaiters(m, result) {
    const waiters = m.waiters.splice(0);
    waiters.forEach(resolve => resolve(result));
  }

  async function load(game, fallback = null) {
    const local = readLocal(game);
    const user = await me();
    if (!user) return local ? local.data : fallback;
    try {
      const res = await fetch(`/api/game-saves/${encodeURIComponent(game)}`, { credentials: 'include' });
      if (res.status === 401) return local ? local.data : fallback;
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) throw new Error(json.error || 'load failed');

      const cloudSave = json.save;
      const cloud = cloudSave && cloudSave.data;
      const cloudUpdated = cloudSave ? Date.parse(cloudSave.updatedAt || 0) : 0;
      const localUpdated = local && local.updatedAt ? Date.parse(local.updatedAt) : 0;
      const m = meta(game);
      m.schemaVersion = cloudSave?.version || local?.version || 1;
      m.serverRevision = Number(cloudSave?.revision || 0);

      if (cloudSave?.corrupted) {
        recordError(game, 'cloud-corrupted', '服务端存档 JSON 解析失败，已优先使用本地存档');
        return local?.data || fallback;
      }

      if (cloud && (!local || cloudUpdated >= localUpdated)) {
        const payload = { data: cloud, version: cloudSave.version, revision: cloudSave.revision, updatedAt: cloudSave.updatedAt };
        writeLocal(game, payload);
        m.data = cloud;
        return cloud;
      }

      if (local && local.data && localUpdated > cloudUpdated) {
        backupCloud(game, cloudSave);
        const result = await save(game, local.data, local.version || m.schemaVersion || 1, { immediate: true });
        if (result.conflict) return local.data;
        if (!result.ok) recordError(game, 'local-newer-push', result.error || 'push failed');
        return local.data;
      }

      const data = cloud || (local ? local.data : fallback);
      if (cloud) writeLocal(game, { data: cloud, version: cloudSave.version, revision: cloudSave.revision, updatedAt: cloudSave.updatedAt });
      m.data = data;
      return data;
    } catch (error) {
      recordError(game, 'load', error);
      return local ? local.data : fallback;
    }
  }

  async function putCloud(game, data, schemaVersion, expectedRevision = undefined) {
    const payload = { data, version: Number(schemaVersion) || 1 };
    if (expectedRevision !== undefined && expectedRevision !== null) payload.expectedRevision = expectedRevision;
    const res = await fetch(`/api/game-saves/${encodeURIComponent(game)}`, {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 409 && json.code === 'SAVE_REVISION_CONFLICT') {
      const error = new Error(json.error || 'save conflict');
      error.status = 409;
      error.code = 'SAVE_REVISION_CONFLICT';
      error.serverSave = json.serverSave || null;
      throw error;
    }
    if (!res.ok || json.ok === false) {
      const error = new Error(json.error || `save failed (${res.status})`);
      error.status = res.status;
      throw error;
    }
    return json.save;
  }

  async function flush(game) {
    const m = meta(game);
    clearTimeout(m.timer);
    m.timer = null;
    if (m.inflight || !m.dirty) return { ok: true, skipped: true };

    m.inflight = true;
    try {
      while (m.dirty) {
        const data = m.data;
        const revision = m.revision;
        const expectedServerRevision = m.serverRevision || 0;
        const schemaVersion = m.schemaVersion || 1;
        const user = await me();
        if (!user) {
          m.dirty = true;
          m.failures += 1;
          settleWaiters(m, { ok: false, local: true, error: 'not logged in' });
          return { ok: false, local: true };
        }

        try {
          const saved = await putCloud(game, data, schemaVersion, expectedServerRevision);
          m.failures = 0;
          if (m.revision === revision) {
            m.dirty = false;
            if (saved) {
              m.schemaVersion = saved.version || schemaVersion;
              m.serverRevision = Number(saved.revision || m.serverRevision + 1);
              writeLocal(game, {
                data,
                version: saved.version,
                revision: saved.revision,
                updatedAt: saved.updatedAt
              });
            }
          }
          settleWaiters(m, { ok: true, local: false, save: saved });
        } catch (error) {
          m.failures += 1;
          recordError(game, 'save', error);
          if (error.code === 'SAVE_REVISION_CONFLICT') {
            m.dirty = false;
            m.conflict = {
              localData: data,
              localUpdatedAt: new Date().toISOString(),
              serverSave: error.serverSave
            };
            writeLocal(game, {
              data,
              version: schemaVersion,
              revision: `conflict-${expectedServerRevision}`,
              updatedAt: new Date().toISOString(),
              conflict: true
            });
            try {
              localStorage.setItem(`${localKey(game)}:conflict`, JSON.stringify(m.conflict));
            } catch (_) { /* 冲突副本失败不阻断 */ }
            window.dispatchEvent(new CustomEvent('qilu-save-conflict', {
              detail: { game, ...m.conflict }
            }));
            settleWaiters(m, { ok: false, conflict: true, error: error.message, serverSave: error.serverSave });
            return { ok: false, conflict: true, error: error.message, serverSave: error.serverSave };
          }
          const retryable = !error.status || error.status === 408 || error.status === 429 || error.status >= 500;
          if (retryable && m.failures <= 3) {
            await new Promise(resolve => setTimeout(resolve, 700 * m.failures));
            continue;
          }
          settleWaiters(m, { ok: false, local: true, error: error.message });
          scheduleRetry(game);
          return { ok: false, local: true, error: error.message };
        }
      }
      return { ok: true, local: false };
    } finally {
      m.inflight = false;
      if (m.dirty && !m.timer) scheduleFlush(game, 1200);
    }
  }

  function scheduleFlush(game, delay = 350) {
    const m = meta(game);
    clearTimeout(m.timer);
    m.timer = setTimeout(() => {
      m.timer = null;
      flush(game);
    }, delay);
  }

  function scheduleRetry(game) {
    const m = meta(game);
    if (m.timer || !m.dirty) return;
    m.timer = setTimeout(() => {
      m.timer = null;
      flush(game);
    }, 5000);
  }

  function save(game, data, version = 1, options = {}) {
    const m = meta(game);
    m.data = data;
    m.revision += 1;
    m.schemaVersion = Number(version) || m.schemaVersion || 1;
    m.dirty = true;
    writeLocal(game, {
      data,
      version: m.schemaVersion,
      revision: m.serverRevision,
      updatedAt: new Date().toISOString()
    });

    const completion = new Promise(resolve => m.waiters.push(resolve));
    if (options.immediate) {
      clearTimeout(m.timer);
      m.timer = null;
      flush(game);
    } else if (!m.inflight) {
      scheduleFlush(game);
    }
    return completion;
  }

  function diffConflict(game) {
    const m = meta(game);
    const conflict = m.conflict;
    if (!conflict || !window.QiluSaveMerge) return [];
    return window.QiluSaveMerge.diffData(conflict.localData || {}, conflict.serverSave?.data || {});
  }

  async function resolveMerged(game, mergedData) {
    const m = meta(game);
    const conflict = m.conflict;
    if (!conflict) return { ok: false, error: '没有待处理冲突' };
    if (!mergedData || typeof mergedData !== 'object' || Array.isArray(mergedData)) {
      return { ok: false, error: '合并结果必须是对象' };
    }
    m.data = mergedData;
    m.conflict = null;
    m.dirty = false;
    const baseRevision = Number(conflict.serverSave?.revision || m.serverRevision || 0);
    let saved = null;
    try {
      saved = await putCloud(game, mergedData, m.schemaVersion || conflict.serverSave?.version || 1, baseRevision);
    } catch (error) {
      if (error.code === 'SAVE_REVISION_CONFLICT') {
        m.conflict = {
          localData: mergedData,
          localUpdatedAt: new Date().toISOString(),
          serverSave: error.serverSave
        };
        window.dispatchEvent(new CustomEvent('qilu-save-conflict', { detail: { game, ...m.conflict } }));
        return { ok: false, conflict: true, serverSave: error.serverSave };
      }
      throw error;
    }
    m.serverRevision = Number(saved?.revision || baseRevision + 1);
    writeLocal(game, {
      data: mergedData,
      version: saved?.version || m.schemaVersion || 1,
      revision: m.serverRevision,
      updatedAt: saved?.updatedAt || new Date().toISOString()
    });
    try { localStorage.removeItem(`${localKey(game)}:conflict`); } catch (_) { /* ignore */ }
    window.dispatchEvent(new CustomEvent('qilu-save-resolved', { detail: { game, choice: 'merge', save: saved } }));
    return { ok: true, choice: 'merge', data: mergedData, save: saved };
  }

  async function resolveConflict(game, choice, options = {}) {
    const m = meta(game);
    const conflict = m.conflict;
    if (!conflict) return { ok: false, error: '没有待处理冲突' };
    if (choice === 'merge') return resolveMerged(game, options.data);
    if (choice === 'server') {
      const serverSave = conflict.serverSave;
      const data = serverSave?.data || null;
      m.data = data;
      m.serverRevision = Number(serverSave?.revision || m.serverRevision);
      m.schemaVersion = Number(serverSave?.version || m.schemaVersion || 1);
      m.conflict = null;
      m.dirty = false;
      writeLocal(game, {
        data,
        version: m.schemaVersion,
        revision: m.serverRevision,
        updatedAt: serverSave?.updatedAt || new Date().toISOString()
      });
      try { localStorage.removeItem(`${localKey(game)}:conflict`); } catch (_) { /* ignore */ }
      window.dispatchEvent(new CustomEvent('qilu-save-resolved', { detail: { game, choice } }));
      return { ok: true, choice, data };
    }
    if (choice === 'local') {
      const data = conflict.localData;
      m.data = data;
      m.conflict = null;
      m.dirty = false;
      const saved = await putCloud(game, data, m.schemaVersion || 1, undefined);
      if (saved) {
        m.serverRevision = Number(saved.revision || m.serverRevision + 1);
        writeLocal(game, {
          data,
          version: saved.version,
          revision: saved.revision,
          updatedAt: saved.updatedAt
        });
      }
      try { localStorage.removeItem(`${localKey(game)}:conflict`); } catch (_) { /* ignore */ }
      window.dispatchEvent(new CustomEvent('qilu-save-resolved', { detail: { game, choice, save: saved } }));
      return { ok: true, choice, data, save: saved };
    }
    return { ok: false, error: 'choice 必须是 local 或 server' };
  }

  function getConflict(game) {
    return meta(game).conflict;
  }

  function listLocalGames() {
    const prefix = 'qilu-save:';
    const games = new Set();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i) || '';
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const game = rest.split(':')[0];
        if (game && !rest.includes(':') && /^[a-z0-9_-]{1,48}$/i.test(game)) games.add(game);
      }
    } catch (_) { /* 隐私模式等场景返回空列表 */ }
    KNOWN_GAMES.forEach(game => games.add(game));
    return [...games].sort();
  }

  async function exportAll(options = {}) {
    const includeCloud = options.includeCloud !== false;
    const names = options.games?.length ? options.games : listLocalGames();
    const saves = {};
    const user = includeCloud ? await me(true) : null;
    for (const game of names) {
      const local = readLocal(game);
      let cloud = null;
      if (user) {
        try {
          const res = await fetch(`/api/game-saves/${encodeURIComponent(game)}`, { credentials: 'include' });
          if (res.ok) {
            const json = await res.json();
            cloud = json.save || null;
          }
        } catch (_) { cloud = null; }
      }
      if (local || cloud) saves[game] = { local, cloud, exportedAt: new Date().toISOString() };
    }
    return {
      app: 'qilu-hall-saves',
      formatVersion: 1,
      exportedAt: new Date().toISOString(),
      authenticated: !!user,
      saves
    };
  }

  function downloadExport(bundle) {
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `qilu-saves-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function importAll(fileOrText, options = {}) {
    const text = typeof fileOrText === 'string' ? fileOrText : await fileOrText.text();
    const bundle = JSON.parse(text);
    if (!bundle || bundle.app !== 'qilu-hall-saves' || !bundle.saves || typeof bundle.saves !== 'object') {
      throw new Error('不是有效的万象互动馆存档备份文件');
    }
    const mode = options.mode === 'cloud' ? 'cloud' : 'local';
    const imported = [];
    for (const [game, entry] of Object.entries(bundle.saves)) {
      if (!/^[a-z0-9_-]{1,48}$/i.test(game)) continue;
      const chosen = mode === 'cloud' ? (entry.cloud || entry.local) : (entry.local || entry.cloud);
      const payload = chosen?.data !== undefined ? chosen : { data: chosen?.data ?? chosen };
      if (!payload || payload.data === undefined) continue;
      const version = Number(payload.version || 1);
      writeLocal(game, {
        data: payload.data,
        version,
        revision: payload.revision || 0,
        updatedAt: payload.updatedAt || new Date().toISOString(),
        importedAt: new Date().toISOString()
      });
      if (options.syncCloud) await save(game, payload.data, version, { immediate: true });
      imported.push(game);
    }
    return { ok: true, imported, count: imported.length };
  }

  function getSyncState(game) {
    const m = meta(game);
    const local = readLocal(game);
    return {
      game,
      dirty: !!m.dirty,
      inflight: !!m.inflight,
      revision: m.revision,
      serverRevision: m.serverRevision,
      failures: m.failures,
      conflict: !!m.conflict,
      lastLocalUpdate: local?.updatedAt || null
    };
  }

  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      for (const [game, m] of games) {
        if (m.dirty && !m.inflight) flush(game);
      }
    }
  });

  window.QiluCloudSave = {
    me, load, save, flush, resolveConflict, getConflict, diffConflict, readLocal, writeLocal,
    listLocalGames, exportAll, downloadExport, importAll, getSyncState
  };
})();
