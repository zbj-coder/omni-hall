import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { chromium } from '/workspace/know-your-schedule-upgrade/05_应用程序/node_modules/playwright/index.mjs';
import { createGameServer } from '../server/index.js';

const game = createGameServer();
const title = '昆仑羽刃';
const CAMERA_MODES = ['behind', 'broadcast', 'low', 'sideline'];
const COURT_THEMES = ['open', 'neon', 'campus', 'open'];
const errors = [];
const report = message => {
  errors.push(message);
  console.error(message);
};
game.wss.on('error', e => report('WS server: ' + e.message));
game.wss.on('connection', socket => socket.on('error', e => report('WS client: ' + e.message)));

function observe(page, name) {
  const log = { sent: [], received: [], sockets: [], closing: false };
  const fail = message => report(`[${name}] ${message}`);
  page.on('console', msg => {
    if (msg.type() === 'error') fail(`console.error ${msg.location().url} ${msg.text()}`);
  });
  page.on('pageerror', e => fail('pageerror ' + e.stack));
  page.on('requestfailed', r => fail(`requestfailed ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', r => { if (r.status() >= 400) fail(`HTTP ${r.status()} ${r.url()}`); });
  page.on('crash', () => fail('page crashed'));
  page.on('websocket', ws => {
    log.sockets.push(ws);
    ws.on('socketerror', e => fail(`WS ${ws.url()} ${e}`));
    ws.on('close', () => { if (!log.closing) fail('WS 意外断开 ' + ws.url()); });
    for (const [event, frames] of [['framesent', log.sent], ['framereceived', log.received]]) {
      ws.on(event, ({ payload }) => {
        try {
          const msg = JSON.parse(payload);
          if (msg.type === 'error') fail('WS ' + payload);
          frames.push(msg);
        } catch { fail('WS 无效消息 ' + payload); }
      });
    }
  });
  return log;
}

async function checkCanvas(page) {
  // 在游戏渲染后的同一帧采样，避免 WebGL 默认在合成后清空帧缓冲区。
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#game-canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl || gl.isContextLost() || !gl.drawingBufferWidth || !gl.drawingBufferHeight) return false;
    const sample = new OffscreenCanvas(64, 64).getContext('2d');
    sample.drawImage(canvas, 0, 0, 64, 64);
    const { data } = sample.getImageData(0, 0, 64, 64);
    let court = 0, bright = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = data.subarray(i, i + 3);
      if (g > 40 && g > r * 1.4 && g > b * 1.1) court++;
      if (r + g + b > 360) bright++;
    }
    return court > 150 && bright > 5;
  });
}

async function viewportBox(page, { width, height }, selector) {
  const b = await page.locator(selector).boundingBox();
  assert(b && b.width > 0 && b.height > 0 && b.x >= 0 && b.y >= 0 &&
    b.x + b.width <= width && b.y + b.height <= height, selector + ' 越界或不可见 ' + JSON.stringify(b));
  return b;
}

function boxesOverlap(a, b) {
  return !(a.x + a.width <= b.x || b.x + b.width <= a.x ||
    a.y + a.height <= b.y || b.y + b.height <= a.y);
}

async function checkSpeedRadar(page, viewport, name, mobile, expectedKmh = null) {
  const radar = page.locator('#hud-speed-radar');
  await radar.waitFor({ state: 'visible' });
  assert(await radar.isVisible(), `${name} 测速仪不可见`);
  const text = (await radar.innerText()).replace(/\s+/g, ' ').trim();
  const match = text.match(/(\d+)\s*km\/h/i);
  assert(match && Number(match[1]) > 0, `${name} 测速仪缺少有效球速: ${text}`);
  if (expectedKmh !== null) {
    assert.equal(Number(match[1]), Math.round(expectedKmh), `${name} 测速仪未显示期望球速 ${expectedKmh}: ${text}`);
  }
  const radarBox = await viewportBox(page, viewport, '#hud-speed-radar');
  const checks = [
    ['#hud', '#hud', true],
    ...(mobile ? [['.joy-base', '.joy-base', true]] : []),
    // 短暂游戏特效（击球品质浮字、机位微提示）会自然闪现，不作为测速仪遮挡判据。
    ...['clear', 'drive', 'drop', 'smash'].map(shot => [`[data-shot="${shot}"]`, `[data-shot="${shot}"]`, true]),
    ['表情条', '#emote-picker', false],
    ['新手引导', '#tutorial-overlay', false],
    ['重连提示', '#hud-reconnect-banner', false],
  ];
  for (const [label, selector, required] of checks) {
    let box;
    if (required) {
      box = await viewportBox(page, viewport, selector);
    } else {
      const loc = page.locator(selector);
      if (!(await loc.isVisible())) continue;
      box = await loc.boundingBox();
      assert(box && box.width > 0 && box.height > 0 &&
        box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height,
        `${name} ${selector} 越界或不可见 ${JSON.stringify(box)}`);
    }
    assert(!boxesOverlap(radarBox, box), `${name} #hud-speed-radar 与 ${label} 重叠 ` +
      `${JSON.stringify(radarBox)} vs ${JSON.stringify(box)}`);
  }
  return { box: radarBox, value: Number(match[1]), text };
}

