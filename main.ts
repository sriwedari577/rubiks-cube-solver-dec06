// Rubik's Cube solver, written from scratch in this session (6 Dec 2026).
// Kociemba two-phase search: phase 1 drives twist/flip/slice to the G1
// subgroup, phase 2 finishes inside G1. Coordinates and pruning tables are
// generated at runtime from the cubie model below; the search budget is a
// fixed node count, never the wall clock, so repeated runs are byte-identical.
// Node 22+ type stripping (erasable syntax only), no dependencies, no I/O
// other than /input and /output (directory env overrides follow the kit
// starter pattern and are not a source of variation in the answers).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const FACES = 'URFDLB';
export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const moveFace = (m: number): number => (m / 3) | 0;
const movePower = (m: number): number => m % 3; // 0 quarter, 1 half, 2 counter-quarter
const quartersOf = (m: number): number => (m % 3 === 0 ? 1 : m % 3 === 1 ? 2 : 3);

// ---- Cubie model -----------------------------------------------------------
// Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB (0..7); edges
// UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR (0..11). A state is
// {cp,co,ep,eo}: permutation + orientation of corners and edges.
// Quarter-turn tables for faces U,R,F,D,L,B (standard Kociemba cubie moves).
const BCP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BCO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BEP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BEO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

export type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

