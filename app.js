/* Gambit: board, modes (online, computer, pass and play) and online play over PeerJS. */
{
  'use strict';
  const E = window.ChessEngine;
  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('gambit.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('gambit.' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
  };
  const colorName = c => (c === 'w' ? 'White' : 'Black');
  const otherC = c => (c === 'w' ? 'b' : 'w');
  const CODE_RE = /^[A-Z0-9]{4,8}$/;

  /* ---------- pieces ---------- */
  const BASE = '<path class="b" d="M22 88c0-8 5-12 12-12h32c7 0 12 4 12 12z"/>';
  const SHAPES = {
    p: '<circle class="b" cx="50" cy="30" r="13"/><path class="b" d="M38 44h24c0 4-3 6-6 7 1 10 5 18 12 25H32c7-7 11-15 12-25-3-1-6-3-6-7z"/>',
    r: '<path class="b" d="M33 77l3-35h28l3 35z"/><path class="b" d="M28 42V18h10v7h7v-7h10v7h7v-7h10v24z"/>',
    n: '<path class="b" d="M33 77C33 66 38 60 46 54C40 56 31 60 25 59C19 58 15 52 19 46L33 29C37 24 41 20 45 18L48 9L55 18C68 22 77 35 77 52C77 62 73 70 71 77Z"/>',
    b: '<path class="b" d="M40 56h20c0 8 3 14 8 21H32c5-7 8-13 8-21z"/><path class="b" d="M35 49h30v7H35z"/><path class="b" d="M50 17c12 8 17 19 13 32H37c-4-13 1-24 13-32z"/><circle class="b" cx="50" cy="12" r="5.5"/>',
    q: '<path class="b" d="M30 77l-12-41 14 18 1-28 11 24 6-30 6 30 11-24 1 28 14-18-12 41z"/><circle class="b" cx="18" cy="32" r="5"/><circle class="b" cx="33" cy="22" r="5"/><circle class="b" cx="50" cy="16" r="5"/><circle class="b" cx="67" cy="22" r="5"/><circle class="b" cx="82" cy="32" r="5"/>',
    k: '<path class="b" d="M46 6h8v9h9v8h-9v27h-8V23h-9v-8h9z"/><path class="b" d="M31 77C24 64 19 50 27 42C34 35 44 39 50 48C56 39 66 35 73 42C81 50 76 64 69 77Z"/>',
  };
  const DETAIL = {
    r: '<path class="ln" d="M35 50h30"/>',
    n: '<circle class="dt" cx="36" cy="33" r="3.2"/><circle class="dt" cx="22.5" cy="50" r="1.9"/><path class="ln" d="M57 21C66 30 70 42 69 60"/>',
    b: '<path class="ln" d="M55 27l-9 12"/>',
    q: '<path class="ln" d="M31 67h38"/>',
    k: '<path class="ln" d="M32 67h36"/>',
  };
  const pieceSVG = (p, cls) => {
    const t = p.toLowerCase(), big = !cls;
    return `<svg class="${cls || 'pc'} ${p < 'a' ? 'pw' : 'pb'}" viewBox="0 0 100 100" aria-hidden="true">${big ? '<ellipse class="sh" cx="50" cy="90" rx="29" ry="4.5"/>' : ''}${SHAPES[t]}${BASE}${DETAIL[t] || ''}</svg>`;
  };

  /* ---------- state ---------- */
  const S = {
    mode: 'online',
    games: { online: new E.Game(), ai: new E.Game(), local: new E.Game() },
    flip: false, sel: null, view: null, hint: null, promo: null,
    aiLevel: 2, aiSide: 'w', aiPick: 'w', aiBusy: false, aiToken: 0,
    autoFlip: false, sound: true, ocolor: 'r',
    dismissed: null, overKey: null, resignArm: 0,
  };
  const O = {
    ready: false, me: null, role: null, temp: false,
    code: null, pending: null, doc: null, missing: false, err: '', docSlow: false, openedAt: 0,
    mine: [], names: {}, peers: [],
    peer: null, conns: new Set(), hostConn: null, dialing: null, gen: 0, timers: [],
    everConnected: false, claimFails: 0, hostedOnce: false,
  };
  const G = () => S.games[S.mode];
  const live = () => S.view == null;
  const viewPly = () => (S.view == null ? G().history.length : S.view);

  function mySeat() {
    const d = O.doc;
    if (!d || !O.me) return null;
    if (d.white === O.me) return 'w';
    if (d.black === O.me) return 'b';
    return null;
  }
  function baseOrient() {
    if (S.mode === 'ai') return S.aiSide;
    if (S.mode === 'online') return mySeat() === 'b' ? 'b' : 'w';
    if (S.autoFlip) return S.games.local.turn;
    return 'w';
  }
  const orient = () => (S.flip ? otherC(baseOrient()) : baseOrient());

  function overStatus() {
    const st = G().status();
    if (S.mode === 'online' && O.doc && O.doc.status === 'over') {
      return { over: true, result: String(O.doc.result || st.result || ''), reason: String(O.doc.reason || st.reason || ''), check: st.check };
    }
    return st;
  }

  function canMove() {
    if (!live() || S.promo) return false;
    const g = G();
    if (overStatus().over) return false;
    if (S.mode === 'ai') return !S.aiBusy && g.turn === S.aiSide;
    if (S.mode === 'local') return true;
    return !!O.doc && O.doc.status === 'live' && mySeat() === g.turn && (O.role === 'host' || !!O.hostConn);
  }

  /* ---------- sound ---------- */
  let ac = null;
  function unlockAudio() {
    if (!S.sound) return;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === 'suspended') ac.resume();
    } catch (e) { ac = null; }
  }
  function tone(freq, dur, vol, type, when) {
    const t = ac.currentTime + (when || 0);
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'triangle';
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(40, freq * 0.35), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function playFor(rec, g) {
    if (!ac || !S.sound || !rec) return;
    try {
      const st = g.status();
      if (st.over) { [523, 659, 784].forEach((f, i) => tone(f, 0.3, 0.12, 'sine', i * 0.1)); return; }
      if (st.check) { tone(880, 0.12, 0.1, 'square'); tone(660, 0.16, 0.12, 'triangle', 0.06); return; }
      if (rec.captured) { tone(260, 0.09, 0.35); tone(170, 0.13, 0.3, 'triangle', 0.05); return; }
      tone(340, 0.08, 0.3);
    } catch (e) { /* audio unavailable */ }
  }

  /* ---------- board ---------- */
  const grid = $('grid');
  const disp = i => (orient() === 'b' ? 63 - i : i);

  function renderBoard(animate) {
    const g = G(), ply = viewPly(), s = g.states[ply], last = ply ? g.history[ply - 1] : null;
    const mine = canMove();
    const tg = new Map();
    if (S.sel != null && mine) for (const m of g.moves()) if (m.from === S.sel) tg.set(m.to, !!m.captured);
    const chk = E.inCheck(s) ? s.board.indexOf(s.turn === 'w' ? 'K' : 'k') : -1;
    const black = orient() === 'b';
    let h = '';
    for (let k = 0; k < 64; k++) {
      const i = black ? 63 - k : k, f = i & 7, r = i >> 3, p = s.board[i];
      let c = 'sq ' + ((f + r) & 1 ? 'd' : 'l');
      if (last && (i === last.from || i === last.to)) c += ' last';
      if (i === S.sel) c += ' sel';
      if (S.hint && (i === S.hint[0] || i === S.hint[1])) c += ' hint';
      if (i === chk) c += ' chk';
      if (mine && p && E.colorOf(p) === s.turn) c += ' mv';
      if (tg.has(i)) c += ' tg';
      h += `<div class="${c}" data-i="${i}">${p ? pieceSVG(p) : ''}${tg.has(i) ? (tg.get(i) ? '<i class="ring"></i>' : '<i class="dot"></i>') : ''}${k >= 56 ? `<span class="cf">${'abcdefgh'[f]}</span>` : ''}${k % 8 === 0 ? `<span class="cr">${8 - r}</span>` : ''}</div>`;
    }
    grid.innerHTML = h;
    if (animate && last && !reduced) {
      slide(last.from, last.to);
      if (last.flag === 'k') slide(last.to + 1, last.to - 1);
      if (last.flag === 'q') slide(last.to - 2, last.to + 1);
    }
  }

  function slide(from, to) {
    const el = grid.children[disp(to)] && grid.children[disp(to)].querySelector('.pc');
    if (!el) return;
    const a = disp(from), b = disp(to), s = grid.clientWidth / 8;
    el.style.transition = 'none';
    el.style.transform = `translate(${((a & 7) - (b & 7)) * s}px,${((a >> 3) - (b >> 3)) * s}px)`;
    el.style.zIndex = 6;
    el.getBoundingClientRect();
    el.style.transition = 'transform .22s cubic-bezier(.2,.8,.2,1)';
    el.style.transform = '';
    setTimeout(() => { el.style.zIndex = ''; }, 260);
  }

  const START_COUNT = { q: 1, r: 2, b: 2, n: 2, p: 8 };
  const PTS = { q: 9, r: 5, b: 3, n: 3, p: 1 };
  function captured(board) {
    const cnt = { w: { q: 0, r: 0, b: 0, n: 0, p: 0 }, b: { q: 0, r: 0, b: 0, n: 0, p: 0 } };
    for (const p of board) if (p && p !== 'K' && p !== 'k') cnt[E.colorOf(p)][p.toLowerCase()]++;
    const out = { w: [], b: [], mat: { w: 0, b: 0 } };
    for (const c of ['w', 'b']) {
      for (const t of 'qrbnp') {
        const miss = Math.max(0, START_COUNT[t] - cnt[c][t]);
        for (let k = 0; k < miss; k++) out[c].push(c === 'w' ? t.toUpperCase() : t);
        out.mat[c] += cnt[c][t] * PTS[t];
      }
    }
    return out;
  }

  function sideInfo(color) {
    if (S.mode === 'ai') {
      return color === S.aiSide ? { name: 'You', sub: colorName(color) } : { name: 'Computer', sub: ['', 'Casual', 'Club', 'Master'][S.aiLevel] + ' strength' };
    }
    if (S.mode === 'local') return { name: colorName(color), sub: 'Player ' + (color === 'w' ? 1 : 2) };
    const d = O.doc;
    if (!d) return { name: colorName(color), sub: '' };
    const id = color === 'w' ? d.white : d.black;
    if (!id) return { name: 'Open seat', sub: 'Waiting for a player' };
    if (id === O.me) return { name: 'You', sub: colorName(color) };
    const here = O.peers.includes(id);
    return { name: O.names[id] || 'Opponent', sub: colorName(color) + (here ? ' · here now' : ' · away'), on: here };
  }

  function renderBars() {
    const g = G(), s = g.states[viewPly()], top = otherC(orient());
    const caps = captured(s.board), st = overStatus();
    for (const [el, color] of [[$('ptop'), top], [$('pbot'), otherC(top)]]) {
      const inf = sideInfo(color);
      const turn = !st.over && live() && g.turn === color && (S.mode !== 'online' || (O.doc && O.doc.status === 'live'));
      const took = caps[otherC(color)];
      const adv = caps.mat[color] - caps.mat[otherC(color)];
      el.className = 'pbar' + (turn ? ' turn' : '');
      el.innerHTML = `<span class="av">${pieceSVG(color === 'w' ? 'K' : 'k', 'ic')}${inf.on == null ? '' : `<i class="dotl${inf.on ? ' on' : ''}"></i>`}</span>` +
        `<span class="who"><b>${esc(inf.name)}</b>${inf.sub ? `<small>${esc(inf.sub)}</small>` : ''}</span>` +
        `<span class="caps">${took.map(p => pieceSVG(p, 'ic')).join('')}${adv > 0 ? `<em>+${adv}</em>` : ''}</span>`;
    }
  }

  function resultText(st) {
    const winner = st.result === '1-0' ? 'w' : st.result === '0-1' ? 'b' : null;
    let title = 'Draw';
    if (winner) {
      if (S.mode === 'ai') title = winner === S.aiSide ? 'You win!' : 'Computer wins';
      else if (S.mode === 'online' && mySeat()) title = winner === mySeat() ? 'You win!' : 'You lost';
      else title = colorName(winner) + ' wins';
    }
    let sub;
    if (!winner) sub = 'Draw by ' + (st.reason || 'agreement');
    else if (st.reason === 'resignation') sub = colorName(otherC(winner)) + ' resigned';
    else sub = st.reason === 'checkmate' ? 'Checkmate' : (st.reason || '');
    return { title, sub };
  }

  function renderStatus() {
    const g = G(), st = overStatus();
    let t, hot = false;
    if (!live()) t = `Reviewing move ${S.view} of ${g.history.length}`;
    else if (st.over) t = resultText(st).title + ' · ' + resultText(st).sub;
    else if (S.mode === 'ai') {
      if (S.aiBusy) t = 'Computer is thinking…';
      else { t = st.check ? 'Check! Your move' : 'Your move'; hot = true; }
    } else if (S.mode === 'local') {
      t = colorName(g.turn) + ' to move' + (st.check ? ' · check' : '');
      hot = true;
    } else if (!O.code) t = 'Create a game or join one';
    else if (!O.doc) t = O.missing ? 'Game not found' : 'Connecting…';
    else if (O.doc.status === 'open') t = 'Waiting for an opponent';
    else {
      const seat = mySeat();
      if (!seat) t = 'Watching · ' + colorName(g.turn) + ' to move';
      else if (g.turn === seat) { t = st.check ? 'Check! Your move' : 'Your move'; hot = true; }
      else t = 'Opponent is thinking…';
    }
    const el = $('statusText');
    el.textContent = t;
    el.className = 'pill' + (hot ? ' hot' : '');
  }

  function renderOver() {
    const st = overStatus(), g = G();
    const key = [S.mode, S.mode === 'online' ? O.code + '.' + ((O.doc && O.doc.round) || 1) : '', g.history.length, st.reason || ''].join(':');
    const show = live() && st.over && S.dismissed !== key && !(S.mode === 'online' && !O.doc);
    $('over').hidden = !show;
    if (!show) return;
    S.overKey = key;
    const t = resultText(st);
    $('overTitle').textContent = t.title;
    $('overSub').textContent = t.sub;
    $('overMain').textContent = S.mode !== 'online' ? 'New game' : mySeat() ? rematchLabel() : 'Back to lobby';
    $('overMain').disabled = S.mode === 'online' && !!mySeat() && !!O.doc && O.doc.rematch === mySeat();
  }

  function renderMoves() {
    const h = G().history, cur = viewPly();
    const mb = i => `<button class="${cur === i + 1 ? 'on' : ''}" data-ply="${i + 1}">${esc(h[i].san)}</button>`;
    let html = '';
    for (let i = 0; i < h.length; i += 2) html += `<li><span class="n">${i / 2 + 1}.</span>${mb(i)}${i + 1 < h.length ? mb(i + 1) : '<span></span>'}</li>`;
    const ml = $('mlist');
    ml.innerHTML = html || '<li class="empty">No moves yet.</li>';
    const on = ml.querySelector('.on');
    if (on) ml.scrollTop = Math.max(0, on.offsetTop - ml.clientHeight / 2);
    $('navFirst').disabled = $('navPrev').disabled = cur === 0;
    $('navNext').disabled = $('navLast').disabled = cur === h.length;
  }

  function setPressed(id, attr, val) {
    for (const b of $(id).querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset[attr] === val));
  }

  function ago(ts) {
    const m = Math.max(0, Math.round((Date.now() - (+ts || 0)) / 60000));
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60);
    return h < 24 ? h + ' h ago' : Math.round(h / 24) + ' d ago';
  }

  function renderLists() {
    const mine = O.mine;
    $('mineList').innerHTML = mine.length
      ? mine.map(r => {
        const d = r.doc, seat = d.white === r.me ? 'w' : d.black === r.me ? 'b' : null;
        const opp = seat === 'w' ? d.black : seat === 'b' ? d.white : null;
        const yours = d.status === 'live' && d.turn === seat;
        let st;
        if (!seat) st = 'Watching';
        else if (d.status === 'open') st = 'Waiting for an opponent';
        else if (d.status === 'over') st = d.result === '1/2-1/2' ? 'Draw' : (d.result === '1-0') === (seat === 'w') ? 'You won' : 'You lost';
        else st = 'Their move';
        const oppName = opp ? (r.names && r.names[opp]) || O.names[opp] || 'Opponent' : '';
        return `<li><span class="t"><b>${opp ? 'vs ' + esc(oppName) : 'Game ' + esc(r.code)}</b><small>${yours ? '<span class="tag">Your move</span>' : esc(st)} · ${esc(r.code)} · ${esc(ago(r.updated))}</small></span><button class="btn" data-open="${esc(r.code)}">Open</button></li>`;
      }).join('')
      : '<li class="empty">None yet. Games you play are saved in this browser.</li>';
  }

  function renderInGame() {
    const d = O.doc, seat = mySeat();
    $('gcode').textContent = O.code || '';
    const watchers = d ? O.peers.filter(p => p !== d.white && p !== d.black).length : 0;
    const opp = d && seat ? (seat === 'w' ? d.black : d.white) : null;
    let note;
    if (O.missing) note = 'No game with this code is open right now. Check the code, or ask your friend to open the game. Still trying…';
    else if (!d) note = O.err === 'net' ? "Can't reach the matchmaking server. Still trying…" : O.docSlow ? "Can't reach the game yet. Still trying…" : 'Connecting to the game…';
    else if (O.role === 'guest' && !O.hostConn) note = 'Lost the connection to the game. Reconnecting…';
    else if (O.role === 'host' && !(O.peer && O.peer.open) && d.status !== 'over') note = O.err === 'net' ? "Can't reach the matchmaking server. Still trying…" : 'Getting your game ready…';
    else if (d.status === 'open') note = seat ? 'Send the code or link to a friend. The game starts when they join. Keep this page open.' : 'Waiting for the players.';
    else if (d.status === 'live') note = seat ? 'You play ' + colorName(seat) + '.' + (opp && !O.peers.includes(opp) ? ' Your opponent is away. They can come back with the same link.' : '') : "You're watching this game.";
    else note = 'Game over.';
    if (watchers) note += ` ${watchers} watching.`;
    $('gnote').textContent = note;
    const isLive = !!d && d.status === 'live';
    $('liveCtl').hidden = !(isLive && seat);
    $('openCtl').hidden = !(d && d.status === 'open' && seat && O.role === 'host');
    $('endCtl').hidden = !(d && d.status === 'over' && seat);
    $('rematch').textContent = rematchLabel();
    $('rematch').disabled = !!(d && seat && d.rematch === seat);
    $('drawBox').hidden = !(isLive && seat && d.drawOffer && d.drawOffer !== seat);
    const offered = isLive && d.drawOffer === seat;
    $('offerDraw').disabled = offered;
    $('offerDraw').textContent = offered ? 'Draw offered' : 'Offer draw';
    $('resign').textContent = S.resignArm ? 'Tap again to resign' : 'Resign';
  }

  function renderOnline() {
    const inGame = !!O.code;
    $('lobby').hidden = inGame;
    $('ingame').hidden = !inGame;
    $('onote').textContent = O.ready ? 'Create a game and send the code or link to a friend. Nobody needs to sign in.' : OFFLINE_MSG;
    $('onote').className = 'note' + (O.ready ? '' : ' warn');
    $('lobbyCtl').hidden = !O.ready;
    renderLists();
    if (inGame) renderInGame();
  }

  function renderPanel() {
    for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.mode === S.mode));
    $('p-online').hidden = S.mode !== 'online';
    $('p-ai').hidden = S.mode !== 'ai';
    $('p-local').hidden = S.mode !== 'local';
    setPressed('level', 'l', String(S.aiLevel));
    setPressed('aiColor', 'c', S.aiPick);
    setPressed('ocolor', 'c', S.ocolor);
    setPressed('autoFlip', 'f', S.autoFlip ? '1' : '0');
    $('aiUndo').disabled = !S.games.ai.history.length;
    $('localUndo').disabled = !S.games.local.history.length;
    $('aiHint').disabled = S.mode !== 'ai' || !canMove();
    if (S.mode === 'online') renderOnline();
  }

  function render(animate) {
    renderBoard(animate);
    renderBars();
    renderStatus();
    renderPanel();
    renderMoves();
    renderOver();
    save();
  }

  /* ---------- input ---------- */
  let drag = null;
  function sqAt(x, y) {
    const r = grid.getBoundingClientRect();
    if (x < r.left || y < r.top || x >= r.right || y >= r.bottom) return null;
    const k = Math.floor((y - r.top) / r.height * 8) * 8 + Math.floor((x - r.left) / r.width * 8);
    return orient() === 'b' ? 63 - k : k;
  }
  const isTarget = (from, to) => G().moves().some(m => m.from === from && m.to === to);

  grid.addEventListener('pointerdown', e => {
    unlockAudio();
    if (e.button > 0) return;
    if (!live()) { S.view = null; S.sel = null; render(); return; }
    if (!canMove()) return;
    const i = sqAt(e.clientX, e.clientY);
    if (i == null) return;
    const s = G().state, p = s.board[i];
    if (S.sel != null && S.sel !== i && isTarget(S.sel, i)) { tryMove(S.sel, i, false); return; }
    if (p && E.colorOf(p) === s.turn) {
      const again = S.sel === i;
      S.sel = i; S.hint = null;
      renderBoard();
      drag = { i, x: e.clientX, y: e.clientY, moved: false, again, over: null, pc: grid.children[disp(i)].querySelector('.pc') };
      try { grid.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      e.preventDefault();
      return;
    }
    if (S.sel != null) { S.sel = null; renderBoard(); }
  });

  grid.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    if (drag.pc) {
      drag.pc.style.transition = 'none';
      drag.pc.style.transform = `translate(${dx}px,${dy}px) scale(1.15)`;
      drag.pc.style.zIndex = 30;
    }
    const over = sqAt(e.clientX, e.clientY);
    if (over !== drag.over) {
      const old = grid.querySelector('.over');
      if (old) old.classList.remove('over');
      if (over != null && isTarget(drag.i, over)) grid.children[disp(over)].classList.add('over');
      drag.over = over;
    }
  });

  function endDrag(e, cancel) {
    if (!drag) return;
    const d = drag;
    drag = null;
    const old = grid.querySelector('.over');
    if (old) old.classList.remove('over');
    if (!d.moved) {
      if (d.again) { S.sel = null; renderBoard(); }
      return;
    }
    const to = cancel ? null : sqAt(e.clientX, e.clientY);
    if (to != null && isTarget(d.i, to)) tryMove(d.i, to, true);
    else if (d.pc) {
      d.pc.style.transition = 'transform .18s ease';
      d.pc.style.transform = '';
      d.pc.style.zIndex = '';
    }
  }
  grid.addEventListener('pointerup', e => endDrag(e, false));
  grid.addEventListener('pointercancel', e => endDrag(e, true));

  function tryMove(from, to, dragged) {
    const cands = G().moves().filter(m => m.from === from && m.to === to);
    if (!cands.length) return;
    if (cands[0].promo) { askPromo(from, to); return; }
    commit({ from, to }, dragged);
  }

  function askPromo(from, to) {
    const white = G().turn === 'w';
    S.promo = { from, to };
    renderBoard();
    $('promoBtns').innerHTML = [['q', 'Queen'], ['r', 'Rook'], ['b', 'Bishop'], ['n', 'Knight']]
      .map(([t, n]) => `<button data-p="${t}" aria-label="${n}">${pieceSVG(white ? t.toUpperCase() : t, 'ic')}</button>`).join('');
    $('promo').hidden = false;
    $('promoBtns').querySelector('button').focus();
  }
  $('promoBtns').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !S.promo) return;
    const { from, to } = S.promo;
    S.promo = null;
    $('promo').hidden = true;
    commit({ from, to, promo: b.dataset.p }, false);
  });
  $('promo').addEventListener('click', e => {
    if (e.target.id !== 'promo') return;
    S.promo = null; S.sel = null;
    $('promo').hidden = true;
    render();
  });

  function commit(mv, dragged) {
    const g = G(), rec = g.move(mv);
    if (!rec) return;
    S.sel = null; S.hint = null;
    playFor(rec, g);
    render(!dragged);
    if (S.mode === 'online') pushMove();
    else if (S.mode === 'ai' && !g.status().over) aiMove();
  }

  /* ---------- computer ---------- */
  let worker;
  const jobs = new Map();
  let jobId = 0;
  function engineWorker() {
    if (worker !== undefined) return worker;
    try {
      worker = new Worker('engine.js');
      worker.onmessage = e => {
        const j = jobs.get(e.data && e.data.id);
        if (j) { jobs.delete(e.data.id); j.done(e.data.res); }
      };
      worker.onerror = ev => {
        if (ev && ev.preventDefault) ev.preventDefault();
        worker = null;
        for (const [id, j] of jobs) { jobs.delete(id); j.fallback(); }
      };
    } catch (e) { worker = null; }
    return worker;
  }
  function think(moves, level) {
    return new Promise(resolve => {
      let settled = false;
      const done = r => { if (!settled) { settled = true; resolve(r); } };
      const fallback = () => setTimeout(() => { let r = null; try { r = E.thinkMoves(moves, level); } catch (e) { r = null; } done(r); }, 20);
      const w = engineWorker();
      if (!w) { fallback(); return; }
      const id = ++jobId;
      const t = setTimeout(() => { if (jobs.has(id)) { jobs.delete(id); fallback(); } }, 9000);
      jobs.set(id, { done: r => { clearTimeout(t); done(r); }, fallback: () => { clearTimeout(t); fallback(); } });
      try { w.postMessage({ id, moves, level }); } catch (e) { jobs.delete(id); clearTimeout(t); fallback(); }
    });
  }

  async function aiMove() {
    const g = S.games.ai;
    if (g.turn === S.aiSide || g.status().over) return;
    const token = ++S.aiToken;
    S.aiBusy = true;
    if (S.mode === 'ai') { renderStatus(); renderBars(); renderPanel(); }
    const t0 = Date.now();
    const r = await think(g.history.map(h => h.uci), S.aiLevel);
    const pause = 550 - (Date.now() - t0);
    if (pause > 0) await wait(pause);
    if (token !== S.aiToken) return;
    S.aiBusy = false;
    const rec = r && g.move(r.uci);
    if (S.mode === 'ai') { if (rec) playFor(rec, g); S.sel = null; render(!!rec && live()); }
    else save();
  }

  function aiNew() {
    S.aiToken++; S.aiBusy = false;
    S.games.ai = new E.Game();
    S.aiSide = S.aiPick === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : S.aiPick;
    S.flip = false; S.view = null; S.sel = null; S.hint = null; S.dismissed = null;
    render();
    aiMove();
  }
  function aiUndo() {
    const g = S.games.ai;
    if (!g.history.length) return;
    S.aiToken++; S.aiBusy = false; S.view = null; S.hint = null; S.sel = null;
    g.undo();
    while (g.history.length && g.turn !== S.aiSide) g.undo();
    render();
    if (g.turn !== S.aiSide) aiMove();
  }
  $('aiNew').onclick = aiNew;
  $('aiUndo').onclick = aiUndo;
  $('aiHint').onclick = async () => {
    if (S.mode !== 'ai' || !canMove()) return;
    const g = S.games.ai, n = g.history.length;
    $('aiHint').disabled = true;
    const r = await think(g.history.map(h => h.uci), 3);
    if (r && S.mode === 'ai' && g.history.length === n) {
      S.hint = [E.sqIndex(r.uci.slice(0, 2)), E.sqIndex(r.uci.slice(2, 4))];
      renderBoard();
    }
    renderPanel();
  };
  $('level').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    S.aiLevel = +b.dataset.l;
    renderPanel(); renderBars(); save();
  });
  $('aiColor').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    S.aiPick = b.dataset.c;
    renderPanel(); save();
  });

  /* ---------- pass and play ---------- */
  $('localNew').onclick = () => { S.games.local = new E.Game(); S.view = null; S.sel = null; S.flip = false; S.dismissed = null; render(); };
  $('localUndo').onclick = () => { S.games.local.undo(); S.view = null; S.sel = null; render(); };
  $('autoFlip').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    S.autoFlip = b.dataset.f === '1';
    render();
  });

  /* ---------- online ---------- */
  // Games connect browser to browser with PeerJS, so nobody needs an account.
  // Whoever creates a game hosts it: their browser keeps the game and checks every
  // move. The other player and any watchers connect to it with the game code.
  const OFFLINE_MSG = "Online play couldn't load. Check your connection and reload the page. You can still play the computer or pass and play.";
  const peerId = code => 'gambit-v1-' + code.toLowerCase();
  function peerOpts() {
    const q = new URLSearchParams(location.search), h = q.get('peerhost');
    return h ? { host: h, port: +q.get('peerport') || 9000, path: q.get('peerpath') || '/', secure: q.get('peersecure') === '1', debug: 0 } : { debug: 0 };
  }
  const PID_RE = /^p[a-z0-9]{8,24}$/;
  function randChars(n) {
    const a = new Uint32Array(n);
    crypto.getRandomValues(a);
    return Array.from(a, x => 'abcdefghijklmnopqrstuvwxyz0123456789'[x % 36]).join('');
  }
  function myPid() {
    let id = LS.get('pid', null);
    if (typeof id !== 'string' || !PID_RE.test(id)) { id = 'p' + randChars(14); LS.set('pid', id); }
    return id;
  }
  function tabPid() {
    try {
      let id = sessionStorage.getItem('gambit.tabpid');
      if (!id || !PID_RE.test(id)) { id = 'p' + randChars(14); sessionStorage.setItem('gambit.tabpid', id); }
      return id;
    } catch (e) { return 'p' + randChars(14); }
  }
  const cleanName = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 24);
  const myName = () => cleanName(LS.get('name', ''));

  /* games you've played, kept in this browser */
  function loadRecent() {
    const now = Date.now(), list = LS.get('games', []);
    return (Array.isArray(list) ? list : [])
      .filter(r => r && typeof r.code === 'string' && CODE_RE.test(r.code) && r.doc && typeof r.doc === 'object' && typeof r.me === 'string' && now - (+r.updated || 0) < 30 * 864e5)
      .slice(0, 20);
  }
  const recent = code => loadRecent().find(r => r.code === code) || null;
  function remember(code, role, doc, me) {
    if (O.temp || !code || !doc) return;
    const list = loadRecent(), old = list.find(r => r.code === code);
    if (old && old.role === 'host' && role !== 'host') return;
    const names = Object.assign({}, old && old.names);
    for (const id of [doc.white, doc.black]) if (id && O.names[id]) names[id] = O.names[id];
    const rec = { code, role, me, doc, names, updated: Date.now() };
    O.mine = [rec].concat(list.filter(r => r.code !== code)).slice(0, 20);
    LS.set('games', O.mine);
  }
  function forget(code) {
    O.mine = loadRecent().filter(r => r.code !== code);
    LS.set('games', O.mine);
  }

  let toastT;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { t.hidden = true; }, 4200);
  }

  function cleanDoc(x) {
    const s = v => (typeof v === 'string' ? v.slice(0, 40) : null);
    const side = v => (v === 'w' || v === 'b' ? v : null);
    return {
      code: O.code, white: s(x.white), black: s(x.black),
      status: ['open', 'live', 'over'].includes(x.status) ? x.status : 'open',
      moves: Array.isArray(x.moves) ? x.moves.filter(u => typeof u === 'string').slice(0, 1000) : [],
      turn: x.turn === 'b' ? 'b' : 'w', result: s(x.result), reason: s(x.reason),
      drawOffer: side(x.drawOffer), rematch: side(x.rematch), round: Math.max(1, +x.round || 1),
      created: +x.created || 0, updated: +x.updated || 0,
    };
  }
  const seatNames = d => {
    const out = {};
    for (const id of [d.white, d.black]) if (id) out[id] = O.names[id] || '';
    return out;
  };

  function syncGame(d) {
    const moves = (Array.isArray(d.moves) ? d.moves : []).filter(u => typeof u === 'string').slice(0, 1000);
    let g = S.games.online;
    const have = g.history.map(h => h.uci);
    const prefix = have.length <= moves.length && have.every((u, i) => u === moves[i]);
    if (!prefix) { g = S.games.online = new E.Game(); if (S.mode === 'online') S.view = null; }
    let last = null;
    for (let i = g.history.length; i < moves.length; i++) {
      const r = g.move(moves[i]);
      if (!r) break;
      last = r;
    }
    return last;
  }

  function onDoc(d) {
    O.doc = d; O.missing = false;
    const last = syncGame(d);
    if (S.mode !== 'online') return;
    if (last) {
      S.sel = null;
      if (live() && last.color !== mySeat()) playFor(last, S.games.online);
    }
    render(!!last && live());
  }

  /* connection housekeeping */
  function resetConn() {
    O.gen++;
    for (const t of O.timers) { clearTimeout(t); clearInterval(t); }
    O.timers = [];
    const peer = O.peer;
    O.peer = null; O.hostConn = null; O.dialing = null; O.conns = new Set(); O.peers = [];
    if (peer) { try { peer.destroy(); } catch (e) { /* ignore */ } }
  }
  function startTick() {
    const gen = O.gen;
    const t = setInterval(() => { if (O.gen === gen) tick(); else clearInterval(t); }, 3000);
    O.timers.push(t);
  }
  // Every few seconds: replace a dead connection to the matchmaking server, and
  // (for the joining player) redial the game's host if the link to it dropped.
  function tick() {
    if (!O.code || !O.role) return;
    if (!O.doc && !O.docSlow && Date.now() - O.openedAt > 10000) { O.docSlow = true; renderPanel(); }
    const p = O.peer;
    if (!p || p.destroyed) {
      O.peer = null; O.hostConn = null; O.dialing = null;
      if (O.role === 'host') hostPeer(); else guestPeer();
      return;
    }
    if (p.disconnected) { try { p.reconnect(); } catch (e) { /* tried again next tick */ } return; }
    if (O.role === 'guest' && p.open && !O.hostConn) {
      if (O.dialing && Date.now() - O.dialing.at > 9000) { try { O.dialing.conn.close(); } catch (e) { /* ignore */ } O.dialing = null; }
      if (!O.dialing) guestDial();
    }
  }
  const NET_ERRS = ['network', 'server-error', 'socket-error', 'socket-closed', 'browser-incompatible', 'ssl-unavailable'];
  function sendTo(c, msg) { try { if (c.open) c.send(msg); } catch (e) { /* dropped */ } }

  /* hosting */
  function becomeHost(rec) {
    resetConn();
    O.role = 'host'; O.temp = false; O.me = rec.me; O.claimFails = 0; O.hostedOnce = false; O.err = '';
    Object.assign(O.names, rec.names || {});
    O.names[O.me] = myName();
    S.games.online = new E.Game();
    onDoc(cleanDoc(rec.doc));
    startTick();
  }
  function hostPeer() {
    let peer;
    try { peer = new window.Peer(peerId(O.code), peerOpts()); } catch (e) { return; }
    O.peer = peer;
    peer.on('open', () => {
      if (O.peer !== peer) return;
      O.hostedOnce = true; O.claimFails = 0; O.err = ''; O.docSlow = false;
      hostChanged();
    });
    peer.on('connection', conn => {
      if (O.peer !== peer) { try { conn.close(); } catch (e) { /* ignore */ } return; }
      conn.on('data', d => { if (O.peer === peer) hostRecv(conn, d); });
      const drop = () => { if (O.peer === peer && O.conns.delete(conn)) hostChanged(); };
      conn.on('close', drop);
      conn.on('error', drop);
    });
    peer.on('error', err => {
      if (O.peer !== peer) return;
      const type = err && err.type;
      // The code is already taken: this game is open in another tab, so join it from here instead.
      if (type === 'unavailable-id' && !O.hostedOnce && ++O.claimFails >= 3) { becomeTempGuest(); return; }
      if (NET_ERRS.includes(type)) { O.err = 'net'; render(); }
    });
  }
  function hostChanged() {
    if (O.role !== 'host' || !O.doc) return;
    O.names[O.me] = myName();
    O.peers = [O.me].concat([...O.conns].map(c => c.pid));
    remember(O.code, 'host', O.doc, O.me);
    const msg = { t: 'doc', doc: O.doc, peers: O.peers, names: seatNames(O.doc) };
    for (const c of O.conns) sendTo(c, msg);
    onDoc(O.doc);
  }
  function hostRecv(conn, d) {
    if (!d || typeof d !== 'object' || !O.doc) return;
    if (d.t === 'hello') {
      const pid = typeof d.pid === 'string' && PID_RE.test(d.pid) ? d.pid : null;
      if (!pid || conn.pid) return;
      if (O.conns.size >= 24) { sendTo(conn, { t: 'bye', why: 'This game is full.' }); setTimeout(() => { try { conn.close(); } catch (e) { /* ignore */ } }, 300); return; }
      for (const c of O.conns) if (c.pid === pid) { O.conns.delete(c); try { c.close(); } catch (e) { /* ignore */ } }
      conn.pid = pid;
      O.conns.add(conn);
      const name = cleanName(d.name);
      if (name || !O.names[pid]) O.names[pid] = name;
      const doc = O.doc;
      if (doc.status === 'open' && pid !== O.me && pid !== doc.white && pid !== doc.black) {
        doc[doc.white ? 'black' : 'white'] = pid;
        doc.status = 'live';
        doc.updated = Date.now();
        toast((name || 'Your opponent') + ' joined. Game on!');
      }
      hostChanged();
      return;
    }
    if (d.t === 'act' && conn.pid) {
      if (act(conn.pid, d)) hostChanged();
      else sendTo(conn, { t: 'doc', doc: O.doc, peers: O.peers, names: seatNames(O.doc) });
    }
  }
  // The host checks every request against the game before applying it.
  function act(by, a) {
    const d = O.doc;
    if (!d || !a || typeof a.kind !== 'string') return false;
    const seat = d.white === by ? 'w' : d.black === by ? 'b' : null;
    if (!seat) return false;
    const now = Date.now(), isLive = d.status === 'live';
    if (a.kind === 'move') {
      if (!isLive || typeof a.uci !== 'string' || a.ply !== d.moves.length) return false;
      const g = new E.Game();
      for (const u of d.moves) if (!g.move(u)) return false;
      if (g.turn !== seat || !g.move(a.uci)) return false;
      const st = g.status();
      Object.assign(d, { moves: g.history.map(h => h.uci), turn: g.turn, drawOffer: null, updated: now });
      if (st.over) Object.assign(d, { status: 'over', result: st.result, reason: st.reason });
      return true;
    }
    if (a.kind === 'resign' && isLive) {
      Object.assign(d, { status: 'over', result: seat === 'w' ? '0-1' : '1-0', reason: 'resignation', drawOffer: null, updated: now });
      return true;
    }
    if (a.kind === 'draw' && isLive && d.drawOffer !== seat) { Object.assign(d, { drawOffer: seat, updated: now }); return true; }
    if (a.kind === 'drawYes' && isLive && d.drawOffer && d.drawOffer !== seat) {
      Object.assign(d, { status: 'over', result: '1/2-1/2', reason: 'agreement', drawOffer: null, updated: now });
      return true;
    }
    if (a.kind === 'drawNo' && isLive && d.drawOffer && d.drawOffer !== seat) { Object.assign(d, { drawOffer: null, updated: now }); return true; }
    if (a.kind === 'rematch' && d.status === 'over' && d.rematch !== seat) {
      if (d.rematch) {
        Object.assign(d, {
          white: d.black, black: d.white, status: 'live', moves: [], turn: 'w', result: null, reason: null,
          drawOffer: null, rematch: null, round: (+d.round || 1) + 1, updated: now,
        });
      } else Object.assign(d, { rematch: seat, updated: now });
      return true;
    }
    return false;
  }

  /* joining */
  function becomeTempGuest() {
    resetConn();
    O.role = 'guest'; O.temp = true; O.me = tabPid(); O.doc = null; O.err = '';
    S.games.online = new E.Game();
    startTick();
    render();
  }
  function guestPeer() {
    let peer;
    try { peer = new window.Peer(undefined, peerOpts()); } catch (e) { return; }
    O.peer = peer; O.dialing = null;
    peer.on('open', () => { if (O.peer === peer && !O.hostConn && !O.dialing) guestDial(); });
    peer.on('error', err => {
      if (O.peer !== peer) return;
      const type = err && err.type;
      if (type === 'peer-unavailable') {
        O.dialing = null;
        const rec = recent(O.code);
        if (O.temp && !O.everConnected && rec && rec.role === 'host') { becomeHost(rec); return; }
        if (!O.everConnected) O.missing = true;
        render();
        return;
      }
      if (NET_ERRS.includes(type)) { O.err = 'net'; render(); }
    });
  }
  function guestDial() {
    const peer = O.peer;
    if (!peer || !peer.open) return;
    let conn;
    try { conn = peer.connect(peerId(O.code), { reliable: true }); } catch (e) { return; }
    if (!conn) return;
    O.dialing = { conn, at: Date.now() };
    conn.on('open', () => {
      if (O.peer !== peer || !O.dialing || O.dialing.conn !== conn) { try { conn.close(); } catch (e) { /* ignore */ } return; }
      O.dialing = null; O.hostConn = conn; O.everConnected = true; O.missing = false; O.err = ''; O.docSlow = false;
      sendTo(conn, { t: 'hello', pid: O.me, name: myName() });
      render();
    });
    conn.on('data', d => { if (O.hostConn === conn) guestRecv(d); });
    const lost = () => {
      if (O.dialing && O.dialing.conn === conn) O.dialing = null;
      if (O.hostConn !== conn) return;
      O.hostConn = null; O.peers = [];
      render();
    };
    conn.on('close', lost);
    conn.on('error', lost);
  }
  function guestRecv(d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'doc' && d.doc && typeof d.doc === 'object') {
      O.peers = Array.isArray(d.peers) ? d.peers.filter(x => typeof x === 'string').slice(0, 30) : [];
      if (d.names && typeof d.names === 'object') {
        for (const [k, v] of Object.entries(d.names)) if (PID_RE.test(k) && typeof v === 'string') O.names[k] = cleanName(v);
      }
      const doc = cleanDoc(d.doc);
      remember(O.code, 'guest', doc, O.me);
      onDoc(doc);
    } else if (d.t === 'bye') {
      toast(String(d.why || 'The game was closed.').slice(0, 120));
      leaveGame();
    }
  }

  /* actions from this player */
  function doAct(a) {
    if (O.role === 'host') {
      if (act(O.me, a)) { hostChanged(); return true; }
      return false;
    }
    if (O.hostConn && O.hostConn.open) { sendTo(O.hostConn, Object.assign({ t: 'act' }, a)); return true; }
    toast("You're not connected to the game right now. Try again in a moment.");
    return false;
  }
  function pushMove() {
    const g = S.games.online, n = g.history.length, rec = g.history[n - 1];
    if (!rec) return;
    if (!doAct({ kind: 'move', uci: rec.uci, ply: n - 1 }) && O.doc) {
      S.games.online = new E.Game();
      syncGame(O.doc);
      render();
    }
  }

  /* opening and leaving games */
  function openGame(code) {
    if (!CODE_RE.test(code)) return;
    S.mode = 'online';
    if (!O.ready) { toast(OFFLINE_MSG); setHash(''); render(); return; }
    closeGame();
    O.code = code; O.openedAt = Date.now();
    S.sel = null; S.view = null; S.flip = false; S.dismissed = null; S.resignArm = 0;
    setHash('game-' + code);
    const rec = recent(code);
    if (rec && rec.role === 'host') becomeHost(rec);
    else { O.role = 'guest'; O.me = (rec && rec.me) || myPid(); startTick(); }
    tick();
    render();
  }
  function closeGame() {
    resetConn();
    O.code = null; O.role = null; O.temp = false; O.doc = null; O.missing = false; O.err = ''; O.docSlow = false;
    O.everConnected = false; O.claimFails = 0; O.hostedOnce = false;
    S.games.online = new E.Game();
  }
  function leaveGame() {
    closeGame();
    S.view = null; S.sel = null; S.flip = false;
    setHash('');
    O.mine = loadRecent();
    render();
  }

  const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  function makeCode() {
    const a = new Uint32Array(6);
    crypto.getRandomValues(a);
    return Array.from(a, x => ALPHA[x % ALPHA.length]).join('');
  }
  function guard() {
    if (!O.ready) { toast(OFFLINE_MSG); return false; }
    return true;
  }

  function createGame() {
    if (!guard()) return;
    const color = S.ocolor === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : S.ocolor;
    const code = makeCode(), now = Date.now(), me = myPid();
    const doc = {
      code, created: now, updated: now,
      white: color === 'w' ? me : null, black: color === 'b' ? me : null,
      status: 'open', moves: [], turn: 'w', result: null, reason: null, drawOffer: null, rematch: null, round: 1,
    };
    O.temp = false;
    remember(code, 'host', doc, me);
    openGame(code);
  }

  function joinGame(code) {
    if (!CODE_RE.test(code)) { toast('Game codes are 6 letters and numbers.'); return; }
    if (!guard()) return;
    openGame(code);
  }

  const rematchLabel = () => {
    const d = O.doc, seat = mySeat();
    if (!d || !d.rematch) return 'Rematch';
    return d.rematch === seat ? 'Rematch offered' : 'Play the rematch';
  };
  function rematch() {
    const d = O.doc, seat = mySeat();
    if (!d || !seat || d.status !== 'over' || d.rematch === seat) return;
    const accepting = !!d.rematch;
    if (doAct({ kind: 'rematch' }) && !accepting) toast('Rematch offered. It starts when your opponent accepts.');
  }

  function copyText(t, ok) {
    try { navigator.clipboard.writeText(t).then(() => toast(ok), () => toast(t)); } catch (e) { toast(t); }
  }

  $('create').onclick = createGame;
  $('ocolor').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    S.ocolor = b.dataset.c;
    renderPanel(); save();
  });
  $('myName').value = myName();
  $('myName').addEventListener('input', () => LS.set('name', cleanName($('myName').value)));
  $('joinForm').addEventListener('submit', e => {
    e.preventDefault();
    const code = $('joinCode').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return;
    $('joinCode').value = '';
    joinGame(code);
  });
  $('mineList').addEventListener('click', e => {
    const b = e.target.closest('button[data-open]');
    if (b) openGame(b.dataset.open);
  });
  $('leave').onclick = leaveGame;
  $('cancelGame').onclick = () => {
    const code = O.code;
    if (!code || O.role !== 'host') return;
    forget(code);
    leaveGame();
  };
  $('copyCode').onclick = () => copyText(O.code || '', 'Code copied. Send it to your opponent.');
  $('copyLink').onclick = () => copyText(location.origin + location.pathname + '#game-' + (O.code || ''), 'Link copied. Send it to your opponent.');
  $('resign').onclick = () => {
    const seat = mySeat();
    if (!seat || !O.doc || O.doc.status !== 'live') return;
    if (!S.resignArm) {
      S.resignArm = Date.now();
      renderInGame();
      setTimeout(() => { S.resignArm = 0; if (O.code) renderInGame(); }, 4000);
      return;
    }
    S.resignArm = 0;
    doAct({ kind: 'resign' });
  };
  $('offerDraw').onclick = () => {
    if (!mySeat()) return;
    if (doAct({ kind: 'draw' })) toast('Draw offered.');
  };
  $('drawYes').onclick = () => doAct({ kind: 'drawYes' });
  $('drawNo').onclick = () => doAct({ kind: 'drawNo' });
  $('rematch').onclick = rematch;

  function hashCode() {
    const m = /^#game-([A-Za-z0-9]{4,8})$/.exec(location.hash || '');
    return m ? m[1].toUpperCase() : null;
  }
  function setHash(name) {
    const want = name ? '#' + name : '';
    if ((location.hash || '') === want) return;
    try { history.replaceState(null, '', location.pathname + location.search + want); } catch (e) { /* ignore */ }
  }
  addEventListener('hashchange', () => {
    const c = hashCode();
    if (c && c !== O.code) openGame(c);
  });
  // Let go of the game code at once when the page closes, so a reload can take it back.
  addEventListener('pagehide', () => { if (O.peer) { try { O.peer.destroy(); } catch (e) { /* ignore */ } } });
  addEventListener('pageshow', e => { if (e.persisted && O.code) openGame(O.code); });

  function initOnline() {
    O.ready = typeof window.Peer === 'function' && typeof window.RTCPeerConnection === 'function';
    O.mine = loadRecent();
    const code = hashCode() || O.pending;
    O.pending = null;
    if (code && O.ready) openGame(code);
    else render();
  }

  /* ---------- chrome ---------- */
  document.querySelector('.tabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-mode]');
    if (!b || b.dataset.mode === S.mode) return;
    S.mode = b.dataset.mode;
    S.sel = null; S.view = null; S.hint = null; S.flip = false; S.promo = null;
    $('promo').hidden = true;
    if (S.mode === 'online' && O.code) setHash('game-' + O.code);
    else setHash('');
    render();
    if (S.mode === 'ai') aiMove();
  });

  $('flip').onclick = () => { S.flip = !S.flip; renderBoard(); renderBars(); };
  function renderSound() {
    $('sound').setAttribute('aria-label', S.sound ? 'Sound on' : 'Sound off');
    $('snd-wave').style.display = S.sound ? '' : 'none';
  }
  $('sound').onclick = () => { S.sound = !S.sound; if (S.sound) unlockAudio(); renderSound(); save(); };

  function goPly(p) {
    const n = G().history.length;
    p = Math.max(0, Math.min(n, p));
    S.view = p === n ? null : p;
    S.sel = null;
    render();
  }
  $('navFirst').onclick = () => goPly(0);
  $('navPrev').onclick = () => goPly(viewPly() - 1);
  $('navNext').onclick = () => goPly(viewPly() + 1);
  $('navLast').onclick = () => goPly(G().history.length);
  $('mlist').addEventListener('click', e => {
    const b = e.target.closest('button[data-ply]');
    if (b) goPly(+b.dataset.ply);
  });
  addEventListener('keydown', e => {
    if (e.target.closest && e.target.closest('input,textarea,select')) return;
    if (e.key === 'ArrowLeft') { goPly(viewPly() - 1); e.preventDefault(); }
    else if (e.key === 'ArrowRight') { goPly(viewPly() + 1); e.preventDefault(); }
    else if (e.key === 'Escape' && S.promo) { S.promo = null; $('promo').hidden = true; render(); }
  });

  $('overReview').onclick = () => { S.dismissed = S.overKey; renderOver(); };
  $('overMain').onclick = () => {
    if (S.mode === 'ai') aiNew();
    else if (S.mode === 'local') $('localNew').onclick();
    else if (mySeat()) rematch();
    else leaveGame();
  };

  /* ---------- persistence ---------- */
  function snapshot() {
    return {
      v: 1, mode: S.mode,
      ai: S.games.ai.history.map(h => h.uci), local: S.games.local.history.map(h => h.uci),
      aiLevel: S.aiLevel, aiSide: S.aiSide, aiPick: S.aiPick, autoFlip: S.autoFlip,
      sound: S.sound, ocolor: S.ocolor, code: O.code || O.pending,
    };
  }
  function save() { LS.set('state', snapshot()); }
  function restore(d) {
    if (!d || typeof d !== 'object') return;
    if (['online', 'ai', 'local'].includes(d.mode)) S.mode = d.mode;
    const replay = arr => {
      const g = new E.Game();
      if (Array.isArray(arr)) for (const u of arr) if (typeof u !== 'string' || !g.move(u)) break;
      return g;
    };
    S.games.ai = replay(d.ai);
    S.games.local = replay(d.local);
    if ([1, 2, 3].includes(d.aiLevel)) S.aiLevel = d.aiLevel;
    if (d.aiSide === 'w' || d.aiSide === 'b') S.aiSide = d.aiSide;
    if (['w', 'b', 'r'].includes(d.aiPick)) S.aiPick = d.aiPick;
    if (['w', 'b', 'r'].includes(d.ocolor)) S.ocolor = d.ocolor;
    S.autoFlip = !!d.autoFlip;
    S.sound = d.sound !== false;
    if (S.mode === 'online' && typeof d.code === 'string' && CODE_RE.test(d.code)) O.pending = d.code;
  }

  function start(data) {
    restore(data && Object.keys(data).length ? data : LS.get('state', null));
    const hc = hashCode();
    if (hc) { S.mode = 'online'; O.pending = hc; }
    renderSound();
    render();
    initOnline();
    if (S.mode === 'ai') aiMove();
  }

  start(null);
}