async function waitRadarLatestShot(page, name) {
  await page.waitForFunction(() => {
    const radar = document.querySelector('#hud-speed-radar');
    if (!radar || radar.hidden) return false;
    const value = parseInt(document.querySelector('#hud-speed-value')?.textContent || '', 10);
    const s = window.__game.getState();
    const text = radar.innerText || '';
    return /\d+\s*km\/h/i.test(text) && Number.isFinite(s.lastShotSpeedKmh) &&
      s.lastShotSpeedKmh > 0 && value === Math.round(s.lastShotSpeedKmh) &&
      Number(getComputedStyle(radar).opacity) > 0.9;
  });
  const snap = await page.evaluate(() => {
    const radar = document.querySelector('#hud-speed-radar');
    const value = parseInt(document.querySelector('#hud-speed-value')?.textContent || '', 10);
    return {
      hidden: !radar || radar.hidden,
      text: radar?.innerText || '',
      opacity: radar ? Number(getComputedStyle(radar).opacity) : 0,
      value,
      expected: window.__game.getState().lastShotSpeedKmh,
    };
  });
  assert(!snap.hidden && /\d+\s*km\/h/i.test(snap.text), `${name} 真实对打测速仪未显示: ${snap.text}`);
  assert(snap.opacity > 0.9, `${name} 真实对打测速仪透明度异常: ${snap.opacity}`);
  assert.equal(snap.value, Math.round(snap.expected), `${name} 测速仪未同步最近一次击球球速`);
}

async function checkLayout(page, viewport, mobile) {
  const { width, height } = viewport;
  const box = selector => viewportBox(page, viewport, selector);
  const hud = await box('#hud');
  assert(hud.y < height / 5);
  for (const selector of ['.hud-score', '#hud-rally', '#btn-camera', '#hud-mute-btn', '#hud-exit-btn']) await box(selector);
  if (!mobile) return;
  const controls = ['.joy-base', ...['clear', 'drive', 'drop', 'smash'].map(s => `[data-shot="${s}"]`)];
  const boxes = await Promise.all(controls.map(box));
  boxes.forEach((a, i) => {
    assert(a.y > height / 2 && (i === 0 ? a.x + a.width <= width / 2 : a.x >= width / 2), controls[i]);
    for (let j = 0; j < i; j++) {
      const b = boxes[j];
      assert(a.x + a.width <= b.x || b.x + b.width <= a.x ||
        a.y + a.height <= b.y || b.y + b.height <= a.y, controls[i] + ' 与 ' + controls[j] + ' 重叠');
    }
  });
  console.log('✓ HUD、摇杆和四个击球键均在视口内，控件两两无重叠');
  return boxes;
}

