'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const xq = require('../public/xiangqi-engine');
const { RoomHub } = require('../lib/rooms');
const { settleXiangqiRoom } = require('../lib/rating-service');
const { openDB } = require('../lib/db');
const { Store } = require('../lib/store');

let passed = 0;
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passed++; console.log('PASS', name); })
    .catch(err => {
      console.error('FAIL', name);
      console.error(err);
      process.exitCode = 1;
    });
}

(async () => {
  await test('初始局面有 44 个合法着法', () => {
    const s = xq.parseFen(xq.START_FEN);
    assert.strictEqual(xq.allLegalMoves(s).length, 44);
  });

  await test('红炮可走当头炮，随后轮到黑方', () => {
    let s = xq.parseFen(xq.START_FEN);
    const res = xq.applyToken(s, '7,1-7,4');
    assert.ok(res.ok, res.error);
    assert.strictEqual(res.state.turn, 'b');
    const wrong = xq.applyToken(res.state, '7,4-7,3');
    assert.strictEqual(wrong.ok, false);
  });

  await test('开局马被己方象限制时只返回合法落点', () => {
    const s = xq.parseFen(xq.START_FEN);
    const moves = xq.legalMovesFrom(s, 9, 1).map(m => `${m.tr},${m.tc}`);
    assert.deepStrictEqual(moves, ['7,0', '7,2']);
  });

  await test('将帅不能无遮挡照面', () => {
    const s = xq.parseFen('4k4/9/9/9/9/9/9/9/9/4K4 w - - 0 1');
    assert.strictEqual(xq.generalsFacing(s.board), true);
    assert.strictEqual(xq.inCheck(s, 'w'), true);
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qilu-xq-test-'));
  const db = await openDB({ dataDir: dir });
  const store = new Store(db);
  await store.createPlayer({ playerId: 'xq-red', name: '红方' });
  await store.createPlayer({ playerId: 'xq-black', name: '黑方' });

  const rooms = new RoomHub();
  const created = rooms.create({
    playerId: 'xq-red', name: '红方', color: 'w', gameType: 'xiangqi', rated: true
  });
  const joined = rooms.join(created.roomId, { playerId: 'xq-black', name: '黑方' });

  await test('房间按中国象棋规则中转着法', () => {
    assert.strictEqual(created.ok, true);
    assert.strictEqual(joined.ok, true);
    assert.strictEqual(created.room.gameType, 'xiangqi');
    const move = rooms.move(created.roomId, created.token, '7,1-7,4');
    assert.ok(move.ok, move.error);
    assert.strictEqual(move.fen.includes('C'), true);
    const illegal = rooms.move(created.roomId, created.token, '9,0-8,0');
    assert.strictEqual(illegal.ok, false);
  });

  await test('服务端终局结算双方中国象棋 ELO 且幂等', async () => {
    const room = rooms.get(created.roomId);
    room.status = 'over';
    room.result = '1-0';
    room.reason = 'checkmate';
    room.moves = ['7,1-7,4', '2,1-2,4', '7,4-0,4', '2,4-0,4'];

    const rating = await settleXiangqiRoom(store, room);
    assert.ok(rating);
    assert.strictEqual(rating.deltas.w, 16);
    assert.strictEqual(rating.deltas.b, -16);

    const red = await store.getGameRating('xq-red', 'xiangqi');
    const black = await store.getGameRating('xq-black', 'xiangqi');
    assert.strictEqual(red.rating, 816);
    assert.strictEqual(black.rating, 784);
    assert.strictEqual(red.wins, 1);
    assert.strictEqual(black.losses, 1);

    const again = await settleXiangqiRoom(store, room);
    assert.strictEqual(again, rating);
    const matches = await store.listMatches({ playerId: 'xq-red', limit: 10 });
    assert.strictEqual(matches.filter(m => m.game_type === 'xiangqi').length, 1);
  });

  clearInterval(rooms.timer);
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${passed} Xiangqi tests passed`);
})().catch(err => {
  console.error(err);
  process.exit(1);
});
