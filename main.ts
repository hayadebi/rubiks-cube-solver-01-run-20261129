// Rubik's Cube solver: an original implementation of Kociemba's two-phase algorithm.
// Coordinates, move tables and pruning tables are all generated deterministically at
// run time from the cubie model below. Search budgets are counted in visited nodes,
// never in wall-clock time, so two runs on the same input produce identical output.
// Only Node's standard library is used and nothing is read except the input set.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cubie model. Faces are numbered 0..5 in the order U, R, F, D, L, B.
// Corners are numbered URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB (0..7) and
// edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR (0..11); the last
// four edges are the middle-slice edges. A move number is face * 3 + power,
// power 0 = clockwise quarter, 1 = half, 2 = counter-clockwise quarter.
// ---------------------------------------------------------------------------

const FACE_NAMES = 'URFDLB';

// The six clockwise quarter turns as cubie permutations / orientation deltas.
// Applying move m to a cube c means, for every position `to`:
//   cp[to] = c.cp[move.cp[to]],  co[to] = (c.co[move.cp[to]] + move.co[to]) mod 3
// and analogously for edges with mod 2. These tables state the geometry of a
// 3x3x3 cube: which cubies a turn of each face carries where.
const MOVE_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const MOVE_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const MOVE_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const MOVE_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

interface Cubie {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

function identityCubie(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

/** Returns a new cube equal to `c` after move number `m`. */
function applyMove(c: Cubie, m: number): Cubie {
  const face = (m / 3) | 0;
  const power = m % 3;
  const out: Cubie = {
    cp: c.cp.slice(),
    co: c.co.slice(),
    ep: c.ep.slice(),
    eo: c.eo.slice(),
  };
  const mcp = MOVE_CP[face];
  const mco = MOVE_CO[face];
  const mep = MOVE_EP[face];
  const meo = MOVE_EO[face];
  for (let rep = 0; rep <= power; rep++) {
    const cp = new Array<number>(8);
    const co = new Array<number>(8);
    const ep = new Array<number>(12);
    const eo = new Array<number>(12);
    for (let to = 0; to < 8; to++) {
      const from = mcp[to];
      cp[to] = out.cp[from];
      co[to] = (out.co[from] + mco[to]) % 3;
    }
    for (let to = 0; to < 12; to++) {
      const from = mep[to];
      ep[to] = out.ep[from];
      eo[to] = (out.eo[from] + meo[to]) % 2;
    }
    out.cp = cp;
    out.co = co;
    out.ep = ep;
    out.eo = eo;
  }
  return out;
}

function applyMoves(c: Cubie, moves: ArrayLike<number>, count: number): Cubie {
  let out = c;
  for (let i = 0; i < count; i++) out = applyMove(out, moves[i]);
  return out;
}

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Facelet parsing. The facelet string lists faces U, R, F, D, L, B, nine
// facelets each, row by row as seen from outside that face.
// ---------------------------------------------------------------------------

const faceletIndex = (face: string, n: number): number =>
  9 * FACE_NAMES.indexOf(face) + n - 1;

const CORNER_FACELET: number[][] = [
  [faceletIndex('U', 9), faceletIndex('R', 1), faceletIndex('F', 3)],
  [faceletIndex('U', 7), faceletIndex('F', 1), faceletIndex('L', 3)],
  [faceletIndex('U', 1), faceletIndex('L', 1), faceletIndex('B', 3)],
  [faceletIndex('U', 3), faceletIndex('B', 1), faceletIndex('R', 3)],
  [faceletIndex('D', 3), faceletIndex('F', 9), faceletIndex('R', 7)],
  [faceletIndex('D', 1), faceletIndex('L', 9), faceletIndex('F', 7)],
  [faceletIndex('D', 7), faceletIndex('B', 9), faceletIndex('L', 7)],
  [faceletIndex('D', 9), faceletIndex('R', 9), faceletIndex('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [faceletIndex('U', 6), faceletIndex('R', 2)],
  [faceletIndex('U', 8), faceletIndex('F', 2)],
  [faceletIndex('U', 4), faceletIndex('L', 2)],
  [faceletIndex('U', 2), faceletIndex('B', 2)],
  [faceletIndex('D', 6), faceletIndex('R', 8)],
  [faceletIndex('D', 2), faceletIndex('F', 8)],
  [faceletIndex('D', 4), faceletIndex('L', 8)],
  [faceletIndex('D', 8), faceletIndex('B', 8)],
  [faceletIndex('F', 6), faceletIndex('R', 4)],
  [faceletIndex('F', 4), faceletIndex('L', 6)],
  [faceletIndex('B', 6), faceletIndex('L', 4)],
  [faceletIndex('B', 4), faceletIndex('R', 6)],
];
const CORNER_COLORS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLORS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** Parses a 54-letter facelet string into cubie form; throws on bad input. */
function parseFacelets(s: string): Cubie {
  if (!/^[URFDLB]{54}$/.test(s)) throw new Error('cube.txt is not a 54-letter facelet string');
  for (let i = 0; i < 6; i++) {
    if (s[9 * i + 4] !== FACE_NAMES[i]) throw new Error('cube.txt has a wrong centre facelet');
  }
  const cube = identityCubie();
  const seenCorners = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) throw new Error('cube.txt names no corner orientation');
    const first = s[CORNER_FACELET[i][ori]];
    const second = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const third = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLORS.findIndex(
      (cc) => cc[0] === first && cc[1] === second && cc[2] === third,
    );
    if (j < 0 || seenCorners.has(j)) throw new Error('cube.txt names no corner permutation');
    seenCorners.add(j);
    cube.cp[i] = j;
    cube.co[i] = ori;
  }
  const seenEdges = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLORS.findIndex((ec) => ec[0] === a && ec[1] === b);
    let ori = 0;
    if (j < 0) {
      j = EDGE_COLORS.findIndex((ec) => ec[0] === b && ec[1] === a);
      ori = 1;
    }
    if (j < 0 || seenEdges.has(j)) throw new Error('cube.txt names no edge permutation');
    seenEdges.add(j);
    cube.ep[i] = j;
    cube.eo[i] = ori;
  }
  return cube;
}

// ---------------------------------------------------------------------------
// Coordinates. Phase 1 uses corner twist (3^7 = 2187), edge flip (2^11 =
// 2048) and the slice position set (C(12,4) = 495). Phase 2 uses corner
// permutation (8! = 40320), the permutation of the eight non-slice edges
// (8! = 40320) and the slice-edge permutation (4! = 24).
// ---------------------------------------------------------------------------

const TWIST_COUNT = 2187;
const FLIP_COUNT = 2048;
const SLICE_COUNT = 495;
const CORNER_COUNT = 40320;
const EDGE_COUNT = 40320;
const SLICE_PERM_COUNT = 24;
const SLICE_SOLVED = 494; // slice edges on positions 8,9,10,11

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM: number[][] = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push(new Array<number>(13).fill(0));
  BINOM[n][0] = 1;
  BINOM[n][n] = 1;
  for (let k = 1; k < n; k++) BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
}
const binom = (n: number, k: number): number =>
  k < 0 || k > n || n < 0 ? 0 : BINOM[n][k];