export function solvedCubie(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
export function cloneCubie(s: Cubie): Cubie {
  return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() };
}
export function isSolvedCubie(s: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// Apply one quarter turn of `face` in place, using scratch buffers.
function applyQuarterInto(cp: number[], co: number[], ep: number[], eo: number[], face: number, tcp: number[], tco: number[], tep: number[], teo: number[]): void {
  const P = BCP[face]; const C = BCO[face]; const E = BEP[face]; const O = BEO[face];
  for (let to = 0; to < 8; to++) { const from = P[to]; tcp[to] = cp[from]; tco[to] = (co[from] + C[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = E[to]; tep[to] = ep[from]; teo[to] = (eo[from] + O[to]) % 2; }
  for (let i = 0; i < 8; i++) { cp[i] = tcp[i]; co[i] = tco[i]; }
  for (let i = 0; i < 12; i++) { ep[i] = tep[i]; eo[i] = teo[i]; }
}

export function applyMove(s: Cubie, m: number): Cubie {
  const tcp = new Array(8); const tco = new Array(8); const tep = new Array(12); const teo = new Array(12);
  const face = moveFace(m);
  for (let k = 0; k < quartersOf(m); k++) applyQuarterInto(s.cp, s.co, s.ep, s.eo, face, tcp, tco, tep, teo);
  return s;
}
export function applyMoves(s: Cubie, moves: number[]): Cubie {
  for (const m of moves) applyMove(s, m);
  return s;
}
export function invertMove(m: number): number {
  const p = movePower(m);
  return moveFace(m) * 3 + (p === 0 ? 2 : p === 1 ? 1 : 0);
}
export function invertMoves(moves: number[]): number[] {
  const out: number[] = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) out[i] = invertMove(moves[moves.length - 1 - i]);
  return out;
}
export function invertCubie(s: Cubie): Cubie {
  const cp = new Array(8); const co = new Array(8); const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[s.cp[i]] = i; co[s.cp[i]] = (3 - s.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[s.ep[i]] = i; eo[s.ep[i]] = s.eo[i]; }
  return { cp, co, ep, eo };
}

// ---- Facelets (Kociemba order U,R,F,D,L,B, 9 each, row-major) --------------
const FI = (f: number, r: number, c: number): number => f * 9 + r * 3 + c;
const CORNER_F: number[][] = [
  [FI(0, 2, 2), FI(1, 0, 0), FI(2, 0, 2)],
  [FI(0, 2, 0), FI(2, 0, 0), FI(4, 0, 2)],
  [FI(0, 0, 0), FI(4, 0, 0), FI(5, 0, 2)],
  [FI(0, 0, 2), FI(5, 0, 0), FI(1, 0, 2)],
  [FI(3, 0, 2), FI(2, 2, 2), FI(1, 2, 0)],
  [FI(3, 0, 0), FI(4, 2, 2), FI(2, 2, 0)],
  [FI(3, 2, 0), FI(5, 2, 2), FI(4, 2, 0)],
  [FI(3, 2, 2), FI(1, 2, 2), FI(5, 2, 0)],
];
const EDGE_F: number[][] = [
  [FI(0, 1, 2), FI(1, 0, 1)],
  [FI(0, 2, 1), FI(2, 0, 1)],
  [FI(0, 1, 0), FI(4, 0, 1)],
  [FI(0, 0, 1), FI(5, 0, 1)],
  [FI(3, 1, 2), FI(1, 2, 1)],
  [FI(3, 0, 1), FI(2, 2, 1)],
  [FI(3, 1, 0), FI(4, 2, 1)],
  [FI(3, 2, 1), FI(5, 2, 1)],
  [FI(2, 1, 2), FI(1, 1, 0)],
  [FI(2, 1, 0), FI(4, 1, 2)],
  [FI(5, 1, 2), FI(4, 1, 0)],
  [FI(5, 1, 0), FI(1, 1, 2)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export function faceletsOf(s: Cubie): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_F[i][(n + s.co[i]) % 3]] = CORNER_COLOR[s.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_F[i][(n + s.eo[i]) % 2]] = EDGE_COLOR[s.ep[i]][n];
  return out.join('');
}

export function parseFacelets(text: string): Cubie | null {
  const s = text.trim();
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c: Cubie = solvedCubie();
  const seenC = new Set<number>(); const seenE = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_F[i][ori]] !== 'U' && s[CORNER_F[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_F[i][(ori + 1) % 3]]; const col2 = s[CORNER_F[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_F[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_F[i][0]]; const b = s[EDGE_F[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  if (faceletsOf(c) !== s) return null;
  return c;
}

// ---- Coordinates -----------------------------------------------------------
// twist: 3^7 corner orientations (2187). flip: 2^11 edge orientations
// (2048). slice: choice of the 4 UD-slice edge positions among 12 (495),
// combinatorial rank; the solved choice {8,9,10,11} ranks 494.
// cornerPerm: 8! corner permutation (40320). edgePerm: 8! permutation of
// the UD edges (40320). slicePerm: 4! permutation of the slice edges (24).
const POW3 = [1, 3, 9, 27, 81, 243, 729];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  CNK[n][0] = 1;
  for (let k = 1; k <= 12; k++) CNK[n][k] = (n > 0 ? CNK[n - 1][k - 1] : 0) + (n > 0 ? CNK[n - 1][k] : 0);
}
const SLICE_SOLVED = 494;

export function twistCoord(co: number[]): number {
  let s = 0;
  for (let i = 0; i < 7; i++) s += co[i] * POW3[i];
  return s;
}
function coFromTwist(t: number): number[] {
  const co = new Array(8); let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
export function flipCoord(eo: number[]): number {
  let s = 0;
  for (let i = 0; i < 11; i++) s += eo[i] << i;
  return s;
}
function eoFromFlip(f: number): number[] {
  const eo = new Array(12); let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = (f >> i) & 1; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
export function sliceCoord(ep: number[]): number {
  let rank = 0; let k = 0;
  for (let pos = 0; pos < 12; pos++) {
    if (ep[pos] >= 8) { rank += CNK[pos][k + 1]; k++; }
  }
  return rank;
}
function epFromSlice(rank: number): number[] {
  // Unrank the 4-subset: pick the largest positions first.
  const chosen: number[] = [];
  let rem = rank; let prev = 12;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (p + 1 < prev && CNK[p + 1][k] <= rem) p++;
    chosen.push(p); rem -= CNK[p][k]; prev = p;
  }
  const isSlice = new Array(12).fill(false);
  for (const p of chosen) isSlice[p] = true;
  const ep = new Array(12); let ud = 0; let sl = 8;
  for (let pos = 0; pos < 12; pos++) ep[pos] = isSlice[pos] ? sl++ : ud++;
  return ep;
}
export function permCoord(perm: number[]): number {
  // Factorial (Lehmer) rank of a permutation of 0..n-1.
  let rank = 0;
  for (let i = 0; i < perm.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < perm.length; j++) if (perm[j] < perm[i]) smaller++;
    rank += smaller * FACT[perm.length - 1 - i];
  }
  return rank;
}
function permFromCoord(rank: number, n: number): number[] {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].slice(0, n);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (rank / f) | 0;
    out[i] = avail[idx];
    avail.splice(idx, 1);
    rank %= f;
  }
  return out;
}
export function cornerPermCoord(cp: number[]): number { return permCoord(cp); }
export function edgePermCoord(ep: number[]): number { return permCoord(ep.slice(0, 8)); }
export function slicePermCoord(ep: number[]): number { return permCoord(ep.slice(8, 12).map((v) => v - 8)); }

// ---- Runtime-generated move tables ----------------------------------------
let TW: Int32Array; let FL: Int32Array; let SL: Int32Array;
let CPM: Int32Array; let EPM: Int32Array; let SPM: Int32Array;
let PRF: Uint8Array; let PRT: Uint8Array; let PRC: Uint8Array; let PRE: Uint8Array;
let TABLES_READY = false;

// Phase-2 moves: U,U2,U',D,D2,D',R2,L2,F2,B2 (10 moves).
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

function buildMoveTables(): void {
  // Scratch state reused across the whole generation: base + work arrays.
  const tcp = new Array(8); const tco = new Array(8); const tep = new Array(12); const teo = new Array(12);
  const gen = (make: (s: Cubie, coord: number) => void, read: (s: Cubie) => number, count: number, stride: number, moves: number[]): Int32Array => {
    const tab = new Int32Array(count * stride);
    const base = solvedCubie();
    for (let coord = 0; coord < count; coord++) {
      make(base, coord);
      const cp0 = base.cp.slice(); const co0 = base.co.slice(); const ep0 = base.ep.slice(); const eo0 = base.eo.slice();
      for (let mi = 0; mi < moves.length; mi++) {
        base.cp = cp0.slice(); base.co = co0.slice(); base.ep = ep0.slice(); base.eo = eo0.slice();
        applyMove(base, moves[mi]);
        tab[coord * stride + mi] = read(base);
      }
    }
    return tab;
  };
  TW = gen((s, c) => { s.cp = [0, 1, 2, 3, 4, 5, 6, 7]; s.co = coFromTwist(c); s.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; s.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; }, (s) => twistCoord(s.co), 2187, 18, ALL18) as Int32Array;
  FL = gen((s, c) => { s.cp = [0, 1, 2, 3, 4, 5, 6, 7]; s.co = [0, 0, 0, 0, 0, 0, 0, 0]; s.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; s.eo = eoFromFlip(c); }, (s) => flipCoord(s.eo), 2048, 18, ALL18) as Int32Array;
  SL = gen((s, c) => { s.cp = [0, 1, 2, 3, 4, 5, 6, 7]; s.co = [0, 0, 0, 0, 0, 0, 0, 0]; s.ep = epFromSlice(c); s.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; }, (s) => sliceCoord(s.ep), 495, 18, ALL18) as Int32Array;
  CPM = gen((s, c) => { s.cp = permFromCoord(c, 8); s.co = [0, 0, 0, 0, 0, 0, 0, 0]; s.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; s.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; }, (s) => cornerPermCoord(s.cp), 40320, 10, P2MOVES) as Int32Array;
  EPM = gen((s, c) => { s.cp = [0, 1, 2, 3, 4, 5, 6, 7]; s.co = [0, 0, 0, 0, 0, 0, 0, 0]; s.ep = permFromCoord(c, 8).concat([8, 9, 10, 11]); s.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; }, (s) => edgePermCoord(s.ep), 40320, 10, P2MOVES) as Int32Array;
  SPM = gen((s, c) => { s.cp = [0, 1, 2, 3, 4, 5, 6, 7]; s.co = [0, 0, 0, 0, 0, 0, 0, 0]; s.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permFromCoord(c, 4).map((v) => v + 8)); s.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; }, (s) => slicePermCoord(s.ep), 24, 10, P2MOVES) as Int32Array;
  void tcp; void tco; void tep; void teo;
}
const ALL18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

// ---- Pruning tables (BFS distances to the solved coordinate) --------------
// PRF: flip x slice, PRT: twist x slice (phase-1 heuristic = max of the
// two). PRC: cornerPerm x slicePerm, PRE: edgePerm x slicePerm (phase 2).
function bfsPrune(nA: number, nB: number, moveA: Int32Array, moveB: Int32Array, stride: number, moves: number[], startA: number, startB: number): Uint8Array {
  const size = nA * nB;
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  const start = startA * nB + startB;
  dist[start] = 0;
  let head = 0; let tail = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur];
    const a = (cur / nB) | 0; const b = cur % nB;
    const baseA = a * stride; const baseB = b * stride;
    for (let mi = 0; mi < moves.length; mi++) {
      const na = moveA[baseA + mi]; const nb = moveB[baseB + mi];
      const idx = na * nB + nb;
      if (dist[idx] === 255) { dist[idx] = d + 1; queue[tail++] = idx; }
    }
  }
  return dist;
}