const state = page => page.evaluate(() => window.__game.getState());

async function checkCareerModes(page, click) {
  const profile = () => page.evaluate(() => window.__game.getProfile());
  await page.locator('#profile-banner').waitFor({ state: 'visible' });
  const original = await profile();
  await click('[data-character="zhangli"]');
  assert.equal((await profile()).characterId, 'zhangli');
  const baseSpeed = (await state(page)).nearPlayer.moveSpeedScale;
  await click('[data-racket="aero"]');
  const selected = await profile();
  assert.deepEqual(selected, { ...original, characterId: 'zhangli', racketId: 'aero' });
  const speed = (await state(page)).nearPlayer.moveSpeedScale;
  assert(speed > baseSpeed, '破风速挥拍未立即应用');
  const saved = await page.evaluate(async () => (await import('/src/profile.js')).loadProfile());
  assert.deepEqual(saved, selected, '选配未持久化');

  for (const mode of ['training', 'tournament', 'daily']) {
    await click(`#start-${mode}-btn`);
    await page.locator('#hud').waitFor();
    await page.locator('#hud-mode-badge').waitFor();
    await checkCanvas(page);
    const s = await state(page);
    assert.equal(s.mode, mode);
    assert.equal(s.nearPlayer.moveSpeedScale, speed);
    assert.equal(s.difficulty, mode === 'tournament' ? 'club' : 'provincial');
    if (mode === 'training') {
      assert.equal(s.server, 'far');
      await page.waitForFunction(() => {
        const { phase, shuttle } = window.__game.getState();
        return phase === 'rally' && shuttle.inFlight && shuttle.lastHitter === 'far';
      });
    } else {
      assert.equal(s.phase, 'serve');
      if (mode === 'tournament') assert.equal(s.tournamentRound, 0);
      else assert.match(s.dailyDateKey, /^\d{4}-\d{2}-\d{2}$/);
    }
    await click('#hud-exit-btn');
    await page.locator('#home-screen').waitFor();
    assert.equal((await state(page)).mode, 'idle');
    assert.deepEqual(await profile(), selected, '中途退出不应结算');
    assert.deepEqual(errors, []);
  }
  await click(`[data-character="${original.characterId}"]`);
  await click(`[data-racket="${original.racketId}"]`);
  assert.deepEqual(await profile(), original);
  console.log('✓ 生涯档案、张力与破风速挥拍、接杀特训、锦标赛、每日挑战');
}

async function checkMobileSettings(page) {
  const modal = page.locator('#settings-modal');
  const controlMode = () => page.evaluate(() => window.__game.getSettings().controlMode);
  assert.equal(await controlMode(), 'dual');
  await page.locator('#hud-settings-btn').tap();
  await modal.waitFor();
  await modal.locator('[data-setting-control="onehand"]').tap();
  assert.equal(await controlMode(), 'onehand');
  assert(await page.locator('.mode-onehand').count() > 0, '单手模式样式未生效');

  await modal.locator('[data-setting-control="dual"]').tap();
  await modal.locator('#close-settings-btn').tap();
  await modal.waitFor({ state: 'hidden' });
  assert.equal(await controlMode(), 'dual');
  assert.equal(await page.locator('.mode-onehand').count(), 0);
  assert.equal((await state(page)).phase, 'serve');
  assert.deepEqual(errors, []);
  console.log('✓ 手机设置：经典双控 → 单手拇指 → 经典双控，弹窗已关闭');
}

