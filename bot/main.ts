// Rubik's Cube solver: two-phase (Kociemba-style) search.
//
// Input: 54-letter facelet strings in Kociemba order (faces U,R,F,D,L,B),
// one per line or whitespace-separated. Instances are read from, in order:
// a file path argument, ./cube.txt, ./instances.txt, or stdin.
// Output: one solution per line, space-separated moves in half-turn metric.
//
// Plain JavaScript in a .ts file so Node 22+ runs it with no build step
// and no dependencies. All tables are generated in code at startup.

import { readFileSync, existsSync } from 'node:fs';

// ---------------------------------------------------------------------------
// Cube model (cubie representation, moves derived from 3D geometry)
// ---------------------------------------------------------------------------

// Corner positions: URF UFL ULB UBR DFR DLF DBL DRB
const CORNER_POS = [
  [1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1],
  [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1],
];
// Facelet-slot axes per corner position; slot 0 is the U/D face.
const CORNER_SLOT = [
  [[0, 1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 1, 0], [0, 0, 1], [-1, 0, 0]],
  [[0, 1, 0], [-1, 0, 0], [0, 0, -1]],
  [[0, 1, 0], [0, 0, -1], [1, 0, 0]],
  [[0, -1, 0], [0, 0, 1], [1, 0, 0]],
  [[0, -1, 0], [-1, 0, 0], [0, 0, 1]],
  [[0, -1, 0], [0, 0, -1], [-1, 0, 0]],
  [[0, -1, 0], [1, 0, 0], [0, 0, -1]],
];
// Edge positions: UR UF UL UB DR DF DL DB FR FL BL BR
const EDGE_POS = [
  [1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1],
  [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1],
  [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1],
];
// Facelet-slot axes per edge position; slot 0 is the primary (U/D, else F/B) face.
const EDGE_SLOT = [
  [[0, 1, 0], [1, 0, 0]], [[0, 1, 0], [0, 0, 1]],
  [[0, 1, 0], [-1, 0, 0]], [[0, 1, 0], [0, 0, -1]],
  [[0, -1, 0], [1, 0, 0]], [[0, -1, 0], [0, 0, 1]],
  [[0, -1, 0], [-1, 0, 0]], [[0, -1, 0], [0, 0, -1]],
  [[0, 0, 1], [1, 0, 0]], [[0, 0, 1], [-1, 0, 0]],
  [[0, 0, -1], [-1, 0, 0]], [[0, 0, -1], [1, 0, 0]],
];

// Clockwise quarter turns viewed from outside each face: U R F D L B.
const FACE_ROT = [
  (x, y, z) => [-z, y, x],   // U, layer y = +1
  (x, y, z) => [x, z, -y],   // R, layer x = +1
  (x, y, z) => [y, -x, z],   // F, layer z = +1
  (x, y, z) => [z, y, -x],   // D, layer y = -1
  (x, y, z) => [x, -z, y],   // L, layer x = -1
  (x, y, z) => [-y, x, z],   // B, layer z = -1
];
const FACE_LAYER = [
  (x, y, z) => y === 1, (x, y, z) => x === 1, (x, y, z) => z === 1,
  (x, y, z) => y === -1, (x, y, z) => x === -1, (x, y, z) => z === -1,
];
const FACE_AXIS = [0, 1, 2, 0, 1, 2]; // U/D, R/L, F/B
const FACE_LETTER = ['U', 'R', 'F', 'D', 'L', 'B'];
const POWER_SUFFIX = ['', '2', "'"];

function posIndex(positions, p) {
  for (let i = 0; i < positions.length; i++) {
    const q = positions[i];
    if (q[0] === p[0] && q[1] === p[1] && q[2] === p[2]) return i;
  }
  throw new Error('position not found');
}
function slotIndex(slots, v) {
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    if (s[0] === v[0] && s[1] === v[1] && s[2] === v[2]) return i;
  }
  throw new Error('slot not found');
}