function twistCoord(co: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + co[i];
  return v;
}
function twistCubie(coord: number): Cubie {
  const cube = identityCubie();
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    cube.co[i] = coord % 3;
    sum += cube.co[i];
    coord = (coord / 3) | 0;
  }
  cube.co[7] = (3 - (sum % 3)) % 3;
  return cube;
}
function flipCoord(eo: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + eo[i];
  return v;
}
function flipCubie(coord: number): Cubie {
  const cube = identityCubie();
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    cube.eo[i] = coord % 2;
    sum += cube.eo[i];
    coord = (coord / 2) | 0;
  }
  cube.eo[11] = (2 - (sum % 2)) % 2;
  return cube;
}
function sliceCoord(ep: ArrayLike<number>): number {
  let v = 0;
  let k = 0;
  for (let pos = 0; pos < 12; pos++) {
    if (ep[pos] >= 8) {
      k++;
      v += binom(pos, k);
    }
  }
  return v;
}
function sliceCubie(coord: number): Cubie {
  const cube = identityCubie();
  const positions: number[] = [];
  let rest = coord;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (binom(p + 1, k) <= rest) p++;
    positions.push(p);
    rest -= binom(p, k);
  }
  positions.reverse();
  const isSlicePos = new Array<boolean>(12).fill(false);
  for (const p of positions) isSlicePos[p] = true;
  let sliceCubieIdx = 8;
  let otherCubieIdx = 0;
  for (let pos = 0; pos < 12; pos++) {
    cube.ep[pos] = isSlicePos[pos] ? sliceCubieIdx++ : otherCubieIdx++;
  }
  return cube;
}
function permCoord(p: ArrayLike<number>, n: number): number {
  let v = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    v += smaller * FACT[n - 1 - i];
  }
  return v;
}
function permFromCoord(coord: number, n: number, offset: number): number[] {
  const available: number[] = [];
  for (let i = 0; i < n; i++) available.push(i + offset);
  const out: number[] = [];
  let rest = coord;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (rest / f) | 0;
    rest -= idx * f;
    out.push(available[idx]);
    available.splice(idx, 1);
  }
  return out;
}
function cornerCoord(cp: ArrayLike<number>): number {
  return permCoord(cp, 8);
}
function cornerCubie(coord: number): Cubie {
  const cube = identityCubie();
  cube.cp = permFromCoord(coord, 8, 0);
  return cube;
}
function edgeCoord(ep: ArrayLike<number>): number {
  return permCoord(ep, 8);
}
function edgeCubie(coord: number): Cubie {
  const cube = identityCubie();
  const head = permFromCoord(coord, 8, 0);
  for (let i = 0; i < 8; i++) cube.ep[i] = head[i];
  return cube;
}
function slicePermCoord(ep: ArrayLike<number>): number {
  const tail = [ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8];
  return permCoord(tail, 4);
}
function slicePermCubie(coord: number): Cubie {
  const cube = identityCubie();
  const tail = permFromCoord(coord, 4, 8);
  for (let i = 0; i < 4; i++) cube.ep[8 + i] = tail[i];
  return cube;
}