function ensureTables(): void {
  if (TABLES_READY) return;
  buildMoveTables();
  PRF = bfsPrune(2048, 495, FL, SL, 18, ALL18, 0, SLICE_SOLVED);
  PRT = bfsPrune(2187, 495, TW, SL, 18, ALL18, 0, SLICE_SOLVED);
  PRC = bfsPrune(40320, 24, CPM, SPM, 10, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 0, 0);
  PRE = bfsPrune(40320, 24, EPM, SPM, 10, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 0, 0);
  TABLES_READY = true;
}


// ---- Two-phase IDA* search --------------------------------------------------
// Phase 1 tracks (twist, flip, slice) through move tables. At any node in
// G1 (all three solved) phase 2 is attempted on the phase-2 coordinates
// (cornerPerm, edgePerm, slicePerm) extracted by replaying the phase-1
// path. Move order restrictions (never the same face twice, opposite faces
// only in the order U D / R L / F B) remove commuting duplicates without
// losing any solution length: commuting moves can always be reordered into
// that canonical order. The node budget is fixed and shared per cube, so
// the search is fully deterministic.
let nodeLimit = 0;
let nodeCount = 0;
let cubeNodeCap = 0;
let aborted = false;
// Per phase-2 call cap: a single G1 state whose phase-2 completion is
// expensive must not eat the whole per-cube budget; hitting the cap just
// means "no solution found at this G1 node", and phase 1 moves on.
const P2_CAP_DEFAULT = 64000;
let P2_CAP = P2_CAP_DEFAULT;
export function setP2Cap(n: number): void { P2_CAP = n; }
// When true, a G1 node is completed by iterative deepening on the
// phase-2 depth (shortest completion for that state) instead of one
// dive to the full remaining bound.
let D2_ITERATE = false;
export function setD2Iterate(v: boolean): void { D2_ITERATE = v; }
let p2Count = 0;
let p2CapHit = false;
let foundP1Depth = -1;
let foundP2Depth = 0;
const p1T = new Int16Array(28);
const p1F = new Int16Array(28);
const p1S = new Int16Array(28);
const p1Path = new Int8Array(28);
const p2Path = new Int8Array(28);
// Phase-1 move enumeration order. The default order is 0..17; a reversed
// order explores a different region of the tree first under a fixed
// budget, which is used as an extra diversity pass for stubborn cubes.
let MOVE_ORDER: number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const MOVE_ORDER_REVERSED: number[] = [17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
let initCp: number[] = [];
let initCo: number[] = [];
let initEp: number[] = [];
let initEo: number[] = [];
const replayState: Cubie = solvedCubie();

function dfs2(cp: number, ep: number, sp: number, depth: number, remain: number, prevFace: number): boolean {
  if (depth === 0) { p2Count = 0; p2CapHit = false; }
  if (aborted || p2CapHit) return false;
  nodeCount++;
  if (nodeCount > nodeLimit) { aborted = true; return false; }
  if (cp === 0 && ep === 0 && sp === 0) { foundP2Depth = depth; return true; }
  p2Count++;
  if (p2Count > P2_CAP) { p2CapHit = true; return false; }
  const hA = PRC[cp * 24 + sp];
  const hB = PRE[ep * 24 + sp];
  const h = hA > hB ? hA : hB;
  if (depth + h > remain) return false;
  const baseC = cp * 10; const baseE = ep * 10; const baseS = sp * 10;
  for (let k = 0; k < 10; k++) {
    const m = P2MOVES[k];
    const face = moveFace(m);
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === (prevFace ^ 3) && face < prevFace) continue;
    p2Path[depth] = m;
    if (dfs2(CPM[baseC + k], EPM[baseE + k], SPM[baseS + k], depth + 1, remain, face)) return true;
    if (aborted || p2CapHit) return false;
  }
  return false;
}

