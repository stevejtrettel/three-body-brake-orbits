// Tests for the global Lemaître–Moeckel–Montgomery regularization
// (src/regularize/lemaitre.ts). Each check goes through an independent path:
// Cartesian energies from NBodySystem, finite differences, plain DOP853.
//
// Bounds (measured 2026-12-02). Round trips, τ and K at a point: rounding, about 10× the error
// measured, which is a few units in the last place of the values (coordinates ≤ 0.7, τ ≈ 0.04,
// K ≤ 0.15). Integrated values, at tolerance 1e-13: about 10× the largest error measured at tolerance
// 1e-13 or 2e-13; through collisions and the Pythagorean close approach the errors move by up to 2×
// between the two.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { initialState, type InitialConditionSet } from "../src/ics/initial-conditions.ts";
import { Dop853 } from "../src/integrate/dop853.ts";
import { NBodySystem } from "../src/model/nbody.ts";
import { sampleAt } from "../src/integrate/sample.ts";
import { LemaitreThreeBody } from "../src/regularize/lemaitre.ts";
import { PhysicalTimeStepper } from "../src/regularize/physical-time.ts";
import { RegularizedStepper } from "../src/regularize/switching.ts";

const close = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
const load = (id: string) => JSON.parse(readFileSync(new URL(`../data/ics/${id}.json`, import.meta.url), "utf8")) as InitialConditionSet;
const energy = (sys: NBodySystem, y: Float64Array) => sys.energy(y.subarray(0, 6), y.subarray(6));
const distances = (q: Float64Array) => [[0, 1], [2, 0], [1, 2]].map(([i, j]) => Math.hypot(q[2 * i!]! - q[2 * j!]!, q[2 * i! + 1]! - q[2 * j! + 1]!));

/** A Cartesian state in the center-of-mass frame. */
function cartesian(masses: number[], y: number[]): Float64Array {
  const s = Float64Array.from(y);
  new NBodySystem({ masses }).toCenterOfMassFrame(s, s);
  return s;
}

const MASSES = [1, 0.7, 1.3];
const Y = cartesian(MASSES, [-0.4, 0.1, 0.6, -0.3, 0.2, 0.9, 0.3, -0.5, -0.2, 0.4, 0.1, 0.2]);

test("round trip Cartesian → x, ξ → Cartesian, from every quadrant", () => {
  const sys = new LemaitreThreeBody({ masses: MASSES, energy: 0 }), w = new Float64Array(9), back = new Float64Array(12);
  // Rotate the configuration around, so the square roots land on all branches.
  for (let k = 0; k < 12; k++) {
    const a = (2 * Math.PI * k) / 12, c = Math.cos(a), s = Math.sin(a), y = new Float64Array(12);
    for (let i = 0; i < 6; i++) { y[2 * i] = c * Y[2 * i]! - s * Y[2 * i + 1]!; y[2 * i + 1] = s * Y[2 * i]! + c * Y[2 * i + 1]!; }
    sys.fromCartesian(y, 1.25, w);
    sys.toCartesian(w, back);
    assert.equal(w[8], 1.25);
    // Measured: ≤ 4.4e-16.
    for (let j = 0; j < 12; j++) close(back[j]!, y[j]!, 5e-15, `angle ${k}/12, component ${j}`);
  }
});

test("K = τ (H − h), with H the ordinary Cartesian energy and τ from the distances", () => {
  const nbody = new NBodySystem({ masses: MASSES }), w = new Float64Array(9), y = new Float64Array(12);
  for (const h of [-2, -0.3, 0, 1.7]) {
    const sys = new LemaitreThreeBody({ masses: MASSES, energy: h });
    sys.fromCartesian(Y, 0, w);
    // Perturb the momenta so the state is generic, then go back down independently.
    for (let k = 4; k < 8; k++) w[k] = w[k]! + 0.3 * Math.sin(7 * k);
    sys.toCartesian(w, y);
    const [r12, r31, r23] = distances(y);
    const tau = (r12! * r23! * r31!) / (r12! + r23! + r31!) ** 3;
    // Measured: τ 2.8e-17, K 1.4e-16.
    close(sys.timeRate(w), tau, 2e-16, "τ");
    close(sys.constraint(w), tau * (energy(nbody, y) - h), 1e-15, `K at h = ${h}`);
  }
});

