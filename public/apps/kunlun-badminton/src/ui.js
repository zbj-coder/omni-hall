// 《昆仑羽刃》界面：首页 / 等房 / HUD / 播报 / 战报
import { ATTR_MIN, ATTR_MAX, templateAttrs, CHARACTERS, RACKETS, getEffectiveAttributes, getCharacterBurstSpec, allPlayers, addCustomPlayer, deleteCustomPlayer, getCharacterById } from './profile.js';
import { GAME_SPEED_DEFAULT, GAME_SPEED_OPTIONS, normalizeGameSpeed } from '../shared/physics.js';

import { QUICK_DANMAKU } from './danmaku.js';
import { createVfxSystem as buildVfx } from './vfx.js';

// Only renderer.js resolves its factory through this adapter (see index.html).
export let matchVfx;
export function createVfxSystem(three, scene) {
  matchVfx = buildVfx(three, scene);
  return matchVfx;
}

const $ = (id) => document.getElementById(id);

const DEFAULT_NICKNAME = '昆仑球手';
const DEFAULT_CHARACTER = 'xulei';
const DEFAULT_TEAMMATE = 'liyan';
const ATTR_FIELDS = [
  { key: 'power', label: '力量' },
  { key: 'speed', label: '速度' },
  { key: 'stamina', label: '耐力' },
  { key: 'technique', label: '技巧' }
];

const ICON_SOUND = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 3 9 3 15 6 15 11 19 11 5"></polygon><path d="M15.5 8.5a5 5 0 0 1 0 7"></path><path d="M18.5 5.5a9 9 0 0 1 0 13"></path></svg>';
const ICON_MUTE = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 3 9 3 15 6 15 11 19 11 5"></polygon><line x1="16" y1="9" x2="21" y2="15"></line><line x1="21" y1="9" x2="16" y2="15"></line></svg>';
const ICON_FULLSCREEN_ENTER = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>';
const ICON_FULLSCREEN_EXIT = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 14 10 14 10 20"></polyline><polyline points="20 10 14 10 14 4"></polyline><line x1="14" y1="10" x2="21" y2="3"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>';
const HIT_FEEDBACK_QUALITIES = new Set(['burst', 'perfect', 'parry', 'net_kill', 'net', 'feint', 'dive_save', 'good', 'late', 'serve']);
const CAMERA_MODE_LABELS = Object.freeze({
  behind: '背视', broadcast: '转播', low: '贴地', sideline: '侧视'
});
const CAMERA_MODE_ORDER = ['behind', 'broadcast', 'low', 'sideline'];
const SERVE_TACTIC_LABELS = Object.freeze({ short: '发网前短球', deep: '偷后场平高', high: '发高远球' });
const DOUBLES_TACTIC_ORDER = ['auto', 'attack', 'defend'];
const DOUBLES_TACTIC_LABELS = Object.freeze({ auto: '自动轮转', attack: '强攻封网', defend: '左右稳守' });
const SHUTTLE_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13.7c-1.15 0-2-.62-2.1-1.45L4.1 4.2l2.3 1.05L8 2.1l1.6 3.15L11.9 4.2l-1.8 8.05c-.1.83-.95 1.45-2.1 1.45Z" fill="currentColor"/><path d="M5.9 12.2h4.2l-.7 1.9H6.6l-.7-1.9Z" fill="currentColor"/><path d="M8 4.3v7.5M5.2 5.1 8 11.4M10.8 5.1 8 11.4" stroke="#0b1e2c" stroke-width=".65" stroke-linecap="round" opacity=".6"/></svg>';
const HOT_SPEED_TAGS = new Set(['SMASH', 'NET KILL', 'BLADE', 'PARRY']);

function resolveSpeedTag(shotType = 'clear', quality = 'good') {
  if (typeof quality === 'number' && Number.isFinite(quality) && quality >= 1.15) return 'PARRY';
  const shot = String(shotType || '').trim().toLowerCase();
  const q = typeof quality === 'string' ? quality.trim().toLowerCase() : '';
  const combined = `${shot} ${q}`;
  if (/burst|blade|必杀|羽刃|奥义/.test(combined)) return 'BLADE';
  if (/feint|假动作|晃骗/.test(combined)) return 'FEINT';
  if (/parry|弹反/.test(combined)) return 'PARRY';
  if (/net_kill|net kill|扑杀|网前/.test(combined)) return 'NET KILL';
  if (/dive_save|dive|鱼跃|救球/.test(combined)) return 'DIVE';
  if (/net|搓网|搓球|放网/.test(combined)) return 'NET';
  if (/smash|jump_smash|重杀|杀球/.test(combined)) return 'SMASH';
  if (/drive|平抽/.test(combined)) return 'DRIVE';
  if (/drop|吊球|搓球|放网/.test(combined)) return 'DROP';
  return 'CLEAR';
}

function resolveHitQuality(label, quality) {
  if (typeof quality === 'string') {
    const q = quality.trim().toLowerCase();
    if (HIT_FEEDBACK_QUALITIES.has(q)) return q;
  }
  const upper = String(label || '').toUpperCase();
  if (upper.includes('FEINT') || upper.includes('假动作') || upper.includes('晃骗') || upper.includes('DECEPTION')) return 'feint';
  if (upper.includes('NET_KILL') || upper.includes('NET KILL') || upper.includes('扑杀') || upper.includes('网前扑杀')) return 'net_kill';
  if (upper.includes('搓网') || upper.includes('搓球') || upper.includes('放网') || upper.includes('勾网') || upper.includes('NET')) return 'net';
  if (upper.includes('DIVE') || upper.includes('鱼跃') || upper.includes('救球')) return 'dive_save';
  if (upper.includes('BURST') || upper.includes('必杀') || upper.includes('奥义') || upper.includes('羽刃')) return 'burst';
  if (upper.includes('PARRY') || upper.includes('弹反')) return 'parry';
  if (upper.includes('PERFECT') || upper.includes('完美')) return 'perfect';
  if (upper.includes('SERVE') || upper.includes('发球')) return 'serve';
  if (upper.includes('LATE') || upper.includes('偏晚') || upper.includes('勉强')) return 'late';
  if (upper.includes('GOOD') || upper.includes('精准') || upper.includes('漂亮')) return 'good';
  if (typeof quality === 'number' && Number.isFinite(quality)) {
    if (quality >= 1.15) return 'parry';
    if (quality >= 0.98) return 'perfect';
    if (quality >= 0.72) return 'good';
    return 'late';
  }
  return 'good';
}

function formatSensitivity(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '1.0x';
  if (num > 5) return `${Math.round(num)}%`;
  const rounded1 = Math.round(num * 10) / 10;
  return Math.abs(num - rounded1) < 0.005 ? `${num.toFixed(1)}x` : `${num.toFixed(2)}x`;
}

