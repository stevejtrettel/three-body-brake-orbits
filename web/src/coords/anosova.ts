// The Agekyan–Anosova domain and the symmetries of equal-mass free fall
// (docs/plans/plane-coloring.md). Bodies at rest at (−1/2, 0), (1/2, 0) and z = (x, y):
// every z is the shape of a labeled triangle, and relabeling the bodies (6 permutations)
// or mirroring (y ↦ −y) gives the same motion relabeled or mirrored. The domain D,
//   x ≥ 0, y ≥ 0, (x + 1/2)² + y² ≤ 1,   i.e. r23 ≤ r13 ≤ r12 and y ≥ 0,
// is one of the 12 pieces the plane is cut into (the census triangle: the syzygy census
// has its starts here). Its corners are the Euler point E = (0, 0), the collision
// B = (1/2, 0) of bodies 2 and 3, and the Lagrange point L = (0, √3/2); its sides are
// two segments of the axes and an arc of the unit circle about (−1/2, 0).
//
// Here: the domain (membership, boundary, distance to the edge), the similarity that
// takes a triangle to its point z, folding any triangle or any z into D with the
// relabeling that did it, and the plane as the shape sphere of equal masses. The syzygy
// word at z is the word at the folded point with each letter k (a body) replaced by
// perm[k − 1] + 1 (mirroring leaves words alone).

import { ThreeBodyShape } from "./shape.ts";

// --- The domain.

/** The height of D, √3/2: its corner L is (0, DOMAIN_HEIGHT). */
export const DOMAIN_HEIGHT = Math.sqrt(3) / 2;

/** Is (x, y) in D: x ≥ 0, y ≥ 0, (x + 1/2)² + y² ≤ 1? Edges included. */
export const inDomain = (x: number, y: number): boolean => x >= 0 && y >= 0 && (x + 0.5) ** 2 + y * y <= 1;

/**
 * The boundary of D as a polyline: E = (0, 0), B = (1/2, 0), then the arc from B up to
 * L = (0, √3/2) in `arcSegments` equal steps. The side from L back to E closes it.
 */
export function domainBoundary(arcSegments = 60): [number, number][] {
  const points: [number, number][] = [[0, 0], [0.5, 0]];
  for (let k = 1; k <= arcSegments; k++) {
    const a = (k / arcSegments) * (Math.PI / 3);
    points.push([-0.5 + Math.cos(a), Math.sin(a)]);
  }
  return points;
}

/** The distance from (x, y) in D to the boundary of D: the least of x, y and 1 − |z + 1/2|. */
export const edgeDistance = (x: number, y: number): number => Math.min(x, y, Math.abs(1 - Math.hypot(x + 0.5, y)));

/**
 * (x, y) moved inside D by about m: first to at least m from both axes, then toward
 * (−1/2, 0) until it is within 1 − m of it. A point already m inside is not moved. The
 * second move takes a point near the corner L back toward the y-axis: a point of D ends
 * about m/4 from the boundary there (0.24 m at L itself, for m = 0.01), not m.
 */
export function clampInside(x: number, y: number, m: number): [number, number] {
  x = Math.max(x, m); y = Math.max(y, m);
  const r = Math.hypot(x + 0.5, y);
  if (r > 1 - m) { const k = (1 - m) / r; x = -0.5 + (x + 0.5) * k; y *= k; }
  return [x, y];
}

// --- A triangle as a point of the plane.

/**
 * The point z of the triangle q = (x0, y0, x1, y1, x2, y2), with its bodies a, b, c in
 * the roles of the two on the axis and the free one: the similarity taking body a to
 * (−1/2, 0) and body b to (1/2, 0) takes body c to z = −1/2 + (q_c − q_a)/(q_b − q_a)
 * (as complex numbers). Writes into out if given.
 */
export function planeOfTriangle(q: ArrayLike<number>, a = 0, b = 1, c = 2, out: [number, number] = [0, 0]): [number, number] {
  const ax = q[2 * a]!, ay = q[2 * a + 1]!;
  const ux = q[2 * b]! - ax, uy = q[2 * b + 1]! - ay, vx = q[2 * c]! - ax, vy = q[2 * c + 1]! - ay, n = ux * ux + uy * uy;
  out[0] = -0.5 + (vx * ux + vy * uy) / n;
  out[1] = (vy * ux - vx * uy) / n;
  return out;
}

// --- Folding into the domain.

export interface Fold {
  /** The folded point, in D. */
  x: number;
  y: number;
  /** Body k (0-based) of the folded start is body perm[k] of the original. */
  readonly perm: [number, number, number];
  /** Whether the fold mirrored (y ↦ −y). */
  mirrored: boolean;
}

// Scratch (one thread, no reentry): a triangle, and a point z.
const Q = Float64Array.of(-0.5, 0, 0.5, 0, 0, 0), Z: [number, number] = [0, 0];

