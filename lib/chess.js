'use strict';
/**
 * 服务端棋规引擎：用于对局仲裁。
 * 不依赖任何第三方库，支持王车易位、吃过路兵、升变、将军/将死/逼和、
 * 五十步、三次重复、子力不足判和。
 *
 * 棋盘索引 0..63 对应 a1..h8，棋子大写为白、小写为黑。
 */

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const FILES = 'abcdefgh';

function idx(file, rank) { return rank * 8 + file; }
function fileOf(i) { return i % 8; }
function rankOf(i) { return (i - (i % 8)) / 8; }
function squareName(i) { return FILES[fileOf(i)] + (rankOf(i) + 1); }
function parseSquare(s) {
  if (!/^[a-h][1-8]$/.test(s)) return -1;
  return idx(FILES.indexOf(s[0]), Number(s[1]) - 1);
}
function isWhite(p) { return p >= 'A' && p <= 'Z'; }
function isBlack(p) { return p >= 'a' && p <= 'z'; }
function colorOf(p) { return p === '.' ? null : (isWhite(p) ? 'w' : 'b'); }
function other(c) { return c === 'w' ? 'b' : 'w'; }

function parseFen(fen) {
  const parts = String(fen || START_FEN).trim().split(/\s+/);
  const board = new Array(64).fill('.');
  let rank = 7, file = 0;
  for (const ch of parts[0]) {
    if (ch === '/') { rank--; file = 0; }
    else if (/\d/.test(ch)) file += Number(ch);
    else { board[idx(file, rank)] = ch; file++; }
  }
  const turn = parts[1] === 'b' ? 'b' : 'w';
  const rights = parts[2] || '-';
  return {
    board,
    turn,
    castling: {
      K: rights.includes('K'), Q: rights.includes('Q'),
      k: rights.includes('k'), q: rights.includes('q')
    },
    ep: parts[3] && parts[3] !== '-' ? parseSquare(parts[3]) : -1,
    half: Number(parts[4] || 0) || 0,
    full: Number(parts[5] || 1) || 1
  };
}

function toFen(st) {
  let out = '';
  for (let r = 7; r >= 0; r--) {
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = st.board[idx(f, r)];
      if (p === '.') empty++;
      else { if (empty) { out += empty; empty = 0; } out += p; }
    }
    if (empty) out += empty;
    if (r > 0) out += '/';
  }
  const rights = `${st.castling.K ? 'K' : ''}${st.castling.Q ? 'Q' : ''}${st.castling.k ? 'k' : ''}${st.castling.q ? 'q' : ''}` || '-';
  const ep = st.ep >= 0 ? squareName(st.ep) : '-';
  return `${out} ${st.turn} ${rights} ${ep} ${st.half} ${st.full}`;
}

function cloneState(st) {
  return {
    board: st.board.slice(),
    turn: st.turn,
    castling: { ...st.castling },
    ep: st.ep,
    half: st.half,
    full: st.full
  };
}

const KNIGHT_DELTAS = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const BISHOP_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ROOK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const KING_DIRS = [...BISHOP_DIRS, ...ROOK_DIRS];

function inBoard(f, r) { return f >= 0 && f < 8 && r >= 0 && r < 8; }

function isAttacked(st, square, byColor) {
  const board = st.board;
  const f = fileOf(square), r = rankOf(square);
  const pawnDir = byColor === 'w' ? -1 : 1; // 攻击者位于目标格的 pawnDir 方向
  for (const df of [-1, 1]) {
    const pf = f + df, pr = r + pawnDir;
    if (inBoard(pf, pr)) {
      const p = board[idx(pf, pr)];
      if (p === (byColor === 'w' ? 'P' : 'p')) return true;
    }
  }
  for (const [df, dr] of KNIGHT_DELTAS) {
    const nf = f + df, nr = r + dr;
    if (inBoard(nf, nr)) {
      const p = board[idx(nf, nr)];
      if (p === (byColor === 'w' ? 'N' : 'n')) return true;
    }
  }
  for (const [df, dr] of KING_DIRS) {
    const nf = f + df, nr = r + dr;
    if (inBoard(nf, nr)) {
      const p = board[idx(nf, nr)];
      if (p === (byColor === 'w' ? 'K' : 'k')) return true;
    }
  }
  const bishopSet = byColor === 'w' ? ['B', 'Q'] : ['b', 'q'];
  for (const [df, dr] of BISHOP_DIRS) {
    let nf = f + df, nr = r + dr;
    while (inBoard(nf, nr)) {
      const p = board[idx(nf, nr)];
      if (p !== '.') { if (bishopSet.includes(p)) return true; break; }
      nf += df; nr += dr;
    }
  }
  const rookSet = byColor === 'w' ? ['R', 'Q'] : ['r', 'q'];
  for (const [df, dr] of ROOK_DIRS) {
    let nf = f + df, nr = r + dr;
    while (inBoard(nf, nr)) {
      const p = board[idx(nf, nr)];
      if (p !== '.') { if (rookSet.includes(p)) return true; break; }
      nf += df; nr += dr;
    }
  }
  return false;
}

