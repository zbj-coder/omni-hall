'use strict';
const C = require('../lib/chess');

let fail = 0;
function eq(label, got, want) {
  const ok = String(got) === String(want);
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: ${got} (want ${want})`);
}

// 1) perft 校验走法生成
const start = C.parseFen(C.START_FEN);
eq('perft(1) start', C.perft(start, 1), 20);
eq('perft(2) start', C.perft(start, 2), 400);
eq('perft(3) start', C.perft(start, 3), 8902);
eq('perft(4) start', C.perft(start, 4), 197281);

const kiwi = C.parseFen('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1');
eq('perft(1) kiwipete', C.perft(kiwi, 1), 48);
eq('perft(2) kiwipete', C.perft(kiwi, 2), 2039);
eq('perft(3) kiwipete', C.perft(kiwi, 3), 97862);

const pos3 = C.parseFen('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1');
eq('perft(1) pos3', C.perft(pos3, 1), 14);
eq('perft(2) pos3', C.perft(pos3, 2), 191);
eq('perft(3) pos3', C.perft(pos3, 3), 2812);

// 2) 学者将死
const scholars = '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0';
const r1 = C.replay(scholars);
eq('scholars ok', r1.ok, true);
eq('scholars result', r1.result, '1-0');
eq('scholars reason', r1.status.reason, 'checkmate');

// 3) 王车易位 + 吃过路兵 + 升变
const castle = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6 5. d3 d6 6. Bg5 Bg4 1/2-1/2';
eq('castle ok', C.replay(castle).ok, true);
const ep = '1. e4 a6 2. e5 d5 3. exd6 1/2-1/2';
const epRes = C.replay(ep);
eq('en-passant ok', epRes.ok, true);
const promoRes = C.replay(['g8=Q+'], '8/6P1/8/8/8/8/8/k6K w - - 0 1');
eq('promotion ok', promoRes.ok, true);
eq('promotion san', promoRes.plies, 1);
const promoCap = C.replay(['bxa8=Q'], 'rk6/1P6/8/8/8/8/8/7K w - - 0 1');
eq('promotion capture ok', promoCap.ok, true);

// 4) 非法着法必须被拒（将死后继续走子）
const bad = '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0 Ke2';
eq('move after mate rejected', C.replay(bad).ok, false);
const bad2 = '1. e4 e5 2. e3 0-1';
eq('illegal token rejected', C.replay(bad2).ok, false);

// 5) 逼和
const stale = C.parseFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
eq('stalemate detected', C.statusOf(stale).reason, 'stalemate');

// 6) 子力不足
const insuf = C.parseFen('8/8/4k3/8/8/4K3/8/6B1 w - - 0 1');
eq('insufficient material', C.statusOf(insuf).reason, 'insufficient');

// 7) SAN 消歧义
const dis = C.parseFen('4k3/8/8/8/8/8/8/R6R w - - 0 1');
const moves = C.legalMoves(dis);
const ra1d1 = moves.find(m => C.moveToUci(m) === 'a1d1');
eq('disambiguation file', C.sanOf(dis, ra1d1), 'Rad1');

// 8) 空 PGN（双方未走棋）允许作为 0 步
eq('empty pgn ok', C.replay('').ok, true);

console.log(fail === 0 ? '\nALL CHESS TESTS PASSED' : `\n${fail} FAILURES`);
process.exit(fail === 0 ? 0 : 1);

