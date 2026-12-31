import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from '/workspace/know-your-schedule-upgrade/05_应用程序/node_modules/playwright/index.mjs';
import { createGameServer } from '../server/index.js';

const BASE_URL = process.env.BASE_URL ? process.env.BASE_URL.replace(/\/$/, '') : '';
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || '/tmp';
const DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const errors = [];

const report = (msg) => {
  errors.push(msg);
  console.error(msg);
};

function observe(page, name) {
  const log = { closing: false, sockets: [] };
  const fail = (m) => report(`[${name}] ${m}`);
  page.on('console', (msg) => {
    if (msg.type() === 'error') fail(`console.error ${msg.location().url} ${msg.text()}`);
  });
  page.on('pageerror', (e) => fail(`pageerror ${e.stack || e.message}`));
  page.on('requestfailed', (r) => {
    // Ignore aborted websocket requests during rapid room-entry button tests
    const url = r.url() || '';
    if (url.includes('/ws') && r.failure()?.errorText?.includes('ERR_ABORTED')) return;
    fail(`requestfailed ${url} ${r.failure()?.errorText}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) fail(`HTTP ${r.status()} ${r.url()}`);
  });
  page.on('websocket', (ws) => {
    log.sockets.push(ws);
    ws.on('socketerror', (e) => { if (!log.closing) fail(`WS ${ws.url()} ${e}`); });
  });
  return log;
}

function boxesOverlap(a, b) {
  return !(a.x + a.width <= b.x || b.x + b.width <= a.x ||
    a.y + a.height <= b.y || b.y + b.height <= a.y);
}

async function inViewport(page, viewport, selector, label = selector) {
  const b = await page.locator(selector).boundingBox();
  assert(
    b && b.width > 0 && b.height > 0 &&
    b.x >= -1 && b.y >= -1 &&
    b.x + b.width <= viewport.width + 1 &&
    b.y + b.height <= viewport.height + 1,
    `${label} 越界或不可见: ${JSON.stringify(b)} vs ${JSON.stringify(viewport)}`
  );
  return b;
}

async function checkCanvasRendered(page) {
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#game-canvas');
    if (!canvas) return false;
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl || gl.isContextLost() || !gl.drawingBufferWidth || !gl.drawingBufferHeight) return false;
    const sample = new OffscreenCanvas(64, 64).getContext('2d');
    sample.drawImage(canvas, 0, 0, 64, 64);
    const { data } = sample.getImageData(0, 0, 64, 64);
    let court = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = data.subarray(i, i + 3);
      if (g > 40 && g > r * 1.35 && g > b * 1.05) court++;
    }
    return court > 120;
  }, { timeout: 25000 });
}

async function checkHudNoOverlap(page, viewport, name) {
  await inViewport(page, viewport, '#hud', `${name} #hud`);
  const items = ['.hud-score', '#hud-mute-btn', '#hud-bgm-btn', '#hud-emote-btn', '#btn-camera', '#btn-fullscreen', '#hud-settings-btn', '#hud-exit-btn'];
  const boxes = [];
  for (const sel of items) {
    boxes.push([sel, await inViewport(page, viewport, sel, `${name} ${sel}`)]);
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      assert(!boxesOverlap(boxes[i][1], boxes[j][1]),
        `${name} HUD 元素重叠: ${boxes[i][0]} ${JSON.stringify(boxes[i][1])} vs ${boxes[j][0]} ${JSON.stringify(boxes[j][1])}`);
    }
  }
  // Check score near/far names are not truncated and fit inside hud without overlapping actions
  const scoreCheck = await page.evaluate(() => {
    const hud = document.querySelector('#hud').getBoundingClientRect();
    const near = document.querySelector('#hud-name-near');
    const far = document.querySelector('#hud-name-far');
    const nearRect = near.getBoundingClientRect();
    const farRect = far.getBoundingClientRect();
    const actions = document.querySelector('.hud-actions').getBoundingClientRect();
    return {
      hudRight: hud.right,
      actionsRight: actions.right,
      actionsLeft: actions.left,
      nearRight: nearRect.right,
      farRight: farRect.right,
      nearTrunc: near.scrollWidth > near.clientWidth + 1,
      farTrunc: far.scrollWidth > far.clientWidth + 1,
    };
  });
  assert(scoreCheck.actionsRight <= scoreCheck.hudRight + 1, `${name} .hud-actions 溢出 HUD: ${JSON.stringify(scoreCheck)}`);
  assert(scoreCheck.farRight <= scoreCheck.actionsLeft + 1, `${name} 队名与右侧按钮碰撞: ${JSON.stringify(scoreCheck)}`);
  assert(!scoreCheck.nearTrunc && !scoreCheck.farTrunc, `${name} 队名被省略截断: ${JSON.stringify(scoreCheck)}`);
}

async function checkTouchControlsLayout(page, viewport, name) {
  const selectors = ['.joy-base', '[data-shot="clear"]', '[data-shot="drive"]', '[data-shot="drop"]', '[data-shot="smash"]'];
  const boxes = await Promise.all(selectors.map((sel) => inViewport(page, viewport, sel, `${name} ${sel}`)));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      assert(!boxesOverlap(boxes[i], boxes[j]),
        `${name} 触控控件重叠: ${selectors[i]} ${JSON.stringify(boxes[i])} vs ${selectors[j]} ${JSON.stringify(boxes[j])}`);
    }
  }
  return boxes;
}

