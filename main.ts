// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261129.
//
// A two-phase (Kociemba) solver written from scratch for this entry: cubie
// model, coordinate move tables and pruning tables are all generated at
// startup, phase 1 drives the cube into the G1 subgroup, phase 2 solves it
// optimally inside G1, and an improvement search keeps enumerating phase-1
// solutions (for the cube, its inverse, and both under two whole-cube
// rotations) while a fixed node budget lasts, keeping the shortest total
// found. Budgets count search nodes, never time, so two runs on the same
// input produce byte-identical output.
//
// Input:  $MAKEFUN_INPUT_DIR/<id>/cube.txt   (54 facelet letters, U R F D L B)
// Output: $MAKEFUN_OUTPUT_DIR/<id>/solution.txt (moves separated by spaces)

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model. Corners: URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// Edges: UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// A move is face*3+power, face in U R F D L B (0..5), power 0 = quarter
// clockwise, 1 = half, 2 = counter-clockwise. The face-turn tables below are
// the cube geometry of the task format: entry [to] says which cubie moves
// into position `to`, and how its orientation changes.

const FACES = 'URFDLB';
const TURN_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const TURN_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const TURN_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const TURN_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

function identityCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// c := c * (face turn f), in place.
function applyTurn(c, f) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = TURN_CP[f][to];
    cp[to] = c.cp[from];
    co[to] = (c.co[from] + TURN_CO[f][to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = TURN_EP[f][to];
    ep[to] = c.ep[from];
    eo[to] = (c.eo[from] + TURN_EO[f][to]) % 2;
  }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}

// The 18 moves as cubie permutations, built by repeating the face turns.
const MOVE_CP = [], MOVE_CO = [], MOVE_EP = [], MOVE_EO = [];
for (let f = 0; f < 6; f++) {
  const c = identityCube();
  for (let p = 0; p < 3; p++) {
    applyTurn(c, f);
    MOVE_CP.push(c.cp.slice()); MOVE_CO.push(c.co.slice());
    MOVE_EP.push(c.ep.slice()); MOVE_EO.push(c.eo.slice());
  }
}