function replayPhase1(depth: number): { cp: number; ep: number; sp: number } {
  replayState.cp = initCp.slice(); replayState.co = initCo.slice(); replayState.ep = initEp.slice(); replayState.eo = initEo.slice();
  for (let i = 0; i < depth; i++) applyMove(replayState, p1Path[i]);
  return { cp: cornerPermCoord(replayState.cp), ep: edgePermCoord(replayState.ep), sp: slicePermCoord(replayState.ep) };
}

function dfs1(depth: number, bound: number, d1Limit: number, prevFace: number): boolean {
  if (aborted) return false;
  nodeCount++;
  if (nodeCount > nodeLimit) { aborted = true; return false; }
  const tw = p1T[depth]; const fl = p1F[depth]; const sl = p1S[depth];
  const inG1 = tw === 0 && fl === 0 && sl === SLICE_SOLVED;
  if (inG1) {
    dbgG1++;
    const p2 = replayPhase1(depth);
    dbgDfs2Calls++;
    if (D2_ITERATE) {
      const h2a = PRC[p2.cp * 24 + p2.sp];
      const h2b = PRE[p2.ep * 24 + p2.sp];
      const h2 = h2a > h2b ? h2a : h2b;
      for (let d2 = h2; d2 <= bound - depth; d2++) {
        if (dfs2(p2.cp, p2.ep, p2.sp, 0, d2, -1)) { foundP1Depth = depth; return true; }
        if (aborted) return false;
        if (p2CapHit) break;
      }
    } else if (dfs2(p2.cp, p2.ep, p2.sp, 0, bound - depth, -1)) { foundP1Depth = depth; return true; }
    if (aborted) return false;
  }
  const hA = PRF[fl * 495 + sl];
  const hB = PRT[tw * 495 + sl];
  const h = hA > hB ? hA : hB;
  // Phase 1 is limited to d1Limit moves in this iteration: deeper
  // phase-1 sequences are tried by a later iteration with a larger limit.
  if (depth + h > d1Limit) return false;
  if (depth >= d1Limit) return false;
  for (let oi = 0; oi < 18; oi++) {
    const m = MOVE_ORDER[oi];
    const face = moveFace(m);
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === (prevFace ^ 3) && face < prevFace) continue;
    const ntw = TW[tw * 18 + m];
    const nfl = FL[fl * 18 + m];
    const nsl = SL[sl * 18 + m];
    // From a G1 node, a move that stays in G1 would only wander the G1
    // subgroup (phase-2 moves never leave it) and re-trigger phase 2 at
    // every node; such segments belong in the phase-2 search instead.
    // Leaving G1 and re-entering at greater depth stays reachable.
    if (inG1 && ntw === 0 && nfl === 0 && nsl === SLICE_SOLVED) continue;
    p1T[depth + 1] = ntw;
    p1F[depth + 1] = nfl;
    p1S[depth + 1] = nsl;
    p1Path[depth] = m;
    if (dfs1(depth + 1, bound, d1Limit, face)) return true;
    if (aborted) return false;
  }
  return false;
}

