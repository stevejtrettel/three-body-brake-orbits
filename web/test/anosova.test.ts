// Tests for the Anosova domain and the free-fall symmetries (src/coords/anosova.ts).
//
// Bounds (measured 2026-12-02; the domain, triangle and shape tests 2026-12-03). Rounding: 1e-15,
// a few units in the last place of coordinates and of (x + 1/2)² + y² up to 1 (unit 2.2e-16).

import assert from "node:assert/strict";
import test from "node:test";

import { SyzygyDetector } from "../src/coords/syzygy.ts";
import { freeFallStart } from "../src/ics/free-fall.ts";
import {
  clampInside, COPIES, DOMAIN_HEIGHT, domainBoundary, edgeDistance, foldFreeFall, foldTriangle, inDomain, permIndex, PERMUTATIONS,
  planeOfShape, planeOfTriangle, shapeOfPlane, unfoldFreeFall, unfoldWord,
} from "../src/coords/anosova.ts";
import { NBodySystem } from "../src/model/nbody.ts";
import { RegularizedStepper } from "../src/regularize/switching.ts";

const inTriangle = (x: number, y: number, eps = 1e-15) => x >= -eps && y >= -eps && (x + 0.5) ** 2 + y * y <= 1 + eps;
const PERMS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] as const;

/** The point z' of the start whose body k is body perm[k] of the start at z, mirrored if asked. */
function image(x: number, y: number, perm: readonly number[], mirror: boolean): [number, number] {
  const qx = [-0.5, 0.5, x], qy = [0, 0, y];
  const [a, b, c] = perm as [number, number, number];
  const ux = qx[b]! - qx[a]!, uy = qy[b]! - qy[a]!, vx = qx[c]! - qx[a]!, vy = qy[c]! - qy[a]!, n = ux * ux + uy * uy;
  const X = -0.5 + (vx * ux + vy * uy) / n, Y = (vy * ux - vx * uy) / n;
  return [X, mirror ? -Y : Y];
}

