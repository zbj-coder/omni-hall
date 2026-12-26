'use strict';
/**
 * 服务端房间终局计分。
 * 中国象棋在线房间的着法已经在 RoomHub 内逐步通过规则引擎校验，
 * 因此终局可直接按房间结果给双方写入分棋种 ELO，不接受客户端单独上报胜负。
 */

const { expectedScore, kFactor, clampInt } = require('./verify');

const FLOOR = 100;
const MAX_DELTA = 60;

function outcomeForColor(room, color) {
  if (room.result === '1-0') return color === 'w' ? 'win' : 'loss';
  if (room.result === '0-1') return color === 'b' ? 'win' : 'loss';
  if (room.result === '1/2-1/2') return 'draw';
  return null;
}

async function settleXiangqiRoom(store, room) {
  if (!room || room.gameType !== 'xiangqi' || !room.rated) return null;
  if (room.settled || room.status !== 'over' || !room.result) return room.ratingResult || null;
  const red = room.players && room.players.w;
  const black = room.players && room.players.b;
  if (!red || !black || !red.playerId || !black.playerId) return null;

  const [redRow, blackRow] = await Promise.all([
    store.getGameRating(red.playerId, 'xiangqi'),
    store.getGameRating(black.playerId, 'xiangqi')
  ]);
  const redBefore = clampInt(redRow.rating, FLOOR, 3500, 800);
  const blackBefore = clampInt(blackRow.rating, FLOOR, 3500, 800);
  const now = new Date().toISOString();
  const moveText = room.moves.join(' ');
  const resultByColor = {};
  const deltas = {};
  const ratings = {};

  for (const color of ['w', 'b']) {
    const seat = color === 'w' ? red : black;
    const opponent = color === 'w' ? black : red;
    const before = color === 'w' ? redBefore : blackBefore;
    const opponentBefore = color === 'w' ? blackBefore : redBefore;
    const outcome = outcomeForColor(room, color);
    if (!outcome) continue;
    const score = outcome === 'win' ? 1 : outcome === 'loss' ? 0 : 0.5;
    const expected = expectedScore(before, opponentBefore);
    let delta = room.moves.length >= 4
      ? Math.round(kFactor(before) * (score - expected))
      : 0;
    delta = Math.max(-MAX_DELTA, Math.min(MAX_DELTA, delta));
    const after = Math.max(FLOOR, before + delta);
    const updated = await store.applyGameResult(seat.playerId, 'xiangqi', {
      rating: after,
      best: Math.max(before, after),
      outcome
    });
    resultByColor[color] = outcome;
    deltas[color] = delta;
    ratings[color] = updated.rating;

    await store.insertMatch({
      id: `xq_${room.id}_${color}`,
      player_id: seat.playerId,
      name: seat.name,
      game_type: 'xiangqi',
      mode: 'online',
      result: outcome,
      delta,
      rating_before: before,
      rating: after,
      opponent_rating: opponentBefore,
      expected: Number(expected.toFixed(4)),
      reason: room.reason || 'room-end',
      pgn: moveText,
      pgn_hash: null,
      plies: room.moves.length,
      player_color: color === 'w' ? 'r' : 'b',
      opponent_id: opponent.playerId,
      pair_key: null,
      verified: 1,
      verdict: 'server-room',
      elo_applied: delta !== 0 ? 1 : 0,
      at: now,
      server_at: now
    });
  }

  room.settled = true;
  room.ratingResult = {
    gameType: 'xiangqi',
    result: room.result,
    reason: room.reason,
    deltas,
    ratings,
    outcomes: resultByColor,
    at: now
  };
  return room.ratingResult;
}

module.exports = { settleXiangqiRoom, outcomeForColor };
