// 《昆仑羽刃》v3.3 弹幕浮层引擎
// 纯 DOM 构建（严禁 innerHTML），4 轨道防重叠调度 + 活跃数量上限，适配移动端 60fps。

export const QUICK_DANMAKU = Object.freeze([
  '好球！', '666', '这也能救？！', '杀穿了！', '假动作太毒！', '再来一局！'
]);

const LANE_TOP_START = 28;
const LANE_TOP_END = 35;
const MAX_TEXT_CHARS = 60;
const MAX_SENDER_CHARS = 24;
const GAP_PX = 32;

const CROWD_NAMES = Object.freeze([
  '看台热心观众', '地铁球友', '羽协老铁', '前排加油团', '夜场羽球人'
]);

const CROWD_CHEERS = Object.freeze({
  smash: ['这杀太狠了！', '球速爆表！', '根本接不住！', '暴力扣杀！'],
  defense: ['这也能救？！', '鱼跃救球太帅了！', '防守封神！', '居然起得来！'],
  rally: ['多拍了，稳住！', '这回合真精彩', '拉吊太细腻了', '耐力惊人！'],
  feint: ['假动作骗到了！', '手腕太毒了！', '晃得眼睛都花了', '这假动作绝了！'],
  lin_lee: ['林李大战既视感！', '经典对攻！', '这节奏太熟悉了', '羽坛名场面！'],
  net_cord: ['擦网！运气球！', '网带救了一命', '差一点点啊！', '这运气也是实力'],
  score: ['好球！！', '这分拿得漂亮！', '加油加油！', '太稳了！'],
});

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function cleanString(raw, maxChars) {
  const text = String(raw == null ? '' : raw)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(text).slice(0, maxChars).join('');
}

// 以视觉宽度估算字符占位（全角约 1.7，半角约 0.9），避免强制 layout 读取 offsetWidth。
function visualUnits(str) {
  let units = 0;
  for (const ch of str) units += ch.charCodeAt(0) > 255 ? 1.7 : 0.9;
  return units;
}

function nowMs() {
  return typeof performance !== 'undefined' && performance.now
    ? performance.now()
    : Date.now();
}

