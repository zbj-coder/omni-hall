import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { on, once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import WebSocket from 'ws';
import { chromium } from '/workspace/know-your-schedule-upgrade/05_应用程序/node_modules/playwright/index.mjs';

const { values } = parseArgs({ options: {
  url: { type: 'string' },
  prefix: { type: 'string', default: 'v33' },
  'ws-test': { type: 'boolean' }, // Included in every run.
} });
assert(values.prefix && !/[\\/]/.test(values.prefix), '--prefix must be a filename prefix');
const output = join(fileURLToPath(new URL('.', import.meta.url)), values.prefix);
let server, temp, browser;

async function startServer() {
  temp = await mkdtemp(join(tmpdir(), 'badminton-v33-'));
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, PORT: '0', PLAYERS_DB_PATH: join(temp, 'players.json') },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Local server startup timed out')), 15000);
    let log = '';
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
      reject(Error('Local server exited: ' + code));
    });
  });
}

async function smoke(base) {
  const response = await fetch(new URL('/health', base), { signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200, '/health HTTP ' + response.status);
  const health = await response.json();
  assert.equal(health.ok, true, '/health ok');
  assert.equal(health.version, '3.3', '/health version ' + health.version);

  const url = new URL('/ws', base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const sockets = [];
  async function connect(name) {
    const ws = new WebSocket(url, { handshakeTimeout: 10000 });
    sockets.push(ws);
    // Buffer frames from connection time, including back-to-back match events.
    const frames = on(ws, 'message', { close: ['close'], signal: AbortSignal.timeout(30000) });
    await once(ws, 'open');
    return {
      ws,
      send: data => ws.send(JSON.stringify(data)),
      async receive(type) {
        try {
          while (true) {
            const { value, done } = await frames.next();
            if (done) throw Error('socket closed');
            const msg = JSON.parse(value[0]);
            if (msg.type === 'error') throw Error(msg.code + ' ' + msg.message);
            if (msg.type === type) return msg;
          }
        } catch (err) {
          throw Error(name + ' waiting for ' + type + ': ' + err.message);
        }
      },
    };
  }

  try {
    const host = await connect('host');
    host.send({ type: 'create_room' });
    const { roomId, playerToken } = await host.receive('room_created');
    assert(roomId && playerToken, 'room_created missing roomId or playerToken');
    const spectator = await connect('spectator');
    spectator.send({ type: 'spectate_room', roomId, name: '测试观众' });
    await spectator.receive('spectate_joined');
    const text = '观众弹幕实测666';
    spectator.send({ type: 'chat', text, kind: 'danmaku' });
    const chat = await host.receive('chat');
    assert.equal(chat.role, 'spectator');
    assert.equal(chat.text, text);

    const closed = once(host.ws, 'close');
    host.ws.terminate();
    await closed;
    const friend = await connect('friend');
    friend.send({ type: 'join_room', roomId });
    assert.equal((await friend.receive('room_joined')).waitingForHost, true, 'friend waitingForHost');
    const returning = await connect('returning host');
    returning.send({ type: 'reconnect_room', roomId, playerToken });
    for (const peer of [returning, friend]) {
      assert.equal((await peer.receive('match_start')).roomId, roomId);
    }
    returning.send({ type: 'leave_room' });
    console.log('PASS /health, spectator chat, host disconnect and reconnect');
  } finally {
    for (const ws of sockets) ws.terminate();
  }
}

async function checkPage(base, name) {
  const mobile = name.startsWith('mobile');
  const invite = name === 'mobile_invite';
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1280, height: 720 };
  const page = await browser.newPage({ viewport, hasTouch: mobile, isMobile: mobile });
  await page.addInitScript(() => localStorage.setItem('kunlun_blade_welcome_auth_seen_v1', '1'));
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push('console.error ' + msg.location().url + ' ' + msg.text());
  });
  page.on('pageerror', err => errors.push('pageerror ' + (err.stack || err.message)));
  page.on('requestfailed', req => {
    const reason = req.failure()?.errorText;
    if (req.isNavigationRequest() && reason === 'net::ERR_ABORTED') return;
    errors.push('requestfailed ' + req.url() + ' ' + reason);
  });
  const loc = selector => page.locator(selector);
  const click = selector => mobile ? loc(selector).tap() : loc(selector).click();
  const screenshot = () => page.screenshot({ path: output + '_' + name + '.png' });
  try {
    await page.goto(new URL(invite ? '/?room=V798D2' : '/', base).href, { timeout: 45000 });
    await loc('#home-screen').waitFor();
    if (invite) {
      await loc('#home-invite-banner').waitFor();
      await loc('#home-invite-code').filter({ hasText: 'V798D2' }).waitFor();
      for (const id of ['#btn-invite-join', '#btn-invite-spectate']) {
        await loc(id).waitFor();
        const box = await loc(id).boundingBox();
        assert(box && box.y >= 0 && box.y + box.height <= viewport.height &&
          box.x >= 0 && box.x + box.width <= viewport.width, id + ' outside viewport ' + JSON.stringify(box));
      }
      await screenshot();
    } else {
      await click('#start-single-btn');
      await loc('#hud').waitFor();
      if (await loc('#tutorial-skip-btn').isVisible()) await click('#tutorial-skip-btn');
      await loc('#tutorial-overlay').waitFor({ state: 'hidden' });
      const toggle = '#hud-danmaku-btn';
      await loc(toggle).waitFor();
      await loc('#hud-chat-btn').waitFor();
      await click('#hud-chat-btn');
      const drawer = loc('#chat-drawer');
      await drawer.waitFor();
      if (mobile) {
        const box = await drawer.boundingBox();
        assert(box && box.y + box.height <= viewport.height - 220,
          'Chat overlaps bottom 220px: ' + JSON.stringify(box));
        await click('#chat-quick-bar button:has-text("好球！")');
        await loc('#chat-messages').filter({ hasText: '好球！' }).waitFor();
      }
      const text = mobile ? '测试弹幕666' : '桌面端弹幕测试';
      await loc('#chat-input').fill(text);
      await click('#chat-send-btn');
      await loc('#chat-messages').filter({ hasText: text }).waitFor();
      const item = loc('#danmaku-layer .dm-item').filter({ hasText: text }).first();
      await item.waitFor();
      // Capture the message after it has moved onto the court.
      const startX = (await item.boundingBox()).x;
      await page.waitForFunction(({ text, startX }) => {
        const el = [...document.querySelectorAll('#danmaku-layer .dm-item')]
          .find(node => node.textContent.includes(text));
        const box = el?.getBoundingClientRect();
        return box && Math.abs(box.x - startX) > 2 && box.right > 0 && box.left < innerWidth - 60;
      }, { text, startX }, { timeout: 6000 });
      await screenshot();
      if (mobile) {
        await click(toggle);
        assert.equal(await loc(toggle).getAttribute('aria-pressed'), 'false');
        assert(await loc('#danmaku-layer').isHidden() || await loc('#danmaku-layer .dm-item').count() === 0,
          'Danmaku still visible after disabling');
        await click(toggle);
        assert.equal(await loc(toggle).getAttribute('aria-pressed'), 'true');
      }
    }
  } finally {
    await page.context().close();
    for (const error of errors) console.error(name, error);
  }
  assert.deepEqual(errors, []);
  console.log('PASS', name, '0 console.error, 0 pageerror, 0 requestfailed');
}

try {
  const base = new URL(values.url ?? await startServer());
  console.log('Target', base.href);
  await smoke(base);
  browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome',
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-zygote'],
  });
  for (const name of ['mobile_invite', 'mobile_chat', 'desktop_chat']) {
    console.log('Checking', name);
    await checkPage(base, name);
  }
} finally {
  if (server?.pid && server.exitCode === null && !server.signalCode) {
    const exited = once(server, 'exit');
    server.kill();
    const timer = setTimeout(() => server.kill('SIGKILL'), 3000);
    await exited;
    clearTimeout(timer);
  }
  await browser?.close();
  if (temp) await rm(temp, { recursive: true, force: true });
}
