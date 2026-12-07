// Rubik's Cube solver — original implementation of Kociemba's two-phase
// algorithm, written from scratch for the make.fun bounty
// "Build the best Rubik's Cube solver, 6 December 2026".
//
// Method (my own code throughout; no solver library is used):
//   * cubie model (corner/edge permutation + orientation) with the six face
//     turns as defined by the task (Kociemba facelet order U,R,F,D,L,B),
//   * phase 1: reach the subgroup H (all corners/edges oriented, the four
//     middle-slice edges inside the slice) guided by BFS pruning tables
//     over twist (3^7), flip (2^11) and slice (C(12,4)) coordinates,
//   * phase 2: solve inside H with the ten moves U,D,R2,L2,F2,B2, guided by
//     BFS pruning tables over corner permutation (8!), U/D-edge permutation
//     (8!) and slice-edge permutation (4!),
//   * both phases run as deterministic IDA* searches whose only budget is a
//     node count (never the wall clock), so two runs answer byte-identical.
//   * phase 1 enumerates many candidate solutions; each is finished by
//     phase 2 with a depth limit that only accepts a strictly shorter total,
//     so the answer keeps improving while the node budget lasts.
//
// Entry point: node main.ts reads /input/<id>/cube.txt (or
// MAKEFUN_INPUT_DIR) and writes /output/<id>/solution.txt (or
// MAKEFUN_OUTPUT_DIR). Pure Node built-ins only; no network, no clock.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------- faces
const FACES = 'URFDLB';
const moveName = (m: number): string =>
  FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const faceOf = (m: number): number => (m / 3) | 0;

// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7),
// edges   UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// The six clockwise quarter turns, as cubie permutations + orientation
// deltas: newCubie[to] = oldCubie[cp[to]], orientation adds co/eo[to].
// (This is the task's own definition of what U,R,F,D,L,B do.)
const BASIC_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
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
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const BASIC_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// The 18 moves (face*3+power: 0 quarter, 1 half, 2 counter-quarter),
// built by composing quarter turns: apply A then B gives
// cp[to] = A.cp[B.cp[to]], co[to] = (A.co[B.cp[to]] + B.co[to]) % 3.
const MOVE_CP: number[][] = [];
const MOVE_CO: number[][] = [];
const MOVE_EP: number[][] = [];
const MOVE_EO: number[][] = [];
for (let f = 0; f < 6; f++) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7];
  let co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let p = 0; p < 3; p++) {
    const ncp = new Array<number>(8);
    const nco = new Array<number>(8);
    const nep = new Array<number>(12);
    const neo = new Array<number>(12);
    for (let to = 0; to < 8; to++) {
      ncp[to] = cp[BASIC_CP[f][to]];
      nco[to] = (co[BASIC_CP[f][to]] + BASIC_CO[f][to]) % 3;
    }
    for (let to = 0; to < 12; to++) {
      nep[to] = ep[BASIC_EP[f][to]];
      neo[to] = (eo[BASIC_EP[f][to]] + BASIC_EO[f][to]) % 2;
    }
    cp = ncp; co = nco; ep = nep; eo = neo;
    MOVE_CP.push(cp.slice());
    MOVE_CO.push(co.slice());
    MOVE_EP.push(ep.slice());
    MOVE_EO.push(eo.slice());
  }
}


// ------------------------------------------------------- whole-cube rotations
// A rotation is a face permutation sigma (old face -> new face) that is a
// proper rotation of the cube. As an operator on cubie states it permutes
// positions (a corner/edge moves to the position whose faces are the
// sigma-images of its own faces) and adds a constant orientation delta
// per position (twist for corners, flip for edges). Conjugating a scramble
// S by a rotation R (S' = R S R^-1) re-expresses the same physical cube
// with a different face as "up", so the unchanged two-phase tables solve
// it with a different middle-slice axis; mapping each move of the solution
// back through the inverse face permutation solves the original cube.
const SIGMA_Z = [1, 3, 2, 4, 0, 5]; // U->R, R->D, D->L, L->U (about F/B)
const SIGMA_X = [2, 1, 3, 5, 4, 0]; // U->F, F->D, D->B, B->U (about R/L)
const INV_SIGMA_Z = [4, 0, 2, 1, 3, 5];
const INV_SIGMA_X = [5, 1, 0, 2, 4, 3];

interface RotOp { cp: number[]; co: number[]; ep: number[]; eo: number[]; }