/**
 * Fold a triangle q = (x0, y0, x1, y1, x2, y2) into D: the point of D with the
 * triangle's shape, how its bodies were relabeled to get there, and whether it was
 * mirrored. Writes into `out` if given (no allocation, for per-pixel use).
 */
export function foldTriangle(q: ArrayLike<number>, out?: Fold): Fold {
  return foldBySides(q, Math.hypot(q[4]! - q[2]!, q[5]! - q[3]!), Math.hypot(q[4]! - q[0]!, q[5]! - q[1]!), Math.hypot(q[2]! - q[0]!, q[3]! - q[1]!), out);
}

/** Fold (x, y) into D: foldTriangle of the start with its third body at (x, y). */
export function foldFreeFall(x: number, y: number, out?: Fold): Fold {
  Q[4] = x; Q[5] = y;
  return foldBySides(Q, Math.hypot(x - 0.5, y), Math.hypot(x + 0.5, y), 1, out);
}

/** The fold of q, given the side opposite each body: body 0 ↔ r12 (bodies 1, 2), body 1 ↔ r02, body 2 ↔ r01. */
function foldBySides(q: ArrayLike<number>, opp0: number, opp1: number, opp2: number, out?: Fold): Fold {
  const f = out ?? { x: 0, y: 0, perm: [0, 1, 2], mirrored: false };
  // New labels a, b, c: the bodies opposite the shortest, middle and longest sides
  // (so r_bc ≤ r_ac ≤ r_ab).
  let a = 0, b = 1, c = 2, oa = opp0, ob = opp1, oc = opp2, t: number;
  if (ob < oa) { t = a; a = b; b = t; t = oa; oa = ob; ob = t; }
  if (oc < ob) { t = b; b = c; c = t; t = ob; ob = oc; oc = t; }
  if (ob < oa) { t = a; a = b; b = t; t = oa; oa = ob; ob = t; }
  planeOfTriangle(q, a, b, c, Z);
  f.x = Z[0];
  f.mirrored = Z[1] < 0;
  f.y = f.mirrored ? -Z[1] : Z[1];
  f.perm[0] = a; f.perm[1] = b; f.perm[2] = c;
  return f;
}

/** The six relabelings, in the order of permIndex. */
export const PERMUTATIONS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] as const;
/** The place of a relabeling in PERMUTATIONS: 0 for the identity, the others 1–5. */
export const permIndex = (perm: readonly number[]): number => 2 * perm[0]! + (perm[1]! > perm[2]! ? 1 : 0);

/** The 12 copies: a relabeling (body k of the folded start is body perm[k] of the original) and whether mirrored. */
export const COPIES: readonly { readonly perm: readonly [number, number, number]; readonly mirrored: boolean }[] =
  PERMUTATIONS.flatMap((perm) => [false, true].map((mirrored) => ({ perm, mirrored })));

/**
 * The inverse of folding: the point z of the plane whose fold is (x, y) in D,
 * with relabeling perm and mirroring as given. Writes into out if given.
 */
export function unfoldFreeFall(x: number, y: number, perm: readonly number[], mirrored: boolean, out: [number, number] = [0, 0]): [number, number] {
  // The folded start has bodies a' = (−1/2, 0), b' = (1/2, 0), c' = w (w = x ± iy). Its body k
  // is the original body perm[k]: so the original bodies 0, 1, 2 sit at the folded start's
  // bodies inv[0], inv[1], inv[2]; the original start is that triangle moved so its
  // bodies 0 and 1 are at (∓1/2, 0), and z is where its body 2 lands.
  const U = Float64Array.of(-0.5, 0, 0.5, 0, x, mirrored ? -y : y);
  const inv = [0, 0, 0];
  for (let k = 0; k < 3; k++) inv[perm[k]!] = k;
  return planeOfTriangle(U, inv[0], inv[1], inv[2], out);
}

/** A word of the folded start, in the original labels. */
export function unfoldWord(word: string, perm: readonly [number, number, number]): string {
  let out = "";
  for (const ch of word) out += String(perm[Number(ch) - 1]! + 1);
  return out;
}

// --- The plane as the shape sphere.

const SHAPE = new ThreeBodyShape([1, 1, 1]);
const P = new Float64Array(6);

/** The shape s (a unit vector, src/coords/shape.ts) of the start with its third body at (x, y). Writes into out if given. */
export function shapeOfPlane(x: number, y: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  Q[4] = x; Q[5] = y;
  SHAPE.shape(Q, out);
  return out;
}

/** The point z of the plane with shape s: the inverse of shapeOfPlane. The shape of the collision of bodies 1 and 2 is the point at infinity. */
export function planeOfShape(s: ArrayLike<number>, out: [number, number] = [0, 0]): [number, number] {
  SHAPE.configuration(s, 1, P);
  return planeOfTriangle(P, 0, 1, 2, out);
}
