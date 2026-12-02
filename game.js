// ================================================================
//  HEX — PewPlay
//  @bg #2a1d14
//  @accent #e0533d
//  @files art.js
//  Il gioco di connessione Hex su un rombo di celle esagonali: il
//  rosso collega l'alto con il basso, il blu la sinistra con la destra.
//  Non esistono pareggi. La CPU ragiona con migliaia di partite casuali
//  simulate (Monte Carlo), suddivise fra i fotogrammi.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp, rand } = PP;
  const A = PP.art;
  const GAME_ID = 'hex';
  const SIZES = [7, 9, 11];
  const LEVELS = [{ label: 'Easy', n: 600 }, { label: 'Normal', n: 4000 }, { label: 'Hard', n: 14000 }];
  const RED = 1, BLUE = 2;

  let sizeIdx = 1, level = 1, side = 0, swapRule = false, frozen = false;
  let G = null, geo = {};

  function newGame() {
    const n = SIZES[sizeIdx];
    G = { n, b: new Uint8Array(n * n), turn: RED, me: side === 0 ? RED : BLUE, moves: [], over: false, win: null, path: null, think: null, hover: -1, last: -1 };
  }
  function prep() { newGame(); }
  function start() { prep(); store.set('played', store.get('played', 0) + 1); }
  const NB = (n, i) => { const r = Math.floor(i / n), c = i % n, out = []; for (const [dr, dc] of [[-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0]]) { const rr = r + dr, cc = c + dc; if (rr >= 0 && cc >= 0 && rr < n && cc < n) out.push(rr * n + cc); } return out; };
  let nbCache = {};
  const nbs = n => nbCache[n] || (nbCache[n] = Array.from({ length: n * n }, (_, i) => NB(n, i)));
  // vincitore: il rosso collega la riga 0 con la riga n-1, il blu la colonna 0 con la n-1
  function winner(b, n, who) {
    const nb = nbs(n), seen = new Uint8Array(n * n), stack = [];
    for (let k = 0; k < n; k++) { const i = who === RED ? k : k * n; if (b[i] === who) { stack.push(i); seen[i] = 1; } }
    while (stack.length) { const i = stack.pop(); if (who === RED ? Math.floor(i / n) === n - 1 : i % n === n - 1) return true; for (const j of nb[i]) if (!seen[j] && b[j] === who) { seen[j] = 1; stack.push(j); } }
    return false;
  }
  function winPath(b, n, who) {
    // percorso più corto tra le pedine vincenti, per evidenziarlo
    const nb = nbs(n), prev = new Int32Array(n * n).fill(-2), q = [];
    for (let k = 0; k < n; k++) { const i = who === RED ? k : k * n; if (b[i] === who) { q.push(i); prev[i] = -1; } }
    for (let h = 0; h < q.length; h++) { const i = q[h]; if (who === RED ? Math.floor(i / n) === n - 1 : i % n === n - 1) { const p = []; for (let x = i; x !== -1; x = prev[x]) p.push(x); return p; } for (const j of nb[i]) if (prev[j] === -2 && b[j] === who) { prev[j] = i; q.push(j); } }
    return [];
  }
  function play(i) {
    if (G.over || G.b[i]) return false;
    G.b[i] = G.turn; G.moves.push(i); G.last = i;
    sfx.tone(G.turn === RED ? 420 : 520, 0.06, 'triangle', 0.1); sfx.noise(0.04, 0.06, 2200);
    if (winner(G.b, G.n, G.turn)) { G.over = true; G.win = G.turn; G.path = winPath(G.b, G.n, G.turn); setTimeout0(); return true; }
    G.turn = G.turn === RED ? BLUE : RED; G.think = null;
    return true;
  }
  function setTimeout0() { G.endT = 1.4; }
  function finish() {
    const won = G.win === G.me;
    if (won) { store.set('wins', store.get('wins', 0) + 1); store.set(`win${sizeIdx}${level}`, 1); }
    won ? sfx.win() : sfx.lose();
    PP.game.overDelay = 200;
    PP.result({ title: won ? 'Connected! You win' : 'The CPU connected first', score: G.moves.length, label: 'stones played', record: false, stats: [{ label: 'Board', value: `${G.n}×${G.n}` }, { label: 'CPU', value: LEVELS[level].label }] });
  }

  // ── CPU: Monte Carlo con statistiche "tutte le mosse come prima" ──
  function startThink() {
    const n = G.n, empt = []; for (let i = 0; i < n * n; i++) if (!G.b[i]) empt.push(i);
    G.think = { wins: new Float64Array(n * n), plays: new Float64Array(n * n), done: 0, total: LEVELS[level].n * (n * n) / 81, empt, buf: new Uint8Array(n * n) };
    // prima mossa: vicino al centro, per non perdere tempo
    if (G.moves.length < 2) { const c = Math.floor(n / 2), opts = [c * n + c, (c - 1) * n + c + 1, (c + 1) * n + c - 1].filter(i => !G.b[i]); G.think.forced = PP.pick(opts); }
  }
  function thinkStep(budgetMs) {
    const T = G.think, n = G.n, me = G.turn, other = me === RED ? BLUE : RED, t0 = performance.now(), E = T.empt, L = E.length, order = E.slice();
    while (T.done < T.total && performance.now() - t0 < budgetMs) {
      for (let k = 0; k < 40; k++) {
        T.buf.set(G.b);
        for (let i = L - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; const tmp = order[i]; order[i] = order[j]; order[j] = tmp; }
        for (let i = 0; i < L; i++) T.buf[order[i]] = i % 2 === 0 ? me : other;
        const iWin = winner(T.buf, n, me);
        for (let i = 0; i < L; i += 2) { const c = order[i]; T.plays[c]++; if (iWin) T.wins[c]++; }
        T.done++;
      }
    }
    return T.done >= T.total;
  }
  function cpuMove() {
    const T = G.think; if (T.forced !== undefined) return play(T.forced);
    let best = -1, bv = -1;
    for (const i of T.empt) { const v = T.wins[i] / (T.plays[i] || 1); if (v > bv) { bv = v; best = i; } }
    // una mossa vincente immediata o una parata obbligata hanno la precedenza
    const me = G.turn, other = me === RED ? BLUE : RED;
    for (const who of [me, other]) for (const i of T.empt) { G.b[i] = who; const w = winner(G.b, G.n, who); G.b[i] = 0; if (w) return play(i); }
    play(best);
  }

  function update(dt) {
    if (!G) return;
    if (G.over) { if (G.endT > 0) { G.endT -= dt; if (G.endT <= 0) finish(); } return; }
    if (frozen) return;
    if (G.turn !== G.me) {
      if (!G.think) { startThink(); G.thinkDelay = 0.35; }
      G.thinkDelay -= dt;
      const done = thinkStep(12);
      if (done && G.thinkDelay <= 0) cpuMove();
    }
  }

  // ── DISEGNO ─────────────────────────────────────
  function layout() {
    const rot = PP.H > PP.W * 1.1, W = rot ? PP.H - 70 : PP.W, H = rot ? PP.W : PP.H - 0, n = SIZES[sizeIdx];
    // rombo: x = (c + r/2) * w, y = r * h ; con w = √3 R, h = 1.5 R
    const R = Math.min((W - 60) / (Math.sqrt(3) * (n + (n - 1) / 2) + 2), (H - 120) / (1.5 * (n - 1) + 2 + 1.2));
    const w = Math.sqrt(3) * R, totalW = w * (n + (n - 1) / 2), totalH = 1.5 * R * (n - 1) + 2 * R;
    geo = { W, H, n, R, w, rot, ox: (W - totalW) / 2 + w / 2, oy: (H - totalH) / 2 + R + (rot ? 0 : 18) };
  }
  const cellXY = i => { const n = geo.n, r = Math.floor(i / n), c = i % n; return { x: geo.ox + (c + r / 2) * geo.w, y: geo.oy + r * 1.5 * geo.R }; };
  function hexPath(ctx, x, y, r) { ctx.beginPath(); for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + k * Math.PI / 3; ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } ctx.closePath(); }
  function boardSprite(c, w, h) {
    const n = geo.n, R = geo.R;
    // tavola di legno a rombo con bordi colorati
    const corner = i => cellXY(i);
    const tl = corner(0), tr = corner(n - 1), bl = corner((n - 1) * n), br = corner(n * n - 1), m = R * 1.6;
    const P = [{ x: tl.x - m * 0.9, y: tl.y - m }, { x: tr.x + m * 1.4, y: tr.y - m }, { x: br.x + m * 0.9, y: br.y + m }, { x: bl.x - m * 1.4, y: bl.y + m }];
    c.save(); c.shadowColor = 'rgba(0,0,0,.55)'; c.shadowBlur = 24; c.shadowOffsetY = 10;
    c.beginPath(); P.forEach((p, k) => (k ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.closePath(); c.fillStyle = '#8a5a2e'; c.fill(); c.restore();
    c.save(); c.clip(); c.fillStyle = A.pat(c, 'wood', { color: '#b07a44', scale: 0.8, rings: 0.3, warp: 0.5 }); c.fillRect(0, 0, w, h); c.restore();
    // bordi: rosso sopra e sotto, blu a sinistra e a destra
    const edge = (a, b2, col) => { c.strokeStyle = col; c.lineWidth = R * 0.55; c.lineCap = 'round'; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b2.x, b2.y); c.stroke(); c.strokeStyle = 'rgba(255,255,255,.25)'; c.lineWidth = R * 0.12; c.beginPath(); c.moveTo(a.x, a.y - R * 0.12); c.lineTo(b2.x, b2.y - R * 0.12); c.stroke(); };
    const k = R * 1.05;
    edge({ x: tl.x - k * 0.3, y: tl.y - k }, { x: tr.x + k * 0.6, y: tr.y - k }, '#c8332a');
    edge({ x: bl.x - k * 0.6, y: bl.y + k }, { x: br.x + k * 0.3, y: br.y + k }, '#c8332a');
    edge({ x: tl.x - k * 0.95, y: tl.y - k * 0.4 }, { x: bl.x - k * 1.05, y: bl.y + k * 0.4 }, '#2a62c8');
    edge({ x: tr.x + k * 1.05, y: tr.y - k * 0.4 }, { x: br.x + k * 0.95, y: br.y + k * 0.4 }, '#2a62c8');
    // celle incise
    for (let i = 0; i < n * n; i++) {
      const p = cellXY(i);
      c.fillStyle = 'rgba(60,30,10,.45)'; hexPath(c, p.x, p.y + 1, R * 0.93); c.fill();
      const g = c.createRadialGradient(p.x, p.y + R * 0.2, R * 0.1, p.x, p.y, R); g.addColorStop(0, '#d8a870'); g.addColorStop(1, '#a87040');
      c.fillStyle = g; hexPath(c, p.x, p.y, R * 0.86); c.fill();
      c.strokeStyle = 'rgba(255,230,190,.25)'; c.lineWidth = 1; hexPath(c, p.x, p.y, R * 0.86); c.stroke();
    }
  }
  function stone(ctx, x, y, r, who, a = 1) {
    ctx.globalAlpha = a;
    A.shadow(ctx, x + r * 0.12, y + r * 0.2, r * 0.95, r * 0.6, 0.45);
    A.ball(ctx, x, y, r, who === RED ? '#d23a2e' : '#2a64d0', { light: 0.55 });
    ctx.globalAlpha = 1;
  }
  function draw(ctx, W, H) {
    if (!G) prep();
    layout();
    ctx.fillStyle = '#2a1d14'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = A.pat(ctx, 'leather', { color: '#3a2618', scale: 0.8 }); ctx.globalAlpha = 0.6; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
    A.vignette(ctx, W, H, 0.6);
    ctx.save(); if (geo.rot) { ctx.translate(W, 70); ctx.rotate(Math.PI / 2); }
    A.drawSprite(ctx, `hexboard${G.n}`, 0, 0, geo.W, geo.H, boardSprite);
    const R = geo.R;
    for (let i = 0; i < G.n * G.n; i++) if (G.b[i]) { const p = cellXY(i); stone(ctx, p.x, p.y, R * 0.7, G.b[i]); }
    if (G.last >= 0 && !G.over) { const p = cellXY(G.last); ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(p.x, p.y, R * 0.25, 0, 7); ctx.stroke(); }
    if (G.path) { ctx.strokeStyle = 'rgba(255,235,150,.9)'; ctx.lineWidth = R * 0.22; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath(); G.path.forEach((i, k) => { const p = cellXY(i); k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }); ctx.stroke(); }
    if (!G.over && G.turn === G.me && G.hover >= 0 && !G.b[G.hover]) { const p = cellXY(G.hover); stone(ctx, p.x, p.y, R * 0.7, G.me, 0.45); }
    ctx.restore();
    // stato
    const col = c => (c === RED ? '#ff6a5c' : '#6a9cff');
    PP.text(`You: ${G.me === RED ? 'Red' : 'Blue'} · connect your ${G.me === RED ? 'red' : 'blue'} edges`, 16, 24, 14, col(G.me), 'left', 850);
    const msg = G.over ? (G.win === G.me ? 'You connected your sides!' : 'CPU wins') : G.turn === G.me ? 'Your move' : `CPU thinking${'.'.repeat(1 + Math.floor(PP.time * 3) % 3)}`;
    PP.text(msg, 16, 44, 12, 'rgba(255,240,220,.75)', 'left', 750);
    if (G.think && !G.over && G.turn !== G.me) { const f = clamp(G.think.done / G.think.total, 0, 1); ctx.fillStyle = 'rgba(255,255,255,.15)'; ctx.fillRect(16, 54, 120, 4); ctx.fillStyle = col(G.turn); ctx.fillRect(16, 54, 120 * f, 4); }
    G.undoBtn = !G.over && G.moves.length >= 2 && G.turn === G.me ? A.button(ctx, geo.rot ? 16 : W - 230, geo.rot ? 64 : 10, 100, 36, '↶ Undo', { size: 13 }) : null;
  }

  // ── INPUT ───────────────────────────────────────
  function cellAt(p0) { const p = geo.rot ? { x: p0.y - 70, y: PP.W - p0.x } : p0; let best = -1, bd = geo.R * 0.9; for (let i = 0; i < G.n * G.n; i++) { const q = cellXY(i), d = Math.hypot(p.x - q.x, p.y - q.y); if (d < bd) { bd = d; best = i; } } return best; }
  function pointerDown(p) {
    if (!G || G.over || frozen) return;
    if (G.undoBtn && A.hit(p, G.undoBtn)) { for (let k = 0; k < 2; k++) G.b[G.moves.pop()] = 0; G.last = G.moves[G.moves.length - 1] ?? -1; G.think = null; return; }
    if (G.turn !== G.me) return;
    const i = cellAt(p); if (i >= 0) play(i);
  }
  function pointerMove(p) { if (G) G.hover = cellAt(p); }
  function keyDown(code) {
    if (!G || G.over || G.turn !== G.me) return;
    let h = G.hover < 0 ? Math.floor(G.n * G.n / 2) : G.hover; const n = G.n;
    if (code === 'ArrowLeft' && h % n > 0) h--; if (code === 'ArrowRight' && h % n < n - 1) h++;
    if (code === 'ArrowUp' && h >= n) h -= n; if (code === 'ArrowDown' && h < n * n - n) h += n;
    G.hover = h; if (code === 'Enter' || code === 'Space') play(h);
  }

  function demo(n) {
    sizeIdx = n === 3 ? 2 : 1; side = 0; start(); frozen = true;
    const N = G.n, at = (r, c) => r * N + c;
    if (n === 1) { [[4, 4, 1], [3, 5, 2], [5, 3, 1], [2, 5, 1], [4, 6, 2], [6, 2, 1], [5, 5, 2], [2, 4, 2], [1, 6, 1], [3, 3, 2], [7, 2, 1]].forEach(([r, c, w]) => { G.b[at(r, c)] = w; G.moves.push(at(r, c)); }); G.last = at(7, 2); G.turn = RED; G.hover = at(3, 4); }
    else if (n === 2) { for (let r = 0; r < N; r++) G.b[at(r, Math.max(0, Math.min(N - 1, 4 - Math.floor(r / 3) + (r % 2))))] = RED; [[2, 2], [4, 6], [6, 1], [7, 6], [1, 7], [5, 3]].forEach(([r, c]) => { if (!G.b[at(r, c)]) G.b[at(r, c)] = BLUE; }); G.over = true; G.win = RED; G.path = winPath(G.b, N, RED); G.endT = 0; }
    else { [[5, 5, 1], [4, 6, 2], [6, 4, 1], [5, 7, 2], [3, 6, 1], [6, 6, 2], [7, 3, 1], [3, 8, 2], [2, 7, 1], [7, 5, 2], [8, 2, 1], [4, 4, 2]].forEach(([r, c, w]) => { G.b[at(r, c)] = w; G.moves.push(at(r, c)); }); G.turn = BLUE; G.think = { done: 2600, total: 9000, empt: [] }; }
  }
  function icon(c, S) {
    c.fillStyle = '#b07a44'; c.fillRect(0, 0, S, S); c.fillStyle = A.pat(c, 'wood', { color: '#b07a44', scale: 0.6 }); c.fillRect(0, 0, S, S);
    const R = S * 0.16;
    for (let r = -1; r <= 1; r++) for (let q = -1; q <= 1; q++) { const x = S / 2 + (q + r / 2) * R * Math.sqrt(3), y = S / 2 + r * R * 1.5; c.fillStyle = '#d8a870'; hexPath(c, x, y, R * 0.88); c.fill(); }
    stone(c, S / 2, S / 2, R * 0.7, RED); stone(c, S / 2 + R * 1.73, S / 2, R * 0.7, BLUE); stone(c, S / 2 - R * 0.87, S / 2 + R * 1.5, R * 0.7, RED); stone(c, S / 2 + R * 0.87, S / 2 - R * 1.5, R * 0.7, RED);
  }

  PP.run({
    id: GAME_ID,
    title: 'Hex',
    intro: 'Red connects top and bottom, Blue connects left and right. Take turns placing stones.\nSomeone always wins: there are no draws in Hex.',
    stats: () => [{ label: 'Wins', value: store.get('wins', 0), hi: true }, { label: 'Games', value: store.get('played', 0) }],
    choices: () => [
      { label: 'Board', style: 'cards', value: sizeIdx, onChange: i => { sizeIdx = i; PP.showMain(); }, options: [{ label: '7 × 7', desc: 'Quick and tactical' }, { label: '9 × 9', desc: 'A good balance' }, { label: '11 × 11', desc: 'The classic tournament board' }] },
      { label: 'CPU', options: LEVELS.map(l => l.label), value: level, onChange: i => { level = i; PP.showMain(); }, descs: ['A few hundred simulations per move', 'Thousands of simulations per move', 'Thinks longer and blocks well'] },
      { label: 'You play', options: ['Red (first)', 'Blue (second)'], value: side, onChange: i => { side = i; PP.showMain(); } },
    ],
    playLabel: 'Play',
    pauseText: () => `${G.moves.length} stones on the board`,
    init() { sizeIdx = store.get('size', 1); level = store.get('level', 1); side = store.get('side', 0); },
    start() { frozen = false; store.set('size', sizeIdx); store.set('level', level); store.set('side', side); start(); },
    update, draw, pointerDown, pointerMove, keyDown, demo, icon,
  });
  void swapRule;
})();
