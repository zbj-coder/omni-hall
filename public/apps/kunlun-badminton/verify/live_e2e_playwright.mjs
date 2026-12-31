import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { chromium } from '/workspace/know-your-schedule-upgrade/05_应用程序/node_modules/playwright/index.mjs';

const LIVE_URL = (process.env.LIVE_URL || 'https://bm.leoxulei.com').replace(/\/$/, '');
const WS_URL = Object.assign(new URL('/ws', LIVE_URL), { protocol: LIVE_URL.startsWith('https:') ? 'wss:' : 'ws:' }).href;
const TITLE = '羽刃：极速对决';

const counts = {
  consoleError: 0,
  pageError: 0,
  wsError: 0,
  wsUnexpectedClose: 0,
  httpError: 0,
  requestFailed: 0,
};
const errors = [];

function recordError(kind, source, detail) {
  counts[kind]++;
  const entry = `[${source}] ${kind}: ${detail}`;
  errors.push(entry);
  console.error(entry);
}

function observe(page, source) {
  const log = { sockets: [], sent: [], received: [], closing: false };
  page.on('console', msg => {
    if (msg.type() === 'error') recordError('consoleError', source, `${msg.location().url} ${msg.text()}`);
  });
  page.on('pageerror', err => recordError('pageError', source, err.stack || err.message));
  page.on('requestfailed', req => recordError('requestFailed', source, `${req.url()} ${req.failure()?.errorText}`));
  page.on('crash', () => recordError('pageError', source, 'page crashed'));
  page.on('response', res => {
    if (res.status() >= 400) recordError('httpError', source, `HTTP ${res.status()} ${res.url()}`);
    else if (/\.(m?js)(\?|$)/.test(res.url()) && !res.headers()['content-type']) {
      console.warn(`[${source}] missing Content-Type on ${res.url()} (status=${res.status()}, cf-ray=${res.headers()['cf-ray'] || 'none'}, cf-cache=${res.headers()['cf-cache-status'] || 'none'})`);
    }
  });
  page.on('websocket', ws => {
    log.sockets.push(ws);
    ws.on('socketerror', err => recordError('wsError', source, `${ws.url()} ${err}`));
    ws.on('close', () => {
      if (!log.closing) recordError('wsUnexpectedClose', source, ws.url());
    });
    for (const [event, frames] of [['framesent', log.sent], ['framereceived', log.received]]) {
      ws.on(event, ({ payload }) => {
        try {
          const msg = JSON.parse(payload);
          if (msg.type === 'error') recordError('wsError', source, `WS frame ${payload}`);
          frames.push(msg);
        } catch {
          recordError('wsError', source, `WS invalid JSON ${payload}`);
        }
      });
    }
  });
  return log;
}

const getState = page => page.evaluate(() => window.__game.getState());

