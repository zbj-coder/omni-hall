import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { chromium, request } from '/workspace/know-your-schedule-upgrade/05_应用程序/node_modules/playwright/index.mjs';

const prefix = process.env.SCREENSHOT_PREFIX || 'verify/v32';
let server, temp, browser, api;

async function startServer() {
  temp = await mkdtemp(join(tmpdir(), 'badminton-e2e-'));
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, PORT: '0', PLAYERS_DB_PATH: join(temp, 'players.json') },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('服务启动超时')), 15000);
    let log = '';
    server.stdout.setEncoding('utf8').on('data', chunk => {
      log += chunk;
      const port = log.match(/http:\/\/[^\s]+:(\d+)\s/)?.[1];
      if (port) {
        clearTimeout(timer);
        resolve('http://127.0.0.1:' + port);
      }
    });
    server.once('error', reject);
    server.once('exit', code => {
      clearTimeout(timer);
      reject(Error('服务提前退出 ' + code));
    });
  });
}

async function checkApi() {
  async function call(path, status = 200, data, headers) {
    const res = await api.fetch(path, {
      method: data ? 'POST' : 'GET', data, headers, maxRedirects: 0,
    });
    assert.equal(res.status(), status, path + ' HTTP ' + res.status());
    return res;
  }
  const health = await (await call('/health')).json();
  assert.equal(health.ok, true);
  assert.equal(health.version, '3.2');
  for (const name of ['smash_heavy', 'hit_frame', 'shoe_squeak']) {
    const res = await call('/assets/sfx/' + name + '.mp3');
    assert.match(res.headers()['content-type'] || '', /audio\/mpeg/i);
    assert((await res.body()).length > 0, name);
  }
  const account = {
    name: 'e2e_' + randomBytes(6).toString('hex'),
    password: randomBytes(12).toString('hex'),
  };
  const register = '/api/auth/register', login = '/api/auth/login';
  const registered = await (await call(register, 200, account)).json();
  assert(registered.token?.trim(), '注册缺少 token');
  await call(register, 409, account);
  await call(login, 401, { ...account, password: 'wrong' });
  const { token } = await (await call(login, 200, account)).json();
  assert(token?.trim(), '登录缺少 token');
  const auth = { Authorization: 'Bearer ' + token };
  const me = async () => (await call('/api/auth/me', 200, undefined, auth)).json();
  assert.equal((await me()).player.name, account.name);
  const report = await call('/api/stats/report', 200, { won: true, isDoubles: true }, auth);
  assert((await report.json()).player.matches >= 1);
  assert((await me()).player.matches >= 1);
  console.log('PASS health, audio, auth, stats');
}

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

async function checkLayout(page) {
  const issues = await page.evaluate(() => {
    const errors = [];
    if (document.documentElement.scrollWidth > innerWidth || document.body.scrollWidth > innerWidth)
      errors.push('页面横向溢出');
    const boxes = [];
    for (const el of document.querySelectorAll('#hud-shuttle-durability, .tactic-btn, .shot-btn, .joy-base, #hud button')) {
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height || getComputedStyle(el).visibility === 'hidden') continue;
      const name = el.id || el.dataset.shot || el.className;
      if (b.left < 0 || b.top < 0 || b.right > innerWidth || b.bottom > innerHeight)
        errors.push(name + ' 越界');
      // 圆形击球键的外接矩形可能相交，按实际半径判断。
      const circle = b.width === b.height && getComputedStyle(el).borderTopLeftRadius === '50%';
      for (const [other, a, round] of boxes) {
        if (circle && round && Math.hypot(
          a.x + a.width / 2 - b.x - b.width / 2,
          a.y + a.height / 2 - b.y - b.height / 2,
        ) >= (a.width + b.width) / 2) continue;
        if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
          errors.push(name + ' 与 ' + other + ' 重叠');
      }
      boxes.push([name, b, circle]);
      if (el.matches('.tactic-btn, .shot-btn')) {
        const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        if (!el.contains(top)) errors.push(name + ' 被遮挡 ' + top?.className);
      }
    }
    return errors;
  });
  assert.deepEqual(issues, []);
}

