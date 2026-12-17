// ================================================================
//  HEX — PewPlay
//  Original PewPlay game, revised: rhombus of hex cells, Red joins
//  the red edges, Blue joins the blue edges, no draws. Monte Carlo
//  computer (Easy/Normal/Hard) kept from the original, boards
//  7x7/9x9/11x11. vs Computer, 2 players on one device, and Online
//  with the common lobby. Turn-based with no move clock, so no
//  pewplay-net.js, no latency rule 4a and no lag-test: the host
//  arbitrates every move and broadcasts the authoritative board.
//  Zero-bar HUD: mode top-left, big Red/Blue stone scoreboard
//  top-centre, red fullscreen + pause/sound top-right (also in the
//  menu), mini ping bottom-left (online only, ping/pong messages).
//  Old save keys kept: hex:size, hex:level, hex:side, hex:played,
//  hex:wins, hex:win<sizeIdx><level>, hex:muted (JSON).
// ================================================================
(function () {
  'use strict';
  var GAME_ID = 'hex';
  var SIZES = [7, 9, 11];
  var LEVELS = [{ label: 'Easy', n: 600 }, { label: 'Normal', n: 4000 }, { label: 'Hard', n: 14000 }];
  var RED = 1, BLUE = 2;
  var LETTERS = 'ABCDEFGHIJK';
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function store(k, v) {
    try {
      if (v === undefined) {
        var raw = localStorage.getItem(GAME_ID + ':' + k);
        return raw === null ? null : JSON.parse(raw);
      }
      if (v === null) localStorage.removeItem(GAME_ID + ':' + k);
      else localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v));
    } catch (e) { return null; }
  }
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- sound (WebAudio, from code) ---------- */
  var muted = store('muted') === true;
  var AC = null;
  function audio() {
    if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(freq, dur, type, vol, slide) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
    g.gain.setValueAtTime(vol || 0.06, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol, freq) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var n = Math.max(1, (ac.sampleRate * dur) | 0);
    var buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var src = ac.createBufferSource(); src.buffer = buf;
    var f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 2200;
    var g = ac.createGain(); g.gain.value = vol || 0.06;
    src.connect(f); f.connect(g); g.connect(ac.destination); src.start();
  }
  function sClick() { tone(660, 0.07, 'triangle', 0.04); }
  function sStone(red) { tone(red ? 420 : 520, 0.06, 'triangle', 0.1); noise(0.04, 0.06, 2200); }
  function sBad() { tone(160, 0.07, 'square', 0.04); }
  function sWin() { [392, 523, 659, 784].forEach(function (f, i) { setTimeout(function () { tone(f, 0.2, 'triangle', 0.07); }, i * 110); }); }
  function sLose() { tone(330, 0.28, 'triangle', 0.06, 196); }

  /* ENGINE START — pure rules + Monte Carlo computer, no DOM (also used by tests) */
  var NBcache = {};
  function neighbors(n) {
    if (NBcache[n]) return NBcache[n];
    var NB = [];
    for (var i = 0; i < n * n; i++) {
      var r = (i / n) | 0, c = i % n, out = [];
      var dirs = [[-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0]];
      for (var k = 0; k < dirs.length; k++) {
        var rr = r + dirs[k][0], cc = c + dirs[k][1];
        if (rr >= 0 && cc >= 0 && rr < n && cc < n) out.push(rr * n + cc);
      }
      NB.push(out);
    }
    NBcache[n] = NB;
    return NB;
  }
  // Red connects row 0 with row n-1, Blue column 0 with column n-1
  function winner(b, n, who) {
    var nb = neighbors(n), seen = new Uint8Array(n * n), stack = [];
    for (var k = 0; k < n; k++) {
      var i = who === RED ? k : k * n;
      if (b[i] === who) { stack.push(i); seen[i] = 1; }
    }
    while (stack.length) {
      var cur = stack.pop();
      if (who === RED ? ((cur / n) | 0) === n - 1 : cur % n === n - 1) return true;
      for (var q = 0; q < nb[cur].length; q++) {
        var j = nb[cur][q];
        if (!seen[j] && b[j] === who) { seen[j] = 1; stack.push(j); }
      }
    }
    return false;
  }
  function winPath(b, n, who) {
    var nb = neighbors(n), prev = new Int32Array(n * n).fill(-2), q = [];
    for (var k = 0; k < n; k++) {
      var i = who === RED ? k : k * n;
      if (b[i] === who) { q.push(i); prev[i] = -1; }
    }
    for (var h = 0; h < q.length; h++) {
      var cur = q[h];
      if (who === RED ? ((cur / n) | 0) === n - 1 : cur % n === n - 1) {
        var p = [];
        for (var x = cur; x !== -1; x = prev[x]) p.push(x);
        return p;
      }
      for (var t = 0; t < nb[cur].length; t++) {
        var j = nb[cur][t];
        if (prev[j] === -2 && b[j] === who) { prev[j] = cur; q.push(j); }
      }
    }
    return [];
  }
  // Monte Carlo with "all moves as first" statistics, as the original:
  // random completions, every cell the mover took first-hand shares the result.
  function makeThink(board, n, me, total, movesPlayed, rand) {
    rand = rand || Math.random;
    var empt = [];
    for (var i = 0; i < n * n; i++) if (!board[i]) empt.push(i);
    var T = {
      board: board, n: n, me: me, empt: empt,
      wins: new Float64Array(n * n), plays: new Float64Array(n * n),
      done: 0, total: total, buf: new Uint8Array(n * n), rand: rand, forced: -1
    };
    if (movesPlayed < 2) { // opening: near the centre, no need to think
      var c = (n / 2) | 0;
      var opts = [c * n + c, (c - 1) * n + c + 1, (c + 1) * n + c - 1].filter(function (x) { return !board[x]; });
      if (opts.length) T.forced = opts[(rand() * opts.length) | 0];
    }
    return T;
  }
  function thinkStep(T, budgetMs) {
    var n = T.n, me = T.me, other = me === RED ? BLUE : RED;
    var t0 = performance.now(), E = T.empt, L = E.length, order = E.slice();
    while (T.done < T.total && performance.now() - t0 < budgetMs) {
      for (var k = 0; k < 40 && T.done < T.total; k++) {
        T.buf.set(T.board);
        for (var i = L - 1; i > 0; i--) {
          var j = (T.rand() * (i + 1)) | 0, tmp = order[i];
          order[i] = order[j]; order[j] = tmp;
        }
        for (var a = 0; a < L; a++) T.buf[order[a]] = a % 2 === 0 ? me : other;
        var iWin = winner(T.buf, n, me);
        for (var b2 = 0; b2 < L; b2 += 2) {
          var cell = order[b2];
          T.plays[cell]++;
          if (iWin) T.wins[cell]++;
        }
        T.done++;
      }
    }
    return T.done >= T.total;
  }
  function thinkPick(T) {
    if (T.forced >= 0) return T.forced;
    var me = T.me, other = me === RED ? BLUE : RED, b = T.board, n = T.n;
    // an immediate winning move, or the only block, comes first
    var who, i;
    var order = [me, other];
    for (var w = 0; w < 2; w++) {
      who = order[w];
      for (var e = 0; e < T.empt.length; e++) {
        i = T.empt[e];
        b[i] = who;
        var won = winner(b, n, who);
        b[i] = 0;
        if (won) return i;
      }
    }
    var best = T.empt[0], bv = -1;
    for (var e2 = 0; e2 < T.empt.length; e2++) {
      i = T.empt[e2];
      var v = T.wins[i] / (T.plays[i] || 1);
      if (v > bv) { bv = v; best = i; }
    }
    return best;
  }
  function thinkRate(T, i) { return T.plays[i] ? T.wins[i] / T.plays[i] : 0; }
  /* ENGINE END */

  function $(id) { return document.getElementById(id); }
  var startEl = $('start'), stageEl = $('stage'), hudEl = $('hud-mode'), boardEl = $('board');
  var scoreEl = $('scoreboard'), pingEl = $('ping'), pingMs = $('ping-ms'), btnFs = $('btn-fullscreen');
  var boardWrap = $('board-wrap'), boardBg = $('board-bg');
  var resultEl = $('result'), recordEl = $('record'), overlayEl = $('overlay');
  var hudTurn = $('hud-turn'), hudModeName = $('hud-mode-name'), hudModeSub = $('hud-mode-sub');
  var sbRed = $('sb-count-red'), sbBlue = $('sb-count-blue');
  var undoBtn = $('btn-undo'), hintBtn = $('btn-hint'), resignBtn = $('btn-resign');
  var continueBtn = $('btn-continue'), thinkbar = $('thinkbar'), thinkfill = $('thinkfill');

  var sizeIdx = clamp(store('size') === null ? 1 : store('size'), 0, 2);
  var level = clamp(store('level') === null ? 1 : store('level'), 0, 2);
  var sideChoice = clamp(store('side') === null ? 0 : store('side'), 0, 2);

  var mode = 'cpu';           // cpu | duo | online
  var playing = false, paused = false, panelOpen = false;
  var S = null;               // authoritative state (local modes + online host)
  var G = null;               // guest snapshot view
  var history = [];
  var humanColor = RED;       // vs Computer
  var mySlot = 0, redSlot = 0; // online: slot 0 host, 1 guest; redSlot plays Red
  var room = null, stateSeq = 0, appliedSeq = 0, localLock = false;
  var againMe = false, againPeer = false;
  var timers = [], counted = false, hintAt = -1, resignArmed = false;
  var thinkJob = null;        // {T, kind: 'cpu'|'hint', delay}
  var lastPeerSeen = 0, lastPeerBeat = 0, beatTimer = 0, waitingShown = false, hiddenSince = 0;
  var pingRtt = null, pingTimer = 0;
  var primaryFn = null, secondaryFn = null;
  var cells = [], builtN = 0, portrait = false;

  function after(sec, fn) { timers.push({ t: sec, fn: fn }); }
  function coord(n, i) { return LETTERS[i % n] + (((i / n) | 0) + 1); }
  function colorName(c) { return c === RED ? 'Red' : 'Blue'; }
  function mark(c) { return c === RED ? '●' : '■'; }
  function myColor() {
    if (mode === 'cpu') return humanColor;
    if (mode === 'online') return mySlot === redSlot ? RED : BLUE;
    return 0;
  }
  function view() { return mode === 'online' && room && !room.isHost ? G : S; }
  function myTurn() {
    var v = view();
    if (!v || v.over || !playing) return false;
    if (mode === 'duo') return true;
    return v.turn === myColor();
  }
  function isCpuTurn() { return mode === 'cpu' && S && !S.over && S.turn !== humanColor; }

  function newState(n) {
    return {
      n: n, board: new Array(n * n).fill(0), turn: RED, last: -1,
      over: false, winner: 0, path: null, resigned: 0, moves: 0
    };
  }

  /* ---------- core actions (authoritative side) ---------- */
  function applyMove(i) {
    if (!S || S.over || i < 0 || i >= S.n * S.n || S.board[i]) return false;
    history.push(JSON.parse(JSON.stringify(S)));
    var mover = S.turn;
    S.board[i] = mover; S.last = i; S.moves++;
    hintAt = -1; resignArmed = false; thinkJob = null;
    sStone(mover === RED);
    if (winner(S.board, S.n, mover)) {
      S.over = true; S.winner = mover; S.path = winPath(S.board, S.n, mover);
      saveContinue();
      if (mode === 'online') broadcast();
      render();
      resultEl.textContent = colorName(mover) + ' ' + mark(mover) + ' connects the ' +
        colorName(mover).toLowerCase() + ' edges at ' + coord(S.n, i) + '!';
      countResult();
      after(reduced ? 0.4 : 1.4, gameOverPanel);
      return true;
    }
    S.turn = mover === RED ? BLUE : RED;
    saveContinue();
    if (mode === 'online') broadcast();
    render();
    resultEl.textContent = colorName(mover) + ' ' + mark(mover) + ' plays ' + coord(S.n, i) + '. ' +
      (mode === 'duo' ? colorName(S.turn) + ' to play.'
        : mode === 'cpu' ? (S.turn === humanColor ? 'Your move.' : 'Computer is thinking…')
        : S.turn === myColor() ? 'Your move.' : 'Waiting for your rival…');
    maybeCpu();
    return true;
  }
  function applyResign(c) {
    if (!S || S.over) return false;
    S.over = true; S.resigned = c; S.winner = c === RED ? BLUE : RED;
    hintAt = -1; thinkJob = null;
    saveContinue();
    if (mode === 'online') broadcast();
    render();
    resultEl.textContent = colorName(c) + ' resigns. ' + colorName(S.winner) + ' wins.';
    countResult();
    after(reduced ? 0.4 : 1.0, gameOverPanel);
    return true;
  }
  function countResult() {
    if (counted || mode !== 'cpu' || !S || !S.over) return;
    counted = true;
    if (S.winner === humanColor) {
      store('wins', (store('wins') || 0) + 1);
      store('win' + sizeIdx + level, 1);
      sWin();
    } else sLose();
  }
  function maybeCpu() {
    if (!isCpuTurn() || thinkJob) return;
    var total = Math.round(LEVELS[level].n * (S.n * S.n) / 81);
    thinkJob = { T: makeThink(S.board.slice(), S.n, S.turn, total, S.moves), kind: 'cpu', delay: 0.35 };
    render();
  }

  /* ---------- continue save (local modes only) ---------- */
  function saveContinue() {
    if (mode === 'online' || !S) return;
    if (S.over) { store('save', null); updateContinue(); return; }
    store('save', { mode: mode, level: level, sizeIdx: sizeIdx, humanColor: humanColor, S: S, history: history.slice(-200) });
  }
  function updateContinue() {
    var sv = store('save');
    var ok = sv && sv.S && !sv.S.over && (sv.mode === 'cpu' || sv.mode === 'duo');
    continueBtn.classList.toggle('hidden', !ok);
    if (ok) continueBtn.textContent = 'Continue ' + sv.S.n + '×' + sv.S.n + ' game · move ' + (sv.S.moves + 1);
  }

  /* ---------- board geometry (transposed in portrait) ---------- */
  var R = 50, W = Math.sqrt(3) * R, MARG = 64;
  function geom(n) {
    var totalW = W * (n + (n - 1) / 2), totalH = 1.5 * R * (n - 1) + 2 * R;
    return { totalW: totalW, totalH: totalH, vbW: totalW + 2 * MARG, vbH: totalH + 2 * MARG };
  }
  function center(n, i) {
    var r = (i / n) | 0, c = i % n;
    var x = MARG + W / 2 + (c + r / 2) * W;
    var y = MARG + R + r * 1.5 * R;
    return portrait ? { x: y, y: x } : { x: x, y: y };
  }
  function layout() {
    var v = view();
    if (!v) return;
    portrait = window.innerHeight > window.innerWidth;
    var g = geom(v.n);
    var vbW = portrait ? g.vbH : g.vbW, vbH = portrait ? g.vbW : g.vbH;
    boardWrap.style.setProperty('--ar', String(vbW / vbH));
    boardWrap.classList.toggle('portrait', portrait);
    boardEl.classList.toggle('portrait', portrait);
    // wooden rhombus with coloured edges, drawn as SVG under the cells
    var tl = center(v.n, 0), tr = center(v.n, v.n - 1);
    var bl = center(v.n, (v.n - 1) * v.n), br = center(v.n, v.n * v.n - 1);
    function off(p, dx, dy) { return portrait ? { x: p.x + dy, y: p.y + dx } : { x: p.x + dx, y: p.y + dy }; }
    var P = [off(tl, -MARG * 0.72, -MARG * 0.9), off(tr, MARG * 1.05, -MARG * 0.9),
             off(br, MARG * 0.72, MARG * 0.9), off(bl, -MARG * 1.05, MARG * 0.9)];
    var k = R * 1.02;
    function line(a, b, col, dash) {
      return '<line x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y +
        '" stroke="' + col + '" stroke-width="' + (R * 0.52) + '" stroke-linecap="round"' +
        (dash ? ' stroke-dasharray="' + (R * 0.62) + ' ' + (R * 0.4) + '"' : '') + '/>';
    }
    boardBg.setAttribute('viewBox', '0 0 ' + vbW + ' ' + vbH);
    boardBg.innerHTML =
      '<polygon points="' + P.map(function (p) { return p.x + ',' + p.y; }).join(' ') +
      '" fill="#d9a45f" stroke="rgba(90,52,16,.65)" stroke-width="3"/>' +
      '<polygon points="' + P.map(function (p) { return p.x + ',' + p.y; }).join(' ') +
      '" fill="none" stroke="rgba(255,230,190,.16)" stroke-width="10"/>' +
      line(off(tl, -k * 0.3, -k), off(tr, k * 0.6, -k), '#c8332a', false) +
      line(off(bl, -k * 0.6, k), off(br, k * 0.3, k), '#c8332a', false) +
      line(off(tl, -k * 0.8, -k * 0.34), off(bl, -k * 0.88, k * 0.34), '#2a62c8', true) +
      line(off(tr, k * 0.88, -k * 0.34), off(br, k * 0.8, k * 0.34), '#2a62c8', true);
    var bw = (portrait ? 2 * R : W) * 0.97 / vbW * 100;
    var bh = (portrait ? W : 2 * R) * 0.97 / vbH * 100;
    for (var i = 0; i < cells.length; i++) {
      var p = center(v.n, i);
      cells[i].style.left = (p.x / vbW * 100 - bw / 2) + '%';
      cells[i].style.top = (p.y / vbH * 100 - bh / 2) + '%';
      cells[i].style.width = bw + '%';
      cells[i].style.height = bh + '%';
    }
  }
  window.addEventListener('resize', function () { if (playing) layout(); });

  /* ---------- rendering ---------- */
  function buildBoard(n) {
    if (builtN === n && cells.length === n * n) return;
    builtN = n; cells = [];
    boardEl.innerHTML = '';
    for (var i = 0; i < n * n; i++) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'cell empty'; b.dataset.i = i;
      var gh = document.createElement('span'); gh.className = 'ghost'; b.appendChild(gh);
      b.addEventListener('click', (function (idx, btn) {
        return function () { btn.blur(); humanMove(idx); };
      })(i, b));
      boardEl.appendChild(b);
      cells.push(b);
    }
  }
  function render() {
    var v = view();
    if (!v) return;
    buildBoard(v.n);
    layout();
    boardEl.className = (portrait ? 'portrait ' : '') + (v.turn === RED ? 'turn-red' : 'turn-blue');
    var pathSet = {};
    if (v.path) v.path.forEach(function (i) { pathSet[i] = 1; });
    for (var i = 0; i < v.n * v.n; i++) {
      var b = cells[i], c = v.board[i];
      var cls = 'cell ' + (c === RED ? 'red' : c === BLUE ? 'blue' : 'empty');
      if (i === v.last) cls += ' last';
      if (pathSet[i]) cls += ' path';
      if (b.classList.contains('pop')) cls += ' pop';
      b.className = cls;
      var stone = b.querySelector('.stone');
      if (c && !stone) {
        stone = document.createElement('span'); stone.className = 'stone'; b.appendChild(stone);
        if (i === v.last && !reduced) {
          b.classList.add('pop');
          (function (btn) { setTimeout(function () { btn.classList.remove('pop'); }, 300); })(b);
        }
      } else if (!c && stone) stone.remove();
      var hm = b.querySelector('.hintmark');
      if (i === hintAt) {
        if (!hm) { hm = document.createElement('span'); hm.className = 'hintmark'; hm.textContent = '★'; b.appendChild(hm); }
      } else if (hm) hm.remove();
      b.setAttribute('aria-label', coord(v.n, i) + ', ' +
        (c ? colorName(c).toLowerCase() + ' stone' : 'empty') +
        (i === v.last ? ', last move' : '') + (pathSet[i] ? ', winning chain' : ''));
    }
    var mine = myTurn();
    hudTurn.textContent = v.over
      ? colorName(v.winner) + ' ' + mark(v.winner) + ' wins'
      : mode === 'duo' ? colorName(v.turn) + ' ' + mark(v.turn) + ' to play'
      : mine ? 'Your turn · ' + colorName(v.turn) + ' ' + mark(v.turn)
      : mode === 'cpu' ? 'Computer · ' + colorName(v.turn) + ' ' + mark(v.turn)
      : 'Rival · ' + colorName(v.turn) + ' ' + mark(v.turn);
    scoreEl.className = 'turn-' + ((v.over ? v.winner : v.turn) === RED ? 'red' : 'blue');
    var reds = 0, blues = 0;
    v.board.forEach(function (x) { if (x === RED) reds++; else if (x === BLUE) blues++; });
    sbRed.textContent = reds; sbBlue.textContent = blues;
    hudModeName.textContent = mode === 'cpu' ? 'vs Computer' : mode === 'duo' ? '2 players' : 'Online';
    hudModeSub.textContent = v.n + '×' + v.n + (mode === 'cpu' ? ' · CPU ' + LEVELS[level].label
      : mode === 'duo' ? ' · one device' : ' · you are ' + colorName(myColor()) + ' ' + mark(myColor()));
    var canAct = playing && !v.over && mine && !localLock;
    undoBtn.disabled = !(playing && !v.over && mode !== 'online' && history.length && (mode === 'duo' || mine));
    undoBtn.classList.toggle('hidden', mode === 'online');
    hintBtn.disabled = !(canAct && mode !== 'online' && !thinkJob);
    hintBtn.classList.toggle('hidden', mode === 'online');
    resignBtn.disabled = !(playing && !v.over && (mode === 'duo' || mode === 'online' || mine));
    resignBtn.textContent = resignArmed ? 'Tap again to resign' : 'Resign';
    resignBtn.classList.toggle('armed', resignArmed);
    thinkbar.classList.toggle('hidden', !thinkJob);
    if (thinkJob) thinkfill.style.width = Math.round(100 * thinkJob.T.done / thinkJob.T.total) + '%';
  }

  /* ---------- mini ping, bottom-left, online only ---------- */
  function updatePing() {
    var show = playing && mode === 'online' && pingRtt != null;
    pingEl.classList.toggle('hidden', !show);
    if (show) {
      var ms = Math.round(pingRtt);
      pingMs.textContent = ms + ' ms';
      pingEl.className = ms <= 150 ? '' : ms <= 400 ? 'warn' : 'bad';
    }
  }
  function pingSend(m) { if (room && !room.sendDirect(m, { reliable: true })) room.send(m.k, m); }
  function pingReceive(m) {
    if (!m || (m.k !== 'ping' && m.k !== 'pong')) return false;
    if (m.k === 'ping') { pingSend({ k: 'pong', t: m.t }); return true; }
    if (m.t) { var r = performance.now() - m.t; pingRtt = pingRtt == null ? r : pingRtt + (r - pingRtt) * 0.4; updatePing(); }
    return true;
  }

  /* ---------- human input ---------- */
  function sendIntent(m) {
    if (!room) return;
    localLock = true; render();
    if (!room.sendDirect(m, { reliable: true })) room.send(m.k, m);
  }
  function humanMove(i) {
    if (!playing || paused || panelOpen) return;
    var v = view();
    if (!v || v.over || !myTurn() || localLock) return;
    if (v.board[i]) {
      resultEl.textContent = coord(v.n, i) + ' is taken — pick an empty cell.';
      sBad(); return;
    }
    if (mode === 'online' && room && !room.isHost) { sendIntent({ k: 'move', i: i }); return; }
    applyMove(i);
  }
  function humanResign() {
    var v = view();
    if (!playing || paused || panelOpen || !v || v.over) return;
    if (!resignArmed) {
      resignArmed = true; render();
      resultEl.textContent = 'Tap Resign again to give up this game.';
      after(3.5, function () { resignArmed = false; render(); });
      return;
    }
    resignArmed = false;
    var c = mode === 'duo' ? v.turn : myColor();
    if (mode === 'online' && room && !room.isHost) { sendIntent({ k: 'resign' }); return; }
    applyResign(c);
  }
  function humanUndo() {
    if (mode === 'online' || !S || S.over || !history.length || paused || panelOpen) return;
    if (mode === 'cpu' && !myTurn()) return;
    thinkJob = null;
    var back = mode === 'duo' ? 1 : Math.min(2, history.length);
    for (var k = 0; k < back; k++) S = history.pop();
    hintAt = -1; resignArmed = false;
    saveContinue(); render();
    resultEl.textContent = 'Undone. ' + colorName(S.turn) + ' to play.';
    sClick();
  }
  function humanHint() {
    if (!S || S.over || !myTurn() || mode === 'online' || thinkJob) return;
    var total = Math.round(2500 * (S.n * S.n) / 81);
    thinkJob = { T: makeThink(S.board.slice(), S.n, S.turn, total, S.moves), kind: 'hint', delay: 0 };
    resultEl.textContent = 'Thinking about a hint…';
    render();
  }
  undoBtn.addEventListener('click', function (e) { e.currentTarget.blur(); humanUndo(); });
  hintBtn.addEventListener('click', function (e) { e.currentTarget.blur(); humanHint(); });
  resignBtn.addEventListener('click', function (e) { e.currentTarget.blur(); humanResign(); });

  document.addEventListener('keydown', function (e) {
    if (!playing) return;
    var v = view();
    if (e.code === 'Escape' && fsElement()) return; // Esc exits fullscreen, no pause
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (panelOpen) { if (mode !== 'online') hidePanel(); }
      else pauseGame();
      return;
    }
    if (panelOpen || paused) return;
    if (e.code === 'KeyZ') { humanUndo(); return; }
    if (e.code === 'KeyH') { humanHint(); return; }
    if (!v) return;
    var cur = cells.indexOf(document.activeElement);
    var d = portrait
      ? { ArrowLeft: -v.n, ArrowRight: v.n, ArrowUp: -1, ArrowDown: 1 }[e.code]
      : { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -v.n, ArrowDown: v.n }[e.code];
    if (d !== undefined) {
      e.preventDefault();
      if (cur < 0) cur = v.last >= 0 ? v.last : ((v.n * v.n / 2) | 0);
      else {
        var nx = cur + d;
        var sameRow = ((nx / v.n) | 0) === ((cur / v.n) | 0);
        if (nx >= 0 && nx < v.n * v.n && (Math.abs(d) !== 1 || sameRow)) cur = nx;
      }
      if (cells[cur]) cells[cur].focus();
    }
  });

  /* ---------- panels / screens ---------- */
  function showPanel(eyebrow, title, text, primary, pf, secondary, sf) {
    $('ov-title').textContent = eyebrow;
    $('ov-name').textContent = title;
    $('ov-text').textContent = text;
    var p = $('ov-primary'), s = $('ov-secondary');
    p.textContent = primary; s.textContent = secondary;
    primaryFn = pf; secondaryFn = sf;
    /* pp-sec-dup: niente secondo pulsante uguale al primo */
    document.getElementById('ov-secondary').style.display = (!secondary || secondary === primary) ? 'none' : '';
    overlayEl.classList.remove('hidden');
    panelOpen = true;
    p.focus({ preventScroll: true });
  }
  function hidePanel() { overlayEl.classList.add('hidden'); panelOpen = false; paused = false; }
  $('ov-primary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (primaryFn) primaryFn(); });
  $('ov-secondary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (secondaryFn) secondaryFn(); });

  function gameOverPanel() {
    var v = view();
    if (!v || !v.over) return;
    var title, text;
    if (v.resigned) {
      title = mode === 'duo' ? colorName(v.winner) + ' wins'
        : v.winner === myColor() ? 'You win' : mode === 'cpu' ? 'The computer wins' : 'Rival wins';
      text = colorName(v.resigned) + ' resigned after ' + v.moves + ' stones.';
    } else {
      title = mode === 'duo' ? colorName(v.winner) + ' connected!'
        : v.winner === myColor() ? 'Connected! You win'
        : mode === 'cpu' ? 'The computer connected first' : 'Rival connected first';
      text = 'The golden chain joins the two ' + colorName(v.winner).toLowerCase() +
        ' edges in ' + v.moves + ' stones. In Hex someone always connects — there are no draws.';
    }
    showPanel('Game over', title, text,
      mode === 'online' ? 'Rematch' : 'Play again',
      mode === 'online' ? requestRematch : function () { startLocal(mode); },
      'Main menu', openMenu);
  }
  function pauseGame() {
    if (!playing || panelOpen) return;
    var v = view();
    if (!v || v.over) return;
    if (mode === 'online') {
      showPanel('Paused', 'Hex', 'Online games keep going — your rival can still play.',
        'Resume', hidePanel, 'Leave game', openMenu);
    } else {
      paused = true;
      showPanel('Paused', 'Hex',
        v.n + '×' + v.n + ' · ' + v.moves + ' stones · ' + colorName(v.turn) + ' to play.',
        'Resume', hidePanel, 'Main menu', openMenu);
    }
  }
  function showStage() {
    startEl.classList.add('hidden');
    stageEl.classList.remove('hidden');
    hudEl.classList.remove('hidden'); scoreEl.classList.remove('hidden');
    hidePanel(); updatePing();
  }
  function startLocal(m) {
    leaveOnline();
    mode = m; playing = true; paused = false; counted = false; timers = [];
    hintAt = -1; resignArmed = false; history = []; thinkJob = null;
    var played = store('played') || 0;
    if (m === 'cpu') humanColor = sideChoice === 0 ? RED : sideChoice === 1 ? BLUE : (played % 2 === 0 ? RED : BLUE);
    store('played', played + 1);
    store('opp', m === 'duo' ? 1 : 0);
    S = newState(SIZES[sizeIdx]);
    showStage();
    saveContinue(); render();
    resultEl.textContent = m === 'duo'
      ? 'Red ● plays first and joins the red edges. Tap a cell.'
      : humanColor === RED ? 'You are Red ● and play first — join the red edges.'
      : 'You are Blue ■ — join the blue edges. The computer opens.';
    maybeCpu();
  }
  function continueGame() {
    var sv = store('save');
    if (!sv || !sv.S) return;
    leaveOnline();
    mode = sv.mode; level = sv.level; sizeIdx = sv.sizeIdx; humanColor = sv.humanColor;
    S = sv.S; history = sv.history || [];
    playing = true; paused = false; counted = false; timers = [];
    hintAt = -1; resignArmed = false; thinkJob = null;
    syncSegs();
    showStage(); render();
    resultEl.textContent = 'Welcome back. ' + colorName(S.turn) + ' to play.';
    maybeCpu();
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false; timers = []; thinkJob = null;
    hidePanel();
    stageEl.classList.add('hidden'); hudEl.classList.add('hidden'); scoreEl.classList.add('hidden'); updatePing();
    startEl.classList.remove('hidden');
    updateRecord(); updateContinue();
  }
  function updateRecord() {
    var wins = store('wins') || 0, played = store('played') || 0;
    recordEl.textContent = played
      ? 'Vs Computer wins: ' + wins + ' · games started: ' + played : '';
  }

  /* ---------- online: host arbitrates (turn-based) ---------- */
  function snapshot() {
    return {
      seq: ++stateSeq, n: S.n, board: S.board, turn: S.turn, last: S.last,
      over: S.over, winner: S.winner, path: S.path, resigned: S.resigned,
      moves: S.moves, redSlot: redSlot
    };
  }
  function broadcast() { if (room) room.replaceState(snapshot()); }
  function hostReceive(m) {
    if (!room || !room.isHost || !S) return;
    var gc = redSlot === 1 ? RED : BLUE; // guest slot is 1
    if (m.k === 'again') { againPeer = true; checkRematch(); return; }
    if (S.over) return;
    if (m.k === 'resign') { applyResign(gc); return; }
    if (S.turn !== gc) return; // out of turn
    if (m.k === 'move' && typeof m.i === 'number') applyMove(m.i | 0);
  }
  function applySnapshot(snap) {
    if (!snap || snap.seq <= appliedSeq) return;
    if (room && room.isHost) { appliedSeq = snap.seq; return; }
    var wasOver = G && G.over;
    var prevMoves = G ? G.moves : 0;
    appliedSeq = snap.seq; G = snap; redSlot = snap.redSlot;
    localLock = false; hintAt = -1;
    if (!snap.over) { againMe = false; againPeer = false; if (panelOpen) hidePanel(); }
    render();
    if (snap.moves > prevMoves && !snap.over) {
      sStone(snap.board[snap.last] === RED);
      resultEl.textContent = 'Rival plays ' + coord(snap.n, snap.last) + '. Your turn.';
    }
    if (snap.over && !wasOver) {
      resultEl.textContent = snap.resigned
        ? colorName(snap.resigned) + ' resigns. ' + colorName(snap.winner) + ' wins.'
        : colorName(snap.winner) + ' ' + mark(snap.winner) + ' connects the ' +
          colorName(snap.winner).toLowerCase() + ' edges!';
      if (snap.winner === myColor()) sWin(); else sLose();
      after(reduced ? 0.4 : 1.4, gameOverPanel);
    }
  }
  function requestRematch() {
    againMe = true;
    if (room) {
      if (!room.sendDirect({ k: 'again' }, { reliable: true })) room.send('again', { k: 'again' });
    }
    showPanel('Game over', 'Rematch?', 'Waiting for your rival to accept the rematch… Colours swap.',
      'Waiting…', function () {}, 'Leave game', openMenu);
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    hidePanel(); counted = false; timers = []; history = []; thinkJob = null;
    redSlot = 1 - redSlot;
    S = newState(S.n);
    broadcast(); render();
    resultEl.textContent = redSlot === 0
      ? 'New game — you are Red ● and play first.'
      : 'New game — you are Blue ■, your rival opens.';
  }
  function startOnline(r) {
    room = r; mode = 'online'; mySlot = r.isHost ? 0 : 1;
    playing = true; paused = false; counted = false; timers = []; history = [];
    hintAt = -1; resignArmed = false; localLock = false; thinkJob = null;
    againMe = false; againPeer = false;
    stateSeq = 0; appliedSeq = 0; G = null; waitingShown = false;
    redSlot = 0; // host is Red in game one
    lastPeerSeen = performance.now(); lastPeerBeat = 0; beatTimer = 0;
    store('played', (store('played') || 0) + 1);
    hudModeName.textContent = 'Online';
    hudModeSub.textContent = 'you are ' + colorName(myColor()) + ' ' + mark(myColor());
    showStage();
    if (r.isHost) {
      S = newState(SIZES[sizeIdx]);
      broadcast(); render();
      resultEl.textContent = 'You are Red ● and play first — join the red edges.';
    } else {
      S = null;
      resultEl.textContent = 'You are Blue ■ — join the blue edges. Waiting for the board…';
    }
    r.on('state', function (s) { lastPeerSeen = performance.now(); if (s) applySnapshot(s); });
    function onMsg(m) {
      if (!m || m.mine) return;
      lastPeerSeen = performance.now();
      var d = m.d || m;
      if (!d.k && m.type) d = { k: m.type, i: d.i, t: d.t };
      if (pingReceive(d)) return;
      hostReceive(d);
    }
    r.on('event', onMsg);
    r.on('direct-message', onMsg);
    r.on('players-data', function (all) {
      Object.keys(all || {}).forEach(function (uid) {
        if (uid !== r.uid && all[uid] && all[uid].t && all[uid].t !== lastPeerBeat) {
          lastPeerBeat = all[uid].t; lastPeerSeen = performance.now();
        }
      });
    });
    r.on('player-left', function () { leftAlone('Your rival left the game.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The game was closed.'); });
  }
  function leftAlone(text) {
    if (!playing || mode !== 'online') return;
    showPanel('Online', 'Game over', text, 'Main menu', openMenu, 'Main menu', openMenu);
  }
  function leaveOnline() {
    pingRtt = null; updatePing();
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- start screen wiring ---------- */
  function segGroup(selector, attr, apply) {
    document.querySelectorAll(selector).forEach(function (b) {
      b.addEventListener('click', function () {
        apply(+b.dataset[attr]); sClick(); syncSegs(); b.blur();
      });
    });
  }
  function syncSegs() {
    document.querySelectorAll('.seg-btn.size').forEach(function (b) {
      var on = +b.dataset.size === sizeIdx;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
    document.querySelectorAll('.seg-btn.lvl').forEach(function (b) {
      var on = +b.dataset.level === level;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
    document.querySelectorAll('.seg-btn.col').forEach(function (b) {
      var on = +b.dataset.color === sideChoice;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
  }
  segGroup('.seg-btn.size', 'size', function (v) { sizeIdx = v; store('size', v); });
  segGroup('.seg-btn.lvl', 'level', function (v) { level = v; store('level', v); });
  segGroup('.seg-btn.col', 'color', function (v) { sideChoice = v; store('side', v); });
  $('btn-cpu').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('cpu'); });
  $('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('duo'); });
  continueBtn.addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); continueGame(); });
  $('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Hex', onReady: startOnline, onCancel: openMenu });
  });
  $('btn-pause').addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  /* fullscreen: red button in-game and in the menu; hidden on iPhone
     Safari (no element fullscreen) and if a request is refused. */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur();
    try {
      var el = document.documentElement, pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  var soundBtn = $('btn-sound');
  function syncSound() {
    soundBtn.setAttribute('aria-pressed', String(!muted));
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  soundBtn.addEventListener('click', function (e) {
    e.currentTarget.blur(); muted = !muted; store('muted', muted); syncSound();
    if (!muted) sClick();
  });
  syncSegs(); syncSound(); updateRecord(); updateContinue();

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenSince = performance.now();
      if (playing && mode !== 'online' && !panelOpen) pauseGame();
    } else hiddenSince = 0;
  });
  window.addEventListener('pagehide', leaveOnline);

  /* ---------- main loop: timers, Monte Carlo thinking, heartbeat ---------- */
  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing && (!paused || mode === 'online')) {
      for (var i = timers.length - 1; i >= 0; i--) {
        timers[i].t -= dt;
        if (timers[i].t <= 0) { var fn = timers[i].fn; timers.splice(i, 1); fn(); }
      }
      if (thinkJob && !panelOpen) {
        thinkJob.delay -= dt;
        var done = thinkStep(thinkJob.T, 12);
        thinkfill.style.width = Math.round(100 * thinkJob.T.done / thinkJob.T.total) + '%';
        if (done && thinkJob.delay <= 0) {
          var job = thinkJob; thinkJob = null;
          if (job.kind === 'cpu') {
            if (isCpuTurn()) applyMove(thinkPick(job.T));
          } else if (S && !S.over && myTurn()) {
            var pick = thinkPick(job.T);
            hintAt = pick; render();
            resultEl.textContent = 'Hint: try ' + coord(S.n, pick) + ' ★ — it won about ' +
              Math.round(100 * thinkRate(job.T, pick)) + '% of simulated games.';
            sClick();
          }
          render();
        }
      }
    }
    if (mode === 'online' && room && playing) {
      pingTimer -= dt;
      if (pingTimer <= 0) { pingTimer = 2; pingSend({ k: 'ping', t: performance.now() }); }
      beatTimer -= dt;
      if (beatTimer <= 0) { beatTimer = 2; try { room.setMine({ t: Date.now() }); } catch (e) {} }
      var v = view();
      var silent = (now - lastPeerSeen) / 1000;
      if (silent > 30 && v && !v.over) { leftAlone('Your rival lost the connection or closed the game.'); lastPeerSeen = now; }
      else if (silent > 9 && !panelOpen && v && !v.over && !waitingShown) {
        waitingShown = true;
        showPanel('Online', 'Waiting…', 'Waiting for your rival…', 'Keep waiting', hidePanel, 'Leave game', openMenu);
      }
      if (silent <= 9) waitingShown = false;
      if (hiddenSince && now - hiddenSince > 15000) openMenu();
    }
  }
  requestAnimationFrame(frame);
})();