async function checkCanvas(page) {
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#game-canvas');
    const gl = canvas?.getContext('webgl2');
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

async function checkLayout(page, { width, height }, mobile) {
  const box = async selector => {
    const b = await page.locator(selector).boundingBox();
    assert(b && b.width > 0 && b.height > 0 && b.x >= 0 && b.y >= 0 &&
      b.x + b.width <= width && b.y + b.height <= height, `${selector} 越界或不可见 ${JSON.stringify(b)}`);
    return b;
  };
  const hud = await box('#hud');
  assert(hud.y < height / 5, 'HUD 位置异常');
  for (const s of ['.hud-score', '#hud-rally', '#hud-mute-btn', '#hud-exit-btn']) await box(s);
  if (!mobile) return null;
  const controls = ['.joy-base', ...['clear', 'drive', 'drop', 'smash'].map(s => `[data-shot="${s}"]`)];
  const boxes = await Promise.all(controls.map(box));
  boxes.forEach((a, i) => {
    assert(a.y > height / 2 && (i === 0 ? a.x + a.width <= width / 2 : a.x >= width / 2), controls[i]);
    for (let j = 0; j < i; j++) {
      const b = boxes[j];
      assert(a.x + a.width <= b.x || b.x + b.width <= a.x ||
        a.y + a.height <= b.y || b.y + b.height <= a.y, `${controls[i]} 与 ${controls[j]} 重叠`);
    }
  });
  return boxes;
}

async function checkServeBadge(page, side) {
  assert.equal((await getState(page)).server, side);
  await page.locator(`#hud-serve-${side}.active`).waitFor({ state: 'visible' });
  const other = side === 'near' ? 'far' : 'near';
  assert.equal(await page.locator(`#hud-serve-${other}:not(.active)`).count(), 1);
}

async function checkBroadcast(page, mobile) {
  const camera = page.locator('#btn-camera');
  assert.equal((await getState(page)).cameraMode, 'behind');
  for (const mode of ['broadcast', 'low', 'sideline', 'behind']) {
    if (mobile) await camera.tap();
    else await camera.click();
    assert.equal((await getState(page)).cameraMode, mode);
  }

  await checkServeBadge(page, 'near');
  const replay = page.locator('#replay-overlay');
  assert.equal(await page.evaluate(() => window.__game.triggerReplayDemo()), true);
  await replay.waitFor({ state: 'visible' });
  const text = await replay.innerText();
  assert.match(text, /REPLAY/);
  assert.match(text, /\d+\s*km\/h/i);
  assert(await page.evaluate(() => window.__game.isReplaying()));
  await page.evaluate(() => window.__game.skipReplay());
  await replay.waitFor({ state: 'hidden', timeout: 1000 });
  assert.equal(await page.evaluate(() => window.__game.isReplaying()), false);
  assert.equal((await getState(page)).phase, 'serve');

  const radar = page.locator('#hud-speed-radar');
  assert.equal(await radar.isVisible(), false);
  await page.evaluate(() => window.__game.showSpeedRadarDemo(342, 'smash'));
  await radar.waitFor({ state: 'visible' });
  assert.match(await radar.innerText(), /km\/h/i);
  assert.equal(await radar.locator('#hud-speed-value').innerText(), '342');
  assert.match(await radar.locator('#hud-speed-tag').innerText(), /SMASH/);
  assert(await radar.evaluate(el => el.classList.contains('hot')));
  // 真实对打中测速仪需常驻显示最近一次球速，不能再在 2.4 秒后自动隐藏。
  await page.waitForTimeout(2600);
  assert(await radar.isVisible(), '测速仪不应在 2.4 秒后自动隐藏');
  assert.equal(await radar.locator('#hud-speed-value').innerText(), '342');
}

async function rally(page, boxes) {
  const mobile = Boolean(boxes);
  const touch = mobile && await page.context().newCDPSession(page);
  const tap = b => page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);

  if (await page.locator('#tutorial-skip-btn').isVisible()) {
    await (mobile ? page.locator('#tutorial-skip-btn').tap() : page.locator('#tutorial-skip-btn').click());
    await page.locator('#tutorial-overlay').waitFor({ state: 'hidden' });
  }

  await checkBroadcast(page, mobile);
  if (mobile) await tap(boxes[4]);
  else await page.keyboard.press('Space');

  await page.waitForFunction(() => {
    const s = window.__game.getState();
    return s.phase === 'rally' && s.rallyCount === 1 && s.shuttle.inFlight &&
      s.shuttle.shotType === 'serve' && s.shuttle.lastHitter === 'near' && s.shuttle.vel.z < 0;
  });
  const start = await page.evaluate(() => performance.now());

  for (let count = 2; count <= 8; count += 2) {
    const reply = await page.waitForFunction(n => {
      const s = window.__game.getState();
      if (s.phase !== 'rally' || (s.rallyCount === n && s.landing?.side === 'near')) return s;
    }, count);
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
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: x + width / 2 + 42 * dx / distance, y: y + width / 2 + 42 * dz / distance }],
      });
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

    const shot = await getState(page);
    assert.equal(shot.rallyCount, count + 1, '玩家未能在击球窗口回击');
    assert.equal(shot.shuttle.lastHitter, 'near');
    assert(shot.shuttle.inFlight && shot.shuttle.vel.z < 0);
    console.log(`  第 ${count} 拍 AI ${shuttle.shotType} -> 第 ${count + 1} 拍玩家 ${shot.shuttle.shotType}`);

    const ready = await page.waitForFunction(({ start, count }) => {
      const s = window.__game.getState();
      if (s.phase !== 'rally') return 'ended';
      if (s.rallyCount > count + 1) return 'next';
      const elapsed = performance.now() - start;
      const hud = parseInt(document.querySelector('#hud-rally')?.textContent || '', 10);
      const announcing = document.querySelector('#announcement.is-visible');
      if (elapsed >= 2200 && !announcing && s.shuttle.inFlight && s.shuttle.pos.y > 0.9 && hud === s.rallyCount) {
        return { elapsed: Math.round(elapsed), rallyCount: s.rallyCount };
      }
    }, { start, count });
    const result = await ready.jsonValue();
    await ready.dispose();
    assert.notEqual(result, 'ended', '截屏前回合结束');
    if (result === 'next') continue;
    return result;
  }
  assert.fail('未能捕获稳定多拍飞行画面');
}

