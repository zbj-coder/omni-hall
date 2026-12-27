/* 棋类通用间隔复习卡片：登录后由 QiluCloudSave 持久化，未登录使用 localStorage。 */
(function () {
  'use strict';
  if (window.QiluStudyKit) return;

  const DAY = 86400000;
  const MINUTE = 60000;
  const $ = (s, r = document) => r.querySelector(s);
  const escId = (s) => String(s).replace(/[^a-z0-9_-]/gi, '-').slice(0, 48);

  function defaultData() {
    return { version: 1, cards: [], updatedAt: new Date().toISOString() };
  }

  function mergeData(local, cloud) {
    const a = local && Array.isArray(local.cards) ? local : defaultData();
    const b = cloud && Array.isArray(cloud.cards) ? cloud : defaultData();
    const map = new Map();
    for (const card of a.cards.concat(b.cards)) {
      if (!card || !card.id || !card.front) continue;
      const old = map.get(card.id);
      if (!old || new Date(card.updatedAt || 0) > new Date(old.updatedAt || 0)) map.set(card.id, card);
    }
    return { version: 1, cards: Array.from(map.values()), updatedAt: new Date().toISOString() };
  }

  function schedule(card, rating) {
    const now = Date.now();
    card.reps = Number(card.reps) || 0;
    card.ease = Math.max(1.3, Number(card.ease) || 2.3);
    if (rating === 'again') {
      card.reps = 0;
      card.intervalMs = 10 * MINUTE;
      card.ease = Math.max(1.3, card.ease - .2);
    } else {
      if (rating === 'hard') {
        card.intervalMs = card.reps === 0 ? DAY : Math.max(DAY, (card.intervalMs || DAY) * 1.2);
        card.ease = Math.max(1.3, card.ease - .15);
      } else if (rating === 'easy') {
        card.intervalMs = card.reps === 0 ? 4 * DAY : Math.max(2 * DAY, (card.intervalMs || DAY) * card.ease * 1.25);
        card.ease = Math.min(3.2, card.ease + .15);
      } else {
        card.intervalMs = card.reps === 0 ? DAY : Math.max(DAY, (card.intervalMs || DAY) * card.ease);
      }
      card.reps += 1;
    }
    card.due = now + card.intervalMs;
    card.lastRating = rating;
    card.updatedAt = new Date().toISOString();
    return card;
  }

  function formatDue(due) {
    const diff = Number(due) - Date.now();
    if (!Number.isFinite(due) || diff <= 0) return '现在';
    if (diff < DAY) return `${Math.max(1, Math.round(diff / MINUTE))} 分钟`;
    return `${Math.round(diff / DAY)} 天`;
  }

  function mount(options = {}) {
    const key = escId(options.gameKey || 'chess-review');
    const title = options.title || '棋谱复习';
    const storageKey = `qilu-study:${key}`;
    let data = defaultData();
    let currentId = null;
    let saveTimer = 0;
    let open = false;

    const style = document.createElement('style');
    style.textContent = `
      .qsk-fab{position:fixed;left:18px;bottom:18px;z-index:9000;border:1px solid rgba(125,211,252,.38);background:linear-gradient(135deg,rgba(14,24,43,.94),rgba(30,27,75,.94));color:#eaf8ff;border-radius:999px;padding:11px 16px;font:900 13px/1 inherit;cursor:pointer;box-shadow:0 14px 38px rgba(0,0,0,.38)}
      .qsk-badge{display:inline-grid;place-items:center;min-width:20px;height:20px;margin-left:7px;padding:0 6px;border-radius:999px;background:#ff5d7a;color:#fff;font:900 11px/20px inherit}
      .qsk-panel{position:fixed;left:18px;bottom:64px;z-index:9001;width:min(390px,calc(100vw - 28px));max-height:min(680px,calc(100vh - 92px));overflow:auto;border:1px solid rgba(125,211,252,.28);border-radius:22px;background:rgba(7,13,26,.96);color:#e8f6ff;box-shadow:0 28px 90px rgba(0,0,0,.55);padding:18px;display:none;backdrop-filter:blur(16px)}
      .qsk-panel.open{display:block}.qsk-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:12px}.qsk-head h3{margin:0;font-size:19px}.qsk-head p{margin:4px 0 0;color:#91a8bd;font-size:11px;line-height:1.5}.qsk-close{border:0;background:rgba(255,255,255,.08);color:#fff;width:32px;height:32px;border-radius:10px;cursor:pointer;font-size:18px}
      .qsk-card{border:1px solid rgba(255,255,255,.13);background:rgba(255,255,255,.055);border-radius:16px;padding:14px;margin:10px 0}.qsk-front{font-weight:950;line-height:1.6;white-space:pre-wrap}.qsk-back{margin-top:10px;padding-top:10px;border-top:1px dashed rgba(255,255,255,.18);color:#b9d7e8;line-height:1.7;white-space:pre-wrap;display:none}.qsk-back.show{display:block}.qsk-meta{margin-top:9px;color:#7890a4;font-size:10px;font-weight:800}
      .qsk-actions{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:11px}.qsk-actions button,.qsk-primary,.qsk-form button{border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.07);color:#fff;border-radius:11px;padding:9px 6px;font:900 11px inherit;cursor:pointer}.qsk-actions .again{border-color:rgba(255,93,122,.5)}.qsk-actions .good{border-color:rgba(80,220,160,.45)}.qsk-actions .easy{border-color:rgba(85,215,255,.45)}
      .qsk-form{display:grid;gap:8px;margin-top:14px}.qsk-form textarea{width:100%;min-height:62px;resize:vertical;border:1px solid rgba(255,255,255,.14);border-radius:12px;background:#0b1424;color:#fff;padding:10px;font:13px/1.6 inherit}.qsk-form textarea:last-of-type{min-height:82px}.qsk-empty{padding:24px 10px;text-align:center;color:#8ea6ba;font-size:13px;line-height:1.8}.qsk-list-title{margin:16px 0 7px;color:#9fb7c9;font-size:11px;font-weight:950;letter-spacing:.08em}.qsk-item{display:flex;justify-content:space-between;gap:10px;padding:9px 10px;border-radius:11px;background:rgba(255,255,255,.045);margin-bottom:6px;font-size:12px}.qsk-item span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.qsk-item b{color:#7dd3fc;font-size:10px;white-space:nowrap}.qsk-del{border:0;background:none;color:#ff8aa0;cursor:pointer;font-weight:900}
    `;
    document.head.appendChild(style);

    const fab = document.createElement('button');
    fab.className = 'qsk-fab';
    fab.type = 'button';
    fab.innerHTML = `${title}<span class="qsk-badge" data-due>0</span>`;
    document.body.appendChild(fab);

    const panel = document.createElement('section');
    panel.className = 'qsk-panel';
    panel.innerHTML = `
      <div class="qsk-head">
        <div><h3>${title} · 间隔复习</h3><p>把错题、开局变例、杀法或棋谱要点记成卡片；评分后按遗忘曲线安排下次复习。</p></div>
        <button class="qsk-close" type="button" aria-label="关闭">×</button>
      </div>
      <div data-review></div>
      <div class="qsk-form">
        <textarea data-front placeholder="卡片正面：例如“意大利开局：黑方 e5 后如何应对？”"></textarea>
        <textarea data-back placeholder="答案/要点：例如“走 Nf3 攻击 e5，随后 Bc4 瞄准 f7……”"></textarea>
        <button class="qsk-primary" type="button" data-add>添加复习卡片</button>
      </div>
      <div class="qsk-list-title">全部卡片</div>
      <div data-list></div>`;
    document.body.appendChild(panel);

    function persist(cloud = true) {
      data.updatedAt = new Date().toISOString();
      try { localStorage.setItem(storageKey, JSON.stringify({ data, version: 1 })); } catch (_) {}
      if (cloud && window.QiluCloudSave) {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => window.QiluCloudSave.save(key, data, 1).catch(() => {}), 450);
      }
    }

    function dueCards() {
      const now = Date.now();
      return data.cards.filter(c => Number(c.due || 0) <= now).sort((a, b) => a.due - b.due);
    }

    function render() {
      const due = dueCards();
      $('[data-due]', fab).textContent = due.length;
      const review = $('[data-review]', panel);
      if (!due.length) {
        review.innerHTML = `<div class="qsk-empty">当前没有到期卡片。<br>添加一条棋谱笔记，或稍后再来复习。</div>`;
      } else {
        const card = due[0];
        currentId = card.id;
        review.innerHTML = `
          <div class="qsk-card">
            <div class="qsk-front"></div>
            <div class="qsk-back"></div>
            <div class="qsk-meta">第 ${card.reps || 0} 次连续答对 · 下次间隔 ${formatDue(card.intervalMs)}</div>
            <div class="qsk-actions">
              <button class="again" data-rate="again">忘记</button>
              <button data-rate="hard">困难</button>
              <button class="good" data-rate="good">良好</button>
              <button class="easy" data-rate="easy">简单</button>
            </div>
          </div>`;
        $('.qsk-front', review).textContent = card.front;
        $('.qsk-back', review).textContent = card.back || '（无答案）';
        const back = $('.qsk-back', review);
        $('.qsk-front', review).addEventListener('click', () => back.classList.toggle('show'));
        review.querySelectorAll('[data-rate]').forEach(btn => btn.addEventListener('click', () => {
          const target = data.cards.find(c => c.id === currentId);
          if (target) schedule(target, btn.dataset.rate);
          persist(); render();
        }));
      }
      const list = $('[data-list]', panel);
      list.innerHTML = data.cards.slice().sort((a, b) => a.due - b.due).slice(0, 30).map(c => `
        <div class="qsk-item">
          <span></span>
          <b>${formatDue(c.due)}</b>
          <button class="qsk-del" type="button" title="删除">删</button>
        </div>`).join('');
      list.querySelectorAll('.qsk-item').forEach((row, i) => {
        const card = data.cards.slice().sort((a, b) => a.due - b.due)[i];
        $('span', row).textContent = card.front;
        $('.qsk-del', row).addEventListener('click', () => {
          data.cards = data.cards.filter(c => c.id !== card.id);
          persist(); render();
        });
      });
    }

    function addCard(front, back) {
      front = String(front || '').trim();
      if (!front) return false;
      const now = Date.now();
      data.cards.push({
        id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        front,
        back: String(back || '').trim(),
        due: now,
        intervalMs: 0,
        reps: 0,
        ease: 2.3,
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString()
      });
      persist(); render();
      return true;
    }

    fab.addEventListener('click', () => { open = !open; panel.classList.toggle('open', open); if (open) render(); });
    $('.qsk-close', panel).addEventListener('click', () => { open = false; panel.classList.remove('open'); });
    $('[data-add]', panel).addEventListener('click', () => {
      const f = $('[data-front]', panel), b = $('[data-back]', panel);
      if (addCard(f.value, b.value)) { f.value = ''; b.value = ''; f.focus(); }
    });

    (async function init() {
      let local = null;
      try { local = JSON.parse(localStorage.getItem(storageKey) || 'null')?.data; } catch (_) {}
      const cloud = window.QiluCloudSave ? await window.QiluCloudSave.load(key, null).catch(() => null) : null;
      data = mergeData(local, cloud);
      persist(false);
      render();
    })();

    return { addCard, render, key };
  }

  window.QiluStudyKit = { mount };
})();