function buildRotation(sigma: number[]): RotOp {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  const cFaces = CORNER_FACELET.map((fl) => fl.map((idx) => (idx / 9) | 0));
  const eFaces = EDGE_FACELET.map((fl) => fl.map((idx) => (idx / 9) | 0));
  const key = (fs: number[]): string => fs.slice().sort((a, b) => a - b).join(',');
  for (let i = 0; i < 8; i++) {
    const destFaces = cFaces[i].map((f) => sigma[f]);
    const k = key(destFaces);
    let dest = -1;
    for (let j = 0; j < 8; j++) if (key(cFaces[j]) === k) { dest = j; break; }
    if (dest < 0) throw new Error('rotation: no corner destination');
    cp[dest] = i;
    // Twist delta: the U/D sticker sitting in slot 0 of the source ends
    // up in this slot of the destination.
    co[dest] = cFaces[dest].indexOf(sigma[cFaces[i][0]]);
  }
  for (let i = 0; i < 12; i++) {
    const destFaces = eFaces[i].map((f) => sigma[f]);
    const k = key(destFaces);
    let dest = -1;
    for (let j = 0; j < 12; j++) if (key(eFaces[j]) === k) { dest = j; break; }
    if (dest < 0) throw new Error('rotation: no edge destination');
    ep[dest] = i;
    // Flip delta: the primary-colour sticker sitting in slot 0 of the
    // source ends up in slot 0 of the destination iff its face maps there.
    eo[dest] = eFaces[dest][0] === sigma[eFaces[i][0]] ? 0 : 1;
  }
  return { cp, co, ep, eo };
}

let ROT_Z: RotOp;
let ROT_X: RotOp;
let ROT_Z_INV: RotOp;
let ROT_X_INV: RotOp;

function buildRotations(): void {
  ROT_Z = buildRotation(SIGMA_Z);
  ROT_X = buildRotation(SIGMA_X);
  ROT_Z_INV = buildRotation(INV_SIGMA_Z);
  ROT_X_INV = buildRotation(INV_SIGMA_X);
}

// Apply an operator P (a move or a rotation) to a cubie state X:
// new[to] = X[P[to]] with P's orientation delta added.
function applyOp(P: RotOp, X: Cubie): Cubie {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = X.cp[P.cp[to]];
    co[to] = (X.co[P.cp[to]] + P.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = X.ep[P.ep[to]];
    eo[to] = (X.eo[P.ep[to]] + P.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

const IDENTITY_CUBIE: Cubie = {
  cp: [0, 1, 2, 3, 4, 5, 6, 7],
  co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

// Conjugate a scramble by a rotation: S' = R S R^-1, computed as apply R,
// then S, then R^-1 (see applyOp's composition order).
function conjugateCube(S: Cubie, R: RotOp, Rinv: RotOp): Cubie {
  return applyOp(Rinv, applyOp(S, applyOp(R, IDENTITY_CUBIE)));
}

// Map a move list from the rotated frame back to the original frame:
// same powers, faces through the inverse face permutation.
function mapMovesBack(moves: number[], invSigma: number[]): number[] {
  return moves.map((m) => invSigma[faceOf(m)] * 3 + (m % 3));
}

// ------------------------------------------------------- facelet parsing
// Kociemba net: faces U,R,F,D,L,B, 9 facelets each, row by row as seen
// from outside with U up. Corner facelets (position, 3 facelets each) and
// edge facelets (position, 2 facelets each), in cubie order.
const fidx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)],
  [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)],
  [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)],
  [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)],
  [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [fidx('U', 6), fidx('R', 2)],
  [fidx('U', 8), fidx('F', 2)],
  [fidx('U', 4), fidx('L', 2)],
  [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)],
  [fidx('D', 2), fidx('F', 8)],
  [fidx('D', 4), fidx('L', 8)],
  [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)],
  [fidx('F', 4), fidx('L', 6)],
  [fidx('B', 6), fidx('L', 4)],
  [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[]; }

function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] &&
        cc[1] === s[CORNER_FACELET[i][(ori + 1) % 3]] &&
        cc[2] === s[CORNER_FACELET[i][(ori + 2) % 3]]);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ------------------------------------------------------------ combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const Cnk = (n: number, k: number): number => {
  if (k < 0 || k > n || n < 0) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
};

// Lehmer-code permutation index (0..n!-1) for a permutation of 0..n-1.
function permToIndex(p: number[]): number {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    idx += smaller * FACT[n - 1 - i];
  }
  return idx;
}
function indexToPerm(idx: number, n: number, out: number[]): void {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    out[i] = avail.splice(q, 1)[0];
  }
}

