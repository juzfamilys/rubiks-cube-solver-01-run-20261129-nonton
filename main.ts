// Rubik's Cube solver for rubiks-cube-solver-01-run-20261129 (@nonton).
//
// Herbert Kociemba's two-phase algorithm, implemented from scratch in this
// file: cubie model, coordinates (corner twist, edge flip, slice, corner and
// edge permutation, parity), move tables and pruning tables built at startup
// by breadth-first search, then an iterative-deepening phase-1 search into
// the subgroup <U, D, R2, F2, L2, B2> with a phase-2 search inside it.
//
// What makes this stronger than a first-solution two-phase solver: it does
// NOT stop at the first solution. For every phase-1 depth it enumerates
// many phase-1 solutions (each phase-2 search is optimal for its phase-1
// state), keeps the shortest total found, and repeats the search in several
// sweeps with the move order rotated, so each sweep samples different
// phase-1 states. It also tries the inverse cube, whose two-phase search
// explores a different tree, and keeps whichever side gives the shorter
// verified solution. A phase-2 attempt that would need very many nodes is
// abandoned in favour of the next phase-1 state: proving that one state
// has no short phase 2 is worth less than sampling another state.
//
// Deterministic by construction: every budget is a fixed node count, move
// order is fixed, there is no clock, no randomness and no environment read
// other than the input/output directory overrides the kit's starter uses.
// Every candidate solution is replayed on the cube before it is written.
//
// Usage: node main.ts  (reads /input/<id>/cube.txt, writes
// /output/<id>/solution.txt; MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
// override the directories, as in the kit's starter.)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const FACES = 'URFDLB';

// ---------------------------------------------------------------- cube model
// The six face turns as cubie permutations and orientation changes, faces
// U R F D L B. Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7), edges UR UF
// UL UB DR DF DL DB FR FL BL BR (0..11). A clockwise quarter turn as seen
// looking at the face. (These are the problem's move definitions, shared
// by the generator and the checker.)
const BASIC_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet positions (0-based) of each corner and edge, Kociemba's order
// U R F D L B, nine facelets a face, row by row as seen from outside.
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export interface Cubie {
  cp: Int8Array;
  co: Int8Array;
  ep: Int8Array;
  eo: Int8Array;
}

export function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Int8Array(8);
  const co = new Int8Array(8);
  const ep = new Int8Array(12);
  const eo = new Int8Array(12);
  const seenC = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const key = s[CORNER_FACELET[i][ori]] + s[CORNER_FACELET[i][(ori + 1) % 3]] + s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.indexOf(key);
    if (j < 0 || seenC[j]) return null;
    seenC[j] = 1;
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Uint8Array(12);
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.indexOf(b + a);
      o = 1;
    }
    if (j < 0 || seenE[j]) return null;
    seenE[j] = 1;
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

export function toFacelets(c: Cubie): string {
  const out: string[] = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  }
  return out.join('');
}

const NCP = new Int8Array(8);
const NCO = new Int8Array(8);
const NEP = new Int8Array(12);
const NEO = new Int8Array(12);

/** Applies one move (face * 3 + power) to a cubie in place. */
export function applyMove(c: Cubie, m: number): void {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  const cp = BASIC_CP[f];
  const co = BASIC_CO[f];
  const ep = BASIC_EP[f];
  const eo = BASIC_EO[f];
  for (let k = 0; k < times; k++) {
    for (let t = 0; t < 8; t++) {
      NCP[t] = c.cp[cp[t]];
      NCO[t] = (c.co[cp[t]] + co[t]) % 3;
    }
    c.cp.set(NCP);
    c.co.set(NCO);
    for (let t = 0; t < 12; t++) {
      NEP[t] = c.ep[ep[t]];
      NEO[t] = (c.eo[ep[t]] + eo[t]) % 2;
    }
    c.ep.set(NEP);
    c.eo.set(NEO);
  }
}

export function applyMoves(c: Cubie, moves: number[]): void {
  for (const m of moves) applyMove(c, m);
}