// c := c * move m, in place.
function applyMove(c, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const mcp = MOVE_CP[m], mco = MOVE_CO[m], mep = MOVE_EP[m], meo = MOVE_EO[m];
  for (let to = 0; to < 8; to++) {
    const from = mcp[to];
    cp[to] = c.cp[from];
    co[to] = (c.co[from] + mco[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = mep[to];
    ep[to] = c.ep[from];
    eo[to] = (c.eo[from] + meo[to]) % 2;
  }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function solvesCube(cube, moves) {
  const c = cloneCube(cube);
  for (const m of moves) applyMove(c, m);
  return isSolved(c);
}

function inverseCube(c) {
  const inv = identityCube();
  for (let i = 0; i < 8; i++) inv.cp[c.cp[i]] = i;
  for (let to = 0; to < 8; to++) inv.co[to] = (3 - c.co[inv.cp[to]]) % 3;
  for (let i = 0; i < 12; i++) inv.ep[c.ep[i]] = i;
  for (let to = 0; to < 12; to++) inv.eo[to] = c.eo[inv.ep[to]];
  return inv;
}

function invertSequence(moves) {
  const out = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i];
    out.push(((m / 3) | 0) * 3 + (2 - (m % 3)));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Facelet parsing. Facelet index = face*9 + (n-1), faces U R F D L B, each
// face read row by row from outside. Corner/edge facelet triples and pairs
// follow that net; the first listed facelet of each cubie is its U/D (or
// reference) sticker.

const fl = (face, n) => face * 9 + n - 1;
const CORNER_FL = [
  [fl(0, 9), fl(1, 1), fl(2, 3)], [fl(0, 7), fl(2, 1), fl(4, 3)],
  [fl(0, 1), fl(4, 1), fl(5, 3)], [fl(0, 3), fl(5, 1), fl(1, 3)],
  [fl(3, 3), fl(2, 9), fl(1, 7)], [fl(3, 1), fl(4, 9), fl(2, 7)],
  [fl(3, 7), fl(5, 9), fl(4, 7)], [fl(3, 9), fl(1, 9), fl(5, 7)],
];
const EDGE_FL = [
  [fl(0, 6), fl(1, 2)], [fl(0, 8), fl(2, 2)], [fl(0, 4), fl(4, 2)], [fl(0, 2), fl(5, 2)],
  [fl(3, 6), fl(1, 8)], [fl(3, 2), fl(2, 8)], [fl(3, 4), fl(4, 8)], [fl(3, 8), fl(5, 8)],
  [fl(2, 6), fl(1, 4)], [fl(2, 4), fl(4, 6)], [fl(5, 6), fl(4, 4)], [fl(5, 4), fl(1, 6)],
];
const CORNER_COL = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COL = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function toFacelets(c) {
  const out = new Array(54);
  for (let f = 0; f < 6; f++) out[f * 9 + 4] = FACES[f];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++) out[CORNER_FL[i][(n + c.co[i]) % 3]] = CORNER_COL[c.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++) out[EDGE_FL[i][(n + c.eo[i]) % 2]] = EDGE_COL[c.ep[i]][n];
  return out.join('');
}

function parseFacelets(s) {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let f = 0; f < 6; f++) if (s[f * 9 + 4] !== FACES[f]) return null;
  const c = identityCube();
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FL[i][ori]] !== 'U' && s[CORNER_FL[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const key = s[CORNER_FL[i][ori]] + s[CORNER_FL[i][(ori + 1) % 3]] + s[CORNER_FL[i][(ori + 2) % 3]];
    const j = CORNER_COL.indexOf(key);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FL[i][0]], b = s[EDGE_FL[i][1]];
    let j = EDGE_COL.indexOf(a + b), o = 0;
    if (j < 0) { j = EDGE_COL.indexOf(b + a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---------------------------------------------------------------------------
// Move-sequence reducer: merge neighbouring turns of one face, and merge
// two turns of one face separated by a turn of the opposite face (opposite
// faces commute). Repeat until nothing changes.

const faceOf = (m) => (m / 3) | 0;
const axisOf = (f) => f % 3; // U/D, R/L, F/B
const powerVal = (m) => (m % 3 === 0 ? 1 : m % 3 === 1 ? 2 : 3);
const moveFromVal = (f, v) => f * 3 + (v === 1 ? 0 : v === 2 ? 1 : 2);

function reduceMoves(moves) {
  let a = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    const stack = [];
    for (const m of a) {
      if (stack.length > 0 && faceOf(stack[stack.length - 1]) === faceOf(m)) {
        const prev = stack.pop();
        const sum = (powerVal(prev) + powerVal(m)) % 4;
        if (sum !== 0) stack.push(moveFromVal(faceOf(m), sum));
        changed = true;
      } else {
        stack.push(m);
      }
    }
    a = stack;
    for (let i = 0; i + 2 < a.length; i++) {
      const fa = faceOf(a[i]), fb = faceOf(a[i + 1]);
      if (faceOf(a[i + 2]) === fa && fb !== fa && axisOf(fb) === axisOf(fa)) {
        const sum = (powerVal(a[i]) + powerVal(a[i + 2])) % 4;
        const merged = sum === 0 ? [] : [moveFromVal(fa, sum)];
        a = a.slice(0, i).concat(merged, [a[i + 1]], a.slice(i + 3));
        changed = true;
        break;
      }
    }
  }
  return a;
}

// ---------------------------------------------------------------------------
// Coordinates.
//
// Phase 1 (goal: subgroup G1, all orientations zero and the four slice
// edges FR FL BL BR in slice positions):
//   twist  corner orientation, 3^7 = 2187
//   flip   edge orientation, 2^11 = 2048
//   slice  which 4 of 12 edge positions hold slice edges, C(12,4) = 495
// Phase 2 (inside G1):
//   corner perm  8! = 40320, UD-edge perm 8! = 40320, slice perm 4! = 24
// Phase-2 moves: U U2 U' D D2 D' R2 F2 L2 B2.

const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

const CHOOSE = [];
for (let n = 0; n <= 12; n++) {
  CHOOSE.push(new Array(13).fill(0));
  CHOOSE[n][0] = 1;
  for (let k = 1; k <= n; k++) CHOOSE[n][k] = (CHOOSE[n - 1][k - 1] || 0) + (CHOOSE[n - 1][k] || 0);
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function twistDecode(t, co) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
}
function flipOf(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function flipDecode(f, eo) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; sum += eo[i]; f = (f / 2) | 0; }
  eo[11] = sum % 2;
}
function sliceOf(ep) {
  let s = 0, k = 0;
  for (let p = 0; p < 12; p++) {
    if (ep[p] >= 8) { k++; s += CHOOSE[p][k]; }
  }
  return s;
}
const SLICE_SOLVED = 494; // positions 8,9,10,11: 8 + 36 + 120 + 330
function sliceDecode(s, ep) {
  const pos = [0, 0, 0, 0];
  let rem = s;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (CHOOSE[p + 1][k] <= rem) p++;
    pos[k - 1] = p;
    rem -= CHOOSE[p][k];
  }
  let si = 8, ui = 0;
  for (let p = 0; p < 12; p++) {
    if (pos.includes(p)) ep[p] = si++;
    else ep[p] = ui++;
  }
}
// Permutation ranking by Lehmer code, with a used-value bitmask instead
// of list splicing (these run hundreds of thousands of times while the
// move tables are built).
function permOf(a) {
  const n = a.length;
  let code = 0, used = 0;
  for (let i = 0; i < n; i++) {
    const v = a[i];
    let cnt = v, bits = used & ((1 << v) - 1);
    while (bits) { bits &= bits - 1; cnt--; }
    code = code * (n - i) + cnt;
    used |= 1 << v;
  }
  return code;
}
function permDecode(code, n, out) {
  let used = 0;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    let idx = (code / f) | 0;
    code -= idx * f;
    let v = -1;
    for (let k = 0; k < n; k++) {
      if (used & (1 << k)) continue;
      if (idx === 0) { v = k; break; }
      idx--;
    }
    out[i] = v;
    used |= 1 << v;
  }
}