// Per-move (18 moves: face*3 + power) cubie destinations and orientation maps.
const MOVE_CDEST = []; // [move][cornerPos] -> cornerPos
const MOVE_CORIE = []; // [move][cornerPos][ori] -> ori
const MOVE_EDEST = [];
const MOVE_EORIE = [];
for (let face = 0; face < 6; face++) {
  for (let power = 0; power < 3; power++) {
    const rot = (v) => {
      let r = v;
      for (let k = 0; k <= power; k++) r = FACE_ROT[face](r[0], r[1], r[2]);
      return r;
    };
    const cd = [], co = [], ed = [], eo = [];
    for (let i = 0; i < 8; i++) {
      const p = CORNER_POS[i];
      if (!FACE_LAYER[face](p[0], p[1], p[2])) {
        cd.push(i); co.push([0, 1, 2]); continue;
      }
      const d = posIndex(CORNER_POS, rot(p));
      cd.push(d);
      co.push([0, 1, 2].map((o) => slotIndex(CORNER_SLOT[d], rot(CORNER_SLOT[i][o]))));
    }
    for (let i = 0; i < 12; i++) {
      const p = EDGE_POS[i];
      if (!FACE_LAYER[face](p[0], p[1], p[2])) {
        ed.push(i); eo.push([0, 1]); continue;
      }
      const d = posIndex(EDGE_POS, rot(p));
      ed.push(d);
      eo.push([0, 1].map((o) => slotIndex(EDGE_SLOT[d], rot(EDGE_SLOT[i][o]))));
    }
    MOVE_CDEST.push(cd); MOVE_CORIE.push(co);
    MOVE_EDEST.push(ed); MOVE_EORIE.push(eo);
  }
}

function solvedState() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0),
  };
}
function applyMove(st, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const cd = MOVE_CDEST[m], coT = MOVE_CORIE[m], ed = MOVE_EDEST[m], eoT = MOVE_EORIE[m];
  for (let i = 0; i < 8; i++) { const d = cd[i]; cp[d] = st.cp[i]; co[d] = coT[i][st.co[i]]; }
  for (let i = 0; i < 12; i++) { const d = ed[i]; ep[d] = st.ep[i]; eo[d] = eoT[i][st.eo[i]]; }
  return { cp, co, ep, eo };
}
function isSolved(st) {
  for (let i = 0; i < 8; i++) if (st.cp[i] !== i || st.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (st.ep[i] !== i || st.eo[i] !== 0) return false;
  return true;
}

// Facelet tables in Kociemba order (faces U,R,F,D,L,B, 9 facelets each).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const CORNER_COLOR = [
  [0, 1, 2], [0, 2, 4], [0, 4, 5], [0, 5, 1],
  [3, 2, 1], [3, 4, 2], [3, 5, 4], [3, 1, 5],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 39], [50, 41], [48, 14],
];
const EDGE_COLOR = [
  [0, 1], [0, 2], [0, 4], [0, 5], [3, 1], [3, 2],
  [3, 4], [3, 5], [2, 1], [2, 4], [5, 4], [5, 1],
];
const COLOR_INDEX = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };

function parseFacelets(s) {
  const f = [...s].map((c) => COLOR_INDEX[c]);
  const st = solvedState();
  for (let i = 0; i < 8; i++) {
    const cols = CORNER_FACELET[i].map((x) => f[x]);
    let cubie = -1;
    for (let j = 0; j < 8; j++) {
      const cc = CORNER_COLOR[j];
      if (cols.includes(cc[0]) && cols.includes(cc[1]) && cols.includes(cc[2])) { cubie = j; break; }
    }
    if (cubie < 0) throw new Error('invalid corner at position ' + i);
    st.cp[i] = cubie;
    st.co[i] = cols.indexOf(CORNER_COLOR[cubie][0]);
  }
  for (let i = 0; i < 12; i++) {
    const cols = EDGE_FACELET[i].map((x) => f[x]);
    let cubie = -1;
    for (let j = 0; j < 12; j++) {
      const ec = EDGE_COLOR[j];
      if (cols.includes(ec[0]) && cols.includes(ec[1])) { cubie = j; break; }
    }
    if (cubie < 0) throw new Error('invalid edge at position ' + i);
    st.ep[i] = cubie;
    st.eo[i] = cols[0] === EDGE_COLOR[cubie][0] ? 0 : 1;
  }
  return st;
}