export function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

export function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

/** The inverse cube: the moves that undo it are the inverse of its own. */
export function inverseCubie(c: Cubie): Cubie {
  const cp = new Int8Array(8);
  const co = new Int8Array(8);
  const ep = new Int8Array(12);
  const eo = new Int8Array(12);
  for (let i = 0; i < 8; i++) {
    cp[c.cp[i]] = i;
    co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[c.ep[i]] = i;
    eo[c.ep[i]] = c.eo[i];
  }
  return { cp, co, ep, eo };
}

export function moveName(m: number): string {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

export function parseMoves(text: string): number[] | null {
  const out: number[] = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const mm = /^([URFDLB])([2']?)$/.exec(tok);
    if (mm === null) return null;
    out.push(FACES.indexOf(mm[1]) * 3 + (mm[2] === '' ? 0 : mm[2] === '2' ? 1 : 2));
  }
  return out;
}

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) {
    if (k === 0 || k === n) CNK[n][k] = 1;
    else if (k > n) CNK[n][k] = 0;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

function rotateLeft(a: Int8Array, l: number, r: number): void {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
}
function rotateRight(a: Int8Array, l: number, r: number): void {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
}

// Index of the partial permutation formed by pieces start..end among nPos
// positions: a combination part (which positions hold them) times a
// permutation part (their order). `our` is scratch of length end-start+1.
export function permGet(perm: ArrayLike<number>, start: number, end: number, fromEnd: boolean, nPos: number, our: Int8Array): number {
  const nOur = end - start;
  for (let i = 0; i <= nOur; i++) our[i] = -1;
  let a = 0;
  let b = 0;
  let x = 0;
  if (fromEnd) {
    for (let j = nPos - 1; j >= 0; j--) {
      if (start <= perm[j] && perm[j] <= end) {
        a += CNK[nPos - 1 - j][x + 1];
        our[nOur - x] = perm[j];
        x++;
      }
    }
  } else {
    for (let j = 0; j < nPos; j++) {
      if (start <= perm[j] && perm[j] <= end) {
        a += CNK[j][x + 1];
        our[x] = perm[j];
        x++;
      }
    }
  }
  for (let j = nOur; j >= 0; j--) {
    let k = 0;
    while (our[j] !== start + j) {
      rotateLeft(our, 0, j);
      k++;
    }
    b = (j + 1) * b + k;
  }
  return a * FACT[nOur + 1] + b;
}

export function permSet(index: number, start: number, end: number, fromEnd: boolean, nPos: number, perm: Int8Array, our: Int8Array): void {
  const nOur = end - start;
  for (let i = 0; i <= nOur; i++) our[i] = i + start;
  let b = index % FACT[nOur + 1];
  let a = (index / FACT[nOur + 1]) | 0;
  for (let j = 1; j <= nOur; j++) {
    let k = b % (j + 1);
    b = (b / (j + 1)) | 0;
    while (k > 0) {
      rotateRight(our, 0, j);
      k--;
    }
  }
  for (let j = 0; j < nPos; j++) perm[j] = -1;
  let x = nOur;
  if (fromEnd) {
    for (let j = 0; j < nPos; j++) {
      const c = x >= 0 ? CNK[nPos - 1 - j][x + 1] : 0;
      if (x >= 0 && a - c >= 0) {
        perm[j] = our[nOur - x];
        a -= c;
        x--;
      }
    }
  } else {
    for (let j = nPos - 1; j >= 0; j--) {
      const c = x >= 0 ? CNK[j][x + 1] : 0;
      if (x >= 0 && a - c >= 0) {
        perm[j] = our[x];
        a -= c;
        x--;
      }
    }
  }
}

export function twistGet(co: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + co[i];
  return v;
}
export function twistSet(v: number, co: Int8Array): void {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    const o = v % 3;
    v = (v / 3) | 0;
    co[i] = o;
    parity += o;
  }
  co[7] = (3 - (parity % 3)) % 3;
}
export function flipGet(eo: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + eo[i];
  return v;
}
export function flipSet(v: number, eo: Int8Array): void {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    const o = v % 2;
    v = (v / 2) | 0;
    eo[i] = o;
    parity += o;
  }
  eo[11] = (2 - (parity % 2)) % 2;
}

