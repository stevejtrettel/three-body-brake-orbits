// Tests for switching binary regularization (src/regularize/switching.ts).
//
// Bounds (measured 2026-12-02). Integrated values, at tolerance 1e-13: about 10× the largest error
// measured at tolerance 1e-13 or 2e-13; through the Pythagorean close approaches the errors move by
// about 2× between the two.

import assert from "node:assert/strict";
import test from "node:test";

import { Dop853 } from "../src/integrate/dop853.ts";
import { sampleAt } from "../src/integrate/sample.ts";
import { NBodySystem } from "../src/model/nbody.ts";
import { chooseChart, pairRatio, RegularizedStepper } from "../src/regularize/switching.ts";

const close = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
const maxDiff = (a: Float64Array, b: Float64Array, n = a.length) => { let m = 0; for (let k = 0; k < n; k++) m = Math.max(m, Math.abs(a[k]! - b[k]!)); return m; };
const energy = (sys: NBodySystem, y: Float64Array) => sys.energy(y.subarray(0, 6), y.subarray(6));

/** Step until t = tEnd exactly, asserting every step is ok. */
function runTo(stepper: { t: number; step(tLimit?: number): string }, tEnd: number): void {
  while (stepper.t !== tEnd) assert.equal(stepper.step(tEnd), "ok");
}

// Burrau's Pythagorean problem: masses 3, 4, 5 at rest at the corners of a 3-4-5 triangle.
const PYTHAGOREAN = { masses: [3, 4, 5], y0: Float64Array.of(1, 3, -2, -1, 1, -1, 0, 0, 0, 0, 0, 0) };

/** Bodies i at (0, 0), j at (d, 0), k at (0, D): ρ_ij = d/D. */
function config(i: number, j: number, d: number, D: number): Float64Array {
  const q = new Float64Array(6), k = 3 - i - j;
  q[2 * j] = d;
  q[2 * k + 1] = D;
  return q;
}

test("pairRatio is r_ij / min(r_ik, r_jk)", () => {
  assert.equal(pairRatio(config(0, 2, 0.3, 2), [0, 2]), 0.15);
  assert.equal(pairRatio(config(0, 2, 0.3, 2), [2, 0]), 0.15);
});

test("chooseChart: Cartesian when apart, LC on a close pair, with hysteresis", () => {
  const equilateral = Float64Array.of(0, 0, 1, 0, 0.5, Math.sqrt(3) / 2);
  assert.equal(chooseChart(equilateral, null), null);
  assert.deepEqual(chooseChart(config(0, 2, 0.05, 1), null), [0, 2], "ρ = 0.05: enter");
  // ρ = 0.15, between enter (0.1) and leave (0.2): keep whatever we had.
  assert.equal(chooseChart(config(0, 2, 0.15, 1), null), null, "ρ = 0.15 from Cartesian: stay Cartesian");
  assert.deepEqual(chooseChart(config(0, 2, 0.15, 1), [0, 2]), [0, 2], "ρ = 0.15 from LC(1–3): stay");
  assert.equal(chooseChart(config(0, 2, 0.25, 1), [0, 2]), null, "ρ = 0.25: leave");
});

test("chooseChart: from one pair straight to another, and Cartesian at a triple encounter", () => {
  assert.deepEqual(chooseChart(config(1, 2, 0.05, 1), [0, 1]), [1, 2]);
  const tiny = Float64Array.of(0, 0, 1e-3, 0, 5e-4, 8.66e-4); // all three ~1e-3 apart
  assert.equal(chooseChart(tiny, null), null);
  assert.equal(chooseChart(tiny, [0, 1]), null);
});

test("Pythagorean problem: agrees with plain DOP853, in half the steps, with far better energy", () => {
  const sys = new NBodySystem({ masses: PYTHAGOREAN.masses }), y0 = PYTHAGOREAN.y0, E0 = energy(sys, y0);
  const reg = new RegularizedStepper(sys, { rtol: 1e-13, atol: 1e-13 }), plain = new Dop853(sys, { rtol: 1e-13, atol: 1e-13 });
  reg.reset(0, y0);
  plain.reset(0, y0);
  runTo(reg, 10);
  runTo(plain, 10);
  // Measured: difference 5.9e-10 (1.3e-9 at tolerance 2e-13); steps 433 vs 905, ratio 0.48 at both.
  assert.ok(maxDiff(reg.y, plain.y) < 1e-8, `t = 10: max difference ${maxDiff(reg.y, plain.y)}`);
  assert.ok(reg.switches > 0 && reg.stats.accepted < 0.6 * plain.stats.accepted, `${reg.switches} switches, ${reg.stats.accepted} vs ${plain.stats.accepted} steps`);
  // Through the closest approach (≈ 4e-4 at t ≈ 15.83): plain loses ~1e-8 in energy there (measured 1.2e-8).
  // This one, measured: 3.5e-11 (7.9e-11 at tolerance 2e-13).
  runTo(reg, 20);
  close(energy(sys, reg.y), E0, 1e-9, "energy at t = 20");
});