// Coordinate move tables, generated once at startup.
const twistMove = new Uint16Array(2187 * 18);
const flipMove = new Uint16Array(2048 * 18);
const sliceMove = new Uint16Array(495 * 18);
const cornerMove = new Uint16Array(40320 * 10);
const udEdgeMove = new Uint16Array(40320 * 10);
const slicePermMove = new Uint16Array(24 * 10);

function buildMoveTables() {
  const co = new Array(8), co2 = new Array(8);
  for (let t = 0; t < 2187; t++) {
    twistDecode(t, co);
    for (let m = 0; m < 18; m++) {
      for (let to = 0; to < 8; to++) co2[to] = (co[MOVE_CP[m][to]] + MOVE_CO[m][to]) % 3;
      twistMove[t * 18 + m] = twistOf(co2);
    }
  }
  const eo = new Array(12), eo2 = new Array(12);
  for (let f = 0; f < 2048; f++) {
    flipDecode(f, eo);
    for (let m = 0; m < 18; m++) {
      for (let to = 0; to < 12; to++) eo2[to] = (eo[MOVE_EP[m][to]] + MOVE_EO[m][to]) % 2;
      flipMove[f * 18 + m] = flipOf(eo2);
    }
  }
  const ep = new Array(12), ep2 = new Array(12);
  for (let s = 0; s < 495; s++) {
    sliceDecode(s, ep);
    for (let m = 0; m < 18; m++) {
      for (let to = 0; to < 12; to++) ep2[to] = ep[MOVE_EP[m][to]];
      sliceMove[s * 18 + m] = sliceOf(ep2);
    }
  }
  const cp = new Array(8), cp2 = new Array(8);
  for (let c = 0; c < 40320; c++) {
    permDecode(c, 8, cp);
    for (let pm = 0; pm < 10; pm++) {
      const m = PHASE2_MOVES[pm];
      for (let to = 0; to < 8; to++) cp2[to] = cp[MOVE_CP[m][to]];
      cornerMove[c * 10 + pm] = permOf(cp2);
    }
  }
  const ud = new Array(8);
  for (let e = 0; e < 40320; e++) {
    permDecode(e, 8, ud);
    for (let i = 0; i < 8; i++) ep[i] = ud[i];
    for (let i = 8; i < 12; i++) ep[i] = i;
    for (let pm = 0; pm < 10; pm++) {
      const m = PHASE2_MOVES[pm];
      for (let to = 0; to < 12; to++) ep2[to] = ep[MOVE_EP[m][to]];
      udEdgeMove[e * 10 + pm] = permOf(ep2.slice(0, 8));
    }
  }
  const sp = new Array(4);
  for (let s = 0; s < 24; s++) {
    permDecode(s, 4, sp);
    for (let i = 0; i < 8; i++) ep[i] = i;
    for (let i = 0; i < 4; i++) ep[8 + i] = 8 + sp[i];
    for (let pm = 0; pm < 10; pm++) {
      const m = PHASE2_MOVES[pm];
      for (let to = 0; to < 12; to++) ep2[to] = ep[MOVE_EP[m][to]];
      slicePermMove[s * 10 + pm] = permOf(ep2.slice(8).map((v) => v - 8));
    }
  }
}