// ---------------------------------------------------------------------------
// Coordinates and tables
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permRank(p) {
  let rank = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    rank += smaller * FACT[n - 1 - i];
  }
  return rank;
}
function permFromRank(rank, n) {
  const elems = [];
  for (let i = 0; i < n; i++) elems.push(i);
  const p = [];
  for (let i = n - 1; i >= 0; i--) {
    const idx = Math.floor(rank / FACT[i]);
    rank -= idx * FACT[i];
    p.push(elems.splice(idx, 1)[0]);
  }
  return p;
}
function binom(n, k) {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}

function twistCoord(st) {
  let idx = 0;
  for (let i = 0; i < 7; i++) idx = idx * 3 + st.co[i];
  return idx;
}
function flipCoord(st) {
  let idx = 0;
  for (let i = 0; i < 11; i++) idx = idx * 2 + st.eo[i];
  return idx;
}
function sliceCoord(st) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (st.ep[i] >= 8) pos.push(i);
  return binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4);
}
const SLICE_GOAL = 494; // slice edges in positions 8,9,10,11

function stateFromTwist(idx) {
  const st = solvedState();
  let sum = 0;
  const digits = [];
  for (let i = 0; i < 7; i++) { digits.unshift(idx % 3); idx = Math.floor(idx / 3); }
  for (let i = 0; i < 7; i++) { st.co[i] = digits[i]; sum += digits[i]; }
  st.co[7] = (3 - (sum % 3)) % 3;
  return st;
}
function stateFromFlip(idx) {
  const st = solvedState();
  let sum = 0;
  for (let i = 10; i >= 0; i--) { st.eo[i] = idx % 2; sum += st.eo[i]; idx = Math.floor(idx / 2); }
  st.eo[11] = sum % 2;
  return st;
}
function slicePositions(idx) {
  const pos = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (binom(p + 1, k) <= idx) p++;
    pos[k - 1] = p;
    idx -= binom(p, k);
  }
  return pos;
}
function stateFromSlice(idx) {
  const st = solvedState();
  const pos = slicePositions(idx);
  const rest = [];
  for (let i = 0; i < 12; i++) if (!pos.includes(i)) rest.push(i);
  pos.forEach((p, i) => { st.ep[p] = 8 + i; });
  rest.forEach((p, i) => { st.ep[p] = i; });
  return st;
}

// Move tables (flat).
const TWIST_MOVE = new Int32Array(2187 * 18);
const FLIP_MOVE = new Int32Array(2048 * 18);
const SLICE_MOVE = new Int32Array(495 * 18);
for (let i = 0; i < 2187; i++) {
  const st = stateFromTwist(i);
  for (let m = 0; m < 18; m++) TWIST_MOVE[i * 18 + m] = twistCoord(applyMove(st, m));
}
for (let i = 0; i < 2048; i++) {
  const st = stateFromFlip(i);
  for (let m = 0; m < 18; m++) FLIP_MOVE[i * 18 + m] = flipCoord(applyMove(st, m));
}
for (let i = 0; i < 495; i++) {
  const st = stateFromSlice(i);
  for (let m = 0; m < 18; m++) SLICE_MOVE[i * 18 + m] = sliceCoord(applyMove(st, m));
}

