/*
 * 棋路 · 中国象棋规则引擎（无第三方依赖，浏览器与 Node 共用）
 * 坐标：r=0 为黑方底线，r=9 为红方底线；c=0..8 从左到右。
 * 着法 token："fromR,fromC-toR,toC"，例如 "7,1-2,1"。
 * 颜色统一使用 w（红/大写棋子）和 b（黑/小写棋子）。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Xiangqi = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const START_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1';
  const ROWS = 10;
  const COLS = 9;

  function inBoard(r, c) { return Number.isInteger(r) && Number.isInteger(c) && r >= 0 && r < ROWS && c >= 0 && c < COLS; }
  function colorOf(piece) { return !piece ? null : (piece === piece.toUpperCase() ? 'w' : 'b'); }
  function samePos(a, b) { return a && b && a.r === b.r && a.c === b.c; }
  function cloneBoard(board) { return board.map(row => row.slice()); }

  function parseFen(fen) {
    const text = String(fen || START_FEN).trim();
    const parts = text.split(/\s+/);
    const rows = [];
    for (const chunk of parts[0].split('/')) {
      const row = [];
      for (const ch of chunk) {
        if (/\d/.test(ch)) {
          for (let i = 0; i < Number(ch); i++) row.push('');
        } else row.push(ch);
      }
      if (row.length !== COLS) throw new Error('中国象棋 FEN 行宽必须为 9');
      rows.push(row);
    }
    if (rows.length !== ROWS) throw new Error('中国象棋 FEN 必须为 10 行');
    const turn = parts[1] === 'b' ? 'b' : 'w';
    return { board: rows, turn };
  }

  function toFen(state) {
    return state.board.map(row => {
      let out = '';
      let empty = 0;
      for (const cell of row) {
        if (!cell) { empty++; continue; }
        if (empty) { out += empty; empty = 0; }
        out += cell;
      }
      if (empty) out += empty;
      return out;
    }).join('/') + ` ${state.turn === 'b' ? 'b' : 'w'} - - 0 1`;
  }

  function findGeneral(state, color) {
    const target = color === 'w' ? 'K' : 'k';
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (state.board[r][c] === target) return { r, c };
      }
    }
    return null;
  }

  function inPalace(pos, color) {
    if (!pos) return false;
    if (pos.c < 3 || pos.c > 5) return false;
    return color === 'w' ? pos.r >= 7 && pos.r <= 9 : pos.r >= 0 && pos.r <= 2;
  }

  function ownSide(pos, color) {
    return color === 'w' ? pos.r >= 5 : pos.r <= 4;
  }

  function addTarget(list, board, r, c, fr, fc) {
    if (!inBoard(r, c)) return false;
    const target = board[r][c];
    if (target && colorOf(target) === colorOf(board[fr][fc])) return false;
    list.push({ fr, fc, tr: r, tc: c, capture: Boolean(target) });
    return !target; // 空点可继续射线；遇子停止
  }

  function pseudoMoves(state, fr, fc) {
    const board = state.board;
    const piece = board[fr][fc];
    const color = colorOf(piece);
    if (!color) return [];
    const type = piece.toLowerCase();
    const out = [];

    if (type === 'k') {
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const tr = fr + dr, tc = fc + dc;
        if (inPalace({ r: tr, c: tc }, color)) addTarget(out, board, tr, tc, fr, fc);
      }
    }

    if (type === 'a') {
      for (const [dr, dc] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        const tr = fr + dr, tc = fc + dc;
        if (inPalace({ r: tr, c: tc }, color)) addTarget(out, board, tr, tc, fr, fc);
      }
    }

    if (type === 'b') {
      for (const [dr, dc] of [[-2, -2], [-2, 2], [2, -2], [2, 2]]) {
        const tr = fr + dr, tc = fc + dc;
        const eyeR = fr + dr / 2, eyeC = fc + dc / 2;
        if (!inBoard(tr, tc) || board[eyeR][eyeC]) continue;
        // 象不过河
        if (color === 'w' && tr < 5) continue;
        if (color === 'b' && tr > 4) continue;
        addTarget(out, board, tr, tc, fr, fc);
      }
    }

    if (type === 'n') {
      const candidates = [
        [-2, -1, -1, 0], [-2, 1, -1, 0], [2, -1, 1, 0], [2, 1, 1, 0],
        [-1, -2, 0, -1], [1, -2, 0, -1], [-1, 2, 0, 1], [1, 2, 0, 1]
      ];
      for (const [dr, dc, lr, lc] of candidates) {
        const tr = fr + dr, tc = fc + dc;
        if (!inBoard(tr, tc) || board[fr + lr][fc + lc]) continue; // 蹩马腿
        addTarget(out, board, tr, tc, fr, fc);
      }
    }

    if (type === 'r') {
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        let r = fr + dr, c = fc + dc;
        while (inBoard(r, c)) {
          if (!addTarget(out, board, r, c, fr, fc)) break;
          r += dr; c += dc;
        }
      }
    }

    if (type === 'c') {
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        let r = fr + dr, c = fc + dc;
        let jumped = false;
        while (inBoard(r, c)) {
          const target = board[r][c];
          if (!jumped) {
            if (!target) out.push({ fr, fc, tr: r, tc: c, capture: false });
            else jumped = true;
          } else if (target) {
            if (colorOf(target) !== color) out.push({ fr, fc, tr: r, tc: c, capture: true });
            break;
          }
          r += dr; c += dc;
        }
      }
    }

    if (type === 'p') {
      const forward = color === 'w' ? -1 : 1;
      addTarget(out, board, fr + forward, fc, fr, fc);
      const crossed = color === 'w' ? fr <= 4 : fr >= 5;
      if (crossed) {
        addTarget(out, board, fr, fc - 1, fr, fc);
        addTarget(out, board, fr, fc + 1, fr, fc);
      }
    }

    return out;
  }

  function applyRaw(state, move) {
    const board = cloneBoard(state.board);
    const piece = board[move.fr][move.fc];
    board[move.tr][move.tc] = piece;
    board[move.fr][move.fc] = '';
    return { board, turn: state.turn === 'w' ? 'b' : 'w' };
  }

  function generalsFacing(board) {
    const wk = findGeneral({ board }, 'w');
    const bk = findGeneral({ board }, 'b');
    if (!wk || !bk || wk.c !== bk.c) return false;
    const c = wk.c;
    const lo = Math.min(wk.r, bk.r) + 1;
    const hi = Math.max(wk.r, bk.r);
    for (let r = lo; r < hi; r++) if (board[r][c]) return false;
    return true;
  }

  function isAttacked(state, tr, tc, byColor) {
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const p = state.board[r][c];
        if (!p || colorOf(p) !== byColor) continue;
        const moves = pseudoMoves(state, r, c);
        for (const m of moves) if (m.tr === tr && m.tc === tc) return true;
      }
    }
    return false;
  }

  function inCheck(state, color) {
    const general = findGeneral(state, color);
    if (!general) return true;
    if (generalsFacing(state.board)) return true;
    return isAttacked(state, general.r, general.c, color === 'w' ? 'b' : 'w');
  }

  function legalMovesFrom(state, r, c) {
    const piece = state.board[r] && state.board[r][c];
    if (!piece || colorOf(piece) !== state.turn) return [];
    return pseudoMoves(state, r, c).filter(m => {
      const next = applyRaw(state, m);
      return !inCheck(next, state.turn);
    });
  }

  function allLegalMoves(state) {
    const out = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const p = state.board[r][c];
        if (!p || colorOf(p) !== state.turn) continue;
        for (const m of legalMovesFrom(state, r, c)) out.push(m);
      }
    }
    return out;
  }

  function moveToToken(m) {
    return `${m.fr},${m.fc}-${m.tr},${m.tc}`;
  }

  function parseToken(token) {
    const m = String(token || '').trim().match(/^(\d+),(\d+)-(\d+),(\d+)$/);
    if (!m) return null;
    return { fr: +m[1], fc: +m[2], tr: +m[3], tc: +m[4] };
  }

  function applyToken(state, token) {
    const parsed = parseToken(token);
    if (!parsed) return { ok: false, error: '着法格式不正确' };
    const { fr, fc, tr, tc } = parsed;
    if (!inBoard(fr, fc) || !inBoard(tr, tc)) return { ok: false, error: '着法越界' };
    const piece = state.board[fr][fc];
    if (!piece) return { ok: false, error: '起点没有棋子' };
    if (colorOf(piece) !== state.turn) return { ok: false, error: '还没轮到这一方走棋' };
    const legal = legalMovesFrom(state, fr, fc);
    const move = legal.find(x => x.tr === tr && x.tc === tc);
    if (!move) return { ok: false, error: '不符合中国象棋走子规则' };
    const next = applyRaw(state, move);
    return { ok: true, state: next, move: { ...move, token: moveToToken(move) }, san: moveToToken(move) };
  }

  function statusOf(state) {
    const moves = allLegalMoves(state);
    if (moves.length) return { over: false, reason: null, winner: null };
    const checked = inCheck(state, state.turn);
    return {
      over: true,
      winner: state.turn === 'w' ? 'b' : 'w',
      reason: checked ? 'checkmate' : 'stalemate',
      detail: checked ? '将死' : '困毙'
    };
  }

  function replay(tokens, startFen = START_FEN) {
    let state = parseFen(startFen);
    const moves = [];
    for (const token of tokens || []) {
      const result = applyToken(state, token);
      if (!result.ok) return { ok: false, error: result.error, ply: moves.length };
      state = result.state;
      moves.push(result.move.token);
      const st = statusOf(state);
      if (st.over) return { ok: true, state, moves, result: st.winner === 'w' ? '1-0' : '0-1', status: st };
    }
    return { ok: true, state, moves, result: '*', status: { over: false } };
  }

  const PIECE_NAMES = {
    K: '帅', A: '仕', B: '相', N: '马', R: '车', C: '炮', P: '兵',
    k: '将', a: '士', b: '象', n: '马', r: '车', c: '炮', p: '卒'
  };

  return {
    START_FEN, ROWS, COLS,
    parseFen, toFen, colorOf, findGeneral, inPalace, ownSide,
    legalMovesFrom, allLegalMoves, applyToken, applyRaw, statusOf, replay,
    moveToToken, parseToken, generalsFacing, inCheck, PIECE_NAMES
  };
});