function kingSquare(st, color) {
  const target = color === 'w' ? 'K' : 'k';
  for (let i = 0; i < 64; i++) if (st.board[i] === target) return i;
  return -1;
}

function inCheck(st, color) {
  const ks = kingSquare(st, color === undefined ? st.turn : color);
  if (ks < 0) return false;
  return isAttacked(st, ks, other(color === undefined ? st.turn : color));
}

function pseudoMoves(st) {
  const moves = [];
  const board = st.board;
  const me = st.turn;
  const push = (from, to, extra = {}) => {
    moves.push({ from, to, piece: board[from], cap: board[to], ...extra });
  };
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (p === '.' || colorOf(p) !== me) continue;
    const f = fileOf(i), r = rankOf(i);
    const lower = p.toLowerCase();
    if (lower === 'p') {
      const dir = me === 'w' ? 1 : -1;
      const startRank = me === 'w' ? 1 : 6;
      const promoRank = me === 'w' ? 7 : 0;
      const oneR = r + dir;
      if (inBoard(f, oneR) && board[idx(f, oneR)] === '.') {
        const to = idx(f, oneR);
        if (oneR === promoRank) {
          for (const pr of ['q', 'r', 'b', 'n']) push(i, to, { promo: me === 'w' ? pr.toUpperCase() : pr });
        } else {
          push(i, to);
          if (r === startRank) {
            const twoR = r + 2 * dir;
            if (board[idx(f, twoR)] === '.') push(i, idx(f, twoR), { double: true });
          }
        }
      }
      for (const df of [-1, 1]) {
        const tf = f + df, tr = oneR;
        if (!inBoard(tf, tr)) continue;
        const to = idx(tf, tr);
        const target = board[to];
        if (target !== '.' && colorOf(target) !== me) {
          if (tr === promoRank) {
            for (const pr of ['q', 'r', 'b', 'n']) push(i, to, { promo: me === 'w' ? pr.toUpperCase() : pr });
          } else push(i, to);
        } else if (to === st.ep && target === '.') {
          push(i, to, { ep: true });
        }
      }
      continue;
    }
    if (lower === 'n' || lower === 'k') {
      const deltas = lower === 'n' ? KNIGHT_DELTAS : KING_DIRS;
      for (const [df, dr] of deltas) {
        const nf = f + df, nr = r + dr;
        if (!inBoard(nf, nr)) continue;
        const to = idx(nf, nr);
        const target = board[to];
        if (target !== '.' && colorOf(target) === me) continue;
        push(i, to);
      }
      continue;
    }
    const dirs = lower === 'b' ? BISHOP_DIRS : lower === 'r' ? ROOK_DIRS : KING_DIRS;
    for (const [df, dr] of dirs) {
      let nf = f + df, nr = r + dr;
      while (inBoard(nf, nr)) {
        const to = idx(nf, nr);
        const target = board[to];
        if (target === '.') push(i, to);
        else {
          if (colorOf(target) !== me) push(i, to);
          break;
        }
        nf += df; nr += dr;
      }
    }
  }
  // 王车易位
  const rank = me === 'w' ? 0 : 7;
  const kSq = idx(4, rank);
  const king = board[kSq];
  if (king === (me === 'w' ? 'K' : 'k')) {
    const enemy = other(me);
    const canK = me === 'w' ? st.castling.K : st.castling.k;
    const canQ = me === 'w' ? st.castling.Q : st.castling.q;
    if (canK && board[idx(7, rank)] === (me === 'w' ? 'R' : 'r')
      && board[idx(5, rank)] === '.' && board[idx(6, rank)] === '.'
      && !isAttacked(st, kSq, enemy) && !isAttacked(st, idx(5, rank), enemy) && !isAttacked(st, idx(6, rank), enemy)) {
      moves.push({ from: kSq, to: idx(6, rank), piece: king, cap: '.', castle: 'K' });
    }
    if (canQ && board[idx(0, rank)] === (me === 'w' ? 'R' : 'r')
      && board[idx(1, rank)] === '.' && board[idx(2, rank)] === '.' && board[idx(3, rank)] === '.'
      && !isAttacked(st, kSq, enemy) && !isAttacked(st, idx(3, rank), enemy) && !isAttacked(st, idx(2, rank), enemy)) {
      moves.push({ from: kSq, to: idx(2, rank), piece: king, cap: '.', castle: 'Q' });
    }
  }
  return moves;
}

