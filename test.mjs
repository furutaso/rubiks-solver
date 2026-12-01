// Self-test: generates random 16-18 move scrambles, runs bot/main.ts,
// verifies every solution actually solves the cube (independent facelet
// simulator), and reports solution lengths vs par (scramble length - 2).

import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const SOLVED = 'U'.repeat(9) + 'R'.repeat(9) + 'F'.repeat(9) +
               'D'.repeat(9) + 'L'.repeat(9) + 'B'.repeat(9);

// Facelet geometry in Kociemba order: each facelet has a cubie position and
// an outward normal. Corner/edge slots follow the standard Kociemba tables.
const CORNER_POS = [
  [1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1],
  [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1],
];
const CORNER_SLOT = [
  [[0, 1, 0], [1, 0, 0], [0, 0, 1]], [[0, 1, 0], [0, 0, 1], [-1, 0, 0]],
  [[0, 1, 0], [-1, 0, 0], [0, 0, -1]], [[0, 1, 0], [0, 0, -1], [1, 0, 0]],
  [[0, -1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [-1, 0, 0], [0, 0, 1]],
  [[0, -1, 0], [0, 0, -1], [-1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, -1]],
];
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_POS = [
  [1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1], [1, -1, 0], [0, -1, 1],
  [-1, -1, 0], [0, -1, -1], [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1],
];
const EDGE_SLOT = [
  [[0, 1, 0], [1, 0, 0]], [[0, 1, 0], [0, 0, 1]], [[0, 1, 0], [-1, 0, 0]],
  [[0, 1, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0]], [[0, -1, 0], [0, 0, 1]],
  [[0, -1, 0], [-1, 0, 0]], [[0, -1, 0], [0, 0, -1]], [[0, 0, 1], [1, 0, 0]],
  [[0, 0, 1], [-1, 0, 0]], [[0, 0, -1], [-1, 0, 0]], [[0, 0, -1], [1, 0, 0]],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 39], [50, 41], [48, 14],
];
const CENTERS = [
  [4, [0, 1, 0], [0, 1, 0]], [13, [1, 0, 0], [1, 0, 0]],
  [22, [0, 0, 1], [0, 0, 1]], [31, [0, -1, 0], [0, -1, 0]],
  [40, [-1, 0, 0], [-1, 0, 0]], [49, [0, 0, -1], [0, 0, -1]],
];

const FACELET_GEO = new Array(54);
CORNER_FACELET.forEach((slots, i) => slots.forEach((f, k) => {
  FACELET_GEO[f] = { pos: CORNER_POS[i], normal: CORNER_SLOT[i][k] };
}));
EDGE_FACELET.forEach((slots, i) => slots.forEach((f, k) => {
  FACELET_GEO[f] = { pos: EDGE_POS[i], normal: EDGE_SLOT[i][k] };
}));
CENTERS.forEach(([f, pos, normal]) => { FACELET_GEO[f] = { pos, normal }; });

const FACE_ROT = [
  (x, y, z) => [-z, y, x], (x, y, z) => [x, z, -y], (x, y, z) => [y, -x, z],
  (x, y, z) => [z, y, -x], (x, y, z) => [x, -z, y], (x, y, z) => [-y, x, z],
];
const FACE_LAYER = [
  (p) => p[1] === 1, (p) => p[0] === 1, (p) => p[2] === 1,
  (p) => p[1] === -1, (p) => p[0] === -1, (p) => p[2] === -1,
];
const FACE_INDEX = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };

function faceletDest(pos, normal) {
  for (let i = 0; i < 54; i++) {
    const g = FACELET_GEO[i];
    if (g.pos[0] === pos[0] && g.pos[1] === pos[1] && g.pos[2] === pos[2] &&
        g.normal[0] === normal[0] && g.normal[1] === normal[1] && g.normal[2] === normal[2]) return i;
  }
  throw new Error('facelet not found');
}

function applyFaceletMove(state, move) {
  const face = FACE_INDEX[move[0]];
  const power = move.endsWith('2') ? 2 : move.endsWith("'") ? 3 : 1;
  let cur = state;
  for (let k = 0; k < power; k++) {
    const next = cur.split('');
    for (let i = 0; i < 54; i++) {
      const g = FACELET_GEO[i];
      if (!FACE_LAYER[face](g.pos)) continue;
      const p = FACE_ROT[face](g.pos[0], g.pos[1], g.pos[2]);
      const n = FACE_ROT[face](g.normal[0], g.normal[1], g.normal[2]);
      next[faceletDest(p, n)] = cur[i];
    }
    cur = next.join('');
  }
  return cur;
}
function applyMoves(state, moves) {
  let cur = state;
  for (const m of moves) if (m) cur = applyFaceletMove(cur, m);
  return cur;
}