export function createDanmakuSystem(containerEl, options = {}) {
  const {
    enabled: initialEnabled = true,
    tracks: rawTracks = 4,
    maxActive: rawMaxActive = 26,
  } = options || {};

  const trackCount = Math.max(1, Math.floor(Number(rawTracks) || 4));
  const activeLimit = Math.max(1, Math.floor(Number(rawMaxActive) || 26));
  const laneReadyAt = new Float64Array(trackCount);
  const activeItems = [];
  const pendingTimers = new Set();
  let enabled = Boolean(initialEnabled);

  if (containerEl) containerEl.hidden = !enabled;

  function laneTopPct(lane) {
    if (trackCount === 1) return (LANE_TOP_START + LANE_TOP_END) / 2;
    return LANE_TOP_START + (lane / (trackCount - 1)) * (LANE_TOP_END - LANE_TOP_START);
  }

  function removeEntry(entry) {
    if (entry.timer) clearTimeout(entry.timer);
    entry.el.removeEventListener('animationend', entry.onEnd);
    if (entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
    const idx = activeItems.indexOf(entry);
    if (idx !== -1) activeItems.splice(idx, 1);
  }

  function clear() {
    for (const timer of pendingTimers) clearTimeout(timer);
    pendingTimers.clear();
    while (activeItems.length) removeEntry(activeItems[0]);
    if (containerEl) containerEl.textContent = '';
    laneReadyAt.fill(0);
  }

  function setEnabled(val) {
    enabled = Boolean(val);
    if (!enabled) clear();
    if (containerEl) containerEl.hidden = !enabled;
  }

  function isEnabled() {
    return enabled;
  }

  function push({ text, sender = '', role = 'normal', style = 'normal', isSelf = false } = {}) {
    if (!enabled || !containerEl) return false;
    const message = cleanString(text, MAX_TEXT_CHARS);
    if (!message) return false;

    const easter = style === 'easter' || role === 'system';
    let roleClass = 'dm-normal';
    if (easter) roleClass = 'dm-easter';
    else if (role === 'spectator') roleClass = 'dm-spectator';
    else if (role === 'player') roleClass = 'dm-player';

    const item = document.createElement('div');
    item.className = ['dm-item', roleClass, isSelf ? 'dm-self' : ''].filter(Boolean).join(' ');

    const badge = (className, label) => {
      const el = document.createElement('span');
      el.className = className;
      el.textContent = label;
      item.insertBefore(el, item.firstChild);
    };
    if (role === 'player') badge('dm-badge dm-badge-player', '选手');
    if (role === 'spectator') badge('dm-badge dm-badge-spec', '观众');
    if (easter) badge('dm-badge dm-badge-easter', '彩蛋');

    let badgeCount = (role === 'player' ? 1 : 0) + (role === 'spectator' ? 1 : 0) + (easter ? 1 : 0);
    if (sender && style !== 'easter') {
      const senderEl = document.createElement('span');
      senderEl.className = 'dm-sender';
      senderEl.textContent = `${cleanString(sender, MAX_SENDER_CHARS)}: `;
      item.appendChild(senderEl);
    }
    const textEl = document.createElement('span');
    textEl.className = 'dm-text';
    textEl.textContent = message;
    item.appendChild(textEl);

    const units = visualUnits(message);
    const duration = clamp(6.5 + units * 0.075, 6.5, 8.5);
    const estimatedWidth = units * 10 + badgeCount * 46 + 22;
    const width = Math.max(240, Number(containerEl.clientWidth) || 390);
    const travel = width + estimatedWidth;
    const gapMs = duration * 1000 * (estimatedWidth + GAP_PX) / travel + 90;

    // 选取 laneReadyAt 最早（已空闲 <= now 优先）的轨道，并预留按文本长度估算的安全间隔。
    const now = nowMs();
    let lane = 0;
    for (let i = 1; i < trackCount; i++) {
      if (laneReadyAt[i] < laneReadyAt[lane]) lane = i;
    }
    const busy = Math.max(0, laneReadyAt[lane] - now);
    laneReadyAt[lane] = now + busy + gapMs;

    item.style.top = `${laneTopPct(lane).toFixed(2)}%`;
    item.style.setProperty('--dm-duration', `${duration.toFixed(2)}s`);

    if (activeItems.length >= activeLimit) removeEntry(activeItems[0]);

    const entry = { el: item, timer: null, onEnd: null };
    entry.onEnd = (evt) => {
      if (evt.target === item) removeEntry(entry);
    };
    item.addEventListener('animationend', entry.onEnd);
    entry.timer = setTimeout(() => removeEntry(entry), duration * 1000 + 900);
    activeItems.push(entry);
    containerEl.appendChild(item);
    return true;
  }

  function pushVirtualCrowd(kind, customTexts = []) {
    if (!enabled || !containerEl) return;
    const custom = Array.isArray(customTexts)
      ? customTexts.filter((t) => typeof t === 'string' && cleanString(t, MAX_TEXT_CHARS))
      : [];
    const pool = custom.length ? custom : (CROWD_CHEERS[kind] || CROWD_CHEERS.score);
    const count = pool.length > 1 && Math.random() < 0.55 ? 2 : 1;
    const picked = [];
    for (let i = 0; i < count; i++) {
      let choice = pool[(Math.random() * pool.length) | 0];
      if (pool.length > 1) {
        for (let guard = 0; guard < 4 && picked.includes(choice); guard++) {
          choice = pool[(Math.random() * pool.length) | 0];
        }
      }
      picked.push(choice);
    }

    picked.forEach((text, i) => {
      const delay = 120 + i * 190 + Math.floor(Math.random() * 170);
      const sender = CROWD_NAMES[(Math.random() * CROWD_NAMES.length) | 0];
      const timer = setTimeout(() => {
        pendingTimers.delete(timer);
        if (!enabled || !containerEl) return;
        push({ text, sender, role: 'spectator' });
      }, delay);
      pendingTimers.add(timer);
    });
  }

  return {
    setEnabled,
    isEnabled,
    push,
    pushVirtualCrowd,
    clear,
  };
}