function makeMove(st, move) {
  const next = cloneState(st);
  const board = next.board;
  const me = st.turn;
  const piece = board[move.from];
  board[move.to] = move.promo ? move.promo : piece;
  board[move.from] = '.';
  if (move.ep) board[idx(fileOf(move.to), rankOf(move.from))] = '.';
  if (move.castle === 'K') {
    const rank = me === 'w' ? 0 : 7;
    board[idx(5, rank)] = board[idx(7, rank)];
    board[idx(7, rank)] = '.';
  } else if (move.castle === 'Q') {
    const rank = me === 'w' ? 0 : 7;
    board[idx(3, rank)] = board[idx(0, rank)];
    board[idx(0, rank)] = '.';
  }
  const lower = piece.toLowerCase();
  if (lower === 'k') {
    if (me === 'w') { next.castling.K = false; next.castling.Q = false; }
    else { next.castling.k = false; next.castling.q = false; }
  }
  if (lower === 'r') {
    if (move.from === idx(0, 0)) next.castling.Q = false;
    if (move.from === idx(7, 0)) next.castling.K = false;
    if (move.from === idx(0, 7)) next.castling.q = false;
    if (move.from === idx(7, 7)) next.castling.k = false;
  }
  // 吃掉易位车
  if (move.to === idx(0, 0)) next.castling.Q = false;
  if (move.to === idx(7, 0)) next.castling.K = false;
  if (move.to === idx(0, 7)) next.castling.q = false;
  if (move.to === idx(7, 7)) next.castling.k = false;

  next.ep = move.double ? idx(fileOf(move.from), (rankOf(move.from) + rankOf(move.to)) / 2) : -1;
  next.half = (lower === 'p' || move.cap !== '.') ? 0 : st.half + 1;
  next.full = me === 'b' ? st.full + 1 : st.full;
  next.turn = other(me);
  return next;
}

function legalMoves(st) {
  const me = st.turn;
  const out = [];
  for (const mv of pseudoMoves(st)) {
    const next = makeMove(st, mv);
    if (!inCheck(next, me)) out.push(mv);
  }
  return out;
}

function moveToUci(move) {
  return squareName(move.from) + squareName(move.to) + (move.promo ? move.promo.toLowerCase() : '');
}

function uciToMove(st, uci) {
  const text = String(uci || '').trim().toLowerCase();
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(text)) return null;
  return legalMoves(st).find(m => moveToUci(m) === text) || null;
}

/** 生成 SAN（含消歧义、将军/将死标记） */
function sanOf(st, move) {
  const board = st.board;
  const piece = board[move.from];
  const lower = piece.toLowerCase();
  if (move.castle === 'K') return withCheck(st, move, 'O-O');
  if (move.castle === 'Q') return withCheck(st, move, 'O-O-O');
  const isCapture = move.cap !== '.' || move.ep;
  let san = '';
  if (lower === 'p') {
    if (isCapture) san += FILES[fileOf(move.from)] + 'x';
    san += squareName(move.to);
    if (move.promo) san += '=' + move.promo.toUpperCase();
  } else {
    san += piece.toUpperCase();
    const rivals = legalMoves(st).filter(m => m.to === move.to && m.from !== move.from && st.board[m.from] === piece);
    if (rivals.length) {
      const sameFile = rivals.some(m => fileOf(m.from) === fileOf(move.from));
      const sameRank = rivals.some(m => rankOf(m.from) === rankOf(move.from));
      if (!sameFile) san += FILES[fileOf(move.from)];
      else if (!sameRank) san += String(rankOf(move.from) + 1);
      else san += squareName(move.from);
    }
    if (isCapture) san += 'x';
    san += squareName(move.to);
  }
  return withCheck(st, move, san);
}

function withCheck(st, move, san) {
  const next = makeMove(st, move);
  const opp = next.turn;
  const inChk = inCheck(next, opp);
  if (!inChk) return san;
  return san + (legalMoves(next).length === 0 ? '#' : '+');
}

function insufficientMaterial(st) {
  const pieces = [];
  for (let i = 0; i < 64; i++) if (st.board[i] !== '.') pieces.push(st.board[i]);
  const counts = {};
  for (const p of pieces) counts[p.toLowerCase()] = (counts[p.toLowerCase()] || 0) + 1;
  if ((counts.k || 0) !== 2) return false;
  if (pieces.length === 2) return true; // K vs K
  if (pieces.length === 3 && (counts.b === 1 || counts.n === 1)) return true; // K+minor vs K
  if (pieces.length === 4 && counts.b === 2) {
    // 双象同色格：判和
    const sq = [];
    for (let i = 0; i < 64; i++) if (st.board[i] === 'B' || st.board[i] === 'b') sq.push((fileOf(i) + rankOf(i)) % 2);
    if (sq.length === 2 && sq[0] === sq[1]) return true;
  }
  return false;
}

