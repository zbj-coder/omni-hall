/* 极速黄昏 · 生涯赛事中心：10 车 / 10 赛道 / 5 阶难度 / 计时与同台竞技。 */
(function () {
  'use strict';
  if (window.__apexRaceUI) return;
  window.__apexRaceUI = true;

  const SAVE_KEY = 'apex-dusk';
  const SEEN_KEY = 'apex-race-hub-seen-v1';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (v) => String(v).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const fmtTime = (t) => {
    if (!Number.isFinite(t)) return '--:--';
    const m = Math.floor(t / 60), s = Math.floor(t % 60), c = Math.floor(t * 100 % 100);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
  };

  const defaultState = () => ({
    xp: 0,
    coins: 600,
    owned: [0],
    selected: 0,
    stats: { races: 0, wins: 0, timeTrials: 0 },
    best: {},
    lapBest: {},
    unlocks: {}
  });

  function mergeState(a, b) {
    const out = defaultState();
    a = a || {}; b = b || {};
    out.xp = Math.max(Number(a.xp) || 0, Number(b.xp) || 0);
    out.coins = Math.max(Number(a.coins) || 0, Number(b.coins) || 0);
    out.owned = Array.from(new Set([...(a.owned || [0]), ...(b.owned || [0])].map(Number).filter(Number.isInteger)));
    if (!out.owned.length) out.owned = [0];
    out.selected = clamp(Number(b.selected ?? a.selected ?? 0), 0, 9);
    out.stats = {
      races: Math.max(a.stats?.races || 0, b.stats?.races || 0),
      wins: Math.max(a.stats?.wins || 0, b.stats?.wins || 0),
      timeTrials: Math.max(a.stats?.timeTrials || 0, b.stats?.timeTrials || 0)
    };
    out.best = Object.assign({}, a.best || {}, b.best || {});
    out.lapBest = Object.assign({}, a.lapBest || {}, b.lapBest || {});
    out.unlocks = Object.assign({}, a.unlocks || {}, b.unlocks || {});
    return out;
  }

  let state = defaultState();
  let setup = { track: 0, mode: 'race', difficulty: 1, laps: 3 };
  let lastReward = null;
  let saveTimer = 0;

  async function loadState() {
    let local = null;
    try { local = JSON.parse(localStorage.getItem('qilu-save:apex-dusk') || 'null')?.data; } catch (_) {}
    if (window.QiluCloudSave) {
      const cloud = await window.QiluCloudSave.load(SAVE_KEY, null);
      state = mergeState(local, cloud);
    } else {
      state = mergeState(local);
    }
    persist(false);
  }

  function persist(cloud = true) {
    try {
      const payload = { data: state, version: 1, updatedAt: new Date().toISOString() };
      localStorage.setItem('qilu-save:apex-dusk', JSON.stringify(payload));
    } catch (_) {}
    if (cloud && window.QiluCloudSave) {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => window.QiluCloudSave.save(SAVE_KEY, state, 1), 500);
    }
  }

  function level() { return Math.floor(state.xp / 500) + 1; }

  function toast(text) {
    let el = $('#arToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'arToast';
      el.className = 'ar-toast';
      document.body.appendChild(el);
    }
    el.textContent = text;
    requestAnimationFrame(() => el.classList.add('show'));
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 1900);
  }

  function hashSeed(text) {
    let h = 2166136261;
    for (let i = 0; i < String(text).length; i++) {
      h ^= String(text).charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function previewRng(seed) {
    return function () {
      seed += 1831565813;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function trackPath(track, index, difficulty = 1) {
    const rng = previewRng(hashSeed(track.id || index));
    const density = (track.density || 1) * (0.86 + (difficulty - 1) * 0.17);
    const k = Math.max(5, Math.round((track.baseTurns || track.turns || 8) * density));
    const sectors = k * 2;
    const radii = [];
    for (let i = 0; i < sectors; i++) {
      const sharp = i % 2 === 0;
      radii.push(sharp ? 25 + rng() * 13 : 39 + rng() * 12 + track.complexity * 10);
    }
    let d = '';
    const samples = 144;
    for (let i = 0; i <= samples; i++) {
      const u = i / samples * Math.PI * 2;
      const sector = Math.min(sectors - 1, Math.floor(i / samples * sectors));
      const r = radii[sector];
      const x = 60 + r * Math.cos(u);
      const y = 32 + r * .52 * Math.sin(u);
      d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)} `;
    }
    return d + 'Z';
  }

  function trackBiomeLabel(track) {
    return ['黄昏都市', '海港大桥', '霓虹夜城', '金色海岸', '红岩峡谷', '暴雨隧道', '樱花山坡', '极光冰原', '蛇形山脊', '冠军赛场'][track.biome ?? track.theme] || '风格赛道';
  }

  function trackTurnCount(track, difficulty = 1) {
    const density = (track.density || 1) * (0.86 + (difficulty - 1) * 0.17);
    return Math.max(5, Math.round((track.baseTurns || track.turns || 8) * density));
  }

  function carCard(car, i) {
    const owned = state.owned.includes(i);
    const xpReady = state.xp >= car.unlockXP;
    const selected = state.selected === i;
    let action = '';
    if (selected) action = '<button class="ar-btn gold" disabled>已选择</button>';
    else if (owned) action = `<button class="ar-btn secondary" data-car-select="${i}">选择车辆</button>`;
    else {
      action = `
        <button class="ar-btn ${xpReady ? 'gold' : ''}" data-car-xp="${i}" ${xpReady ? '' : 'disabled'}>
          ${xpReady ? `经验解锁 · ${car.unlockXP} XP` : `需 ${car.unlockXP} XP`}
        </button>
        <button class="ar-btn secondary" data-car-buy="${i}" ${state.coins >= car.price ? '' : 'disabled'}>
          ${car.price} 金币购买
        </button>`;
    }
    return `
      <article class="ar-card ${selected ? 'selected' : ''} ${owned ? '' : 'locked'}">
        <div class="ar-rarity">${esc(car.rarity || '赛车')}</div>
        <div class="ar-car-art" style="--car:${car.css}"><i class="ar-wheel w1"></i><i class="ar-wheel w2"></i></div>
        <div class="ar-name">${esc(car.name)}</div>
        <div class="ar-en">${esc(car.en)}</div>
        <div class="ar-mini">
          <span>极速<b>${car.max}</b></span><span>加速<b>${car.accel}</b></span>
          <span>操控<b>${car.handling}</b></span><span>漂移<b>${car.drift}</b></span>
        </div>
        ${action}
      </article>`;
  }

  function trackCard(track, i) {
    const selected = setup.track === i;
    const bestKey = `${track.id}:${setup.mode}:d${setup.difficulty}:l${setup.laps}`;
    const best = state.best[bestKey];
    return `
      <button class="ar-track ${selected ? 'selected' : ''}" data-track="${i}">
        <div class="ar-map"><svg viewBox="0 0 120 64"><path d="${trackPath(track, i, setup.difficulty)}"></path></svg></div>
        <h4>${String(i + 1).padStart(2, '0')} · ${esc(track.name)}</h4>
        <p>${esc(track.desc)}</p>
        <div class="ar-track-meta">
          <span class="ar-tag">${track.length}m/圈</span>
          <span class="ar-tag">约 ${trackTurnCount(track, setup.difficulty)} 个弯角</span>
          <span class="ar-tag">${esc(trackBiomeLabel(track))}</span>
          ${best ? `<span class="ar-tag">最佳 ${fmtTime(best.time)}</span>` : ''}
        </div>
      </button>`;
  }

  function render() {
    const bridge = window.ApexBridge;
    const cars = bridge?.cars || [];
    const tracks = bridge?.tracks || [];
    $('#arXp').textContent = `${state.xp} XP · Lv.${level()}`;
    $('#arCoins').textContent = state.coins;
    $('#arCars').innerHTML = cars.map(carCard).join('');
    $('#arTracks').innerHTML = tracks.map(trackCard).join('');
    document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === setup.mode));
    document.querySelectorAll('[data-diff]').forEach(b => b.classList.toggle('on', Number(b.dataset.diff) === setup.difficulty));
    $('#arLaps').value = setup.laps;
    $('#arDiffDesc').textContent = [
      '新手：AI 较慢，弯道缓和，碰撞惩罚低。',
      '进阶：AI 开始施压，弯道密度提升。',
      '高手：接近正式比赛节奏，需要刹车点。',
      '专家：连续弯与 AI 对抗明显，碰撞损失更高。',
      '传奇：最高弯道密度与最强 AI，奖励加成最高。'
    ][setup.difficulty - 1];
  }

  function buyCar(i, byXp) {
    const car = window.ApexBridge.cars[i];
    if (!car || state.owned.includes(i)) return;
    if (byXp) {
      if (state.xp < car.unlockXP) return toast('经验还不足');
      state.unlocks[i] = { type: 'xp', at: new Date().toISOString() };
    } else {
      if (state.coins < car.price) return toast('金币不足');
      state.coins -= car.price;
      state.unlocks[i] = { type: 'coins', price: car.price, at: new Date().toISOString() };
    }
    state.owned.push(i);
    state.selected = i;
    persist();
    render();
    if (window.ApexBridge) window.ApexBridge.selectCar(i);
    toast(`已解锁并选择：${car.name}`);
  }

  function rewardFor(result) {
    const track = window.ApexBridge.tracks[setup.track];
    const diff = result.difficulty;
    const par = result.totalLength / (47 - diff * 2.1);
    const timeFactor = clamp(1.28 - result.time / par, 0.35, 1.22);
    const collisionFactor = clamp(1 - result.collisions * 0.035, 0.35, 1);
    const positionFactor = result.mode === 'race'
      ? [1.28, 1.08, .92, .76, .62, .52][clamp(result.position - 1, 0, 5)]
      : (timeFactor > .95 ? 1.18 : 1);
    const base = 70 + setup.track * 11 + diff * 24 + result.laps * 13;
    const xp = Math.round(base * timeFactor * collisionFactor * positionFactor);
    const coins = Math.round(xp * .72 + diff * 18 + (result.mode === 'race' && result.position === 1 ? 140 : 40));
    return { xp, coins, par, timeFactor, collisionFactor, positionFactor };
  }

  function showResult(result) {
    const reward = rewardFor(result);
    lastReward = reward;
    state.xp += reward.xp;
    state.coins += reward.coins;
    state.stats.races++;
    if (result.mode === 'race' && result.position === 1) state.stats.wins++;
    if (result.mode === 'time') state.stats.timeTrials++;
    const key = `${result.trackId}:${result.mode}:d${result.difficulty}:l${result.laps}`;
    const lapKey = `${result.trackId}:${result.mode}:d${result.difficulty}:lap`;
    const prev = state.best[key];
    const prevLap = state.lapBest[lapKey];
    const isBest = !prev || result.time < prev.time;
    const isLapBest = Number.isFinite(result.bestLap) && (!prevLap || result.bestLap < prevLap.time);
    if (isBest) {
      state.best[key] = {
        time: result.time,
        collisions: result.collisions,
        position: result.position,
        bestLap: result.bestLap || null,
        lapTimes: Array.isArray(result.lapTimes) ? result.lapTimes.slice(0, 25) : [],
        sectorTimes: Array.isArray(result.sectorTimes) ? result.sectorTimes.slice(0, 75) : [],
        at: new Date().toISOString()
      };
    }
    if (isLapBest) {
      state.lapBest[lapKey] = { time: result.bestLap, trackName: result.trackName, at: new Date().toISOString() };
      saveGhost(lapKey, result);
    }
    persist();

    const title = result.mode === 'time'
      ? (timeFactorMedal(result, reward))
      : (result.position === 1 ? '冠军！' : `第 ${result.position} 名`);
    $('#arResultTitle').textContent = title;
    $('#arResultTrack').textContent = `${result.trackName} · ${result.difficulty} 阶 · ${result.laps} 圈`;
    $('#arRTime').textContent = fmtTime(result.time);
    $('#arRLap').textContent = `${result.laps} 圈`;
    $('#arRCollision').textContent = `${result.collisions} 次`;
    $('#arRPos').textContent = result.mode === 'time' ? '计时' : `P${result.position}/${result.rivals + 1}`;
    $('#arRXp').textContent = `+${reward.xp} XP`;
    $('#arRCoin').textContent = `+${reward.coins}`;
    $('#arBest').textContent = isBest ? '新总用时纪录已保存到云端/本地' : (prev ? `最佳总用时 ${fmtTime(prev.time)}` : '');
    renderSplits(result, isLapBest, prevLap);
    $('#arResult').classList.add('open');
    render();
  }

  function saveGhost(lapKey, result) {
    if (!Array.isArray(result.ghostSamples) || result.ghostSamples.length < 10) return;
    try {
      localStorage.setItem(`qilu-apex-ghost:${lapKey}`, JSON.stringify({
        version: 1,
        lapTime: result.bestLap,
        samples: result.ghostSamples,
        at: new Date().toISOString()
      }));
    } catch (_) { /* 隐私模式或配额不足时仅保留云端计时元数据。 */ }
  }

  function renderSplits(result, isLapBest, prevLap) {
    const el = $('#arSplits');
    if (!el) return;
    const laps = Array.isArray(result.lapTimes) ? result.lapTimes : [];
    const sectors = Array.isArray(result.sectorTimes) ? result.sectorTimes : [];
    if (!laps.length) { el.innerHTML = ''; return; }
    const best = Math.min(...laps);
    const lapHtml = laps.map((t, i) => `
      <div class="ar-split-chip ${t === best ? 'best' : ''}">
        <span>L${i + 1}</span><b>${fmtTime(t)}</b>${t === best ? '<em>最快</em>' : ''}
      </div>`).join('');
    const sectorRows = [];
    for (let i = 0; i < laps.length; i++) {
      const ss = sectors.slice(i * 3, i * 3 + 3);
      if (ss.length) sectorRows.push(`<p><span>L${i + 1} 三段</span>${ss.map(fmtTime).join(' · ')}</p>`);
    }
    el.innerHTML = `
      <div class="ar-split-title">分段计时 ${isLapBest ? '<b>最快单圈新纪录</b>' : (prevLap ? `<span>单圈最佳 ${fmtTime(prevLap.time)}</span>` : '')}</div>
      <div class="ar-lap-times">${lapHtml}</div>
      <div class="ar-sector-times">${sectorRows.join('')}</div>`;
  }

  function timeFactorMedal(result, reward) {
    if (reward.timeFactor > 1.08) return '金牌计时';
    if (reward.timeFactor > .82) return '银牌计时';
    if (reward.timeFactor > .58) return '铜牌计时';
    return '完成赛道';
  }

  function startRace() {
    const bridge = window.ApexBridge;
    if (!bridge) return toast('3D 引擎尚未就绪，请稍候');
    if (!state.owned.includes(state.selected)) state.selected = 0;
    const track = bridge.tracks[setup.track];
    $('#arHub').classList.remove('open');
    $('#arFab').style.display = 'none';
    $('#arResult').classList.remove('open');
    $('#arRaceHud').classList.add('show');
    bridge.start(state.selected, {
      track,
      mode: setup.mode,
      difficulty: setup.difficulty,
      laps: setup.laps,
      rivals: 5
    });
  }

  function backToHub() {
    $('#arResult').classList.remove('open');
    $('#arRaceHud').classList.remove('show');
    $('#arHub').classList.add('open');
    $('#arFab').style.display = '';
    try { window.ApexBridge?.exit(); } catch (_) {}
    render();
  }

  function buildDOM() {
    const fab = document.createElement('button');
    fab.id = 'arFab';
    fab.textContent = '🏁 赛事中心';
    document.body.appendChild(fab);

    const hub = document.createElement('section');
    hub.id = 'arHub';
    hub.innerHTML = `
      <div class="ar-wrap">
        <div class="ar-top">
          <div>
            <div class="ar-kicker">APEX DUSK CAREER</div>
            <h2 class="ar-title">极速黄昏 · 生涯赛</h2>
            <p class="ar-sub">10 辆赛车、10 条风格赛道、5 阶弯道难度。完成计时赛或同台竞技，按用时、碰撞和名次获得经验与金币。</p>
          </div>
          <div class="ar-wallet">
            <span class="ar-pill">等级<b id="arXp">Lv.1</b></span>
            <span class="ar-pill">金币<b id="arCoins">0</b></span>
            <button class="ar-close" id="arClose">返回驾驶</button>
          </div>
        </div>

        <div class="ar-grid-title"><h3>选择车辆</h3><span>经验解锁或金币购买；进度登录后自动云同步</span></div>
        <div class="ar-cars" id="arCars"></div>

        <div class="ar-grid-title"><h3>选择赛道</h3><span>难度越高，弯道越多、AI 越强、奖励系数越高</span></div>
        <div class="ar-tracks" id="arTracks"></div>

        <div class="ar-setup">
          <div class="ar-field">
            <label>比赛模式</label>
            <div class="ar-seg">
              <button data-mode="race">同台竞技</button>
              <button data-mode="time">计时赛</button>
            </div>
          </div>
          <div class="ar-field">
            <label>难度阶数</label>
            <div class="ar-seg">
              ${[1,2,3,4,5].map(d => `<button data-diff="${d}">${d}阶</button>`).join('')}
            </div>
          </div>
          <div class="ar-field">
            <label for="arLaps">圈数（1–25）</label>
            <input id="arLaps" class="ar-laps" type="number" min="1" max="25" value="3">
          </div>
          <button class="ar-start" id="arStart">开始比赛</button>
        </div>
        <p class="ar-sub" id="arDiffDesc" style="margin-top:12px"></p>
        <div class="ar-free"><button id="arFree">不参加赛事，进入自由巡航</button></div>
      </div>`;
    document.body.appendChild(hub);

    const hud = document.createElement('div');
    hud.id = 'arRaceHud';
    hud.innerHTML = `
      <div class="ar-hud-box"><div class="ar-hud-label">LAP</div><div class="ar-hud-val" id="arHLap">1/3</div></div>
      <div class="ar-hud-box"><div class="ar-hud-label">TIME</div><div class="ar-hud-val" id="arHTime">00:00</div></div>
      <div class="ar-hud-box"><div class="ar-hud-label">POS</div><div class="ar-hud-val" id="arHPos">P1</div></div>
      <div class="ar-hud-box"><div class="ar-hud-label">HITS</div><div class="ar-hud-val" id="arHHits">0</div></div>
      <div class="ar-hud-box ar-hud-split"><div class="ar-hud-label">LAST / BEST LAP</div><div class="ar-hud-val" id="arHSplit">-- / --</div></div>`;
    document.body.appendChild(hud);

    const result = document.createElement('section');
    result.id = 'arResult';
    result.innerHTML = `
      <div class="ar-result-card">
        <div class="ar-kicker">RACE RESULT</div>
        <h2 id="arResultTitle">完成</h2>
        <p class="ar-sub" id="arResultTrack"></p>
        <div class="ar-result-grid">
          <div class="ar-result-stat"><span>总用时</span><b id="arRTime">--</b></div>
          <div class="ar-result-stat"><span>圈数</span><b id="arRLap">--</b></div>
          <div class="ar-result-stat"><span>碰撞</span><b id="arRCollision">0</b></div>
          <div class="ar-result-stat"><span>名次</span><b id="arRPos">--</b></div>
        </div>
        <div class="ar-splits" id="arSplits"></div>
        <div class="ar-reward">
          <div class="ar-xp" id="arRXp">+0 XP</div>
          <div class="ar-coin" id="arRCoin">+0 金币</div>
        </div>
        <p class="ar-sub" id="arBest" style="margin:-6px 0 16px"></p>
        <div class="ar-result-actions">
          <button class="ar-btn" id="arRetry">再来一次</button>
          <button class="ar-btn secondary" id="arChange">更换赛道/车辆</button>
          <button class="ar-btn gold" id="arHubBtn">返回赛事中心</button>
        </div>
      </div>`;
    document.body.appendChild(result);

    fab.addEventListener('click', () => { hub.classList.add('open'); render(); });
    $('#arClose').addEventListener('click', () => hub.classList.remove('open'));
    $('#arStart').addEventListener('click', startRace);
    $('#arFree').addEventListener('click', () => {
      hub.classList.remove('open');
      window.ApexBridge?.exit();
      window.ApexBridge?.start(state.selected);
    });
    hub.addEventListener('click', (e) => {
      const carSel = e.target.closest('[data-car-select]');
      const carXp = e.target.closest('[data-car-xp]');
      const carBuy = e.target.closest('[data-car-buy]');
      const track = e.target.closest('[data-track]');
      const mode = e.target.closest('[data-mode]');
      const diff = e.target.closest('[data-diff]');
      if (carSel) {
        state.selected = Number(carSel.dataset.carSelect); persist(); render();
        window.ApexBridge?.selectCar(state.selected);
      }
      if (carXp) buyCar(Number(carXp.dataset.carXp), true);
      if (carBuy) buyCar(Number(carBuy.dataset.carBuy), false);
      if (track) { setup.track = Number(track.dataset.track); render(); }
      if (mode) { setup.mode = mode.dataset.mode; render(); }
      if (diff) { setup.difficulty = Number(diff.dataset.diff); render(); }
    });
    $('#arLaps').addEventListener('change', (e) => {
      setup.laps = clamp(Number(e.target.value) || 1, 1, 25);
      e.target.value = setup.laps;
      render();
    });
    $('#arRetry').addEventListener('click', () => {
      result.classList.remove('open');
      $('#arRaceHud').classList.add('show');
      window.ApexBridge?.restart();
    });
    $('#arChange').addEventListener('click', backToHub);
    $('#arHubBtn').addEventListener('click', backToHub);

    window.__apexRaceFinish = showResult;
    requestAnimationFrame(hudLoop);
  }

  function hudLoop() {
    const bridge = window.ApexBridge;
    const hud = $('#arRaceHud');
    if (bridge && hud) {
      const s = bridge.getState();
      if (s && s.mode !== 'free' && !$('#arResult').classList.contains('open')) {
        hud.classList.add('show');
        $('#arHLap').textContent = `${s.lap}/${s.laps}`;
        $('#arHTime').textContent = fmtTime(s.time);
        $('#arHPos').textContent = s.mode === 'time' ? '计时' : `P${s.position}`;
        $('#arHHits').textContent = s.collisions;
        const splitEl = $('#arHSplit');
        if (splitEl) splitEl.textContent = `${s.lastLap ? fmtTime(s.lastLap) : '--'} / ${s.bestLap ? fmtTime(s.bestLap) : '--'}`;
      } else if ($('#arResult').classList.contains('open')) {
        hud.classList.remove('show');
      }
    }
    requestAnimationFrame(hudLoop);
  }

  async function boot() {
    if (!document.body) { window.addEventListener('DOMContentLoaded', boot, { once: true }); return; }
    await loadState();
    buildDOM();
    render();
    if (!localStorage.getItem(SEEN_KEY)) {
      localStorage.setItem(SEEN_KEY, '1');
      $('#arHub').classList.add('open');
    }
  }
  boot();
})();