async function dragJoystickAndVerifyMove(page, joyBox, name, useTouch = true) {
  const before = await page.evaluate(() => ({ ...window.__game.getState().nearPlayer }));
  const cx = joyBox.x + joyBox.width / 2;
  const cy = joyBox.y + joyBox.height / 2;
  const r = Math.min(48, joyBox.width * 0.36);
  const targetX = cx + r;
  const targetY = cy - r * 0.4;
  if (useTouch) {
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: cx, y: cy }],
      });
      for (let s = 1; s <= 5; s++) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: cx + (targetX - cx) * (s / 5), y: cy + (targetY - cy) * (s / 5) }],
        });
        await page.waitForTimeout(45);
      }
      await page.waitForTimeout(260);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
      await cdp.detach().catch(() => {});
    }
  } else {
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(targetX, targetY, { steps: 5 });
    await page.waitForTimeout(300);
    await page.mouse.up();
  }
  const after = await page.evaluate(() => ({ ...window.__game.getState().nearPlayer }));
  const moved = Math.hypot(after.x - before.x, after.z - before.z);
  assert(moved > 0.1, `${name} 拖动摇杆后玩家未移动 (moved=${moved.toFixed(3)}) before=${JSON.stringify({ x: before.x, z: before.z })} after=${JSON.stringify({ x: after.x, z: after.z })}`);
  console.log(`  ✓ ${name} 虚拟摇杆拖动有效，位移 ${moved.toFixed(2)}m`);
}

async function checkMetaAndNoOverflow(page, name) {
  const info = await page.evaluate(() => {
    const getMeta = (n) => document.querySelector(`meta[name="${n}"]`)?.getAttribute('content') || '';
    return {
      viewport: getMeta('viewport'),
      mobileWebApp: getMeta('mobile-web-app-capable'),
      appleCapable: getMeta('apple-mobile-web-app-capable'),
      appleStatus: getMeta('apple-mobile-web-app-status-bar-style'),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      bodyTouch: document.body.classList.contains('is-touch'),
      bodyWidePortrait: document.body.classList.contains('is-wide-portrait'),
    };
  });
  assert(info.viewport.includes('viewport-fit=cover'), `${name} 缺少 viewport-fit=cover`);
  assert.equal(info.mobileWebApp, 'yes', `${name} 缺少 mobile-web-app-capable=yes`);
  assert.equal(info.appleCapable, 'yes', `${name} 缺少 apple-mobile-web-app-capable=yes`);
  assert.equal(info.appleStatus, 'black-translucent', `${name} 缺少 apple-mobile-web-app-status-bar-style=black-translucent`);
  assert(info.scrollWidth <= info.innerWidth + 1, `${name} 存在横向滚动条: scrollWidth=${info.scrollWidth}, innerWidth=${info.innerWidth}`);
  return info;
}

