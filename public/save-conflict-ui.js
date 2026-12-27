/* 统一云存档冲突可视化合并弹窗。依赖 cloud-save.js 与 save-merge.js。 */
(function () {
  'use strict';
  if (window.QiluSaveConflictUI) return;

  let activeGame = null;
  let root = null;

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
      else if (value !== null && value !== undefined) node.setAttribute(key, value);
    }
    for (const child of [].concat(children)) {
      if (child == null) continue;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  function format(value) {
    if (value === undefined) return '（无此字段）';
    if (typeof value === 'string') return value;
    try { return JSON.stringify(value, null, 2); } catch { return String(value); }
  }

  function close() {
    if (root) root.remove();
    root = null;
    activeGame = null;
  }

  function render(game, detail) {
    close();
    if (!window.QiluSaveMerge || !window.QiluCloudSave) return;
    activeGame = game;
    const mergeLib = window.QiluSaveMerge;
    const local = detail.localData || {};
    const server = detail.serverSave?.data || {};
    const conflicts = mergeLib.diffData(local, server);
    const choices = {};

    const rows = conflicts.slice(0, 80).map(c => {
      const localPre = el('pre', { class: 'qsc-value local', text: format(c.local) });
      const serverPre = el('pre', { class: 'qsc-value server', text: format(c.server) });
      const localRadio = el('input', { type: 'radio', name: `qsc-${c.path}`, checked: 'checked' });
      const serverRadio = el('input', { type: 'radio', name: `qsc-${c.path}` });
      localRadio.addEventListener('change', () => { choices[c.path] = 'local'; });
      serverRadio.addEventListener('change', () => { choices[c.path] = 'server'; });
      choices[c.path] = 'local';
      return el('div', { class: 'qsc-row' }, [
        el('div', { class: 'qsc-path', text: c.path || '根对象' }),
        el('div', { class: 'qsc-options' }, [
          el('label', {}, [localRadio, el('span', { text: '本端' }), localPre]),
          el('label', {}, [serverRadio, el('span', { text: '云端' }), serverPre])
        ])
      ]);
    });

    const status = el('div', { class: 'qsc-status', text: `发现 ${conflicts.length} 个差异字段；可逐字段选择，或使用智能合并。` });

    async function submit(mode) {
      const buttons = root.querySelectorAll('button');
      buttons.forEach(b => { b.disabled = true; });
      try {
        let result;
        if (mode === 'local' || mode === 'server') {
          result = await window.QiluCloudSave.resolveConflict(game, mode);
        } else {
          const merged = mergeLib.mergeData(local, server, choices).merged;
          result = await window.QiluCloudSave.resolveConflict(game, 'merge', { data: merged });
        }
        if (result && result.ok === false && result.conflict) {
          status.textContent = '云端在合并期间又更新了，请重新处理最新冲突。';
          const fresh = window.QiluCloudSave.getConflict(game);
          if (fresh) render(game, fresh);
          return;
        }
        close();
      } catch (err) {
        status.textContent = `合并失败：${err.message || err}`;
        buttons.forEach(b => { b.disabled = false; });
      }
    }

    root = el('div', { class: 'qsc-overlay', role: 'dialog', 'aria-modal': 'true' }, [
      el('style', { text: `
        .qsc-overlay{position:fixed;inset:0;z-index:99999;background:rgba(5,8,18,.72);display:flex;align-items:center;justify-content:center;padding:20px;font:14px/1.5 system-ui,"Microsoft YaHei",sans-serif}
        .qsc-modal{width:min(980px,96vw);max-height:90vh;overflow:auto;background:#111827;color:#e5e7eb;border:1px solid #334155;border-radius:18px;box-shadow:0 24px 80px #0008;padding:20px}
        .qsc-head{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;margin-bottom:12px}.qsc-title{font-size:20px;font-weight:800}.qsc-sub{color:#94a3b8;margin-top:4px}
        .qsc-status{background:#0f172a;border:1px solid #243244;border-radius:12px;padding:10px 12px;margin:10px 0;color:#cbd5e1}
        .qsc-row{border:1px solid #263449;border-radius:14px;padding:12px;margin:10px 0;background:#0b1220}.qsc-path{font-family:ui-monospace,Consolas,monospace;color:#93c5fd;font-weight:700;margin-bottom:8px;word-break:break-all}
        .qsc-options{display:grid;grid-template-columns:1fr 1fr;gap:10px}.qsc-options label{display:grid;grid-template-columns:auto 1fr;gap:6px 8px;align-items:start;background:#111c2e;border:1px solid #243244;border-radius:10px;padding:9px;cursor:pointer}
        .qsc-value{grid-column:1/-1;margin:0;max-height:150px;overflow:auto;white-space:pre-wrap;word-break:break-word;font-size:12px;color:#dbeafe}.qsc-value.server{color:#dcfce7}
        .qsc-actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end;position:sticky;bottom:-20px;background:linear-gradient(transparent,#111827 28%);padding-top:18px}
        .qsc-actions button{border:0;border-radius:11px;padding:10px 15px;font-weight:800;cursor:pointer;color:#e5e7eb;background:#334155}.qsc-actions .primary{background:#4f46e5}.qsc-actions .safe{background:#047857}.qsc-actions button:disabled{opacity:.55;cursor:wait}
        @media(max-width:720px){.qsc-options{grid-template-columns:1fr}.qsc-modal{padding:15px}}
      ` }),
      el('div', { class: 'qsc-modal' }, [
        el('div', { class: 'qsc-head' }, [
          el('div', {}, [
            el('div', { class: 'qsc-title', text: '云存档冲突合并' }),
            el('div', { class: 'qsc-sub', text: `${game} · 选择每个字段保留本端或云端，也可一键智能合并。` })
          ]),
          el('button', { onClick: close, 'aria-label': '关闭', text: '×' })
        ]),
        status,
        el('div', { class: 'qsc-list' }, rows),
        el('div', { class: 'qsc-actions' }, [
          el('button', { onClick: () => submit('local'), text: '全部保留本端' }),
          el('button', { onClick: () => submit('server'), text: '全部使用云端' }),
          el('button', { class: 'safe', onClick: () => {
            const auto = mergeLib.autoMerge(local, server, {
              localUpdatedAt: detail.localUpdatedAt,
              serverUpdatedAt: detail.serverSave?.updatedAt
            });
            for (const [path, value] of Object.entries(auto.choices || {})) choices[path] = value;
            submit('merge');
          }, text: '智能合并' }),
          el('button', { class: 'primary', onClick: () => submit('merge'), text: '按选择合并并保存' })
        ])
      ])
    ]);
    document.body.appendChild(root);
  }

  window.addEventListener('qilu-save-conflict', event => {
    const detail = event.detail || {};
    if (detail.game) render(detail.game, detail);
  });

  // 页面加载时若已有未处理冲突（例如刷新后），从本地冲突副本恢复。
  window.addEventListener('load', () => {
    setTimeout(() => {
      const api = window.QiluCloudSave;
      if (!api || !api.getConflict) return;
      // 不枚举所有游戏；各业务页可主动 dispatch 或调用 QiluSaveConflictUI.open(game)。
      window.QiluSaveConflictUI.open = game => {
        const conflict = api.getConflict(game);
        if (conflict) render(game, conflict);
      };
    }, 800);
  });

  window.QiluSaveConflictUI = { open: game => {
    const conflict = window.QiluCloudSave?.getConflict(game);
    if (conflict) render(game, conflict);
  } };
})();