// ---------------------------------------------------------------------------
// Move tables: for every coordinate value and every move, the coordinate of
// the representative cube after that move. Built once, deterministically.
// ---------------------------------------------------------------------------

const ALL_MOVES: number[] = [];
for (let m = 0; m < 18; m++) ALL_MOVES.push(m);
// Moves that keep the cube inside the phase-2 subgroup <U, D, R2, F2, L2, B2>.
const PHASE2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];

const twistMove = new Int32Array(TWIST_COUNT * 18);
const flipMove = new Int32Array(FLIP_COUNT * 18);
const sliceMove = new Int32Array(SLICE_COUNT * 18);
const cornerMove = new Int32Array(CORNER_COUNT * 18);
const edgeMove = new Int32Array(EDGE_COUNT * 18);
const slicePermMove = new Int32Array(SLICE_PERM_COUNT * 18);

function buildMoveTables(): void {
  for (let c = 0; c < TWIST_COUNT; c++) {
    const rep = twistCubie(c);
    for (const m of ALL_MOVES) twistMove[c * 18 + m] = twistCoord(applyMove(rep, m).co);
  }
  for (let c = 0; c < FLIP_COUNT; c++) {
    const rep = flipCubie(c);
    for (const m of ALL_MOVES) flipMove[c * 18 + m] = flipCoord(applyMove(rep, m).eo);
  }
  for (let c = 0; c < SLICE_COUNT; c++) {
    const rep = sliceCubie(c);
    for (const m of ALL_MOVES) sliceMove[c * 18 + m] = sliceCoord(applyMove(rep, m).ep);
  }
  for (let c = 0; c < CORNER_COUNT; c++) {
    const rep = cornerCubie(c);
    for (const m of ALL_MOVES) cornerMove[c * 18 + m] = cornerCoord(applyMove(rep, m).cp);
  }
  // Edge and slice-permutation coordinates are only meaningful under
  // phase-2 moves, so only those entries are ever read; fill just them.
  for (let c = 0; c < EDGE_COUNT; c++) {
    const rep = edgeCubie(c);
    for (const m of PHASE2_MOVES) edgeMove[c * 18 + m] = edgeCoord(applyMove(rep, m).ep);
  }
  for (let c = 0; c < SLICE_PERM_COUNT; c++) {
    const rep = slicePermCubie(c);
    for (const m of PHASE2_MOVES) {
      slicePermMove[c * 18 + m] = slicePermCoord(applyMove(rep, m).ep);
    }
  }
}

// ---------------------------------------------------------------------------
// Pruning tables: breadth-first distances over pairs of coordinates.
// ---------------------------------------------------------------------------