async function checkCameraModes(page, click, name, targetMode, viewport, mobile) {
  const btn = page.locator('#btn-camera');
  await btn.waitFor({ state: 'visible' });
  assert.equal((await state(page)).cameraMode, 'behind', `${name} 初始机位应为 behind`);
  assert.deepEqual(errors, []);

  // 1) 通过点击局内 #btn-camera 按钮循环切换并验证 4 种机位（behind → broadcast → low → sideline → behind）
  for (const expected of ['broadcast', 'low', 'sideline', 'behind']) {
    await click('#btn-camera');
    assert.equal((await state(page)).cameraMode, expected, `${name} 点击 #btn-camera 未切换到 ${expected}`);
    await checkSpeedRadar(page, viewport, name, mobile);
    assert.deepEqual(errors, []);
  }
  await btn.evaluate(el => el.blur?.());

  // 2) 通过 window.__game.setCameraMode(...) 依次切换并验证 4 种机位（behind → broadcast → low → sideline）
  for (const mode of CAMERA_MODES) {
    await page.evaluate(m => window.__game.setCameraMode(m), mode);
    assert.equal((await state(page)).cameraMode, mode, `${name} setCameraMode(${mode}) 未生效`);
    await checkSpeedRadar(page, viewport, name, mobile);
    assert.deepEqual(errors, []);
  }

  // 3) 切回目标展示机位（手机端 behind、PC 端 broadcast），等待 550ms 让 0.45s 运镜插值完全到位
  await page.evaluate(m => window.__game.setCameraMode(m), targetMode);
  assert.equal((await state(page)).cameraMode, targetMode, `${name} 切回机位 ${targetMode} 失败`);
  await page.waitForTimeout(550);
  assert.equal((await state(page)).phase, 'serve');
  await checkCanvas(page);
  await checkSpeedRadar(page, viewport, name, mobile);
  assert.deepEqual(errors, []);
  console.log(`✓ ${name} 4 机位切换（#btn-camera + setCameraMode: ${CAMERA_MODES.join(' → ')}），当前展示机位：${targetMode}`);
}

async function checkBroadcastV2(page, viewport, name, mobile) {
  // 1) 发球权指示标（#hud-serve-near 或 #hud-serve-far）有且仅有一个处于 .active
  const activeServeCount = await page.locator('#hud-serve-near.active, #hud-serve-far.active').count();
  assert.equal(activeServeCount, 1, `${name} 发球权指示标应有且仅有一个 .active，实际 ${activeServeCount}`);
  const s = await state(page);
  const expectedServe = s.server === 'far' ? '#hud-serve-far' : '#hud-serve-near';
  const otherServe = s.server === 'far' ? '#hud-serve-near' : '#hud-serve-far';
  assert.equal(await page.locator(`${expectedServe}.active`).count(), 1, `${name} ${expectedServe} 应处于 .active`);
  assert.equal(await page.locator(`${otherServe}.active`).count(), 0, `${name} ${otherServe} 不应处于 .active`);

  // 2) 触发实时球速测速仪 Demo，断言可见、内容正确、在视口内且不遮挡其他 UI
  const radar = page.locator('#hud-speed-radar');
  await page.evaluate(() => window.__game.showSpeedRadarDemo(348, 'smash'));
  await radar.waitFor({ state: 'visible' });
  const radarText = await radar.innerText();
  assert(radarText.includes('348'), `${name} 测速仪缺少 348: ${radarText}`);
  assert(/km\/h/i.test(radarText), `${name} 测速仪缺少 km/h: ${radarText}`);
  await checkSpeedRadar(page, viewport, name, mobile, 348);

  // 3) 依次切换 3 套主题（open → neon → campus → open）并渲染数帧，断言测速仪持续可见、无遮挡且 0 error
  for (const theme of COURT_THEMES) {
    const applied = await page.evaluate(t => window.__game.setTheme(t), theme);
    assert.equal(applied, theme, `${name} setTheme(${theme}) 未生效: ${applied}`);
    await page.evaluate(() => new Promise(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }));
    assert.equal((await state(page)).courtTheme, theme, `${name} 主题状态应为 ${theme}`);
    await checkSpeedRadar(page, viewport, name, mobile, 348);
    assert.deepEqual(errors, []);
  }
  await checkCanvas(page);
  assert.deepEqual(errors, []);
  console.log(`✓ ${name} v2.0 验收：发球权标 .active、测速仪 348 km/h 无遮挡、3 主题切换 (${COURT_THEMES.join(' → ')}) 0 error`);
}