/** Deterministic pseudo-random numbers in [0, 1) (Park–Miller, as in model-nbody.test.ts; no Math.random in tests). */
function uniform(seed: number): () => number {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

test("folding lands in the census triangle, and is the identity there", () => {
  // Measured: no folded point outside the triangle at all (these 2000 points, and 20 runs of 2000
  // random ones); the identity is off by up to 5.6e-17.
  const rand = uniform(20261203);
  for (let i = 0; i < 2000; i++) {
    const x = 6 * rand() - 3, y = 6 * rand() - 3, f = foldFreeFall(x, y);
    assert.ok(inTriangle(f.x, f.y), `(${x}, ${y}) folds to (${f.x}, ${f.y})`);
  }
  for (const [x, y] of [[0.1, 0.2], [0.37, 0.21], [0.02, 0.8], [0.45, 0.3]] as const) {
    const f = foldFreeFall(x, y);
    assert.ok(Math.abs(f.x - x) < 1e-15 && Math.abs(f.y - y) < 1e-15 && f.perm.join() === "0,1,2" && !f.mirrored);
  }
});

test("all 12 images of a point fold back to it, with the relabeling that made them", () => {
  // Measured: 1.5e-16.
  for (const [x, y] of [[0.21, 0.43], [0.05, 0.62], [0.33, 0.12]] as const) {
    for (const perm of PERMS) for (const mirror of [false, true]) {
      const [X, Y] = image(x, y, perm, mirror), f = foldFreeFall(X, Y);
      assert.ok(Math.abs(f.x - x) < 1e-15 && Math.abs(f.y - y) < 1e-15, `image ${perm}${mirror ? " mirrored" : ""}: (${f.x}, ${f.y})`);
      assert.equal(f.mirrored, mirror);
      // Body k of the folded start is body perm[k] of the image, and body perm[k] of the
      // image is body k of (x, y): f.perm inverts perm.
      for (let k = 0; k < 3; k++) assert.equal(perm[f.perm[k]!], k);
    }
  }
});

test("the word at a point is the relabeled word of its folded point", () => {
  const system = new NBodySystem({ masses: [1, 1, 1] });
  const word = (x: number, y: number, n: number) => {
    const { y0 } = freeFallStart(system, x, y, -1);
    const s = new RegularizedStepper(system, { rtol: 1e-13, atol: 1e-13 });
    s.reset(0, y0);
    const d = new SyzygyDetector();
    d.begin(0, y0);
    let w = "";
    while (w.length < n && s.t < 100) { s.step(); for (const z of d.scan(s)) w += z.middle + 1; }
    return w.slice(0, n);
  };
  for (const [x, y] of [[1.3, 0.7], [-0.8, -0.4], [0.1, -1.6], [-2.5, 0.3], [0.9, -0.05]] as const) {
    const f = foldFreeFall(x, y);
    assert.equal(word(x, y, 15), unfoldWord(word(f.x, f.y, 15), f.perm), `(${x}, ${y})`);
  }
});

test("unfolding is the inverse of folding, copy by copy, and the 12 copies tile the plane", () => {
  // Measured: 1.5e-16; the nearest two copies are 0.10 apart (> 1e-6: distinct).
  for (const [x, y] of [[0.21, 0.43], [0.05, 0.62], [0.33, 0.12]] as const) {
    const images = COPIES.map(({ perm, mirrored }) => {
      const [X, Y] = unfoldFreeFall(x, y, perm, mirrored), f = foldFreeFall(X, Y);
      assert.ok(Math.abs(f.x - x) < 1e-15 && Math.abs(f.y - y) < 1e-15, `copy ${perm}${mirrored ? " mirrored" : ""}`);
      assert.equal(f.perm.join(), perm.join());
      assert.equal(f.mirrored, mirrored);
      return [X, Y];
    });
    // Twelve different points.
    for (let i = 0; i < 12; i++) for (let j = 0; j < i; j++) assert.ok(Math.hypot(images[i]![0]! - images[j]![0]!, images[i]![1]! - images[j]![1]!) > 1e-6);
  }
});

// --- The domain, a triangle as a point of the plane, and the plane as the shape sphere.

/** The side joining bodies i and j of the triangle q. */
const side = (q: ArrayLike<number>, i: number, j: number) => Math.hypot(q[2 * i]! - q[2 * j]!, q[2 * i + 1]! - q[2 * j + 1]!);
/** Twice the signed area of bodies a, b, c of q: positive counterclockwise. */
const turn = (q: ArrayLike<number>, a: number, b: number, c: number) =>
  (q[2 * b]! - q[2 * a]!) * (q[2 * c + 1]! - q[2 * a + 1]!) - (q[2 * b + 1]! - q[2 * a + 1]!) * (q[2 * c]! - q[2 * a]!);

test("the domain is where r23 ≤ r13 ≤ r12 and y ≥ 0; its boundary runs E, B, then the arc to L", () => {
  // Membership, from the three sides of the start (r12 = 1). Points within 1e-12 of an edge are left
  // out (none of these 20 000 is). Measured: 0 wrong; 704 are inside.
  const rand = uniform(20261203);
  let inside = 0;
  for (let i = 0; i < 20000; i++) {
    const x = 3 * rand() - 1.5, y = 3 * rand() - 1.5, r13 = Math.hypot(x + 0.5, y), r23 = Math.hypot(x - 0.5, y);
    if (Math.min(Math.abs(r23 - r13), Math.abs(1 - r13), Math.abs(y)) < 1e-12) continue;
    const truth = r23 <= r13 && r13 <= 1 && y >= 0;
    assert.equal(inDomain(x, y), truth, `(${x}, ${y})`);
    if (truth) inside++;
  }
  assert.ok(inside > 500);
  // The corners are in it (edges included); a step outside each edge is not.
  for (const [x, y] of [[0, 0], [0.5, 0], [0, DOMAIN_HEIGHT], [0, 0.4], [0.3, 0]] as const) assert.ok(inDomain(x, y), `(${x}, ${y})`);
  for (const [x, y] of [[-1e-9, 0.4], [0.3, -1e-9], [0.5 + 1e-9, 0], [1e-9, DOMAIN_HEIGHT + 1e-9]] as const) assert.ok(!inDomain(x, y), `(${x}, ${y})`);

  // The boundary: E, B, then arc points on the unit circle about (−1/2, 0), their angle growing by
  // equal steps to π/3 at L. Measured: off the circle by 2.2e-16; the last point is L to 1.1e-16.
  for (const n of [1, 60, 120]) {
    const b = domainBoundary(n);
    assert.equal(b.length, n + 2);
    assert.deepEqual(b.slice(0, 2), [[0, 0], [0.5, 0]]);
    for (let k = 1; k <= n; k++) {
      const [x, y] = b[k + 1]!;
      assert.ok(Math.abs(Math.hypot(x + 0.5, y) - 1) < 2e-15);
      assert.ok(Math.abs(Math.atan2(y, x + 0.5) - (k * Math.PI) / (3 * n)) < 2e-15);
    }
    const [lx, ly] = b[n + 1]!;
    assert.ok(Math.abs(lx) < 2e-15 && Math.abs(ly - DOMAIN_HEIGHT) < 2e-15);
  }
});

test("edgeDistance is the distance to the boundary, and clampInside moves a point of D inside it", () => {
  // The truth: the distance to the boundary as a polyline of 3000 arc segments, closed along the
  // y-axis. The polyline is inside the arc by up to its sag, 1 − cos(π/18000) = 1.5e-8, and that is
  // the difference measured (1.52e-8). A wrong edge would be off by the size of the domain.
  const boundary = domainBoundary(3000);
  boundary.push([0, 0]);
  const toPolyline = (x: number, y: number) => {
    let d = Infinity;
    for (let k = 0; k + 1 < boundary.length; k++) {
      const [ax, ay] = boundary[k]!, [bx, by] = boundary[k + 1]!, ux = bx - ax, uy = by - ay;
      const t = Math.min(1, Math.max(0, ((x - ax) * ux + (y - ay) * uy) / (ux * ux + uy * uy)));
      d = Math.min(d, Math.hypot(x - ax - t * ux, y - ay - t * uy));
    }
    return d;
  };
  const rand = uniform(7);
  for (let n = 0; n < 1000;) {
    const x = 0.5 * rand(), y = 0.87 * rand();
    if (!inDomain(x, y)) continue;
    n++;
    assert.ok(Math.abs(edgeDistance(x, y) - toPolyline(x, y)) < 2e-8, `(${x}, ${y})`);
  }

  // clampInside, on points of D crowded toward each edge and the corner L. A point already m inside
  // is returned as it is, to the bit. Every point stays in D and ends at least 0.2 m from the
  // boundary: the least measured is 0.2485 m (near L, m = 0.01), and L itself goes to 0.2369 m.
  for (const m of [1e-2, 2.5e-3, 4e-5, 1e-6]) {
    for (let i = 0; i < 20000; i++) {
      let x = 0.5 * rand(), y = 0.87 * rand();
      if (i % 4 === 0) { const t = (rand() * Math.PI) / 3, r = 1 - 3 * m * rand(); x = -0.5 + r * Math.cos(t); y = r * Math.sin(t); }
      if (i % 4 === 1) x = 3 * m * rand();
      if (i % 4 === 2) y = 3 * m * rand();
      if (i % 16 === 3) { x = 3 * m * rand(); y = DOMAIN_HEIGHT - 3 * m * rand(); }
      if (!inDomain(x, y)) continue;
      const [cx, cy] = clampInside(x, y, m);
      assert.ok(inDomain(cx, cy) && edgeDistance(cx, cy) >= 0.2 * m, `(${x}, ${y}), m = ${m}: (${cx}, ${cy})`);
      if (x >= m && y >= m && Math.hypot(x + 0.5, y) <= 1 - m) assert.ok(Object.is(cx, x) && Object.is(cy, y));
    }
    const [lx, ly] = clampInside(0, DOMAIN_HEIGHT, m);
    assert.ok(edgeDistance(lx, ly) >= 0.2 * m);
  }
});

test("planeOfTriangle: z has the triangle's side ratios and orientation, whatever similarity moved it", () => {
  // For bodies a, b, c: |z + 1/2| = r_ac/r_ab, |z − 1/2| = r_bc/r_ab, and y > 0 when a, b, c run
  // counterclockwise. Swapping a and b gives −z. Random triangles (sides > 0.05, not near collinear),
  // all six orders. Errors as a fraction of max(1, |z|). Measured: ratios 8.9e-16, the swap 5.1e-16.
  // The same triangle turned, scaled by 0.1 to 5 and moved by up to 5 gives the same z to 7.6e-14:
  // moving it costs digits (coordinates near 15, sides as short as 0.005).
  const rand = uniform(13);
  for (let i = 0; i < 2000; i++) {
    const q = Array.from({ length: 6 }, () => 4 * rand() - 2);
    if (Math.min(side(q, 0, 1), side(q, 0, 2), side(q, 1, 2)) < 0.05 || Math.abs(turn(q, 0, 1, 2)) < 0.01) continue;
    for (const [a, b, c] of PERMUTATIONS) {
      const z = planeOfTriangle(q, a, b, c), scale = Math.max(1, Math.hypot(z[0], z[1]));
      assert.ok(Math.abs(Math.hypot(z[0] + 0.5, z[1]) - side(q, a, c) / side(q, a, b)) < 1e-14 * scale);
      assert.ok(Math.abs(Math.hypot(z[0] - 0.5, z[1]) - side(q, b, c) / side(q, a, b)) < 1e-14 * scale);
      assert.equal(Math.sign(z[1]), Math.sign(turn(q, a, b, c)));
      const w = planeOfTriangle(q, b, a, c);
      assert.ok(Math.hypot(w[0] + z[0], w[1] + z[1]) < 1e-14 * scale);
      const t = 6.28 * rand(), k = 0.1 + 5 * rand(), px = 10 * rand() - 5, py = 10 * rand() - 5, moved = new Float64Array(6);
      for (let j = 0; j < 3; j++) {
        moved[2 * j] = px + k * (Math.cos(t) * q[2 * j]! - Math.sin(t) * q[2 * j + 1]!);
        moved[2 * j + 1] = py + k * (Math.sin(t) * q[2 * j]! + Math.cos(t) * q[2 * j + 1]!);
      }
      const z2 = planeOfTriangle(moved, a, b, c);
      assert.ok(Math.hypot(z2[0] - z[0], z2[1] - z[1]) < 1e-12 * scale);
    }
    // The start with its third body at (x, y) is the point (x, y). Measured: exactly.
    const x = 4 * rand() - 2, y = 4 * rand() - 2, z = planeOfTriangle([-0.5, 0, 0.5, 0, x, y]);
    assert.ok(Math.abs(z[0] - x) < 1e-15 && Math.abs(z[1] - y) < 1e-15);
  }
});

test("foldTriangle puts any triangle's sides in order, and the relabelings are numbered as listed", () => {
  // The folded point has |z − 1/2| = shortest/longest and |z + 1/2| = middle/longest; perm names
  // the bodies at the ends of each (a, b: the longest side; b, c: the shortest); mirrored says
  // a, b, c ran clockwise. Random triangles with sides differing by more than 1e-9.
  // Measured: ratios 5.6e-16; no folded point outside D (x ≥ −1e-15).
  const rand = uniform(17);
  for (let i = 0; i < 5000; i++) {
    const q = Array.from({ length: 6 }, () => 4 * rand() - 2);
    const sides = [side(q, 0, 1), side(q, 0, 2), side(q, 1, 2)].sort((u, v) => u - v) as [number, number, number];
    if (sides[0] < 0.05 || sides[1] - sides[0] < 1e-9 || sides[2] - sides[1] < 1e-9) continue;
    const f = foldTriangle(q), [a, b, c] = f.perm;
    assert.ok(Math.abs(Math.hypot(f.x + 0.5, f.y) - sides[1] / sides[2]) < 1e-14 && Math.abs(Math.hypot(f.x - 0.5, f.y) - sides[0] / sides[2]) < 1e-14);
    assert.ok(inTriangle(f.x, f.y));
    assert.ok(side(q, a, b) === sides[2] && side(q, a, c) === sides[1] && side(q, b, c) === sides[0]);
    assert.equal(f.mirrored, turn(q, a, b, c) < 0);
    // The free-fall fold is the fold of the start as a triangle.
    const g = foldFreeFall(q[4]!, q[5]!), h = foldTriangle([-0.5, 0, 0.5, 0, q[4]!, q[5]!]);
    assert.deepEqual(g, h);
  }
  // Six different relabelings, each at its own index; the copies are each of them plain, then mirrored.
  assert.equal(new Set(PERMUTATIONS.map((p) => p.join())).size, 6);
  PERMUTATIONS.forEach((p, k) => {
    assert.deepEqual([...p].sort(), [0, 1, 2]);
    assert.equal(permIndex(p), k);
    assert.deepEqual([COPIES[2 * k]!.perm, COPIES[2 * k]!.mirrored, COPIES[2 * k + 1]!.perm, COPIES[2 * k + 1]!.mirrored], [p, false, p, true]);
  });
});

test("the plane as the shape sphere: s from the sides of the start, and back", () => {
  // For equal masses, with r12 = 1, a = r13², b = r23²: s1 = 3/(1 + a + b) − 1 (r12² over the moment
  // of inertia), |s3| = 2√3 |y|/(1 + a + b) (the area), s3 has the sign of y, and |s| = 1.
  // Measured over [−3, 3]²: s1 6.7e-16, |s3| 5.6e-16, |s| − 1 4.4e-16. The way back, as a fraction
  // of 1 + |z|² (the sphere is flattened by that near infinity): 4.1e-16 (3.5e-15 unscaled).
  const rand = uniform(19);
  for (let i = 0; i < 5000; i++) {
    const x = 6 * rand() - 3, y = 6 * rand() - 3, sum = 1 + Math.hypot(x + 0.5, y) ** 2 + Math.hypot(x - 0.5, y) ** 2;
    const s = shapeOfPlane(x, y);
    assert.ok(Math.abs(s[0] - (3 / sum - 1)) < 1e-14 && Math.abs(Math.abs(s[2]) - (2 * Math.sqrt(3) * Math.abs(y)) / sum) < 1e-14);
    assert.ok(Math.abs(Math.hypot(s[0], s[1], s[2]) - 1) < 1e-14);
    assert.equal(Math.sign(s[2]), Math.sign(y));
    const z = planeOfShape(s);
    assert.ok(Math.hypot(z[0] - x, z[1] - y) < 1e-14 * (1 + x * x + y * y), `(${x}, ${y})`);
  }
  // The corners: L is the pole, E and B are on the equator, E at s1 = 1 (bodies 1, 2 farthest apart).
  const L = shapeOfPlane(0, DOMAIN_HEIGHT), E = shapeOfPlane(0, 0), B = shapeOfPlane(0.5, 0);
  assert.ok(Math.abs(L[2] - 1) < 1e-15 && Math.hypot(L[0], L[1]) < 1e-15);
  assert.ok(Math.abs(E[0] - 1) < 1e-15 && Math.hypot(E[1], E[2]) < 1e-15);
  assert.ok(B[2] === 0 && Math.abs(B[0] - 0.5) < 1e-15);
  const back = planeOfShape([0, 0, -1]);
  assert.ok(Math.abs(back[0]) < 1e-15 && Math.abs(back[1] + DOMAIN_HEIGHT) < 1e-15);
});