async function saveShot(page, filename) {
  const path = join(SCREENSHOT_DIR, filename);
  const buf = await page.screenshot({ type: 'png', scale: 'device' });
  await writeFile(path, buf);
  console.log(`  📸 已保存 ${path} (${buf.readUInt32BE(16)}×${buf.readUInt32BE(20)}, ${buf.length} bytes)`);
  return path;
}

async function launchBrowser() {
  return chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome',
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-zygote'],
  });
}

async function scenarioMobile390(origin) {
  const viewport = { width: 390, height: 844 };
  const browser = await launchBrowser();
  let log;
  try {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem('kunlun_blade_welcome_auth_seen_v1', '1'));
    page.setDefaultTimeout(35000);
    log = observe(page, 'mobile_390');
    await page.goto(origin);
    await page.waitForFunction(() => !!window.__game);

    const meta = await checkMetaAndNoOverflow(page, 'mobile_390');
    assert.equal(meta.bodyTouch, true, 'mobile_390 body.is-touch 应为 true');
    assert.equal(meta.bodyWidePortrait, false, 'mobile_390 body.is-wide-portrait 应为 false');
    await saveShot(page, 'v21_mobile390_home.png');

    await page.locator('#start-single-btn').tap();
    await page.locator('#hud').waitFor({ state: 'visible' });
    await checkCanvasRendered(page);
    await page.waitForTimeout(250);
    await checkHudNoOverlap(page, viewport, 'mobile_390');
    const [joyBox] = await checkTouchControlsLayout(page, viewport, 'mobile_390');
    assert.equal(await page.locator('.pc-hints').isVisible(), false, 'mobile_390 不应显示 .pc-hints');
    await dragJoystickAndVerifyMove(page, joyBox, 'mobile_390', true);
    await page.waitForTimeout(150);
    await saveShot(page, 'v21_mobile390_match.png');
    console.log('✓ 场景 1: mobile_390 (390×844) 通过');
  } finally {
    if (log) log.closing = true;
    await browser.close();
  }
}