type SearchResult = { found: boolean; solution: number[] | null; aborted: boolean };
function searchBounded(st: Cubie, bound: number, callBudget: number): SearchResult {
  nodeLimit = Math.min(nodeCount + callBudget, cubeNodeCap);
  if (nodeCount >= nodeLimit) return { found: false, solution: null, aborted: true };
  aborted = false; foundP1Depth = -1; foundP2Depth = 0;
  initCp = st.cp.slice(); initCo = st.co.slice(); initEp = st.ep.slice(); initEo = st.eo.slice();
  const tw0 = twistCoord(st.co); const fl0 = flipCoord(st.eo); const sl0 = sliceCoord(st.ep);
  p1T[0] = tw0; p1F[0] = fl0; p1S[0] = sl0;
  // Iterative deepening on the phase-1 depth limit: shallow G1 states
  // (with the most phase-2 room left) are tried before deeper ones. A
  // first G1 arrival needs at most 13 phase-1 moves.
  const h1 = Math.max(PRF[fl0 * 495 + sl0], PRT[tw0 * 495 + sl0]);
  const d1Max = Math.min(bound, 13);
  for (let d1 = h1; d1 <= d1Max; d1++) {
    aborted = false;
    const ok = dfs1(0, bound, d1, -1);
    if (ok) {
      const sol: number[] = [];
      for (let i = 0; i < foundP1Depth; i++) sol.push(p1Path[i]);
      for (let i = 0; i < foundP2Depth; i++) sol.push(p2Path[i]);
      return { found: true, solution: sol, aborted: false };
    }
    if (aborted) return { found: false, solution: null, aborted: true };
  }
  return { found: false, solution: null, aborted: false };
}