// 旧版首页可能仍在缓存中。仅补齐缺失的控件，优先使用页面提供的结构和样式。
function ensureMatchUI() {
  const hud = $('hud');
  const mute = $('hud-mute-btn');
  if (!$('hud-bgm-btn')) mute?.insertAdjacentHTML?.('beforebegin',
    '<button id="hud-bgm-btn" class="hud-icon-btn" type="button" aria-label="背景音乐">♫</button>');
  if (!$('hud-emote-btn')) mute?.insertAdjacentHTML?.('beforebegin',
    '<button id="hud-emote-btn" class="hud-icon-btn" type="button" aria-label="表情" aria-expanded="false">☺</button>');
  if (!$('emote-picker')) hud?.insertAdjacentHTML?.('beforeend', `
    <div id="emote-picker" hidden style="position:absolute;top:calc(100% + 6px);right:0;display:flex;gap:4px;padding:6px;background:var(--navy-900);border-radius:12px">
      <button type="button" class="btn btn-small btn-ghost" data-emote="nice">好球!</button>
      <button type="button" class="btn btn-small btn-ghost" data-emote="steady">稳住!</button>
      <button type="button" class="btn btn-small btn-ghost" data-emote="again">再来!</button>
      <button type="button" class="btn btn-small btn-ghost" data-emote="fire">燃起来!</button>
    </div>`);
  for (const side of ['near', 'far']) {
    if (!$('emote-bubble-' + side)) hud?.insertAdjacentHTML?.('afterend', `
      <div id="emote-bubble-${side}" hidden aria-live="polite" style="position:absolute;z-index:35;white-space:nowrap;padding:7px 14px;border-radius:15px;background:var(--navy-900);color:var(--${side === 'near' ? 'emerald' : 'amber'}-400);font-weight:800;border:1px solid currentColor"></div>`);
  }
  if (!$('tutorial-overlay')) hud?.insertAdjacentHTML?.('afterend', `
    <aside id="tutorial-overlay" hidden style="position:absolute;z-index:34;top:calc(var(--safe-top) + 84px);left:50%;transform:translateX(-50%);width:min(92%,360px);border-radius:14px;padding:12px 14px;background:var(--glass);border:1px solid var(--glass-border);font-size:13px">
      <button id="tutorial-skip-btn" type="button" style="float:right;background:transparent;border:0;color:var(--text-dim);padding:4px 8px">跳过</button>
      <span id="tutorial-step" style="color:var(--emerald-400)"></span>　<strong id="tutorial-title"></strong>
      <div id="tutorial-desc" style="margin:6px 0;line-height:1.5"></div>
      <div style="background:#ffffff20"><div id="tutorial-progress" style="height:3px;background:var(--emerald-400)"></div></div>
    </aside>`);

  // v1.7 双人体力条兜底（旧缓存页补齐对手体力条）
  if (!$('hud-stamina-far-fill')) $('hud-bars')?.insertAdjacentHTML?.('beforeend', `
    <div class="hud-bar hud-bar-stamina hud-bar-stamina-far" title="对手体力">
      <div class="hud-bar-track"><div id="hud-stamina-far-fill" class="hud-bar-fill" style="width:100%"></div></div>
      <span class="hud-bar-tag">对手</span>
    </div>`);

  // v1.5 观战 / 重连 / 再战提示兜底（旧缓存页补齐缺失控件）
  if (!$('spectate-room-btn')) $('join-room-btn')?.insertAdjacentHTML?.('afterend',
    '<button id="spectate-room-btn" class="btn btn-ghost" type="button">观战</button>');
  if (!$('copy-spectate-btn')) $('copy-invite-btn')?.insertAdjacentHTML?.('afterend',
    '<button id="copy-spectate-btn" class="btn btn-ghost btn-small" type="button">观战链接</button>');
  if (!$('hud-spectator-badge')) $('hud-ping')?.insertAdjacentHTML?.('afterend',
    '<span id="hud-spectator-badge" class="hud-chip hud-spectator-badge" hidden>观战中</span>');
  if (!$('hud-reconnect-banner')) hud?.insertAdjacentHTML?.('afterend',
    '<div id="hud-reconnect-banner" class="reconnect-banner" hidden role="status" aria-live="polite"></div>');
  // v1.8 机位切换按钮与提示兜底（旧缓存页补齐缺失控件）
  if (!$('btn-camera')) $('hud-settings-btn')?.insertAdjacentHTML?.('beforebegin',
    '<button id="btn-camera" class="hud-camera-btn" type="button" aria-label="切换镜头机位" title="切换镜头机位"><span class="cam-prefix">机位·</span>背视</button>');
  // v2.1 全屏切换按钮兜底（旧缓存页补齐缺失控件）
  if (!$('btn-fullscreen')) $('hud-settings-btn')?.insertAdjacentHTML?.('beforebegin',
    `<button id="btn-fullscreen" class="hud-icon-btn hud-fullscreen-btn" type="button" aria-label="进入全屏" title="进入全屏" aria-pressed="false">${ICON_FULLSCREEN_ENTER}</button>`);
  if (!$('camera-mode-toast')) hud?.insertAdjacentHTML?.('afterend',
    '<div id="camera-mode-toast" class="camera-mode-toast" hidden aria-live="polite"></div>');
  if (!$('rematch-hint')) $('rematch-btn')?.parentElement?.insertAdjacentHTML?.('beforebegin',
    '<div id="rematch-hint" class="rematch-hint" hidden></div>');

  const close = $('close-settings-btn');
  if (!document.querySelector?.('[data-setting-theme]')) close?.insertAdjacentHTML?.('beforebegin', `
    <div class="setting-group"><div class="field-label">球场主题</div>
      <div class="setting-btn-row" role="group" aria-label="球场主题">
        <button type="button" class="btn" data-setting-theme="open">公开赛</button>
        <button type="button" class="btn" data-setting-theme="neon">霓虹</button>
        <button type="button" class="btn" data-setting-theme="campus">校园</button>
      </div>
    </div>`);
  if (!document.querySelector?.('[data-camera-mode]')) close?.insertAdjacentHTML?.('beforebegin', `
    <div class="setting-group setting-group-camera"><div class="field-label">镜头机位</div>
      <div class="setting-btn-row camera-mode-row" role="group" aria-label="镜头机位">
        ${CAMERA_MODE_ORDER.map((mode) => `<button type="button" class="btn btn-ghost" data-camera-mode="${mode}" aria-pressed="false">${CAMERA_MODE_LABELS[mode]}</button>`).join('')}
      </div>
    </div>`);
  if (!$('setting-bgm')) close?.insertAdjacentHTML?.('beforebegin',
    '<label class="setting-toggle-row">背景音乐<input id="setting-bgm" type="checkbox"></label>');
  if (!$('setting-auto-replay')) close?.insertAdjacentHTML?.('beforebegin',
    '<label class="setting-toggle"><span>自动精彩回放</span><input id="setting-auto-replay" type="checkbox" checked></label>');
  if (!$('replay-tutorial-btn')) close?.insertAdjacentHTML?.('beforebegin',
    '<button id="replay-tutorial-btn" class="btn btn-ghost btn-block" type="button" style="margin-bottom:10px">重看新手引导</button>');
  if (!$('replay-overlay')) hud?.insertAdjacentHTML?.('afterend', `
    <div id="replay-overlay" class="replay-overlay" hidden role="status" aria-live="polite" aria-label="精彩回放">
      <div class="replay-top-left">
        <div class="replay-badge">
          <span class="replay-live-dot" aria-hidden="true">●</span>
          <span id="replay-badge-rate" class="replay-badge-rate">REPLAY · 0.35x</span>
        </div>
        <div id="replay-speed-tag" class="replay-speed-tag" hidden>348 km/h · SMASH 重杀</div>
      </div>
      <div id="replay-skip-hint" class="replay-skip-hint">点击屏幕 / SPACE 跳过</div>
    </div>`);

  // v2.0 BWF 转播比分牌与球速测速仪兜底（旧缓存页补齐缺失控件）
  if (!$('hud-near-flag')) $('hud-name-near')?.insertAdjacentHTML?.('beforebegin',
    '<i class="hud-flag" id="hud-near-flag" aria-hidden="true"></i>');
  if (!$('hud-serve-near')) $('hud-near-flag')?.insertAdjacentHTML?.('beforebegin',
    `<i class="serve-dot" id="hud-serve-near" aria-hidden="true">${SHUTTLE_SVG}</i>`);
  if (!$('hud-far-flag')) $('hud-name-far')?.insertAdjacentHTML?.('afterend',
    '<i class="hud-flag" id="hud-far-flag" aria-hidden="true"></i>');
  if (!$('hud-serve-far')) $('hud-far-flag')?.insertAdjacentHTML?.('afterend',
    `<i class="serve-dot" id="hud-serve-far" aria-hidden="true">${SHUTTLE_SVG}</i>`);
  if (!$('hud-point-banner')) $('hud-score')?.insertAdjacentHTML?.('afterend',
    '<div id="hud-point-banner" class="hud-point-banner" hidden role="status" aria-live="polite">MATCH POINT</div>');
  if (!$('hud-speed-radar')) hud?.insertAdjacentHTML?.('afterend', `
    <div id="hud-speed-radar" class="hud-speed-radar" hidden aria-live="polite">
      <strong id="hud-speed-value" class="hud-speed-value">0</strong>
      <span class="hud-speed-unit">km/h</span>
      <span id="hud-speed-tag" class="hud-speed-tag">CLEAR</span>
    </div>`);

  const grid = $('stat-longest')?.closest?.('.stats-grid');
  for (const [id, label] of [['stat-avg-speed', '平均球速'], ['stat-max-speed', '最高球速']]) {
    if (!$(id)) grid?.insertAdjacentHTML('beforeend',
      `<div class="stat-item"><strong id="${id}" style="font-size:19px"></strong><span>${label}</span></div>`);
  }
  if (!$('result-rally-chart')) grid?.insertAdjacentHTML('afterend', '<div id="result-rally-chart" hidden></div>');
  if (!$('copy-report-btn')) $('rematch-btn')?.parentElement?.insertAdjacentHTML?.('beforebegin',
    '<button id="copy-report-btn" class="btn btn-ghost btn-block" type="button" style="margin-bottom:8px">复制战绩</button>');

  // v3.0 首页赛制切换 / 四维属性 / 双打搭档兜底（旧缓存页补齐缺失控件）
  if (!$('match-format-switch')) $('profile-banner')?.insertAdjacentHTML?.('beforebegin', `
    <div id="match-format-switch" class="match-format-switch" role="radiogroup" aria-label="比赛赛制">
      <button id="format-singles-btn" class="format-btn is-selected" type="button" data-format="singles" role="radio" aria-checked="true">单打 1v1</button>
      <button id="format-doubles-btn" class="format-btn" type="button" data-format="doubles" role="radio" aria-checked="false">双打 2v2</button>
    </div>`);
  if (!$('character-stats')) $('character-grid')?.insertAdjacentHTML?.('afterend', `
    <div id="character-stats" class="character-stats" aria-live="polite">
      <div class="character-stats-head">
        <div class="character-stats-identity">
          <strong id="character-stats-name"></strong>
          <span id="character-stats-hand" class="hand-badge">右手持拍</span>
        </div>
        <span id="character-stats-title" class="character-stats-title"></span>
      </div>
      <div class="attr-list">${ATTR_FIELDS.map(({ key, label }) => `
        <div class="attr-row" data-attr="${key}">
          <span class="attr-label">${label}</span>
          <div class="attr-track"><div id="attr-${key}-fill" class="attr-fill" style="width:0%"></div></div>
          <strong id="attr-${key}-val" class="attr-val">0</strong>
        </div>`).join('')}
      </div>
    </div>`);
  if (!$('teammate-selector')) $('character-stats')?.insertAdjacentHTML?.('afterend', `
    <div id="teammate-selector" class="teammate-selector" hidden>
      <div class="teammate-head">
        <span class="teammate-label">双打搭档</span>
        <strong id="teammate-summary" class="teammate-summary"></strong>
      </div>
      <div id="teammate-grid" class="teammate-grid" role="radiogroup" aria-label="选择双打搭档"></div>
    </div>`);

  // v3.1 轻量联机账号条 / 账号弹窗 / 局内战术条 / 赛后技战术面板兜底（旧缓存页补齐缺失控件）
  if (!$('home-auth-bar')) $('match-format-switch')?.insertAdjacentHTML?.('beforebegin', `
    <div id="home-auth-bar" class="home-auth-bar">
      <span id="home-auth-info" class="home-auth-info">联机账号：未登录（单机免登录）</span>
      <span id="home-auth-actions" class="home-auth-actions">
        <button id="btn-auth-open" class="auth-bar-btn" type="button">登录 / 注册</button>
        <button id="btn-auth-logout" class="auth-bar-btn auth-bar-btn-logout" type="button" hidden>退出</button>
      </span>
    </div>`);
  if (!$('auth-modal')) $('settings-modal')?.insertAdjacentHTML?.('beforebegin', `
    <div id="auth-modal" class="modal auth-modal" hidden role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
      <div class="modal-card auth-card">
        <div class="auth-head">
          <div class="auth-heading"><div class="modal-kicker">KUNLUN ACCOUNT</div><h2 id="auth-modal-title">联机账号</h2></div>
          <button id="auth-close-btn" class="auth-close-btn" type="button" aria-label="关闭">✕</button>
        </div>
        <p id="auth-hint" class="auth-hint" hidden></p>
        <div class="auth-tabs" role="tablist" aria-label="账号操作">
          <button id="auth-tab-login" class="auth-tab is-active" type="button" role="tab" aria-selected="true">登录</button>
          <button id="auth-tab-register" class="auth-tab" type="button" role="tab" aria-selected="false">注册</button>
        </div>
        <form id="auth-form" class="auth-form" novalidate>
          <label class="field-label" for="auth-name-input">姓名 / 昵称</label>
          <input id="auth-name-input" class="text-input" type="text" maxlength="16" placeholder="输入联机昵称" autocomplete="username">
          <label class="field-label" for="auth-password-input">简单密码</label>
          <input id="auth-password-input" class="text-input" type="password" minlength="4" placeholder="至少 4 位密码" autocomplete="current-password">
          <div id="auth-error-msg" class="auth-error-msg" role="alert" hidden></div>
          <button id="auth-submit-btn" class="btn btn-primary btn-block" type="submit">登录</button>
        </form>
      </div>
    </div>`);
  if (!$('hud-tactic-strip')) $('hud-speed-radar')?.insertAdjacentHTML?.('afterend', `
    <div id="hud-tactic-strip" class="hud-tactic-strip" hidden>
      <span id="hud-shuttle-durability" class="hud-shuttle-durability" title="羽毛球耐久度" role="status" aria-live="polite">
        <span class="shuttle-icon" aria-hidden="true">🪶</span>
        <strong id="hud-shuttle-durability-val">100%</strong>
        <em id="hud-shuttle-frayed-tag" class="hud-frayed-tag">呲毛</em>
      </span>
      <button id="btn-game-speed" class="tactic-btn tactic-btn-speed" type="button" title="点击切换对局速率" aria-label="对局速率 0.9x">⚡ 0.9x</button>
      <button id="btn-serve-tactic" class="tactic-btn" type="button" hidden title="切换发球战术">
        <span id="btn-serve-tactic-label" class="tactic-btn-label">发网前短球</span>
      </button>
      <button id="btn-doubles-tactic" class="tactic-btn tactic-btn-doubles" type="button" hidden title="切换双打战术">
        <span id="btn-doubles-tactic-label" class="tactic-btn-label">自动轮转</span>
      </button>
    </div>`);
  if (!$('btn-game-speed')) $('hud-shuttle-durability')?.insertAdjacentHTML?.('afterend',
    '<button id="btn-game-speed" class="tactic-btn tactic-btn-speed" type="button" title="点击切换对局速率" aria-label="对局速率 0.9x">⚡ 0.9x</button>');
  if (!$('setting-speed-row')) $('setting-sensitivity')?.closest?.('.setting-group')?.insertAdjacentHTML?.('beforebegin', `
    <div class="setting-group setting-group-speed">
      <div class="setting-row-head"><span class="field-label">对局速率</span><span id="setting-speed-val">0.9x</span></div>
      <div id="setting-speed-row" class="speed-segment-row" role="radiogroup" aria-label="对局速率">
        ${GAME_SPEED_OPTIONS.map((v) => `<button class="speed-seg-btn${v === GAME_SPEED_DEFAULT ? ' is-selected' : ''}" type="button" data-game-speed="${v.toFixed(1)}" role="radio" aria-checked="${v === GAME_SPEED_DEFAULT}">${v.toFixed(1)}x</button>`).join('')}
      </div>
      <p id="setting-speed-note" class="setting-speed-note" hidden></p>
    </div>`);
  if (!$('result-tactics-panel')) $('result-extra')?.insertAdjacentHTML?.('beforebegin', `
    <div id="result-tactics-panel" class="result-tactics-panel" hidden>
      <div class="tactics-head"><span class="tactics-title">技战术统计</span><span id="tactics-mode-tag" class="tactics-mode-tag">单打</span></div>
      <div class="tactics-grid">
        <div class="tactic-item"><strong id="tactic-forehand">0</strong><span>正手得分</span></div>
        <div class="tactic-item"><strong id="tactic-backhand">0</strong><span>反手得分</span></div>
        <div class="tactic-item"><strong id="tactic-net">0</strong><span>网前小球</span></div>
        <div class="tactic-item"><strong id="tactic-feint">0</strong><span>假动作晃骗</span></div>
        <div class="tactic-item"><strong id="tactic-max-speed">0</strong><span>最高球速 km/h</span></div>
        <div class="tactic-item"><strong id="tactic-faults">0 / 0 / 0</strong><span>打框 / 换球 / 出界</span></div>
        <div class="tactic-item"><strong id="tactic-position">--</strong><span>走位精准度</span></div>
      </div>
      <div id="tactics-partner-row" class="tactics-partner-row" hidden>
        <span class="tactics-partner-label">搭档贡献</span>
        <strong id="tactics-partner-value">搭档 · 0分</strong>
      </div>
    </div>`);
}