// Slice coordinate: positions of the four middle-slice edges (8..11)
// among the twelve edge slots, ranked 0..494.
function sliceToIndex(ep: number[]): number {
  const pos: number[] = [];
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) pos.push(p);
  return Cnk(pos[0], 1) + Cnk(pos[1], 2) + Cnk(pos[2], 3) + Cnk(pos[3], 4);
}
function indexToSlice(idx: number, out: number[]): void {
  let rem = idx;
  let prev = 12;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (p + 1 < prev && Cnk(p + 1, k) <= rem) p++;
    out[4 - k] = p;
    rem -= Cnk(p, k);
    prev = p;
  }
  out.sort((a, b) => a - b);
}
const SLICE_SOLVED = sliceToIndex([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

// ------------------------------------------------------- coordinate tables
function twistOf(co: number[]): number {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
function flipOf(eo: number[]): number {
  let t = 0;
  for (let i = 10; i >= 0; i--) t = t * 2 + eo[i];
  return t;
}

let TWIST_MOVE: Int16Array;
let FLIP_MOVE: Int16Array;
let SLICE_MOVE: Int16Array;
let CP_MOVE2: Int32Array; // phase-2 moves only, [state][slot]
let EP_MOVE2: Int32Array;
let SP_MOVE2: Int16Array;
let TWIST_D: Int8Array;
let FLIP_D: Int8Array;
let SLICE_D: Int8Array;
let TF_D: Int8Array; // joint (twist, flip) distances: index twist*2048+flip
let TS_D: Int8Array; // joint (twist, slice) distances: index twist*495+slice
let FS_D: Int8Array; // joint (flip, slice) distances: index flip*495+slice
let CP_D: Int8Array;
let EP_D: Int8Array;
let SP_D: Int8Array;
let CP_SP_D: Int8Array; // joint (corner perm, slice perm) distances
let EP_SP_D: Int8Array; // joint (U/D-edge perm, slice perm) distances

// Phase-2 moves: U,U2,U', D,D2,D', R2, L2, F2, B2 (move numbers).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2_FACE = P2_MOVES.map(faceOf);
// Opposite face of each face (U<->D, R<->L, F<->B): opposite-face moves
// commute, so after a move on one face the opposite face's moves are
// skipped — the reordered sequence is explored in another branch.
const OPP = [3, 4, 5, 0, 1, 2];

function buildTables(): void {
  TWIST_MOVE = new Int16Array(2187 * 18);
  {
    const co = new Array<number>(8);
    const nco = new Array<number>(8);
    for (let t = 0; t < 2187; t++) {
      let v = t;
      let sum = 0;
      for (let i = 0; i < 7; i++) { co[i] = v % 3; sum += co[i]; v = (v / 3) | 0; }
      co[7] = (3 - (sum % 3)) % 3;
      for (let m = 0; m < 18; m++) {
        for (let to = 0; to < 8; to++) nco[to] = (co[MOVE_CP[m][to]] + MOVE_CO[m][to]) % 3;
        TWIST_MOVE[t * 18 + m] = twistOf(nco);
      }
    }
  }
  FLIP_MOVE = new Int16Array(2048 * 18);
  {
    const eo = new Array<number>(12);
    const neo = new Array<number>(12);
    for (let t = 0; t < 2048; t++) {
      let v = t;
      let sum = 0;
      for (let i = 0; i < 11; i++) { eo[i] = v % 2; sum += eo[i]; v = (v / 2) | 0; }
      eo[11] = sum % 2;
      for (let m = 0; m < 18; m++) {
        for (let to = 0; to < 12; to++) neo[to] = (eo[MOVE_EP[m][to]] + MOVE_EO[m][to]) % 2;
        FLIP_MOVE[t * 18 + m] = flipOf(neo);
      }
    }
  }
  SLICE_MOVE = new Int16Array(495 * 18);
  {
    const pos = new Array<number>(4);
    const isSlice = new Array<boolean>(12);
    for (let t = 0; t < 495; t++) {
      indexToSlice(t, pos);
      for (let p = 0; p < 12; p++) isSlice[p] = false;
      for (const p of pos) isSlice[p] = true;
      for (let m = 0; m < 18; m++) {
        const npos: number[] = [];
        for (let to = 0; to < 12; to++) if (isSlice[MOVE_EP[m][to]]) npos.push(to);
        SLICE_MOVE[t * 18 + m] =
          Cnk(npos[0], 1) + Cnk(npos[1], 2) + Cnk(npos[2], 3) + Cnk(npos[3], 4);
      }
    }
  }
  CP_MOVE2 = new Int32Array(40320 * 10);
  {
    const p = new Array<number>(8);
    const np = new Array<number>(8);
    for (let t = 0; t < 40320; t++) {
      indexToPerm(t, 8, p);
      for (let s = 0; s < 10; s++) {
        const m = P2_MOVES[s];
        for (let to = 0; to < 8; to++) np[to] = p[MOVE_CP[m][to]];
        CP_MOVE2[t * 10 + s] = permToIndex(np);
      }
    }
  }
  EP_MOVE2 = new Int32Array(40320 * 10);
  {
    const p = new Array<number>(8);
    const np = new Array<number>(8);
    for (let t = 0; t < 40320; t++) {
      indexToPerm(t, 8, p);
      for (let s = 0; s < 10; s++) {
        const m = P2_MOVES[s];
        for (let to = 0; to < 8; to++) np[to] = p[MOVE_EP[m][to]];
        EP_MOVE2[t * 10 + s] = permToIndex(np);
      }
    }
  }
  SP_MOVE2 = new Int16Array(24 * 10);
  {
    const p = new Array<number>(4);
    const np = new Array<number>(4);
    for (let t = 0; t < 24; t++) {
      indexToPerm(t, 4, p);
      for (let s = 0; s < 10; s++) {
        const m = P2_MOVES[s];
        for (let to = 0; to < 4; to++) np[to] = p[MOVE_EP[m][8 + to] - 8];
        SP_MOVE2[t * 10 + s] = permToIndex(np);
      }
    }
  }

  // BFS pruning tables (distance to solved, -1 unknown).
  const bfs = (size: number, start: number, slots: number[], table: Int16Array | Int32Array, nMoves: number): Int8Array => {
    const dist = new Int8Array(size).fill(-1);
    const queue = new Int32Array(size);
    let head = 0;
    let tail = 0;
    dist[start] = 0;
    queue[tail++] = start;
    while (head < tail) {
      const cur = queue[head++];
      const d = dist[cur];
      for (let i = 0; i < slots.length; i++) {
        const nxt = table[cur * nMoves + slots[i]];
        if (dist[nxt] < 0) {
          dist[nxt] = d + 1;
          queue[tail++] = nxt;
        }
      }
    }
    return dist;
  };
  const all18: number[] = [];
  for (let m = 0; m < 18; m++) all18.push(m);
  const slots10: number[] = [];
  for (let s = 0; s < 10; s++) slots10.push(s);
  TWIST_D = bfs(2187, 0, all18, TWIST_MOVE, 18);
  FLIP_D = bfs(2048, 0, all18, FLIP_MOVE, 18);
  SLICE_D = bfs(495, SLICE_SOLVED, all18, SLICE_MOVE, 18);
  // Joint (twist, flip) table: far stronger than the max of the two
  // separate tables (its diameter is 9, not 7), which keeps the phase-1
  // IDA* tree small. 2187*2048 states, BFS over the 18 moves.
  {
    const N = 2187 * 2048;
    TF_D = new Int8Array(N).fill(-1);
    const queue = new Int32Array(N);
    let head = 0;
    let tail = 0;
    TF_D[0] = 0;
    queue[tail++] = 0;
    while (head < tail) {
      const cur = queue[head++];
      const d = TF_D[cur];
      const tw = (cur / 2048) | 0;
      const fl = cur % 2048;
      for (let m = 0; m < 18; m++) {
        const nxt = TWIST_MOVE[tw * 18 + m] * 2048 + FLIP_MOVE[fl * 18 + m];
        if (TF_D[nxt] < 0) {
          TF_D[nxt] = d + 1;
          queue[tail++] = nxt;
        }
      }
    }
  }
  // Joint (twist, slice) and (flip, slice) tables: together with the
  // (twist, flip) table they make h1 far tighter, so phase-1 IDA*
  // enumerates many more prefixes within the same node budget.
  const joint1 = (moveA: Int16Array, sizeA: number, startA: number, moveB: Int16Array, sizeB: number, startB: number): Int8Array => {
    const N = sizeA * sizeB;
    const dist = new Int8Array(N).fill(-1);
    const queue = new Int32Array(N);
    let head = 0;
    let tail = 0;
    const start = startA * sizeB + startB;
    dist[start] = 0;
    queue[tail++] = start;
    while (head < tail) {
      const cur = queue[head++];
      const d = dist[cur];
      const a = (cur / sizeB) | 0;
      const b = cur % sizeB;
      for (let m = 0; m < 18; m++) {
        const nxt = moveA[a * 18 + m] * sizeB + moveB[b * 18 + m];
        if (dist[nxt] < 0) {
          dist[nxt] = d + 1;
          queue[tail++] = nxt;
        }
      }
    }
    return dist;
  };
  TS_D = joint1(TWIST_MOVE, 2187, 0, SLICE_MOVE, 495, SLICE_SOLVED);
  FS_D = joint1(FLIP_MOVE, 2048, 0, SLICE_MOVE, 495, SLICE_SOLVED);
  CP_D = bfs(40320, 0, slots10, CP_MOVE2, 10);
  EP_D = bfs(40320, 0, slots10, EP_MOVE2, 10);
  SP_D = bfs(24, 0, slots10, SP_MOVE2, 10);
  // Joint phase-2 tables (corner-perm x slice-perm, U/D-edge-perm x
  // slice-perm): stronger than the three separate tables, so phase-2
  // IDA* prunes much earlier. 40320*24 states each, built in ~0.2 s.
  const joint2 = (moveA: Int32Array, moveB: Int16Array): Int8Array => {
    const N = 40320 * 24;
    const dist = new Int8Array(N).fill(-1);
    const queue = new Int32Array(N);
    let head = 0;
    let tail = 0;
    dist[0] = 0;
    queue[tail++] = 0;
    while (head < tail) {
      const cur = queue[head++];
      const d = dist[cur];
      const a = (cur / 24) | 0;
      const b = cur % 24;
      for (let s = 0; s < 10; s++) {
        const nxt = moveA[a * 10 + s] * 24 + moveB[b * 10 + s];
        if (dist[nxt] < 0) {
          dist[nxt] = d + 1;
          queue[tail++] = nxt;
        }
      }
    }
    return dist;
  };
  CP_SP_D = joint2(CP_MOVE2, SP_MOVE2);
  EP_SP_D = joint2(EP_MOVE2, SP_MOVE2);
  buildRotations();
}

// ------------------------------------------------------------------ search
// Deterministic node budgets (counts, never the clock).
const P1_NODE_CAP = 12_000_000; // phase-1 enumeration, per depth limit
const P1_NODE_CAP_B = 10_000_000; // stage-B (one extra depth) enumeration
const P1_MAX_SOLUTIONS_B = 3000; // stage-B candidates kept
const P1_MAX_SOLUTIONS = 5000; // phase-1 candidates kept, per depth limit
const P1_DEPTH = 13;
const P2_NODE_CAP_EACH = 150_000; // one phase-2 attempt (one depth limit)
const P2_CAND_CAP = 300_000; // iterative deepening for one candidate, all limits
const P2_TOTAL_CAP = 10_000_000; // all phase-2 work, per cube
const P2_DEPTH_CAP = 15;
const P2_MAX_ATTEMPTS = 3000; // phase-2 candidates tried, per cube

// Probe budget (Rank 4, adapted — see V3-NOTES.md): the U/D axis runs
// with v2's exact per-cube caps (measurements showed that constraining it
// with a shared pool loses stage-B wins and can starve a cube entirely),
// so the shared pool applies to the two probe axes only. All budgets are
// node counts — never the clock — so two runs stay byte-identical. Cubes
// whose probes finish cheap leave the rest of the probe pool to later cubes.
const PROBE_NODE_CAP = 1_000_000; // max nodes one probe axis may spend
const PROBE_POOL_TOTAL = 20_000_000; // probe nodes for the whole set
let probePoolLeft = PROBE_POOL_TOTAL;
// Canonical opposite-face ordering (Rank 5): when true, allow U D but
// forbid D U (and R L / F B likewise); when false, keep the v2 rule that
// skips opposite-face moves in both directions. Measured on practice:
// canonical WINS on the big-budget U/D axis (+3 cubes: i003, i005, i009,
// each -1 move) but LOSES on the capped probes (bigger tree, i006's 19
// disappears), so the two searches use different settings — see solveCube.
let canonicalNow = false;

interface Phase1Solution {
  moves: number[];
  cp: number; ep: number; sp: number;
}

let nodesUsed = 0; // nodes spent in the current cube's whole solve
let callCap = 0; // node ceiling for the search call now running
let stopFlag = false;

function h1(twist: number, flip: number, slice: number): number {
  let h = TF_D[twist * 2048 + flip];
  const t = TS_D[twist * 495 + slice];
  if (t > h) h = t;
  const f = FS_D[flip * 495 + slice];
  if (f > h) h = f;
  return h;
}
function h2(cp: number, ep: number, sp: number): number {
  let h = CP_D[cp];
  if (EP_D[ep] > h) h = EP_D[ep];
  if (SP_D[sp] > h) h = SP_D[sp];
  const a = CP_SP_D[cp * 24 + sp];
  if (a > h) h = a;
  const b = EP_SP_D[ep * 24 + sp];
  if (b > h) h = b;
  return h;
}

// Preallocated per-depth cubie arrays for phase 1 (no allocation inside DFS).
const CP_LV: number[][] = [];
const EP_LV: number[][] = [];
const ORD_KEY_LV: Int8Array[] = [];
const ORD_IDX_LV: Int8Array[] = [];
for (let d = 0; d <= 14; d++) {
  CP_LV.push(new Array<number>(8));
  EP_LV.push(new Array<number>(12));
  ORD_KEY_LV.push(new Int8Array(18));
  ORD_IDX_LV.push(new Int8Array(18));
}

// Phase-1 DFS: enumerate solutions of depth <= limit that reach H.
// Records each with the phase-2 coordinates of the reached H state.
function dfs1(
  depth: number, limit: number,
  twist: number, flip: number, slice: number,
  prevFace: number, path: number[], out: Phase1Solution[],
  maxSolutions = P1_MAX_SOLUTIONS,
): void {
  if (stopFlag) return;
  if (++nodesUsed > callCap) { stopFlag = true; return; }
  if (depth + h1(twist, flip, slice) > limit) return;
  if (twist === 0 && flip === 0 && slice === SLICE_SOLVED) {
    const cpArr = CP_LV[depth];
    const epArr = EP_LV[depth];
    const udEdges: number[] = [];
    for (let p = 0; p < 12; p++) if (epArr[p] < 8) udEdges.push(epArr[p]);
    const slEdges: number[] = [];
    for (let p = 8; p < 12; p++) slEdges.push(epArr[p] - 8);
    out.push({
      moves: path.slice(),
      cp: permToIndex(cpArr), ep: permToIndex(udEdges), sp: permToIndex(slEdges),
    });
    if (out.length >= maxSolutions) stopFlag = true;
    return;
  }
  if (depth === limit) return;
  const cpCur = CP_LV[depth];
  const epCur = EP_LV[depth];
  const cpNxt = CP_LV[depth + 1];
  const epNxt = EP_LV[depth + 1];
  // Order moves by child h1 (keys computed once, insertion sort on
  // per-depth scratch: no allocation inside the DFS).
  const okey = ORD_KEY_LV[depth];
  const oidx = ORD_IDX_LV[depth];
  let on = 0;
  for (let m = 0; m < 18; m++) {
    const f = faceOf(m);
    if (f === prevFace) continue;
    if (prevFace >= 0 && f === OPP[prevFace] && (!canonicalNow || prevFace >= 3)) continue;
    okey[on] = h1(TWIST_MOVE[twist * 18 + m], FLIP_MOVE[flip * 18 + m], SLICE_MOVE[slice * 18 + m]);
    oidx[on] = m;
    on++;
  }
  for (let i = 1; i < on; i++) {
    const k = okey[i];
    const mv = oidx[i];
    let j = i - 1;
    while (j >= 0 && okey[j] > k) { okey[j + 1] = okey[j]; oidx[j + 1] = oidx[j]; j--; }
    okey[j + 1] = k;
    oidx[j + 1] = mv;
  }
  for (let oi = 0; oi < on; oi++) {
    const m = oidx[oi];
    const f = faceOf(m);
    for (let to = 0; to < 8; to++) cpNxt[to] = cpCur[MOVE_CP[m][to]];
    for (let to = 0; to < 12; to++) epNxt[to] = epCur[MOVE_EP[m][to]];
    path.push(m);
    dfs1(
      depth + 1, limit,
      TWIST_MOVE[twist * 18 + m], FLIP_MOVE[flip * 18 + m], SLICE_MOVE[slice * 18 + m],
      f, path, out, maxSolutions,
    );
    path.pop();
    if (stopFlag) return;
  }
}

// Phase-2 DFS: first solution of depth <= limit. Returns true on success
// (path holds move slots).
function dfs2(
  depth: number, limit: number,
  cp: number, ep: number, sp: number,
  prevFace: number, path: number[],
): boolean {
  if (stopFlag) return false;
  if (++nodesUsed > callCap) { stopFlag = true; return false; }
  if (depth + h2(cp, ep, sp) > limit) return false;
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depth === limit) return false;
  for (let s = 0; s < 10; s++) {
    const f = P2_FACE[s];
    if (f === prevFace) continue;
    if (prevFace >= 0 && f === OPP[prevFace] && (!canonicalNow || prevFace >= 3)) continue;
    path.push(s);
    if (dfs2(
      depth + 1, limit,
      CP_MOVE2[cp * 10 + s], EP_MOVE2[ep * 10 + s], SP_MOVE2[sp * 10 + s],
      f, path,
    )) return true;
    path.pop();
    if (stopFlag) return false;
  }
  return false;
}

// Phase 2 for one candidate: iterative deepening from the heuristic
// lower bound up to maxDepth. The first success is the candidate's
// shortest phase-2 solution — a single DFS at a loose limit would
// return the first, long, solution DFS order hits instead. Bounded by
// a per-candidate node cap (a candidate whose shortest phase 2 is long
// is expensive to prove, and rarely worth it) and the cube's budget.
function solvePhase2(sol: Phase1Solution, maxDepth: number, budgetLeft: () => number): number[] | null {
  const lo = h2(sol.cp, sol.ep, sol.sp);
  const candEnd = nodesUsed + P2_CAND_CAP;
  for (let limit = lo; limit <= maxDepth; limit++) {
    const remain = Math.min(budgetLeft(), candEnd - nodesUsed);
    if (remain <= 0) return null;
    callCap = nodesUsed + Math.min(P2_NODE_CAP_EACH, remain);
    stopFlag = false;
    const path: number[] = [];
    if (dfs2(0, limit, sol.cp, sol.ep, sol.sp, -1, path)) {
      return path.map((s) => P2_MOVES[s]);
    }
    if (stopFlag) return null; // node cap hit: deeper limits cost more
  }
  return null;
}

// Merge consecutive same-face moves (powers add mod 4); drop zeroes.
function simplify(moves: number[]): number[] {
  const out: { face: number; power: number }[] = [];
  for (const m of moves) {
    const f = faceOf(m);
    const p = (m % 3) + 1; // quarter turns: 1,2,3
    const last = out[out.length - 1];
    if (last && last.face === f) {
      last.power = (last.power + p) % 4;
      if (last.power === 0) out.pop();
    } else {
      out.push({ face: f, power: p });
    }
  }
  const res: number[] = [];
  for (const e of out) res.push(e.face * 3 + (e.power - 1));
  return res;
}

// One axis of the two-phase search (v2's solveCube, refactored): the whole
// search for this axis must fit inside axisEnd (absolute node count).
// Returns the simplified solution in this axis' frame, or null.
// beatLen: only totals strictly shorter than this are accepted (probes
// pass the incumbent best length, so they prune hard and skip stage B).
// p1Frac: fraction of this axis' node budget the phase-1 enumeration may
// use; the rest is reserved for phase 2.
function solveAxis(cube: Cubie, axisEnd: number, beatLen = 30, p1Frac = 1, extraDepths = 2, canonical = false): number[] | null {
  canonicalNow = canonical;
  const twist0 = twistOf(cube.co);
  const flip0 = flipOf(cube.eo);
  const slice0 = sliceToIndex(cube.ep);
  for (let i = 0; i < 8; i++) CP_LV[0][i] = cube.cp[i];
  for (let i = 0; i < 12; i++) EP_LV[0][i] = cube.ep[i];

  const axisStart = nodesUsed;
  const p1End = axisStart + Math.floor((axisEnd - axisStart) * p1Frac);
  const cands: Phase1Solution[] = [];
  const seen = new Set<string>();
  const h0 = h1(twist0, flip0, slice0);
  let firstDepth = -1;
  // Stage A: enumerate phase-1 solutions at the minimal depth and two
  // deeper — a longer prefix often finishes much shorter in phase 2.
  for (let L = h0; L <= P1_DEPTH; L++) {
    if (nodesUsed >= p1End) break;
    callCap = Math.min(nodesUsed + P1_NODE_CAP, axisEnd);
    stopFlag = false;
    const found: Phase1Solution[] = [];
    dfs1(0, L, twist0, flip0, slice0, -1, [], found);
    const before = cands.length;
    for (const c of found) {
      const k = c.moves.join(',');
      if (!seen.has(k)) { seen.add(k); cands.push(c); }
    }
    if (cands.length > before && firstDepth < 0) firstDepth = L;
    if (firstDepth >= 0 && L >= firstDepth + extraDepths) break;
  }

  let best: number[] | null = null;
  let bestLen = beatLen; // first solution found sets the bar; then only better
  let p2Start = nodesUsed; // phase-2 node accounting starts here
  const budgetLeft = (): number => Math.min(P2_TOTAL_CAP - (nodesUsed - p2Start), axisEnd - nodesUsed);

  // Try a candidate list in the phase-2 loop (most promising first:
  // the lower bound on the total, d1 + h2). Returns the new best.
  const tryCandidates = (list: Phase1Solution[]): void => {
    list.sort((a, b) =>
      (a.moves.length + h2(a.cp, a.ep, a.sp)) - (b.moves.length + h2(b.cp, b.ep, b.sp)));
    let attempts = 0;
    for (const cand of list) {
      if (attempts >= P2_MAX_ATTEMPTS || budgetLeft() <= 0) break;
      // Lower bound on this candidate's total; the sort makes the rest
      // no better once this one cannot beat the best. (A boundary merge
      // can save one move, so d1 + h2 == bestLen can still win.)
      if (cand.moves.length + h2(cand.cp, cand.ep, cand.sp) > bestLen) break;
      // Allow d2 up to bestLen - d1: with a boundary merge (phase 1's
      // last move and phase 2's first move on the same face) that still
      // totals under bestLen; simplify() below does the merging.
      const limit2 = Math.min(bestLen - cand.moves.length, P2_DEPTH_CAP);
      if (limit2 < h2(cand.cp, cand.ep, cand.sp)) continue;
      attempts++;
      const s2 = solvePhase2(cand, limit2, budgetLeft);
      if (s2) {
        const total = simplify(cand.moves.concat(s2));
        if (total.length < bestLen) {
          best = total;
          bestLen = total.length;
          if (bestLen <= 17) break; // near par already; keep the rest
        }
      }
    }
  };
  tryCandidates(cands);

  // Stage B: only when stage A did not already reach a short total.
  // One more phase-1 depth often hides a much shorter finish (e.g. a
  // 13-move prefix with a 7-move phase 2); the enumeration is the
  // expensive part, so it is skipped for cubes already at 19 or under.
  if (best && bestLen >= 21 && firstDepth + 3 <= P1_DEPTH && nodesUsed < axisEnd) {
    const enumStart = nodesUsed;
    callCap = Math.min(nodesUsed + P1_NODE_CAP_B, axisEnd);
    stopFlag = false;
    const found: Phase1Solution[] = [];
    dfs1(0, firstDepth + 3, twist0, flip0, slice0, -1, [], found, P1_MAX_SOLUTIONS_B);
    const extra: Phase1Solution[] = [];
    for (const c of found) {
      const k = c.moves.join(',');
      if (!seen.has(k)) { seen.add(k); extra.push(c); }
    }
    p2Start += nodesUsed - enumStart; // stage-B enumeration is not phase-2 work
    if (extra.length > 0) tryCandidates(extra);
  }
  if (best) return best;

  // Fallback (should not happen): a deeper phase-1 + phase-2 search,
  // bounded by the same axis budget — never by resetting the counter.
  if (nodesUsed < axisEnd) {
    callCap = Math.min(nodesUsed + P1_NODE_CAP, axisEnd);
    stopFlag = false;
    const cands2: Phase1Solution[] = [];
    dfs1(0, 13, twist0, flip0, slice0, -1, [], cands2);
    const p2Start2 = nodesUsed;
    const budgetLeft2 = (): number => Math.min(P2_TOTAL_CAP - (nodesUsed - p2Start2), axisEnd - nodesUsed);
    for (const cand of cands2) {
      if (budgetLeft2() <= 0) break;
      const s2 = solvePhase2(cand, P2_DEPTH_CAP, budgetLeft2);
      if (s2) {
        // Respect beatLen: a probe must only return a solution that
        // actually beats the incumbent (otherwise it burns the probe
        // budget on a useless long solution).
        const t = simplify(cand.moves.concat(s2));
        if (t.length < bestLen) return t;
      }
    }
  }
  return null;
}

// Solve one cube on three middle-slice axes (U/D, then R/L, then F/B),
// sharing this cube's node budget in equal thirds (leftover from an
// early axis flows to the later ones). Moves are mapped back to the
// original frame; the shortest across axes wins.
// Multi-axis solve: axis 0 (U/D) runs with v2's exact caps and structure
// (axisEnd = Infinity, so its relative node caps behave exactly as in v2
// — the probe axes can only improve on it, never worsen it). Axes 1 and 2
// (R/L, F/B) are probes: they run only while the global probe pool lasts,
// each capped at PROBE_NODE_CAP nodes, and only accept a solution strictly
// shorter than the incumbent best.
const PROBE_P1_FRAC = 0.6;

function solveCube(cube: Cubie): number[] {
  let best: number[] | null = null;
  let bestLen = 30;
  // Axis 0: the v2 axis, unbounded by any pool (its own caps bound it).
  // Axis 0 uses canonical opposite-face ordering (measured win);
  // the probes keep v2's tighter pruning (measured win there).
  const found0 = solveAxis(cube, Infinity, 30, 1, 2, true);
  if (found0) { best = found0; bestLen = found0.length; }
  // Probe axes, cheapest-first order is irrelevant (both are capped).
  for (let a = 1; a <= 2; a++) {
    if (bestLen <= 16) break; // at/below par territory; keep the pool
    if (probePoolLeft <= 0) break;
    const cap = Math.min(PROBE_NODE_CAP, probePoolLeft);
    const before = nodesUsed;
    let axisCube: Cubie;
    if (a === 1) axisCube = conjugateCube(cube, ROT_Z_INV, ROT_Z);
    else axisCube = conjugateCube(cube, ROT_X_INV, ROT_X);
    // NOTE (verified by unit test, /tmp/rc-test/test-rot.mjs): the
    // conjugation that re-expresses the cube on another axis is
    // conjugateCube(cube, ROT_*_INV, ROT_*) — apply the inverse rotation
    // first, then the scramble, then the rotation — with moves mapped
    // back through the inverse face permutation.
    const found = solveAxis(axisCube, nodesUsed + cap, bestLen, PROBE_P1_FRAC, 2, false);
    probePoolLeft -= nodesUsed - before;
    if (found) {
      const mapped = a === 1 ? mapMovesBack(found, INV_SIGMA_Z)
        : mapMovesBack(found, INV_SIGMA_X);
      if (mapped.length < bestLen) { best = mapped; bestLen = mapped.length; }
    }
  }
  if (best) return best;
  throw new Error('no solution found');
}

// --------------------------------------------------------------------- main
buildTables();

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const isMain = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;
if (isMain) {
  const ids = readdirSync(I).sort();
  for (let idx = 0; idx < ids.length; idx++) {
    const id = ids[idx];
    const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    const moves = solveCube(cube);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

export const getNodesUsed = (): number => nodesUsed;
export const getH1 = (twist: number, flip: number, slice: number): number => h1(twist, flip, slice);
export {
  fromFacelets, buildTables, solveCube, solveAxis, conjugateCube, applyOp,
  mapMovesBack, buildRotation, SIGMA_Z, SIGMA_X, INV_SIGMA_Z, INV_SIGMA_X,
  MOVE_CP, MOVE_CO, MOVE_EP, MOVE_EO, CORNER_FACELET, EDGE_FACELET,
  moveName, faceOf, FACES, twistOf, flipOf, sliceToIndex, IDENTITY_CUBIE,
};
