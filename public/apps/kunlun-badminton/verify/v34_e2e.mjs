import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { BASE_URL, ADMIN_PASSWORD_FILE, ADMIN_PASSWORD, PREFIX = 'v34' } = process.env;
const directory = fileURLToPath(new URL('.', import.meta.url));
const results = [];
const errors = { 'console.error': [], pageerror: [], requestfailed: [] };
let browser, server, temp, base, password;

function check(ok, label) {
  results.push([Boolean(ok), label]);
}
async function run(label, task) {
  try {
    await task();
    check(true, label + ' 执行完成');
  } catch (err) {
    check(false, label + ' ' + err.message);
  }
}

async function startServer() {
  temp = await mkdtemp(join(tmpdir(), 'badminton-v34-'));
  password = randomBytes(24).toString('hex');
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: join(directory, '..'),
    env: { ...process.env, PORT: '0', ADMIN_PASSWORD: password, PLAYERS_DB_PATH: join(temp, 'players.json') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('本地服务启动超时')), 15000);
    let log = '', reason = '';
    server.stderr.setEncoding('utf8').on('data', chunk => {
      reason ||= chunk.match(/listen E[A-Z]+/)?.[0] ?? '';
    });
    server.stdout.setEncoding('utf8').on('data', chunk => {
      log += chunk;
      const port = log.match(/http:\/\/\S+:(\d+)\s/)?.[1];
      if (port) {
        clearTimeout(timer);
        resolve('http://127.0.0.1:' + port);
      }
    });
    server.once('error', reject);
    server.once('exit', code => {
      clearTimeout(timer);
      reject(Error('本地服务退出 ' + code + ' ' + reason));
    });
  });
}

async function visit(name, task) {
  const mobile = name === 'mobile';
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1280, height: 720 };
  const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile });
  await page.addInitScript(() => localStorage.setItem('kunlun_blade_welcome_auth_seen_v1', '1'));
  page.setDefaultTimeout(15000);
  page.on('console', msg => {
    if (msg.type() === 'error') errors['console.error'].push(name + ' ' + msg.text());
  });
  page.on('pageerror', err => errors.pageerror.push(name + ' ' + err.message));
  page.on('requestfailed', req => errors.requestfailed.push(name + ' ' + req.url() + ' ' + req.failure()?.errorText));
  try {
    await page.goto(new URL(name === 'admin' ? '/admin' : '/', base).href, { timeout: 45000 });
    if (name !== 'admin') await page.locator('#home-screen').waitFor();
    await task(page);
  } finally {
    await page.context().close();
  }
}

async function capture(page, name) {
  const file = PREFIX + '_' + name + '.png';
  await page.screenshot({ path: join(directory, file) });
  check(true, file);
}
async function noBurst(page, label) {
  check(await page.locator('#btn-burst, .shot-btn-burst').count() === 0, label + ' 无独立必杀按钮');
}

async function home(page) {
  await noBurst(page, '首页');
  const players = page.locator('#character-grid > [data-character]:visible');
  const ids = await players.evaluateAll(nodes => nodes.map(n => n.dataset.character));
  check(ids.length === 6 && ['xulei','liyan','huanglingsheng','zhangli','lindan','leechongwei']
    .every(id => ids.includes(id)), '六位内置选手');
  check(await page.locator('#racket-grid [data-racket]:visible').count() >= 2, '球拍卡片');
  const preview = page.locator('#burst-preview');
  const stats = () => page.locator('.attr-val:visible').evaluateAll(nodes => nodes.map(n => parseInt(n.textContent, 10)));
  await page.locator('[data-character="liyan"].loadout-card').tap();
  const previous = await preview.innerText();
  await page.locator('[data-character="xulei"].loadout-card').tap();
  const burst = await preview.innerText();
  check(await preview.isVisible() && previous !== burst && /满能进化.*杀球.*→\s*\S/.test(burst), '切换选手刷新满能进化');
  await page.locator('.stats-heading').filter({ hasText: '实战综合属性' }).waitFor();
  for (const id of ['heavy', 'aero']) {
    const before = await stats();
    // 进化由选手决定，换拍会重新写入相同文案。
    const oldText = await preview.evaluateHandle(el => el.firstChild);
    const card = page.locator('#racket-grid [data-racket="' + id + '"]');
    await card.tap();
    const after = await stats();
    check(await card.getAttribute('aria-checked') === 'true' && after.length === 4 &&
      after.every(Number.isFinite) && after.some((v,i) => v !== before[i]), id + ' 刷新实战综合属性');
    check(await oldText.evaluate(node => !node.isConnected) && await preview.innerText() === burst,
      id + ' 刷新并保留当前选手进化预览');
    await oldText.dispose();
  }
  await page.locator('.stats-heading').evaluate(el => el.scrollIntoView({ block: 'center' }));
  await capture(page, 'mobile_home');
}