function buildPruning(
  aCount: number,
  bCount: number,
  aMove: Int32Array,
  bMove: Int32Array,
  moves: number[],
  startA: number,
  startB: number,
): Uint8Array {
  const size = aCount * bCount;
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  const start = startA * bCount + startB;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / bCount) | 0;
    const b = cur - a * bCount;
    const nextDist = dist[cur] + 1;
    for (const m of moves) {
      const na = aMove[a * 18 + m];
      const nb = bMove[b * 18 + m];
      const idx = na * bCount + nb;
      if (dist[idx] === 255) {
        dist[idx] = nextDist;
        queue[tail++] = idx;
      }
    }
  }
  return dist;
}

let pruneTwistSlice: Uint8Array;
let pruneFlipSlice: Uint8Array;
let pruneCornerSlice: Uint8Array;
let pruneEdgeSlice: Uint8Array;

function buildAllTables(): void {
  buildMoveTables();
  pruneTwistSlice = buildPruning(
    TWIST_COUNT, SLICE_COUNT, twistMove, sliceMove, ALL_MOVES, 0, SLICE_SOLVED,
  );
  pruneFlipSlice = buildPruning(
    FLIP_COUNT, SLICE_COUNT, flipMove, sliceMove, ALL_MOVES, 0, SLICE_SOLVED,
  );
  pruneCornerSlice = buildPruning(
    CORNER_COUNT, SLICE_PERM_COUNT, cornerMove, slicePermMove, PHASE2_MOVES, 0, 0,
  );
  pruneEdgeSlice = buildPruning(
    EDGE_COUNT, SLICE_PERM_COUNT, edgeMove, slicePermMove, PHASE2_MOVES, 0, 0,
  );
}

function phase1Heuristic(twist: number, flip: number, slice: number): number {
  const a = pruneTwistSlice[twist * SLICE_COUNT + slice];
  const b = pruneFlipSlice[flip * SLICE_COUNT + slice];
  return a > b ? a : b;
}
function phase2Heuristic(corner: number, edge: number, slicePerm: number): number {
  const a = pruneCornerSlice[corner * SLICE_PERM_COUNT + slicePerm];
  const b = pruneEdgeSlice[edge * SLICE_PERM_COUNT + slicePerm];
  return a > b ? a : b;
}

// ---------------------------------------------------------------------------
// Search. Phase 1 is enumerated by increasing depth; every state that lies
// in the phase-2 subgroup is handed to an IDA* phase-2 search. A first
// solution (at most 22 moves) is secured first, then the enumeration keeps
// going under a node budget, tightening the best total length whenever a
// shorter combined solution appears. All budgets are node counts, so the
// search is fully deterministic.
// ---------------------------------------------------------------------------

let NODE1_LIMIT = 25_000_000;
let NODE2_LIMIT = 40_000_000;

let nodes1 = 0;
let nodes2 = 0;
let budgetExceeded = false;
let stopEnumeration = false;

const path1 = new Int32Array(16);
const path2 = new Int32Array(24);

function moveAllowed(face: number, lastFace: number): boolean {
  if (lastFace < 0) return true;
  const last = (lastFace / 3) | 0;
  if (face === last) return false;
  // Consecutive turns of opposite faces commute, so keep only one order.
  if (face === (last + 3) % 6 && face < last) return false;
  return true;
}

function dfsPhase2(
  corner: number,
  edge: number,
  slicePerm: number,
  depth: number,
  lastFace: number,
  pos: number,
): boolean {
  nodes2++;
  if (nodes2 > NODE2_LIMIT) {
    budgetExceeded = true;
    return false;
  }
  if (depth === 0) return corner === 0 && edge === 0 && slicePerm === 0;
  if (phase2Heuristic(corner, edge, slicePerm) > depth) return false;
  for (const m of PHASE2_MOVES) {
    const face = (m / 3) | 0;
    if (!moveAllowed(face, lastFace)) continue;
    // Merging across the phase boundary: a phase-2 move on the same face
    // as the last phase-1 move would merge into a single move.
    if (pos === 0 && lastFace >= 0 && face === ((lastFace / 3) | 0)) continue;
    path2[pos] = m;
    const found = dfsPhase2(
      cornerMove[corner * 18 + m],
      edgeMove[edge * 18 + m],
      slicePermMove[slicePerm * 18 + m],
      depth - 1,
      m,
      pos + 1,
    );
    if (found) return true;
    if (budgetExceeded) return false;
  }
  return false;
}