async function scenarioDesktopMode980(origin) {
  const viewport = { width: 980, height: 1900 };
  const browser = await launchBrowser();
  let log;
  try {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
      hasTouch: true,
      isMobile: false,
      userAgent: DESKTOP_UA,
    });
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem('kunlun_blade_welcome_auth_seen_v1', '1'));
    page.setDefaultTimeout(35000);
    log = observe(page, 'desktop_mode_980');
    // Force pointer: fine + maxTouchPoints > 0 to mirror Android Chrome "Desktop site"
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5, configurable: true });
      const origMatchMedia = window.matchMedia.bind(window);
      window.matchMedia = (q) => {
        if (q === '(pointer: coarse)' || q === '(any-pointer: coarse)') {
          return { matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false };
        }
        if (q === '(pointer: fine)' || q === '(pointer: fine) and (hover: hover)') {
          return { matches: true, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false };
        }
        return origMatchMedia(q);
      };
    });
    await page.goto(origin);
    await page.waitForFunction(() => !!window.__game);

    const probe = await page.evaluate(() => ({
      pointerFine: window.matchMedia('(pointer: fine)').matches,
      pointerCoarse: window.matchMedia('(pointer: coarse)').matches,
      maxTouchPoints: navigator.maxTouchPoints,
      homeInnerBox: document.querySelector('.home-inner')?.getBoundingClientRect().toJSON(),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert.equal(probe.pointerFine, true);
    assert.equal(probe.pointerCoarse, false);
    assert(probe.maxTouchPoints > 0);

    const meta = await checkMetaAndNoOverflow(page, 'desktop_mode_980');
    assert.equal(meta.bodyTouch, true, 'desktop_mode_980 body.is-touch 应为 true（maxTouchPoints > 0）');
    assert.equal(meta.bodyWidePortrait, true, 'desktop_mode_980 body.is-wide-portrait 应为 true');

    const homeRatio = probe.homeInnerBox.width / viewport.width;
    console.log(`  desktop_mode_980 .home-inner 宽度=${probe.homeInnerBox.width.toFixed(1)}px (${(homeRatio * 100).toFixed(1)}%)`);
    assert(homeRatio >= 0.80 && homeRatio <= 0.96, `desktop_mode_980 首页卡片占宽应在 80-96%，实际 ${(homeRatio * 100).toFixed(1)}%`);
    await saveShot(page, 'v21_desktopmode980_home.png');

    await page.locator('#start-single-btn').tap();
    await page.locator('#hud').waitFor({ state: 'visible' });
    await checkCanvasRendered(page);
    await page.waitForTimeout(250);
    await checkHudNoOverlap(page, viewport, 'desktop_mode_980');
    const [joyBox, , , , smashBox] = await checkTouchControlsLayout(page, viewport, 'desktop_mode_980');
    assert(joyBox.width >= 180, `desktop_mode_980 摇杆应放大 >= 180px，实际 ${joyBox.width.toFixed(1)}px`);
    assert(smashBox.width >= 150, `desktop_mode_980 重杀键应放大 >= 150px，实际 ${smashBox.width.toFixed(1)}px`);
    assert.equal(await page.locator('.pc-hints').isVisible(), false, 'desktop_mode_980 不应显示 .pc-hints');
    const shotKeyVisible = await page.locator('.shot-btn .shot-key').first().isVisible();
    assert.equal(shotKeyVisible, false, 'desktop_mode_980 触控模式不应显示 .shot-key');

    await dragJoystickAndVerifyMove(page, joyBox, 'desktop_mode_980', true);
    await page.waitForTimeout(150);
    await saveShot(page, 'v21_desktopmode980_match.png');

    // Verify left-handed mirror & onehand mode inside settings modal, then restore dual right-handed
    await page.locator('#hud-settings-btn').tap();
    await page.locator('#settings-modal').waitFor({ state: 'visible' });
    await page.locator('[data-setting-hand="left"]').tap();
    const leftJoy = await page.locator('.joy-base').boundingBox();
    assert(leftJoy.x > viewport.width / 2, `左手镜像摇杆应在右侧: ${JSON.stringify(leftJoy)}`);
    await page.locator('[data-setting-control="onehand"]').tap();
    assert.equal(await page.locator('.onehand-zone').isVisible(), true, '单手模式区域应可见');
    assert.equal(await page.locator('.joy-base').isVisible(), false, '单手模式应隐藏摇杆');
    await page.locator('[data-setting-control="dual"]').tap();
    await page.locator('[data-setting-hand="right"]').tap();
    await page.locator('#close-settings-btn').tap();
    await page.locator('#settings-modal').waitFor({ state: 'hidden' });
    console.log('✓ 场景 2: desktop_mode_980 (980×1900 宽竖屏触控桌面模式) 通过');
  } finally {
    if (log) log.closing = true;
    await browser.close();
  }
}

async function scenarioPc1280(origin) {
  const viewport = { width: 1280, height: 720 };
  const browser = await launchBrowser();
  let log;
  try {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
      hasTouch: false,
      isMobile: false,
      userAgent: DESKTOP_UA,
    });
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem('kunlun_blade_welcome_auth_seen_v1', '1'));
    page.setDefaultTimeout(35000);
    log = observe(page, 'pc_1280');
    // Stub ontouchstart on non-touch desktop Chrome with maxTouchPoints === 0
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 0, configurable: true });
      if (!('ontouchstart' in window)) {
        Object.defineProperty(window, 'ontouchstart', { value: null, configurable: true });
      }
      const origMatchMedia = window.matchMedia.bind(window);
      window.matchMedia = (q) => {
        if (q === '(pointer: fine) and (hover: hover)' || q === '(pointer: fine)') {
          return { matches: true, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false };
        }
        if (q === '(pointer: coarse)' || q === '(any-pointer: coarse)') {
          return { matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false };
        }
        return origMatchMedia(q);
      };
    });
    await page.goto(origin);
    await page.waitForFunction(() => !!window.__game);

    const meta = await checkMetaAndNoOverflow(page, 'pc_1280');
    assert.equal(meta.bodyTouch, false, 'pc_1280 (非触控 + ontouchstart 存根) body.is-touch 应为 false');
    assert.equal(meta.bodyWidePortrait, false, 'pc_1280 body.is-wide-portrait 应为 false');
    await saveShot(page, 'v21_pc1280_home.png');

    await page.locator('#start-single-btn').click();
    await page.locator('#hud').waitFor({ state: 'visible' });
    // Real browser native fullscreen check (no fullscreen API mock)
    await page.waitForFunction(
      () => Boolean(document.fullscreenElement) && document.querySelector('#btn-fullscreen')?.getAttribute('aria-pressed') === 'true',
      { timeout: 5000 }
    );
    assert.ok(await page.evaluate(() => Boolean(document.fullscreenElement)), 'pc_1280 开始对决后应进入浏览器原生全屏');
    await page.locator('#btn-fullscreen').click();
    await page.waitForFunction(
      () => !document.fullscreenElement && document.querySelector('#btn-fullscreen')?.getAttribute('aria-pressed') === 'false',
      { timeout: 5000 }
    );
    assert.equal(await page.evaluate(() => document.fullscreenElement), null, 'pc_1280 点击 #btn-fullscreen 后应退出原生全屏');
    await page.locator('#btn-fullscreen').click();
    await page.waitForFunction(
      () => Boolean(document.fullscreenElement) && document.querySelector('#btn-fullscreen')?.getAttribute('aria-pressed') === 'true',
      { timeout: 5000 }
    );
    assert.ok(await page.evaluate(() => Boolean(document.fullscreenElement)), 'pc_1280 再次点击 #btn-fullscreen 后应重新进入原生全屏');
    await checkCanvasRendered(page);
    await page.waitForTimeout(250);
    await checkHudNoOverlap(page, viewport, 'pc_1280');
    assert.equal(await page.locator('.joy-base').isVisible(), false, 'pc_1280 应隐藏摇杆');
    assert.equal(await page.locator('.pc-hints').isVisible(), true, 'pc_1280 应显示 .pc-hints');
    await saveShot(page, 'v21_pc1280_match.png');
    console.log('✓ 场景 3: pc_1280 (1280×720 非触控桌面 + ontouchstart 存根) 通过');
  } finally {
    if (log) log.closing = true;
    await browser.close();
  }
}

