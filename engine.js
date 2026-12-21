/* Gambit chess engine: rules, notation and a small alpha-beta search.
   Loads as a browser script (window.ChessEngine), as a Web Worker, or as a Node module.
   Squares are 0..63 in FEN order: 0 = a8, 7 = h8, 56 = a1, 63 = h1. */
(function (root) {
  'use strict';

  const FILES = 'abcdefgh';
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const KN = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
  const KG = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const DI = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const OR = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const QD = DI.concat(OR);

  const colorOf = p => (p ? (p < 'a' ? 'w' : 'b') : null);
  const sqName = i => FILES[i & 7] + (8 - (i >> 3));
  const sqIndex = s => (8 - Number(s[1])) * 8 + FILES.indexOf(s[0]);
  const on = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;
  const other = c => (c === 'w' ? 'b' : 'w');

  function parseFEN(fen) {
    const [b, t = 'w', c = '-', e = '-', h = '0', f = '1'] = String(fen).trim().split(/\s+/);
    const board = [];
    for (const ch of b.replace(/\//g, '')) {
      if (/\d/.test(ch)) for (let k = 0; k < +ch; k++) board.push(null);
      else board.push(ch);
    }
    if (board.length !== 64) throw new Error('Bad FEN');
    return { board, turn: t, castle: c === '-' ? '' : c, ep: e === '-' ? -1 : sqIndex(e), half: +h || 0, full: +f || 1 };
  }

  function toFEN(s) {
    let out = '';
    for (let r = 0; r < 8; r++) {
      let empty = 0;
      for (let f = 0; f < 8; f++) {
        const p = s.board[r * 8 + f];
        if (!p) { empty++; continue; }
        if (empty) { out += empty; empty = 0; }
        out += p;
      }
      if (empty) out += empty;
      if (r < 7) out += '/';
    }
    return `${out} ${s.turn} ${s.castle || '-'} ${s.ep < 0 ? '-' : sqName(s.ep)} ${s.half} ${s.full}`;
  }

  /* Is square i attacked by colour `by`? */
  function attacked(board, i, by) {
    const f = i & 7, r = i >> 3, w = by === 'w';
    const P = w ? 'P' : 'p', N = w ? 'N' : 'n', K = w ? 'K' : 'k';
    const B = w ? 'B' : 'b', R = w ? 'R' : 'r', Q = w ? 'Q' : 'q';
    const pr = r + (w ? 1 : -1);
    if (pr >= 0 && pr < 8) {
      if (f > 0 && board[pr * 8 + f - 1] === P) return true;
      if (f < 7 && board[pr * 8 + f + 1] === P) return true;
    }
    for (const [df, dr] of KN) { const ff = f + df, rr = r + dr; if (on(ff, rr) && board[rr * 8 + ff] === N) return true; }
    for (const [df, dr] of KG) { const ff = f + df, rr = r + dr; if (on(ff, rr) && board[rr * 8 + ff] === K) return true; }
    for (const [df, dr] of DI) {
      let ff = f + df, rr = r + dr;
      while (on(ff, rr)) {
        const p = board[rr * 8 + ff];
        if (p) { if (p === B || p === Q) return true; break; }
        ff += df; rr += dr;
      }
    }
    for (const [df, dr] of OR) {
      let ff = f + df, rr = r + dr;
      while (on(ff, rr)) {
        const p = board[rr * 8 + ff];
        if (p) { if (p === R || p === Q) return true; break; }
        ff += df; rr += dr;
      }
    }
    return false;
  }

  const kingSq = (board, c) => board.indexOf(c === 'w' ? 'K' : 'k');
  const inCheck = s => attacked(s.board, kingSq(s.board, s.turn), other(s.turn));

  /* Pseudo-legal moves. Flags: n quiet, c capture, d double push, e en passant, k/q castling. */
  function pseudo(s, capsOnly) {
    const board = s.board, me = s.turn, them = other(me), out = [];
    const push = (from, to, piece, captured, flag) => {
      if ((piece === 'P' && to < 8) || (piece === 'p' && to >= 56)) {
        for (const q of me === 'w' ? 'QRBN' : 'qrbn') out.push({ from, to, piece, captured, promo: q, flag });
      } else out.push({ from, to, piece, captured, flag });
    };
    for (let i = 0; i < 64; i++) {
      const p = board[i];
      if (!p || colorOf(p) !== me) continue;
      const t = p.toLowerCase(), f = i & 7, r = i >> 3;
      if (t === 'p') {
        const dir = me === 'w' ? -1 : 1, r1 = r + dir;
        if (r1 < 0 || r1 > 7) continue;
        const one = r1 * 8 + f, promoting = r1 === 0 || r1 === 7;
        if (!board[one] && (!capsOnly || promoting)) {
          push(i, one, p, null, 'n');
          const two = (r + 2 * dir) * 8 + f;
          if (!capsOnly && r === (me === 'w' ? 6 : 1) && !board[two]) out.push({ from: i, to: two, piece: p, captured: null, flag: 'd' });
        }
        for (const df of [-1, 1]) {
          const ff = f + df;
          if (ff < 0 || ff > 7) continue;
          const j = r1 * 8 + ff, q = board[j];
          if (q && colorOf(q) === them) push(i, j, p, q, 'c');
          else if (!q && j === s.ep) out.push({ from: i, to: j, piece: p, captured: me === 'w' ? 'p' : 'P', flag: 'e' });
        }
      } else if (t === 'n' || t === 'k') {
        for (const [df, dr] of t === 'n' ? KN : KG) {
          const ff = f + df, rr = r + dr;
          if (!on(ff, rr)) continue;
          const j = rr * 8 + ff, q = board[j];
          if (!q) { if (!capsOnly) out.push({ from: i, to: j, piece: p, captured: null, flag: 'n' }); }
          else if (colorOf(q) === them) out.push({ from: i, to: j, piece: p, captured: q, flag: 'c' });
        }
      } else {
        for (const [df, dr] of t === 'b' ? DI : t === 'r' ? OR : QD) {
          let ff = f + df, rr = r + dr;
          while (on(ff, rr)) {
            const j = rr * 8 + ff, q = board[j];
            if (!q) { if (!capsOnly) out.push({ from: i, to: j, piece: p, captured: null, flag: 'n' }); }
            else { if (colorOf(q) === them) out.push({ from: i, to: j, piece: p, captured: q, flag: 'c' }); break; }
            ff += df; rr += dr;
          }
        }
      }
    }
    if (!capsOnly && s.castle) {
      const c = s.castle;
      const free = (...sq) => sq.every(x => !board[x]);
      const safe = (...sq) => sq.every(x => !attacked(board, x, them));
      if (me === 'w' && board[60] === 'K') {
        if (c.includes('K') && board[63] === 'R' && free(61, 62) && safe(60, 61, 62)) out.push({ from: 60, to: 62, piece: 'K', captured: null, flag: 'k' });
        if (c.includes('Q') && board[56] === 'R' && free(57, 58, 59) && safe(60, 59, 58)) out.push({ from: 60, to: 58, piece: 'K', captured: null, flag: 'q' });
      } else if (me === 'b' && board[4] === 'k') {
        if (c.includes('k') && board[7] === 'r' && free(5, 6) && safe(4, 5, 6)) out.push({ from: 4, to: 6, piece: 'k', captured: null, flag: 'k' });
        if (c.includes('q') && board[0] === 'r' && free(1, 2, 3) && safe(4, 3, 2)) out.push({ from: 4, to: 2, piece: 'k', captured: null, flag: 'q' });
      }
    }
    return out;
  }

  function make(s, m) {
    const b = s.board.slice(), me = s.turn;
    b[m.from] = null;
    b[m.to] = m.promo || m.piece;
    if (m.flag === 'e') b[m.to + (me === 'w' ? 8 : -8)] = null;
    else if (m.flag === 'k') { b[m.to - 1] = b[m.to + 1]; b[m.to + 1] = null; }
    else if (m.flag === 'q') { b[m.to + 1] = b[m.to - 2]; b[m.to - 2] = null; }
    let c = s.castle;
    if (c) {
      for (const x of [m.from, m.to]) {
        if (x === 60) c = c.replace('K', '').replace('Q', '');
        else if (x === 4) c = c.replace('k', '').replace('q', '');
        else if (x === 63) c = c.replace('K', '');
        else if (x === 56) c = c.replace('Q', '');
        else if (x === 7) c = c.replace('k', '');
        else if (x === 0) c = c.replace('q', '');
      }
    }
    return {
      board: b,
      turn: other(me),
      castle: c,
      ep: m.flag === 'd' ? (m.from + m.to) >> 1 : -1,
      half: m.piece === 'P' || m.piece === 'p' || m.captured ? 0 : s.half + 1,
      full: s.full + (me === 'b' ? 1 : 0),
    };
  }

  function legal(s, capsOnly) {
    const them = other(s.turn), K = s.turn === 'w' ? 'K' : 'k';
    return pseudo(s, capsOnly).filter(m => {
      const n = make(s, m);
      return !attacked(n.board, m.piece === K ? m.to : kingSq(n.board, s.turn), them);
    });
  }

  const uci = m => sqName(m.from) + sqName(m.to) + (m.promo ? m.promo.toLowerCase() : '');

  function san(s, m, list) {
    let out;
    if (m.flag === 'k') out = 'O-O';
    else if (m.flag === 'q') out = 'O-O-O';
    else {
      const t = m.piece.toUpperCase();
      if (t === 'P') {
        out = (m.captured ? FILES[m.from & 7] + 'x' : '') + sqName(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '');
      } else {
        const amb = list.filter(o => o.piece === m.piece && o.to === m.to && o.from !== m.from);
        let d = '';
        if (amb.length) {
          const sameFile = amb.some(o => (o.from & 7) === (m.from & 7));
          const sameRank = amb.some(o => o.from >> 3 === m.from >> 3);
          if (!sameFile) d = FILES[m.from & 7];
          else if (!sameRank) d = String(8 - (m.from >> 3));
          else d = sqName(m.from);
        }
        out = t + d + (m.captured ? 'x' : '') + sqName(m.to);
      }
    }
    const n = make(s, m);
    if (inCheck(n)) out += legal(n).length ? '+' : '#';
    return out;
  }

  function insufficient(board) {
    const minors = [];
    for (let i = 0; i < 64; i++) {
      const p = board[i];
      if (!p || p === 'K' || p === 'k') continue;
      const t = p.toLowerCase();
      if (t === 'p' || t === 'r' || t === 'q') return false;
      minors.push({ t, sq: ((i & 7) + (i >> 3)) % 2 });
    }
    if (minors.length <= 1) return true;
    return minors.every(m => m.t === 'b') && minors.every(m => m.sq === minors[0].sq);
  }

  function posKey(s) {
    let ep = '';
    if (s.ep >= 0) {
      const pr = s.ep + (s.turn === 'w' ? 8 : -8), P = s.turn === 'w' ? 'P' : 'p';
      if (((pr & 7) > 0 && s.board[pr - 1] === P) || ((pr & 7) < 7 && s.board[pr + 1] === P)) ep = sqName(s.ep);
    }
    return s.board.map(p => p || '.').join('') + s.turn + s.castle + ep;
  }

  class Game {
    constructor(fen) { this.load(fen || START); }
    load(fen) { this.states = [parseFEN(fen)]; this.history = []; this._legal = null; }
    get state() { return this.states[this.states.length - 1]; }
    get turn() { return this.state.turn; }
    moves() { return this._legal || (this._legal = legal(this.state)); }
    /* Accepts 'e2e4' / 'e7e8q' or {from, to, promo}. Returns the move record or null when illegal. */
    move(u) {
      let m = u;
      if (typeof u === 'string') {
        if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u)) return null;
        m = { from: sqIndex(u.slice(0, 2)), to: sqIndex(u.slice(2, 4)), promo: u[4] };
      }
      const list = this.moves();
      const found = list.find(x => x.from === m.from && x.to === m.to &&
        (!x.promo || x.promo.toLowerCase() === String(m.promo || 'q').toLowerCase()));
      if (!found) return null;
      const rec = Object.assign({}, found, { san: san(this.state, found, list), uci: uci(found), color: this.turn });
      this.states.push(make(this.state, found));
      this.history.push(rec);
      this._legal = null;
      return rec;
    }
    undo() {
      if (!this.history.length) return null;
      this.states.pop();
      this._legal = null;
      return this.history.pop();
    }
    inCheck() { return inCheck(this.state); }
    status() {
      const s = this.state, list = this.moves(), chk = inCheck(s);
      if (!list.length) {
        return chk
          ? { over: true, result: s.turn === 'w' ? '0-1' : '1-0', reason: 'checkmate', check: true }
          : { over: true, result: '1/2-1/2', reason: 'stalemate', check: false };
      }
      if (insufficient(s.board)) return { over: true, result: '1/2-1/2', reason: 'insufficient material', check: chk };
      if (s.half >= 100) return { over: true, result: '1/2-1/2', reason: 'fifty-move rule', check: chk };
      const k = posKey(s);
      let n = 0;
      for (const t of this.states) if (posKey(t) === k) n++;
      if (n >= 3) return { over: true, result: '1/2-1/2', reason: 'threefold repetition', check: chk };
      return { over: false, check: chk };
    }
  }

  function perft(s, depth) {
    if (depth === 0) return 1;
    const list = legal(s);
    if (depth === 1) return list.length;
    let n = 0;
    for (const m of list) n += perft(make(s, m), depth - 1);
    return n;
  }

  /* ---------------- search ---------------- */

  const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
  const PST = {
    p: [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
    n: [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
    b: [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
    r: [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
    q: [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
    k: [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
    e: [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50],
  };
  const MATE = 100000, INF = 1e9;
  const mirror = i => (7 - (i >> 3)) * 8 + (i & 7);
  const centerDist = i => Math.max(3 - (i & 7), (i & 7) - 4) + Math.max(3 - (i >> 3), (i >> 3) - 4);

  /* Score from the side to move's point of view. */
  function evaluate(s) {
    const b = s.board;
    let mat = 0, wNP = 0, bNP = 0, wk = -1, bk = -1;
    for (let i = 0; i < 64; i++) {
      const p = b[i];
      if (!p) continue;
      const t = p.toLowerCase();
      if (t === 'k') { if (p === 'K') wk = i; else bk = i; continue; }
      if (p < 'a') { mat += VAL[t] + PST[t][i]; if (t !== 'p') wNP += VAL[t]; }
      else { mat -= VAL[t] + PST[t][mirror(i)]; if (t !== 'p') bNP += VAL[t]; }
    }
    const end = wNP <= 1300 && bNP <= 1300;
    const kt = end ? PST.e : PST.k;
    if (wk >= 0) mat += kt[wk];
    if (bk >= 0) mat -= kt[mirror(bk)];
    if (end && wk >= 0 && bk >= 0 && Math.abs(mat) > 250) {
      const kd = Math.abs((wk & 7) - (bk & 7)) + Math.abs((wk >> 3) - (bk >> 3));
      const loser = mat > 0 ? bk : wk;
      const mop = centerDist(loser) * 10 + (14 - kd) * 4;
      mat += mat > 0 ? mop : -mop;
    }
    return s.turn === 'w' ? mat : -mat;
  }

  function order(moves) {
    for (const m of moves) {
      m.o = (m.captured ? 10000 + 10 * VAL[m.captured.toLowerCase()] - VAL[m.piece.toLowerCase()] : 0) + (m.promo ? 9000 : 0);
    }
    return moves.sort((a, b) => b.o - a.o);
  }

  function quiesce(s, alpha, beta, ctx, qd) {
    ctx.nodes++;
    const stand = evaluate(s);
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    if (qd >= 6) return stand;
    for (const m of order(legal(s, true))) {
      const v = -quiesce(make(s, m), -beta, -alpha, ctx, qd + 1);
      if (v >= beta) return v;
      if (v > alpha) alpha = v;
    }
    return alpha;
  }

  function search(s, depth, alpha, beta, ply, ctx) {
    if ((++ctx.nodes & 1023) === 0 && Date.now() > ctx.deadline) ctx.stop = true;
    if (ctx.stop) return 0;
    const moves = legal(s);
    if (!moves.length) return inCheck(s) ? -MATE + ply : 0;
    if (s.half >= 100) return 0;
    if (depth <= 0) return quiesce(s, alpha, beta, ctx, 0);
    let best = -INF;
    for (const m of order(moves)) {
      const v = -search(make(s, m), depth - 1, -beta, -alpha, ply + 1, ctx);
      if (ctx.stop) return 0;
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    return best;
  }

  const LEVELS = {
    1: { depth: 1, noise: 140, time: 1500 },
    2: { depth: 2, noise: 35, time: 2500 },
    3: { depth: 6, noise: 0, time: 2200 },
  };

  /* Pick a move for the side to move. `seen` holds position keys already played (repeats score as draws). */
  function think(state, level, seen) {
    const L = LEVELS[level] || LEVELS[2];
    const rootMoves = order(legal(state));
    if (!rootMoves.length) return null;
    if (rootMoves.length === 1) return { uci: uci(rootMoves[0]), score: 0, depth: 0 };
    const ctx = { nodes: 0, deadline: Date.now() + L.time, stop: false };
    const seenSet = new Set(seen || []);
    let scored = rootMoves.map(m => ({ m, v: 0 }));
    let depthDone = 0;
    for (let d = 1; d <= L.depth; d++) {
      let alpha = -INF;
      const res = [];
      for (const r of scored) {
        const child = make(state, r.m);
        let v;
        if (seenSet.has(posKey(child))) v = 0;
        else v = -search(child, d - 1, -INF, L.noise ? INF : -alpha, 1, ctx);
        if (ctx.stop) break;
        res.push({ m: r.m, v });
        if (v > alpha) alpha = v;
      }
      if (ctx.stop) {
        const better = res.filter(r => r.v > scored[0].v).sort((a, b) => b.v - a.v)[0];
        if (better && depthDone) scored = [better].concat(scored.filter(r => r !== better && r.m !== better.m));
        break;
      }
      res.sort((a, b) => b.v - a.v);
      scored = res;
      depthDone = d;
      if (Math.abs(scored[0].v) > MATE - 1000) break;
    }
    let pick = scored[0];
    if (L.noise) {
      let bestNoisy = -INF;
      for (const r of scored) {
        const nv = r.v + Math.random() * L.noise;
        if (nv > bestNoisy) { bestNoisy = nv; pick = r; }
      }
    }
    return { uci: uci(pick.m), score: pick.v, depth: depthDone, nodes: ctx.nodes };
  }

  /* Replay `moves` (UCI) from the start and think for the side to move. */
  function thinkMoves(moves, level) {
    const g = new Game();
    for (const u of moves || []) if (!g.move(u)) break;
    return think(g.state, level, g.states.slice(0, -1).map(posKey));
  }

  const api = { Game, START, parseFEN, toFEN, sqName, sqIndex, colorOf, inCheck, legal, perft, think, thinkMoves, posKey, VAL };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ChessEngine = api;

  if (typeof document === 'undefined' && typeof importScripts === 'function') {
    root.onmessage = e => {
      const { id, moves, level } = e.data || {};
      let res = null;
      try { res = thinkMoves(moves, level); } catch (err) { res = null; }
      root.postMessage({ id, res });
    };
  }
})(typeof self !== 'undefined' ? self : this);