export function cornerParity(cp: ArrayLike<number>): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cp[j] > cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FR = 11880;
const N_URF = 20160;
const N_URDF = 20160;
const N_SLICE = 495;
const N_SPERM = 24;

/** Phase 2's moves: U U2 U' R2 F2 D D2 D' L2 B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const MI2 = new Int8Array(18).fill(-1);
for (let i = 0; i < MOVES2.length; i++) MI2[MOVES2[i]] = i;
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move of face `last` (6 = start): never the same
// face twice running, and opposite faces only in the order U D, R L, F B
// (the other order names the same cube state, so it is skipped).
// NEXT1_ROT[rot] lists those moves with the faces in rotated order: later
// sweeps enumerate phase-1 solutions from a different corner of the tree.
const NEXT1_ROT: number[][][] = [];
for (let rot = 0; rot < 6; rot++) {
  const perLast: number[][] = [];
  for (let last = 0; last <= 6; last++) {
    const a1: number[] = [];
    for (let k = 0; k < 6; k++) {
      const f = (rot + k) % 6;
      if (last === 6 || (f !== last && f !== last - 3)) {
        for (let p = 0; p < 3; p++) a1.push(f * 3 + p);
      }
    }
    perLast.push(a1);
  }
  NEXT1_ROT.push(perLast);
}
const NEXT2: number[][] = [];
for (let last = 0; last <= 6; last++) {
  const a2: number[] = [];
  for (const m of MOVES2) {
    const f = (m / 3) | 0;
    if (last === 6 || (f !== last && f !== last - 3)) a2.push(m);
  }
  NEXT2.push(a2);
}

let twistMove: Int32Array = new Int32Array(0);
let flipMove: Int32Array = new Int32Array(0);
let frMove: Int32Array = new Int32Array(0);
let urfMove10: Int32Array = new Int32Array(0);
let urdfMove10: Int32Array = new Int32Array(0);
let sliceFlipPrun: Uint8Array = new Uint8Array(0);
let sliceTwistPrun: Uint8Array = new Uint8Array(0);
let sliceURFPrun: Uint8Array = new Uint8Array(0);
let sliceURDFPrun: Uint8Array = new Uint8Array(0);
let tablesReady = false;

function buildOriMove(isCorner: boolean): Int32Array {
  const size = isCorner ? N_TWIST : N_FLIP;
  const table = new Int32Array(size * 18);
  const ori = new Int8Array(isCorner ? 8 : 12);
  const ori2 = new Int8Array(isCorner ? 8 : 12);
  const n = isCorner ? 8 : 12;
  for (let i = 0; i < size; i++) {
    if (isCorner) twistSet(i, ori as Int8Array);
    else flipSet(i, ori as Int8Array);
    for (let f = 0; f < 6; f++) {
      const perm = isCorner ? BASIC_CP[f] : BASIC_EP[f];
      const delta = isCorner ? BASIC_CO[f] : BASIC_EO[f];
      const mod = isCorner ? 3 : 2;
      for (let k = 0; k < 3; k++) {
        for (let t = 0; t < n; t++) ori2[t] = (ori[perm[t]] + delta[t]) % mod;
        ori.set(ori2);
        table[i * 18 + f * 3 + k] = isCorner ? twistGet(ori) : flipGet(ori);
      }
      for (let t = 0; t < n; t++) ori2[t] = (ori[perm[t]] + delta[t]) % mod;
      ori.set(ori2);
    }
  }
  return table;
}

function buildPermMove(start: number, end: number, fromEnd: boolean, nPos: number, moves: number[]): Int32Array {
  const nOur = end - start;
  const size = (end === 5 && !fromEnd ? 20160 : 11880);
  void nOur;
  const table = new Int32Array(size * moves.length);
  const perm = new Int8Array(nPos);
  const perm2 = new Int8Array(nPos);
  const our = new Int8Array(8);
  for (let i = 0; i < size; i++) {
    permSet(i, start, end, fromEnd, nPos, perm, our);
    for (let mi = 0; mi < moves.length; mi++) {
      const m = moves[mi];
      const f = (m / 3) | 0;
      const times = (m % 3) + 1;
      const mp = nPos === 8 ? BASIC_CP[f] : BASIC_EP[f];
      for (let k = 0; k < times; k++) {
        for (let t = 0; t < nPos; t++) perm2[t] = perm[mp[t]];
        perm.set(perm2);
      }
      table[i * moves.length + mi] = permGet(perm, start, end, fromEnd, nPos, our);
      for (let k = times; k < 4; k++) {
        for (let t = 0; t < nPos; t++) perm2[t] = perm[mp[t]];
        perm.set(perm2);
      }
    }
  }
  return table;
}

const ALL18 = Array.from({ length: 18 }, (_, m) => m);

function buildPrun1(isFlip: boolean): Uint8Array {
  const size = N_SLICE * (isFlip ? N_FLIP : N_TWIST);
  const table = new Uint8Array(size).fill(255);
  const q = new Int32Array(size);
  table[0] = 0;
  q[0] = 0;
  let head = 0;
  let tail = 1;
  const move = isFlip ? flipMove : twistMove;
  while (head < tail) {
    const idx = q[head++];
    const d = table[idx];
    const coord = (idx / N_SLICE) | 0;
    const slice = idx % N_SLICE;
    const base = coord * 18;
    const frBase = slice * 24 * 18;
    for (let m = 0; m < 18; m++) {
      const j = move[base + m] * N_SLICE + ((frMove[frBase + m] / 24) | 0);
      if (table[j] === 255) {
        table[j] = d + 1;
        q[tail++] = j;
      }
    }
  }
  return table;
}

function buildPrun2(isURF: boolean): Uint8Array {
  const size = N_SPERM * N_URF * 2;
  const table = new Uint8Array(size).fill(255);
  const q = new Int32Array(size);
  table[0] = 0;
  q[0] = 0;
  let head = 0;
  let tail = 1;
  const move = isURF ? urfMove10 : urdfMove10;
  while (head < tail) {
    const idx = q[head++];
    const d = table[idx];
    const parity = idx % 2;
    const tmp = (idx / 2) | 0;
    const perm = tmp % N_SPERM;
    const coord = (tmp / N_SPERM) | 0;
    const frBase = perm * 18;
    const cbase = coord * 10;
    for (let mi = 0; mi < 10; mi++) {
      const m = MOVES2[mi];
      const nperm = frMove[frBase + m] % N_SPERM;
      const j = (move[cbase + mi] * N_SPERM + nperm) * 2 + (parity ^ (m % 3 === 1 ? 0 : 1));
      if (table[j] === 255) {
        table[j] = d + 1;
        q[tail++] = j;
      }
    }
  }
  return table;
}

export function buildTables(): void {
  if (tablesReady) return;
  twistMove = buildOriMove(true);
  flipMove = buildOriMove(false);
  frMove = buildPermMove(8, 11, true, 12, ALL18);
  urfMove10 = buildPermMove(0, 5, false, 8, MOVES2);
  urdfMove10 = buildPermMove(0, 5, false, 12, MOVES2);
  sliceFlipPrun = buildPrun1(true);
  sliceTwistPrun = buildPrun1(false);
  sliceURFPrun = buildPrun2(true);
  sliceURDFPrun = buildPrun2(false);
  tablesReady = true;
}

// ---------------------------------------------------------------- the search
const NODE_BUDGET = 20000000;
const SOL_CAP = 1000;
// Nodes a single phase-2 attempt may spend: an attempt that needs more is
// almost always proving that no short phase 2 exists for its phase-1
// state, and its nodes are better spent on the next phase-1 state.
const PHASE2_CAP = 10000;

const PATH = new Int8Array(64);
const OUR = new Int8Array(8);
const ICP = new Int8Array(8);
const ICO = new Int8Array(8);
const IEP = new Int8Array(12);
const IEO = new Int8Array(12);
const RCP = new Int8Array(8);
const RCO = new Int8Array(8);
const REP = new Int8Array(12);
const REO = new Int8Array(12);

let flip0 = 0;
let twist0 = 0;
let slice0 = 0;
let bestMoves: number[] | null = null;
let bestLen = 23;
let spent = 0;
let nodeBudget = 0;
let stopSearch = false;
let solutionsTried = 0;
let solutionsCap = SOL_CAP;
let p2Start = 0;
let p2Abort = false;

function dist1(flip: number, twist: number, slice: number): number {
  const a = sliceFlipPrun[flip * N_SLICE + slice];
  const b = sliceTwistPrun[twist * N_SLICE + slice];
  return a > b ? a : b;
}
function dist2(urdf: number, urf: number, perm: number, parity: number): number {
  const a = sliceURDFPrun[(urdf * N_SPERM + perm) * 2 + parity];
  const b = sliceURFPrun[(urf * N_SPERM + perm) * 2 + parity];
  return a > b ? a : b;
}

function phase2(depth: number, togo: number, urdf: number, urf: number, perm: number, parity: number, lastFace: number): boolean {
  if (stopSearch || p2Abort) return false;
  if (togo === 0) return dist2(urdf, urf, perm, parity) === 0;
  if (dist2(urdf, urf, perm, parity) > togo) return false;
  const next = NEXT2[lastFace];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    if (++spent > nodeBudget) {
      stopSearch = true;
      return false;
    }
    if (spent - p2Start > PHASE2_CAP) {
      p2Abort = true;
      return false;
    }
    const mi = MI2[m];
    PATH[depth] = m;
    if (
      phase2(
        depth + 1,
        togo - 1,
        urdfMove10[urdf * 10 + mi],
        urfMove10[urf * 10 + mi],
        frMove[perm * 18 + m] % N_SPERM,
        parity ^ (m % 3 === 1 ? 0 : 1),
        (m / 3) | 0,
      )
    ) {
      return true;
    }
    if (stopSearch || p2Abort) return false;
  }
  return false;
}

function tryPhase2(d1: number): void {
  RCP.set(ICP);
  RCO.set(ICO);
  REP.set(IEP);
  REO.set(IEO);
  const c: Cubie = { cp: RCP, co: RCO, ep: REP, eo: REO };
  for (let i = 0; i < d1; i++) applyMove(c, PATH[i]);
  const urf = permGet(RCP, 0, 5, false, 8, OUR);
  const urdf = permGet(REP, 0, 5, false, 12, OUR);
  const fr = permGet(REP, 8, 11, true, 12, OUR);
  const perm = fr % N_SPERM;
  const parity = cornerParity(RCP);
  const d2min = dist2(urdf, urf, perm, parity);
  if (d1 + d2min >= bestLen) return;
  const lastFace = d1 === 0 ? 6 : (PATH[d1 - 1] / 3) | 0;
  p2Start = spent;
  p2Abort = false;
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    if (phase2(d1, d2, urdf, urf, perm, parity, lastFace)) {
      bestMoves = Array.from(PATH.slice(0, d1 + d2));
      bestLen = d1 + d2;
      return;
    }
    if (stopSearch) return;
    if (p2Abort) return;
  }
}

function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, lastFace: number, rot: number): void {
  if (stopSearch) return;
  if (togo === 0) {
    if (dist1(flip, twist, slice) === 0) {
      if (depth === 0 || !IN_MOVES2[PATH[depth - 1]]) {
        solutionsTried++;
        tryPhase2(depth);
      }
    }
    return;
  }
  if (dist1(flip, twist, slice) > togo) return;
  const next = NEXT1_ROT[rot][lastFace];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    if (++spent > nodeBudget) {
      stopSearch = true;
      return;
    }
    PATH[depth] = m;
    phase1(
      depth + 1,
      togo - 1,
      flipMove[flip * 18 + m],
      twistMove[twist * 18 + m],
      (frMove[slice * 24 * 18 + m] / 24) | 0,
      (m / 3) | 0,
      rot,
    );
    if (stopSearch) return;
    if (solutionsTried >= solutionsCap) return;
  }
}

// One sweep: phase-1 depths up to d1max, the move order rotated by
// (sweep + d1) so each sweep samples different phase-1 solutions. Shares
// the direction's node budget with the other sweeps.
function sweepPass(sweep: number, d1max: number, solCap: number): void {
  solutionsCap = solCap;
  const d1min = dist1(flip0, twist0, slice0);
  for (let d1 = d1min; d1 <= d1max && d1 < bestLen && !stopSearch; d1++) {
    solutionsTried = 0;
    phase1(0, d1, flip0, twist0, slice0, 6, (sweep + d1) % 6);
  }
}

function searchDirection(c: Cubie, budget: number): number[] | null {
  flip0 = flipGet(c.eo);
  twist0 = twistGet(c.co);
  const fr0 = permGet(c.ep, 8, 11, true, 12, OUR);
  slice0 = (fr0 / 24) | 0;
  ICP.set(c.cp);
  ICO.set(c.co);
  IEP.set(c.ep);
  IEO.set(c.eo);
  bestMoves = null;
  bestLen = 23;
  spent = 0;
  nodeBudget = budget;
  stopSearch = false;
  for (let sweep = 0; sweep < 5 && !stopSearch; sweep++) {
    sweepPass(sweep, sweep === 4 ? 15 : 13, SOL_CAP);
  }
  if (bestMoves !== null) return bestMoves;
  // Insurance only: no solution of at most 22 moves found in budget.
  bestLen = 26;
  spent = 0;
  nodeBudget = budget * 4;
  stopSearch = false;
  sweepPass(0, 15, SOL_CAP * 2);
  return bestMoves;
}

/** Invert a move list: reverse the order, invert each move. */
function invertMoves(moves: number[]): number[] {
  const out: number[] = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i];
    const f = (m / 3) | 0;
    const p = m % 3;
    out.push(f * 3 + (p === 1 ? 1 : 2 - p));
  }
  return out;
}