const launchBrowser = () => chromium.launch({
  channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome',
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-zygote'],
});

async function testRoomAndSync(page, log, name, mobile) {
  const click = sel => (mobile ? page.locator(sel).tap() : page.locator(sel).click());
  await click('#hud-exit-btn');
  await page.locator('#home-screen').waitFor();
  await click('#create-room-btn');

  const codeLoc = page.locator('#waiting-modal #waiting-room-code');
  await codeLoc.waitFor();
  const code = (await codeLoc.innerText()).trim();
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);

  const inviteUrl = await page.locator('#waiting-invite-url').inputValue();
  assert.equal(new URL(inviteUrl).searchParams.get('room'), code);

  const hostState = await getState(page);
  assert(hostState.connected && hostState.roomId === code, '房主状态未同步 roomId');
  assert.equal(log.sockets.length, 1);
  assert.equal(log.sockets[0].url(), WS_URL);
  assert(!log.sockets[0].isClosed());
  assert(log.sent.some(m => m.type === 'create_room'));
  assert(log.received.some(m => m.type === 'room_created' && m.roomId === code));

  const guestBrowser = await launchBrowser();
  let guestLog;
  try {
    const guestCtx = await guestBrowser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
    const guestPage = await guestCtx.newPage();
    await guestPage.addInitScript(() => localStorage.setItem('kunlun_blade_welcome_auth_seen_v1', '1'));
    guestPage.setDefaultTimeout(45000);
    guestLog = observe(guestPage, `${name}-guest`);
    await guestPage.goto(inviteUrl);
    await guestPage.waitForFunction(() => !!window.__game, null, { timeout: 20000 });
    await guestPage.locator('#room-url-hint').waitFor();
    assert.equal(await guestPage.locator('#room-input').inputValue(), code);

    await guestPage.locator('#quick-join-btn').click();
    await Promise.all([page.locator('#hud').waitFor(), guestPage.locator('#hud').waitFor()]);
    await Promise.all([
      page.waitForFunction(c => {
        const s = window.__game.getState();
        return s.mode === 'online' && s.roomId === c && s.connected && s.role === 'p1';
      }, code),
      guestPage.waitForFunction(c => {
        const s = window.__game.getState();
        return s.mode === 'online' && s.roomId === c && s.connected && s.role === 'p2';
      }, code),
    ]);

    assert.equal(guestLog.sockets[0]?.url(), WS_URL);
    assert(guestLog.sent.some(m => m.type === 'join_room' && m.roomId === code));
    assert(guestLog.received.some(m => m.type === 'match_start' && m.roomId === code));

    await Promise.all([checkServeBadge(page, 'near'), checkServeBadge(guestPage, 'far')]);
    if (mobile) await page.locator('[data-shot="smash"]').tap();
    else await page.keyboard.press('Space');

    await Promise.all([
      page.waitForFunction(() => {
        const s = window.__game.getState();
        return s.phase === 'rally' && s.rallyCount === 1 && s.shuttle.inFlight && s.shuttle.shotType === 'serve' && s.shuttle.lastHitter === 'near';
      }),
      guestPage.waitForFunction(() => {
        const s = window.__game.getState();
        return s.phase === 'rally' && s.rallyCount === 1 && s.shuttle.inFlight && s.shuttle.shotType === 'serve' && s.shuttle.lastHitter === 'far';
      }),
    ]);

    log.closing = guestLog.closing = true;
    await guestPage.locator('#hud-exit-btn').click();
    await Promise.all([
      guestPage.locator('#home-screen').waitFor(),
      page.locator('#home-screen').waitFor(),
    ]);
  } finally {
    if (guestLog) guestLog.closing = true;
    await guestBrowser.close();
  }
  return { code, inviteUrl, wsUrl: log.sockets[0].url() };
}