// Pruning tables by breadth-first search from the solved coordinate.
// Each table gets its own loop so the inner step is a few typed-array
// accesses with no callback in between.
let pruneTwistSlice, pruneFlipSlice, pruneCornerSlice, pruneEdgeSlice;
function buildPruneTables() {
  {
    const size = 2187 * 495;
    const dist = new Uint8Array(size).fill(255);
    const queue = new Int32Array(size);
    let head = 0, tail = 0;
    dist[SLICE_SOLVED] = 0;
    queue[tail++] = SLICE_SOLVED;
    while (head < tail) {
      const idx = queue[head++];
      const d = dist[idx] + 1;
      const t18 = ((idx / 495) | 0) * 18, s18 = (idx % 495) * 18;
      for (let m = 0; m < 18; m++) {
        const nidx = twistMove[t18 + m] * 495 + sliceMove[s18 + m];
        if (dist[nidx] === 255) { dist[nidx] = d; queue[tail++] = nidx; }
      }
    }
    pruneTwistSlice = dist;
  }
  {
    const size = 2048 * 495;
    const dist = new Uint8Array(size).fill(255);
    const queue = new Int32Array(size);
    let head = 0, tail = 0;
    dist[SLICE_SOLVED] = 0;
    queue[tail++] = SLICE_SOLVED;
    while (head < tail) {
      const idx = queue[head++];
      const d = dist[idx] + 1;
      const f18 = ((idx / 495) | 0) * 18, s18 = (idx % 495) * 18;
      for (let m = 0; m < 18; m++) {
        const nidx = flipMove[f18 + m] * 495 + sliceMove[s18 + m];
        if (dist[nidx] === 255) { dist[nidx] = d; queue[tail++] = nidx; }
      }
    }
    pruneFlipSlice = dist;
  }
  {
    const size = 40320 * 24;
    const dist = new Uint8Array(size).fill(255);
    const queue = new Int32Array(size);
    let head = 0, tail = 0;
    dist[0] = 0;
    queue[tail++] = 0;
    while (head < tail) {
      const idx = queue[head++];
      const d = dist[idx] + 1;
      const c10 = ((idx / 24) | 0) * 10, s10 = (idx % 24) * 10;
      for (let pm = 0; pm < 10; pm++) {
        const nidx = cornerMove[c10 + pm] * 24 + slicePermMove[s10 + pm];
        if (dist[nidx] === 255) { dist[nidx] = d; queue[tail++] = nidx; }
      }
    }
    pruneCornerSlice = dist;
  }
  {
    const size = 40320 * 24;
    const dist = new Uint8Array(size).fill(255);
    const queue = new Int32Array(size);
    let head = 0, tail = 0;
    dist[0] = 0;
    queue[tail++] = 0;
    while (head < tail) {
      const idx = queue[head++];
      const d = dist[idx] + 1;
      const e10 = ((idx / 24) | 0) * 10, s10 = (idx % 24) * 10;
      for (let pm = 0; pm < 10; pm++) {
        const nidx = udEdgeMove[e10 + pm] * 24 + slicePermMove[s10 + pm];
        if (dist[nidx] === 255) { dist[nidx] = d; queue[tail++] = nidx; }
      }
    }
    pruneEdgeSlice = dist;
  }
}

const lbPhase1 = (twist, flip, slice) =>
  Math.max(pruneTwistSlice[twist * 495 + slice], pruneFlipSlice[flip * 495 + slice]);
const lbPhase2 = (corner, udEdge, slicePerm) =>
  Math.max(pruneCornerSlice[corner * 24 + slicePerm], pruneEdgeSlice[udEdge * 24 + slicePerm]);

// ---------------------------------------------------------------------------
// Search. All budgets are node counts. `S` holds the per-cube search state.

const IMPROVE_BUDGET = 16000000; // nodes of improvement search per cube
const PROCESS_RESERVE = 1500000; // nodes kept back from collection for phase-2 searches
const LEAF_BUDGET = 200000;      // nodes one phase-2 solve may spend
const MAX_PHASE1 = 11;           // phase-1 lengths collected in the main round

const S = {
  nodes: 0,
  budget: 0,
  aborted: false,
  leafStart: 0,
  leafAborted: false,
  cache: new Map(), // phase-2 state -> {moves, len} or {provenLB}
  best: 0,          // best total length so far (original cube)
  bestMoves: null,  // best solution for the original cube
  original: null,
};