// Merge consecutive same-face moves (U U = U2, U U' cancels, ...). Only
// ever shortens a solution; verified by the caller before it is kept.
export function simplifyMoves(moves: number[]): number[] {
  type FaceMove = { face: number; q: number };
  const stack: FaceMove[] = [];
  for (const m of moves) {
    const face = moveFace(m);
    let q = quartersOf(m);
    if (stack.length > 0 && stack[stack.length - 1].face === face) {
      const prev = stack.pop() as FaceMove;
      q = (q + prev.q) % 4;
      if (q === 0) continue;
    }
    stack.push({ face, q });
  }
  return stack.map((fm) => fm.face * 3 + (fm.q === 1 ? 0 : fm.q === 2 ? 1 : 2));
}

export function verifies(st: Cubie, moves: number[]): boolean {
  const c = cloneCubie(st);
  applyMoves(c, moves);
  return isSolvedCubie(c);
}

function improve(st: Cubie, best: number[], stepBudget: number): number[] {
  while (best.length > 14 && nodeCount < cubeNodeCap) {
    const bound = best.length - 1;
    const rr = searchBounded(st, bound, stepBudget);
    if (!rr.found || rr.solution === null) break;
    let cand = simplifyMoves(rr.solution);
    if (!verifies(st, cand)) cand = rr.solution;
    if (cand.length < best.length) best = cand;
    else break;
  }
  return best;
}

// ---- Cube rotations (axis variants) ---------------------------------------
// A rotation relabels facelets: the sticker now at a position shows the
// colour of the sticker the rotation moved there. Solving the relabelled
// cube with a different UD axis explores a different two-phase
// decomposition; moves map back through the same rotation.
const NORMALS: number[][] = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const FACE_RIGHT: number[][] = [[1, 0, 0], [0, 0, -1], [1, 0, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0]];
const FACE_DOWN: number[][] = [[0, 0, 1], [0, -1, 0], [0, -1, 0], [0, 0, -1], [0, -1, 0], [0, -1, 0]];
function stickerPos(face: number, r: number, c: number): number[] {
  const n = NORMALS[face]; const rt = FACE_RIGHT[face]; const dn = FACE_DOWN[face];
  // The normal is scaled by 2 so the six face planes are distinct: a U
  // sticker and the F sticker of the same corner cubie are different points.
  return [2 * n[0] + rt[0] * (c - 1) + dn[0] * (r - 1), 2 * n[1] + rt[1] * (c - 1) + dn[1] * (r - 1), 2 * n[2] + rt[2] * (c - 1) + dn[2] * (r - 1)];
}
const POS_INDEX = new Map<string, number>();
for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
  const p = stickerPos(f, r, c);
  POS_INDEX.set(p.join(','), f * 9 + r * 3 + c);
}
type VecFn = (p: number[]) => number[];
type Rotation = { rot: VecFn; rotInv: VecFn };
// Relabelling by a rotation: the sticker now at a position is the one the
// rotation moved there, with its colour renamed by the same rotation
// (conjugation: the relabelled cube is R * S * R^-1, reachable by face
// turns, and its centres still name their own faces).
function relabelFacelets(facelets: string, rot: Rotation): string {
  const renameFace = new Array(6);
  for (let f = 0; f < 6; f++) {
    const q = rot.rot(NORMALS[f]);
    renameFace[f] = NORMALS.findIndex((n) => n[0] === q[0] && n[1] === q[1] && n[2] === q[2]);
  }
  const out = new Array(54);
  for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const idx = f * 9 + r * 3 + c;
    const q = rot.rotInv(stickerPos(f, r, c));
    const j = POS_INDEX.get(q.join(','));
    if (j === undefined) return facelets;
    out[idx] = FACES[renameFace[FACES.indexOf(facelets[j])]];
  }
  return out.join('');
}
function faceMapFor(rotInv: VecFn): number[] {
  const map = new Array(6);
  for (let g = 0; g < 6; g++) {
    const q = rotInv(NORMALS[g]);
    map[g] = NORMALS.findIndex((n) => n[0] === q[0] && n[1] === q[1] && n[2] === q[2]);
  }
  return map;
}
function mapMovesBack(moves: number[], faceMap: number[]): number[] {
  return moves.map((m) => faceMap[moveFace(m)] * 3 + movePower(m));
}
// RX: F becomes U (rotation (x,y,z)->(x,z,-y)); RZ: R becomes U ((x,y,z)->(-y,x,z)).
const ROTATIONS: Rotation[] = [
  { rot: (p) => [p[0], p[2], -p[1]], rotInv: (p) => [p[0], -p[2], p[1]] },
  { rot: (p) => [-p[1], p[0], p[2]], rotInv: (p) => [p[1], -p[0], p[2]] },
];