test("Hamilton's equations: the right-hand side matches finite differences of K", () => {
  const sys = new LemaitreThreeBody({ masses: MASSES, energy: -0.8 }), w = new Float64Array(9), f = new Float64Array(9);
  sys.fromCartesian(Y, 0, w);
  for (let k = 4; k < 8; k++) w[k] = w[k]! - 0.2 * Math.cos(3 * k);
  sys.rhs(0, w, f);
  const dK = (k: number) => {
    const eps = 1e-6, p = w.slice(), m = w.slice();
    p[k] = p[k]! + eps; m[k] = m[k]! - eps;
    return (sys.constraint(p) - sys.constraint(m)) / (2 * eps);
  };
  // Canonical pairs (Re x_k, Re ξ_k), (Im x_k, Im ξ_k): x′ = ∂K/∂ξ, ξ′ = −∂K/∂x.
  // Central differences, ε = 1e-6: truncation ε²K‴/6 ≈ 2e-13 K‴, rounding ≈ ulp(K)/ε ≈ 1e-11 (K ~ 0.1).
  // Measured: 7.6e-12.
  for (let k = 0; k < 4; k++) {
    close(f[k]!, dK(4 + k), 1e-10, `x′ component ${k}`);
    close(f[4 + k]!, -dK(k), 1e-10, `ξ′ component ${k}`);
  }
  close(f[8]!, sys.timeRate(w), 0, "t′ = τ");
});

test("figure-eight: matches plain DOP853 at the same physical time; stays on K = 0", () => {
  const set = load("figure-eight"), { masses, y0 } = initialState(set, set.orbits[0]!), nbody = new NBodySystem({ masses });
  nbody.toCenterOfMassFrame(y0, y0);
  const sys = new LemaitreThreeBody({ masses, energy: energy(nbody, y0) }), w0 = new Float64Array(9);
  sys.fromCartesian(y0, 0, w0);
  close(sys.constraint(w0), 0, 2e-16, "starts on K = 0"); // measured 2.1e-17
  const reg = new Dop853(sys, { rtol: 1e-13, atol: 1e-13 });
  reg.reset(0, w0);
  while (reg.y[8]! < 5) assert.equal(reg.step(), "ok");
  const t = reg.y[8]!, y = new Float64Array(12);
  sys.toCartesian(reg.y, y);
  const plain = new Dop853(nbody, { rtol: 1e-13, atol: 1e-13 });
  plain.reset(0, y0);
  while (plain.t < t) assert.equal(plain.step(t), "ok");
  // Measured: state 3.6e-12 (7.5e-12 at tolerance 2e-13); K 4.9e-17 (1.9e-15 at 2e-13).
  for (let k = 0; k < 12; k++) close(y[k]!, plain.y[k]!, 1e-10, `component ${k} at t = ${t}`);
  close(sys.constraint(reg.y), 0, 2e-14, "K");
});

test("isosceles head-on collision of each pair: goes through, symmetric, energy kept", () => {
  const masses = [1, 1, 1], nbody = new NBodySystem({ masses }), tEnd = 2;
  for (const [i, j] of [[0, 1], [0, 2], [1, 2]] as const) {
    const k = 3 - i - j, y0 = new Float64Array(12);
    y0[2 * i] = -0.5; y0[2 * j] = 0.5; y0[2 * k + 1] = 2;
    nbody.toCenterOfMassFrame(y0, y0);
    const E = energy(nbody, y0), sys = new LemaitreThreeBody({ masses, energy: E }), w0 = new Float64Array(9);
    sys.fromCartesian(y0, 0, w0);
    const reg = new Dop853(sys, { rtol: 1e-13, atol: 1e-13 });
    reg.reset(0, w0);
    let minR = Infinity;
    const y = new Float64Array(12);
    while (reg.y[8]! < tEnd) {
      assert.equal(reg.step(), "ok", `pair ${i}${j}`);
      sys.toCartesian(reg.y, y);
      minR = Math.min(minR, Math.hypot(y[2 * j]! - y[2 * i]!, y[2 * j + 1]! - y[2 * i + 1]!));
    }
    // minR is the smallest distance at the ends of steps (the exact path collides; the distances start
    // at 1): measured 3.8e-4 to 6.1e-4, 8.4e-4 at tolerance 2e-13. Measured: K 1.3e-14, energy 3.6e-13,
    // symmetry 2.7e-15 (1.5e-14, 4.2e-13 and 1.9e-15 at 2e-13).
    assert.ok(minR < 1e-2, `pair ${i}${j}: closest approach ${minR} (the collision is at t ≈ 0.77)`);
    close(sys.constraint(reg.y), 0, 2e-13, `pair ${i}${j}: K`);
    close(energy(nbody, y), E, 5e-12, `pair ${i}${j}: energy of the Cartesian state`);
    close(y[2 * i]!, -y[2 * j]!, 2e-14, `pair ${i}${j}: x_i = −x_j`);
    close(y[2 * i + 1]!, y[2 * j + 1]!, 2e-14, `pair ${i}${j}: y_i = y_j`);
    close(y[2 * k]!, 0, 2e-14, `pair ${i}${j}: x_k = 0`);
  }
});