/** Shortest solution found for the cube, or null. */
export function solveCube(c: Cubie): number[] | null {
  const forward = searchDirection(c, NODE_BUDGET);
  // The inverse cube explores a different two-phase tree; a solution for
  // it inverts to a solution for this cube, sometimes a shorter one.
  const invFound = searchDirection(inverseCubie(c), NODE_BUDGET);
  const inverse = invFound === null ? null : invertMoves(invFound);
  if (forward !== null && inverse !== null) return forward.length <= inverse.length ? forward : inverse;
  return forward !== null ? forward : inverse;
}

/** Merge consecutive same-face turns (U U -> U2, U U' -> cancel). */
export function simplify(moves: number[]): number[] {
  const out: number[] = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    const q = (m % 3) + 1;
    if (out.length > 0 && ((out[out.length - 1] / 3) | 0) === f) {
      const prev = out.pop() as number;
      const sum = (((prev % 3) + 1 + q) % 4);
      if (sum !== 0) out.push(f * 3 + sum - 1);
    } else {
      out.push(m);
    }
  }
  return out;
}

// ---------------------------------------------------------------- driver
function main(): void {
  buildTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    let moves: number[] = [];
    try {
      const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
      const cube = fromFacelets(s);
      if (cube !== null) {
        const found = solveCube(cube);
        if (found !== null) {
          moves = simplify(found);
          const check = cloneCubie(cube);
          applyMoves(check, moves);
          if (!isSolved(check)) moves = [];
        }
      }
    } catch {
      moves = [];
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

const isMain = process.argv[1] !== undefined && process.argv[1].endsWith('main.ts');
if (isMain) main();