async function run(name, width, height, hasTouch, isMobile = false) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch, isMobile });
  await page.addInitScript(() => localStorage.setItem('kunlun_blade_welcome_auth_seen_v1', '1'));
  page.setDefaultTimeout(15000);
  const errors = [];
  const fail = message => { errors.push(message); console.error(name, message); };
  page.on('console', m => { if (m.type() === 'error') fail(m.text() + ' ' + m.location().url); });
  page.on('pageerror', e => fail(e.stack || e.message));
  page.on('requestfailed', r => fail(r.url() + ' ' + r.failure()?.errorText));
  const loc = selector => page.locator(selector);
  const click = selector => hasTouch ? loc(selector).tap() : loc(selector).click();
  const visible = async (selector, pattern) => {
    await loc(selector).waitFor();
    if (pattern) assert.match(await loc(selector).innerText(), pattern, selector);
  };
  const screenshot = stage => page.screenshot({ path: prefix + '_' + name + '_' + stage + '.png' });
  try {
    await page.goto(baseURL, { timeout: 45000, waitUntil: 'domcontentloaded' });
    await loc('#home-screen').waitFor({ state: 'visible', timeout: 45000 });
    await page.waitForFunction(() => !!window.__game);
    assert.match(await page.title(), /昆仑羽刃/);
    await visible('#home-screen h1', /昆仑羽刃/);
    for (const text of ['徐磊', '李岩', '黄玲生', '张力', '林丹', '李宗伟'])
      await loc('#character-grid').getByText(text, { exact: true }).waitFor();
    for (const text of ['力量', '速度', '耐力', '技巧'])
      await loc('#character-stats').getByText(text, { exact: true }).waitFor();
    await visible('#home-auth-bar', /联机账号/);
    await visible('#btn-auth-open', /登录\s*\/\s*注册/);
    if (isMobile) await screenshot('home');
    await click('#btn-auth-open');
    await visible('#auth-modal', /登录[\s\S]*注册/);
    await click('#auth-close-btn');
    await loc('#auth-modal').waitFor({ state: 'hidden' });
    await visible('#format-doubles-btn', /双打 2v2/);
    await click('#format-doubles-btn');
    await visible('#teammate-summary', /徐磊\s*\+\s*李岩/);
    await visible('#teammate-grid .is-selected', /李岩/);
    assert.equal(await loc('#character-grid .master-badge').count(), 2);
    assert.equal(await loc('#teammate-grid .master-badge').count(), 2);
    await loc('#character-grid').evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await screenshot('players');
    await click('#add-player');
    await loc('[name=playerName]').fill('<b> 羽');
    for (const [id, expected] of Object.entries({
      xulei: [74, 56, 58, 54], liyan: [62, 61, 63, 60],
      huanglingsheng: [52, 58, 56, 75], zhangli: [53, 74, 70, 55],
    })) {
      await loc('[name=templateId]').selectOption(id);
      for (const [i, key] of ['power', 'speed', 'stamina', 'technique'].entries()) {
        const field = loc('[name=' + key + ']');
        assert.deepEqual(await field.evaluate(el => [el.valueAsNumber, el.min, el.max]), [expected[i], '40', '99']);
      }
    }
    await loc('[name=handedness]').selectOption('left');
    assert.ok(await loc('#player-editor').evaluate(el => el.scrollWidth <= el.clientWidth));
    await screenshot('editor');
    await click('#player-form .btn-primary');
    assert.equal(await loc('.custom-card .is-selected strong').textContent(), '<b>羽');
    await visible('.custom-card .is-selected small', /极速覆盖/);
    await click('#character-grid [data-character=xulei]');
    await visible('[data-teammate^=custom_]', /<b>羽/);
    await click('.custom-card .loadout-card');
    await click('.delete-player');
    await visible('#character-grid .is-selected', /徐磊/);
    await visible('#teammate-grid .is-selected', /李岩/);
    await click('#start-single-btn');
    await visible('#game-canvas');
    await visible('#btn-doubles-tactic');
    if (await loc('#tutorial-skip-btn').isVisible()) await click('#tutorial-skip-btn');
    await loc('#tutorial-overlay').waitFor({ state: 'hidden' });
    const state = await page.evaluate(() => window.__game.getState());
    assert.equal(state.matchFormat, 'doubles');
    assert(state.nearPartner && state.farPartner && state.nearPlayer && state.farPlayer);
    assert.equal(state.isTouch, hasTouch);
    await checkCanvas(page);
    await visible('#hud-shuttle-durability-val', /\d+%/);
    await visible('[data-shot="net"]', /搓网/);
    await visible('[data-shot="feint"]', /假动作/);
    await checkLayout(page);
    await screenshot('doubles');
    const label = await loc('#btn-doubles-tactic').innerText();
    await click('#btn-doubles-tactic');
    await page.waitForFunction(old => window.__game.getState().doublesTactic !== old, state.doublesTactic);
    assert.notEqual(await loc('#btn-doubles-tactic').innerText(), label);
    assert.equal(await page.evaluate(() => window.__game.getState().phase), 'serve');
    if (hasTouch) await click('[data-shot="smash"]');
    else await page.keyboard.press('Space');
    await page.waitForFunction(() => {
      const s = window.__game.getState();
      return s.phase === 'rally' && s.shuttle.inFlight && s.shuttle.lastHitter === 'near';
    });
  } finally {
    await page.context().close();
  }
  assert.deepEqual(errors, []);
  console.log('PASS', name, width, height, '0 console.error, 0 pageerror, 0 requestfailed');
}

let baseURL = process.env.BASE_URL;
try {
  baseURL ||= await startServer();
  console.log(baseURL);
  await mkdir(dirname(prefix), { recursive: true });
  api = await request.newContext({ baseURL });
  await checkApi();
  browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome',
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-zygote'],
  });
  await run('mobile', 390, 844, true, true);
  await run('tablet980', 980, 1900, true);
  await run('desktop', 1280, 720, false);
} finally {
  if (server?.pid && server.exitCode === null && !server.signalCode) {
    const exited = once(server, 'exit');
    server.kill();
    const timer = setTimeout(() => server.kill('SIGKILL'), 3000);
    await exited;
    clearTimeout(timer);
  }
  await browser?.close();
  await api?.dispose();
  if (temp) await rm(temp, { recursive: true, force: true });
}