const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U,U2,U',D,D2,D',R2,F2,L2,B2
const CORN_MOVE = new Int32Array(40320 * 10);
const UDEDGE_MOVE = new Int32Array(40320 * 10);
const SLICEPERM_MOVE = new Int32Array(24 * 10);
for (let i = 0; i < 40320; i++) {
  const st = solvedState();
  st.cp = permFromRank(i, 8);
  PHASE2_MOVES.forEach((m, mi) => { CORN_MOVE[i * 10 + mi] = permRank(applyMove(st, m).cp); });
}
for (let i = 0; i < 40320; i++) {
  const st = solvedState();
  const p = permFromRank(i, 8);
  for (let k = 0; k < 8; k++) st.ep[k] = p[k];
  PHASE2_MOVES.forEach((m, mi) => { UDEDGE_MOVE[i * 10 + mi] = permRank(applyMove(st, m).ep.slice(0, 8)); });
}
for (let i = 0; i < 24; i++) {
  const st = solvedState();
  const p = permFromRank(i, 4);
  for (let k = 0; k < 4; k++) st.ep[8 + k] = p[k] + 8;
  PHASE2_MOVES.forEach((m, mi) => {
    SLICEPERM_MOVE[i * 10 + mi] = permRank(applyMove(st, m).ep.slice(8).map((x) => x - 8));
  });
}

// Pruning tables via BFS.
function buildPruning(sizeA, sizeB, goalA, goalB, moveA, movesPerA, moveB, movesPerB, moveCount) {
  const table = new Uint8Array(sizeA * sizeB).fill(255);
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0, tail = 0;
  const start = goalA * sizeB + goalB;
  table[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const a = Math.floor(cur / sizeB), b = cur % sizeB;
    const d = table[cur] + 1;
    for (let m = 0; m < moveCount; m++) {
      const na = moveA[a * movesPerA + m];
      const nb = moveB[b * movesPerB + m];
      const n = na * sizeB + nb;
      if (table[n] === 255) { table[n] = d; queue[tail++] = n; }
    }
  }
  return table;
}
const PRUN_TS = buildPruning(2187, 495, 0, SLICE_GOAL, TWIST_MOVE, 18, SLICE_MOVE, 18, 18);
const PRUN_FS = buildPruning(2048, 495, 0, SLICE_GOAL, FLIP_MOVE, 18, SLICE_MOVE, 18, 18);
const PRUN_CS = buildPruning(40320, 24, 0, 0, CORN_MOVE, 10, SLICEPERM_MOVE, 10, 10);
const PRUN_ES = buildPruning(40320, 24, 0, 0, UDEDGE_MOVE, 10, SLICEPERM_MOVE, 10, 10);

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

function moveAllowed(m, prevFace) {
  if (prevFace < 0) return true;
  const face = Math.floor(m / 3);
  if (face === prevFace) return false;
  if (FACE_AXIS[face] === FACE_AXIS[prevFace] && face < prevFace) return false;
  return true;
}

const PHASE2_CACHE = new Map(); // coords key -> {path} or {failUpTo}
let nodeBudget = Infinity;
let nodeCount = 0;
let searchAborted = false;
let leafLimit = Infinity;
let leafAborted = false;
function tick() {
  nodeCount++;
  if (nodeCount > nodeBudget) searchAborted = true;
  if (nodeCount > leafLimit) leafAborted = true;
  return searchAborted;
}