test("isosceles head-on collision of each pair: goes through, symmetric, energy kept, enters and leaves LC", () => {
  const sys = new NBodySystem({ masses: [1, 1, 1] }), tEnd = 2;
  for (const [i, j] of [[0, 1], [0, 2], [1, 2]] as const) {
    const k = 3 - i - j, y0 = new Float64Array(12);
    y0[2 * i] = -0.5; y0[2 * j] = 0.5; y0[2 * k + 1] = 2;
    const reg = new RegularizedStepper(sys, { rtol: 1e-13, atol: 1e-13 }), y = reg.y;
    reg.reset(0, y0);
    runTo(reg, tEnd);
    assert.ok(reg.switches >= 2, `pair ${i}${j}: ${reg.switches} switches`);
    // Measured: energy 2.0e-12 (4.1e-12 at tolerance 2e-13); symmetry 0.
    close(energy(sys, y), energy(sys, y0), 5e-11, `pair ${i}${j}: energy`);
    // The center of mass is at (0, 2/3) and stays there; the motion stays symmetric about x = 0.
    close(y[2 * i]!, -y[2 * j]!, 1e-11, `pair ${i}${j}: x_i = −x_j`);
    close(y[2 * i + 1]!, y[2 * j + 1]!, 1e-11, `pair ${i}${j}: y_i = y_j`);
    close(y[2 * k]!, 0, 1e-11, `pair ${i}${j}: x_k = 0`);
  }
});

test("forward through a collision and back again returns to the start", () => {
  const sys = new NBodySystem({ masses: [1, 1, 1] }), y0 = Float64Array.of(-0.5, 0, 0.5, 0, 0, 2, 0, 0, 0, 0, 0, 0);
  const reg = new RegularizedStepper(sys, { rtol: 1e-13, atol: 1e-13 });
  reg.reset(0, y0);
  runTo(reg, 1.5); // the 1–2 collision is at t ≈ 0.77
  reg.reset(1.5, reg.y.slice(), -1);
  runTo(reg, 0);
  // Measured: 3.2e-12 (7.3e-12 at tolerance 2e-13).
  assert.ok(maxDiff(reg.y, y0) < 1e-10, `max difference ${maxDiff(reg.y, y0)}`);
});

test("interpolate inside regularized steps matches plain DOP853 sampled at the same times; rewind lands exactly", () => {
  const sys = new NBodySystem({ masses: PYTHAGOREAN.masses }), y0 = PYTHAGOREAN.y0;
  const reg = new RegularizedStepper(sys, { rtol: 1e-13, atol: 1e-13 });
  reg.reset(0, y0);
  const samples: { t: number; y: Float64Array }[] = [];
  while (reg.t < 10) {
    assert.equal(reg.step(), "ok");
    if (reg.lastChart !== null) {
      const t = 0.5 * (reg.tPrev + reg.t), y = new Float64Array(12);
      reg.interpolate(t, y);
      samples.push({ t, y });
    }
  }
  // Sanity check that the comparison below sees many regularized steps: measured 51 (48 at tolerance 2e-13).
  assert.ok(samples.length > 20, `${samples.length} regularized steps sampled`);
  const plain = new Dop853(sys, { rtol: 1e-13, atol: 1e-13 }), y = new Float64Array(12);
  plain.reset(0, y0);
  // Positions only: near pericenter the acceleration is huge, so a phase error of ~1e-12 in time
  // is ~1e-7 in velocity, even between two independent references at tolerance 3e-15 (measured).
  // Here, measured: positions 6.6e-10 (1.3e-9 at tolerance 2e-13); velocities 1.7e-6.
  for (const s of samples) {
    assert.equal(sampleAt(plain, s.t, y), "ok");
    assert.ok(maxDiff(s.y, y, 6) < 1e-8, `t = ${s.t}: max position difference ${maxDiff(s.y, y, 6)}`);
  }

  // Rule 8 (exact events): rewind, then step to a time inside the step; it lands there exactly.
  reg.reset(0, y0);
  while (reg.lastChart === null || reg.t < 1) assert.equal(reg.step(), "ok");
  const tMid = 0.5 * (reg.tPrev + reg.t), yMid = new Float64Array(12);
  reg.interpolate(tMid, yMid);
  reg.rewind();
  assert.equal(reg.step(tMid), "ok");
  assert.equal(reg.t, tMid);
  // Rounding: the landing and interpolate() use the same dense output. Measured: 2.2e-16 (4.4e-16 at
  // tolerance 2e-13).
  assert.ok(maxDiff(reg.y, yMid) < 5e-15, `landed state vs dense output: ${maxDiff(reg.y, yMid)}`);
});