async function scenarioFullscreenStateMachine(origin) {
  const viewport = { width: 390, height: 844 };
  const browser = await launchBrowser();
  let log;
  try {
    // Sub-test A & B: Instrumented standard fullscreen API
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem('kunlun_blade_welcome_auth_seen_v1', '1'));
    page.setDefaultTimeout(35000);
    log = observe(page, 'fullscreen_sm');
    await page.addInitScript(() => {
      window.__fs = {
        active: null,
        requests: [],
        exits: 0,
      };
      Object.defineProperty(Document.prototype, 'fullscreenElement', {
        get: () => window.__fs.active,
        configurable: true,
      });
      Object.defineProperty(Element.prototype, 'requestFullscreen', {
        value(opts) {
          window.__fs.requests.push({ opts: opts ?? null, ts: performance.now() });
          window.__fs.active = this;
          document.dispatchEvent(new Event('fullscreenchange'));
          return Promise.resolve();
        },
        configurable: true,
        writable: true,
      });
      Object.defineProperty(Document.prototype, 'exitFullscreen', {
        value() {
          window.__fs.exits++;
          window.__fs.active = null;
          document.dispatchEvent(new Event('fullscreenchange'));
          return Promise.resolve();
        },
        configurable: true,
        writable: true,
      });
    });
    await page.goto(origin);
    await page.waitForFunction(() => !!window.__game);

    // Sub-test A: Start match -> auto fullscreen -> exit via button -> play does NOT re-enter -> rematch does NOT re-enter -> manual re-enter
    // Shrink canvas backing store first to prove syncFullscreenState() actively triggers renderer.resize()
    await page.evaluate(() => {
      const c = document.querySelector('#game-canvas');
      if (c) c.width = 16;
    });
    await page.locator('#start-single-btn').tap();
    await page.locator('#hud').waitFor({ state: 'visible' });
    let fs = await page.evaluate(() => {
      const c = document.querySelector('#game-canvas');
      return {
        reqCount: window.__fs.requests.length,
        firstOpts: window.__fs.requests[0]?.opts,
        canvasW: c?.width || 0,
        canvasH: c?.height || 0,
        pressed: document.querySelector('#btn-fullscreen')?.getAttribute('aria-pressed'),
        hasClass: document.querySelector('#btn-fullscreen')?.classList.contains('is-fullscreen'),
        stateFs: window.__game.getState().isFullscreen,
      };
    });
    assert.equal(fs.reqCount, 1, '开局应触发 1 次 requestFullscreen');
    assert.deepEqual(fs.firstOpts, { navigationUI: 'hide' }, '应传递 navigationUI: hide');
    assert.equal(fs.pressed, 'true');
    assert.equal(fs.hasClass, true);
    assert.equal(fs.stateFs, true);
    assert(fs.canvasW >= viewport.width && fs.canvasH >= viewport.height, `进入全屏应主动触发 renderer.resize (${fs.canvasW}x${fs.canvasH})`);

    // Exit fullscreen via #btn-fullscreen
    await page.evaluate(() => {
      const c = document.querySelector('#game-canvas');
      if (c) c.width = 16;
    });
    await page.locator('#btn-fullscreen').tap();
    fs = await page.evaluate(() => {
      const c = document.querySelector('#game-canvas');
      return {
        exits: window.__fs.exits,
        reqCount: window.__fs.requests.length,
        canvasW: c?.width || 0,
        pressed: document.querySelector('#btn-fullscreen')?.getAttribute('aria-pressed'),
        stateFs: window.__game.getState().isFullscreen,
      };
    });
    assert.equal(fs.exits, 1, '点击退出全屏应调用 exitFullscreen');
    assert.equal(fs.pressed, 'false');
    assert.equal(fs.stateFs, false);
    assert(fs.canvasW >= viewport.width, `退出全屏应主动触发 renderer.resize (${fs.canvasW})`);

    // Interact in-match: serve, tap shots, drag joystick, exit home, re-enter match -> must NOT auto re-enter fullscreen
    await page.locator('[data-shot="smash"]').tap();
    await page.waitForTimeout(100);
    await page.locator('[data-shot="clear"]').tap();
    const joyBox = await page.locator('.joy-base').boundingBox();
    await dragJoystickAndVerifyMove(page, joyBox, 'fullscreen_sm', true);
    await page.locator('#hud-exit-btn').tap();
    await page.locator('#home-screen').waitFor({ state: 'visible' });
    await page.locator('#start-single-btn').tap();
    await page.locator('#hud').waitFor({ state: 'visible' });
    const reqAfterPlay = await page.evaluate(() => window.__fs.requests.length);
    assert.equal(reqAfterPlay, 1, `手动退出全屏后打球/再开局不应自动重新进入全屏 (实际 ${reqAfterPlay})`);

    // Manual re-enter via #btn-fullscreen
    await page.locator('#btn-fullscreen').tap();
    fs = await page.evaluate(() => ({
      reqCount: window.__fs.requests.length,
      pressed: document.querySelector('#btn-fullscreen')?.getAttribute('aria-pressed'),
      stateFs: window.__game.getState().isFullscreen,
    }));
    assert.equal(fs.reqCount, 2, '点击 #btn-fullscreen 应能手动重新进入全屏');
    assert.equal(fs.pressed, 'true');
    assert.equal(fs.stateFs, true);
    console.log('  ✓ 子测试 A: 自动全屏、按钮退出、退出后不强拉、手动重进全屏 通过');

    // Sub-test B: All 8 home entry buttons trigger requestFullscreen synchronously
    const entries = [
      { sel: '#start-single-btn', label: '开始对决', exit: '#hud-exit-btn' },
      { sel: '#start-tournament-btn', label: '锦标赛', exit: '#hud-exit-btn' },
      { sel: '#start-training-btn', label: '接杀特训', exit: '#hud-exit-btn' },
      { sel: '#start-daily-btn', label: '每日挑战', exit: '#hud-exit-btn' },
      { sel: '#create-room-btn', label: '创建好友房', exit: '#cancel-wait-btn' },
      { sel: '#quick-match-btn', label: '快速匹配', exit: '#cancel-wait-btn' },
      { sel: '#join-room-btn', label: '加入', exit: '#cancel-wait-btn', fillRoom: 'ABC234' },
      { sel: '#spectate-room-btn', label: '观战', exit: '#cancel-wait-btn', fillRoom: 'ABC234' },
    ];
    for (const entry of entries) {
      await page.goto(origin);
      await page.waitForFunction(() => !!window.__game);
      if (entry.fillRoom) {
        await page.locator('#room-input').fill(entry.fillRoom);
      }
      await page.locator(entry.sel).click();
      await page.waitForTimeout(80);
      const count = await page.evaluate(() => window.__fs.requests.length);
      assert.equal(count, 1, `首页入口「${entry.label}」(${entry.sel}) 应同步触发 requestFullscreen，实际 ${count}`);
      const exitBtn = page.locator(entry.exit);
      if (await exitBtn.isVisible()) await exitBtn.click().catch(() => {});
    }
    console.log('  ✓ 子测试 B: 全部 8 个首页入口同步触发 requestFullscreen 通过');
    log.closing = true;
    await context.close();

    // Sub-test C: Unsupported fullscreen (iOS Safari) + rejected Promise
    for (const mode of ['unsupported', 'rejected']) {
      const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
      const p = await ctx.newPage();
      await p.addInitScript(() => localStorage.setItem('kunlun_blade_welcome_auth_seen_v1', '1'));
      p.setDefaultTimeout(35000);
      const subLog = observe(p, `fullscreen_${mode}`);
      await p.addInitScript((m) => {
        window.__rejections = 0;
        window.addEventListener('unhandledrejection', () => { window.__rejections++; });
        const proto = Element.prototype;
        if (m === 'unsupported') {
          for (const fn of ['requestFullscreen', 'webkitRequestFullscreen', 'mozRequestFullScreen', 'msRequestFullscreen']) {
            Object.defineProperty(proto, fn, { value: undefined, configurable: true, writable: true });
          }
        } else {
          Object.defineProperty(proto, 'requestFullscreen', {
            value: () => Promise.reject(new Error('Fullscreen disallowed')),
            configurable: true,
            writable: true,
          });
        }
      }, mode);
      await p.goto(origin);
      await p.waitForFunction(() => !!window.__game);
      await p.locator('#start-single-btn').tap();
      await p.locator('#hud').waitFor({ state: 'visible' });
      await p.locator('#btn-fullscreen').tap();
      await p.waitForTimeout(100);
      const rej = await p.evaluate(() => window.__rejections);
      assert.equal(rej, 0, `${mode} 场景不应有 unhandledrejection`);
      assert.equal((await p.evaluate(() => window.__game.getState().mode)), 'single');
      subLog.closing = true;
      await ctx.close();
    }
    console.log('  ✓ 子测试 C: 不支持全屏 (iOS Safari) 与 Promise 拒绝静默兜底通过');
    console.log('✓ 场景 4: 全屏状态机与 8 入口验收 通过');
  } finally {
    if (log) log.closing = true;
    await browser.close();
  }
}

await mkdir(SCREENSHOT_DIR, { recursive: true });
let game = null;
let origin = BASE_URL;
let failed = false;

try {
  if (!origin) {
    game = createGameServer();
    const { port } = await game.start(0, '127.0.0.1');
    origin = `http://127.0.0.1:${port}`;
  }
  console.log('v2.1 Fullscreen & Touch Verification:', origin);
  await scenarioMobile390(origin);
  await scenarioDesktopMode980(origin);
  await scenarioPc1280(origin);
  await scenarioFullscreenStateMachine(origin);
} catch (err) {
  failed = true;
  console.error(err);
} finally {
  if (game) {
    for (const ws of game.wss?.clients ?? []) ws.terminate();
    game.server?.closeIdleConnections?.();
    game.server?.closeAllConnections?.();
    await game.close();
  }
}

if (failed || errors.length > 0) {
  console.error(`验证失败，错误数: ${errors.length}`);
  process.exit(1);
}
console.log('✓ v2.1 全场景 Playwright 验证通过，0 console.error / 0 pageerror / 0 requestfailed');
process.exit(0);