async function checkReplay(page, viewport, mobile) {
  const overlay = page.locator('#replay-overlay');
  assert.equal(await page.evaluate(() => window.__game.triggerReplayDemo()), true);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.equal(await page.evaluate(() => window.__game.isReplaying()), true);
  assert(await overlay.isVisible(), '回放浮层未显示');
  const text = await overlay.innerText();
  assert.match(text, /REPLAY/);
  assert.match(text, /km\/h/);
  await viewportBox(page, viewport, '#replay-overlay');

  if (mobile) await overlay.tap();
  else await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.__game.isReplaying()), false);
  assert(await overlay.isHidden(), '跳过后回放浮层仍可见');
  const s = await state(page);
  assert(s.phase === 'serve' && !s.shuttle.inFlight && s.rallyCount === 0, '跳过回放误触发发球');
  assert.deepEqual(errors, []);
  console.log(`✓ ${viewport.width}×${viewport.height} 精彩回放浮层、球速及${mobile ? '点击' : 'Escape'}跳过`);
}

async function rally(page, boxes) {
  const mobile = Boolean(boxes);
  const touch = mobile && await page.context().newCDPSession(page);
  try {
    const tap = b => page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    if (mobile) await tap(boxes[4]);
    else await page.keyboard.press('Space');
    await page.waitForFunction(() => {
      const s = window.__game.getState();
      return s.phase === 'rally' && s.rallyCount === 1 && s.shuttle.inFlight &&
        s.shuttle.shotType === 'serve' && s.shuttle.lastHitter === 'near' && s.shuttle.vel.z < 0;
    });
    const start = await page.evaluate(() => performance.now());

    // 仅从 getState 读取落点和击球窗口，走位和击球全部通过浏览器输入。
    for (let count = 2; count <= 8; count += 2) {
      // 使用命中等待条件的同一帧快照，避免跨帧读取错过回球起点。
      const reply = await page.waitForFunction(n => {
        const s = window.__game.getState();
        if (s.phase !== 'rally' || (s.rallyCount === n && s.landing?.side === 'near')) return s;
      }, count, { timeout: 60000 });
      const { phase, shuttle, nearPlayer, landing } = await reply.jsonValue();
      await reply.dispose();
      assert.equal(phase, 'rally', '未等到 AI 回球');
      assert.equal(shuttle.lastHitter, 'far');
      assert(shuttle.inFlight && shuttle.vel.z > 0);
      const dx = landing.x - nearPlayer.x;
      const dz = Math.max(0.7, landing.z - 0.65) - nearPlayer.z;
      const distance = Math.hypot(dx, dz);
      const keys = [];
      if (Math.abs(dx) > 0.65) keys.push(dx > 0 ? 'd' : 'a');
      if (Math.abs(dz) > 0.65) keys.push(dz > 0 ? 's' : 'w');
      if (mobile && distance > 0.65) {
        const { x, y, width } = boxes[0];
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{
          x: x + width / 2 + 42 * dx / distance, y: y + width / 2 + 42 * dz / distance,
        }] });
      } else if (!mobile) {
        for (const key of keys) await page.keyboard.down(key);
      }
      await page.waitForFunction(({ x, z, dx, dz, distance }) => {
        const s = window.__game.getState();
        const p = s.nearPlayer;
        return s.phase !== 'rally' || s.hitWindow.canHit ||
          (p.x - x) * dx + (p.z - z) * dz >= distance * (distance - 0.65);
      }, { ...nearPlayer, dx, dz, distance });
      if (mobile && distance > 0.65) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else if (!mobile) {
        for (const key of keys) await page.keyboard.up(key);
      }
      await page.waitForFunction(() => {
        const s = window.__game.getState();
        return s.phase !== 'rally' || s.hitWindow.canHit;
      });
      if (mobile) await tap(boxes[1]);
      else await page.keyboard.press('j');
      const shot = await state(page);
      assert.equal(shot.rallyCount, count + 1, '玩家未能在击球窗口回击');
      assert.equal(shot.shuttle.lastHitter, 'near');
      assert(shot.shuttle.inFlight && shot.shuttle.vel.z < 0);
      if (count === 2) {
        assert(Math.hypot(shot.nearPlayer.x - nearPlayer.x, shot.nearPlayer.z - nearPlayer.z) > 0.1,
          '走位输入未生效');
      }
      console.log(`  第 ${count} 拍 AI ${shuttle.shotType} → 第 ${count + 1} 拍玩家 ${shot.shuttle.shotType}`);

      // 快速设备上若 AI 提前回球，继续接下一拍。只在本方回击后、HUD 已刷新时截屏。
      const ready = await page.waitForFunction(({ start, count }) => {
        const s = window.__game.getState();
        if (s.phase !== 'rally') return 'ended';
        if (s.rallyCount > count + 1) return 'next';
        const elapsed = performance.now() - start;
        const hud = parseInt(document.querySelector('#hud-rally').textContent, 10);
        if (elapsed >= 3000 && s.shuttle.inFlight && s.shuttle.pos.y > 1 && hud === s.rallyCount) {
          return Math.round(elapsed);
        }
      }, { start, count });
      const result = await ready.jsonValue();
      await ready.dispose();
      assert.notEqual(result, 'ended', '截屏前回合结束');
      if (result === 'next') continue;
      console.log(`✓ 连续 ${count + 1} 拍，发球后对打 ${result} ms`);
      return;
    }
    assert.fail('没有捕获到持续至少 3 秒的多拍回合');
  } finally {
    if (touch) await touch.detach().catch(() => {});
  }
}