// Optimal phase-2 solution with total length at most cap, or null.
// IDA* over increasing depth, so a found path is optimal for its state.
// leafNodeCap bounds the work spent on a single leaf (deterministic).
function solvePhase2(st, cap, leafNodeCap) {
  const corn0 = permRank(st.cp);
  const ud0 = permRank(st.ep.slice(0, 8));
  const sp0 = permRank(st.ep.slice(8).map((x) => x - 8));
  const key = (corn0 * 40320 + ud0) * 24 + sp0;
  const cached = PHASE2_CACHE.get(key);
  if (cached && cached.path) return cached.path;
  const lb = Math.max(PRUN_CS[corn0 * 24 + sp0], PRUN_ES[ud0 * 24 + sp0]);
  if (lb > cap) return null;
  const startDepth = cached && cached.failUpTo !== undefined ? Math.max(lb, cached.failUpTo + 1) : lb;
  if (startDepth > cap) return null;
  leafLimit = nodeCount + leafNodeCap;
  leafAborted = false;
  const path = [];
  function dfs(corn, ud, sp, depthLeft, prevFace) {
    if (tick() || leafAborted) return false;
    const bound = Math.max(PRUN_CS[corn * 24 + sp], PRUN_ES[ud * 24 + sp]);
    if (bound > depthLeft) return false;
    if (depthLeft === 0) return corn === 0 && ud === 0 && sp === 0;
    const children = [];
    for (let mi = 0; mi < 10; mi++) {
      const m = PHASE2_MOVES[mi];
      if (!moveAllowed(m, prevFace)) continue;
      const nc = CORN_MOVE[corn * 10 + mi];
      const nu = UDEDGE_MOVE[ud * 10 + mi];
      const ns = SLICEPERM_MOVE[sp * 10 + mi];
      const nb = Math.max(PRUN_CS[nc * 24 + ns], PRUN_ES[nu * 24 + ns]);
      if (nb > depthLeft - 1) continue;
      children.push([nb, m, nc, nu, ns]);
    }
    children.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, m, nc, nu, ns] of children) {
      path.push(m);
      if (dfs(nc, nu, ns, depthLeft - 1, Math.floor(m / 3))) return true;
      path.pop();
      if (searchAborted || leafAborted) return false;
    }
    return false;
  }
  for (let depth = startDepth; depth <= cap; depth++) {
    path.length = 0;
    if (dfs(corn0, ud0, sp0, depth, -1)) {
      const result = path.slice();
      PHASE2_CACHE.set(key, { path: result });
      leafLimit = Infinity;
      return result;
    }
    if (searchAborted || leafAborted) { leafLimit = Infinity; return null; }
  }
  PHASE2_CACHE.set(key, { failUpTo: cap });
  leafLimit = Infinity;
  return null;
}

function simplify(moves) {
  const out = [];
  for (const m of moves) {
    const face = Math.floor(m / 3), power = (m % 3) + 1;
    if (out.length && Math.floor(out[out.length - 1] / 3) === face) {
      const prev = out.pop();
      const total = ((prev % 3) + 1 + power) % 4;
      if (total !== 0) out.push(face * 3 + (total - 1));
    } else {
      out.push(m);
    }
  }
  return out;
}