/** Shortest phase-2 solution of at most maxDepth moves, or -1. */
function solvePhase2(
  corner: number,
  edge: number,
  slicePerm: number,
  lastPhase1Face: number,
  maxDepth: number,
): number {
  if (corner === 0 && edge === 0 && slicePerm === 0) return 0;
  const h = phase2Heuristic(corner, edge, slicePerm);
  for (let d = h; d <= maxDepth; d++) {
    // The lastFace argument carries the phase-1 tail so the boundary
    // merge rule above can see it; pos 0 marks the boundary.
    if (dfsPhase2(corner, edge, slicePerm, d, lastPhase1Face, 0)) return d;
    if (budgetExceeded) return -1;
  }
  return -1;
}

interface SolverState {
  origin: Cubie;
  best: number[];
  improving: boolean;
  firstCap: number;
}

let solver: SolverState;

function handlePhase1Leaf(depthUsed: number): void {
  const after = applyMoves(solver.origin, path1, depthUsed);
  const corner = cornerCoord(after.cp);
  const edge = edgeCoord(after.ep);
  const slicePerm = slicePermCoord(after.ep);
  const lastFace = depthUsed > 0 ? path1[depthUsed - 1] : -1;
  if (!solver.improving) {
    const limit = solver.firstCap - depthUsed;
    if (limit < 0) return;
    const len2 = solvePhase2(corner, edge, slicePerm, lastFace, limit);
    if (len2 >= 0) {
      solver.best = [];
      for (let i = 0; i < depthUsed; i++) solver.best.push(path1[i]);
      for (let i = 0; i < len2; i++) solver.best.push(path2[i]);
      stopEnumeration = true;
    }
    return;
  }
  const limit = solver.best.length - 1 - depthUsed;
  if (limit < 0) return;
  if (corner === 0 && edge === 0 && slicePerm === 0) {
    if (depthUsed < solver.best.length) {
      solver.best = [];
      for (let i = 0; i < depthUsed; i++) solver.best.push(path1[i]);
    }
    return;
  }
  if (depthUsed + phase2Heuristic(corner, edge, slicePerm) >= solver.best.length) return;
  const len2 = solvePhase2(corner, edge, slicePerm, lastFace, limit);
  if (len2 >= 0 && depthUsed + len2 < solver.best.length) {
    const next: number[] = [];
    for (let i = 0; i < depthUsed; i++) next.push(path1[i]);
    for (let i = 0; i < len2; i++) next.push(path2[i]);
    solver.best = next;
  }
}

function dfsPhase1(
  twist: number,
  flip: number,
  slice: number,
  depth: number,
  lastFace: number,
  pos: number,
): void {
  nodes1++;
  if (nodes1 > NODE1_LIMIT) {
    budgetExceeded = true;
    return;
  }
  if (stopEnumeration) return;
  if (depth === 0) {
    if (twist === 0 && flip === 0 && slice === SLICE_SOLVED) handlePhase1Leaf(pos);
    return;
  }
  if (phase1Heuristic(twist, flip, slice) > depth) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (!moveAllowed(face, lastFace)) continue;
    path1[pos] = m;
    dfsPhase1(
      twistMove[twist * 18 + m],
      flipMove[flip * 18 + m],
      sliceMove[slice * 18 + m],
      depth - 1,
      m,
      pos + 1,
    );
    if (stopEnumeration || budgetExceeded) return;
  }
}