async function runDevice(name, viewport) {
  const mobile = name === 'mobile';
  const deviceScaleFactor = 2;
  const browser = await launchBrowser();
  let log;
  try {
    const context = await browser.newContext({ viewport, deviceScaleFactor, hasTouch: mobile, isMobile: mobile });
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem('kunlun_blade_welcome_auth_seen_v1', '1'));
    page.setDefaultTimeout(45000);
    log = observe(page, name);

    await page.goto(LIVE_URL);
    await page.waitForFunction(() => !!window.__game, null, { timeout: 20000 });
    assert.equal(await page.title(), TITLE);
    await page.locator('#home-screen').waitFor();

    const click = sel => (mobile ? page.locator(sel).tap() : page.locator(sel).click());
    await click('[data-difficulty="club"]');
    await click('#start-single-btn');
    await page.locator('#hud').waitFor();
    await checkCanvas(page);
    const boxes = await checkLayout(page, viewport, mobile);

    const rallyInfo = await rally(page, boxes);
    assert.equal(
      await page.locator('#home-screen:visible, #waiting-modal:visible, #result-screen:visible, #settings-modal:visible, #tutorial-overlay:visible').count(),
      0,
      '存在遮挡弹层'
    );
    assert.equal(await page.locator('#hud:visible, #game-canvas:visible, .shot-btn:visible').count(), 6);

    await page.waitForFunction(() => {
      const radar = document.querySelector('#hud-speed-radar');
      if (!radar || radar.hidden) return false;
      const value = parseInt(document.querySelector('#hud-speed-value')?.textContent || '', 10);
      const s = window.__game.getState();
      return /\d+\s*km\/h/i.test(radar.innerText || '') && s.lastShotSpeedKmh > 0 &&
        value === Math.round(s.lastShotSpeedKmh) && Number(getComputedStyle(radar).opacity) > 0.9;
    });
    const radarBox = await page.locator('#hud-speed-radar').boundingBox();
    assert(radarBox && radarBox.width > 0 && radarBox.height > 0 &&
      radarBox.x >= 0 && radarBox.y >= 0 &&
      radarBox.x + radarBox.width <= viewport.width && radarBox.y + radarBox.height <= viewport.height,
      `真实对打截图时测速仪不可见或越界 ${JSON.stringify(radarBox)}`);

    const png = await page.screenshot({ type: 'png', scale: 'device' });
    const after = await getState(page);
    assert(after.phase === 'rally' && after.shuttle.inFlight && after.rallyCount >= 3, '截屏期间回合异常结束');
    assert(await page.locator('#hud-speed-radar').isVisible(), '真实对打截图后测速仪不可见');
    assert.equal(png.readUInt32BE(16), viewport.width * deviceScaleFactor);
    assert.equal(png.readUInt32BE(20), viewport.height * deviceScaleFactor);
    assert(png.length > 50 * 1024, '截图文件异常小');

    const shotUrl = new URL(`live_${name}_v2.png`, import.meta.url);
    await writeFile(shotUrl, png);
    console.log(`✓ [${name}] 单机 WebGL 正常，对打 ${rallyInfo.rallyCount} 拍 (${rallyInfo.elapsed} ms)，截图 ${shotUrl.pathname} (${png.length} bytes)`);

    const roomInfo = await testRoomAndSync(page, log, name, mobile);
    console.log(`✓ [${name}] 联机房间 ${roomInfo.code} 创建并完成双端邀请同步 (${roomInfo.wsUrl})`);
    return { rallyInfo, roomInfo, screenshot: shotUrl.pathname, bytes: png.length };
  } finally {
    if (log) log.closing = true;
    await browser.close();
  }
}

console.log(`Live E2E Target: ${LIVE_URL} (WS: ${WS_URL})`);
const health = await fetch(new URL('/health', LIVE_URL), { redirect: 'manual', signal: AbortSignal.timeout(15000) });
assert.equal(health.status, 200, `/health HTTP ${health.status}`);
const data = await health.json();
assert.equal(data.ok, true);
assert.equal(data.version, '2.1');
console.log('✓ /health', data);

const results = {};
const failures = [];

for (const [name, viewport] of [['mobile', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 720 }]]) {
  try {
    results[name] = await runDevice(name, viewport);
  } catch (err) {
    failures.push({ name, message: err.message });
    console.error(`✗ [${name}] 失败: ${err.message}`);
  }
}

console.log('Error Counts:', JSON.stringify(counts));
if (failures.length > 0 || errors.length > 0) {
  console.error('✗ 公网 E2E 未通过:', JSON.stringify({ failures, errorCount: errors.length }));
  process.exitCode = 1;
} else {
  assert.deepEqual(counts, {
    consoleError: 0,
    pageError: 0,
    wsError: 0,
    wsUnexpectedClose: 0,
    httpError: 0,
    requestFailed: 0,
  });
  console.log('✓ 公网 E2E 全部通过', JSON.stringify({
    mobile: results.mobile.roomInfo.code,
    desktop: results.desktop.roomInfo.code,
  }));
}