type Variant = { state: Cubie; unmap: (moves: number[]) => number[] };
function buildVariants(st: Cubie): Variant[] {
  const out: Variant[] = [];
  out.push({ state: invertCubie(st), unmap: (m) => invertMoves(m) });
  const facelets = faceletsOf(st);
  for (const rot of ROTATIONS) {
    const relabeledText = relabelFacelets(facelets, rot);
    const relabeled = parseFacelets(relabeledText);
    if (relabeled === null) continue;
    const fmap = faceMapFor(rot.rotInv);
    out.push({ state: relabeled, unmap: (m) => mapMovesBack(m, fmap) });
    out.push({ state: invertCubie(relabeled), unmap: (m) => invertMoves(mapMovesBack(m, fmap)) });
  }
  return out;
}

// ---- Per-cube driver -------------------------------------------------------
let STEP_BUDGET = 4000000;
export function setStepBudget(n: number): void { STEP_BUDGET = n; }

function solveCube(st: Cubie, perCubeBudget: number): number[] | null {
  ensureTables();
  nodeCount = 0;
  cubeNodeCap = perCubeBudget;
  // Quick find at bound 22, then a deeper fallback if the quick search
  // exhausted its budget without finding anything.
  let r = searchBounded(st, 22, STEP_BUDGET);
  if (!r.found) {
    if (r.aborted) r = searchBounded(st, 24, STEP_BUDGET * 2);
    else {
      r = searchBounded(st, 23, STEP_BUDGET);
      if (!r.found && !r.aborted) r = searchBounded(st, 24, STEP_BUDGET * 2);
    }
    if (!r.found || r.solution === null) return null;
  }
  let best = simplifyMoves(r.solution as number[]);
  if (!verifies(st, best)) best = r.solution as number[];
  best = improve(st, best, STEP_BUDGET);
  // Axis / inverse variants, only while the best is still long and budget
  // remains: each variant is searched for a strictly shorter solution.
  const variants = buildVariants(st);
  for (const v of variants) {
    if (best.length <= 17) break;
    if (nodeCount >= cubeNodeCap) break;
    const rr = searchBounded(v.state, best.length - 1, STEP_BUDGET);
    if (!rr.found || rr.solution === null) continue;
    let cand = simplifyMoves(rr.solution);
    if (!verifies(v.state, cand)) cand = rr.solution;
    cand = improve(v.state, cand, STEP_BUDGET);
    const mapped = v.unmap(cand);
    let finalMoves = simplifyMoves(mapped);
    if (!verifies(st, finalMoves)) finalMoves = mapped;
    if (verifies(st, finalMoves) && finalMoves.length < best.length) best = finalMoves;
  }
  // Reversed move-order passes (identity and inverse) for stubborn cubes:
  // the enumeration order decides which G1 states a fixed budget reaches.
  if (best.length > 18 && nodeCount < cubeNodeCap) {
    const orderVariants: Variant[] = [
      { state: st, unmap: (m) => m },
      { state: invertCubie(st), unmap: (m) => invertMoves(m) },
    ];
    for (const v of orderVariants) {
      if (best.length <= 18) break;
      if (nodeCount >= cubeNodeCap) break;
      MOVE_ORDER = MOVE_ORDER_REVERSED;
      const rr = searchBounded(v.state, best.length - 1, STEP_BUDGET);
      let cand: number[] | null = null;
      if (rr.found && rr.solution !== null) {
        cand = simplifyMoves(rr.solution);
        if (!verifies(v.state, cand)) cand = rr.solution;
        cand = improve(v.state, cand, STEP_BUDGET);
      }
      MOVE_ORDER = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
      if (cand === null) continue;
      const mapped = v.unmap(cand);
      let finalMoves = simplifyMoves(mapped);
      if (!verifies(st, finalMoves)) finalMoves = mapped;
      if (verifies(st, finalMoves) && finalMoves.length < best.length) best = finalMoves;
    }
  }
  return best;
}