/** Solves one cube; always returns a solution when one exists within caps. */
function solveTwoPhase(origin: Cubie): number[] {
  nodes1 = 0;
  nodes2 = 0;
  budgetExceeded = false;
  const twist0 = twistCoord(origin.co);
  const flip0 = flipCoord(origin.eo);
  const slice0 = sliceCoord(origin.ep);
  const h1 = phase1Heuristic(twist0, flip0, slice0);

  solver = { origin, best: [], improving: false, firstCap: 22 };

  // Phase A: secure a first solution, widening the total-length cap if the
  // narrow caps come up empty (two-phase theory guarantees one by 34).
  for (const cap of [22, 24, 28, 34]) {
    solver.firstCap = cap;
    stopEnumeration = false;
    for (let d1 = h1; d1 <= 12 && d1 <= cap; d1++) {
      dfsPhase1(twist0, flip0, slice0, d1, -1, 0);
      if (solver.best.length > 0 || budgetExceeded) break;
    }
    if (solver.best.length > 0 || budgetExceeded) break;
  }
  if (solver.best.length === 0) {
    // Fallback guarantee: restart with a fresh node budget and search the
    // full two-phase bound (phase 1 up to 12 moves, phase 2 up to 18,
    // total cap 30). Every cube state reaches the phase-2 subgroup within
    // 12 moves and every subgroup state solves within 18, so an exhaustive
    // pass at this cap always produces a solving move string; the main
    // search above only fails to find one if its shared budget ran out.
    nodes1 = 0;
    nodes2 = 0;
    budgetExceeded = false;
    solver.firstCap = 30;
    stopEnumeration = false;
    for (let d1 = h1; d1 <= 12; d1++) {
      dfsPhase1(twist0, flip0, slice0, d1, -1, 0);
      if (solver.best.length > 0 || budgetExceeded) break;
    }
  }
  if (solver.best.length === 0) {
    // Last resort (unreachable under the bound above unless the fallback
    // budget also ran out): answer empty rather than crash, so the other
    // instances are still answered.
    return [];
  }
  const firstSolution = solver.best.slice();

  // Phase B: keep enumerating phase-1 states by increasing depth and let
  // each leaf try to beat the incumbent total length, until the node
  // budget for this cube is spent.
  solver.improving = true;
  stopEnumeration = false;
  const maxD1 = Math.min(13, firstSolution.length - 1);
  for (let d1 = h1; d1 <= maxD1; d1++) {
    dfsPhase1(twist0, flip0, slice0, d1, -1, 0);
    if (budgetExceeded) break;
  }
  return solver.best.length > 0 ? solver.best : firstSolution;
}


// ---------------------------------------------------------------------------
// Inverse search. The inverse cube's two-phase decompositions differ from
// the original's, so solving it too and inverting the resulting move
// sequence (reverse order, quarter turns swapped) sometimes yields a
// shorter solution for the same cube. Any candidate is verified against
// the original cube before it is accepted.
// ---------------------------------------------------------------------------

function invertCube(c: Cubie): Cubie {
  const inv = identityCubie();
  const cpInv = new Array<number>(8);
  for (let i = 0; i < 8; i++) cpInv[c.cp[i]] = i;
  for (let i = 0; i < 8; i++) {
    inv.cp[i] = cpInv[i];
    const ori = c.co[cpInv[i]];
    inv.co[i] = ori === 0 ? 0 : 3 - ori;
  }
  const epInv = new Array<number>(12);
  for (let i = 0; i < 12; i++) epInv[c.ep[i]] = i;
  for (let i = 0; i < 12; i++) {
    inv.ep[i] = epInv[i];
    inv.eo[i] = c.eo[epInv[i]];
  }
  return inv;
}

function invertMove(m: number): number {
  const power = m % 3;
  return m - power + (power === 1 ? 1 : power === 0 ? 2 : 0);
}

function solveCube(origin: Cubie): number[] {
  NODE1_LIMIT = 22_000_000;
  NODE2_LIMIT = 40_000_000;
  let best = solveTwoPhase(origin);
  if (best.length === 0 || best.length > 19) {
    NODE1_LIMIT = 17_000_000;
    NODE2_LIMIT = 25_000_000;
    const invSolution = solveTwoPhase(invertCube(origin));
    NODE1_LIMIT = 22_000_000;
    NODE2_LIMIT = 40_000_000;
    if (invSolution.length > 0) {
      const candidate = invSolution.slice().reverse().map(invertMove);
      const check = applyMoves(origin, candidate, candidate.length);
      if (isSolved(check) && (best.length === 0 || candidate.length < best.length)) {
        best = candidate;
      }
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Entry point.
// ---------------------------------------------------------------------------

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildAllTables();

const moveSuffix = ["", '2', "'"];
function moveName(m: number): string {
  return FACE_NAMES[(m / 3) | 0] + moveSuffix[m % 3];
}

for (const id of readdirSync(INPUT_DIR).sort()) {
  const text = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const cube = parseFacelets(text);
  const solution = solveCube(cube);
  if (solution.length > 0) {
    const check = applyMoves(cube, solution, solution.length);
    if (!isSolved(check)) throw new Error('internal error: solution does not solve ' + id);
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), solution.map(moveName).join(' ') + '\n');
}