/**
 * 局面状态。repetitionMap 为出现过的 FEN（不含步数）计数。
 */
function statusOf(st, historyKeys) {
  const moves = legalMoves(st);
  if (!moves.length) {
    if (inCheck(st, st.turn)) {
      return { over: true, winner: other(st.turn), reason: 'checkmate', detail: '将死' };
    }
    return { over: true, winner: null, reason: 'stalemate', detail: '逼和' };
  }
  if (st.half >= 100) return { over: true, winner: null, reason: 'fifty-move', detail: '五十步规则' };
  if (insufficientMaterial(st)) return { over: true, winner: null, reason: 'insufficient', detail: '子力不足' };
  if (historyKeys && historyKeys.length) {
    const key = repetitionKey(st);
    const seen = historyKeys.filter(k => k === key).length;
    if (seen >= 3) return { over: true, winner: null, reason: 'threefold', detail: '三次重复' };
  }
  return { over: false, winner: null, reason: null, detail: null };
}

function repetitionKey(st) {
  return toFen(st).split(' ').slice(0, 4).join(' ');
}

function normalizeSan(san) {
  return String(san || '')
    .replace(/[!?]/g, '')
    .replace(/0-0-0/g, 'O-O-O')
    .replace(/0-0/g, 'O-O')
    .replace(/e\.p\.?/i, '')
    .replace(/[+#]$/, '')
    .replace(/[+#]$/, '')
    .trim();
}

/**
 * 应用一步 SAN 或 UCI。返回 { ok, state, move, san, error }
 */
function applyToken(st, token) {
  const raw = String(token || '').trim();
  if (!raw) return { ok: false, error: '空着法' };
  const uci = /^[a-h][1-8][a-h][1-8][qrbnQRBN]?$/.test(raw) ? uciToMove(st, raw) : null;
  if (uci) return { ok: true, state: makeMove(st, uci), move: uci, san: sanOf(st, uci) };
  const want = normalizeSan(raw);
  for (const mv of legalMoves(st)) {
    const san = sanOf(st, mv);
    if (normalizeSan(san) === want) {
      return { ok: true, state: makeMove(st, mv), move: mv, san };
    }
  }
  return { ok: false, error: `非法着法 ${raw}` };
}

/** 从 PGN 主体提取着法 token（去掉注释、变体、NAG、结果） */
function extractMovetext(pgn) {
  let text = String(pgn || '');
  text = text.replace(/\[[^\]]*\]/g, ' ');
  text = text.replace(/\{[^}]*\}/g, ' ');
  text = text.replace(/;[^\n]*/g, ' ');
  text = text.replace(/\([^()]*\)/g, ' ');
  text = text.replace(/\$\d+/g, ' ');
  text = text.replace(/\d+\.(\.\.)?/g, ' ');
  text = text.replace(/\b(1-0|0-1|1\/2-1\/2|\*)\b/g, ' ');
  return text.split(/\s+/).filter(Boolean);
}

/**
 * 校验整局棋：从起始局面逐步重放。
 * 返回 { ok, plies, finalState, result: '1-0'|'0-1'|'1/2-1/2', status, error }
 */
function replay(pgnOrTokens, startFen) {
  const tokens = Array.isArray(pgnOrTokens) ? pgnOrTokens.slice() : extractMovetext(pgnOrTokens);
  let st = parseFen(startFen || START_FEN);
  const keys = [repetitionKey(st)];
  let plies = 0;
  for (const tk of tokens) {
    if (plies >= 600) return { ok: false, error: '着法过多' };
    const res = applyToken(st, tk);
    if (!res.ok) return { ok: false, error: res.error, plies };
    st = res.state;
    plies++;
    keys.push(repetitionKey(st));
  }
  const status = statusOf(st, keys);
  let result = '*';
  if (status.over) {
    result = status.winner === 'w' ? '1-0' : status.winner === 'b' ? '0-1' : '1/2-1/2';
  }
  return { ok: true, plies, finalState: st, status, result, fen: toFen(st) };
}

/** perft 用于自检 */
function perft(st, depth) {
  if (depth === 0) return 1;
  const moves = legalMoves(st);
  if (depth === 1) return moves.length;
  let total = 0;
  for (const mv of moves) total += perft(makeMove(st, mv), depth - 1);
  return total;
}

module.exports = {
  START_FEN,
  parseFen, toFen, cloneState, makeMove, legalMoves, pseudoMoves,
  moveToUci, uciToMove, sanOf, applyToken, extractMovetext, replay,
  statusOf, inCheck, isAttacked, kingSquare, insufficientMaterial,
  squareName, parseSquare, perft, normalizeSan, repetitionKey,
  fileOf, rankOf, idx, other, colorOf
};
