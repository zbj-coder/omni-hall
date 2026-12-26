/* 万象实验室：程序化化学简化模型 + Canvas 2D 物理沙盒。 */
(function () {
  'use strict';
  if (window.__omniLab) return;
  window.__omniLab = true;

  // 作者提供准确主页后，可替换为类似 https://www.douyin.com/user/xxxx 的链接。
  const DOUYIN_URL = window.QILU_DOUYIN_URL || 'https://www.douyin.com/';
  const SAVE_KEY = 'lab-progress';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

  const BASIC_REAGENTS = [
    { id: 'water', name: '清水', formula: 'H₂O', color: '#62d8ff' },
    { id: 'salt', name: '食盐', formula: 'NaCl', color: '#e9f6ff', solid: true },
    { id: 'vinegar', name: '白醋', formula: 'CH₃COOH', color: '#f4e6b8' },
    { id: 'soda', name: '小苏打', formula: 'NaHCO₃', color: '#ffffff', solid: true }
  ];
  const ADV_REAGENTS = [
    { id: 'hcl', name: '稀盐酸', formula: 'HCl', color: '#b9f4ff', adv: true },
    { id: 'naoh', name: '氢氧化钠', formula: 'NaOH', color: '#c6b8ff', adv: true },
    { id: 'indicator', name: '石蕊试剂', formula: 'pH', color: '#9b7cff', adv: true },
    { id: 'mg', name: '镁条', formula: 'Mg', color: '#d8e2ea', solid: true, adv: true },
    { id: 'cuso4', name: '硫酸铜', formula: 'CuSO₄', color: '#39a7ff', adv: true }
  ];

  const defaultState = () => ({ xp: 0, unlocked: false, done: {}, spawned: 0, gravityTouched: false });
  let state = defaultState();
  let saveTimer = 0;

  function persist() {
    try { localStorage.setItem('qilu-save:lab-progress', JSON.stringify({ data: state, version: 1, updatedAt: new Date().toISOString() })); } catch (_) {}
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => window.QiluCloudSave?.save(SAVE_KEY, state, 1), 450);
  }
  async function load() {
    let local = null;
    try { local = JSON.parse(localStorage.getItem('qilu-save:lab-progress') || 'null')?.data; } catch (_) {}
    const cloud = window.QiluCloudSave ? await window.QiluCloudSave.load(SAVE_KEY, null) : null;
    state = Object.assign(defaultState(), local || {}, cloud || {});
    state.done = Object.assign({}, local?.done, cloud?.done);
    persist();
  }

  function toast(text) {
    const el = $('#labToast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 1900);
  }
  function gainXP(key, amount, text) {
    if (state.done[key]) return;
    state.done[key] = true;
    state.xp += amount;
    persist();
    renderMissions();
    $('#labXP').textContent = state.xp;
    toast(`${text} +${amount} 实验积分`);
  }

  /* ---------------- 化学 ---------------- */
  const chem = {
    doses: {}, temp: 24, heating: false, bubbles: 0, color: null, logCount: 0
  };
  function dose(id) { return chem.doses[id] || 0; }
  function addReagent(r) {
    if (r.adv && !state.unlocked) return openUnlock();
    if (totalDoses() >= 10) return toast('烧杯最多模拟 10 份试剂，请先清空');
    chem.doses[r.id] = dose(r.id) + 1;
    if (!chem.color) chem.color = r.color;
    else chem.color = mixColor(chem.color, r.color, r.solid ? .18 : .42);
    addLog(`加入 ${r.name}（${r.formula}）。`, '');
    renderBeaker();
    react();
  }
  function totalDoses() { return Object.values(chem.doses).reduce((a, b) => a + b, 0); }
  function mixColor(a, b, t) {
    const pa = hexRgb(a), pb = hexRgb(b);
    const c = pa.map((v, i) => Math.round(v * (1 - t) + pb[i] * t));
    return `rgb(${c.join(',')})`;
  }
  function hexRgb(h) {
    const s = h.replace('#', '');
    return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16));
  }
  function addLog(text, type = '') {
    const box = $('#reactionLog');
    if (chem.logCount === 0) box.innerHTML = '';
    chem.logCount++;
    const p = document.createElement('div');
    p.className = `log-item ${type}`;
    p.textContent = text;
    box.prepend(p);
    while (box.children.length > 8) box.lastElementChild.remove();
  }
  function consume(pairs) {
    for (const [id, n] of pairs) chem.doses[id] = Math.max(0, dose(id) - n);
  }
  function react(force = false) {
    const has = (...ids) => ids.every(id => dose(id) > 0);
    if (has('vinegar', 'soda')) {
      consume([['vinegar', 1], ['soda', 1]]);
      chem.bubbles = Math.max(chem.bubbles, 9);
      chem.temp = clamp(chem.temp - 1.2, 5, 90);
      addLog('醋酸与碳酸氢钠反应，产生二氧化碳气泡：CH₃COOH + NaHCO₃ → CH₃COONa + H₂O + CO₂↑', 'good');
      gainXP('chem-gas', 80, '完成气泡反应实验');
      spawnBubbles(18);
    }
    if (has('hcl', 'naoh')) {
      consume([['hcl', 1], ['naoh', 1]]);
      chem.temp = clamp(chem.temp + 9, 20, 95);
      chem.color = mixColor(chem.color || '#b9f4ff', '#c6b8ff', .5);
      addLog('强酸强碱发生中和反应并放热：HCl + NaOH → NaCl + H₂O。', 'warn');
      gainXP('chem-neutral', 140, '完成中和反应实验');
    }
    if (has('hcl', 'mg')) {
      consume([['hcl', 1], ['mg', 1]]);
      chem.bubbles = Math.max(chem.bubbles, 12);
      chem.temp = clamp(chem.temp + 5, 20, 95);
      addLog('镁与稀盐酸反应产生氢气并放热：Mg + 2HCl → MgCl₂ + H₂↑。', 'warn');
      gainXP('chem-hydrogen', 140, '完成金属与酸实验');
      spawnBubbles(24);
    }
    if (has('cuso4', 'mg')) {
      consume([['cuso4', 1], ['mg', 1]]);
      chem.color = 'rgba(120,210,255,.55)';
      addLog('镁置换铜：蓝色铜离子溶液逐渐变浅，固体表面出现铜。Mg + CuSO₄ → MgSO₄ + Cu。', 'good');
      gainXP('chem-displace', 160, '完成置换反应实验');
    }
    if (has('water', 'salt') && force) {
      addLog('搅拌后食盐扩散溶解，形成无色透明溶液（简化模拟）。', 'good');
      gainXP('chem-dissolve', 60, '完成溶解实验');
    }
    if (dose('indicator')) updateIndicatorColor();
    renderBeaker();
  }
  function updateIndicatorColor() {
    let target = '#9b7cff';
    if (dose('hcl') || (dose('vinegar') && !dose('soda'))) target = '#ff657a';
    else if (dose('naoh') || (dose('soda') && !dose('vinegar'))) target = '#58e6a2';
    chem.color = mixColor(chem.color || target, target, .72);
  }
  function spawnBubbles(n) {
    const layer = $('#bubbleLayer');
    for (let i = 0; i < n; i++) {
      const b = document.createElement('i');
      b.className = 'bubble';
      b.style.left = `${12 + Math.random() * 76}%`;
      b.style.animationDelay = `${Math.random() * .5}s`;
      b.style.width = b.style.height = `${5 + Math.random() * 9}px`;
      layer.appendChild(b);
      setTimeout(() => b.remove(), 2100);
    }
  }
  function renderBeaker() {
    const total = totalDoses();
    $('#liquid').style.height = `${Math.min(78, total * 8)}%`;
    $('#liquid').classList.toggle('has-liquid', total > 0);
    $('#liquid').style.background = chem.color
      ? `linear-gradient(180deg,${chem.color}aa,${chem.color}77)`
      : 'transparent';
    $('#chemTemp').textContent = `${chem.temp.toFixed(1)}°C`;
    $('#chemState').textContent = total ? Object.keys(chem.doses).filter(k => dose(k)).map(k => reagentName(k)).join(' + ') : '等待试剂';
    $('#chemBubbles').textContent = chem.bubbles > 0 ? '产生气体' : '无明显气体';
    $('#beakerLabel').textContent = total ? `${total} 份模拟试剂` : '空烧杯';
    $('#burner').classList.toggle('on', chem.heating);
  }
  function reagentName(id) {
    return [...BASIC_REAGENTS, ...ADV_REAGENTS].find(r => r.id === id)?.name || id;
  }
  function emptyBeaker() {
    chem.doses = {}; chem.temp = 24; chem.heating = false; chem.bubbles = 0; chem.color = null; chem.logCount = 0;
    $('#reactionLog').innerHTML = '<p class="muted">烧杯已清空。反应模型不保留真实危化品状态。</p>';
    $('#bubbleLayer').innerHTML = '';
    renderBeaker();
  }

  /* ---------------- 物理 ---------------- */
  const canvas = $('#physCanvas');
  const ctx = canvas.getContext('2d');
  const phys = { bodies: [], segments: [], pendulums: [], tool: 'ball', gravity: 9.8, bounce: .55, paused: false, drag: null, rampStart: null, spawned: 0 };
  let W = 800, H = 620;

  function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    W = rect.width; H = rect.height;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function addBody(x, y, type = phys.tool) {
    if (type === 'ramp' || type === 'erase' || type === 'burst' || type === 'pendulum') return;
    const r = type === 'box' ? 22 : 16 + Math.random() * 12;
    phys.bodies.push({ type, x, y, vx: (Math.random() - .5) * 30, vy: 0, r, w: r * 1.8, h: r * 1.8, angle: 0, hue: 185 + Math.random() * 90 });
    phys.spawned++;
    state.spawned = Math.max(state.spawned, phys.spawned);
    persist();
    if (state.spawned >= 5) gainXP('phys-spawn', 70, '完成五次物体生成');
  }
  function addPendulum(x, y) {
    phys.pendulums.push({ ax: x, ay: clamp(y, 60, H * .45), len: 120 + Math.random() * 50, x, y: y + 140, vx: 0, vy: 0, r: 18 });
    gainXP('phys-pendulum', 150, '解锁并放置摆锤');
  }
  function burst(x, y) {
    for (const b of phys.bodies) {
      const dx = b.x - x, dy = b.y - y, d = Math.hypot(dx, dy) || 1;
      if (d < 220) {
        const f = (1 - d / 220) * 520;
        b.vx += dx / d * f; b.vy += dy / d * f - 80;
      }
    }
    gainXP('phys-burst', 130, '使用爆炸冲量');
  }
  function physicsStep(dt) {
    if (phys.paused) return;
    const g = phys.gravity * 22;
    for (const b of phys.bodies) {
      if (phys.drag?.body === b) continue;
      b.vy += g * dt;
      b.vx *= .998;
      b.x += b.vx * dt; b.y += b.vy * dt;
      const radius = b.type === 'box' ? Math.max(b.w, b.h) * .42 : b.r;
      if (b.x < radius) { b.x = radius; b.vx = Math.abs(b.vx) * phys.bounce; }
      if (b.x > W - radius) { b.x = W - radius; b.vx = -Math.abs(b.vx) * phys.bounce; }
      if (b.y > H - radius) {
        b.y = H - radius; b.vy = -Math.abs(b.vy) * phys.bounce; b.vx *= .94;
        if (Math.abs(b.vy) < 18) b.vy = 0;
      }
      for (const s of phys.segments) collideSegment(b, s);
    }
    collidePairs();
    for (const p of phys.pendulums) {
      p.vy += g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      let dx = p.x - p.ax, dy = p.y - p.ay, d = Math.hypot(dx, dy) || 1;
      const nx = dx / d, ny = dy / d;
      p.x = p.ax + nx * p.len; p.y = p.ay + ny * p.len;
      const radialV = p.vx * nx + p.vy * ny;
      p.vx -= radialV * nx; p.vy -= radialV * ny;
      p.vx *= .999; p.vy *= .999;
      if (p.y > H - p.r) { p.y = H - p.r; p.vy *= -.4; }
    }
  }
  function collideSegment(b, s) {
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
    const len2 = dx * dx + dy * dy || 1;
    const t = clamp(((b.x - s.x1) * dx + (b.y - s.y1) * dy) / len2, 0, 1);
    const cx = s.x1 + t * dx, cy = s.y1 + t * dy;
    let nx = b.x - cx, ny = b.y - cy;
    let d = Math.hypot(nx, ny);
    const r = b.type === 'box' ? Math.min(b.w, b.h) * .42 : b.r;
    if (d < r) {
      if (d < .001) { nx = -dy; ny = dx; d = Math.hypot(nx, ny) || 1; }
      nx /= d; ny /= d;
      b.x += nx * (r - d); b.y += ny * (r - d);
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        b.vx -= (1 + phys.bounce) * vn * nx;
        b.vy -= (1 + phys.bounce) * vn * ny;
        b.vx *= .985;
      }
    }
  }
  function collidePairs() {
    for (let i = 0; i < phys.bodies.length; i++) {
      for (let j = i + 1; j < phys.bodies.length; j++) {
        const a = phys.bodies[i], b = phys.bodies[j];
        const ra = a.type === 'box' ? a.w * .42 : a.r, rb = b.type === 'box' ? b.w * .42 : b.r;
        let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        const min = ra + rb;
        if (d > 0 && d < min) {
          const nx = dx / d, ny = dy / d, overlap = min - d;
          a.x -= nx * overlap / 2; a.y -= ny * overlap / 2;
          b.x += nx * overlap / 2; b.y += ny * overlap / 2;
          const rvx = b.vx - a.vx, rvy = b.vy - a.vy, vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            const imp = -(1 + phys.bounce) * vn / 2;
            a.vx -= imp * nx; a.vy -= imp * ny;
            b.vx += imp * nx; b.vy += imp * ny;
          }
        }
      }
    }
  }
  function draw() {
    ctx.clearRect(0, 0, W, H);
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, 'rgba(69,227,255,.06)'); grad.addColorStop(1, 'rgba(0,0,0,.12)');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(148,220,255,.12)'; ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 42) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y < H; y += 42) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(255,180,84,.75)'; ctx.lineWidth = 9; ctx.lineCap = 'round';
    for (const s of phys.segments) { ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke(); }
    if (phys.rampStart && phys.tempPoint) {
      ctx.setLineDash([8, 8]); ctx.beginPath(); ctx.moveTo(phys.rampStart.x, phys.rampStart.y); ctx.lineTo(phys.tempPoint.x, phys.tempPoint.y); ctx.stroke(); ctx.setLineDash([]);
    }
    for (const p of phys.pendulums) {
      ctx.strokeStyle = 'rgba(238,249,255,.55)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(p.ax, p.ay); ctx.lineTo(p.x, p.y); ctx.stroke();
      ctx.fillStyle = '#ffb454'; ctx.beginPath(); ctx.arc(p.ax, p.ay, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#7c5cff'; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
    for (const b of phys.bodies) {
      const g = ctx.createRadialGradient(b.x - b.r * .35, b.y - b.r * .4, 3, b.x, b.y, b.r * 1.3);
      g.addColorStop(0, `hsl(${b.hue},90%,78%)`); g.addColorStop(1, `hsl(${b.hue},72%,42%)`);
      ctx.fillStyle = g; ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2;
      if (b.type === 'box') {
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(clamp(b.vx * .002, -.5, .5));
        roundRect(-b.w / 2, -b.h / 2, b.w, b.h, 8); ctx.fill(); ctx.stroke(); ctx.restore();
      } else {
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
    requestAnimationFrame((t) => {
      const dt = Math.min(.033, (t - (phys.last || t)) / 1000); phys.last = t;
      physicsStep(dt); draw();
    });
  }
  function roundRect(x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function pointerPos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function hitBody(p) {
    for (let i = phys.bodies.length - 1; i >= 0; i--) {
      const b = phys.bodies[i];
      if (Math.hypot(p.x - b.x, p.y - b.y) < b.r + 8) return b;
    }
    return null;
  }
  function initPhysicsInput() {
    canvas.addEventListener('pointerdown', (e) => {
      const p = pointerPos(e); canvas.setPointerCapture(e.pointerId);
      if (phys.tool === 'erase') {
        const b = hitBody(p);
        if (b) phys.bodies.splice(phys.bodies.indexOf(b), 1);
        return;
      }
      if (phys.tool === 'burst') { if (!requireUnlock()) return; burst(p.x, p.y); return; }
      if (phys.tool === 'ramp') { if (!requireUnlock()) return; phys.rampStart = p; phys.tempPoint = p; return; }
      if (phys.tool === 'pendulum') { if (!requireUnlock()) return; addPendulum(p.x, p.y); return; }
      const b = hitBody(p) || (addBody(p.x, p.y), phys.bodies[phys.bodies.length - 1]);
      phys.drag = { body: b, dx: b.x - p.x, dy: b.y - p.y, lastX: p.x, lastY: p.y };
      b.vx = b.vy = 0;
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = pointerPos(e);
      if (phys.rampStart) phys.tempPoint = p;
      if (phys.drag) {
        const d = phys.drag;
        d.body.x = p.x + d.dx; d.body.y = p.y + d.dy;
        d.body.vx = (p.x - d.lastX) * 18; d.body.vy = (p.y - d.lastY) * 18;
        d.lastX = p.x; d.lastY = p.y;
      }
    });
    canvas.addEventListener('pointerup', (e) => {
      const p = pointerPos(e);
      if (phys.rampStart && phys.tempPoint) {
        const s = phys.rampStart, t = p;
        if (Math.hypot(t.x - s.x, t.y - s.y) > 35) {
          phys.segments.push({ x1: s.x, y1: s.y, x2: t.x, y2: t.y });
          gainXP('phys-ramp', 110, '放置固定斜面');
        }
        phys.rampStart = null; phys.tempPoint = null;
      }
      phys.drag = null;
    });
    $('#gravity').addEventListener('input', (e) => {
      phys.gravity = Number(e.target.value); $('#gravityVal').textContent = phys.gravity.toFixed(1);
      if (!state.gravityTouched) { state.gravityTouched = true; gainXP('phys-gravity', 50, '调整重力参数'); }
    });
    $('#bounce').addEventListener('input', (e) => { phys.bounce = Number(e.target.value); $('#bounceVal').textContent = phys.bounce.toFixed(2); });
    $('#pausePhys').addEventListener('click', (e) => { phys.paused = !phys.paused; e.target.textContent = phys.paused ? '继续' : '暂停'; });
    $('#clearPhys').addEventListener('click', () => { phys.bodies = []; phys.segments = []; phys.pendulums = []; });
    $$('[data-phys]').forEach(btn => btn.addEventListener('click', () => {
      const tool = btn.dataset.phys;
      if (['ramp', 'burst', 'pendulum'].includes(tool) && !requireUnlock()) return;
      phys.tool = tool;
      $$('[data-phys]').forEach(b => b.classList.toggle('on', b === btn));
      canvas.style.cursor = tool === 'erase' ? 'not-allowed' : 'crosshair';
    }));
  }

  /* ---------------- UI / 解锁 / 任务 ---------------- */
  const CHEM_MISSIONS = [
    { key: 'chem-dissolve', title: '溶解实验', desc: '加入清水和食盐，然后点击搅拌。', xp: 60 },
    { key: 'chem-gas', title: '二氧化碳气泡', desc: '混合白醋与小苏打。', xp: 80 },
    { key: 'chem-gravity', title: '温度变化', desc: '点燃酒精灯并观察温度上升。', xp: 50 },
    { key: 'chem-neutral', title: '中和放热（进阶）', desc: '混合稀盐酸与氢氧化钠。', xp: 140, adv: true },
    { key: 'chem-hydrogen', title: '金属与酸（进阶）', desc: '混合镁条和稀盐酸。', xp: 140, adv: true }
  ];
  const PHYS_MISSIONS = [
    { key: 'phys-spawn', title: '生成 5 个物体', desc: '在画布中连续添加小球或方块。', xp: 70 },
    { key: 'phys-gravity', title: '改变重力', desc: '拖动重力滑块，观察下落差异。', xp: 50 },
    { key: 'phys-ramp', title: '搭建斜面（进阶）', desc: '解锁后选择斜面并拖拽生成。', xp: 110, adv: true },
    { key: 'phys-burst', title: '爆炸冲量（进阶）', desc: '解锁后在物体附近点击施加冲量。', xp: 130, adv: true },
    { key: 'phys-pendulum', title: '放置摆锤（进阶）', desc: '解锁后点击画布生成摆锤。', xp: 150, adv: true }
  ];
  function renderMissions() {
    const render = (list, el) => el.innerHTML = list.map(m => `
      <div class="mission-card ${state.done[m.key] ? 'done' : ''}">
        <em>${state.done[m.key] ? '已完成' : `+${m.xp}`}</em>
        <b>${m.title}${m.adv && !state.unlocked ? ' 🔒' : ''}</b>
        <span>${m.desc}</span>
      </div>`).join('');
    render(CHEM_MISSIONS, $('#chemMissions'));
    render(PHYS_MISSIONS, $('#physMissions'));
    $('#advancedChemGroup').classList.toggle('locked', !state.unlocked);
    $('#advancedPhysGroup').classList.toggle('locked', !state.unlocked);
    $('#openUnlock').textContent = state.unlocked ? '进阶器材已解锁' : '解锁更多器材';
  }
  function requireUnlock() {
    if (state.unlocked) return true;
    openUnlock();
    return false;
  }
  let followTimer = 0, linkOpened = false, seconds = 5;
  function openUnlock() {
    $('#unlockModal').classList.add('open');
    $('#douyinLink').href = DOUYIN_URL;
    seconds = 5; linkOpened = false;
    const btn = $('#confirmFollow');
    btn.disabled = true;
    btn.innerHTML = '请先打开抖音并等待 <span id="followCount">5</span>s';
    clearInterval(followTimer);
    followTimer = setInterval(() => {
      seconds--;
      const c = $('#followCount');
      if (c) c.textContent = Math.max(0, seconds);
      if (seconds <= 0) {
        clearInterval(followTimer);
        btn.disabled = !linkOpened;
        btn.textContent = linkOpened ? '我已关注作者，解锁器材' : '请先点击打开抖音链接';
      }
    }, 1000);
  }
  function closeUnlock() { $('#unlockModal').classList.remove('open'); clearInterval(followTimer); }

  function initUI() {
    $('#basicReagents').innerHTML = BASIC_REAGENTS.map(r => `<button class="reagent-btn" data-reagent="${r.id}">${r.name}<small>${r.formula}</small></button>`).join('');
    $('#advancedReagents').innerHTML = ADV_REAGENTS.map(r => `<button class="reagent-btn" data-reagent="${r.id}">${r.name}<small>${r.formula}</small></button>`).join('');
    document.querySelectorAll('[data-reagent]').forEach(btn => btn.addEventListener('click', () => {
      const r = [...BASIC_REAGENTS, ...ADV_REAGENTS].find(x => x.id === btn.dataset.reagent);
      addReagent(r);
    }));
    $('#heatBtn').addEventListener('click', () => {
      chem.heating = !chem.heating;
      if (chem.heating) {
        addLog('酒精灯点燃，温度开始上升。', 'warn');
        const heatLoop = setInterval(() => {
          if (!chem.heating) return clearInterval(heatLoop);
          chem.temp = clamp(chem.temp + .8, 24, 82);
          if (chem.temp > 55 && dose('water')) chem.bubbles = Math.max(chem.bubbles, 3);
          if (chem.temp >= 82) { chem.heating = false; addLog('达到简化模型温度上限，停止加热。', 'warn'); }
          renderBeaker();
        }, 350);
        gainXP('chem-gravity', 50, '完成加热观察');
      } else addLog('停止加热。', '');
      renderBeaker();
    });
    $('#stirBtn').addEventListener('click', () => { react(true); toast('已搅拌'); });
    $('#emptyBeaker').addEventListener('click', emptyBeaker);
    $('#openUnlock').addEventListener('click', () => state.unlocked ? toast('进阶器材已随账号保存') : openUnlock());
    $('#closeUnlock').addEventListener('click', closeUnlock);
    $('#douyinLink').addEventListener('click', () => {
      linkOpened = true;
      toast('请在打开的抖音页面完成关注，然后返回');
      if (seconds <= 0) $('#confirmFollow').disabled = false;
    });
    $('#confirmFollow').addEventListener('click', () => {
      if (!linkOpened || seconds > 0) return;
      state.unlocked = true; persist(); renderMissions(); closeUnlock();
      toast('荣誉解锁成功，进阶器材已保存');
    });
    $('#unlockModal').addEventListener('click', (e) => { if (e.target.id === 'unlockModal') closeUnlock(); });
    $$('.lab-tabs button').forEach(btn => btn.addEventListener('click', () => {
      $$('.lab-tabs button').forEach(b => b.classList.toggle('on', b === btn));
      const tab = btn.dataset.tab;
      $$('.lab-panel').forEach(p => p.classList.add('hidden'));
      $(`#panel-${tab}`).classList.remove('hidden');
      if (tab === 'phys') setTimeout(resizeCanvas, 60);
    }));
    $('#guideList').innerHTML = [
      '白醋 + 小苏打：观察 CO₂ 气泡与温度下降。',
      '清水 + 食盐后搅拌：观察溶解。',
      '解锁进阶器材后尝试中和、制氢和金属置换。',
      '物理沙盒中添加物体、调整重力与弹性，再拖拽抛掷。',
      '进阶装置可搭建斜面、施加爆炸冲量或放置摆锤。',
      '实验积分和解锁状态通过登录账号保存到服务器；未登录时保存在当前浏览器。'
    ].map(x => `<li>${x}</li>`).join('');
  }

  async function boot() {
    await load();
    $('#labXP').textContent = state.xp;
    initUI();
    renderMissions();
    renderBeaker();
    resizeCanvas();
    initPhysicsInput();
    requestAnimationFrame(draw);
    window.addEventListener('resize', resizeCanvas);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