export function solveOneFacelets(text: string, perCubeBudget: number): number[] | null {
  const st = parseFacelets(text);
  if (st === null) return null;
  const best = solveCube(st, perCubeBudget);
  if (best !== null) return best;
  // Emergency fallback: one large fixed-budget search at bound 26. Only
  // reached if the budgeted search found nothing at all.
  cubeNodeCap = nodeCount + 2000000;
  const r = searchBounded(st, 26, 2000000);
  if (!r.found || r.solution === null) return null;
  let cand = simplifyMoves(r.solution);
  if (!verifies(st, cand)) cand = r.solution;
  return verifies(st, cand) ? cand : null;
}

// ---- Entry point -----------------------------------------------------------
const PER_CUBE_BUDGET = 24000000;

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  ensureTables();
  const ids = readdirSync(inputDir).sort();
  for (const id of ids) {
    try {
      const text = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8');
      const sol = solveOneFacelets(text, PER_CUBE_BUDGET);
      const out = sol === null ? '\n' : sol.map(moveName).join(' ') + '\n';
      mkdirSync(join(outputDir, id), { recursive: true });
      writeFileSync(join(outputDir, id, 'solution.txt'), out);
    } catch {
      try {
        mkdirSync(join(outputDir, id), { recursive: true });
        writeFileSync(join(outputDir, id, 'solution.txt'), '\n');
      } catch { /* keep the run alive for the remaining instances */ }
    }
  }
}

export { ensureTables, solveCube, buildVariants, relabelFacelets, faceMapFor, ROTATIONS, twistCoord as _twistCoord, flipCoord as _flipCoord, sliceCoord as _sliceCoord, cornerPermCoord as _cornerPermCoord, edgePermCoord as _edgePermCoord, slicePermCoord as _slicePermCoord, coFromTwist as _coFromTwist, eoFromFlip as _eoFromFlip, epFromSlice as _epFromSlice, permFromCoord as _permFromCoord, permCoord as _permCoord };

export function getTables(): { TW: Int32Array; FL: Int32Array; SL: Int32Array; CPM: Int32Array; EPM: Int32Array; SPM: Int32Array; PRF: Uint8Array; PRT: Uint8Array; PRC: Uint8Array; PRE: Uint8Array } {
  ensureTables();
  return { TW, FL, SL, CPM, EPM, SPM, PRF, PRT, PRC, PRE };
}

let dbgG1 = 0;
let dbgDfs2Calls = 0;
export function debugBounded(st: Cubie, bound: number, budget: number): { found: boolean; nodes: number; aborted: boolean; solution: number[] | null; g1: number; dfs2calls: number } {
  ensureTables();
  nodeCount = 0; cubeNodeCap = budget; dbgG1 = 0; dbgDfs2Calls = 0;
  const r = searchBounded(st, bound, budget);
  return { found: r.found, nodes: nodeCount, aborted: r.aborted, solution: r.solution, g1: dbgG1, dfs2calls: dbgDfs2Calls };
}

const RUN_MAIN = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;
if (RUN_MAIN) main();