function phase2CoordsOf(cube) {
  return {
    corner: permOf(cube.cp),
    udEdge: permOf(cube.ep.slice(0, 8)),
    slicePerm: permOf(cube.ep.slice(8).map((v) => v - 8)),
  };
}

function inG1(cube) {
  for (let i = 0; i < 8; i++) if (cube.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (cube.eo[i] !== 0) return false;
  for (let i = 8; i < 12; i++) if (cube.ep[i] < 8) return false;
  return true;
}

// Depth-limited phase-2 DFS. Returns true when a solution is on `stack`.
// Candidate moves are tried in order of the lower bound they lead to, so
// at a bound that admits a solution the search walks toward the solved
// state first and finds one early.
function dfs2(corner, udEdge, slicePerm, depth, bound, prevFace, stack) {
  S.nodes++;
  if (S.nodes > S.budget) { S.aborted = true; return false; }
  if (S.nodes - S.leafStart > LEAF_BUDGET) { S.leafAborted = true; return false; }
  const lb = lbPhase2(corner, udEdge, slicePerm);
  if (depth + lb > bound) return false;
  if (lb === 0) return true;
  if (depth === bound) return false;
  const cands = [];
  for (let pm = 0; pm < 10; pm++) {
    const m = PHASE2_MOVES[pm];
    const face = faceOf(m);
    if (face === prevFace) continue;
    if (prevFace >= 0 && axisOf(face) === axisOf(prevFace) && face < prevFace) continue;
    const nc = cornerMove[corner * 10 + pm];
    const ne = udEdgeMove[udEdge * 10 + pm];
    const ns = slicePermMove[slicePerm * 10 + pm];
    const nlb = lbPhase2(nc, ne, ns);
    if (depth + 1 + nlb > bound) continue;
    cands.push([nlb, pm, nc, ne, ns, face]);
  }
  cands.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  for (const cand of cands) {
    stack.push(PHASE2_MOVES[cand[1]]);
    if (dfs2(cand[2], cand[3], cand[4], depth + 1, bound, cand[5], stack)) return true;
    stack.pop();
    if (S.aborted || S.leafAborted) return false;
  }
  return false;
}

// Optimal phase-2 solution of length <= limit, or null, by iterative
// deepening from the pruning bound. Searching bound by bound keeps the
// explored tree close to the size of the smallest bound that admits a
// solution; a single search at `limit` would wander a far larger tree
// when the optimal length is well below the limit. Optimal solutions and
// proven lower bounds are cached per phase-2 state.
function searchPhase2(corner, udEdge, slicePerm, limit) {
  const key = (corner * 40320 + udEdge) * 24 + slicePerm;
  const cached = S.cache.get(key);
  if (cached && cached.moves) return cached.moves;
  let startBound = lbPhase2(corner, udEdge, slicePerm);
  if (cached && cached.provenLB > startBound) startBound = cached.provenLB;
  if (startBound > limit) return null;
  S.leafStart = S.nodes;
  for (let bound = startBound; bound <= limit; bound++) {
    S.leafAborted = false;
    const stack = [];
    if (dfs2(corner, udEdge, slicePerm, 0, bound, -1, stack)) {
      const moves = stack.slice();
      S.cache.set(key, { moves, len: moves.length });
      return moves;
    }
    if (S.aborted || S.leafAborted) {
      S.cache.set(key, { provenLB: bound });
      return null;
    }
    S.cache.set(key, { provenLB: bound + 1 });
  }
  return null;
}

// ---------------------------------------------------------------------------
// Whole-cube rotations. Conjugating the cube by a rotation that moves the
// U/D axis to another axis gives a genuinely different two-phase
// decomposition (phase 1 then aims at a different subgroup), so the solver
// searches three axes, each for the cube and its inverse: six orientations.
// A solution found in a rotated frame maps back by renaming its faces with
// the inverse rotation; every mapped candidate is replayed on the original
// cube before it is accepted, so a wrong mapping could never slip through.

const DIRV = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const FACELET_POS = [];
const FACELET_NORM = [];
for (let f = 0; f < 6; f++) {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      let p;
      if (f === 0) p = [c - 1, 1, r - 1];
      else if (f === 3) p = [c - 1, -1, 1 - r];
      else if (f === 2) p = [c - 1, 1 - r, 1];
      else if (f === 5) p = [1 - c, 1 - r, -1];
      else if (f === 4) p = [-1, 1 - r, c - 1];
      else p = [1, 1 - r, 1 - c];
      FACELET_POS.push(p);
      FACELET_NORM.push(DIRV[f]);
    }
  }
}
const FACELET_LOOKUP = new Map();
for (let i = 0; i < 54; i++) {
  FACELET_LOOKUP.set(FACELET_POS[i].join(',') + '|' + FACELET_NORM[i].join(','), i);
}

