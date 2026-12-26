/* 万象互动馆主页账号区：登录/注册、游客入口、双棋快速进入。 */
(function () {
  'use strict';
  if (window.__omniHomeAuth || /\/login\.html?$/.test(location.pathname)) return;
  window.__omniHomeAuth = true;

  var PROFILE_KEY = 'qilu-cloud-profile-v8';

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (key) {
      if (key === 'class') node.className = attrs[key];
      else if (key === 'html') node.innerHTML = attrs[key];
      else if (key.slice(0, 2) === 'on' && typeof attrs[key] === 'function') {
        node.addEventListener(key.slice(2), attrs[key]);
      } else if (attrs[key] !== false && attrs[key] != null) {
        node.setAttribute(key, attrs[key]);
      }
    });
    (children || []).forEach(function (child) {
      if (child == null) return;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    });
    return node;
  }

  function saveProfile(data) {
    try {
      var old = JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}');
      localStorage.setItem(PROFILE_KEY, JSON.stringify(Object.assign({}, old, {
        apiBase: location.origin,
        cloudUser: data.user || null,
        playerId: data.player ? data.player.playerId : '',
        cloudRating: data.player ? data.player.rating : null,
        cloudGames: data.player ? data.player.games : 0,
        xiangqiRating: data.ratings && data.ratings.xiangqi ? data.ratings.xiangqi.rating : 800,
        secret: ''
      })));
    } catch (_) { /* 隐私模式下忽略 */ }
  }

  async function api(path, options) {
    var res = await fetch(path, Object.assign({ credentials: 'include' }, options || {}));
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok || data.ok === false) throw new Error(data.error || ('请求失败 (' + res.status + ')'));
    return data;
  }

  var css = `
  #omni-home-auth{position:relative;z-index:5;max-width:1240px;margin:22px auto 4px;padding:0 22px;
    font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:#241d16}
  .oha-shell{display:grid;grid-template-columns:1.12fr .88fr;gap:18px;border:1px solid rgba(226,210,184,.95);
    background:linear-gradient(135deg,rgba(255,250,241,.96),rgba(244,234,216,.94));border-radius:28px;
    box-shadow:0 24px 70px rgba(74,49,24,.16);overflow:hidden}
  .oha-left{padding:30px 32px;position:relative}
  .oha-kicker{display:inline-flex;gap:8px;align-items:center;border-radius:999px;background:rgba(63,107,52,.1);
    color:#3f6b34;font-size:12px;font-weight:950;padding:7px 12px;margin-bottom:14px}
  .oha-left h2{margin:0 0 10px;font-size:clamp(26px,3.4vw,42px);line-height:1.12;letter-spacing:-.03em}
  .oha-left p{margin:0 0 20px;color:#756858;line-height:1.8;max-width:620px;font-size:14px}
  .oha-games{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:18px 0 16px}
  .oha-game{display:block;text-decoration:none;color:inherit;border:1px solid #e2d2b8;background:rgba(255,253,248,.86);
    border-radius:19px;padding:16px;transition:.18s transform,.18s box-shadow;position:relative;overflow:hidden}
  .oha-game:hover{transform:translateY(-3px);box-shadow:0 16px 34px rgba(83,57,28,.15)}
  .oha-game .tag{font-size:11px;font-weight:950;letter-spacing:.12em;color:#a83a2c}
  .oha-game.xq .tag{color:#3f6b34}
  .oha-game b{display:block;font-size:18px;margin:7px 0 5px}
  .oha-game span{display:block;color:#756858;font-size:12px;line-height:1.6}
  .oha-guest{display:flex;gap:10px;align-items:center;flex-wrap:wrap;color:#756858;font-size:12px}
  .oha-guest button{border:0;background:transparent;color:#3f6b34;font:inherit;font-weight:950;cursor:pointer;padding:4px}
  .oha-right{padding:26px 28px;background:rgba(255,253,248,.72);border-left:1px solid rgba(226,210,184,.8)}
  .oha-tabs{display:grid;grid-template-columns:1fr 1fr;gap:6px;background:#efe3cf;border-radius:14px;padding:5px;margin-bottom:16px}
  .oha-tabs button{border:0;border-radius:10px;padding:10px;font:inherit;font-weight:950;color:#756858;background:transparent;cursor:pointer}
  .oha-tabs button.active{background:#fffaf1;color:#241d16;box-shadow:0 6px 16px rgba(83,57,28,.12)}
  .oha-form label{display:block;font-size:12px;font-weight:900;color:#5f5548;margin:10px 0 6px}
  .oha-form input{width:100%;border:1px solid #e2d2b8;border-radius:13px;padding:12px 13px;font:inherit;background:#fffdf8;outline:none}
  .oha-form input:focus{border-color:#5f8f4e;box-shadow:0 0 0 3px rgba(95,143,78,.13)}
  .oha-submit{width:100%;margin-top:16px;border:0;border-radius:14px;padding:13px;background:linear-gradient(145deg,#5f8f4e,#3f6b34);
    color:#fff;font:inherit;font-weight:950;cursor:pointer;box-shadow:0 12px 24px rgba(63,107,52,.22)}
  .oha-submit:disabled{opacity:.6;cursor:wait}
  .oha-msg{min-height:20px;margin:10px 0 0;font-size:12px;line-height:1.6}.oha-msg.err{color:#a83a2c}.oha-msg.ok{color:#3f6b34}
  .oha-profile h3{margin:0 0 4px;font-size:22px}.oha-profile .sub{color:#756858;font-size:13px;margin-bottom:15px}
  .oha-stats{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:14px 0}
  .oha-stat{background:#f3ead9;border:1px solid #e2d2b8;border-radius:16px;padding:13px}
  .oha-stat span{display:block;color:#756858;font-size:11px;font-weight:900}.oha-stat b{font-size:24px;color:#3f6b34}
  .oha-actions{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:12px}
  .oha-actions a,.oha-actions button{text-align:center;text-decoration:none;border-radius:13px;padding:11px;font:inherit;font-weight:950;cursor:pointer}
  .oha-primary{background:#3f6b34;color:#fff;border:0}.oha-secondary{background:transparent;color:#241d16;border:1px solid #e2d2b8}
  .oha-logout{width:100%;margin-top:9px;background:transparent;border:1px solid #e2d2b8;border-radius:13px;padding:10px;font:inherit;font-weight:900;cursor:pointer;color:#756858}
  @media(max-width:900px){#omni-home-auth{padding:0 12px;margin-top:14px}.oha-shell{grid-template-columns:1fr}.oha-left{padding:23px 20px 10px}.oha-right{padding:18px 20px 23px;border-left:0;border-top:1px solid #e2d2b8}.oha-games{grid-template-columns:1fr}}
  `;

  var root = el('section', { id: 'omni-home-auth', 'aria-label': '账号与棋路入口' });
  var style = el('style', { html: css });

  function gameCard(type, tag, title, desc, href) {
    return el('a', { class: 'oha-game ' + type, href: href }, [
      el('span', { class: 'tag' }, [tag]),
      el('b', {}, [title]),
      el('span', {}, [desc])
    ]);
  }

  function renderGuest(mode) {
    mode = mode === 'register' ? 'register' : 'login';
    var right = el('div', { class: 'oha-right' });
    var tabs = el('div', { class: 'oha-tabs' }, [
      el('button', { type: 'button', class: mode === 'login' ? 'active' : '', onclick: function () { renderGuest('login'); } }, ['登录']),
      el('button', { type: 'button', class: mode === 'register' ? 'active' : '', onclick: function () { renderGuest('register'); } }, ['注册'])
    ]);
    var msg = el('p', { class: 'oha-msg' });
    var form = el('form', { class: 'oha-form' });

    var userInput = el('input', { name: 'username', autocomplete: 'username', placeholder: '4–20 位字母、数字或下划线', required: 'required' });
    var passInput = el('input', { type: 'password', name: 'password', autocomplete: mode === 'register' ? 'new-password' : 'current-password', placeholder: '至少 8 位', required: 'required' });
    form.appendChild(el('label', {}, ['用户名'])); form.appendChild(userInput);
    if (mode === 'register') {
      var nameInput = el('input', { name: 'displayName', placeholder: '显示昵称（可选）', maxlength: '16' });
      form.appendChild(el('label', {}, ['昵称'])); form.appendChild(nameInput);
    }
    form.appendChild(el('label', {}, ['密码'])); form.appendChild(passInput);
    var submit = el('button', { class: 'oha-submit', type: 'submit' }, [mode === 'register' ? '注册并进入' : '登录并同步数据']);
    form.appendChild(submit);
    form.appendChild(msg);

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      msg.className = 'oha-msg'; msg.textContent = '请稍候…';
      submit.disabled = true;
      var payload = {
        username: userInput.value.trim(),
        password: passInput.value,
        displayName: mode === 'register' ? (document.querySelector('#omni-home-auth [name="displayName"]') || {}).value : undefined
      };
      try {
        var data = await api('/api/auth/' + mode, { method: 'POST', body: JSON.stringify(payload) });
        saveProfile(data);
        msg.className = 'oha-msg ok'; msg.textContent = '成功，正在进入棋路…';
        renderUser(data);
        document.dispatchEvent(new CustomEvent('qilu-auth-changed', { detail: data }));
      } catch (err) {
        msg.className = 'oha-msg err'; msg.textContent = err.message;
        submit.disabled = false;
      }
    });

    right.appendChild(tabs);
    right.appendChild(form);
    return right;
  }

  function stat(label, value) {
    return el('div', { class: 'oha-stat' }, [el('span', {}, [label]), el('b', {}, [String(value == null ? '—' : value)])]);
  }

  function renderUser(data) {
    var u = data.user || {};
    var p = data.player || {};
    var xq = data.ratings && data.ratings.xiangqi ? data.ratings.xiangqi : { rating: 800, games: 0 };
    var right = el('div', { class: 'oha-right' });
    right.appendChild(el('div', { class: 'oha-profile' }, [
      el('h3', {}, [u.displayName || u.username || '棋手']),
      el('div', { class: 'sub' }, ['@' + (u.username || '') + ' · 账号数据已保存到服务器'])
    ]));
    right.appendChild(el('div', { class: 'oha-stats' }, [
      stat('国际象棋 ELO', p.rating),
      stat('中国象棋 ELO', xq.rating)
    ]));
    right.appendChild(el('div', { class: 'oha-stats' }, [
      stat('国象对局', p.games || 0),
      stat('中象对局', xq.games || 0)
    ]));
    var actions = el('div', { class: 'oha-actions' }, [
      el('a', { class: 'oha-primary', href: '/chess.html' }, ['下国际象棋']),
      el('a', { class: 'oha-primary', href: '/xiangqi.html' }, ['下中国象棋'])
    ]);
    right.appendChild(actions);
    var logout = el('button', { class: 'oha-logout', type: 'button' }, ['退出登录']);
    logout.addEventListener('click', async function () {
      logout.disabled = true;
      try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
      saveProfile({ user: null, player: null });
      renderGuestIntoShell();
      document.dispatchEvent(new CustomEvent('qilu-auth-changed', { detail: { authenticated: false } }));
    });
    right.appendChild(logout);
    return right;
  }

  function leftColumn(authed) {
    return el('div', { class: 'oha-left' }, [
      el('span', { class: 'oha-kicker' }, ['棋路账号 · 云端 ELO · 在线对战']),
      el('h2', {}, ['登录后，和陌生人开一局']),
      el('p', {}, ['账号、棋谱、排行榜和好友房间保存在服务器。游客可以先学习和本地对弈；进入匹配或在线房间时再登录。']),
      el('div', { class: 'oha-games' }, [
        gameCard('chess', 'CHESS', '国际象棋学习室', '课程、AI、好友房间与 ELO 仲裁', '/chess.html'),
        gameCard('xq', 'XIANGQI', '中国象棋学习室', '入门课程、本地/AI、匹配与好友房间', '/xiangqi.html')
      ]),
      el('div', { class: 'oha-guest' }, [
        el('span', {}, [authed ? '已登录，可直接进入任意棋种。' : '不想注册？']),
        authed ? null : el('button', { type: 'button', onclick: function () {
          var target = document.querySelector('.hall, main, .app-grid, #apps, .grid') || document.querySelectorAll('section')[1];
          if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth' });
          else window.scrollTo({ top: window.innerHeight, behavior: 'smooth' });
        } }, ['游客先逛逛 ↓'])
      ])
    ]);
  }

  function renderShell(data) {
    root.innerHTML = '';
    var shell = el('div', { class: 'oha-shell' });
    var authed = !!(data && data.authenticated);
    shell.appendChild(leftColumn(authed));
    shell.appendChild(authed ? renderUser(data) : renderGuest(new URLSearchParams(location.search).get('auth') === 'register' ? 'register' : 'login'));
    root.appendChild(shell);
  }

  function renderGuestIntoShell() { renderShell({ authenticated: false }); }

  async function boot() {
    if (!document.body) return;
    document.head.appendChild(style);
    renderShell({ authenticated: false });
    var first = document.body.firstElementChild;
    if (first && first !== root) document.body.insertBefore(root, first);
    else document.body.appendChild(root);
    try {
      var data = await api('/api/auth/me');
      if (data.authenticated) {
        saveProfile(data);
        renderShell(data);
      }
    } catch (_) { /* 保留登录表单 */ }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