function solveCube(st, budgetNodes) {
  if (isSolved(st)) return [];
  nodeBudget = budgetNodes;
  nodeCount = 0;
  searchAborted = false;
  leafLimit = Infinity;
  leafAborted = false;
  const twist0 = twistCoord(st), flip0 = flipCoord(st), slice0 = sliceCoord(st);
  const lb1 = Math.max(PRUN_TS[twist0 * 495 + slice0], PRUN_FS[flip0 * 495 + slice0]);
  let best = null;
  let bestLen = Infinity;
  const path = [];

  function handleLeaf() {
    let cur = st;
    for (const m of path) cur = applyMove(cur, m);
    const corn = permRank(cur.cp);
    const ud = permRank(cur.ep.slice(0, 8));
    const sp = permRank(cur.ep.slice(8).map((x) => x - 8));
    const lb2 = Math.max(PRUN_CS[corn * 24 + sp], PRUN_ES[ud * 24 + sp]);
    if (path.length + lb2 >= bestLen) return;
    const cap = bestLen === Infinity ? 24 : bestLen - path.length - 1;
    const p2 = solvePhase2(cur, cap, 600000);
    if (p2) {
      const total = simplify(path.concat(p2));
      if (total.length < bestLen) { best = total; bestLen = total.length; }
    }
  }

  function dfs(twist, flip, slice, depthLeft, prevFace) {
    if (tick()) return;
    const bound = Math.max(PRUN_TS[twist * 495 + slice], PRUN_FS[flip * 495 + slice]);
    if (bound > depthLeft) return;
    if (path.length + bound >= bestLen) return;
    const goal = twist === 0 && flip === 0 && slice === SLICE_GOAL;
    if (goal) {
      if (depthLeft === 0) handleLeaf();
      return;
    }
    if (depthLeft === 0) return;
    const children = [];
    for (let m = 0; m < 18; m++) {
      if (!moveAllowed(m, prevFace)) continue;
      const nt = TWIST_MOVE[twist * 18 + m];
      const nf = FLIP_MOVE[flip * 18 + m];
      const ns = SLICE_MOVE[slice * 18 + m];
      const nb = Math.max(PRUN_TS[nt * 495 + ns], PRUN_FS[nf * 495 + ns]);
      if (nb > depthLeft - 1) continue;
      children.push([nb, m, nt, nf, ns]);
    }
    children.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, m, nt, nf, ns] of children) {
      path.push(m);
      dfs(nt, nf, ns, depthLeft - 1, Math.floor(m / 3));
      path.pop();
      if (searchAborted) return;
    }
  }

  for (let d1 = lb1; d1 <= 12; d1++) {
    if (d1 >= bestLen) break;
    if (searchAborted) break;
    path.length = 0;
    dfs(twist0, flip0, slice0, d1, -1);
  }
  if (!best) {
    // Node budget exhausted before any complete solution: retry once with
    // a much larger budget (still deterministic).
    nodeBudget = budgetNodes * 20;
    nodeCount = 0;
    searchAborted = false;
    for (let d1 = lb1; d1 <= 12 && !best; d1++) {
      path.length = 0;
      dfs(twist0, flip0, slice0, d1, -1);
      if (searchAborted) break;
    }
  }
  if (!best) throw new Error('no solution found');
  // Verify before returning.
  let check = st;
  for (const m of best) check = applyMove(check, m);
  if (!isSolved(check)) throw new Error('internal error: solution does not solve cube');
  return best;
}

function moveName(m) {
  return FACE_LETTER[Math.floor(m / 3)] + POWER_SUFFIX[m % 3];
}

// ---------------------------------------------------------------------------
// I/O
// ---------------------------------------------------------------------------

function readInput() {
  const arg = process.argv[2];
  if (arg) return readFileSync(arg, 'utf8');
  if (existsSync('./cube.txt')) return readFileSync('./cube.txt', 'utf8');
  if (existsSync('./instances.txt')) return readFileSync('./instances.txt', 'utf8');
  return readFileSync(0, 'utf8');
}

function extractInstances(text) {
  const tokens = text.split(/\s+/).filter(Boolean);
  const found = tokens.filter((t) => /^[URFDLB]{54}$/i.test(t)).map((t) => t.toUpperCase());
  if (found.length) return found;
  const compact = text.replace(/[^URFDLBurfdlb]/g, '').toUpperCase();
  const out = [];
  for (let i = 0; i + 54 <= compact.length; i += 54) out.push(compact.slice(i, i + 54));
  return out;
}

function main() {
  const instances = extractInstances(readInput());
  // Deterministic node budget (not time-based), split across the set.
  const perCube = Math.max(400000, Math.min(4000000, Math.floor(40000000 / Math.max(1, instances.length))));
  const lines = [];
  for (let i = 0; i < instances.length; i++) {
    const st = parseFacelets(instances[i]);
    const sol = solveCube(st, perCube);
    lines.push(sol.map(moveName).join(' '));
  }
  process.stdout.write(lines.join('\n') + (lines.length ? '\n' : ''));
}

main();
