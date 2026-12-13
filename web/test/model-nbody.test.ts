// Tests for the N-body model (src/model/nbody.ts).
//
// Bounds (measured 2026-12-02). Identities, invariances and round trips: rounding, a few units in the
// last place of the values involved: 1e-15 and 1e-14 on values near 1 (unit 2.2e-16), 1e-14 and 1e-13
// on forces, U, H, J and I up to 17 (unit 3.6e-15). Finite differences: truncation and rounding,
// written with the test. Literature constants: the precision of the source. Integrated values, at
// tolerance 1e-12: about 10× the error measured.

import assert from "node:assert/strict";
import test from "node:test";

import { Dop853 } from "../src/integrate/dop853.ts";
import { NBodySystem } from "../src/model/nbody.ts";
import { figureEight } from "./helpers/ode-problems.ts";

const close = (a: number, b: number, tol: number, msg: string) =>
  assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (diff ${Math.abs(a - b)})`);

/** Deterministic pseudo-random configuration (no Math.random in tests). */
function config(N: number, seed: number): Float64Array {
  const q = new Float64Array(2 * N);
  let s = seed;
  for (let k = 0; k < 2 * N; k++) { s = (s * 16807) % 2147483647; q[k] = (s / 2147483647) * 4 - 2; }
  return q;
}

test("forces are the gradient of the force function (a = 1 and a = 2, unequal masses)", () => {
  for (const exponent of [1, 2, 0.5]) {
    const sys = new NBodySystem({ masses: [1, 2.5, 0.7, 1.3], exponent });
    const q = config(4, 7), F = new Float64Array(8), qp = Float64Array.from(q), qm = Float64Array.from(q);
    sys.forces(q, F);
    // Central difference, step 1e-6: truncation h²|U‴|/6 ≈ 1e-13 (closest pair 1.5 apart), rounding
    // ε|U|/h ≈ 1.5e-9 (|U| ≤ 7). Measured ≤ 4.5e-10.
    const h = 1e-6;
    for (let k = 0; k < 8; k++) {
      qp[k] = q[k]! + h; qm[k] = q[k]! - h;
      const fd = (sys.forceFunction(qp) - sys.forceFunction(qm)) / (2 * h);
      qp[k] = q[k]!; qm[k] = q[k]!;
      close(fd, F[k]!, 1e-6 * (1 + Math.abs(F[k]!)), `a=${exponent} component ${k}`);
    }
  }
});

test("forceFunctionAndForces agrees with the separate calls; accelerations = forces / m", () => {
  const sys = new NBodySystem({ masses: [3, 4, 5] }), q = config(3, 11);
  const F1 = new Float64Array(6), F2 = new Float64Array(6), A = new Float64Array(6);
  const U = sys.forceFunctionAndForces(q, F1);
  sys.forces(q, F2);
  sys.accelerations(q, A);
  assert.equal(U, sys.forceFunction(q));
  assert.deepEqual([...F1], [...F2]);
  // Measured ≤ 2.2e-16.
  for (let i = 0; i < 3; i++) for (let c = 0; c < 2; c++) close(A[2 * i + c]!, F1[2 * i + c]! / sys.masses[i]!, 1e-14, `body ${i}`);
});

test("Newton's third law: the forces sum to zero", () => {
  const sys = new NBodySystem({ masses: [1, 2, 3, 4, 5] }), F = new Float64Array(10);
  sys.forces(config(5, 3), F);
  let fx = 0, fy = 0;
  for (let i = 0; i < 5; i++) { fx += F[2 * i]!; fy += F[2 * i + 1]!; }
  // Forces up to 8.2 (unit 1.8e-15). Measured: 0 and 8.9e-16.
  close(fx, 0, 1e-14, "Σ Fx");
  close(fy, 0, 1e-14, "Σ Fy");
});

test("central configurations: Û = √I·U matches known constants and q̈ = −(U/I) q", () => {
  // Equal masses, center of mass at the origin, scaled to I = 1.
  const cases: { name: string; masses: number[]; q: number[]; Uhat: number }[] = [
    { name: "Lagrange", masses: [1, 1, 1], Uhat: 3,
      q: [0, 1, -Math.sqrt(3) / 2, -0.5, Math.sqrt(3) / 2, -0.5].map((x) => x / Math.sqrt(3)) },
    { name: "Euler", masses: [1, 1, 1], Uhat: 5 / Math.SQRT2,
      q: [-Math.SQRT1_2, 0, 0, 0, Math.SQRT1_2, 0] },
    { name: "square", masses: [1, 1, 1, 1], Uhat: 4 * Math.SQRT2 + 2,
      q: [0.5, 0, 0, 0.5, -0.5, 0, 0, -0.5] },
    { name: "equilateral + center", masses: [1, 1, 1, 1], Uhat: 3 + 3 * Math.sqrt(3),
      q: [0, 1, -Math.sqrt(3) / 2, -0.5, Math.sqrt(3) / 2, -0.5, 0, 0].map((x) => x / Math.sqrt(3)) },
  ];
  // Measured: I ≤ 2.2e-16, Û ≤ 1.8e-15 (Û up to 8.2), CC equation ≤ 8.9e-16.
  for (const c of cases) {
    const sys = new NBodySystem({ masses: c.masses }), q = Float64Array.from(c.q);
    const I = sys.momentOfInertia(q), U = sys.forceFunction(q), A = new Float64Array(q.length);
    close(I, 1, 1e-14, `${c.name} I`);
    close(Math.sqrt(I) * U, c.Uhat, 1e-13, `${c.name} Û`);
    sys.accelerations(q, A);
    for (let k = 0; k < q.length; k++) close(A[k]!, -(U / I) * q[k]!, 1e-13, `${c.name} CC equation [${k}]`);
  }
});

test("Euler central configuration for masses 1, 2, 3 (mass 2 in the middle)", () => {
  // Bodies at 0, r, 1 + r with r the root of the Euler quintic (literature.md §4):
  // r = 0.7806718588, Û = 17.1108237257 (10 digits, from the literature sweep).
  const r = 0.7806718588, masses = [1, 2, 3], sys = new NBodySystem({ masses });
  const x = [0, r, 1 + r], M = 6, cx = (1 * x[0]! + 2 * x[1]! + 3 * x[2]!) / M;
  const q = Float64Array.from([x[0]! - cx, 0, x[1]! - cx, 0, x[2]! - cx, 0]);
  const I = sys.momentOfInertia(q), U = sys.forceFunction(q), A = new Float64Array(6);
  close(Math.sqrt(I) * U, 17.1108237257, 1e-8, "Û");
  sys.accelerations(q, A);
  for (let k = 0; k < 6; k += 2) close(A[k]!, -(U / I) * q[k]!, 1e-8, `CC equation body ${k / 2}`);
});

test("U, H, J, I are unchanged by rotating the configuration", () => {
  const sys = new NBodySystem({ masses: [1, 2, 3] }), q = config(3, 5), v = config(3, 9);
  const th = 0.73, c = Math.cos(th), s = Math.sin(th), rot = (z: Float64Array) => {
    const out = new Float64Array(z.length);
    for (let i = 0; i < z.length; i += 2) { out[i] = c * z[i]! - s * z[i + 1]!; out[i + 1] = s * z[i]! + c * z[i + 1]!; }
    return out;
  };
  const qr = rot(q), vr = rot(v);
  // U = 8.0, H = 5.9, J = 11.9, I = 17.4. Measured: J 1.8e-15, the others 0.
  close(sys.forceFunction(qr), sys.forceFunction(q), 1e-13, "U");
  close(sys.energy(qr, vr), sys.energy(q, v), 1e-13, "H");
  close(sys.angularMomentum(qr, vr), sys.angularMomentum(q, v), 1e-13, "J");
  close(sys.momentOfInertia(qr), sys.momentOfInertia(q), 1e-13, "I");
});

test("U, forces and H are unchanged by translating the configuration", () => {
  const sys = new NBodySystem({ masses: [1, 2, 3] }), q = config(3, 5), v = config(3, 9);
  const qt = q.map((x, k) => x + (k % 2 === 0 ? 3.7 : -1.9)), F = new Float64Array(6), Ft = new Float64Array(6);
  sys.forces(q, F);
  sys.forces(qt, Ft);
  // U = 8.0, forces up to 6.4, H = 5.9. Measured: U 3.6e-15, forces 6.2e-15, H 3.6e-15 (rounding of
  // the shifted positions, a few units in the last place).
  close(sys.forceFunction(qt), sys.forceFunction(q), 1e-13, "U");
  for (let k = 0; k < 6; k++) close(Ft[k]!, F[k]!, 1e-13, `force ${k}`);
  close(sys.energy(qt, v), sys.energy(q, v), 1e-13, "H");
});

test("momentum is conserved along a run (unequal masses, momentum not zero)", () => {
  // A Runge–Kutta method keeps linear invariants exactly, so only rounding moves P: measured 9.0e-15
  // over 886 steps to t = 10 (|P| = 2.1). The energy, which DOP853 does not keep, moves by 1.1e-10.
  const sys = new NBodySystem({ masses: [1, 2, 3] }), y0 = new Float64Array(12);
  y0.set(config(3, 5));
  y0.set(config(3, 9).map((x) => x / 2), 6);
  const P0 = new Float64Array(2), P = new Float64Array(2), stepper = new Dop853(sys, { rtol: 1e-12, atol: 1e-12 });
  sys.linearMomentum(y0.subarray(6), P0);
  stepper.reset(0, y0);
  while (stepper.t !== 10) assert.equal(stepper.step(10), "ok");
  sys.linearMomentum(stepper.y.subarray(6), P);
  for (let k = 0; k < 2; k++) close(P[k]!, P0[k]!, 1e-13, `momentum ${k}`);
});

test("rhs matches the test-only figure-eight right-hand side exactly", () => {
  const sys = new NBodySystem({ masses: [1, 1, 1] }), ref = figureEight();
  const a = new Float64Array(12), b = new Float64Array(12);
  sys.rhs(0, ref.y0, a);
  ref.system.rhs(0, ref.y0, b);
  assert.equal(sys.dimension, 12);
  // Measured 0.
  for (let k = 0; k < 12; k++) close(a[k]!, b[k]!, 1e-15, `component ${k}`);
});

test("energy and angular momentum are conserved along the figure-eight", () => {
  const sys = new NBodySystem({ masses: [1, 1, 1] }), ref = figureEight();
  const stepper = new Dop853(sys, { rtol: 1e-12, atol: 1e-12 });
  const H = (y: Float64Array) => sys.energy(y.subarray(0, 6), y.subarray(6));
  const J = (y: Float64Array) => sys.angularMomentum(y.subarray(0, 6), y.subarray(6));
  const H0 = H(ref.y0), J0 = J(ref.y0);
  // The literature value has 12 decimals (±5e-13). Measured 9.5e-14.
  close(H0, -1.292970857122, 1e-12, "figure-eight energy (literature.md §5)");
  stepper.reset(0, ref.y0);
  while (stepper.t !== ref.period!) assert.equal(stepper.step(ref.period!), "ok");
  // Energy error ~10 × tol per period (measured 1.1e-11 here, as for Kepler). J: measured 4.3e-13.
  close(H(stepper.y), H0, 1e-10, "H after one period");
  close(J(stepper.y), J0, 5e-12, "J after one period");
});

test("center of mass and momentum", () => {
  const sys = new NBodySystem({ masses: [1, 3] }), out = new Float64Array(2);
  sys.centerOfMass(Float64Array.of(0, 0, 4, 8), out);
  assert.deepEqual([...out], [3, 6]);
  sys.linearMomentum(Float64Array.of(1, 2, -1, 0), out);
  assert.deepEqual([...out], [-2, 2]);
});

test("toCenterOfMassFrame: zero center of mass and momentum, same relative positions", () => {
  const sys = new NBodySystem({ masses: [1, 2, 3] });
  const y = Float64Array.of(0.3, -0.7, 1.1, 0.4, -0.5, 0.9, 0.2, 0.1, -0.3, 0.5, 0.7, -0.2), out = new Float64Array(12);
  sys.toCenterOfMassFrame(y, out);
  const c = new Float64Array(2), P = new Float64Array(2);
  sys.centerOfMass(out.subarray(0, 6), c);
  sys.linearMomentum(out.subarray(6), P);
  // Measured: center of mass and momentum ≤ 2.2e-16, relative x 1.1e-16, relative vy 0.
  for (const v of [...c, ...P]) close(v, 0, 1e-15, "center of mass / momentum");
  close(out[0]! - out[2]!, y[0]! - y[2]!, 1e-15, "relative x");
  close(out[7]! - out[9]!, y[7]! - y[9]!, 1e-15, "relative vy");
  sys.toCenterOfMassFrame(y, y); // in place
  assert.deepEqual([...y], [...out]);
});

test("rotateAboutCenterOfMass: keeps the center of mass, momentum, E and J; rotates relative vectors", () => {
  const sys = new NBodySystem({ masses: [1, 2, 3] });
  const y = Float64Array.of(0.3, -0.7, 1.1, 0.4, -0.5, 0.9, 0.2, 0.1, -0.3, 0.5, 0.7, -0.2), out = new Float64Array(12);
  const a = 0.7;
  sys.rotateAboutCenterOfMass(y, a, out);
  const c0 = new Float64Array(2), c1 = new Float64Array(2), P0 = new Float64Array(2), P1 = new Float64Array(2);
  sys.centerOfMass(y.subarray(0, 6), c0); sys.centerOfMass(out.subarray(0, 6), c1);
  sys.linearMomentum(y.subarray(6), P0); sys.linearMomentum(out.subarray(6), P1);
  // Measured: center of mass 0, momentum 2.2e-16, E 8.9e-16 (E = −5.6), relative vectors 2.2e-16,
  // J 3.3e-16, round trip 1.7e-16.
  for (let k = 0; k < 2; k++) { close(c1[k]!, c0[k]!, 1e-15, "center of mass"); close(P1[k]!, P0[k]!, 1e-15, "momentum"); }
  close(sys.energy(out.subarray(0, 6), out.subarray(6)), sys.energy(y.subarray(0, 6), y.subarray(6)), 1e-14, "E");
  // Relative positions turn by a: (q1 − q0) → R(a)(q1 − q0).
  const dx = y[2]! - y[0]!, dy = y[3]! - y[1]!;
  close(out[2]! - out[0]!, Math.cos(a) * dx - Math.sin(a) * dy, 1e-15, "relative x");
  close(out[3]! - out[1]!, Math.sin(a) * dx + Math.cos(a) * dy, 1e-15, "relative y");
  const com = new Float64Array(12);
  sys.toCenterOfMassFrame(y, com);
  const J = (s: Float64Array) => { const t = new Float64Array(12); sys.toCenterOfMassFrame(s, t); return sys.angularMomentum(t.subarray(0, 6), t.subarray(6)); };
  close(J(out), J(y), 1e-14, "J about the center of mass");
  sys.rotateAboutCenterOfMass(out, -a, out); // in place, and back
  for (let k = 0; k < 12; k++) close(out[k]!, y[k]!, 1e-15, `round trip ${k}`);
});

test("scaleToEnergy: hits the target energy; brake states scale by U; solutions map to solutions", () => {
  const sys = new NBodySystem({ masses: [1, 2, 3] });
  const y = Float64Array.of(0.3, -0.7, 1.1, 0.4, -0.5, 0.9, 0.2, 0.1, -0.3, 0.5, 0.7, -0.2), out = new Float64Array(12);
  const H = sys.energy(y.subarray(0, 6), y.subarray(6));
  const lambda = sys.scaleToEnergy(y, -1, out);
  // Measured: 0, except the energy at a = 2, 4.4e-16. λ = U = 4.3 is held to 4ε|U| = 3.8e-15,
  // about 4 units in its last place (8.9e-16).
  close(sys.energy(out.subarray(0, 6), out.subarray(6)), -1, 1e-14, "energy −1");
  close(lambda, H / -1, 1e-14, "λ = H / E for the Newtonian force");
  // At rest, λ = U: the free-fall triangle scaled to E = −1.
  const rest = Float64Array.of(-0.5, 0, 0.5, 0, 0.25, 0.4, 0, 0, 0, 0, 0, 0), U = new NBodySystem({ masses: [1, 1, 1] }).forceFunction(rest.subarray(0, 6));
  close(new NBodySystem({ masses: [1, 1, 1] }).scaleToEnergy(rest, -1, rest), U, 4 * Number.EPSILON * U, "λ = U at rest");
  close(rest[4]!, 0.25 * U, 1e-15, "positions multiplied by U");
  // Strong force (a = 2): H scales by λ^−2.
  const strong = new NBodySystem({ masses: [1, 2, 3], exponent: 2 });
  strong.scaleToEnergy(y, -1, out);
  close(strong.energy(out.subarray(0, 6), out.subarray(6)), -1, 1e-14, "energy −1, a = 2");
  assert.throws(() => sys.scaleToEnergy(y, 1, out), RangeError, "a bound state cannot be scaled to positive energy");
});

test("closestPair finds the nearest two bodies", () => {
  const sys = new NBodySystem({ masses: [1, 1, 1, 1] });
  assert.deepEqual(sys.closestPair(Float64Array.of(0, 0, 5, 0, 5, 0.25, -3, 1)), { i: 1, j: 2, distance: 0.25 });
});

test("invalid inputs are rejected", () => {
  assert.throws(() => new NBodySystem({ masses: [1] }), RangeError);
  assert.throws(() => new NBodySystem({ masses: [1, -1] }), RangeError);
  assert.throws(() => new NBodySystem({ masses: [1, 1], exponent: 0 }), RangeError);
});
