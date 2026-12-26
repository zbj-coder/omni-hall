/* 万象实验室：简化串联电路分析器与元件符号板。 */
(function () {
  'use strict';
  if (window.__omniCircuitLab) return;
  window.__omniCircuitLab = true;

  const canvas = document.getElementById('circuitCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const voltageEl = document.getElementById('circuitVoltage');
  const resistanceEl = document.getElementById('circuitResistance');
  const voltageVal = document.getElementById('circuitVoltageVal');
  const resistanceVal = document.getElementById('circuitResistanceVal');
  const switchBtn = document.getElementById('circuitSwitch');
  const clearBtn = document.getElementById('circuitClear');
  const readout = document.getElementById('circuitReadout');

  let W = 760, H = 620;
  let closed = false;
  let selected = 'battery';
  let dots = [];
  let placed = [];

  const SYMBOLS = {
    battery: '电源', bulb: '灯泡', resistor: '电阻', switch: '开关',
    ammeter: '电流表', voltmeter: '电压表'
  };

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    W = Math.max(320, rect.width); H = Math.max(420, rect.height);
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function wire(points) {
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.stroke();
  }

  function label(text, x, y, color = '#9defff', size = 13) {
    ctx.fillStyle = color;
    ctx.font = `900 ${size}px "Microsoft YaHei", system-ui`;
    ctx.textAlign = 'center';
    ctx.fillText(text, x, y);
    ctx.textAlign = 'left';
  }

  function drawBattery(x, y) {
    ctx.strokeStyle = '#eaf9ff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x, y - 34); ctx.lineTo(x, y - 12); ctx.moveTo(x - 18, y - 12); ctx.lineTo(x + 18, y - 12); ctx.stroke();
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(x - 11, y + 4); ctx.lineTo(x + 11, y + 4); ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x, y + 4); ctx.lineTo(x, y + 34); ctx.stroke();
    label('+', x + 28, y - 8, '#6dffb0'); label('−', x + 28, y + 12, '#ff8a8a');
    label(`${Number(voltageEl.value).toFixed(1)} V`, x, y + 58);
  }

  function drawResistor(x, y) {
    ctx.strokeStyle = '#ffcf6b'; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x - 48, y); ctx.lineTo(x - 34, y);
    for (let i = 0; i < 6; i++) ctx.lineTo(x - 28 + i * 11, y + (i % 2 ? -11 : 11));
    ctx.lineTo(x + 34, y); ctx.lineTo(x + 48, y); ctx.stroke();
    label(`R=${resistanceEl.value}Ω`, x, y - 24, '#ffcf6b');
  }

  function drawBulb(x, y, on, current) {
    ctx.strokeStyle = '#eaf9ff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x - 48, y); ctx.lineTo(x - 22, y); ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 23, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - 15, y - 15); ctx.lineTo(x + 15, y + 15); ctx.moveTo(x + 15, y - 15); ctx.lineTo(x - 15, y + 15); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 22, y); ctx.lineTo(x + 48, y); ctx.stroke();
    if (on && current > 0.02) {
      const glow = ctx.createRadialGradient(x, y, 4, x, y, 70);
      glow.addColorStop(0, 'rgba(255,230,130,.5)'); glow.addColorStop(1, 'rgba(255,200,80,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, 70, 0, Math.PI * 2); ctx.fill();
    }
    label('灯泡 L', x, y + 52);
  }

  function drawSwitch(x, y) {
    ctx.strokeStyle = '#eaf9ff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x - 48, y); ctx.lineTo(x - 18, y); ctx.moveTo(x + 18, y); ctx.lineTo(x + 48, y); ctx.stroke();
    ctx.beginPath(); ctx.arc(x - 18, y, 4, 0, Math.PI * 2); ctx.arc(x + 18, y, 4, 0, Math.PI * 2); ctx.fillStyle = '#eaf9ff'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(x - 18, y); ctx.lineTo(closed ? x + 18 : x + 12, closed ? y : y - 28); ctx.stroke();
    label(closed ? '开关闭合' : '开关断开', x, y - 42, closed ? '#6dffb0' : '#ff9a9a');
  }

  function drawMeter(x, y, text, sub, color) {
    ctx.strokeStyle = color; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x, y, 25, 0, Math.PI * 2); ctx.stroke();
    label(text, x, y + 5, color, 15);
    label(sub, x, y + 48, '#c8dce8', 11);
  }

  function drawPlaced() {
    for (const p of placed) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.strokeStyle = 'rgba(157,239,255,.75)'; ctx.lineWidth = 2;
      ctx.strokeRect(-34, -22, 68, 44);
      label(SYMBOLS[p.type] || p.type, 0, 5, '#9defff', 12);
      ctx.restore();
    }
  }

  function pathPoint(t) {
    const x1 = 110, y1 = 150, x2 = W - 110, y2 = H - 150;
    const perimeter = 2 * ((x2 - x1) + (y2 - y1));
    let d = (t % 1) * perimeter;
    if (d < x2 - x1) return [x1 + d, y1];
    d -= x2 - x1;
    if (d < y2 - y1) return [x2, y1 + d];
    d -= y2 - y1;
    if (d < x2 - x1) return [x2 - d, y2];
    d -= x2 - x1;
    return [x1, y2 - d];
  }

  function draw(time = 0) {
    if (!canvas.isConnected) return;
    if (canvas.width < 10) resize();
    const U = Number(voltageEl.value);
    const R = Number(resistanceEl.value);
    const bulbR = 6;
    const totalR = R + bulbR;
    const I = closed ? U / totalR : 0;
    const P = U * I;
    const bulbP = I * I * bulbR;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(69,227,255,.045)';
    for (let x = 0; x < W; x += 38) ctx.fillRect(x, 0, 1, H);
    for (let y = 0; y < H; y += 38) ctx.fillRect(0, y, W, 1);

    const xL = 110, xR = W - 110, yT = 150, yB = H - 150;
    ctx.strokeStyle = closed ? 'rgba(109,255,176,.72)' : 'rgba(234,249,255,.42)';
    ctx.lineWidth = 4; ctx.lineCap = 'round';
    wire([[xL, yT], [xR, yT], [xR, yB], [xL, yB], [xL, yT]]);

    // 用底色块遮住导线交叉，再绘制元件。
    const items = [
      ['battery', xL, H / 2], ['switch', W * .31, yT], ['resistor', W * .55, yT],
      ['bulb', W * .78, yT], ['ammeter', W * .72, yB], ['voltmeter', W * .30, yB]
    ];
    for (const [, x, y] of items) {
      ctx.fillStyle = '#0b1822';
      ctx.beginPath(); ctx.roundRect(x - 58, y - 42, 116, 84, 16); ctx.fill();
    }
    drawBattery(xL, H / 2);
    drawSwitch(W * .31, yT);
    drawResistor(W * .55, yT);
    drawBulb(W * .78, yT, closed, I);
    drawMeter(W * .72, yB, `${I.toFixed(2)}A`, '电流表串联', '#6dffb0');
    drawMeter(W * .30, yB, `${U.toFixed(1)}V`, '电压表并联示意', '#7cc7ff');

    if (closed && I > .01) {
      const speed = Math.min(.22, I * .018);
      for (let i = 0; i < 18; i++) {
        const [x, y] = pathPoint(time * speed / 1000 + i / 18);
        ctx.fillStyle = '#8dffc0';
        ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
      }
    }
    drawPlaced();
    label('最简串联回路：电源 → 开关 → 电阻 → 灯泡 → 电流表', W / 2, 54, '#c8dce8', 13);
    label('提示：左侧元件按钮可放置符号；点击“闭合/断开开关”观察电流变化。', W / 2, H - 54, '#8da7b8', 12);

    readout.textContent = closed
      ? `通路状态：闭合\n电源电压 U = ${U.toFixed(1)} V\n外接电阻 R = ${R.toFixed(1)} Ω\n灯泡等效电阻 ≈ ${bulbR} Ω\n总电阻 R总 ≈ ${totalR.toFixed(1)} Ω\n电流 I = U/R总 ≈ ${I.toFixed(2)} A\n电源总功率 P = UI ≈ ${P.toFixed(2)} W\n灯泡功率 P灯 ≈ ${bulbP.toFixed(2)} W`
      : `通路状态：断路\n电流 I = 0 A\n\n闭合开关后，将按欧姆定律\nI = U / (R + R灯) 进行简化计算。`;

    requestAnimationFrame(draw);
  }

  document.querySelectorAll('#circuitTray [data-circuit]').forEach(btn => {
    btn.addEventListener('click', () => {
      selected = btn.dataset.circuit;
      if (selected === 'switch') {
        closed = !closed;
        switchBtn.textContent = closed ? '断开开关' : '闭合开关';
      }
    });
  });
  switchBtn.addEventListener('click', () => {
    closed = !closed;
    switchBtn.textContent = closed ? '断开开关' : '闭合开关';
  });
  clearBtn.addEventListener('click', () => { placed = []; });
  canvas.addEventListener('click', (e) => {
    const rect = canvas.getBoundingClientRect();
    if (['battery', 'resistor', 'bulb', 'ammeter', 'voltmeter'].includes(selected)) {
      placed.push({ type: selected, x: e.clientX - rect.left, y: e.clientY - rect.top });
    }
  });
  voltageEl.addEventListener('input', () => voltageVal.textContent = `${voltageEl.value}V`);
  resistanceEl.addEventListener('input', () => resistanceVal.textContent = `${resistanceEl.value}Ω`);
  window.addEventListener('resize', resize);
  document.addEventListener('click', (e) => {
    if (e.target?.dataset?.tab === 'circuit') setTimeout(resize, 80);
  });

  resize();
  requestAnimationFrame(draw);
})();