test("a moving center of mass: matches plain DOP853, and the motion is the one at rest carried along (Galilean)", () => {
  // The Pythagorean start, shifted by D and moving with velocity V, started at t0 = 3 (the center of
  // mass is carried from t0). Truths: plain DOP853 on the same moving start, which knows nothing of
  // frames (t0 + 10 is before the closest approach), and the start at rest, shifted by D + V (t − t0),
  // through the closest approach (t0 + 20). Measured (tolerance 1e-13; 2e-13 in brackets): landed
  // against plain, positions 3.7e-10 (3.4e-10), velocities 1.0e-9 (8.8e-10); inside regularized steps,
  // positions 1.7e-9 (1.8e-9) over 52 samples; Galilean, positions 2.7e-13 (3.6e-13), velocities
  // 7.5e-13 (8.8e-13); center of mass 4.4e-16 (rounding of values ~8). 8 chart changes by t0 + 10.
  const sys = new NBodySystem({ masses: PYTHAGOREAN.masses }), D = [2, 1], V = [0.3, -0.1], t0 = 3;
  // y with every position shifted by (dx, dy) and every velocity by (vx, vy)
  const shifted = (y: Float64Array, dx: number, dy: number, vx: number, vy: number) =>
    y.map((x, k) => x + (k < 6 ? (k % 2 === 0 ? dx : dy) : (k % 2 === 0 ? vx : vy)));
  const moving = shifted(PYTHAGOREAN.y0, D[0]!, D[1]!, V[0]!, V[1]!);
  const reg = new RegularizedStepper(sys, { rtol: 1e-13, atol: 1e-13 }), plain = new Dop853(sys, { rtol: 1e-13, atol: 1e-13 });
  reg.reset(t0, moving);
  plain.reset(t0, moving);
  const y = new Float64Array(12), z = new Float64Array(12);
  let samples = 0;
  while (reg.t < t0 + 10) {
    assert.equal(reg.step(t0 + 10), "ok");
    if (reg.lastChart !== null) {
      const t = 0.5 * (reg.tPrev + reg.t);
      reg.interpolate(t, y);
      assert.equal(sampleAt(plain, t, z), "ok");
      assert.ok(maxDiff(y, z, 6) < 2e-8, `t = ${t}: max position difference ${maxDiff(y, z, 6)}`);
      samples += 1;
    }
  }
  assert.ok(reg.switches > 0 && samples > 20, `${reg.switches} switches, ${samples} regularized steps sampled`);
  runTo(plain, t0 + 10);
  assert.ok(maxDiff(reg.y, plain.y) < 1e-8, `t0 + 10: max difference ${maxDiff(reg.y, plain.y)}`);

  const atRest = new RegularizedStepper(sys, { rtol: 1e-13, atol: 1e-13 });
  atRest.reset(t0, PYTHAGOREAN.y0);
  runTo(reg, t0 + 20);
  runTo(atRest, t0 + 20);
  const carried = shifted(atRest.y, D[0]! + V[0]! * 20, D[1]! + V[1]! * 20, V[0]!, V[1]!);
  assert.ok(maxDiff(reg.y, carried) < 1e-11, `t0 + 20: max difference from the carried rest motion ${maxDiff(reg.y, carried)}`);
  const c = new Float64Array(2), c0 = new Float64Array(2);
  sys.centerOfMass(reg.y.subarray(0, 6), c);
  sys.centerOfMass(moving.subarray(0, 6), c0);
  close(c[0]!, c0[0]! + V[0]! * 20, 1e-14, "center of mass x");
  close(c[1]!, c0[1]! + V[1]! * 20, 1e-14, "center of mass y");
});