/** The Lemaître system as a Stepper in physical time. */
function lemaitreStepper(masses: number[]): PhysicalTimeStepper<LemaitreThreeBody> {
  return new PhysicalTimeStepper(new NBodySystem({ masses }), (energy) => new LemaitreThreeBody({ masses, energy }), { rtol: 1e-13, atol: 1e-13 });
}

/** The Cartesian state at physical time T, and K there. */
function lemaitreAt(masses: number[], y0: Float64Array, T: number): { y: Float64Array; K: number } {
  const stepper = lemaitreStepper(masses), y = new Float64Array(12);
  stepper.reset(0, y0);
  assert.equal(sampleAt(stepper, T, y), "ok");
  return { y, K: stepper.regularizedSystem.constraint(stepper.w) };
}

test("two different regularizations agree: Lemaître vs the switching Levi-Civita integrator", () => {
  const maxDiff = (a: Float64Array, b: Float64Array) => Math.max(...Array.from({ length: 6 }, (_, k) => Math.abs(a[k]! - b[k]!)));
  // Through an exact head-on collision of 1 and 2 (at t ≈ 0.77), where plain DOP853 stops;
  // and the Pythagorean problem through its closest approach (t ≈ 15.83). Measured: 3.7e-12, 1.1e-10
  // (8.4e-12, 2.5e-10 at tolerance 2e-13); K 1.0e-14.
  for (const [masses, start, T, tol] of [
    [[1, 1, 1], [-0.5, 0, 0.5, 0, 0, 2, 0, 0, 0, 0, 0, 0], 2, 1e-10],
    [[3, 4, 5], [1, 3, -2, -1, 1, -1, 0, 0, 0, 0, 0, 0], 20, 2e-9],
  ] as [number[], number[], number, number][]) {
    const y0 = cartesian(masses, start), lem = lemaitreAt(masses, y0, T);
    const sw = new RegularizedStepper(new NBodySystem({ masses }), { rtol: 1e-13, atol: 1e-13 }), y = new Float64Array(12);
    sw.reset(0, y0);
    assert.equal(sampleAt(sw, T, y), "ok");
    assert.ok(maxDiff(lem.y, y) < tol, `masses ${masses}, t = ${T}: max position difference ${maxDiff(lem.y, y)}`);
    close(lem.K, 0, 1e-13, `masses ${masses}: K`);
  }
});

test("as a Stepper in physical time: lands on tLimit, interpolates, rewinds, and carries a moving center of mass", () => {
  const masses = [3, 4, 5], nbody = new NBodySystem({ masses });
  // The Pythagorean start, moving with velocity (0.3, −0.1) and shifted by (2, 1).
  const y0 = Float64Array.of(3, 4, 0, 0, 3, 0, 0.3, -0.1, 0.3, -0.1, 0.3, -0.1);
  const lem = lemaitreStepper(masses), plain = new Dop853(nbody, { rtol: 1e-13, atol: 1e-13 });
  lem.reset(0, y0);
  plain.reset(0, y0);
  // Measured 2026-12-03 (after DOP853 began keeping its proposed step past a limit): 6.6e-14, 1.3e-11,
  // 9.2e-11 at t = 1, 2.5, 4 (2.2e-11 at t = 4 at tolerance 2e-13).
  for (const T of [1, 2.5, 4]) {
    while (lem.t !== T) assert.equal(lem.step(T), "ok");
    while (plain.t !== T) assert.equal(plain.step(T), "ok");
    for (let k = 0; k < 12; k++) close(lem.y[k]!, plain.y[k]!, 1e-9, `t = ${T}, component ${k}`);
  }
  // Interpolate inside a step, then rewind and land there exactly.
  assert.equal(lem.step(), "ok");
  const tMid = 0.5 * (lem.tPrev + lem.t), yMid = new Float64Array(12);
  lem.interpolate(tMid, yMid);
  lem.rewind();
  assert.equal(lem.step(tMid), "ok");
  assert.equal(lem.t, tMid);
  // Measured 2026-12-03: 5.4e-15 (2.3e-14 at tolerance 2e-13).
  for (let k = 0; k < 12; k++) close(lem.y[k]!, yMid[k]!, 2e-13, `landed vs dense output, component ${k}`);
  // The center of mass moves uniformly: at t it is (2 + 0.3 t, 1 − 0.1 t). Rounding: measured ≤ 4.4e-16,
  // one unit in the last place of 2.
  const c = new Float64Array(2);
  nbody.centerOfMass(lem.y.subarray(0, 6), c);
  close(c[0]!, 2 + 0.3 * tMid, 5e-15, "center of mass x");
  close(c[1]!, 1 - 0.1 * tMid, 5e-15, "center of mass y");
});