export function createUI(handlers = {}) {
  const lobby = createLobby(handlers);
  ensureMatchUI();
  const homeScreen = $('home-screen');
  const waitingModal = $('waiting-modal');
  const settingsModal = $('settings-modal');
  const resultScreen = $('result-screen');
  const hud = $('hud');
  const announcement = $('announcement');
  const hitFeedback = $('hit-feedback');
  const appRoot = $('app');

  const nicknameInput = $('nickname-input');
  const profileBanner = $('profile-banner');
  const profileRankName = $('profile-rank-name');
  const profileWins = $('profile-wins');
  const profileStreak = $('profile-streak');
  const profilePerfects = $('profile-perfects');
  const profileLongestRally = $('profile-longest-rally');
  const characterGrid = $('character-grid');
  const racketGrid = $('racket-grid');
  const formatSwitch = $('match-format-switch');
  const formatSinglesBtn = $('format-singles-btn');
  const formatDoublesBtn = $('format-doubles-btn');
  const characterStats = $('character-stats');
  const teammateSelector = $('teammate-selector');
  const teammateGrid = $('teammate-grid');
  const teammateSummary = $('teammate-summary');
  const diffCards = Array.from(document.querySelectorAll('.diff-card'));
  const startSingleBtn = $('start-single-btn');
  const startTournamentBtn = $('start-tournament-btn');
  const startTrainingBtn = $('start-training-btn');
  const startDailyBtn = $('start-daily-btn');
  const createRoomBtn = $('create-room-btn');
  const quickMatchBtn = $('quick-match-btn');
  const joinRoomBtn = $('join-room-btn');
  const roomInput = $('room-input');
  const roomUrlHint = $('room-url-hint');
  const roomUrlText = $('room-url-text');
  const quickJoinBtn = $('quick-join-btn');
  const spectateRoomBtn = $('spectate-room-btn');
  const homeAuthBar = $('home-auth-bar');
  const homeAuthInfo = $('home-auth-info');
  const btnAuthOpen = $('btn-auth-open');
  const btnAuthLogout = $('btn-auth-logout');
  const authModal = $('auth-modal');
  const authModalTitle = $('auth-modal-title');
  const authTabLogin = $('auth-tab-login');
  const authTabRegister = $('auth-tab-register');
  const authNameInput = $('auth-name-input');
  const authPasswordInput = $('auth-password-input');
  const authErrorMsg = $('auth-error-msg');
  const authSubmitBtn = $('auth-submit-btn');
  const authSwitchModeBtn = $('auth-switch-mode-btn');
  const authSkipBtn = $('auth-skip-btn');
  const authCloseBtn = $('auth-close-btn');
  const authHint = $('auth-hint');
  const authForm = $('auth-form');
  const hudTacticStrip = $('hud-tactic-strip');
  const hudShuttleDurability = $('hud-shuttle-durability');
  const hudShuttleDurabilityVal = $('hud-shuttle-durability-val');
  const btnGameSpeed = $('btn-game-speed');
  const homeSpeedValue = $('home-speed-value');
  const settingSpeedVal = $('setting-speed-val');
  const settingSpeedNote = $('setting-speed-note');
  const settingSpeedRow = $('setting-speed-row');
  const gameSpeedBtns = Array.from(document.querySelectorAll('[data-game-speed]'));
  const btnServeTactic = $('btn-serve-tactic');
  const btnServeTacticLabel = $('btn-serve-tactic-label');
  const btnDoublesTactic = $('btn-doubles-tactic');
  const btnDoublesTacticLabel = $('btn-doubles-tactic-label');

  const waitingKicker = $('waiting-kicker');
  const waitingTitle = $('waiting-title');
  const waitingStatus = $('waiting-status');
  const waitingCodeBox = $('waiting-code-box');
  const waitingRoomCode = $('waiting-room-code');
  const waitingLinkBox = $('waiting-link-box');
  const waitingInviteUrl = $('waiting-invite-url');
  const copyInviteBtn = $('copy-invite-btn');
  const copySpectateBtn = $('copy-spectate-btn');
  const cancelWaitBtn = $('cancel-wait-btn');

  const hudScoreNear = $('hud-score-near');
  const hudScoreFar = $('hud-score-far');
  const hudServeNear = $('hud-serve-near');
  const hudServeFar = $('hud-serve-far');
  const hudNameNear = $('hud-name-near');
  const hudNameFar = $('hud-name-far');
  const hudRally = $('hud-rally');
  const hudPing = $('hud-ping');
  const spectatorBadge = $('hud-spectator-badge');
  const reconnectBanner = $('hud-reconnect-banner');
  const hudBars = $('hud-bars');
  const hudStaminaFill = $('hud-stamina-fill');
  const hudStaminaFarFill = $('hud-stamina-far-fill');
  const hudEnergyFill = $('hud-energy-fill');
  const hudEnergyLabel = $('hud-energy-label');
  const hudModeBadge = $('hud-mode-badge');
  const cameraBtn = $('btn-camera');
  const fullscreenBtn = $('btn-fullscreen');
  const cameraModeToast = $('camera-mode-toast');
  const cameraModeBtns = Array.from(document.querySelectorAll('[data-camera-mode]'));
  const hudSettingsBtn = $('hud-settings-btn');
  const homeSettingsBtn = $('home-settings-btn');
  const closeSettingsBtn = $('close-settings-btn');
  const hudMuteBtn = $('hud-mute-btn');
  const hudBgmBtn = $('hud-bgm-btn');
  const hudEmoteBtn = $('hud-emote-btn');
  const emotePicker = $('emote-picker');
  const bubbles = { near: $('emote-bubble-near'), far: $('emote-bubble-far') };
  const bubbleTimers = { near: null, far: null };
  const hudExitBtn = $('hud-exit-btn');

  const settingControlBtns = Array.from(document.querySelectorAll('[data-setting-control]'));
  const settingHandBtns = Array.from(document.querySelectorAll('[data-setting-hand]'));
  const settingSensitivity = $('setting-sensitivity');
  const settingSensitivityVal = $('setting-sensitivity-val');
  const settingSoftAssist = $('setting-soft-assist');
  const settingHaptics = $('setting-haptics');
  const settingThemeBtns = document.querySelectorAll('[data-setting-theme]');
  const settingBgm = $('setting-bgm');
  const settingAutoReplay = $('setting-auto-replay');
  const tutorialOverlay = $('tutorial-overlay');
  const tutorialStep = $('tutorial-step');
  const tutorialTitle = $('tutorial-title');
  const tutorialDesc = $('tutorial-desc');
  const tutorialProgress = $('tutorial-progress');
  const tutorialSkipBtn = $('tutorial-skip-btn');
  const replayOverlay = $('replay-overlay');
  const replayBadgeRate = $('replay-badge-rate');
  const replaySpeedTag = $('replay-speed-tag');

  const resultKicker = $('result-kicker');
  const resultTitle = $('result-title');
  const resultScoreNear = $('result-score-near');
  const resultScoreFar = $('result-score-far');
  const statSmashes = $('stat-smashes');
  const statPerfects = $('stat-perfects');
  const statParries = $('stat-parries');
  const statLongest = $('stat-longest');
  const statAvgSpeed = $('stat-avg-speed');
  const statMaxSpeed = $('stat-max-speed');
  const tacticsPanel = $('result-tactics-panel');
  const tacticsModeTag = $('tactics-mode-tag');
  const tacticForehand = $('tactic-forehand');
  const tacticBackhand = $('tactic-backhand');
  const tacticNet = $('tactic-net');
  const tacticFeint = $('tactic-feint');
  const tacticMaxSpeed = $('tactic-max-speed');
  const tacticFaults = $('tactic-faults');
  const tacticPosition = $('tactic-position');
  const tacticsPartnerRow = $('tactics-partner-row');
  const tacticsPartnerValue = $('tactics-partner-value');
  const rallyChart = $('result-rally-chart');
  const copyReportBtn = $('copy-report-btn');
  const copyReportLabel = copyReportBtn?.textContent || '复制战绩';
  const copySpectateLabel = copySpectateBtn?.textContent || '观战链接';
  let shareText = '';
  let copyTimer = null;
  let spectateCopyTimer = null;
  let manualCopy = null;
  const resultExtra = $('result-extra');
  const nextRoundBtn = $('next-round-btn');
  const rematchBtn = $('rematch-btn');
  const rematchHint = $('rematch-hint');
  const backHomeBtn = $('back-home-btn');

  let selectedDifficulty = 'club';
  let selectedMatchFormat = 'singles';
  let selectedTeammate = DEFAULT_TEAMMATE;
  let selectedCharacter = (characterGrid?.querySelector('[data-character].is-selected')?.dataset.character)
    || (characterGrid?.querySelector('[data-character]')?.dataset.character) || DEFAULT_CHARACTER;
  let selectedRacket = (racketGrid?.querySelector('[data-racket].is-selected')?.dataset.racket)
    || (racketGrid?.querySelector('[data-racket]')?.dataset.racket) || 'carbon';
  let urlRoom = '';
  let announceTimer = null;
  let hitFeedbackTimer = null;
  let cameraMode = 'behind';
  let cameraToastTimer = null;
  let authMode = 'login';
  let authWelcome = false;
  let authPendingSuccess = null;
  let authSubmitting = false;
  let durabilityVisible = false;
  let currentGameSpeed = GAME_SPEED_DEFAULT;
  let serveTacticVisible = false;
  let doublesTacticVisible = false;
  let serveTacticType = 'short';
  let doublesTacticMode = 'auto';

  function normalizeRoom(raw) {
    return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
  }

  function setDifficulty(id) {
    if (!id) return;
    selectedDifficulty = id;
    for (const card of diffCards) {
      const active = card.dataset.difficulty === id;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-checked', active ? 'true' : 'false');
    }
  }

  function getNickname() {
    const name = (nicknameInput && nicknameInput.value || '').trim();
    return name || DEFAULT_NICKNAME;
  }

  function setNickname(name) {
    if (nicknameInput) nicknameInput.value = String(name || '');
  }

  function setRoomFromUrl(roomId) {
    urlRoom = normalizeRoom(roomId);
    if (!urlRoom) return;
    $('home-invite-code').textContent = urlRoom;
    $('home-invite-banner').hidden = false;
    homeScreen.scrollTop = 0;
    if (roomInput) roomInput.value = urlRoom;
    if (roomUrlHint && roomUrlText) {
      roomUrlText.textContent = `检测到邀请房间 ${urlRoom}`;
      roomUrlHint.hidden = false;
    }
  }

  function announce(text, kind = 'serve', duration = 1150) {
    if (!announcement) return;
    announcement.textContent = String(text || '');
    announcement.className = `announcement kind-${kind} is-visible`;
    if (announceTimer) clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      announcement.classList.remove('is-visible');
    }, duration);
  }

  function showHitFeedback(label, quality = 'good') {
    const text = String(label || '').trim();
    if (!text || !hitFeedback) return;
    const q = /假动作|晃骗|FEINT/i.test(text) && quality !== 'burst'
      ? 'feint'
      : resolveHitQuality(text, quality);
    if (hitFeedbackTimer) clearTimeout(hitFeedbackTimer);
    hitFeedback.hidden = false;
    hitFeedback.textContent = text;
    const classes = ['hit-feedback', `quality-${q}`];
    if (/反手|BACKHAND/.test(text)) classes.push('is-backhand');
    if (/正手|FOREHAND/.test(text)) classes.push('is-forehand');
    if (/假动作|晃骗|FEINT/.test(text)) classes.push('is-feint-label');
    hitFeedback.className = classes.join(' ');
    void hitFeedback.offsetWidth;
    hitFeedback.classList.add('is-visible');
    const duration = q === 'burst' ? 1200
      : q === 'net_kill' ? 1080
      : q === 'dive_save' ? 1020
      : q === 'feint' ? 1000
      : q === 'net' ? 900
      : (q === 'perfect' || q === 'parry' ? 960 : 720);
    hitFeedbackTimer = setTimeout(() => {
      hitFeedback.classList.remove('is-visible');
      hitFeedbackTimer = null;
    }, duration);
  }

  function renderProfile(profile = {}, rankInfo = null) {
    const p = profile && typeof profile === 'object' ? profile : {};
    const r = rankInfo && typeof rankInfo === 'object' ? rankInfo : (p.rankInfo || null);
    if (profileBanner) profileBanner.hidden = false;
    if (profileRankName) {
      const rankLabel = typeof rankInfo === 'string'
        ? rankInfo
        : (r?.name || r?.label || r?.title || p.rankName || '青铜');
      profileRankName.textContent = String(rankLabel);
      if (r && typeof r.color === 'string' && r.color.trim()) {
        profileRankName.style.color = r.color;
        profileRankName.style.borderColor = r.color;
      } else {
        profileRankName.style.color = '';
        profileRankName.style.borderColor = '';
      }
    }
    if (profileWins) profileWins.textContent = String(p.wins ?? p.totalWins ?? 0);
    if (profileStreak) profileStreak.textContent = String(p.currentStreak ?? p.winStreak ?? p.streak ?? p.bestStreak ?? 0);
    if (profilePerfects) profilePerfects.textContent = String(p.totalPerfects ?? p.perfects ?? 0);
    if (profileLongestRally) profileLongestRally.textContent = String(p.longestRally ?? p.bestRally ?? 0);
  }

  function appendText(parent, tag, text, className = '') {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    parent.append(el);
    return el;
  }

  function masterBadge(parent) {
    appendText(parent, 'span', '宗师', 'master-badge');
  }

  function renderCards() {
    characterGrid.replaceChildren();
    for (const c of allPlayers()) {
      const card = appendText(characterGrid, 'button', '', 'loadout-card');
      card.type = 'button';
      card.dataset.character = c.id;
      card.setAttribute('role', 'radio');
      if (c.featured) {
        card.classList.add('is-featured');
        appendText(card, 'span', '主力', 'loadout-flag loadout-flag-featured');
      }
      if (c.master) appendText(card, 'span', '👑 宗师', 'master-badge');
      else {
        const badge = appendText(card, 'span', c.badge, 'loadout-badge');
        badge.style.backgroundColor = hex(c.primaryColor);
        badge.style.borderColor = hex(c.accentColor);
      }
      appendText(card, 'strong', c.name);
      appendText(card, 'small', (c.handedness === 'left' ? '左手 · ' : '') + (c.specialty ?? c.title));
      card.title = c.title;
      if (c.templateId) {
        const wrap = appendText(characterGrid, 'div', '', 'custom-card');
        wrap.append(card);
        const remove = appendText(wrap, 'button', '删除', 'delete-player');
        remove.setAttribute('aria-label', '删除选手 ' + c.name);
        remove.onclick = () => {
          try {
            const profile = deleteCustomPlayer(c.id);
            refreshPlayers(profile.characterId, profile.teammateId);
          } catch { alert('删除失败，请检查浏览器存储'); }
        };
      }
    }
    const add = appendText(characterGrid, 'button', '＋ 新增选手', 'loadout-card add-player');
    add.id = 'add-player';
    add.onclick = () => {
      form.reset();
      fillTemplate();
      $('player-error').textContent = '';
      editor.showModal();
    };
  }

  function refreshPlayers(id, teammateId) {
    renderCards();
    setLoadoutUI(id, selectedRacket, teammateId);
    handlers.onLoadoutChange?.(id, selectedRacket, selectedTeammate);
  }

  const editor = $('player-editor');
  const form = $('player-form');
  const fields = form.elements;
  const hex = n => '#' + n.toString(16).padStart(6, '0');
  for (const c of CHARACTERS.filter(c => !c.master)) fields.templateId.add(new Option(c.title, c.id));
  for (const { key, label } of ATTR_FIELDS) {
    const input = document.createElement('input');
    Object.assign(input, { type: 'number', name: key, min: ATTR_MIN, max: ATTR_MAX, required: true });
    appendText($('player-attrs'), 'label', label).append(input);
  }
  function fillTemplate() {
    const c = getCharacterById(fields.templateId.value);
    const attrs = templateAttrs(c.id);
    for (const { key } of ATTR_FIELDS) fields[key].value = attrs[key];
    fields.primaryColor.value = hex(c.primaryColor);
    fields.accentColor.value = hex(c.accentColor);
  }
  fields.templateId.onchange = fillTemplate;
  $('editor-close').onclick = () => editor.close();
  form.onsubmit = event => {
    event.preventDefault();
    try {
      const c = addCustomPlayer({
        name: fields.playerName.value, templateId: fields.templateId.value, handedness: fields.handedness.value,
        attrs: Object.fromEntries(ATTR_FIELDS.map(({ key }) => [key, fields[key].valueAsNumber])),
        primaryColor: parseInt(fields.primaryColor.value.slice(1), 16),
        accentColor: parseInt(fields.accentColor.value.slice(1), 16),
      });
      editor.close();
      refreshPlayers(c.id, selectedTeammate);
    } catch (error) { $('player-error').textContent = error.message; }
  };
  renderCards();

  $('online-entry')?.addEventListener('click', () => {
    $('create-room-btn')?.scrollIntoView({ block: 'center' });
    $('create-room-btn')?.focus({ preventScroll: true });
  });

  function signed(value) {
    return value > 0 ? `+${value}` : String(value);
  }

  if (racketGrid) {
    racketGrid.replaceChildren();
    for (const racket of RACKETS) {
      const card = appendText(racketGrid, 'button', '', 'loadout-card');
      card.type = 'button';
      card.dataset.racket = racket.id;
      card.setAttribute('role', 'radio');
      card.title = racket.desc;
      appendText(card, 'strong', racket.name);
      appendText(card, 'span', racket.tag, 'racket-tag');
      const badges = appendText(card, 'span', '', 'racket-deltas');
      for (const { key, label } of ATTR_FIELDS) {
        const change = racket.attrsDelta[key];
        if (change) appendText(badges, 'span', label + signed(change), change > 0 ? 'gain' : 'loss');
      }
    }
  }

  function renderCharacterStats(characterId, racketId) {
    const { character, total, delta } = getEffectiveAttributes(characterId, racketId);
    const burst = getCharacterBurstSpec(characterId);
    const shots = { smash: '杀球', drive: '平抽', clear: '高远', drop: '吊球', net: '搓网', feint: '假动作' };
    const preview = $('burst-preview');
    if (preview) preview.textContent = `⚡ 满能进化：[${shots[burst.shotType]}] → ${burst.name}`;
    if (characterStats) characterStats.dataset.character = character.id;
    const nameEl = $('character-stats-name');
    const handEl = $('character-stats-hand');
    const titleEl = $('character-stats-title');
    if (nameEl) {
      nameEl.textContent = character.name;
      if (character.master) masterBadge(nameEl);
    }
    if (handEl) {
      const leftHanded = character.handedness === 'left';
      handEl.textContent = leftHanded ? '左手持拍' : '右手持拍';
      handEl.classList.toggle('is-left-handed', leftHanded);
    }
    if (titleEl) titleEl.textContent = character.title || '';
    for (const { key } of ATTR_FIELDS) {
      const value = total[key];
      const fill = $(`attr-${key}-fill`);
      const val = $(`attr-${key}-val`);
      const row = characterStats?.querySelector?.(`.attr-row[data-attr="${key}"]`);
      if (fill) fill.style.width = `${value / 110 * 100}%`;
      if (val) {
        val.textContent = String(value);
        const change = delta[key];
        appendText(val, 'span', ` (${signed(change)})`, change > 0 ? 'gain' : change < 0 ? 'loss' : 'neutral');
      }
      if (row) row.dataset.value = String(value);
    }
  }

  function renderTeammateSelector() {
    if (teammateSelector) teammateSelector.hidden = selectedMatchFormat !== 'doubles';
    if (!teammateGrid) return;
    const partner = getCharacterById(selectedTeammate);
    const main = getCharacterById(selectedCharacter);
    if (teammateSummary) {
      teammateSummary.textContent = main.name;
      if (main.master) masterBadge(teammateSummary);
      teammateSummary.append(' + ');
      appendText(teammateSummary, 'span', partner.name);
      if (partner.master) masterBadge(teammateSummary);
    }
    const options = allPlayers().filter((c) => c.id !== selectedCharacter);
    teammateGrid.replaceChildren();
    for (const character of options) {
      const btn = document.createElement('button');
      const active = character.id === selectedTeammate;
      btn.type = 'button';
      btn.className = `teammate-chip${active ? ' is-selected' : ''}`;
      btn.dataset.teammate = character.id;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
      appendText(btn, 'span', character.badge, 'teammate-badge');
      appendText(btn, 'strong', character.name);
      if (character.master) masterBadge(btn);
      if (character.handedness === 'left') appendText(btn, 'small', '左手');
      teammateGrid.appendChild(btn);
    }
  }

  function setMatchFormat(format, { silent = false } = {}) {
    const next = format === 'doubles' ? 'doubles' : 'singles';
    selectedMatchFormat = next;
    for (const btn of [formatSinglesBtn, formatDoublesBtn]) {
      if (!btn) continue;
      const active = btn.dataset.format === next;
      btn.classList.toggle('is-selected', active);
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    if (formatSwitch) formatSwitch.dataset.format = next;
    renderTeammateSelector();
    if (!silent) handlers.onSelectMatchFormat?.(next);
    return next;
  }

  function setTeammate(characterId, { silent = false } = {}) {
    const valid = allPlayers().some((c) => c.id === characterId) && characterId !== selectedCharacter;
    if (valid) selectedTeammate = String(characterId);
    else if (selectedTeammate === selectedCharacter) {
      selectedTeammate = allPlayers().find((c) => c.id !== selectedCharacter)?.id || DEFAULT_TEAMMATE;
    }
    renderTeammateSelector();
    if (!silent) handlers.onSelectTeammate?.(selectedTeammate);
    return selectedTeammate;
  }

  function setLoadoutUI(characterId, racketId, teammateId) {
    let charId = characterId;
    let rackId = racketId;
    if (characterId && typeof characterId === 'object') {
      charId = characterId.characterId;
      rackId = characterId.racketId;
      teammateId = characterId.teammateId ?? teammateId;
    }
    if (charId && allPlayers().some((c) => c.id === charId)) {
      const prevCharacter = selectedCharacter;
      selectedCharacter = String(charId);
      if (selectedTeammate === selectedCharacter) selectedTeammate = prevCharacter;
      const cards = characterGrid
        ? characterGrid.querySelectorAll('[data-character]')
        : document.querySelectorAll('[data-character]');
      for (const card of cards) {
        const active = card.dataset.character === selectedCharacter;
        card.classList.toggle('is-selected', active);
        card.classList.toggle('is-active', active);
        card.setAttribute('aria-checked', active ? 'true' : 'false');
        card.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
    }
    if (teammateId && allPlayers().some((c) => c.id === teammateId) && teammateId !== selectedCharacter) {
      selectedTeammate = String(teammateId);
    }
    if (rackId) {
      selectedRacket = String(rackId);
      const cards = racketGrid
        ? racketGrid.querySelectorAll('[data-racket]')
        : document.querySelectorAll('[data-racket]');
      for (const card of cards) {
        const active = card.dataset.racket === selectedRacket;
        card.classList.toggle('is-selected', active);
        card.classList.toggle('is-active', active);
        card.setAttribute('aria-checked', active ? 'true' : 'false');
        card.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
    }
    renderCharacterStats(selectedCharacter, selectedRacket);
    renderTeammateSelector();
  }

  function setStaminaBar(el, value) {
    if (!el || value === undefined) return;
    const raw = Number(value);
    if (!Number.isFinite(raw)) return;
    const pct = Math.max(0, Math.min(100, raw <= 1 ? raw * 100 : raw));
    el.style.width = `${pct.toFixed(1)}%`;
    el.classList.toggle('is-mid', pct >= 28 && pct <= 55);
    el.classList.toggle('is-low', pct < 28);
    const lowStamina = pct < 25;
    el.classList.toggle('is-low-stamina', lowStamina);
    el.closest?.('.hud-bar')?.classList.toggle('is-low-stamina', lowStamina);
    if (el === hudStaminaFill) hudBars?.classList.toggle('is-low-stamina', lowStamina);
  }

  function setLowStamina(active) {
    const on = !!active;
    const fill = hudStaminaFill || $('hud-stamina-fill');
    fill?.classList.toggle('is-low-stamina', on);
    fill?.closest?.('.hud-bar')?.classList.toggle('is-low-stamina', on);
    hudBars?.classList.toggle('is-low-stamina', on);
  }

  function updateBars(stamina, energy, modeLabel, farStamina) {
    setStaminaBar(hudStaminaFill, stamina);
    setStaminaBar(hudStaminaFarFill, farStamina);
    if (energy !== undefined) {
      const raw = Number(energy);
      if (Number.isFinite(raw)) {
        const pct = Math.max(0, Math.min(100, raw));
        const ready = pct >= 99.5;
        if (hudEnergyFill) {
          hudEnergyFill.style.width = `${pct.toFixed(1)}%`;
          hudEnergyFill.classList.toggle('is-full', ready);
          hudEnergyFill.classList.toggle('is-ready', ready);
        }
        if (hudEnergyLabel) {
          hudEnergyLabel.textContent = ready ? '就绪!' : `${Math.round(pct)}%`;
          hudEnergyLabel.classList.toggle('is-full', ready);
          hudEnergyLabel.classList.toggle('is-ready', ready);
        }
      }
    }
    if (hudModeBadge && modeLabel !== undefined) {
      const label = String(modeLabel || '').trim();
      hudModeBadge.hidden = !label;
      if (label) hudModeBadge.textContent = label;
    }
  }

  function openSettings() {
    if (!settingsModal) return;
    hideEmotePicker();
    settingsModal.hidden = false;
    handlers.onSettingsOpen?.();
  }

  function closeSettings() {
    if (!settingsModal) return;
    settingsModal.hidden = true;
    handlers.onSettingsClose?.();
  }

  function syncToggleEl(el, value) {
    if (!el || value === undefined) return;
    const enabled = !!value;
    if (el.tagName === 'INPUT' && el.type === 'checkbox') {
      el.checked = enabled;
    } else {
      el.classList.toggle('is-active', enabled);
      el.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    }
  }

  function applySettingsUI(settings = {}) {
    if (!settings || typeof settings !== 'object') return;
    if (settings.courtTheme !== undefined) {
      for (const btn of settingThemeBtns) {
        const active = btn.dataset.settingTheme === settings.courtTheme;
        syncToggleEl(btn, active);
        btn.classList.toggle('is-selected', active);
        btn.setAttribute('aria-checked', String(active));
      }
    }
    if (settings.bgmEnabled !== undefined) setBgmEnabled(settings.bgmEnabled);
    if (settings.controlMode !== undefined) {
      const modeVal = String(settings.controlMode);
      for (const btn of settingControlBtns) {
        const active = btn.dataset.settingControl === modeVal;
        btn.classList.toggle('is-active', active);
        btn.classList.toggle('is-selected', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.setAttribute('aria-checked', active ? 'true' : 'false');
      }
    }
    if (settings.handedness !== undefined) {
      const handVal = String(settings.handedness);
      for (const btn of settingHandBtns) {
        const active = btn.dataset.settingHand === handVal;
        btn.classList.toggle('is-active', active);
        btn.classList.toggle('is-selected', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.setAttribute('aria-checked', active ? 'true' : 'false');
      }
    }
    const rawSensitivity = settings.joySensitivity ?? settings.sensitivity;
    if (rawSensitivity !== undefined) {
      const num = Number(rawSensitivity);
      if (Number.isFinite(num)) {
        if (settingSensitivity) settingSensitivity.value = String(num);
        if (settingSensitivityVal) settingSensitivityVal.textContent = formatSensitivity(num);
      }
    }
    if (settings.softAssist !== undefined) {
      syncToggleEl(settingSoftAssist, settings.softAssist);
    }
    if (settings.haptics !== undefined) {
      syncToggleEl(settingHaptics, settings.haptics);
    }
    if (settings.autoReplay !== undefined) {
      syncToggleEl(settingAutoReplay, settings.autoReplay);
    }
    if (settings.gameSpeed !== undefined && (!hud || hud.hidden)) {
      updateGameSpeed(settings.gameSpeed);
    }
    if (settings.cameraMode !== undefined) updateCameraMode(settings.cameraMode);
  }

  function formatGameSpeed(speed) {
    return `${normalizeGameSpeed(speed).toFixed(1)}x`;
  }

  function updateGameSpeed(speed, { locked = false, note = '' } = {}) {
    const normalized = normalizeGameSpeed(speed);
    const label = formatGameSpeed(normalized);
    currentGameSpeed = normalized;
    if (homeSpeedValue) {
      homeSpeedValue.textContent = normalized === GAME_SPEED_DEFAULT ? `${label} · 默认` : label;
    }
    if (settingSpeedVal) settingSpeedVal.textContent = label;
    for (const btn of gameSpeedBtns) {
      const btnSpeed = normalizeGameSpeed(btn.dataset.gameSpeed);
      const active = btnSpeed === normalized;
      const inSettings = Boolean(settingSpeedRow?.contains?.(btn));
      const disabled = locked && inSettings;
      btn.classList.toggle('is-selected', active);
      btn.classList.toggle('is-active', active);
      btn.classList.toggle('is-locked', disabled);
      btn.disabled = disabled;
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    }
    if (settingSpeedNote) {
      const text = String(note || '').trim();
      settingSpeedNote.textContent = text;
      settingSpeedNote.hidden = !text;
    }
    if (btnGameSpeed) {
      btnGameSpeed.textContent = locked ? `🔒 ${label}` : `⚡ ${label}`;
      btnGameSpeed.classList.toggle('is-locked', locked);
      btnGameSpeed.dataset.gameSpeedValue = normalized.toFixed(1);
      btnGameSpeed.title = locked
        ? (note || `联机由房主控制速率（当前 ${label}）`)
        : `点击切换对局速率（当前 ${label}）`;
      btnGameSpeed.setAttribute('aria-label', btnGameSpeed.title);
    }
    return normalized;
  }

  function showSpeedToast(text) {
    const label = String(text || '').trim();
    if (!label) return;
    if (hud && !hud.hidden && cameraModeToast) {
      hideCameraToast();
      cameraModeToast.textContent = label;
      cameraModeToast.hidden = false;
      void cameraModeToast.offsetWidth;
      cameraModeToast.classList.add('is-visible');
      cameraToastTimer = setTimeout(hideCameraToast, 1150);
    } else {
      announce(label, 'serve', 1000);
    }
  }

  function syncSettingsUI(settings = {}) {
    applySettingsUI(settings);
    updateCameraMode(settings?.cameraMode || 'behind');
  }

  function setBgmEnabled(enabled) {
    syncToggleEl(settingBgm, enabled);
    syncToggleEl(hudBgmBtn, enabled);
    if (!hudBgmBtn) return;
    hudBgmBtn.classList.toggle('is-muted', !enabled);
    hudBgmBtn.title = enabled ? '关闭背景音乐' : '开启背景音乐';
    hudBgmBtn.setAttribute('aria-label', hudBgmBtn.title);
  }

  function hideCameraToast() {
    if (cameraToastTimer) clearTimeout(cameraToastTimer);
    cameraToastTimer = null;
    if (cameraModeToast) {
      cameraModeToast.hidden = true;
      cameraModeToast.classList.remove('is-visible');
    }
  }

  // 局内机位切换微提示：轻量贴 HUD 边缘，不遮挡球场中心与操控区
  function showCameraToast(label) {
    if (!cameraModeToast || !hud || hud.hidden) return;
    hideCameraToast();
    cameraModeToast.textContent = `机位 · ${label}`;
    cameraModeToast.hidden = false;
    void cameraModeToast.offsetWidth;
    cameraModeToast.classList.add('is-visible');
    cameraToastTimer = setTimeout(hideCameraToast, 950);
  }

  function updateCameraMode(mode) {
    const next = CAMERA_MODE_LABELS[mode] ? mode : 'behind';
    const label = CAMERA_MODE_LABELS[next];
    const changed = next !== cameraMode;
    cameraMode = next;
    if (cameraBtn) {
      cameraBtn.innerHTML = `<span class="cam-prefix">机位·</span>${label}`;
      cameraBtn.title = `切换镜头机位（当前：${label}）`;
      cameraBtn.setAttribute('aria-label', cameraBtn.title);
      cameraBtn.dataset.currentCameraMode = next;
    }
    for (const btn of cameraModeBtns) {
      const active = btn.dataset.cameraMode === next;
      btn.classList.toggle('is-active', active);
      btn.classList.toggle('is-selected', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    }
    if (changed && hud && !hud.hidden) showCameraToast(label);
    return next;
  }

  function hideEmotePicker() {
    if (emotePicker) emotePicker.hidden = true;
    hudEmoteBtn?.setAttribute('aria-expanded', 'false');
    hudEmoteBtn?.classList.remove('is-active');
  }

  function showEmoteBubble(side, text, pos) {
    if (side !== 'near' && side !== 'far') return;
    const bubble = bubbles[side];
    if (!bubble) return;
    clearTimeout(bubbleTimers[side]);
    const projected = pos?.visible && Number.isFinite(pos.x) && Number.isFinite(pos.y);
    bubble.textContent = text;
    bubble.style.pointerEvents = 'none';
    bubble.style.left = projected ? `${pos.x}px` : '50%';
    bubble.style.top = projected ? `${pos.y - 12}px` : (side === 'near' ? '62%' : '30%');
    bubble.style.transform = 'translate(-50%, -100%)';
    bubble.hidden = false;
    bubble.classList.add('is-visible');
    bubbleTimers[side] = setTimeout(() => hideBubble(side), 2200);
  }

  function hideBubble(side) {
    clearTimeout(bubbleTimers[side]);
    const bubble = bubbles[side];
    if (bubble) {
      bubble.hidden = true;
      bubble.classList.remove('is-visible');
    }
  }

  function showTutorial({ step, total, title, desc, progress = 0 }) {
    if (!tutorialOverlay) return;
    if (tutorialOverlay.hidden || tutorialOverlay.dataset.step !== String(step)) {
      tutorialOverlay.dataset.step = String(step);
      if (tutorialStep) tutorialStep.textContent = `第 ${step} / ${total} 步`;
      if (tutorialTitle) tutorialTitle.textContent = title;
      if (tutorialDesc) tutorialDesc.textContent = desc;
      tutorialOverlay.style.pointerEvents = 'none';
      if (tutorialSkipBtn) tutorialSkipBtn.style.pointerEvents = 'auto';
      tutorialOverlay.hidden = false;
      tutorialOverlay.classList.add('is-visible');
    }
    if (tutorialProgress) {
      const ratio = Math.max(0, Math.min(1, progress));
      if (tutorialProgress.tagName === 'PROGRESS') tutorialProgress.value = ratio * tutorialProgress.max;
      else tutorialProgress.style.width = `${ratio * 100}%`;
    }
  }

  function hideTutorial() {
    if (!tutorialOverlay) return;
    tutorialOverlay.hidden = true;
    tutorialOverlay.classList.remove('is-visible');
  }

  // v1.9 赛事转播风回放浮层：左上角速率与球速/球种条，底部跳过提示
  function showReplayOverlay({ reason, label, speedKmh, slowScale = 0.35 } = {}) {
    if (!replayOverlay) return;
    const rate = Number(slowScale);
    const rateText = Number.isFinite(rate) && rate > 0 ? `${Number(rate.toFixed(2))}x` : '0.35x';
    if (replayBadgeRate) replayBadgeRate.textContent = `REPLAY · ${rateText}`;
    if (replaySpeedTag) {
      const speed = Number(speedKmh);
      const speedText = Number.isFinite(speed) && speed > 0 ? `${Math.round(speed)} km/h` : '';
      const labelText = String(label || reason || '').trim();
      const text = [speedText, labelText].filter(Boolean).join(' · ');
      replaySpeedTag.textContent = text;
      replaySpeedTag.hidden = !text;
    }
    replayOverlay.dataset.reason = String(reason || '');
    replayOverlay.hidden = false;
    replayOverlay.classList.add('is-visible');
  }

  function hideReplayOverlay() {
    if (!replayOverlay) return;
    replayOverlay.hidden = true;
    replayOverlay.classList.remove('is-visible');
    delete replayOverlay.dataset.reason;
  }

  // v2.0 BWF 转播比分牌：发球权 / 局点赛点 / 双方队色条
  function updateBroadcastState(state = {}) {
    const opts = state && typeof state === 'object' ? state : {};
    const { serverSide, isMatchPoint = false, isGamePoint = false, nearColor, farColor } = opts;
    if (serverSide !== undefined) {
      const near = $('hud-serve-near');
      const far = $('hud-serve-far');
      const nearActive = serverSide === 'near';
      const farActive = serverSide === 'far';
      if (near) {
        near.classList.toggle('active', nearActive);
        near.classList.toggle('is-server', nearActive);
      }
      if (far) {
        far.classList.toggle('active', farActive);
        far.classList.toggle('is-server', farActive);
      }
    }
    const banner = $('hud-point-banner');
    if (banner) {
      const label = isMatchPoint ? 'MATCH POINT' : isGamePoint ? 'GAME POINT' : '';
      banner.textContent = label || 'MATCH POINT';
      banner.hidden = !label;
    }
    for (const [id, color] of [['hud-near-flag', nearColor], ['hud-far-flag', farColor]]) {
      if (color === undefined) continue;
      const el = $(id);
      if (!el) continue;
      const css = typeof color === 'string' ? color.trim() : '';
      if (css) el.style.background = css;
      else el.style.removeProperty('background');
    }
    syncHudStripOffset();
  }

  // v2.0 实时球速测速仪：紧凑转播标签 + 高光强度 + 对打全程常驻最近一次球速
  function hideSpeedRadar() {
    const radar = $('hud-speed-radar');
    if (!radar) return;
    radar.hidden = true;
    radar.classList.remove('hot');
    radar.style.transition = '';
    radar.style.opacity = '';
    radar.style.transform = '';
  }

  function showSpeedRadar(speedKmh, shotType = 'clear', quality = 'good') {
    const speed = Number(speedKmh);
    const radar = $('hud-speed-radar');
    if (!Number.isFinite(speed) || speed <= 0 || !radar) {
      hideSpeedRadar();
      return;
    }
    const rounded = Math.round(speed);
    const tag = resolveSpeedTag(shotType, quality);
    hideSpeedRadar();
    const valueEl = $('hud-speed-value');
    const tagEl = $('hud-speed-tag');
    if (valueEl) valueEl.textContent = String(rounded);
    if (tagEl) tagEl.textContent = tag;
    radar.classList.toggle('hot', HOT_SPEED_TAGS.has(tag) || rounded >= 260);
    radar.hidden = false;
    void radar.offsetWidth;
    radar.style.transition = 'opacity .24s ease, transform .24s ease';
  }

  // v3.1 轻量联机账号：首页账号条与登录 / 注册弹窗
  function setAuthError(text) {
    if (!authErrorMsg) return;
    const msg = String(text ?? '').trim();
    authErrorMsg.textContent = msg;
    authErrorMsg.hidden = !msg;
  }

  function setAuthMode(mode) {
    authMode = mode === 'register' ? 'register' : 'login';
    const isRegister = authMode === 'register';
    for (const [btn, active] of [[authTabLogin, !isRegister], [authTabRegister, isRegister]]) {
      if (!btn) continue;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    if (authSubmitBtn) {
      authSubmitBtn.textContent = isRegister ? '注册并登录' : '登录';
      authSubmitBtn.disabled = false;
    }
    if (authSwitchModeBtn) {
      authSwitchModeBtn.textContent = isRegister ? '已有账号？切到登录' : '还没有账号？注册新账号';
    }
    if (authPasswordInput) authPasswordInput.autocomplete = isRegister ? 'new-password' : 'current-password';
    setAuthError('');
  }

  function updateAuthState(authState = {}) {
    const s = authState && typeof authState === 'object' ? authState : {};
    const player = s.player && typeof s.player === 'object' ? s.player : s;
    const loggedIn = Boolean(s.loggedIn ?? s.isLoggedIn ?? (s.token && player?.name));
    const name = String(player.name || player.nickname || s.name || '').trim();
    if (loggedIn && name) {
      const wins = Number(player.wins ?? s.wins ?? 0) || 0;
      const losses = Number(player.losses ?? s.losses ?? 0) || 0;
      const maxSpeed = Number(player.max_smash_kmh ?? player.maxSmashKmh ?? player.bestSpeedKmh ?? s.maxSmashKmh ?? 0) || 0;
      const parts = [name, `${wins}胜${losses}负`];
      if (maxSpeed > 0) parts.push(`极速 ${Math.round(maxSpeed)}km/h`);
      if (homeAuthInfo) homeAuthInfo.textContent = parts.join(' · ');
      homeAuthBar?.classList.add('is-logged-in');
      if (btnAuthOpen) btnAuthOpen.hidden = true;
      if (btnAuthLogout) btnAuthLogout.hidden = false;
    } else {
      if (homeAuthInfo) homeAuthInfo.textContent = '联机账号：未登录（单机免登录）';
      homeAuthBar?.classList.remove('is-logged-in');
      if (btnAuthOpen) btnAuthOpen.hidden = false;
      if (btnAuthLogout) btnAuthLogout.hidden = true;
    }
  }

  function openAuthModal({ onSuccess, hint, mode, welcome = false } = {}) {
    authWelcome = Boolean(welcome);
    authPendingSuccess = typeof onSuccess === 'function' ? onSuccess : null;
    if (authModalTitle) {
      authModalTitle.textContent = authWelcome ? '欢迎来到《昆仑羽刃》' : '联机账号';
    }
    if (authSkipBtn) authSkipBtn.hidden = !authWelcome;
    if (authHint) {
      const label = String(hint ?? (authWelcome
        ? '输入一个名称和简单密码即可注册，下次进入自动免密登录。'
        : '')).trim();
      authHint.textContent = label;
      authHint.hidden = !label;
    }
    setAuthMode(mode || (authWelcome ? 'register' : 'login'));
    if (authModal) authModal.hidden = false;
  }

  function closeAuthModal({ dismissed = false } = {}) {
    const wasWelcome = authWelcome;
    authWelcome = false;
    authPendingSuccess = null;
    authSubmitting = false;
    if (authModal) authModal.hidden = true;
    if (authSkipBtn) authSkipBtn.hidden = true;
    if (authModalTitle) authModalTitle.textContent = '联机账号';
    setAuthError('');
    if (authPasswordInput) authPasswordInput.value = '';
    if (dismissed) handlers.onAuthDismiss?.(wasWelcome);
  }

  async function submitAuth(e) {
    e?.preventDefault?.();
    if (authSubmitting) return;
    const name = String(authNameInput?.value || '').trim();
    const password = String(authPasswordInput?.value || '');
    if (!name) return setAuthError('请输入姓名或昵称');
    if (name.length > 16) return setAuthError('昵称最多 16 个字符');
    if (password.length < 4) return setAuthError('密码至少 4 位');
    if (typeof handlers.onAuthSubmit !== 'function') {
      return setAuthError('暂不支持账号登录，请稍后重试');
    }
    setAuthError('');
    authSubmitting = true;
    if (authSubmitBtn) {
      authSubmitBtn.disabled = true;
      authSubmitBtn.textContent = '提交中…';
    }
    let result;
    try {
      result = await handlers.onAuthSubmit({ mode: authMode, name, password });
    } catch (err) {
      result = { ok: false, error: err?.message || '请求失败，请稍后重试' };
    }
    authSubmitting = false;
    const failed = result === false
      || typeof result === 'string'
      || (result && typeof result === 'object' && result.ok === false);
    if (failed) {
      if (authSubmitBtn) {
        authSubmitBtn.disabled = false;
        authSubmitBtn.textContent = authMode === 'register' ? '注册并登录' : '登录';
      }
      const message = typeof result === 'string'
        ? result
        : (result?.error || result?.message || '登录失败，请检查昵称与密码');
      return setAuthError(message);
    }
    const onSuccess = authPendingSuccess;
    closeAuthModal();
    onSuccess?.();
  }

  // v3.1 局内轻量控件：羽毛球耐久度 / 发球战术 / 双打战术
  let lastHudBottom = -1;
  function syncHudStripOffset() {
    if (!hudTacticStrip || !hud || hud.hidden) return;
    const minTop = Math.ceil(hud.offsetTop + hud.offsetHeight + 14);
    if (minTop > 0 && minTop !== lastHudBottom) {
      lastHudBottom = minTop;
      hudTacticStrip.style.setProperty('--hud-min-top', `${minTop}px`);
    }
  }

  function syncTacticStrip() {
    const active = durabilityVisible || serveTacticVisible || doublesTacticVisible;
    if (hudTacticStrip) hudTacticStrip.hidden = !(active && hud && !hud.hidden);
    if (hud && !hud.hidden) syncHudStripOffset();
  }

  function updateShuttleDurability(durability, frayed) {
    const raw = Number(durability);
    if (!Number.isFinite(raw)) return;
    const pct = Math.max(0, Math.min(100, raw > 0 && raw < 1 ? raw * 100 : raw));
    const rounded = Math.round(pct);
    const isFrayed = pct <= 35 || Boolean(frayed);
    if (hudShuttleDurabilityVal) hudShuttleDurabilityVal.textContent = `${rounded}%`;
    hudShuttleDurability?.classList.toggle('is-frayed', isFrayed);
    if (hudShuttleDurability) {
      hudShuttleDurability.setAttribute('aria-label', isFrayed
        ? `羽毛球耐久 ${rounded}%，呲毛` : `羽毛球耐久 ${rounded}%`);
    }
    durabilityVisible = true;
    syncTacticStrip();
  }

  function resolveServeTactic(type) {
    const key = String(type ?? '').trim().toLowerCase();
    if (key === 'high') return 'high';
    if (key === 'deep' || key === 'back' || key === 'clear' || key === 'lift' || key === 'rear') return 'deep';
    return 'short';
  }

  function setServeTactic(type, visible) {
    if (type !== undefined && type !== null) serveTacticType = resolveServeTactic(type);
    if (visible !== undefined) serveTacticVisible = !!visible;
    if (btnServeTactic) {
      btnServeTactic.hidden = !serveTacticVisible;
      btnServeTactic.dataset.tactic = serveTacticType;
      btnServeTactic.classList.toggle('is-alt', serveTacticType !== 'short');
      const label = SERVE_TACTIC_LABELS[serveTacticType];
      if (btnServeTacticLabel) btnServeTacticLabel.textContent = label;
      btnServeTactic.title = `发球战术：${label}（点击切换）`;
      btnServeTactic.setAttribute('aria-label', btnServeTactic.title);
    }
    syncTacticStrip();
  }

  function resolveDoublesTactic(mode) {
    const key = String(mode ?? '').trim().toLowerCase();
    if (key === 'attack' || key === 'smash' || key === 'press' || key === 'net') return 'attack';
    if (key === 'defend' || key === 'stable' || key === 'guard' || key === 'balanced') return 'defend';
    return 'auto';
  }

  function setDoublesTactic(mode, visible) {
    if (mode !== undefined && mode !== null) doublesTacticMode = resolveDoublesTactic(mode);
    if (visible !== undefined) doublesTacticVisible = !!visible;
    if (btnDoublesTactic) {
      btnDoublesTactic.hidden = !doublesTacticVisible;
      btnDoublesTactic.dataset.mode = doublesTacticMode;
      const label = DOUBLES_TACTIC_LABELS[doublesTacticMode];
      if (btnDoublesTacticLabel) btnDoublesTacticLabel.textContent = label;
      btnDoublesTactic.title = `双打战术：${label}（点击切换）`;
      btnDoublesTactic.setAttribute('aria-label', btnDoublesTactic.title);
    }
    syncTacticStrip();
  }

  function setInviteStatus(text) {
    const status = $('home-invite-status');
    status.textContent = text;
    status.hidden = !text;
    if (text) homeScreen.scrollTop = 0;
  }

  for (const type of ['join', 'spectate']) {
    $('btn-invite-' + type).addEventListener('click', () => handlers.onInvite({ type, roomId: urlRoom }));
  }

  const drawer = $('chat-drawer');
  const messages = $('chat-messages');
  const unread = $('hud-chat-unread');
  const chatButton = $('hud-chat-btn');
  const dmButton = $('hud-danmaku-btn');
  const eggBanner = $('hud-easter-banner');
  let eggTimer;
  let unreadCount = 0;

  function setUnread(count) {
    unreadCount = count;
    unread.hidden = !count;
    unread.textContent = count > 99 ? '99+' : String(count);
  }

  function setChatOpen(open) {
    drawer.hidden = !open;
    chatButton.setAttribute('aria-expanded', String(open));
    if (open) {
      setUnread(0);
      messages.scrollTop = messages.scrollHeight;
    }
  }

  function appendChat(msg, history = false) {
    const row = document.createElement('div');
    const sender = document.createElement('strong');
    const body = document.createElement('span');
    const spectator = msg.role === 'spectator';
    sender.className = spectator ? 'chat-spec' : 'chat-player';
    sender.textContent = (spectator ? '观众 ' : '') + msg.sender + '：';
    body.textContent = msg.text;
    row.append(sender, body);
    messages.append(row);
    if (messages.childElementCount > 100) messages.firstElementChild.remove();
    if (drawer.hidden && !history) setUnread(unreadCount + 1);
    if (!drawer.hidden) messages.scrollTop = messages.scrollHeight;
  }

  function setChatHistory(history) {
    messages.replaceChildren();
    setUnread(0);
    for (const msg of history) appendChat(msg, true);
  }

  function setDanmakuEnabled(enabled) {
    dmButton.setAttribute('aria-pressed', String(enabled));
    dmButton.classList.toggle('is-active', enabled);
  }

  chatButton.addEventListener('click', () => setChatOpen(drawer.hidden));
  $('chat-close-btn').addEventListener('click', () => setChatOpen(false));
  dmButton.addEventListener('click', () => handlers.onToggleDanmaku());
  for (const pane of [drawer, $('spectator-danmaku-bar')]) {
    const form = pane.querySelector('form');
    const input = form.querySelector('input');
    form.addEventListener('submit', e => {
      e.preventDefault();
      if (handlers.onSendChat(input.value.trim())) input.value = '';
    });
    for (const text of QUICK_DANMAKU) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.addEventListener('click', () => handlers.onSendChat(text));
      pane.querySelector('.chat-quick').append(button);
    }
  }

  function showEasterEggBanner(ev) {
    clearTimeout(eggTimer);
    eggBanner.textContent = ev.badge.split(' ')[0] + ' ' + ev.title;
    eggBanner.hidden = false;
    eggTimer = setTimeout(() => { eggBanner.hidden = true; }, 2200);
  }

  function clearMatchOverlays() {
    clearTimeout(eggTimer);
    eggBanner.hidden = true;
    setChatOpen(false);
    $('spectator-danmaku-bar').hidden = true;
    durabilityVisible = false;
    serveTacticVisible = false;
    doublesTacticVisible = false;
    if (btnServeTactic) btnServeTactic.hidden = true;
    if (btnDoublesTactic) btnDoublesTactic.hidden = true;
    syncTacticStrip();
    hideCameraToast();
    hideEmotePicker();
    hideBubble('near');
    hideBubble('far');
    hideTutorial();
    hideReplayOverlay();
    hideSpeedRadar();
  }

  function showHome() {
    lobby.close();
    setChatHistory([]);
    $('chat-input').value = $('spec-chat-input').value = '';
    clearMatchOverlays();
    closeAuthModal();
    if (waitingModal) waitingModal.hidden = true;
    if (settingsModal) settingsModal.hidden = true;
    if (resultScreen) resultScreen.hidden = true;
    if (hud) hud.hidden = true;
    if (hitFeedback) hitFeedback.classList.remove('is-visible');
    if (homeScreen) homeScreen.hidden = false;
  }

  function showMatch({ spectator = false, nearName, farName, teams, isOnline = false, modeLabel } = {}) {
    lobby.close();
    clearMatchOverlays();
    closeAuthModal();
    $('spectator-danmaku-bar').hidden = !spectator;
    durabilityVisible = true;
    syncTacticStrip();
    if (homeScreen) homeScreen.hidden = true;
    if (resultScreen) resultScreen.hidden = true;
    if (waitingModal) waitingModal.hidden = true;
    if (settingsModal) settingsModal.hidden = true;
    if (hud) hud.hidden = false;
    if (hudBars) hudBars.hidden = false;
    if (hudNameNear) hudNameNear.textContent = nearName || '我方';
    if (hudNameFar) hudNameFar.textContent = farName || '对手';
    const lineup = $('result-lineup');
    lineup.replaceChildren();
    teams?.forEach((team, i) => {
      if (i) lineup.append(' 对 ');
      const hudName = i ? hudNameFar : hudNameNear;
      if (!isOnline && team.length) hudName.replaceChildren();
      team.forEach((c, j) => {
        if (j) lineup.append(' / ');
        appendText(lineup, 'span', c.name);
        if (c.master) masterBadge(lineup);
        if (!isOnline) {
          if (j) hudName.append('/');
          appendText(hudName, 'span', c.name, 'player-label');
        }
        if (c.master) masterBadge(hudName);
      });
      if (!team.length) appendText(lineup, 'span', hudName.textContent);
    });
    if (hudPing) hudPing.hidden = !isOnline;
    if (modeLabel !== undefined) updateBars(undefined, undefined, modeLabel);
    syncHudStripOffset();
  }

  function showWaiting({ roomId = '', inviteUrl = '', mode = 'room', status = '' } = {}) {
    closeAuthModal();
    if (resultScreen) resultScreen.hidden = true;
    if (homeScreen) homeScreen.hidden = true;
    if (waitingModal) waitingModal.hidden = false;
    if (waitingKicker) waitingKicker.textContent = mode === 'match' ? 'QUICK MATCH' : 'FRIEND ROOM';
    if (waitingTitle) waitingTitle.textContent = mode === 'match' ? '正在快速匹配' : '等待对手加入';
    if (waitingStatus) {
      waitingStatus.textContent = status || (mode === 'match'
        ? '寻找在线选手，8 秒未匹配将自动匹配 AI'
        : '将房间码或邀请链接发送给好友，双端即刻开战');
    }
    const hasRoom = !!roomId;
    $('waiting-friends').hidden = !hasRoom;
    if (waitingCodeBox) waitingCodeBox.hidden = !hasRoom;
    if (waitingRoomCode) waitingRoomCode.textContent = hasRoom ? String(roomId) : '------';
    if (waitingLinkBox) waitingLinkBox.hidden = !inviteUrl;
    if (waitingInviteUrl) waitingInviteUrl.value = inviteUrl || '';
    if (copyInviteBtn) copyInviteBtn.textContent = '复制链接';
    if (copySpectateBtn) {
      clearTimeout(spectateCopyTimer);
      copySpectateBtn.textContent = copySpectateLabel;
    }
  }

  function setWaitingStatus(text) {
    if (waitingStatus) waitingStatus.textContent = String(text || '');
  }

  function hideWaiting() {
    if (waitingModal) waitingModal.hidden = true;
  }

  function updateHUD(state = {}) {
    const score = state.score || { near: 0, far: 0 };
    if (hudScoreNear) hudScoreNear.textContent = String(score.near ?? 0);
    if (hudScoreFar) hudScoreFar.textContent = String(score.far ?? 0);
    if (hudServeNear) {
      hudServeNear.classList.toggle('is-server', state.server === 'near');
      hudServeNear.classList.toggle('active', state.server === 'near');
    }
    if (hudServeFar) {
      hudServeFar.classList.toggle('is-server', state.server === 'far');
      hudServeFar.classList.toggle('active', state.server === 'far');
    }
    if (hudRally) hudRally.textContent = `${state.rallyCount ?? 0} 拍`;
    if (state.nearName && hudNameNear) hudNameNear.textContent = state.nearName;
    if (state.farName && hudNameFar) hudNameFar.textContent = state.farName;
    if (typeof state.pingMs === 'number') setPing(state.pingMs);
    syncHudStripOffset();
  }

  function setLatency(ms) {
    setPing(ms);
  }

  // v1.5 延迟信号格：tier 未提供时按 ms 自动推断（<80 good / 80-160 warn / >160 poor）
  function setPing(ms, tier) {
    if (!hudPing) return;
    if (ms === null || ms === undefined || ms === '') return;
    const num = Number(ms);
    if (!Number.isFinite(num)) return;
    let level = typeof tier === 'string' ? tier.trim().toLowerCase() : '';
    if (level !== 'good' && level !== 'warn' && level !== 'poor') {
      const value = Math.round(num);
      level = value < 80 ? 'good' : (value <= 160 ? 'warn' : 'poor');
    }
    hudPing.hidden = false;
    hudPing.textContent = `${Math.round(num)} ms`;
    hudPing.classList.remove('ping-good', 'ping-warn', 'ping-poor');
    hudPing.classList.add(`ping-${level}`);
  }

  // v1.5 网络重连提示条：有文本显示，空 / null 隐藏
  function setReconnectBanner(text) {
    if (!reconnectBanner) return;
    const label = String(text ?? '').trim();
    reconnectBanner.textContent = label;
    reconnectBanner.hidden = !label;
  }

  // v1.5 观战模式：切换徽章与 is-spectating 类（隐藏触控摇杆与出拍按钮）
  function setSpectatorMode(active, count = 0) {
    const on = !!active;
    document.body.classList.toggle('is-spectating', on);
    if (appRoot) appRoot.classList.toggle('is-spectating', on);
    if (!spectatorBadge) return;
    spectatorBadge.hidden = !on;
    if (!on) return;
    const n = Number(count);
    spectatorBadge.textContent = Number.isFinite(n) && n > 0 ? `观战 · ${n}人` : '观战中';
  }

  // v1.5 再战邀请提示：有文本显示，空 / null 隐藏
  function setRematchHint(text) {
    if (!rematchHint) return;
    const label = String(text ?? '').trim();
    rematchHint.textContent = label;
    rematchHint.hidden = !label;
  }

  function setMuted(muted) {
    if (!hudMuteBtn) return;
    hudMuteBtn.innerHTML = muted ? ICON_MUTE : ICON_SOUND;
    hudMuteBtn.classList.toggle('is-muted', !!muted);
    hudMuteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }

  function setFullscreenState(active) {
    if (!fullscreenBtn) return;
    const on = !!active;
    fullscreenBtn.innerHTML = on ? ICON_FULLSCREEN_EXIT : ICON_FULLSCREEN_ENTER;
    fullscreenBtn.classList.toggle('is-active', on);
    fullscreenBtn.classList.toggle('is-fullscreen', on);
    fullscreenBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    const label = on ? '退出全屏' : '进入全屏';
    fullscreenBtn.title = label;
    fullscreenBtn.setAttribute('aria-label', label);
  }

  function renderRallyChart(history) {
    if (!rallyChart) return;
    rallyChart.replaceChildren();
    rallyChart.hidden = !Array.isArray(history) || !history.length;
    if (rallyChart.hidden) return;
    const peak = Math.max(1, ...history);
    const title = document.createElement('div');
    title.className = 'rally-chart-title';
    title.textContent = '多拍节奏趋势';
    title.style.cssText = 'font-size:12px;font-weight:700;text-align:left;margin-bottom:6px';
    const bars = document.createElement('div');
    bars.className = 'rally-chart-bars';
    bars.style.cssText = 'display:flex;align-items:flex-end;gap:3px;height:44px;margin-bottom:12px;border-bottom:1px solid #80b7cf40';
    history.forEach((count, i) => {
      const bar = document.createElement('span');
      bar.className = 'rally-bar';
      bar.title = `第 ${i + 1} 分 · ${count} 拍`;
      bar.setAttribute('aria-label', bar.title);
      bar.style.cssText = 'flex:1;max-width:24px;min-height:2px;border-radius:4px 4px 0 0';
      bar.style.height = `${100 * count / peak}%`;
      bar.style.background = count === peak
        ? 'linear-gradient(#ffe299,#ffae32)' : 'linear-gradient(#5bf0c1,#0c997d)';
      bars.append(bar);
    });
    rallyChart.append(title, bars);
  }

  function resetCopyFeedback() {
    clearTimeout(copyTimer);
    manualCopy?.remove();
    manualCopy = null;
    if (copyReportBtn) copyReportBtn.textContent = copyReportLabel;
  }

  async function copyReport() {
    if (!shareText || !copyReportBtn) return;
    const text = shareText;
    resetCopyFeedback();
    try {
      await navigator.clipboard.writeText(text);
      if (text !== shareText) return;
      copyReportBtn.textContent = '已复制战绩';
    } catch {
      if (text !== shareText) return;
      // 非安全上下文或剪贴板权限被拒绝时保留可手动复制的文本。
      manualCopy = document.createElement('textarea');
      manualCopy.readOnly = true;
      manualCopy.value = text;
      manualCopy.rows = 4;
      manualCopy.setAttribute('aria-label', '战绩分享文案');
      manualCopy.style.cssText = 'grid-column:1/-1;width:100%;user-select:text';
      copyReportBtn.after(manualCopy);
      manualCopy.select();
      copyReportBtn.textContent = '请手动复制';
    }
    copyTimer = setTimeout(() => { copyReportBtn.textContent = copyReportLabel; }, 1800);
  }

  // v3.1 赛后专业技战术统计：正反手得分 / 网前小球 / 假动作晃骗 / 最高球速 / 打框换球出界 / 搭档贡献
  function numOrZero(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  }

  function renderTacticsPanel(stats = {}, maxSpeedKmh = 0, context = {}) {
    if (!tacticsPanel) return;
    const s = stats && typeof stats === 'object' ? stats : {};
    const forehand = numOrZero(s.forehandPoints ?? s.nearForehandPoints ?? s.forehand ?? s.nearForehand);
    const backhand = numOrZero(s.backhandPoints ?? s.nearBackhandPoints ?? s.backhand ?? s.nearBackhand);
    const net = numOrZero(s.netShots ?? s.nearNetShots ?? s.net ?? s.netDrops);
    const feint = numOrZero(s.feints ?? s.nearFeints ?? s.feint ?? s.feintWins);
    const frame = numOrZero(s.frameHits ?? s.frames ?? s.frame);
    const shuttleChange = numOrZero(s.shuttleChanges ?? s.shuttleChange ?? s.changedShuttles);
    const out = numOrZero(s.outs ?? s.outBalls ?? s.out);
    const maxSpeed = Math.max(numOrZero(maxSpeedKmh), numOrZero(s.maxSpeedKmh));
    if (tacticForehand) tacticForehand.textContent = String(forehand);
    if (tacticBackhand) tacticBackhand.textContent = String(backhand);
    if (tacticNet) tacticNet.textContent = String(net);
    if (tacticFeint) tacticFeint.textContent = String(feint);
    if (tacticMaxSpeed) tacticMaxSpeed.textContent = `${maxSpeed}`;
    if (tacticPosition) tacticPosition.textContent = Number.isFinite(s.positioningAccuracy) ? `${s.positioningAccuracy}%` : '--';
    if (tacticFaults) tacticFaults.textContent = `${frame} / ${shuttleChange} / ${out}`;
    const doubles = Boolean(context.isDoubles || s.isDoubles || s.matchFormat === 'doubles'
      || /双打|2v2|搭档/.test(`${context.extraText || ''} ${context.extraHtml || ''}`));
    if (tacticsModeTag) tacticsModeTag.textContent = doubles ? '双打 2v2' : '单打 1v1';
    if (tacticsPartnerRow) {
      tacticsPartnerRow.hidden = !doubles;
      if (doubles && tacticsPartnerValue) {
        const partner = s.partner && typeof s.partner === 'object' ? s.partner : {};
        const partnerName = String(typeof s.partner === 'string' ? s.partner
          : (s.partnerName || partner.name || s.teammateName || '搭档')).trim() || '搭档';
        const points = numOrZero(partner.points ?? s.partnerPoints ?? s.partnerContribution ?? s.teammatePoints);
        const smashes = numOrZero(partner.smashes ?? s.partnerSmashes);
        tacticsPartnerValue.textContent = [
          partnerName,
          `${points}分`,
          smashes > 0 ? `${smashes}杀` : ''
        ].filter(Boolean).join(' · ');
        if (s.partnerMaster) masterBadge(tacticsPartnerValue);
      }
    }
    tacticsPanel.hidden = false;
  }

  function showResult({
    won = true,
    score = { near: 0, far: 0 },
    stats = {},
    easterEggs,
    avgSpeedKmh = stats.avgSpeedKmh ?? 0,
    maxSpeedKmh = stats.maxSpeedKmh ?? 0,
    rallyHistory = stats.rallyHistory,
    extraHtml = '',
    extraText = '',
    showNextRound = false,
    nextRoundLabel = '',
    isDoubles = false
  } = {}) {
    clearMatchOverlays();
    closeAuthModal();
    resetCopyFeedback();
    setRematchHint('');
    if (waitingModal) waitingModal.hidden = true;
    if (settingsModal) settingsModal.hidden = true;
    if (hud) hud.hidden = true;
    if (hitFeedback) hitFeedback.classList.remove('is-visible');
    if (resultScreen) resultScreen.hidden = false;
    if (resultKicker) resultKicker.textContent = won ? 'VICTORY · 战报' : 'DEFEAT · 战报';
    if (resultTitle) {
      resultTitle.textContent = won ? '胜 利' : '惜 败';
      resultTitle.className = `result-title ${won ? 'is-win' : 'is-lose'}`;
    }
    if (resultScoreNear) resultScoreNear.textContent = String(score.near ?? 0);
    if (resultScoreFar) resultScoreFar.textContent = String(score.far ?? 0);
    const smashes = stats.nearSmashes ?? stats.smashes ?? 0;
    const perfects = stats.nearPerfects ?? stats.perfects ?? 0;
    const parries = stats.nearParries ?? stats.parries ?? 0;
    const longest = stats.longestRally ?? 0;
    const maxSpeed = `${Math.round(maxSpeedKmh)} km/h`;
    if (statSmashes) statSmashes.textContent = String(smashes);
    if (statPerfects) statPerfects.textContent = String(perfects);
    if (statParries) statParries.textContent = String(parries);
    if (statLongest) statLongest.textContent = String(longest);
    if (statAvgSpeed) statAvgSpeed.textContent = `${Math.round(avgSpeedKmh)} km/h`;
    if (statMaxSpeed) statMaxSpeed.textContent = maxSpeed;
    $('result-easter-eggs').textContent = easterEggs?.items?.map(item =>
      item.badge + ' ×' + item.count).join(' · ') || '本局暂无彩蛋';
    renderTacticsPanel(stats, maxSpeedKmh, {
      isDoubles,
      extraHtml,
      extraText
    });
    renderRallyChart(rallyHistory);
    shareText = [
      `🏸《昆仑羽刃》｜${won ? '拿下胜利！' : '惜败，再战！'}`,
      `比分 ${score.near ?? 0} : ${score.far ?? 0}　·　最长多拍 ${longest} 拍`,
      `重杀 ${smashes} 次　·　完美击球 ${perfects} 次　·　弹反 ${parries} 次`,
      `⚡ 最高球速 ${maxSpeed}`
    ].join('\n');
    if (resultExtra) {
      if (extraHtml) {
        resultExtra.innerHTML = String(extraHtml);
        resultExtra.hidden = false;
      } else if (extraText) {
        resultExtra.textContent = String(extraText);
        resultExtra.hidden = false;
      } else {
        resultExtra.textContent = '';
        resultExtra.hidden = true;
      }
    }
    if (nextRoundBtn) {
      nextRoundBtn.hidden = !showNextRound;
      if (nextRoundLabel) nextRoundBtn.textContent = String(nextRoundLabel);
    }
  }

  // 事件绑定
  cameraBtn?.addEventListener('click', () => handlers.onCycleCamera?.());
  fullscreenBtn?.addEventListener('click', () => handlers.onToggleFullscreen?.());
  for (const btn of cameraModeBtns) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.cameraMode;
      if (!mode) return;
      updateCameraMode(mode);
      handlers.onCameraModeChange?.(mode);
    });
  }
  copyReportBtn?.addEventListener('click', copyReport);
  hudBgmBtn?.addEventListener('click', () => handlers.onToggleBgm?.());
  hudEmoteBtn?.addEventListener('click', () => {
    if (!emotePicker) return;
    if (!emotePicker.hidden) return hideEmotePicker();
    emotePicker.hidden = false;
    hudEmoteBtn.setAttribute('aria-expanded', 'true');
    hudEmoteBtn.classList.add('is-active');
  });
  for (const btn of document.querySelectorAll('[data-emote]')) {
    btn.addEventListener('click', () => {
      hideEmotePicker();
      handlers.onEmote?.(btn.dataset.emote);
    });
  }
  tutorialSkipBtn?.addEventListener('click', () => handlers.onSkipTutorial?.());
  replayOverlay?.addEventListener('click', () => handlers.onSkipReplay?.());
  $('replay-tutorial-btn')?.addEventListener('click', () => {
    closeSettings();
    handlers.onReplayTutorial?.();
  });
  if (formatSwitch) {
    formatSwitch.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-format]') : null;
      if (!btn || !formatSwitch.contains(btn)) return;
      setMatchFormat(btn.dataset.format);
    });
  }
  if (teammateGrid) {
    teammateGrid.addEventListener('click', (e) => {
      const chip = e.target && e.target.closest ? e.target.closest('[data-teammate]') : null;
      if (!chip || !teammateGrid.contains(chip)) return;
      const next = setTeammate(chip.dataset.teammate);
      if (!handlers.onSelectTeammate) {
        handlers.onLoadoutChange?.(selectedCharacter, selectedRacket, next);
      }
    });
  }
  if (characterGrid) {
    characterGrid.addEventListener('click', (e) => {
      const card = e.target && e.target.closest ? e.target.closest('[data-character]') : null;
      if (!card || !characterGrid.contains(card)) return;
      const charId = card.dataset.character;
      if (!charId) return;
      setLoadoutUI(charId, selectedRacket);
      handlers.onSelectCharacter?.(selectedCharacter);
      handlers.onLoadoutChange?.(selectedCharacter, selectedRacket, selectedTeammate);
    });
  }
  if (racketGrid) {
    racketGrid.addEventListener('click', (e) => {
      const card = e.target && e.target.closest ? e.target.closest('[data-racket]') : null;
      if (!card || !racketGrid.contains(card)) return;
      const rackId = card.dataset.racket;
      if (!rackId) return;
      setLoadoutUI(selectedCharacter, rackId);
      handlers.onLoadoutChange?.(selectedCharacter, selectedRacket, selectedTeammate);
    });
  }

  for (const card of diffCards) {
    card.addEventListener('click', () => {
      setDifficulty(card.dataset.difficulty);
      if (typeof handlers.onDifficultyChange === 'function') handlers.onDifficultyChange(selectedDifficulty);
    });
  }
  setDifficulty('club');
  updateAuthState({ loggedIn: false });
  setServeTactic('short', false);
  setDoublesTactic('auto', false);
  updateCameraMode('behind');
  setLoadoutUI(selectedCharacter, selectedRacket, selectedTeammate);
  setMatchFormat('singles', { silent: true });

  if (startSingleBtn) startSingleBtn.addEventListener('click', () => {
    if (typeof handlers.onStartSingle === 'function') handlers.onStartSingle(selectedDifficulty);
  });
  if (startTournamentBtn) startTournamentBtn.addEventListener('click', () => {
    handlers.onStartTournament?.();
  });
  if (startTrainingBtn) startTrainingBtn.addEventListener('click', () => {
    handlers.onStartTraining?.();
  });
  if (startDailyBtn) startDailyBtn.addEventListener('click', () => {
    handlers.onStartDaily?.();
  });
  if (nextRoundBtn) nextRoundBtn.addEventListener('click', () => {
    if (typeof handlers.onNextTournamentRound === 'function') handlers.onNextTournamentRound();
    else handlers.onNextRound?.();
  });
  if (createRoomBtn) createRoomBtn.addEventListener('click', () => {
    if (typeof handlers.onNicknameChange === 'function') handlers.onNicknameChange(getNickname());
    if (typeof handlers.onCreateRoom === 'function') handlers.onCreateRoom();
  });
  if (quickMatchBtn) quickMatchBtn.addEventListener('click', () => {
    if (typeof handlers.onNicknameChange === 'function') handlers.onNicknameChange(getNickname());
    if (typeof handlers.onQuickMatch === 'function') handlers.onQuickMatch();
  });
  const submitJoin = () => {
    const code = normalizeRoom(roomInput && roomInput.value);
    if (!code) { announce('请输入房间号', 'warn'); return; }
    if (typeof handlers.onNicknameChange === 'function') handlers.onNicknameChange(getNickname());
    if (typeof handlers.onJoinRoom === 'function') handlers.onJoinRoom(code);
  };
  if (joinRoomBtn) joinRoomBtn.addEventListener('click', submitJoin);
  if (roomInput) roomInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submitJoin(); }
  });
  if (quickJoinBtn) quickJoinBtn.addEventListener('click', () => {
    if (!urlRoom) return;
    if (typeof handlers.onNicknameChange === 'function') handlers.onNicknameChange(getNickname());
    if (typeof handlers.onJoinRoom === 'function') handlers.onJoinRoom(urlRoom);
  });
  if (spectateRoomBtn) spectateRoomBtn.addEventListener('click', () => {
    const code = normalizeRoom(roomInput && roomInput.value);
    if (!code) { announce('请输入房间号', 'warn'); return; }
    handlers.onSpectateRoom?.(code);
  });
  if (nicknameInput) nicknameInput.addEventListener('input', () => {
    if (typeof handlers.onNicknameChange === 'function') handlers.onNicknameChange(getNickname());
  });
  if (cancelWaitBtn) cancelWaitBtn.addEventListener('click', () => {
    if (typeof handlers.onCancelMatch === 'function') handlers.onCancelMatch();
    else showHome();
  });
  if (copyInviteBtn) copyInviteBtn.addEventListener('click', async () => {
    const url = waitingInviteUrl ? waitingInviteUrl.value : '';
    if (!url) return;
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
        ok = true;
      }
    } catch (_) { /* fallback below */ }
    if (!ok && waitingInviteUrl) {
      try {
        waitingInviteUrl.select();
        ok = document.execCommand('copy');
      } catch (_) { ok = false; }
    }
    copyInviteBtn.textContent = ok ? '已复制' : '请手动复制';
    setTimeout(() => { copyInviteBtn.textContent = '复制链接'; }, 1800);
  });
  if (copySpectateBtn) copySpectateBtn.addEventListener('click', () => {
    handlers.onCopySpectateLink?.();
    copySpectateBtn.textContent = '已复制';
    clearTimeout(spectateCopyTimer);
    spectateCopyTimer = setTimeout(() => { copySpectateBtn.textContent = copySpectateLabel; }, 1800);
  });
  if (rematchBtn) rematchBtn.addEventListener('click', () => {
    if (typeof handlers.onRematch === 'function') handlers.onRematch();
  });
  if (backHomeBtn) backHomeBtn.addEventListener('click', () => {
    if (typeof handlers.onBackHome === 'function') handlers.onBackHome();
  });
  if (hudMuteBtn) hudMuteBtn.addEventListener('click', () => {
    if (typeof handlers.onToggleMute === 'function') handlers.onToggleMute();
  });
  if (hudExitBtn) hudExitBtn.addEventListener('click', () => {
    if (typeof handlers.onExit === 'function') handlers.onExit();
    else if (typeof handlers.onBackHome === 'function') handlers.onBackHome();
  });

  // v3.1 联机账号弹窗与局内战术控件事件绑定
  btnAuthOpen?.addEventListener('click', () => openAuthModal());
  btnAuthLogout?.addEventListener('click', () => {
    if (typeof handlers.onAuthLogout === 'function') handlers.onAuthLogout();
    else updateAuthState({ loggedIn: false });
  });
  authTabLogin?.addEventListener('click', () => setAuthMode('login'));
  authTabRegister?.addEventListener('click', () => setAuthMode('register'));
  authSwitchModeBtn?.addEventListener('click', () => {
    setAuthMode(authMode === 'register' ? 'login' : 'register');
  });
  authSkipBtn?.addEventListener('click', () => closeAuthModal({ dismissed: true }));
  authCloseBtn?.addEventListener('click', () => closeAuthModal({ dismissed: true }));
  authForm?.addEventListener('submit', submitAuth);
  authModal?.addEventListener('click', (e) => {
    if (e.target === authModal) closeAuthModal({ dismissed: true });
  });
  for (const btn of gameSpeedBtns) {
    btn.addEventListener('click', () => {
      const speed = Number(btn.dataset.gameSpeed);
      if (!Number.isFinite(speed)) return;
      handlers.onGameSpeedChange?.(speed);
    });
  }
  btnGameSpeed?.addEventListener('click', () => handlers.onCycleGameSpeed?.());
  btnServeTactic?.addEventListener('click', () => {
    const next = { short: 'deep', deep: 'high', high: 'short' }[serveTacticType];
    setServeTactic(next);
    handlers.onToggleServeTactic?.(next);
  });
  btnDoublesTactic?.addEventListener('click', () => {
    const idx = DOUBLES_TACTIC_ORDER.indexOf(doublesTacticMode);
    const next = DOUBLES_TACTIC_ORDER[(idx + 1) % DOUBLES_TACTIC_ORDER.length];
    setDoublesTactic(next);
    handlers.onToggleDoublesTactic?.(next);
  });

  // 设置弹窗与操控配置事件绑定
  if (hudSettingsBtn) hudSettingsBtn.addEventListener('click', openSettings);
  if (homeSettingsBtn) homeSettingsBtn.addEventListener('click', openSettings);
  if (closeSettingsBtn) closeSettingsBtn.addEventListener('click', closeSettings);
  if (settingsModal) {
    settingsModal.addEventListener('click', (e) => {
      if (e.target === settingsModal) closeSettings();
    });
  }
  window.addEventListener('resize', syncHudStripOffset);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideEmotePicker();
    if (e.key === 'Escape' && settingsModal && !settingsModal.hidden) {
      closeSettings();
    }
    if (e.key === 'Escape' && authModal && !authModal.hidden) {
      closeAuthModal({ dismissed: true });
    }
  });

  for (const btn of settingThemeBtns) {
    btn.addEventListener('click', () => {
      const courtTheme = btn.dataset.settingTheme;
      applySettingsUI({ courtTheme });
      handlers.onSettingsChange?.({ courtTheme });
    });
  }
  if (settingBgm) {
    const isCheckbox = settingBgm.type === 'checkbox';
    settingBgm.addEventListener(isCheckbox ? 'change' : 'click', () => {
      const bgmEnabled = isCheckbox ? settingBgm.checked : !settingBgm.classList.contains('is-active');
      setBgmEnabled(bgmEnabled);
      handlers.onSettingsChange?.({ bgmEnabled });
    });
  }
  for (const btn of settingControlBtns) {
    btn.addEventListener('click', () => {
      const controlMode = btn.dataset.settingControl;
      if (!controlMode) return;
      applySettingsUI({ controlMode });
      handlers.onSettingsChange?.({ controlMode });
    });
  }
  for (const btn of settingHandBtns) {
    btn.addEventListener('click', () => {
      const handedness = btn.dataset.settingHand;
      if (!handedness) return;
      applySettingsUI({ handedness });
      handlers.onSettingsChange?.({ handedness });
    });
  }
  if (settingSensitivity) {
    const onSensitivity = () => {
      const sensitivity = Number(settingSensitivity.value);
      if (!Number.isFinite(sensitivity)) return;
      if (settingSensitivityVal) settingSensitivityVal.textContent = formatSensitivity(sensitivity);
      handlers.onSettingsChange?.({ joySensitivity: sensitivity, sensitivity });
    };
    settingSensitivity.addEventListener('input', onSensitivity);
    settingSensitivity.addEventListener('change', onSensitivity);
  }
  if (settingSoftAssist) {
    const isCheckbox = settingSoftAssist.tagName === 'INPUT' && settingSoftAssist.type === 'checkbox';
    settingSoftAssist.addEventListener(isCheckbox ? 'change' : 'click', () => {
      const softAssist = isCheckbox ? !!settingSoftAssist.checked : !settingSoftAssist.classList.contains('is-active');
      if (!isCheckbox) syncToggleEl(settingSoftAssist, softAssist);
      handlers.onSettingsChange?.({ softAssist });
    });
  }
  if (settingHaptics) {
    const isCheckbox = settingHaptics.tagName === 'INPUT' && settingHaptics.type === 'checkbox';
    settingHaptics.addEventListener(isCheckbox ? 'change' : 'click', () => {
      const haptics = isCheckbox ? !!settingHaptics.checked : !settingHaptics.classList.contains('is-active');
      if (!isCheckbox) syncToggleEl(settingHaptics, haptics);
      handlers.onSettingsChange?.({ haptics });
    });
  }
  if (settingAutoReplay) {
    const isCheckbox = settingAutoReplay.tagName === 'INPUT' && settingAutoReplay.type === 'checkbox';
    settingAutoReplay.addEventListener(isCheckbox ? 'change' : 'click', () => {
      const autoReplay = isCheckbox ? !!settingAutoReplay.checked : !settingAutoReplay.classList.contains('is-active');
      if (!isCheckbox) syncToggleEl(settingAutoReplay, autoReplay);
      handlers.onSettingsChange?.({ autoReplay });
    });
  }

  return {
    setInviteStatus, appendChat, setChatHistory, setDanmakuEnabled, showEasterEggBanner,
    showHome,
    showMatch,
    showWaiting,
    setWaitingStatus,
    hideWaiting,
    showResult,
    updateHUD,
    updateBars,
    setLowStamina,
    renderProfile,
    setLoadoutUI,
    getLoadout: () => ({ characterId: selectedCharacter, racketId: selectedRacket, teammateId: selectedTeammate }),
    setMatchFormat,
    getMatchFormat: () => selectedMatchFormat,
    setTeammate,
    getTeammate: () => selectedTeammate,
    setLatency,
    setPing,
    setReconnectBanner,
    setSpectatorMode,
    setRematchHint,
    setMuted,
    setFullscreenState,
    setBgmEnabled,
    showEmoteBubble,
    hideEmotePicker,
    showTutorial,
    hideTutorial,
    showReplayOverlay,
    hideReplayOverlay,
    updateBroadcastState,
    showSpeedRadar,
    hideSpeedRadar,
    announce,
    showHitFeedback,
    applySettingsUI,
    syncSettingsUI,
    updateGameSpeed,
    getGameSpeed: () => currentGameSpeed,
    showSpeedToast,
    updateCameraMode,
    openSettings,
    closeSettings,
    setDifficulty,
    getDifficulty: () => selectedDifficulty,
    lobby,
    getNickname,
    setNickname,
    setRoomFromUrl,
    getRoomInput: () => normalizeRoom(roomInput && roomInput.value),
    getUrlRoom: () => urlRoom,
    normalizeRoom,
    updateAuthState,
    openAuthModal,
    closeAuthModal,
    isAuthModalOpen: () => Boolean(authModal && !authModal.hidden),
    updateShuttleDurability,
    setServeTactic,
    setDoublesTactic
  };
}

