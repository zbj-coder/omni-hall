/* 霓虹小队交锋：原创俯视角 AI 小队对战、枪械经济、排位与皮肤宝箱。 */
(function () {
  'use strict';
  const SAVE_KEY = 'squad-ops';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const FpsCore = window.QiluFpsCore || null;
  const PITCH_LIMIT = FpsCore ? FpsCore.PITCH_LIMIT : 1.18;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  const WEAPONS = [
    { id: 'pistol', name: '训练手枪', type: '副武器', xp: 0, price: 0, dmg: 25, rate: .27, mag: 12, reload: .85, spread: .035, range: 520, pellets: 1, speed: 760 },
    { id: 'smg', name: '蜂刺冲锋枪', type: '冲锋枪', xp: 120, price: 650, dmg: 17, rate: .075, mag: 32, reload: 1.25, spread: .085, range: 470, pellets: 1 },
    { id: 'rifle', name: '脉冲突击步枪', type: '步枪', xp: 320, price: 1500, dmg: 24, rate: .105, mag: 30, reload: 1.45, spread: .045, range: 680, pellets: 1 },
    { id: 'shotgun', name: '裂隙霰弹枪', type: '霰弹', xp: 620, price: 2400, dmg: 12, rate: .72, mag: 7, reload: 1.75, spread: .19, range: 330, pellets: 7 },
    { id: 'dmr', name: '长弓精确步枪', type: '精确射手', xp: 950, price: 3400, dmg: 52, rate: .34, mag: 12, reload: 1.55, spread: .012, range: 850, pellets: 1 },
    { id: 'lmg', name: '堡垒轻机枪', type: '机枪', xp: 1350, price: 4800, dmg: 22, rate: .085, mag: 80, reload: 2.35, spread: .07, range: 650, pellets: 1 },
    { id: 'sniper', name: '彗星狙击枪', type: '狙击', xp: 1850, price: 6800, dmg: 92, rate: 1.05, mag: 5, reload: 2.05, spread: .003, range: 1050, pellets: 1 },
    { id: 'revolver', name: '雷霆左轮', type: '重型手枪', xp: 2400, price: 8200, dmg: 68, rate: .52, mag: 6, reload: 1.65, spread: .025, range: 650, pellets: 1 },
    { id: 'carbine', name: '星尘卡宾', type: '能量步枪', xp: 3200, price: 11000, dmg: 31, rate: .095, mag: 36, reload: 1.4, spread: .035, range: 760, pellets: 1 },
    { id: 'cannon', name: '黄昏主炮', type: '传说重武器', xp: 4300, price: 15000, dmg: 74, rate: .48, mag: 10, reload: 2.2, spread: .055, range: 820, pellets: 2 }
  ];
  const SIGHT_BY_WEAPON = {
    pistol: 'reddot', revolver: 'reddot', smg: 'holo', rifle: 'holo', carbine: 'holo',
    shotgun: 'reddot', dmr: 'scope', lmg: 'holo', sniper: 'precision', cannon: 'scope'
  };
  WEAPONS.forEach((w) => {
    w.art = `/assets/squad-ops/portraits/${w.id}.webp`;
    w.model = w.id;
    w.sight = SIGHT_BY_WEAPON[w.id] || 'reddot';
  });

  const SKINS = [
    { id: 'default', name: '霓虹蓝', rarity: '普通', color: '#55d7ff' },
    { id: 'crimson', name: '赤红协议', rarity: '普通', color: '#ff5d7a' },
    { id: 'mint', name: '薄荷突袭', rarity: '稀有', color: '#6dffb0' },
    { id: 'violet', name: '紫电幻影', rarity: '稀有', color: '#9b7cff' },
    { id: 'gold', name: '黄金黄昏', rarity: '史诗', color: '#ffd166' },
    { id: 'arctic', name: '极地白蓝', rarity: '史诗', color: '#dff8ff' },
    { id: 'dragon', name: '龙焰涂装', rarity: '传说', color: '#ff8a3d' },
    { id: 'void', name: '虚空星辉', rarity: '传说', color: '#e3b8ff' }
  ];
  const MODES = [
    { id: 'ffa', name: '10 人个人战', desc: '所有人各自为战，先达 25 杀', total: 10, target: 25, team: false },
    { id: 'team5', name: '5v5 同台竞技', desc: '玩家 +4 AI 对阵 5 AI，目标 30 杀', total: 10, target: 30, team: true, size: 5 },
    { id: 'duel', name: '1v1 单挑', desc: '一局定胜负，先达 5 杀', total: 2, target: 5, team: true, size: 1 },
    { id: 'team3', name: '3v3 小队战', desc: '三人战术小队，目标 15 杀', total: 6, target: 15, team: true, size: 3 },
    { id: 'knife', name: '拼刀模式', desc: '仅近战，6 人混战，目标 15 杀', total: 6, target: 15, team: false, knife: true },
    { id: 'survival', name: '霓虹生存', desc: '单人抵御不断增强的机器人波次，击杀有概率回复生命', total: 1, pve: true, survival: true },
    { id: 'range', name: '60 秒靶场', desc: '固定靶位练枪，统计击杀、命中率和分数', total: 1, pve: true, range: true }
  ];
  const MAPS = [
    { name: '霓虹停车场', desc: '矩形掩体与中央通道', blocks: [[420,245,160,130],[210,120,120,42],[670,455,130,42],[180,455,110,70],[710,110,110,70]] },
    { name: '雨夜集装箱', desc: '狭长箱阵，适合步枪', blocks: [[300,90,70,210],[630,320,70,210],[455,250,90,120],[120,330,150,55],[730,210,150,55]] },
    { name: '中央交叉路口', desc: '四面绕柱，近距离交火', blocks: [[455,120,90,90],[455,410,90,90],[250,265,90,90],[660,265,90,90],[455,265,90,90]] },
    { name: '旧城区巷道', desc: '非对称拐角与长枪线', blocks: [[180,170,210,55],[610,170,210,55],[330,390,55,150],[620,300,55,170],[470,250,120,55]] },
    { name: '屋顶停机坪', desc: '开阔地与小型掩体', blocks: [[470,285,60,60],[250,180,100,45],[650,180,100,45],[250,420,100,45],[650,420,100,45]] },
    { name: '地铁维修站', desc: '长条障碍，适合机枪压制', blocks: [[170,180,260,48],[570,180,260,48],[170,392,260,48],[570,392,260,48],[470,285,60,70]] },
    { name: '黄昏货运码头', desc: '错落货箱，近战与狙击并存', blocks: [[120,110,130,80],[330,210,130,80],[560,110,130,80],[760,250,120,90],[210,430,150,70],[560,430,150,70]] }
  ];
  const BOT_NAMES = ['夜枭','脉冲','灰鲨','Luna','K-07','北冕','赤狐','回声','钛狼','星砂','乌鸦','白噪'];

  const DEFAULT_SETTINGS = {
    sensitivity: 1,
    adsSensitivity: .65,
    fov: 70,
    crossColor: '#d2f5ff',
    crossSize: 1,
    crossStyle: 'cross',
    tracers: true
  };
  const defaultState = () => ({
    xp: 0, coins: 1200, rp: 1000, wins: 0, losses: 0, kills: 0,
    owned: ['pistol'], selected: 'pistol', skins: ['default'], skin: 'default',
    survivalBestWave: 0, rangeBestScore: 0, rangeBestAccuracy: 0,
    settings: { ...DEFAULT_SETTINGS }, history: []
  });
  let save = defaultState();
  let selectedMode = 'team5', selectedMap = 0, difficulty = 3;
  let toastTimer;

  function toast(msg) {
    const el = $('#toast'); el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }
  function rankTier(rp) {
    if (rp >= 2600) return '战神';
    if (rp >= 2200) return '大师';
    if (rp >= 1800) return '钻石';
    if (rp >= 1500) return '铂金';
    if (rp >= 1300) return '黄金';
    if (rp >= 1150) return '白银';
    return '青铜';
  }
  function persist() {
    try { localStorage.setItem('qilu-save:squad-ops', JSON.stringify({ data: save, updatedAt: new Date().toISOString() })); } catch (_) {}
    if (window.QiluCloudSave) QiluCloudSave.save(SAVE_KEY, save, 1);
  }

  function applySettings() {
    const s = { ...DEFAULT_SETTINGS, ...(save.settings || {}) };
    save.settings = s;
    const cross = $('#fpsCrosshair');
    if (cross) {
      cross.style.setProperty('--cross-color', s.crossColor);
      cross.style.setProperty('--cross-scale', String(s.crossSize));
      cross.dataset.style = s.crossStyle;
    }
    const map = {
      setSens: [s.sensitivity, v => `${Number(v).toFixed(2)}×`],
      setAdsSens: [s.adsSensitivity, v => `${Number(v).toFixed(2)}×`],
      setFov: [s.fov, v => `${Math.round(v)}°`],
      setCrossColor: [s.crossColor, v => v],
      setCrossSize: [s.crossSize, v => `${Number(v).toFixed(2)}×`],
      setCrossStyle: [s.crossStyle, v => ({ cross: '十字', dot: '圆点', circle: '圆环' }[v] || v)]
    };
    for (const [id, [value, format]] of Object.entries(map)) {
      const input = $(`#${id}`);
      const label = $(`#${id}Val`);
      if (input) input.value = value;
      if (label) label.textContent = format(value);
    }
    const tracers = $('#setTracers');
    if (tracers) tracers.checked = !!s.tracers;
  }

  function bindSettings() {
    const open = () => { applySettings(); $('#settingsLayer').classList.remove('hidden'); };
    $('#settingsBtn')?.addEventListener('click', open);
    $('#pauseSettingsBtn')?.addEventListener('click', open);
    $('#closeSettingsBtn')?.addEventListener('click', () => $('#settingsLayer').classList.add('hidden'));
    $('#settingsDoneBtn')?.addEventListener('click', () => $('#settingsLayer').classList.add('hidden'));
    $('#resetSettingsBtn')?.addEventListener('click', () => {
      save.settings = { ...DEFAULT_SETTINGS };
      applySettings(); persist(); toast('已恢复默认设置');
    });
    const bind = (id, key, isCheckbox = false) => {
      $(`#${id}`)?.addEventListener('input', (e) => {
        const el = e.target;
        let value = isCheckbox ? el.checked : el.value;
        if (['sensitivity', 'adsSensitivity', 'fov', 'crossSize'].includes(key)) value = Number(value);
        save.settings[key] = value;
        applySettings(); persist();
      });
    };
    bind('setSens', 'sensitivity');
    bind('setAdsSens', 'adsSensitivity');
    bind('setFov', 'fov');
    bind('setCrossColor', 'crossColor');
    bind('setCrossSize', 'crossSize');
    bind('setCrossStyle', 'crossStyle');
    bind('setTracers', 'tracers', true);
  }

  function render() {
    $('#xpVal').textContent = save.xp;
    $('#coinVal').textContent = save.coins;
    $('#rankVal').textContent = save.rp;
    $('#rankTier').textContent = rankTier(save.rp);
    $('#rankPoints').textContent = `${save.rp} RP`;
    $('#rankRecord').textContent = `${save.wins} 胜 ${save.losses} 负`;

    $('#weaponGrid').innerHTML = WEAPONS.map(w => {
      const owned = save.owned.includes(w.id);
      const canXp = save.xp >= w.xp;
      return `<button class="weapon-card ${save.selected === w.id ? 'selected' : ''} ${owned ? '' : 'locked'}" data-weapon="${w.id}">
        <span class="wtype">${w.type}</span>
        <img class="weapon-art" src="${w.art}" alt="${w.name}立绘" loading="lazy">
        <b>${w.name}</b>
        <small>伤害 ${w.dmg}${w.pellets > 1 ? `×${w.pellets}` : ''} · 弹匣 ${w.mag} · 射速 ${(60 / w.rate).toFixed(0)}/分</small>
        <div class="${owned ? 'use' : 'price'}">${owned ? (save.selected === w.id ? '已装备' : '点击装备') : (canXp ? `${w.price} 金币购买` : `${w.xp} 经验 / ${w.price} 金币`)}</div>
      </button>`;
    }).join('');
    $$('[data-weapon]').forEach(btn => btn.addEventListener('click', () => {
      const w = WEAPONS.find(x => x.id === btn.dataset.weapon);
      if (save.owned.includes(w.id)) { save.selected = w.id; persist(); render(); return; }
      if (save.xp < w.xp) return toast(`经验不足：需要 ${w.xp} XP`);
      if (save.coins < w.price) return toast(`金币不足：需要 ${w.price}`);
      save.coins -= w.price; save.owned.push(w.id); save.selected = w.id; persist(); render(); toast(`已解锁并装备 ${w.name}`);
    }));

    $('#modeGrid').innerHTML = MODES.map(m => {
      let best = '';
      if (m.survival && save.survivalBestWave) best = ` · 最佳第 ${save.survivalBestWave} 波`;
      if (m.range) {
        const parts = [];
        if (save.rangeBestScore) parts.push(`最高分 ${save.rangeBestScore}`);
        if (save.rangeBestAccuracy) parts.push(`最佳命中率 ${save.rangeBestAccuracy}%`);
        if (parts.length) best = ` · ${parts.join(' · ')}`;
      }
      return `<button class="chip ${selectedMode === m.id ? 'on' : ''}" data-mode="${m.id}">${m.name}<small>${m.desc}${best}</small></button>`;
    }).join('');
    $$('[data-mode]').forEach(b => b.onclick = () => { selectedMode = b.dataset.mode; render(); });
    $('#mapGrid').innerHTML = MAPS.map((m, i) => `<button class="map-card ${selectedMap === i ? 'on' : ''}" data-map="${i}">${i + 1}. ${m.name}<small>${m.desc}</small></button>`).join('');
    $$('[data-map]').forEach(b => b.onclick = () => { selectedMap = Number(b.dataset.map); render(); });
    $('#difficulty').value = difficulty;
    $('#diffLabel').textContent = `AI 难度 · ${difficulty} 阶`;

    $('#skinSelect').innerHTML = SKINS.map(s => `<option value="${s.id}" ${save.skin === s.id ? 'selected' : ''}>${s.name} · ${s.rarity}</option>`).join('');
    $('#skinSelect').onchange = (e) => {
      if (!save.skins.includes(e.target.value)) return;
      save.skin = e.target.value; persist(); render();
    };
    $('#skinGrid').innerHTML = SKINS.map(s => `<div class="skin ${save.skin === s.id ? 'on' : ''}" data-skin="${s.id}">
      <i style="background:linear-gradient(120deg,${s.color},#111827)"></i><b>${s.name}</b><small>${s.rarity}${save.skins.includes(s.id) ? ' · 已拥有' : ''}</small></div>`).join('');
    $$('[data-skin]').forEach(el => el.onclick = () => {
      const id = el.dataset.skin;
      if (!save.skins.includes(id)) return toast('通过皮肤宝箱解锁该涂装');
      save.skin = id; persist(); render();
    });
    $('#historyList').innerHTML = save.history.length ? save.history.slice(0, 10).map(h =>
      `<div class="history-row ${h.win ? 'win' : 'lose'}"><b>${h.win ? '胜利' : '失败'} · ${h.mode}</b><span>${h.kills}杀 · ${h.rp >= 0 ? '+' : ''}${h.rp} RP</span></div>`).join('')
      : '<p class="muted">还没有对局记录。完成第一场 AI 战斗后会显示在这里。</p>';
  }

  $('#crateBtn').onclick = () => {
    if (save.coins < 600) return toast('金币不足，宝箱需要 600');
    save.coins -= 600;
    const pool = SKINS.filter(s => !save.skins.includes(s.id));
    const rarityRoll = Math.random();
    const rarity = rarityRoll > .94 ? '传说' : rarityRoll > .78 ? '史诗' : rarityRoll > .48 ? '稀有' : '普通';
    let candidates = pool.filter(s => s.rarity === rarity);
    if (!candidates.length) candidates = pool.length ? pool : SKINS;
    const got = candidates[Math.floor(Math.random() * candidates.length)];
    if (save.skins.includes(got.id)) {
      save.coins += 250; toast(`重复涂装折算 250 金币：${got.name}`);
    } else {
      save.skins.push(got.id); save.skin = got.id; toast(`获得 ${got.rarity} 涂装：${got.name}`);
    }
    persist(); render();
  };

  /* ---------------- 战斗引擎 ---------------- */
  const canvas = $('#gameCanvas');
  const W = 1000, H = 620;
  const keys = {}, mouse = { x: 500, y: 300, down: false };
  const touchInput = { mx: 0, my: 0, aimX: 0, aimY: 0, fire: false };
  let lastAnalogAimAt = 0;
  let lastMouseLookAt = 0;
  const ads = { active: false };
  const gamepadPrev = { fire: false, reload: false, switchWeapon: false, ads: false };
  let lockErrorAt = 0;
  let game = null, raf = 0, lastT = 0, frameDt = .016, frameAccumulator = 0;
  const FIXED_STEP = 1 / 60, MAX_FRAME_DELTA = .1, MAX_STEPS_PER_FRAME = 5;

  const Sfx = {
    ctx: null,
    ensure() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx?.state === 'suspended') this.ctx.resume().catch(() => {});
      return this.ctx;
    },
    tone(freq = 440, dur = .08, type = 'square', vol = .035, slide = 0) {
      const ctx = this.ensure(); if (!ctx) return;
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = type; osc.frequency.setValueAtTime(freq, ctx.currentTime);
      if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), ctx.currentTime + dur);
      gain.gain.setValueAtTime(vol, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(.0001, ctx.currentTime + dur);
      osc.connect(gain).connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + dur);
    },
    shot(w) { this.tone(w?.id === 'shotgun' || w?.id === 'cannon' ? 95 : 150, .07, 'sawtooth', .028, -70); },
    hit(kill) { this.tone(kill ? 720 : 520, kill ? .11 : .045, 'triangle', .04, kill ? 260 : 90); },
    hurt() { this.tone(110, .12, 'sawtooth', .035, -45); },
    reload() { this.tone(260, .05, 'square', .018, 80); setTimeout(() => this.tone(360, .05, 'square', .016, 60), 130); },
    wave() { this.tone(330, .12, 'triangle', .035, 180); setTimeout(() => this.tone(494, .16, 'triangle', .03, 120), 110); }
  };

  function spawnPoints(team) {
    const left = [{ x: 54, y: 110 }, { x: 54, y: 230 }, { x: 54, y: 350 }, { x: 54, y: 470 }, { x: 90, y: 560 }];
    const right = [{ x: 946, y: 110 }, { x: 946, y: 230 }, { x: 946, y: 350 }, { x: 946, y: 470 }, { x: 910, y: 560 }];
    return team === 'red' ? right : left;
  }

  function ownedWeapons() {
    return save.owned.map(id => WEAPONS.find(w => w.id === id)).filter(Boolean);
  }
  function buildWeaponSlots() {
    const box = $('#weaponSlots');
    if (!box || !game) return;
    if (game.mode.knife) { box.innerHTML = ''; return; }
    const list = ownedWeapons();
    box.innerHTML = list.map((w, i) => `<button type="button" class="slot ${w.id === game.entities[0]?.weapon.id ? 'on' : ''}" data-switch="${w.id}" title="${w.name}">${i + 1}</button>`).join('');
    box.querySelectorAll('[data-switch]').forEach(btn => btn.addEventListener('click', () => switchWeapon(btn.dataset.switch)));
  }
  function updateWeaponSlots() {
    if (!game) return;
    const current = game.entities[0]?.weapon.id;
    document.querySelectorAll('#weaponSlots [data-switch]').forEach(btn => btn.classList.toggle('on', btn.dataset.switch === current));
  }
  function switchWeapon(id) {
    const p = game?.entities[0];
    if (!p || game.paused || game.ended || game.mode.knife || p.respawn > 0) return;
    const w = WEAPONS.find(x => x.id === id && save.owned.includes(x.id));
    if (!w || p.weapon.id === id) return;
    p.weapon = w; p.mag = w.mag; p.reload = 0; p.fireCd = .22;
    Sfx.reload(); updateWeaponSlots(); updateHud();
  }

  function spawnRangeTargets() {
    const spots = [
      [150, 150], [300, 120], [500, 150], [700, 120], [850, 180],
      [170, 470], [360, 500], [560, 470], [760, 500], [870, 430]
    ];
    spots.forEach(([x, y], i) => {
      const target = makeEntity({ id: 900 + i, name: `靶标 ${i + 1}`, team: 'red', x, y, weapon: 'pistol' });
      target.dummy = true; target.hp = 80; target.armor = 0; target.respawn = 0;
      game.entities.push(target);
    });
  }
  function startSurvivalWave() {
    game.wave += 1;
    game.toSpawn = Math.min(3 + game.wave * 2, 18);
    game.spawnT = .35;
    addFeed(`第 ${game.wave} 波来袭`, '#ffd166');
    Sfx.wave();
  }
  function spawnWaveEnemy() {
    const wave = game.wave;
    const roll = Math.random();
    const kind = wave >= 3 && roll < .16 ? 'heavy' : wave >= 2 && roll < .42 ? 'charger' : 'grunt';
    const pts = spawnPoints('red');
    const pt = pts[Math.floor(Math.random() * pts.length)];
    const wid = kind === 'heavy'
      ? (wave >= 5 ? 'lmg' : 'shotgun')
      : kind === 'charger' ? 'smg'
      : ['smg', 'rifle', 'carbine', 'shotgun'][Math.min(3, Math.floor(rand(0, 1 + difficulty)))];
    const e = makeEntity({
      id: 1000 + game.wave * 30 + game.toSpawn,
      name: `${kind === 'heavy' ? '重装' : kind === 'charger' ? '冲锋' : '游荡'} ${game.wave}-${game.toSpawn}`,
      team: 'red', x: pt.x + rand(-18, 18), y: pt.y + rand(-24, 24), weapon: wid, kind,
      speedMul: kind === 'charger' ? 1.28 : kind === 'heavy' ? .72 : 1,
      damageMul: 1 + difficulty * .06 + wave * .025
    });
    if (kind === 'heavy') { e.hp = 175 + wave * 12; e.armor = 110; }
    else if (kind === 'charger') { e.hp = 72 + wave * 5; e.armor = 15; }
    else { e.hp = 92 + wave * 7; e.armor = 35 + wave * 3; }
    e.mag = e.weapon.mag;
    game.entities.push(e);
  }
  function updatePve(dt) {
    if (game.mode.survival) {
      if (game.endTimer > 0) {
        game.endTimer -= dt;
        if (game.endTimer <= 0) finish(false, { survivalEnd: true });
        return;
      }
      if (game.toSpawn > 0) {
        game.spawnT -= dt;
        if (game.spawnT <= 0) {
          spawnWaveEnemy(); game.toSpawn--;
          game.spawnT = clamp(1.05 - game.wave * .045, .38, 1.05);
        }
      } else {
        const alive = game.entities.some(e => !e.isPlayer && !e.remove && e.hp > 0 && e.team === 'red' && e.respawn <= 0);
        if (!alive) {
          game.waveBreak -= dt;
          if (game.waveBreak <= 0) { game.waveBreak = 3.2; startSurvivalWave(); }
        }
      }
    }
  }

  function makeEntity(opts) {
    const weapon = WEAPONS.find(w => w.id === opts.weapon) || WEAPONS[2];
    return {
      id: opts.id, name: opts.name, team: opts.team, isPlayer: !!opts.isPlayer,
      x: opts.x, y: opts.y, r: 12, moveRadius: 11, hitRadius: 14, hp: 100, armor: 50, angle: 0, pitch: 0, weapon,
      mag: weapon.mag, reload: 0, fireCd: 0, kills: 0, deaths: 0, respawn: 0,
      ai: opts.ai || null, strafe: Math.random() < .5 ? 1 : -1, think: rand(.1, .6),
      hitFlash: 0, muzzle: 0, kind: opts.kind || 'grunt', dummy: !!opts.dummy,
      speedMul: opts.speedMul || 1, damageMul: opts.damageMul || 1
    };
  }
  function startMatch() {
    const mode = MODES.find(m => m.id === selectedMode);
    const map = MAPS[selectedMap];
    const entities = [];
    let id = 0;
    const playerWeapon = mode.knife ? WEAPONS[0] : WEAPONS.find(w => w.id === save.selected);
    const p = makeEntity({ id: id++, name: '你', team: mode.team ? 'blue' : 'ffa', x: 54, y: 310, isPlayer: true, weapon: playerWeapon.id });
    entities.push(p);

    if (!mode.pve) {
      const botWeapons = mode.knife ? ['pistol'] : ['smg', 'rifle', 'shotgun', 'dmr', 'lmg'];
      for (let i = 1; i < mode.total; i++) {
        let team = 'ffa';
        if (mode.team) {
          const blueCount = entities.filter(e => e.team === 'blue').length;
          team = blueCount < mode.size ? 'blue' : 'red';
        }
        const pts = spawnPoints(team);
        const pt = pts[i % pts.length];
        const wid = mode.knife ? 'pistol' : botWeapons[Math.min(botWeapons.length - 1, Math.floor(rand(0, 2 + difficulty)))];
        entities.push(makeEntity({ id: id++, name: BOT_NAMES[(i + selectedMap) % BOT_NAMES.length], team, x: pt.x + rand(-12, 12), y: pt.y + rand(-18, 18), weapon: wid, ai: { reaction: rand(.18, .5) } }));
      }
    }
    game = {
      mode, map, entities, tracers: [], feed: [], blueKills: 0, redKills: 0, playerKills: 0,
      time: mode.range ? 60 : (mode.survival ? Infinity : 300),
      ended: false, paused: false, last: performance.now(),
      shots: 0, hits: 0, hitShots: 0, score: 0, wave: 0, toSpawn: 0, spawnT: 0, waveBreak: 1.4, endTimer: 0
    };
    if (mode.range) spawnRangeTargets(id);
    if (mode.survival) { game.waveBreak = 1.2; addFeed('生存训练：清空一波后会自动增援', '#8df3ff'); }
    $('#lobby').classList.add('hidden'); $('#battle').classList.remove('hidden');
    document.body.classList.add('battle-immersive');
    $('#resultLayer').classList.add('hidden'); $('#pauseLayer').classList.add('hidden');
    $('#objective').textContent = mode.survival ? '波次 1 · 活下去' : mode.range ? '60 秒靶场' : `目标 ${mode.target} 杀`;
    $('#adsLayer').classList.add('hidden');
    buildWeaponSlots();
    cancelAnimationFrame(raf); lastT = performance.now(); frameAccumulator = 0;
    if (window.Squad3D) {
      window.Squad3D.start(canvas, {
        mapIndex: selectedMap,
        mapBlocks: MAPS[selectedMap].blocks,
        W, H
      });
    }
    raf = requestAnimationFrame(loop);
  }

  function rects() { return MAPS[selectedMap].blocks.map(([x, y, w, h]) => ({ x, y, w, h })); }
  function collideWalls(e) {
    if (FpsCore) {
      const solved = FpsCore.resolveCircleWorld(e.x, e.y, e.moveRadius || e.r || 12, rects(), W, H);
      e.x = solved.x; e.y = solved.y;
      return;
    }
    e.x = clamp(e.x, 24, W - 24); e.y = clamp(e.y, 24, H - 24);
  }
  function moveEntity(e, dx, dy) {
    const distance = Math.hypot(dx, dy);
    if (distance < 1e-6) return;
    // 固定步长碰撞推进，避免低帧率或高速冲锋时跨过薄墙。
    const steps = Math.max(1, Math.min(6, Math.ceil(distance / 5)));
    for (let i = 0; i < steps; i++) {
      e.x += dx / steps;
      e.y += dy / steps;
      collideWalls(e);
    }
  }
  function rayRect(ox, oy, dx, dy, r) {
    if (FpsCore) return FpsCore.rayAABB(ox, oy, dx, dy, r);
    let tmin = 0, tmax = Infinity;
    if (Math.abs(dx) < 1e-8) { if (ox < r.x || ox > r.x + r.w) return null; }
    else {
      let t1 = (r.x - ox) / dx, t2 = (r.x + r.w - ox) / dx;
      if (t1 > t2) [t1, t2] = [t2, t1]; tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    }
    if (Math.abs(dy) < 1e-8) { if (oy < r.y || oy > r.y + r.h) return null; }
    else {
      let t1 = (r.y - oy) / dy, t2 = (r.y + r.h - oy) / dy;
      if (t1 > t2) [t1, t2] = [t2, t1]; tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    }
    return tmax >= Math.max(0, tmin) ? Math.max(0, tmin) : null;
  }
  function wallDistance(x, y, dx, dy, maxDist) {
    let best = maxDist;
    for (const r of rects()) { const t = rayRect(x, y, dx, dy, r); if (t !== null && t < best) best = t; }
    return best;
  }
  function hasLOS(a, b) {
    const d = dist(a, b), dx = (b.x - a.x) / d, dy = (b.y - a.y) / d;
    return wallDistance(a.x, a.y, dx, dy, d) >= d - 4;
  }
  function rayCircle(ox, oy, dx, dy, target) {
    const ex = target.x - ox, ey = target.y - oy;
    const proj = ex * dx + ey * dy;
    if (proj < 0) return null;
    const perp2 = ex * ex + ey * ey - proj * proj;
    const hitRadius = target.hitRadius || target.r || 14;
    const rr = (hitRadius + 1.5) ** 2;
    if (perp2 > rr) return null;
    const back = Math.sqrt(rr - perp2);
    return proj - back >= 0 ? proj - back : proj;
  }

  function addFeed(text, color) {
    game.feed.unshift({ text, color, life: 4 });
    game.feed = game.feed.slice(0, 5);
  }
  let hitMarkerTimer = 0;
  function restartCssAnimation(el, className) {
    if (!el) return;
    el.classList.remove(className);
    void el.offsetWidth;
    el.classList.add(className);
  }
  function showHitmarker(kill = false) {
    const el = $('#hitmarker');
    if (!el) return;
    el.classList.remove('show', 'kill');
    void el.offsetWidth;
    el.classList.add('show');
    if (kill) el.classList.add('kill');
    clearTimeout(hitMarkerTimer);
    hitMarkerTimer = setTimeout(() => el.classList.remove('show', 'kill'), kill ? 150 : 90);
  }
  let damageDirTimer = 0;
  function showDamageDirection(player, attacker) {
    if (!player || !attacker || attacker === player) return;
    const el = $('#damageIndicator');
    if (!el) return;
    const mathAngle = FpsCore
      ? FpsCore.relativeDamageAngle(player.x, player.y, player.angle || 0, attacker.x, attacker.y)
      : Math.atan2(attacker.y - player.y, attacker.x - player.x) - (player.angle || 0);
    // CSS 弧线默认指向正上方，数学 0 弧度指向右侧，因此补偿 +90°。
    const angle = mathAngle + Math.PI / 2;
    el.style.setProperty('--dir', `${angle}rad`);
    restartCssAnimation(el, 'show');
    clearTimeout(damageDirTimer);
    damageDirTimer = setTimeout(() => el.classList.remove('show'), 620);
  }
  let killConfirmTimer = 0;
  function showKillConfirm(text) {
    const el = $('#killConfirm');
    if (!el) return;
    el.textContent = text || '击杀确认';
    restartCssAnimation(el, 'show');
    clearTimeout(killConfirmTimer);
    killConfirmTimer = setTimeout(() => el.classList.remove('show'), 760);
  }
  function damage(target, amount, attacker) {
    if (target.respawn > 0 || target.hp <= 0) return false;
    if (target.armor > 0) {
      const absorbed = Math.min(target.armor, amount * .55);
      target.armor -= absorbed; amount -= absorbed;
    }
    target.hp -= amount; target.hitFlash = .12;
    if (attacker?.isPlayer && target !== game.entities[0]) {
      game.hits = (game.hits || 0) + 1;
      const killed = target.hp <= 0;
      showHitmarker(killed);
      Sfx.hit(killed);
    }
    if (target.isPlayer) {
      Sfx.hurt();
      showDamageDirection(target, attacker);
      window.Squad3D?.addShake?.(.22 + Math.min(.25, amount / 220));
    }
    if (target.hp <= 0) { kill(target, attacker); return true; }
    return false;
  }
  function kill(target, killer) {
    target.hp = 0; target.deaths++; target.respawn = target.dummy ? 1.05 : 2.6; target.mag = target.weapon.mag; target.reload = 0;
    if (game.mode.survival && !target.isPlayer && !target.dummy) target.remove = true;
    if (killer && killer !== target) {
      killer.kills++;
      if (killer.isPlayer) {
        game.playerKills++;
        const score = target.dummy ? 100 : target.kind === 'heavy' ? 250 : target.kind === 'charger' ? 170 : 120;
        game.score = (game.score || 0) + score;
        showKillConfirm(target.dummy ? `靶标击破 +${score}` : `击杀 +${score}`);
        if (game.mode.survival && Math.random() < .18) {
          const p = game.entities[0];
          p.hp = Math.min(100, p.hp + 14);
          addFeed('战场回复 +14 生命', '#6dffb0');
        }
      }
      if (game.mode.team && !game.mode.pve) {
        if (killer.team === 'blue') game.blueKills++; else game.redKills++;
      }
      addFeed(`${killer.name} 淘汰 ${target.name}`, killer.team === 'blue' ? '#6dffb0' : '#ff8a9a');
    } else addFeed(`${target.name} 被淘汰`, '#9aa7c7');
    if (target.isPlayer && game.mode.survival && game.endTimer <= 0) {
      target.respawn = 999;
      game.endTimer = 1.45;
      addFeed('你已倒下，行动结束', '#ff8a9a');
    }
    checkEnd();
  }
  function fire(e, angle) {
    if (e.fireCd > 0 || e.reload > 0 || e.respawn > 0) return;
    const w = e.weapon;
    if (w.id !== 'pistol' && e.mag <= 0) { e.reload = w.reload; return; }
    if (w.id === 'pistol' && e.mag <= 0) { e.reload = w.reload; return; }
    if (w.id === 'knife' || game.mode.knife) {
      e.fireCd = .42; e.muzzle = .08;
      for (const t of game.entities) {
        if (t === e || t.respawn > 0 || !sameEnemy(e, t)) continue;
        const d = dist(e, t);
        const da = Math.atan2(t.y - e.y, t.x - e.x);
        let diff = Math.abs(((angle - da + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        if (d < 42 && diff < 1.0) damage(t, 58, e);
      }
      return;
    }
    if (e.mag <= 0) return;
    e.mag--; e.fireCd = w.rate; e.muzzle = .055;
    if (e.isPlayer) { game.shots = (game.shots || 0) + 1; Sfx.shot(w); }
    const pellets = w.pellets || 1;
    const adsMul = e.isPlayer && window.Squad3D ? window.Squad3D.adsFactor() : 1;
    let landed = false;
    for (let i = 0; i < pellets; i++) {
      const a = angle + rand(-w.spread * adsMul, w.spread * adsMul);
      const dx = Math.cos(a), dy = Math.sin(a);
      const wallD = wallDistance(e.x, e.y, dx, dy, w.range);
      let hitT = wallD, hit = null;
      for (const t of game.entities) {
        if (t === e || t.respawn > 0 || !sameEnemy(e, t)) continue;
        const tt = rayCircle(e.x, e.y, dx, dy, t);
        if (tt !== null && tt < hitT) { hitT = tt; hit = t; }
      }
      const ex = e.x + dx * hitT, ey = e.y + dy * hitT;
      let originX = e.x + dx * 18;
      let originY = e.y + dy * 18;
      let originHeight = e.isPlayer ? 24 : 17;
      if (e.isPlayer && window.Squad3D?.getMuzzleWorld) {
        const muzzleWorld = window.Squad3D.getMuzzleWorld();
        if (muzzleWorld && Number.isFinite(muzzleWorld.x)) {
          originX = muzzleWorld.x;
          originY = muzzleWorld.z;
          originHeight = muzzleWorld.y;
        }
      }
      game.tracers.push({
        x1: originX, y1: originY, h1: originHeight, x2: ex, y2: ey, h2: 13,
        life: .09,
        color: e.isPlayer ? '#8df3ff' : (e.team === 'blue' ? '#7cffc0' : '#ff7d94')
      });
      if (hit) {
        landed = true;
        damage(hit, w.dmg * rand(.9, 1.12) * (e.damageMul || 1), e);
      }
    }
    if (e.isPlayer && landed) game.hitShots = (game.hitShots || 0) + 1;
  }
  function sameEnemy(a, b) {
    if (a.team === 'ffa' || b.team === 'ffa') return a.id !== b.id;
    return a.team !== b.team;
  }
  function reload(e) {
    if (e.reload > 0 || e.mag >= e.weapon.mag || game.mode.knife) return;
    e.reload = e.weapon.reload;
    if (e.isPlayer) Sfx.reload();
  }

  function pollGamepad() {
    const empty = { mx: 0, my: 0, aimX: 0, aimY: 0, fire: false, reload: false, switchPressed: false };
    if (!navigator.getGamepads) return empty;
    const gp = Array.from(navigator.getGamepads()).find(Boolean);
    if (!gp) {
      gamepadPrev.fire = gamepadPrev.reload = gamepadPrev.switchWeapon = false;
      return empty;
    }
    const deadzone = (v) => {
      const n = Number(v) || 0;
      return Math.abs(n) < .18 ? 0 : Math.sign(n) * ((Math.abs(n) - .18) / .82) ** 1.35;
    };
    const fire = (gp.buttons?.[7]?.value || 0) > .35;
    const reload = !!gp.buttons?.[0]?.pressed;
    const switchHeld = !!gp.buttons?.[2]?.pressed;
    const result = {
      mx: deadzone(gp.axes?.[0]),
      my: deadzone(gp.axes?.[1]),
      aimX: deadzone(gp.axes?.[2]),
      aimY: deadzone(gp.axes?.[3]),
      fire,
      reload,
      switchPressed: switchHeld && !gamepadPrev.switchWeapon
    };
    gamepadPrev.fire = fire;
    gamepadPrev.reload = reload;
    gamepadPrev.switchWeapon = switchHeld;
    return result;
  }

  function cycleWeapon(dir = 1) {
    if (!game || game.paused || game.ended || game.mode.knife) return;
    const list = ownedWeapons();
    if (list.length < 2) return;
    const currentIndex = Math.max(0, list.findIndex(w => w.id === game.entities[0]?.weapon.id));
    const next = list[(currentIndex + dir + list.length) % list.length];
    switchWeapon(next.id);
  }

  function notifyPointerLockError() {
    if (!game || game.paused || game.ended || Date.now() - lockErrorAt < 2500) return;
    lockErrorAt = Date.now();
    addFeed('浏览器未锁定鼠标：再点一次画面，或按 Esc 后点“继续”', '#ffd37a');
  }

  function updatePlayer(dt) {
    const p = game.entities[0];
    if (p.respawn > 0 || (game.mode.survival && game.endTimer > 0)) return;
    const pad = pollGamepad();
    // mx 为左右（右为正），forwardAxis 为前后（前为正）。触屏左摇杆向上时 ny 为负。
    const strafe = clamp((pad.mx || 0) + (touchInput.mx || 0)
      + (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0), -1, 1);
    const forwardAxis = clamp(-(pad.my || 0) - (touchInput.my || 0)
      + (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0), -1, 1);
    const inputLen = Math.hypot(strafe, forwardAxis);
    const norm = inputLen > 1 ? 1 / inputLen : 1;
    const s = strafe * norm;
    const f = forwardAxis * norm;
    const speed = keys.ShiftLeft || keys.ShiftRight ? 245 : 185;
    // 画布/地面坐标采用 y 向下、角度 0 朝 +x；右方向为 angle + 90°。
    const dx = (Math.cos(p.angle) * f - Math.sin(p.angle) * s) * speed * dt;
    const dy = (Math.sin(p.angle) * f + Math.cos(p.angle) * s) * speed * dt;
    moveEntity(p, dx, dy);

    let aimX = pad.aimX + touchInput.aimX, aimY = pad.aimY + touchInput.aimY;
    const aimLen = Math.hypot(aimX, aimY);
    if (aimLen > 1) { aimX /= aimLen; aimY /= aimLen; }
    if (aimLen > .08) {
      lastAnalogAimAt = performance.now();
      const response = Math.min(1, (aimLen - .08) / .92);
      p.angle += aimX * 3.1 * response * dt;
      p.pitch = FpsCore
        ? FpsCore.clampPitch((p.pitch || 0) - aimY * 1.55 * response * dt, PITCH_LIMIT)
        : clamp((p.pitch || 0) - aimY * 1.55 * response * dt, -PITCH_LIMIT, PITCH_LIMIT);
    }
    // 键盘/摇杆平移绝不根据固定鼠标世界点重新求朝向；Pointer Lock 视角只由鼠标增量改变，避免横移绕圈。
    if (mouse.down || pad.fire || touchInput.fire) fire(p, p.angle);
    if (keys.KeyR || pad.reload) reload(p);
    if (pad.switchPressed) cycleWeapon(1);
  }

  function updateBot(e, dt) {
    if (e.respawn > 0) return;
    e.think -= dt;
    if (e.think <= 0) { e.strafe = Math.random() < .5 ? 1 : -1; e.think = rand(.45, 1.2); }
    let target = null, best = Infinity;
    for (const t of game.entities) {
      if (t === e || t.respawn > 0 || !sameEnemy(e, t)) continue;
      const d = dist(e, t);
      if (d < best) { best = d; target = t; }
    }
    if (!target) return;
    const d = best, los = hasLOS(e, target);
    const ang = Math.atan2(target.y - e.y, target.x - e.x);
    const diff = difficulty;
    e.angle += clamp(((ang - e.angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI, -4 * dt, 4 * dt);
    let moveX = 0, moveY = 0;
    const knife = game.mode.knife;
    const preferred = knife ? 20 : (e.weapon.range * .62);
    if (!los || d > preferred + 50) { moveX = Math.cos(ang); moveY = Math.sin(ang); }
    else if (d < preferred - 90) { moveX = -Math.cos(ang); moveY = -Math.sin(ang); }
    else { moveX = Math.cos(ang + Math.PI / 2) * e.strafe; moveY = Math.sin(ang + Math.PI / 2) * e.strafe; }
    const speed = ((knife ? 190 : 145) + diff * 9) * (e.speedMul || 1);
    moveEntity(e, moveX * speed * dt, moveY * speed * dt);
    if (los && d < e.weapon.range && e.fireCd <= 0 && e.reload <= 0) {
      const error = game.mode.knife ? 0 : (.13 - diff * .018 + (d / e.weapon.range) * .035);
      fire(e, ang + rand(-error, error));
    }
    if (e.mag <= 0 && e.reload <= 0) reload(e);
  }

  function update(dt) {
    if (Number.isFinite(game.time)) {
      game.time -= dt;
      if (game.time <= 0) { game.time = 0; endByTime(); return; }
    }
    updatePlayer(dt);
    for (const e of game.entities) {
      e.fireCd = Math.max(0, e.fireCd - dt);
      e.hitFlash = Math.max(0, e.hitFlash - dt); e.muzzle = Math.max(0, e.muzzle - dt);
      if (e.reload > 0) {
        e.reload -= dt;
        if (e.reload <= 0) { e.reload = 0; e.mag = e.weapon.mag; }
      }
      if (e.remove) continue;
      if (e.respawn > 0) {
        e.respawn -= dt;
        if (e.respawn <= 0 && !e.remove) {
          const pts = spawnPoints(e.team === 'red' ? 'red' : 'blue');
          const pt = pts[e.id % pts.length];
          e.x = pt.x; e.y = pt.y; e.hp = 100; e.armor = 50; e.mag = e.weapon.mag;
        }
      } else if (!e.isPlayer && !e.dummy) updateBot(e, dt);
    }
    game.entities = game.entities.filter(e => !e.remove);
    updatePve(dt);
    for (const tr of game.tracers) tr.life -= dt;
    game.tracers = game.tracers.filter(t => t.life > 0);
    for (const f of game.feed) f.life -= dt;
    game.feed = game.feed.filter(f => f.life > 0);
    updateHud();
  }

  let lastFeedSignature = '';
  function setTextIfChanged(selector, text) {
    const el = $(selector);
    const value = String(text);
    if (el && el.textContent !== value) el.textContent = value;
  }
  function updateHud() {
    const p = game.entities[0];
    const hpWidth = `${clamp(p.hp, 0, 100)}%`;
    const hpBar = $('#hpBar');
    if (hpBar && hpBar.style.width !== hpWidth) hpBar.style.width = hpWidth;
    setTextIfChanged('#hpText', p.respawn > 0 ? `${Math.ceil(p.respawn)}s 后重生` : Math.max(0, Math.ceil(p.hp)));
    setTextIfChanged('#ammoText', p.reload > 0 ? '换弹中' : `${p.mag}/${p.weapon.mag}`);
    setTextIfChanged('#weaponName', game.mode.knife ? '战术匕首' : p.weapon.name);
    const weaponArt = $('#weaponArt');
    if (weaponArt) {
      const wantSrc = game.mode.knife ? '' : p.weapon.art;
      if (weaponArt.dataset.src !== wantSrc) {
        weaponArt.dataset.src = wantSrc;
        if (wantSrc) weaponArt.src = wantSrc;
        else weaponArt.removeAttribute('src');
      }
      const wantVisibility = game.mode.knife ? 'hidden' : 'visible';
      if (weaponArt.dataset.visibility !== wantVisibility) {
        weaponArt.dataset.visibility = wantVisibility;
        weaponArt.style.visibility = wantVisibility;
      }
    }
    const scoped = ads.active && p.respawn <= 0 && !game.mode.knife;
    const adsLayer = $('#adsLayer');
    if (adsLayer) {
      if (adsLayer.classList.contains('hidden') === scoped) adsLayer.classList.toggle('hidden', !scoped);
      const optic = ['dmr', 'sniper'].includes(p.weapon.id) ? 'scope' : 'dot';
      if (adsLayer.dataset.optic !== optic) adsLayer.dataset.optic = optic;
    }
    const respawnLayer = $('#respawnLayer');
    if (respawnLayer) {
      const ending = !!(game.mode.survival && game.endTimer > 0);
      respawnLayer.classList.toggle('hidden', p.respawn <= 0 || ending);
      const count = $('#respawnCount');
      if (count) count.textContent = Math.ceil(p.respawn);
    }
    const crosshair = $('#fpsCrosshair');
    if (crosshair) {
      const crosshairHidden = !!(p.respawn > 0 || (game.mode.survival && game.endTimer > 0));
      if (crosshair.classList.contains('hidden') !== crosshairHidden) {
        crosshair.classList.toggle('hidden', crosshairHidden);
      }
      if (crosshair.classList.contains('ads-hidden') !== !!scoped) {
        crosshair.classList.toggle('ads-hidden', !!scoped);
      }
      const firing = p.muzzle > 0 && p.respawn <= 0 && !game.ended;
      if (crosshair.dataset.firing !== String(firing)) {
        crosshair.dataset.firing = String(firing);
        crosshair.classList.toggle('firing', firing);
      }
    }
    if (game.mode.survival) {
      const remaining = game.entities.filter(e => !e.isPlayer && e.team === 'red' && (e.respawn <= 0 || game.toSpawn > 0)).length + game.toSpawn;
      $('#teamBlue').textContent = `波次 ${game.wave || 1}`;
      $('#teamRed').textContent = game.toSpawn > 0 ? `增援 ${game.toSpawn}` : `残敌 ${remaining}`;
      $('#objective').textContent = game.endTimer > 0 ? '行动结束…' : `霓虹生存 · 第 ${game.wave || 1} 波`;
    } else if (game.mode.range) {
      const acc = game.shots ? Math.round(Math.min(1, (game.hitShots || 0) / game.shots) * 100) : 0;
      const misses = Math.max(0, game.shots - (game.hitShots || 0));
      $('#teamBlue').textContent = `分数 ${game.score}`;
      $('#teamRed').textContent = `命中 ${acc}%`;
      $('#objective').textContent = `靶场训练 · ${game.playerKills} 个靶标`;
      const panel = $('#rangeStats');
      if (panel) {
        panel.classList.remove('hidden');
        $('#rangeAcc').textContent = `${acc}%`;
        $('#rangeHits').textContent = game.hitShots || 0;
        $('#rangeMiss').textContent = misses;
        $('#rangeTip').textContent = game.shots < 8
          ? '先用短点射找节奏，准星回稳后再开下一枪。'
          : acc < 30 ? '命中率偏低：放慢射速，瞄准靶心或上半身再开火。'
          : acc >= 65 ? '节奏不错：尝试快速转靶、爆头线和更远的靶位。'
          : '保持点射节奏，注意压枪和靶标移动方向。';
      }
    } else {
      $('#rangeStats')?.classList.add('hidden');
      $('#teamBlue').textContent = game.mode.team ? `蓝队 ${game.blueKills}` : `我的击杀 ${game.playerKills}`;
      $('#teamRed').textContent = game.mode.team ? `红队 ${game.redKills}` : `目标 ${game.mode.target}`;
    }
    $('#playerKda').textContent = game.mode.range ? `${game.playerKills} 靶 / ${game.shots} 发` : `${p.kills} 杀 / ${p.deaths} 亡`;
    $('#timer').textContent = Number.isFinite(game.time)
      ? `${String(Math.floor(game.time / 60)).padStart(2, '0')}:${String(Math.floor(game.time % 60)).padStart(2, '0')}`
      : '∞';
    updateWeaponSlots();
    const feedSignature = game.feed.map(f => `${f.text}|${f.color}|${Math.ceil(f.life * 10)}`).join('//');
    if (feedSignature !== lastFeedSignature) {
      lastFeedSignature = feedSignature;
      $('#killFeed').innerHTML = game.feed.map(f => `<div style="color:${f.color}">${f.text}</div>`).join('');
    }
  }

  function draw(dt) {
    if (!window.Squad3D || !game) return;
    const skinColor = SKINS.find(s => s.id === save.skin)?.color || '#55d7ff';
    window.Squad3D.render(game, {
      canvas,
      dt,
      ads: ads.active,
      skinColor,
      fov: save.settings.fov,
      showTracers: save.settings.tracers,
      mapIndex: selectedMap,
      mapBlocks: MAPS[selectedMap].blocks,
      W,
      H
    });
  }

  function loop(t) {
    if (!game || game.ended) return;
    const frame = Math.min(MAX_FRAME_DELTA, Math.max(0, (t - lastT) / 1000 || FIXED_STEP));
    lastT = t; frameDt = frame;
    if (!game.paused) {
      frameAccumulator += frame;
      let steps = 0;
      while (frameAccumulator >= FIXED_STEP && steps < MAX_STEPS_PER_FRAME && !game.ended) {
        update(FIXED_STEP);
        frameAccumulator -= FIXED_STEP;
        steps++;
      }
      if (steps >= MAX_STEPS_PER_FRAME || game.ended) frameAccumulator = 0;
    } else {
      frameAccumulator = 0;
    }
    if (!game.ended) {
      draw(frame);
      raf = requestAnimationFrame(loop);
    }
  }
  function checkEnd() {
    if (game.ended) return;
    const m = game.mode;
    if (m.pve) return;
    if (m.team) {
      if (game.blueKills >= m.target || game.redKills >= m.target) finish(game.blueKills > game.redKills);
    } else if (game.playerKills >= m.target) finish(true);
  }
  function endByTime() {
    if (game.mode.range) {
      const acc = game.shots ? Math.min(1, (game.hitShots || 0) / game.shots) : 0;
      finish(game.playerKills >= 20 || acc >= .35, { rangeEnd: true });
      return;
    }
    if (game.mode.team) finish(game.blueKills > game.redKills);
    else {
      const best = Math.max(...game.entities.map(e => e.kills));
      finish(game.playerKills >= best);
    }
  }
  function finish(win, meta = {}) {
    if (game.ended) return;
    game.ended = true; cancelAnimationFrame(raf); mouse.down = false; ads.active = false;
    document.exitPointerLock?.();
    $('#adsLayer')?.classList.add('hidden');
    const p = game.entities[0];
    const kills = p.kills;
    const accuracy = game.shots ? Math.round(Math.min(1, (game.hitShots || 0) / game.shots) * 100) : 0;
    let xp, coins, rpDelta, stats;
    if (game.mode.survival) {
      const wave = game.wave || 1;
      xp = Math.round(80 + kills * 20 + wave * 55 + difficulty * 12);
      coins = Math.round(60 + kills * 12 + wave * 30 + difficulty * 8);
      rpDelta = Math.max(0, Math.round(kills * .8 + wave * 7 + difficulty * 2));
      stats = [
        [kills, '击杀'], [wave, '到达波次'], [game.score, '分数'], [p.deaths, '阵亡']
      ];
    } else if (game.mode.range) {
      xp = Math.round(45 + game.score * .22 + accuracy * 1.2);
      coins = Math.round(35 + game.score * .11 + accuracy * .5);
      rpDelta = Math.max(0, Math.round(game.playerKills * .5 + accuracy * .12));
      stats = [
        [game.playerKills, '靶标'], [`${accuracy}%`, '命中率'], [game.score, '分数'], [game.shots, '射击']
      ];
    } else {
      xp = Math.round(70 + kills * 22 + (win ? 130 : 35) + difficulty * 18);
      coins = Math.round(55 + kills * 13 + (win ? 115 : 30) + difficulty * 10);
      rpDelta = win ? Math.round(18 + difficulty * 3 + kills * .8) : -Math.round(7 + difficulty * 2);
      stats = [
        [kills, '击杀'], [p.deaths, '阵亡'],
        [game.mode.team ? `${game.blueKills}:${game.redKills}` : game.playerKills, '比分'],
        [`${difficulty}阶`, '难度']
      ];
    }
    const records = [];
    if (game.mode.survival) {
      const wave = game.wave || 1;
      if (wave > (save.survivalBestWave || 0)) {
        save.survivalBestWave = wave;
        records.push(`最高到达第 ${wave} 波`);
      }
    } else if (game.mode.range) {
      if (game.score > (save.rangeBestScore || 0)) {
        save.rangeBestScore = game.score;
        records.push(`靶场最高分 ${game.score}`);
      }
      if (game.shots >= 20 && accuracy > (save.rangeBestAccuracy || 0)) {
        save.rangeBestAccuracy = accuracy;
        records.push(`最佳命中率 ${accuracy}%（至少 20 发）`);
      }
    }
    const recordLine = records.length
      ? `<br><b style="color:var(--gold)">新纪录：${records.join('；')}</b>`
      : '';
    save.xp += xp; save.coins += coins; save.kills += kills; save.rp = Math.max(0, save.rp + rpDelta);
    if (win) save.wins++; else save.losses++;
    save.history.unshift({ mode: game.mode.name, win, kills, rp: rpDelta, at: Date.now() });
    save.history = save.history.slice(0, 20); persist();
    $('#resultKicker').textContent = game.mode.survival ? 'SURVIVAL REPORT' : game.mode.range ? 'RANGE REPORT' : (win ? 'VICTORY' : 'DEFEAT');
    $('#resultTitle').textContent = game.mode.survival ? `坚持到第 ${game.wave || 1} 波` : game.mode.range ? '训练结束' : (win ? '胜利' : '战败');
    $('#resultStats').innerHTML = stats.map(([value, label]) => `<div><b>${value}</b><span>${label}</span></div>`).join('');
    $('#rewardLine').innerHTML = `经验 +${xp} · 金币 +${coins} · 排位 ${rpDelta >= 0 ? '+' : ''}${rpDelta} RP<br>当前段位：${rankTier(save.rp)}（${save.rp} RP）${recordLine}`;
    $('#resultLayer').classList.remove('hidden');
    render();
  }
  function resetTouchInput() {
    touchInput.mx = touchInput.my = touchInput.aimX = touchInput.aimY = 0;
    touchInput.fire = false;
    document.querySelectorAll('.touch-stick i').forEach(k => { k.style.transform = ''; });
  }

  function bindTouchControls() {
    document.querySelectorAll('.touch-stick').forEach(el => {
      const axis = el.dataset.axis;
      const knob = el.querySelector('i');
      let pointerId = null;
      const update = (e) => {
        const r = el.getBoundingClientRect();
        const radius = Math.max(24, r.width * .34);
        let dx = e.clientX - (r.left + r.width / 2);
        let dy = e.clientY - (r.top + r.height / 2);
        const len = Math.hypot(dx, dy);
        if (len > radius) { dx = dx / len * radius; dy = dy / len * radius; }
        knob.style.transform = `translate(${dx}px,${dy}px)`;
        const nx = dx / radius, ny = dy / radius;
        if (axis === 'move') { touchInput.mx = nx; touchInput.my = ny; }
        else { touchInput.aimX = nx; touchInput.aimY = ny; }
      };
      const reset = () => {
        pointerId = null; el.classList.remove('active'); knob.style.transform = '';
        if (axis === 'move') touchInput.mx = touchInput.my = 0;
        else touchInput.aimX = touchInput.aimY = 0;
      };
      el.addEventListener('pointerdown', e => {
        e.preventDefault(); Sfx.ensure(); pointerId = e.pointerId;
        el.setPointerCapture?.(pointerId); el.classList.add('active'); update(e);
      });
      el.addEventListener('pointermove', e => { if (e.pointerId === pointerId) update(e); });
      el.addEventListener('pointerup', e => { if (e.pointerId === pointerId) reset(); });
      el.addEventListener('pointercancel', reset);
    });

    const fireBtn = document.querySelector('[data-touch="fire"]');
    fireBtn?.addEventListener('pointerdown', e => { e.preventDefault(); Sfx.ensure(); touchInput.fire = true; fireBtn.classList.add('active'); });
    const stopFire = () => { touchInput.fire = false; fireBtn?.classList.remove('active'); };
    fireBtn?.addEventListener('pointerup', stopFire);
    fireBtn?.addEventListener('pointercancel', stopFire);
    fireBtn?.addEventListener('pointerleave', stopFire);

    document.querySelector('[data-touch="ads"]')?.addEventListener('pointerdown', e => {
      e.preventDefault(); ads.active = true; e.currentTarget.classList.add('active');
    });
    const stopAds = () => { ads.active = false; document.querySelector('[data-touch="ads"]')?.classList.remove('active'); };
    document.querySelector('[data-touch="ads"]')?.addEventListener('pointerup', stopAds);
    document.querySelector('[data-touch="ads"]')?.addEventListener('pointercancel', stopAds);

    document.querySelector('[data-touch="reload"]')?.addEventListener('pointerdown', e => {
      e.preventDefault(); Sfx.ensure(); if (game && !game.paused && !game.ended) reload(game.entities[0]);
    });
    document.querySelector('[data-touch="switch"]')?.addEventListener('pointerdown', e => {
      e.preventDefault(); if (game && !game.paused && !game.ended) cycleWeapon(1);
    });
    document.querySelector('[data-touch="pause"]')?.addEventListener('pointerdown', e => {
      e.preventDefault(); window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
    });
  }

  function quitToLobby() {
    game = null; cancelAnimationFrame(raf); mouse.down = false; ads.active = false; resetTouchInput();
    $('#rangeStats')?.classList.add('hidden');
    document.exitPointerLock?.();
    window.Squad3D?.stop();
    $('#adsLayer')?.classList.add('hidden');
    $('#hitmarker')?.classList.remove('show', 'kill');
    if ($('#weaponSlots')) $('#weaponSlots').innerHTML = '';
    $('#battle').classList.add('hidden'); $('#lobby').classList.remove('hidden');
    document.body.classList.remove('battle-immersive');
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    render();
  }

  $('#startBtn').onclick = () => { Sfx.ensure(); startMatch(); };
  $('#againBtn').onclick = () => { Sfx.ensure(); startMatch(); };
  $('#backLobbyBtn').onclick = quitToLobby;
  $('#quitBtn').onclick = quitToLobby;
  $('#canvasFsBtn').onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await $('#battle').requestFullscreen?.();
    } catch (_) { /* 浏览器或内嵌 iframe 未允许 Fullscreen API 时，沉浸式布局仍可用 */ }
  };
  document.addEventListener('fullscreenchange', () => {
    $('#canvasFsBtn')?.classList.toggle('active', !!document.fullscreenElement);
    setTimeout(() => window.dispatchEvent(new Event('resize')), 80);
  });
  $('#resumeBtn').onclick = () => {
    if (game) {
      game.paused = false; $('#pauseLayer').classList.add('hidden'); lastT = performance.now(); frameAccumulator = 0;
      canvas.requestPointerLock?.().catch?.(() => {});
    }
  };
  $('#difficulty').oninput = (e) => { difficulty = Number(e.target.value); $('#diffLabel').textContent = `AI 难度 · ${difficulty} 阶`; };
  window.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (e.code === 'Escape') {
      const settingsOpen = !$('#settingsLayer').classList.contains('hidden');
      if (settingsOpen) { $('#settingsLayer').classList.add('hidden'); return; }
      if (game && !game.ended) {
        game.paused = !game.paused;
        $('#pauseLayer').classList.toggle('hidden', !game.paused);
        if (game.paused) document.exitPointerLock?.();
        lastT = performance.now();
      }
    }
    if (game && !game.paused && !game.ended && /^Digit[1-9]$|^Digit0$/.test(e.code) && !e.repeat) {
      const index = Number(e.code.replace('Digit', '')) % 10;
      const weapon = ownedWeapons()[index];
      if (weapon) switchWeapon(weapon.id);
    }
  });
  window.addEventListener('keyup', (e) => keys[e.code] = false);
  canvas.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement === canvas && game && game.entities[0]) {
      const p = game.entities[0];
      if (p.respawn <= 0) {
        const adsMix = window.Squad3D?.adsValue ? window.Squad3D.adsValue() : 0;
        const sens = save.settings.sensitivity * (1 - adsMix * (1 - save.settings.adsSensitivity));
        lastMouseLookAt = performance.now();
        p.angle += e.movementX * .00112 * sens;
        p.pitch = FpsCore
          ? FpsCore.clampPitch((p.pitch || 0) - e.movementY * .00102 * sens, PITCH_LIMIT)
          : clamp((p.pitch || 0) - e.movementY * .00102 * sens, -PITCH_LIMIT, PITCH_LIMIT);
      }
      return;
    }
    if (window.Squad3D) {
      const hit = window.Squad3D.pointerToWorld(e.clientX, e.clientY, canvas);
      if (hit) { mouse.x = hit.x; mouse.y = hit.y; return; }
    }
    const r = canvas.getBoundingClientRect();
    mouse.x = (e.clientX - r.left) * W / r.width; mouse.y = (e.clientY - r.top) * H / r.height;
  });
  canvas.addEventListener('mousedown', (e) => {
    Sfx.ensure();
    if (e.button === 0) {
      mouse.down = true;
      if (game && !game.paused && document.pointerLockElement !== canvas && canvas.requestPointerLock) {
        try {
          const request = canvas.requestPointerLock();
          if (request && request.catch) {
            request.catch(() => notifyPointerLockError());
          }
        } catch (_) {
          notifyPointerLockError();
        }
      }
    }
    if (e.button === 2) ads.active = true;
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) mouse.down = false;
    if (e.button === 2) ads.active = false;
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    if (!game || game.paused || game.ended || game.mode.knife) return;
    e.preventDefault();
    cycleWeapon(e.deltaY > 0 ? 1 : -1);
  }, { passive: false });
  window.addEventListener('blur', () => { mouse.down = false; ads.active = false; });
  document.addEventListener('pointerlockerror', notifyPointerLockError);

  // 自动化冒烟钩子：仅操作当前客户端对局，不改变服务端权威边界。
  window.QiluFpsTest = {
    start(mode = 'range') {
      selectedMode = mode;
      selectedMap = 0;
      startMatch();
      return this.state();
    },
    state() {
      if (!game) return null;
      const p = game.entities[0];
      return {
        ended: !!game.ended,
        paused: !!game.paused,
        mode: { ...game.mode },
        pitch: p?.pitch || 0,
        angle: p?.angle || 0,
        x: p?.x || 0,
        y: p?.y || 0,
        hp: p?.hp || 0,
        mag: p?.mag || 0,
        respawn: p?.respawn || 0,
        shots: game.shots || 0,
        hits: game.hits || 0,
        hitShots: game.hitShots || 0,
        crosshairHidden: $('#fpsCrosshair')?.classList.contains('hidden') || false,
        damageShown: $('#damageIndicator')?.classList.contains('show') || false,
        killConfirm: $('#killConfirm')?.classList.contains('show') || false
      };
    },
    fire() {
      const p = game?.entities?.[0];
      if (p) fire(p, p.angle);
      return this.state();
    },
    setAds(active) {
      ads.active = !!active;
      updateHud();
      return this.state();
    },
    inspect() {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', bubbles: true }));
      return true;
    },
    damagePlayer(amount = 34) {
      const p = game?.entities?.[0];
      const attacker = game?.entities?.find(e => e !== p) || { x: (p?.x || 0) + 100, y: p?.y || 0, team: 'red' };
      if (p) damage(p, amount, attacker);
      updateHud();
      return this.state();
    },
    tick(seconds = 1 / 60) {
      if (game) update(seconds);
      updateHud();
      return this.state();
    }
  };

  async function boot() {
    bindSettings();
    bindTouchControls();
    if (window.QiluCloudSave) {
      const cloud = await QiluCloudSave.load(SAVE_KEY, defaultState());
      save = Object.assign(defaultState(), cloud || {});
      save.settings = { ...DEFAULT_SETTINGS, ...(cloud?.settings || {}) };
      if (!Array.isArray(save.owned) || !save.owned.includes('pistol')) save.owned = ['pistol', ...(save.owned || [])];
    }
    applySettings();
    render();
  }
  boot();
})();