const ROTATIONS = [
  { fn: (v) => v, backFace: null },
  { fn: (v) => [v[0], v[2], -v[1]], backFace: null },
  { fn: (v) => [-v[1], v[0], v[2]], backFace: null },
];
for (const rot of ROTATIONS) {
  if (!rot.backFace && rot !== ROTATIONS[0]) {
    rot.backFace = [];
    for (let f2 = 0; f2 < 6; f2++) {
      for (let f = 0; f < 6; f++) {
        const d = rot.fn(DIRV[f]);
        if (d[0] === DIRV[f2][0] && d[1] === DIRV[f2][1] && d[2] === DIRV[f2][2]) rot.backFace[f2] = f;
      }
    }
  }
}

function conjugateFacelets(s, rotFn) {
  const raw = new Array(54);
  for (let i = 0; i < 54; i++) {
    const p = rotFn(FACELET_POS[i]);
    const n = rotFn(FACELET_NORM[i]);
    raw[FACELET_LOOKUP.get(p.join(',') + '|' + n.join(','))] = s[i];
  }
  const relabel = {};
  for (let f = 0; f < 6; f++) {
    const d = rotFn(DIRV[f]);
    for (let f2 = 0; f2 < 6; f2++) {
      if (d[0] === DIRV[f2][0] && d[1] === DIRV[f2][1] && d[2] === DIRV[f2][2]) relabel[FACES[f]] = FACES[f2];
    }
  }
  return raw.map((ch) => relabel[ch]).join('');
}

function mapBack(moves, ori) {
  let ms = ori.isInverse ? invertSequence(moves) : moves.slice();
  if (ori.backFace) ms = ms.map((m) => ori.backFace[faceOf(m)] * 3 + (m % 3));
  return reduceMoves(ms);
}

// Record a candidate solution (in the orientation being searched) when it
// beats the current best for the original cube. Every candidate is replayed
// on the original cube before it is accepted.
function considerCandidate(orientationMoves, ori) {
  const reduced = reduceMoves(orientationMoves);
  if (reduced.length >= S.best) return;
  const originalMoves = mapBack(reduced, ori);
  if (originalMoves.length >= S.best) return;
  if (!solvesCube(S.original, originalMoves)) return;
  S.best = originalMoves.length;
  S.bestMoves = originalMoves;
}

const MOVE_FACE = [];
for (let m = 0; m < 18; m++) MOVE_FACE.push((m / 3) | 0);

// Enumerate phase-1 solutions. With anyDepth false only solutions of
// exactly `bound` moves are reported; with anyDepth true every solution
// of at most `bound` moves is reported (in one traversal).
function dfs1(twist, flip, slice, depth, bound, prevFace, stack, cube, isInverse, onLeaf, anyDepth = false) {
  S.nodes++;
  if (S.nodes > S.budget) { S.aborted = true; return; }
  let lb = pruneTwistSlice[twist * 495 + slice];
  const lbF = pruneFlipSlice[flip * 495 + slice];
  if (lbF > lb) lb = lbF;
  if (depth + lb > bound) return;
  const t18 = twist * 18, f18 = flip * 18, s18 = slice * 18;
  const prevAxis = prevFace % 3;
  if (lb === 0) {
    if (anyDepth || depth === bound) onLeaf(stack.slice());
    if (depth === bound) return;
    // A phase-1 sequence may pass through G1 and leave it again: the
    // excursion can reach a G1 state whose phase 2 is shorter than any
    // first-entry leaf offers. Expand only moves that leave G1; moves
    // that stay in G1 would duplicate the leaf just recorded plus a
    // phase-2 prefix, which phase-2 search already explores.
    for (let m = 0; m < 18; m++) {
      const face = MOVE_FACE[m];
      if (face === prevFace) continue;
      if (prevFace >= 0 && face % 3 === prevAxis && face < prevFace) continue;
      const nt = twistMove[t18 + m], nf = flipMove[f18 + m], ns = sliceMove[s18 + m];
      if (nt === 0 && nf === 0 && ns === SLICE_SOLVED) continue;
      stack.push(m);
      dfs1(nt, nf, ns, depth + 1, bound, face, stack, cube, isInverse, onLeaf, anyDepth);
      stack.pop();
      if (S.aborted) return;
    }
    return;
  }
  if (depth === bound) return;
  for (let m = 0; m < 18; m++) {
    const face = MOVE_FACE[m];
    if (face === prevFace) continue;
    if (prevFace >= 0 && face % 3 === prevAxis && face < prevFace) continue;
    stack.push(m);
    dfs1(
      twistMove[t18 + m],
      flipMove[f18 + m],
      sliceMove[s18 + m],
      depth + 1, bound, face, stack, cube, isInverse, onLeaf, anyDepth,
    );
    stack.pop();
    if (S.aborted) return;
  }
}

