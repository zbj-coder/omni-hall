/* 棋路账号悬浮入口：由 qilu-api 注入到象棋页面，登录态使用 HttpOnly Cookie。 */
(function () {
  'use strict';
  if (window.__qiluAccountWidget || /\/login\.html?$/.test(location.pathname)) return;
  window.__qiluAccountWidget = true;

  var PROFILE_KEY = 'qilu-cloud-profile-v8';

  function h(tag, attrs, children) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') el.className = attrs[k];
        else if (k === 'html') el.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') el.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k]);
      });
    }
    (children || []).forEach(function (c) {
      if (c == null) return;
      el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return el;
  }

  function readProfile() {
    try { return JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}'); }
    catch (_) { return {}; }
  }

  function writeProfile(patch) {
    try {
      var next = Object.assign({}, readProfile(), patch);
      localStorage.setItem(PROFILE_KEY, JSON.stringify(next));
      return next;
    } catch (_) { return patch; }
  }

  function nextPath() {
    return location.pathname + location.search + location.hash;
  }

  function loginUrl() {
    return '/login?next=' + encodeURIComponent(nextPath());
  }

  async function api(path, options) {
    var res = await fetch(path, Object.assign({ credentials: 'include' }, options || {}));
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok || data.ok === false) {
      var err = new Error(data.error || ('HTTP ' + res.status));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  var style = h('style', { html:
    '#qilu-account-fab{position:fixed;left:18px;bottom:18px;z-index:1400;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif}' +
    '#qilu-account-fab .qf-btn{border:1px solid rgba(228,220,203,.95);background:rgba(255,253,248,.94);color:#24211b;' +
    'box-shadow:0 14px 34px rgba(65,52,32,.18);border-radius:999px;padding:10px 15px;font:inherit;font-weight:900;font-size:13px;cursor:pointer;' +
    'display:inline-flex;align-items:center;gap:8px;backdrop-filter:blur(10px);max-width:min(320px,calc(100vw - 36px))}' +
    '#qilu-account-fab .qf-dot{width:9px;height:9px;border-radius:50%;background:#b8ad99;flex:0 0 auto}' +
    '#qilu-account-fab.is-user .qf-dot{background:#5f8f4e;box-shadow:0 0 0 4px rgba(95,143,78,.14)}' +
    '#qilu-account-fab .qf-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#qilu-account-pop{position:absolute;left:0;bottom:52px;width:268px;background:#fffdf8;border:1px solid #e4dccb;border-radius:18px;' +
    'box-shadow:0 22px 55px rgba(65,52,32,.22);padding:15px;display:none}' +
    '#qilu-account-fab.open #qilu-account-pop{display:block}' +
    '#qilu-account-pop .qf-title{font-weight:950;font-size:15px;margin:0 0 3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '#qilu-account-pop .qf-sub{color:#777064;font-size:12px;margin:0 0 12px}' +
    '#qilu-account-pop .qf-rating{display:flex;justify-content:space-between;background:#f4efe4;border:1px solid #e4dccb;border-radius:13px;padding:10px 12px;margin-bottom:12px;font-size:13px}' +
    '#qilu-account-pop .qf-rating b{color:#3f6b34}' +
    '#qilu-account-pop a,#qilu-account-pop button{width:100%;border-radius:12px;padding:10px 12px;font:inherit;font-weight:900;cursor:pointer;text-align:center;text-decoration:none;display:block;margin-top:8px}' +
    '#qilu-account-pop .qf-primary{background:#3f6b34;color:#fff;border:0}' +
    '#qilu-account-pop .qf-secondary{background:transparent;color:#24211b;border:1px solid #e4dccb}' +
    '@media(max-width:640px){#qilu-account-fab{left:12px;bottom:12px}#qilu-account-pop{width:min(268px,calc(100vw - 24px))}}'
  });

  var pop = h('div', { id: 'qilu-account-pop' });
  var dot = h('span', { class: 'qf-dot' });
  var label = h('span', { class: 'qf-name' }, ['云端账号']);
  var btn = h('button', {
    class: 'qf-btn',
    type: 'button',
    'aria-expanded': 'false',
    onclick: function () {
      var open = root.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  }, [dot, label]);
  var root = h('div', { id: 'qilu-account-fab' }, [pop, btn]);

  function closeOnOutside(e) {
    if (!root.contains(e.target)) {
      root.classList.remove('open');
      btn.setAttribute('aria-expanded', 'false');
    }
  }
  document.addEventListener('click', closeOnOutside, true);

  function renderGuest() {
    const game = currentGame();
    const copy = game.key === 'apex'
      ? '登录后同步赛车经验、金币、车辆解锁和最佳成绩。'
      : game.key === 'lab'
        ? '登录后同步实验积分、关注解锁状态和实验进度。'
        : game.key === 'squad'
          ? '登录后同步枪械、金币、排位分、皮肤和战绩。'
          : '账号、ELO、棋谱、对局记录和游戏存档保存在服务器。';
    root.classList.remove('is-user');
    label.textContent = '登录 / 注册';
    pop.innerHTML = '';
    pop.appendChild(h('p', { class: 'qf-title' }, ['登录万象互动馆']));
    pop.appendChild(h('p', { class: 'qf-sub' }, [copy]));
    pop.appendChild(h('a', { class: 'qf-primary', href: loginUrl() }, ['登录或注册']));
    pop.appendChild(h('a', { class: 'qf-secondary', href: '/login?mode=register&next=' + encodeURIComponent(nextPath()) }, ['创建新账号']));
  }

  function currentGame() {
    var path = location.pathname;
    if (/xiangqi/.test(path)) return { key: 'xiangqi', label: '中国象棋 ELO', home: '/xiangqi.html', homeLabel: '返回中国象棋' };
    if (/chess|qilu-chess/.test(path)) return { key: 'chess', label: '国际象棋 ELO', home: '/chess.html', homeLabel: '返回国际象棋' };
    if (/apex-dusk/.test(path)) return { key: 'apex', label: '极速黄昏', home: '/apps/apex-dusk.html', homeLabel: '返回赛事中心' };
    if (/lab\.html/.test(path)) return { key: 'lab', label: '理化沙盒', home: '/lab.html', homeLabel: '返回沙盒' };
    if (/squad-ops\.html/.test(path)) return { key: 'squad', label: '小队交锋', home: '/squad-ops.html', homeLabel: '返回枪战大厅' };
    if (/neon-ops/.test(path)) return { key: 'squad', label: '霓虹枪战', home: '/apps/neon-ops.html', homeLabel: '返回枪战' };
    return { key: 'hall', label: '万象互动馆', home: '/', homeLabel: '返回主页' };
  }

  function renderUser(data) {
    var u = data.user || {};
    var p = data.player || {};
    var game = currentGame();
    var xq = data.ratings && data.ratings.xiangqi;
    var activeRating = game.key === 'xiangqi' && xq ? xq.rating : (game.key === 'chess' ? p.rating : null);
    var name = u.displayName || u.username || '已登录';
    root.classList.add('is-user');
    label.textContent = name + (activeRating != null ? ' · ' + activeRating : '');
    pop.innerHTML = '';
    pop.appendChild(h('p', { class: 'qf-title' }, [name]));
    pop.appendChild(h('p', { class: 'qf-sub' }, ['@' + (u.username || '')]));
    if (activeRating != null) {
      pop.appendChild(h('div', { class: 'qf-rating' }, [
        h('span', {}, [game.label]),
        h('b', {}, [String(activeRating)])
      ]));
    } else {
      pop.appendChild(h('div', { class: 'qf-rating' }, [
        h('span', {}, [game.label + '账号']),
        h('b', {}, ['已同步'])
      ]));
    }
    pop.appendChild(h('a', { class: 'qf-primary', href: '/login?next=' + encodeURIComponent(nextPath()) }, ['账号中心']));
    pop.appendChild(h('a', { class: 'qf-secondary', href: game.home }, [game.homeLabel]));
    if (game.key !== 'hall') {
      pop.appendChild(h('a', { class: 'qf-secondary', href: '/' }, ['返回万象馆主页']));
    }
    var logout = h('button', { class: 'qf-secondary', type: 'button' }, ['退出登录']);
    logout.addEventListener('click', async function () {
      logout.disabled = true;
      logout.textContent = '退出中…';
      try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
      writeProfile({ cloudUser: null, secret: '', playerId: '', cloudRating: null, cloudGames: 0 });
      location.reload();
    });
    pop.appendChild(logout);
  }

  async function boot() {
    if (!document.body) return;
    document.head.appendChild(style);
    document.body.appendChild(root);
    try {
      var data = await api('/api/auth/me');
      if (data.authenticated) {
        writeProfile({
          apiBase: location.origin,
          cloudUser: data.user,
          playerId: data.player ? data.player.playerId : '',
          cloudRating: data.player ? data.player.rating : null,
          cloudGames: data.player ? data.player.games : 0,
          secret: ''
        });
        renderUser(data);
      } else {
        renderGuest();
      }
    } catch (_) {
      renderGuest();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