// Anchor check: U move on a solved cube (standard cube knowledge).
const afterU = applyFaceletMove(SOLVED, 'U');
const expectedU =
  'UUUUUUUUU' + 'BBBRRRRRR' + 'RRRFFFFFF' + 'DDDDDDDDD' + 'FFFLLLLLL' + 'LLLBBBBBB';
if (afterU !== expectedU) {
  console.error('FAIL: U-move anchor mismatch\n got: ' + afterU + '\n exp: ' + expectedU);
  process.exit(1);
}
// Sexy move six times is the identity.
let sexy = SOLVED;
for (let i = 0; i < 6; i++) sexy = applyMoves(sexy, ['R', 'U', "R'", "U'"]);
if (sexy !== SOLVED) {
  console.error('FAIL: sexy-move identity check');
  process.exit(1);
}
console.log('anchor checks passed');

// Deterministic PRNG so test runs are reproducible.
let seed = 123456789;
function rand(n) {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % n;
}
const FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
const SUFFIX = ['', '2', "'"];
function randomScramble(len) {
  const moves = [];
  let prevFace = -1, prevAxis = -1;
  while (moves.length < len) {
    const face = rand(6);
    const axis = face % 3;
    if (face === prevFace) continue;
    if (axis === prevAxis && moves.length >= 2) {
      const prevPrev = FACE_INDEX[moves[moves.length - 2][0]];
      if (prevPrev % 3 === axis) continue;
    }
    moves.push(FACES[face] + SUFFIX[rand(3)]);
    prevFace = face; prevAxis = axis;
  }
  return moves;
}

const N = 20;
const cases = [];
for (let i = 0; i < N; i++) {
  const len = 16 + rand(3); // 16, 17 or 18
  const scramble = randomScramble(len);
  cases.push({ scramble, state: applyMoves(SOLVED, scramble), par: len - 2 });
}

function runSolver(input) {
  const t0 = Date.now();
  const res = spawnSync('node', ['bot/main.ts'], { input, encoding: 'utf8', timeout: 120000 });
  const ms = Date.now() - t0;
  if (res.status !== 0) {
    console.error('solver failed:', res.stderr);
    process.exit(1);
  }
  return { lines: res.stdout.replace(/\n$/, '').split('\n'), ms };
}

// Main batch: 20 cubes via stdin, one per line.
const input = cases.map((c) => c.state).join('\n') + '\n';
const { lines, ms } = runSolver(input);
if (lines.length !== N) {
  console.error('FAIL: expected ' + N + ' solution lines, got ' + lines.length);
  process.exit(1);
}
let solved = 0, atOrBelowPar = 0, sumLen = 0, maxLen = 0, maxOver = -Infinity;
cases.forEach((c, i) => {
  const moves = lines[i].trim() ? lines[i].trim().split(/\s+/) : [];
  const ok = applyMoves(c.state, moves) === SOLVED;
  if (ok) solved++;
  else console.error('FAIL case ' + i + ': solution does not solve cube');
  if (moves.length <= c.par) atOrBelowPar++;
  sumLen += moves.length;
  maxLen = Math.max(maxLen, moves.length);
  maxOver = Math.max(maxOver, moves.length - c.par);
  console.log(
    'case ' + String(i).padStart(2) + ': scramble ' + c.scramble.length +
    ' par ' + c.par + ' solution ' + moves.length + (ok ? ' OK' : ' BAD'));
});
console.log('---');
console.log('solved: ' + solved + '/' + N);
console.log('at or below par: ' + atOrBelowPar + '/' + N);
console.log('avg solution length: ' + (sumLen / N).toFixed(2));
console.log('max solution length: ' + maxLen + ' (worst over par: ' + maxOver + ')');
console.log('runtime for ' + N + ' cubes: ' + ms + ' ms');

// 10-cube timing batch (bounty set size).
const ten = cases.slice(0, 10).map((c) => c.state).join('\n') + '\n';
const tenRun = runSolver(ten);
console.log('runtime for 10 cubes: ' + tenRun.ms + ' ms');

// File-argument mode + solved-cube edge case.
writeFileSync('/tmp/rubiks-test-instances.txt', SOLVED + '\n' + cases[0].state + '\n');
const fileRes = spawnSync('node', ['bot/main.ts', '/tmp/rubiks-test-instances.txt'],
  { encoding: 'utf8', timeout: 120000 });
if (fileRes.status !== 0) {
  console.error('file-mode solver failed:', fileRes.stderr);
  process.exit(1);
}
const fileLines = fileRes.stdout.replace(/\n$/, '').split('\n');
if (fileLines.length !== 2 || fileLines[0].trim() !== '' ||
    applyMoves(cases[0].state, fileLines[1].trim().split(/\s+/)) !== SOLVED) {
  console.error('FAIL: file-mode / solved-cube edge case');
  process.exit(1);
}
console.log('file-mode and solved-cube edge cases passed');

if (solved !== N) process.exit(1);
console.log('ALL TESTS PASSED');