async function room(page, log, origin) {
  await page.locator('#hud-exit-btn').tap();
  await page.locator('#home-screen').waitFor();
  await page.getByRole('button', { name: '创建好友房' }).tap();
  const label = page.locator('#waiting-modal #waiting-room-code');
  await label.waitFor();
  const code = await label.innerText();
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  const s = await state(page);
  assert(s.connected && s.roomId === code);
  assert.equal(log.sockets.length, 1);
  assert.equal(log.sockets[0].url(), origin.replace('http:', 'ws:') + '/ws');
  assert(!log.sockets[0].isClosed());
  assert(log.sent.some(m => m.type === 'create_room'));
  assert(log.received.some(m => m.type === 'room_created' && m.roomId === code));
  assert.equal(game.getStats().rooms, 1);
  console.log('✓ WebSocket 已连接，服务端与等待弹窗房间码一致', code);
}

async function run(origin, name, viewport) {
  const mobile = name === 'mobile';
  const deviceScaleFactor = 2;
  const browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome',
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-zygote',
      ...(process.env.E2E_SINGLE_PROCESS === '1' ? ['--single-process'] : [])],
  });
  let log;
  try {
    const page = await browser.newPage({ viewport, deviceScaleFactor, hasTouch: mobile, isMobile: mobile });
    await page.addInitScript(() => localStorage.setItem('kunlun_blade_welcome_auth_seen_v1', '1'));
    page.setDefaultTimeout(45000);
    log = observe(page, name);
    await page.goto(origin);
    await page.waitForFunction(() => !!window.__game);
    assert.deepEqual(await page.evaluate(() => ({ width: innerWidth, height: innerHeight })), viewport);
    assert.match(await page.title(), /昆仑羽刃/);
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    for (const text of ['开始对决', '创建好友房', '快速匹配', '加入']) {
      await page.getByRole('button', { name: text, exact: true }).waitFor();
    }
    const click = selector => mobile ? page.locator(selector).tap() : page.locator(selector).click();
    await checkCareerModes(page, click);
    await click('[data-difficulty="club"]');
    await click('#start-single-btn');
    await page.locator('#hud').waitFor();
    const initial = await state(page);
    assert.equal(initial.mode, 'single');
    assert.equal(initial.difficulty, 'club');
    assert.equal(initial.phase, 'serve');
    assert.equal(initial.rallyCount, 0);
    assert(!initial.shuttle.inFlight);
    await checkCanvas(page);
    console.log(`✓ ${name} ${viewport.width}×${viewport.height} 首页、社团难度、WebGL 画布`);
    assert.deepEqual(errors, []);
    if (mobile) await checkMobileSettings(page);
    const boxes = await checkLayout(page, viewport, mobile);
    await checkBroadcastV2(page, viewport, name, mobile);
    const targetCameraMode = mobile ? 'behind' : 'broadcast';
    await checkCameraModes(page, click, name, targetCameraMode, viewport, mobile);
    await checkReplay(page, viewport, mobile);
    await rally(page, boxes);
    assert.equal(await page.locator('#home-screen:visible, #waiting-modal:visible, #result-screen:visible').count(), 0);
    assert.equal(await page.locator('#hud:visible, #game-canvas:visible, .shot-btn:visible').count(), 6);
    if (mobile) assert(await page.locator('.joy-base').isVisible());
    await waitRadarLatestShot(page, name);
    await checkSpeedRadar(page, viewport, name, mobile);
    const png = await page.screenshot({ type: 'png', scale: 'device' });
    const after = await state(page);
    assert.equal(after.cameraMode, targetCameraMode, `${name} 截图时机位应为 ${targetCameraMode}`);
    assert(after.phase === 'rally' && after.shuttle.inFlight && after.rallyCount >= 3, '截屏期间回合结束');
    assert.equal(png.readUInt32BE(16), viewport.width * deviceScaleFactor);
    assert.equal(png.readUInt32BE(20), viewport.height * deviceScaleFactor);
    assert(png.length > 50 * 1024, '截图异常小');
    assert(await page.locator('#hud-speed-radar').isVisible(), `${name} 真实对打截图后测速仪不可见`);
    await waitRadarLatestShot(page, name);
    await checkSpeedRadar(page, viewport, name, mobile);
    await writeFile(new URL(name + '.png', import.meta.url), png);
    console.log(`✓ ${name}.png ${png.readUInt32BE(16)}×${png.readUInt32BE(20)}，${png.length} bytes`);
    if (mobile) await room(page, log, origin);
  } finally {
    if (log) log.closing = true;
    await browser.close();
  }
  assert.deepEqual(errors, []);
  console.log(`✓ ${name} console.error / pageerror / requestfailed / WS error = 0 / 0 / 0 / 0`);
}

let failed = false;
try {
  const { port } = await game.start(0, '127.0.0.1');
  const origin = 'http://127.0.0.1:' + port;
  console.log('E2E', origin);
  await run(origin, 'mobile', { width: 390, height: 844 });
  await run(origin, 'desktop', { width: 1280, height: 720 });
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  for (const ws of game.wss?.clients ?? []) ws.terminate();
  game.server?.closeIdleConnections?.();
  game.server?.closeAllConnections?.();
  await game.close();
}
if (failed) process.exit(1);
try {
  assert.equal(game.server.listening, false);
  assert.deepEqual(game.getStats(), { connections: 0, rooms: 0, waiting: 0 });
  assert.deepEqual(errors, []);
} catch (error) {
  console.error(error);
  process.exit(1);
}
console.log('✓ 双端 E2E 通过，浏览器和服务已关闭');
process.exit(0);
