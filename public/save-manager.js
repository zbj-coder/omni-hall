/* 存档备份/恢复浮层：导出本机与云端存档 JSON，或从备份恢复。 */
(function () {
  'use strict';
  if (window.QiluSaveManager) return;

  const GAMES = [
    ['squad-ops', '枪战'],
    ['lab-progress', '理化沙盒'],
    ['apex-dusk', '极速黄昏'],
    ['chess-review', '国际象棋复习'],
    ['xiangqi-review', '中国象棋复习'],
    ['xiangqi-courses', '象棋课程']
  ];

  let root = null;
  let fileInput = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function formatTime(value) {
    const t = Date.parse(value || '');
    return Number.isFinite(t) ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '未知';
  }

  function ensureStyles() {
    if (document.getElementById('qilu-save-manager-style')) return;
    const style = el('style');
    style.id = 'qilu-save-manager-style';
    style.textContent = `
      #qiluSaveFab{position:fixed;left:14px;bottom:14px;z-index:9000;border:1px solid rgba(125,211,252,.42);background:rgba(4,14,28,.86);color:#bdefff;border-radius:999px;padding:9px 13px;font:900 12px/1 inherit;cursor:pointer;box-shadow:0 10px 28px rgba(0,0,0,.34);backdrop-filter:blur(10px)}
      #qiluSaveFab:hover{background:rgba(14,42,66,.94)}
      #qiluSaveModal{position:fixed;inset:0;z-index:9999;display:none;align-items:center;justify-content:center;padding:18px;background:rgba(1,5,12,.66)}
      #qiluSaveModal.open{display:flex}
      .qsm-card{width:min(560px,100%);max-height:84vh;overflow:auto;border:1px solid rgba(125,211,252,.28);border-radius:18px;background:linear-gradient(180deg,#0b1828,#07101d);color:#e8f6ff;box-shadow:0 28px 80px rgba(0,0,0,.55);padding:18px}
      .qsm-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
      .qsm-head h2{margin:0;font-size:17px}.qsm-head p{margin:4px 0 0;color:#8fb4c9;font-size:11px;line-height:1.5}
      .qsm-close{border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:#dff6ff;border-radius:10px;width:32px;height:32px;cursor:pointer}
      .qsm-actions{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}
      .qsm-actions button{border:1px solid rgba(125,211,252,.32);background:rgba(56,189,248,.13);color:#dff8ff;border-radius:11px;padding:9px 12px;font:900 12px inherit;cursor:pointer}
      .qsm-actions button.primary{background:#38bdf8;color:#04111d;border-color:#38bdf8}
      .qsm-actions button:disabled{opacity:.55;cursor:wait}
      .qsm-list{display:grid;gap:7px;margin-top:10px}
      .qsm-row{display:flex;align-items:center;justify-content:space-between;gap:10px;border:1px solid rgba(255,255,255,.09);background:rgba(255,255,255,.045);border-radius:12px;padding:9px 11px;font-size:12px}
      .qsm-row b{display:block}.qsm-row small{display:block;color:#8fb4c9;margin-top:3px}
      .qsm-dot{width:8px;height:8px;border-radius:50%;background:#526174;flex:0 0 auto}.qsm-dot.on{background:#6dffb0;box-shadow:0 0 12px rgba(109,255,176,.7)}
      #qiluSaveMsg{min-height:18px;color:#9eefff;font-size:11px;line-height:1.6;margin-top:9px}
      #qiluSaveMsg.err{color:#ff9db0}
      .qsm-note{margin-top:12px;padding:10px;border-radius:12px;background:rgba(255,209,102,.08);border:1px solid rgba(255,209,102,.18);color:#e8d7a3;font-size:11px;line-height:1.65}
    `;
    document.head.appendChild(style);
  }

  function setMessage(text, isError) {
    const msg = root?.querySelector('#qiluSaveMsg');
    if (!msg) return;
    msg.textContent = text || '';
    msg.classList.toggle('err', !!isError);
  }

  function renderList() {
    const list = root.querySelector('#qiluSaveList');
    list.innerHTML = '';
    const cloud = window.QiluCloudSave;
    GAMES.forEach(([game, label]) => {
      const local = cloud?.readLocal?.(game);
      const state = cloud?.getSyncState?.(game);
      const row = el('div', 'qsm-row');
      const left = el('div');
      left.appendChild(el('b', null, label));
      left.appendChild(el('small', null, local ? `本机更新：${formatTime(local.updatedAt)}${state?.dirty ? ' · 待同步' : ''}` : '本机暂无存档'));
      row.appendChild(left);
      const dot = el('i', `qsm-dot${local ? ' on' : ''}`);
      dot.title = local ? '本机有存档' : '无本机存档';
      row.appendChild(dot);
      list.appendChild(row);
    });
  }

  async function exportAll(includeCloud) {
    const cloud = window.QiluCloudSave;
    if (!cloud?.exportAll) throw new Error('存档模块尚未加载');
    setMessage(includeCloud ? '正在汇总本机与云端存档…' : '正在读取本机存档…');
    const bundle = await cloud.exportAll({ includeCloud });
    const count = Object.keys(bundle.saves || {}).length;
    if (!count) {
      setMessage('没有可导出的存档。', true);
      return;
    }
    cloud.downloadExport(bundle);
    setMessage(`已导出 ${count} 个游戏的存档备份。`);
  }

  async function importFile(syncCloud) {
    const cloud = window.QiluCloudSave;
    const file = fileInput?.files?.[0];
    if (!file) {
      setMessage('请先选择之前导出的 JSON 备份文件。', true);
      return;
    }
    setMessage(syncCloud ? '正在恢复并尝试同步云端；如遇冲突会弹出合并窗口…' : '正在恢复到本机…');
    const result = await cloud.importAll(file, { syncCloud });
    setMessage(`已恢复 ${result.count} 个存档：${result.imported.join('、')}。即将刷新页面。`);
    renderList();
    setTimeout(() => window.location.reload(), 900);
  }

  function open() {
    ensureStyles();
    if (!root) {
      root = el('div');
      root.id = 'qiluSaveModal';
      root.innerHTML = `
        <div class="qsm-card" role="dialog" aria-modal="true" aria-label="存档备份与恢复">
          <div class="qsm-head">
            <div><h2>存档备份与恢复</h2><p>导出 JSON 到本地，或从备份恢复。登录状态下可同时拉取/同步云端版本。</p></div>
            <button class="qsm-close" data-close type="button">×</button>
          </div>
          <div class="qsm-actions">
            <button class="primary" data-export-cloud type="button">导出本机+云端</button>
            <button data-export-local type="button">仅导出本机</button>
            <button data-pick type="button">选择备份文件</button>
            <button data-import-local type="button">恢复到本机</button>
            <button data-import-cloud type="button">恢复并同步云端</button>
          </div>
          <input type="file" accept="application/json,.json" hidden>
          <div id="qiluSaveList" class="qsm-list"></div>
          <div id="qiluSaveMsg"></div>
          <div class="qsm-note">恢复并同步云端时，如果另一台设备的存档版本更新，会出现字段级冲突合并窗口；不会直接覆盖云端。</div>
        </div>`;
      document.body.appendChild(root);
      fileInput = root.querySelector('input[type=file]');
      root.addEventListener('click', (e) => {
        if (e.target === root || e.target.closest('[data-close]')) root.classList.remove('open');
      });
      root.querySelector('[data-export-cloud]').addEventListener('click', async (e) => {
        e.currentTarget.disabled = true;
        try { await exportAll(true); } catch (err) { setMessage(err.message || String(err), true); }
        finally { e.currentTarget.disabled = false; }
      });
      root.querySelector('[data-export-local]').addEventListener('click', async (e) => {
        e.currentTarget.disabled = true;
        try { await exportAll(false); } catch (err) { setMessage(err.message || String(err), true); }
        finally { e.currentTarget.disabled = false; }
      });
      root.querySelector('[data-pick]').addEventListener('click', () => fileInput.click());
      root.querySelector('[data-import-local]').addEventListener('click', async (e) => {
        e.currentTarget.disabled = true;
        try { await importFile(false); } catch (err) { setMessage(err.message || String(err), true); }
        finally { e.currentTarget.disabled = false; }
      });
      root.querySelector('[data-import-cloud]').addEventListener('click', async (e) => {
        e.currentTarget.disabled = true;
        try { await importFile(true); } catch (err) { setMessage(err.message || String(err), true); }
        finally { e.currentTarget.disabled = false; }
      });
    }
    renderList();
    setMessage('');
    root.classList.add('open');
  }

  function mountFab() {
    if (document.getElementById('qiluSaveFab')) return;
    // 游戏战斗页左下有虚拟摇杆，避免悬浮按钮遮挡核心操作；这些页面仍可通过 API 备份。
    if (/\/(squad-ops|apps\/|apex|racing)/i.test(location.pathname)) return;
    ensureStyles();
    const fab = el('button', null, '☁ 存档备份');
    fab.id = 'qiluSaveFab';
    fab.type = 'button';
    fab.addEventListener('click', open);
    document.body.appendChild(fab);
  }

  window.QiluSaveManager = { open, mount: mountFab };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountFab);
  else mountFab();
})();