async function enterGame(page) {
  await page.locator('#start-single-btn').click();
  await page.locator('#hud').waitFor();
  const skip = page.locator('#tutorial-skip-btn');
  if (await skip.isVisible()) await skip.click();
  await page.locator('#tutorial-overlay').waitFor({ state: 'hidden' });
  await page.locator('#game-canvas').waitFor();
  await page.waitForFunction(() => {
    const state = window.__game?.getState();
    return state?.mode === 'single' && state.matchFormat === 'singles' &&
      state.nearPlayer && state.farPlayer && state.shuttle?.pos;
  });
  check(true, '单打对局、双方选手和羽毛球已就绪');
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#game-canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    return gl && !gl.isContextLost() && gl.drawingBufferWidth && gl.drawingBufferHeight;
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
    for (let i = 0; i < 12; i++) await new Promise(requestAnimationFrame);
  });
}

function separate(a, b) {
  return a.x + a.width <= b.x || b.x + b.width <= a.x ||
    a.y + a.height <= b.y || b.y + b.height <= a.y;
}
async function mobileGame(page) {
  await enterGame(page);
  await noBurst(page, '对局');
  const { width, height } = page.viewportSize();
  const joy = await page.locator('.joy-base').boundingBox();
  check(joy && joy.x + joy.width <= width / 2 && joy.y > height / 2, '左下摇杆');
  const boxes = new Map();
  check(await page.locator('.shot-btn:visible').count() === 6, '六个可见打法键');
  for (const shot of ['smash','drive','clear','drop','net','feint']) {
    const button = page.locator('.shot-btn[data-shot="' + shot + '"]');
    const box = await button.isVisible() && await button.boundingBox();
    check(box && box.x >= 0 && box.x + box.width <= width && box.y >= height / 2 &&
      box.y + box.height <= height && box.x + box.width / 2 >= width / 2,
      shot + ' 可见且中心在右下，边界在视口内 ' + JSON.stringify(box));
    if (!box) continue;
    check(joy && separate(box, joy), shot + ' 不压摇杆');
    for (const [other, rect] of boxes) check(separate(box, rect), shot + ' 与 ' + other + ' 无重叠');
    boxes.set(shot, box);
  }
  const before = Object.values(errors).flat().length;
  await page.locator('.shot-btn-drive').tap();
  await page.waitForTimeout(500);
  check(Object.values(errors).flat().length === before, '点击平抽后无新增错误');
  await capture(page, 'mobile_game');
}

async function admin(page) {
  const input = page.locator('#login-form #admin-password[type=password]');
  await input.waitFor();
  check(await input.isEditable() && await page.locator('#login-submit').isVisible(), '管理员登录表单');
  if (BASE_URL) password = ADMIN_PASSWORD_FILE ? (await readFile(ADMIN_PASSWORD_FILE, 'utf8')).trimEnd() : ADMIN_PASSWORD;
  if (!password) throw Error('缺少 ADMIN_PASSWORD_FILE 或 ADMIN_PASSWORD');
  await input.fill(password);
  await page.locator('#login-submit').click();
  await page.locator('#console-view').waitFor();
  await page.locator('#users-body tr:visible, #users-empty:visible').first().waitFor();
  const values = await page.locator('.kpi-value:visible').allTextContents();
  check(values.length === 5 && values.every(v => /\d/.test(v)), '运营总览五项 KPI');
  check(await page.locator('table:has(#users-body)').isVisible() && await input.isHidden(), '用户表已加载且登录表单已隐藏');
  await capture(page, 'admin');
}

try {
  if (!PREFIX || /[\\/]/.test(PREFIX)) throw Error('无效的 PREFIX');
  const { chromium } = await import('playwright').catch(() =>
    import('/workspace/know-your-schedule-upgrade/05_应用程序/node_modules/playwright/index.mjs'));
  base = BASE_URL || await startServer();
  browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome',
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-zygote'],
  });
  await run('手机', () => visit('mobile', async page => {
    await run('A 首页', () => home(page));
    await run('B 手机对局', () => mobileGame(page));
  }));
  await run('C 桌面对局', () => visit('desktop', async page => {
    await enterGame(page);
    await capture(page, 'desktop_game');
  }));
  await run('D 后台', () => visit('admin', admin));
} catch (err) {
  check(false, err.message);
} finally {
  await browser?.close();
  if (server?.pid && server.exitCode === null && !server.signalCode) {
    const exited = once(server, 'exit');
    server.kill();
    const timer = setTimeout(() => server.kill('SIGKILL'), 3000);
    await exited;
    clearTimeout(timer);
  }
  if (temp) await rm(temp, { recursive: true, force: true });
  const redact = text => password ? text.replaceAll(password, '[REDACTED]') : text;
  for (const [kind, events] of Object.entries(errors)) {
    check(!events.length, kind + ' = ' + events.length);
    for (const event of events) console.error(kind, redact(event));
  }
  for (const [ok, label] of results) console.log(ok ? 'PASS' : 'FAIL', redact(label));
  if (results.some(([ok]) => !ok)) process.exitCode = 1;
}
