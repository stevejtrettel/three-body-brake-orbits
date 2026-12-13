import assert from "node:assert/strict";
import test from "node:test";

import { dop853Tableau as T } from "../src/integrate/dop853-coefficients.ts";
import { orderResiduals, rootedTrees } from "./helpers/rk-order-conditions.ts";

// Residuals in doubles are ≤ ~6e-15. TOL is loose enough for round-off and
// tight enough to catch a relative error of 1e-12 in any one coefficient
// (see the sensitivity test at the bottom). Measured 2026-12-02: order residuals
// ≤ 5.0e-15; row sums ≤ 6.1e-15 (row 10, whose entries reach 33, unit 7.1e-15);
// the dense weights at θ = 1 equal b exactly.
const TOL = 5e-14;
const S = T.stages;

function assertOrder(label: string, residuals: number[], order: number, nextOrderFails: boolean): void {
  for (let p = 1; p <= order; p++) {
    assert.ok(residuals[p]! < TOL, `${label}: order ${p} residual ${residuals[p]}`);
  }
  if (nextOrderFails) {
    // Measured: the smallest next-order residual is 7.5e-6 (dense, θ = 0.1), far above round-off.
    assert.ok(residuals[order + 1]! > 1e-8, `${label}: expected order exactly ${order}, residual ${residuals[order + 1]}`);
  }
}

// Linear combinations of stage-weight vectors (length 16).
const unit = (stage: number): number[] => Array.from({ length: S }, (_, i) => (i === stage - 1 ? 1 : 0));
const lin = (...terms: [number, readonly number[]][]): number[] =>
  Array.from({ length: S }, (_, i) => terms.reduce((sum, [c, v]) => sum + c * (v[i] ?? 0), 0));

// Dense output weights b(θ) over 16 stages, mirroring Hairer's contd8:
//   y(θ) = y0 + θ(r1 + θ'(r2 + θ(r3 + θ'(r4 + θ(r5 + θ'(r6 + θ r7))))))   θ' = 1 − θ
// with r1 = h Σ b k, r2 = h k1 − r1, r3 = r1 − h k13 − r2, r4..r7 = h Σ d_K k.
function denseWeights(theta: number): number[] {
  const t1 = 1 - theta;
  const r1 = lin([1, T.b]);
  const r2 = lin([1, unit(1)], [-1, r1]);
  const r3 = lin([1, r1], [-1, unit(13)], [-1, r2]);
  const [d4, d5, d6, d7] = T.d;
  const inner = lin([1, d4], [theta, lin([1, d5], [t1, lin([1, d6], [theta, d7])])]);
  let w = lin([1, r3], [t1, inner]);
  w = lin([1, r2], [theta, w]);
  w = lin([1, r1], [t1, w]);
  return lin([theta, w]);
}

test("rooted tree counts match OEIS A000081 up to order 8", () => {
  const counts = new Array<number>(9).fill(0);
  for (const t of rootedTrees(8)) counts[t.order]! += 1;
  assert.deepEqual(counts.slice(1), [1, 1, 2, 4, 9, 20, 48, 115]);
});

test("row sums: Σ_j a_ij = c_i for all 16 stages", () => {
  for (let i = 0; i < S; i++) {
    const sum = T.a[i]!.reduce((s, x) => s + x, 0);
    assert.ok(Math.abs(sum - T.c[i]!) < TOL, `stage ${i + 1}: ${sum} vs ${T.c[i]}`);
  }
});

test("stage 13 row equals b (first-same-as-last)", () => {
  for (let j = 0; j < 12; j++) assert.equal(T.a[12]![j], T.b[j]);
});

test("main method b has order 8", () => {
  assertOrder("b", orderResiduals(T.a, T.b, 8), 8, false);
});

test("b − er is a 5th-order method (error estimator of order 5)", () => {
  const b5 = T.b.map((x, i) => x - T.er[i]!);
  assertOrder("b − er", orderResiduals(T.a, b5, 6), 5, true);
});

test("bhh is a 3rd-order method (stages 1, 9, 12)", () => {
  assertOrder("bhh", orderResiduals(T.a, T.bhh, 4), 3, true);
});

test("dense output has order 7 for θ in (0, 1)", () => {
  for (const theta of [0.1, 0.3, 0.5, 0.71, 0.9]) {
    assertOrder(`dense θ=${theta}`, orderResiduals(T.a, denseWeights(theta), 8, theta), 7, true);
  }
});

test("dense output at θ = 0 and θ = 1 reproduces the step endpoints", () => {
  const w0 = denseWeights(0), w1 = denseWeights(1);
  for (let i = 0; i < S; i++) {
    assert.equal(w0[i], 0);
    assert.ok(Math.abs(w1[i]! - (i < 12 ? T.b[i]! : 0)) < TOL, `stage ${i + 1}`);
  }
});

test("the checker detects a 1e-12 relative error in one coefficient", () => {
  const a = T.a.map((row) => [...row]);
  a[11]![9]! *= 1 + 1e-12; // a1210
  // Measured: the largest residual becomes 3.9e-12, 80× TOL.
  const r = orderResiduals(a, T.b, 8);
  assert.ok(Math.max(...r) > TOL, `perturbation went unnoticed: ${Math.max(...r)}`);
});