function createLobby(handlers) {
  const modal = $('lobby-chat-modal');
  const feed = $('social-feed');
  const input = $('social-input');
  const peerBar = $('social-peer');
  const publicTab = $('social-public');
  const peopleTab = $('social-people');
  const unread = new Map();
  const threads = new Map();
  const names = new Map();
  const ownIds = new Set();
  const statuses = { lobby: '大厅空闲', waiting: '等待中', playing: '对战中' };
  const userKey = u => u.accountId || u.clientId;
  let users = [];
  let self;
  let selfAccountId = null;
  let view = 'public';
  let peer;
  let tipTimer;

  function node(tag, text, className = '') {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  }

  function tip(text) {
    clearTimeout(tipTimer);
    $('social-tip').textContent = text;
    $('social-tip').hidden = false;
    tipTimer = setTimeout(() => { $('social-tip').hidden = true; }, 2500);
  }

  function badge(el, n) {
    el.hidden = !n;
    el.textContent = n > 99 ? '99+' : String(n);
  }

  // null is the public conversation. Each private thread belongs to a client ID.
  function counts() {
    const total = [...unread.values()].reduce((a, b) => a + b, 0);
    const lobby = unread.get(null) || 0;
    badge($('home-presence-unread'), total);
    badge(publicTab.querySelector('b'), lobby);
    badge(peopleTab.querySelector('b'), total - lobby);
  }

  function renderPeople() {
    feed.replaceChildren();
    const rows = [...users];
    for (const id of threads.keys()) {
      if (id && !users.some(u => userKey(u) === id)) rows.push({ clientId: id, name: names.get(id) });
    }
    for (const u of rows) {
      const { clientId, name, loggedIn, status } = u;
      const key = userKey(u);
      const mine = clientId === self || Boolean(selfAccountId && u.accountId === selfAccountId);
      const row = node('div', '', 'social-row');
      row.append(node('strong', name + (mine ? ' (我)' : '')));
      if (loggedIn) row.append(node('small', '已登录'));
      row.append(node('span', statuses[status] || '离线', 'social-state'));
      if (!mine && self) {
        const button = node('button', '私聊');
        const count = node('b', '', 'social-count');
        badge(count, unread.get(key));
        button.append(count);
        button.onclick = () => select('dm', key);
        row.append(button);
      }
      feed.append(row);
    }
  }

  function resolvePeerClientId() {
    if (!peer) return null;
    return users.find(u => userKey(u) === peer)?.clientId || peer;
  }

  function updatePeer() {
    const online = users.some(u => userKey(u) === peer);
    peerBar.querySelector('strong').textContent = names.get(peer) + (online ? '' : ' · 离线');
    peerBar.querySelector('i').classList.toggle('offline', !online);
    $('social-invite').disabled = !online;
    input.disabled = $('social-form').querySelector('button').disabled = !online;
  }

  function renderMessages() {
    feed.replaceChildren();
    for (const { msg, mine } of threads.get(peer) || []) {
      const row = node('div', '', mine ? 'social-message mine' : 'social-message');
      const time = new Date(msg.ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
      row.append(node('small', (msg.fromName ?? msg.name) + ' · ' + time), node('p', msg.text));
      const code = msg.inviteRoomId;
      if (peer && !mine && typeof code === 'string' && /^[A-HJ-NP-Z2-9]{6}$/.test(code)) {
        const join = node('button', '立即加入房间 ' + code);
        join.onclick = () => {
          modal.close();
          handlers.onLobbyJoin(code);
        };
        row.append(join);
      }
      feed.append(row);
    }
    if (!feed.childElementCount) feed.append(node('p', '还没有消息，打个招呼吧', 'social-empty'));
    feed.scrollTop = feed.scrollHeight;
  }

  function select(next, id = null) {
    view = next;
    peer = id;
    input.value = '';
    $('social-tip').hidden = true;
    publicTab.setAttribute('aria-pressed', String(view === 'public'));
    peopleTab.setAttribute('aria-pressed', String(view !== 'public'));
    peerBar.hidden = view !== 'dm';
    $('social-form').hidden = view === 'people';
    input.disabled = $('social-form').querySelector('button').disabled = false;
    if (view === 'people') renderPeople();
    else {
      if (peer) updatePeer();
      unread.delete(peer);
      renderMessages();
    }
    counts();
  }

  function message(msg, history = false) {
    const dm = msg.type === 'dm_chat' || msg.fromClientId != null;
    const mine = ownIds.has(dm ? msg.fromClientId : msg.clientId)
      || Boolean(dm && selfAccountId && msg.fromAccountId === selfAccountId);
    const id = dm
      ? (mine ? (msg.toAccountId || msg.toClientId) : (msg.fromAccountId || msg.fromClientId))
      : null;
    if (dm) names.set(id, mine ? msg.toName : msg.fromName);
    const list = threads.get(id) || [];
    if (msg.id != null && list.some(item => item.msg.id === msg.id)) return;
    list.push({ msg, mine });
    if (list.length > 150) list.shift();
    threads.set(id, list);
    if (history) return;
    if (modal.open && view !== 'people' && peer === id && !document.hidden) renderMessages();
    else if (!mine) {
      unread.set(id, (unread.get(id) || 0) + 1);
      counts();
      if (modal.open && view === 'people') renderPeople();
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && modal.open && view !== 'people') {
      unread.delete(peer);
      counts();
      renderMessages();
    }
  });
  $('btn-online-presence').onclick = () => { modal.showModal(); select('public'); };
  $('waiting-friends').onclick = () => { modal.showModal(); select('people'); };
  $('social-close').onclick = () => modal.close();
  publicTab.onclick = () => select('public');
  peopleTab.onclick = $('social-back').onclick = () => select('people');
  $('social-invite').onclick = () => {
    modal.close();
    handlers.onLobbyInvite(resolvePeerClientId());
  };
  $('social-form').onsubmit = event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return tip('请输入消息');
    if (!self || !handlers.onLobbySend(text, resolvePeerClientId())) return tip('大厅未连接，请稍后重试');
    input.value = '';
    input.focus();
  };

  return {
    close: () => modal.close(),
    clearPrivate() {
      for (const id of threads.keys()) {
        if (id === null) continue;
        threads.delete(id);
        unread.delete(id);
      }
      select('public');
    },
    message,
    history(messages) {
      if (!Array.isArray(messages)) return;
      threads.delete(null);
      for (const msg of messages) message(msg, true);
      if (modal.open && view === 'public') renderMessages();
    },
    state(data) {
      if (data.clientId != null) {
        self = data.clientId;
        ownIds.add(self);
      }
      if (data.accountId) selfAccountId = data.accountId;
      users = Array.isArray(data.users) ? data.users : [];
      const selfUser = users.find(u => u.clientId === self);
      if (selfUser?.accountId) selfAccountId = selfUser.accountId;
      for (const id of names.keys()) if (!threads.has(id)) names.delete(id);
      for (const u of users) {
        names.set(u.clientId, u.name);
        if (u.accountId) names.set(u.accountId, u.name);
      }
      for (const id of ['home-online-count', 'social-total', 'social-size']) {
        $(id).textContent = data.onlineCount ?? users.length;
      }
      if (modal.open && view === 'people') renderPeople();
      if (modal.open && peer) updatePeer();
    },
    error(msg) {
      if (!modal.open) return false;
      tip(msg.message || '发送失败，请稍后重试');
      return true;
    }
  };
}