// First two-phase solution with total <= maxTotal, or null. This is the
// safety net behind improvement search.
function firstSolution(cube, maxTotal) {
  const twist = twistOf(cube.co), flip = flipOf(cube.eo), slice = sliceOf(cube.ep);
  const lb1 = lbPhase1(twist, flip, slice);
  for (let d1 = lb1; d1 <= 12 && d1 <= maxTotal; d1++) {
    let found = null;
    dfs1(twist, flip, slice, 0, d1, -1, [], cube, false, (phase1Moves) => {
      if (found) return;
      const after = cloneCube(cube);
      for (const m of phase1Moves) applyMove(after, m);
      if (!inG1(after)) return;
      const { corner, udEdge, slicePerm } = phase2CoordsOf(after);
      if (d1 + lbPhase2(corner, udEdge, slicePerm) > maxTotal) return;
      const phase2Moves = searchPhase2(corner, udEdge, slicePerm, maxTotal - d1);
      if (phase2Moves) found = reduceMoves(phase1Moves.concat(phase2Moves));
    });
    if (found) return found;
    if (S.aborted) return null;
  }
  return null;
}

function solveCube(cube) {
  if (isSolved(cube)) return [];
  S.nodes = 0;
  S.aborted = false;
  S.cache = new Map();
  S.original = cube;
  S.best = 31;
  S.bestMoves = null;

  // Six orientations: three rotation axes, each with the cube and its
  // inverse. The first entry is the cube itself.
  const orientations = [];
  const facelets = toFacelets(cube);
  for (const rot of ROTATIONS) {
    const conj = parseFacelets(conjugateFacelets(facelets, rot.fn));
    if (!conj) continue;
    orientations.push({ cube: conj, isInverse: false, backFace: rot.backFace });
    orientations.push({ cube: inverseCube(conj), isInverse: true, backFace: rot.backFace });
  }
  if (orientations.length === 0) orientations.push({ cube, isInverse: false, backFace: null });

  // Improvement search. Collect phase-1 leaves for every orientation,
  // sort them by the lower bound on their total length (phase-1 length
  // plus the phase-2 pruning bound), then solve phase 2 optimally for the
  // most promising leaves first. As the best total drops, leaves whose
  // bound can no longer beat it are skipped without a phase-2 search.
  const globalBudget = S.nodes + IMPROVE_BUDGET;
  S.aborted = false;
  const lb1Of = orientations.map((o) =>
    lbPhase1(twistOf(o.cube.co), flipOf(o.cube.eo), sliceOf(o.cube.ep)));

  const recordLeaf = (ori, oriIndex, out) => (phase1Moves) => {
    const after = cloneCube(ori.cube);
    for (const m of phase1Moves) applyMove(after, m);
    if (!inG1(after)) return;
    const { corner, udEdge, slicePerm } = phase2CoordsOf(after);
    const lb2 = lbPhase2(corner, udEdge, slicePerm);
    const d1 = phase1Moves.length;
    out.push({
      d1, lb2, totalLB: d1 + lb2, moves: phase1Moves,
      corner, udEdge, slicePerm, ori, oriIndex,
    });
  };

  // Collect every phase-1 leaf of length <= maxD1 in one traversal.
  const collectUpTo = (ori, oriIndex, maxD1, out) => {
    dfs1(
      twistOf(ori.cube.co), flipOf(ori.cube.eo), sliceOf(ori.cube.ep),
      0, maxD1, -1, [], ori.cube, ori.isInverse,
      recordLeaf(ori, oriIndex, out), true,
    );
  };

  // Collect phase-1 leaves of exactly d1 moves.
  const collectExact = (ori, oriIndex, d1, out) => {
    dfs1(
      twistOf(ori.cube.co), flipOf(ori.cube.eo), sliceOf(ori.cube.ep),
      0, d1, -1, [], ori.cube, ori.isInverse,
      recordLeaf(ori, oriIndex, out), false,
    );
  };

  const processLeaves = (leaves) => {
    leaves.sort((a, b) => {
      if (a.totalLB !== b.totalLB) return a.totalLB - b.totalLB;
      if (a.d1 !== b.d1) return a.d1 - b.d1;
      if (a.oriIndex !== b.oriIndex) return a.oriIndex - b.oriIndex;
      for (let i = 0; i < a.moves.length; i++) {
        if (a.moves[i] !== b.moves[i]) return a.moves[i] - b.moves[i];
      }
      return 0;
    });
    for (const leaf of leaves) {
      if (S.aborted) return;
      // Merging at the phase junction can save at most 2 moves.
      if (leaf.totalLB > S.best + 1) break;
      const limit = Math.min(18, S.best - leaf.d1 + 1);
      if (limit < leaf.lb2) continue;
      const phase2Moves = searchPhase2(leaf.corner, leaf.udEdge, leaf.slicePerm, limit);
      if (phase2Moves) considerCandidate(leaf.moves.concat(phase2Moves), leaf.ori);
    }
  };

  // Rounds by axis pair (cube + inverse). Each round collects its leaves
  // under a sub-budget, then processes them with the remaining budget, so
  // collection can never starve the phase-2 searches that use the leaves.
  // The rotated axes run only while the best total is still above 18:
  // collecting an axis costs millions of nodes, and below that length the
  // expected gain is a move at most.
  const pairs = [[0, 1], [2, 3], [4, 5]].filter((p) => p[0] < orientations.length);
  for (let pi = 0; pi < pairs.length; pi++) {
    if (S.nodes >= globalBudget) break;
    if (pi > 0 && S.best <= 18) break;
    const leaves = [];
    for (const oi of pairs[pi]) {
      if (oi >= orientations.length) continue;
      if (S.nodes >= globalBudget - PROCESS_RESERVE) break;
      S.budget = Math.min(globalBudget - PROCESS_RESERVE, S.nodes + 5000000);
      S.aborted = false;
      collectUpTo(orientations[oi], oi, MAX_PHASE1, leaves);
    }
    S.budget = globalBudget;
    S.aborted = false;
    processLeaves(leaves);
  }

  // Longer phase-1 lengths, one orientation at a time (most promising
  // first), while the best total is still above 20 and budget remains.
  // Enumerating these lengths costs far more nodes than the main rounds,
  // so each orientation is collected under its own sub-budget and
  // processed before the next one starts.
  const oriOrder = orientations.map((_, i) => i).sort((a, b) => lb1Of[a] - lb1Of[b] || a - b);
  for (const d1 of [12, 13]) {
    for (const oi of oriOrder) {
      if (S.nodes >= globalBudget) break;
      if (S.best <= 20) break;
      if (d1 < lb1Of[oi]) continue;
      if (d1 > S.best + 1) continue;
      const leaves = [];
      if (S.nodes >= globalBudget - PROCESS_RESERVE) break;
      S.budget = Math.min(globalBudget - PROCESS_RESERVE, S.nodes + 8000000);
      S.aborted = false;
      collectExact(orientations[oi], oi, d1, leaves);
      S.budget = globalBudget;
      S.aborted = false;
      processLeaves(leaves);
    }
    if (S.nodes >= globalBudget || S.best <= 20) break;
  }

  // Safety net: if improvement search somehow left no solution, or none
  // at most 22 moves, fall back to a plain first-solution search (<= 22
  // if one exists at that length, then <= 26, then <= 30, which
  // two-phase always reaches). No cube may go unanswered.
  if (!S.bestMoves || S.best > 22) {
    for (const maxTotal of [22, 26, 30]) {
      if (S.bestMoves && maxTotal >= S.best) break;
      S.budget = S.nodes + 4000000;
      S.aborted = false;
      const sol = firstSolution(cube, maxTotal);
      if (sol && solvesCube(cube, sol) && sol.length < S.best) {
        S.best = sol.length;
        S.bestMoves = sol;
        break;
      }
    }
  }

  return S.bestMoves && solvesCube(cube, S.bestMoves) ? S.bestMoves : null;
}

// ---------------------------------------------------------------------------

function main() {
  buildMoveTables();
  buildPruneTables();
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(inputDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  for (const id of ids) {
    const text = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8');
    const cube = parseFacelets(text.replace(/\s+/g, ''));
    let moves = [];
    if (cube) {
      const sol = solveCube(cube);
      if (sol) moves = sol;
    }
    const names = moves.map((m) => FACES[faceOf(m)] + ['', '2', "'"][m % 3]);
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), names.join(' ') + '\n');
  }
}

main();
