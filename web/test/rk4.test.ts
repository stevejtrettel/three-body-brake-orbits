// Tests for the fixed-step RK4 stepper (src/integrate/rk4.ts).
//
// Bounds (calibration comments rechecked 2026-12-02). Observed orders: a range around the theoretical
// order, with the errors beside each test. Errors: about 10× the calibration. Other thresholds are
// sanity checks, with the measured value beside them.

import assert from "node:assert/strict";
import test from "node:test";

import { Rk4 } from "../src/integrate/rk4.ts";
import { sampleAt } from "../src/integrate/sample.ts";
import { TraceState, traceTo } from "../src/integrate/trace.ts";
import type { OdeProblem } from "./helpers/ode-problems.ts";
import { blowUp, explicitTime, figureEight, harmonicOscillator, withCounter } from "./helpers/ode-problems.ts";

function run(p: OdeProblem, h: number, steps: number, direction: 1 | -1 = 1): Rk4 {
  const stepper = new Rk4(p.system);
  stepper.reset(p.t0, p.y0, direction, h);
  for (let k = 0; k < steps; k++) assert.equal(stepper.step(), "ok");
  return stepper;
}

function maxAbsDiff(a: Float64Array, b: Float64Array): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
}

/** Observed orders log2(e_k−1 / e_k) for errors at halving step sizes. */
const orders = (errs: number[]) => errs.slice(1).map((e, k) => Math.log2(errs[k]! / e));

test("reset costs 1 evaluation and each step 4 (dense output included)", () => {
  const p = harmonicOscillator(), { system, count } = withCounter(p.system);
  const stepper = new Rk4(system), out = new Float64Array(2);
  stepper.reset(0, p.y0, 1, 0.1);
  assert.equal(count(), 1);
  for (let k = 0; k < 5; k++) { stepper.step(); stepper.interpolate(stepper.tPrev + 0.05, out); }
  assert.equal(count(), 1 + 5 * 4);
  assert.equal(stepper.stats.evaluations, count());
  assert.equal(stepper.stats.accepted, 5);
  assert.equal(stepper.stats.rejected, 0);
});

test("reset requires a step size", () => {
  const p = harmonicOscillator(), stepper = new Rk4(p.system);
  assert.throws(() => stepper.reset(0, p.y0), RangeError);
  assert.throws(() => stepper.reset(0, p.y0, 1, 0), RangeError);
});

test("global order 4 on the harmonic oscillator", () => {
  // Calibration (one period, N steps): N=16: 1.2e-3, N=32: 7.7e-5, N=64: 4.8e-6; orders 3.94, 3.99.
  const p = harmonicOscillator(), exact = new Float64Array(2);
  const errs = [16, 32, 64].map((N) => {
    const stepper = run(p, p.period! / N, N);
    p.exact!(stepper.t, exact);
    return maxAbsDiff(stepper.y, exact);
  });
  for (const o of orders(errs)) assert.ok(o > 3.8 && o < 4.2, `observed order ${o} (errors ${errs})`);
});

test("stage times are right (explicit time dependence): order 4", () => {
  // y′ = cos(t) y over [0, 3]: wrong stage times drop the order to 1 or 2.
  // Calibration: N=30: 1.6e-7, N=60: 9.1e-9, N=120: 5.3e-10; orders 4.17, 4.09.
  const p = explicitTime(), exact = new Float64Array(1);
  const errs = [30, 60, 120].map((N) => {
    const stepper = run(p, 3 / N, N);
    p.exact!(stepper.t, exact);
    return Math.abs(stepper.y[0]! - exact[0]!);
  });
  for (const o of orders(errs)) assert.ok(o > 3.8 && o < 4.3, `observed order ${o} (errors ${errs})`);
});

test("backward integration retraces forward integration (up to the global error)", () => {
  // RK4 is not symmetric, so going forward and back returns only to within the
  // global error, not roundoff. Calibration: 8.7e-9. Time: 40 steps of 0.05 out and back, each
  // rounding t ≤ 2 by at most 2.2e-16, so ≤ 1.8e-14 (measured 3.2e-16).
  const p = harmonicOscillator(), h = 0.05, N = 40;
  const fwd = run(p, h, N), back = new Rk4(p.system);
  back.reset(fwd.t, fwd.y, -1, h);
  for (let k = 0; k < N; k++) assert.equal(back.step(), "ok");
  assert.ok(Math.abs(back.t - p.t0) < 2e-14);
  assert.ok(maxAbsDiff(back.y, p.y0) < 1e-7, `${maxAbsDiff(back.y, p.y0)}`);
});

test("step(tLimit) lands exactly, without leaving a sliver of a step; then reachedLimit", () => {
  const p = harmonicOscillator(), stepper = new Rk4(p.system);
  // T = 1 with h = 0.1: rounding makes 10 × 0.1 ≠ 1, but the 10th step must land on 1.
  stepper.reset(0, p.y0, 1, 0.1);
  let steps = 0;
  while (stepper.step(1) === "ok") steps += 1;
  assert.equal(stepper.t, 1);
  assert.equal(steps, 10);
  assert.equal(stepper.step(1), "reachedLimit");
  // A limit inside a step shortens it.
  stepper.reset(0, p.y0, 1, 0.1);
  assert.equal(stepper.step(0.03), "ok");
  assert.equal(stepper.t, 0.03);
  assert.equal(stepper.hNext, 0.1, "the step size itself is unchanged");
});

/** Max interpolation error within one step from (t0, exact y(t0)) of size h. */
function denseError(p: OdeProblem, t0: number, h: number): number {
  const y0 = new Float64Array(p.y0.length), exact = new Float64Array(p.y0.length), out = new Float64Array(p.y0.length);
  p.flow!(p.t0, p.y0, t0, y0);
  const stepper = new Rk4(p.system);
  stepper.reset(t0, y0, 1, h);
  stepper.step();
  let e = 0;
  for (let k = 1; k < 10; k++) {
    const t = t0 + (k / 10) * h;
    stepper.interpolate(t, out);
    p.flow!(t0, y0, t, exact);
    e = Math.max(e, maxAbsDiff(out, exact));
  }
  return e;
}

test("dense output (cubic Hermite) has local error O(h^4)", () => {
  // Calibration, h = 0.4, 0.2, 0.1: harmonic oscillator 8.7e-5, 3.5e-6, 2.3e-7 (orders 4.66, 3.90);
  // explicit time 3.4e-4, 2.2e-5, 1.4e-6 (orders 3.92, 4.00).
  for (const p of [harmonicOscillator(), explicitTime()]) {
    const errs = [0.4, 0.2, 0.1].map((h) => denseError(p, 0.3, h));
    for (const o of orders(errs)) assert.ok(o > 3.7, `${p.name}: observed local order ${o} (errors ${errs})`);
  }
});

test("interpolation: exact at the endpoints, slope f at both ends, and it doesn't change the integration", () => {
  const p = harmonicOscillator(), a = new Rk4(p.system), b = new Rk4(p.system), out = new Float64Array(2);
  a.reset(0, p.y0, 1, 0.2);
  b.reset(0, p.y0, 1, 0.2);
  for (let k = 0; k < 5; k++) {
    a.step(); b.step();
    for (const t of [a.tPrev, a.tPrev + 0.07, a.t]) a.interpolate(t, out);
  }
  assert.deepEqual([...a.y], [...b.y], "interpolating changes nothing (bitwise)");
  a.interpolate(a.t, out);
  assert.deepEqual([...out], [...a.y]);
  // Slope by one-sided differences at the ends ≈ f(y). With d = 1e-6 the truncation is d/2 · |y″| ≤ 5e-7
  // and the rounding ~2e-16 / d = 2e-10 (measured ≤ 4.2e-7).
  const d = 1e-6, lo = new Float64Array(2), hi = new Float64Array(2), f = new Float64Array(2);
  for (const [t0, t1, at] of [[a.tPrev, a.tPrev + d, a.tPrev], [a.t - d, a.t, a.t]] as const) {
    a.interpolate(t0, lo); a.interpolate(t1, hi); a.interpolate(at, out);
    p.system.rhs(at, out, f);
    for (let i = 0; i < 2; i++) assert.ok(Math.abs((hi[i]! - lo[i]!) / d - f[i]!) < 1e-5);
  }
  assert.throws(() => a.interpolate(a.t + 0.01, out), RangeError);
});

test("rewind restores the start of the last step; stepping again reproduces it bitwise", () => {
  const p = harmonicOscillator(), stepper = run(p, 0.1, 3);
  const t = stepper.t, y = Float64Array.from(stepper.y);
  assert.equal(stepper.step(), "ok");
  const t2 = stepper.t, y2 = Float64Array.from(stepper.y);
  stepper.rewind();
  assert.equal(stepper.t, t);
  assert.deepEqual([...stepper.y], [...y]);
  assert.throws(() => stepper.rewind(), Error, "once per step");
  assert.equal(stepper.step(), "ok");
  assert.equal(stepper.t, t2);
  assert.deepEqual([...stepper.y], [...y2]);
});

test("overflow is reported as nonFinite, keeping the last finite state; drivers stop on it", () => {
  // y′ = y², y(0) = 1 blows up at t = 1. With h = 0.25, RK4 jumps 4 → 34 → 1e11 → … and overflows.
  const p = blowUp(), stepper = new Rk4(p.system);
  stepper.reset(0, p.y0, 1, 0.25);
  let status: string = "ok";
  for (let k = 0; k < 50 && status === "ok"; k++) status = stepper.step();
  assert.equal(status, "nonFinite");
  assert.ok(Number.isFinite(stepper.y[0]!) && stepper.t < 2); // stops at t = 1.25, y = 4.1e11
  // traceTo emits a bounded number of samples even across steps that jump by 1e60.
  let samples = 0;
  const s4 = new Rk4(p.system), t4 = new TraceState(1);
  s4.reset(0, p.y0, 1, 0.25);
  t4.begin(0, p.y0);
  traceTo(s4, 10, t4, () => { samples += 1; }, { ds: 0.1, dtMax: 0.1, positions: 1, maxSamplesPerStep: 1000 });
  assert.ok(samples < 10_000, `${samples} samples`); // measured 2035
  // sampleAt and traceTo return the status instead of looping.
  const out = new Float64Array(1), s2 = new Rk4(p.system);
  s2.reset(0, p.y0, 1, 0.25);
  assert.equal(sampleAt(s2, 10, out), "nonFinite");
  const s3 = new Rk4(p.system), trace = new TraceState(1);
  s3.reset(0, p.y0, 1, 0.25);
  trace.begin(0, p.y0);
  assert.equal(traceTo(s3, 10, trace, () => {}, { ds: 0.1, dtMax: 0.1, positions: 1 }), "nonFinite");
});

test("figure-eight: closes after one period, error falling like h^4", () => {
  // Calibration (one period 2π, N steps): N=500: 1.8e-7, N=1000: 9.5e-9, N=2000: 5.5e-10;
  // orders 4.22, 4.12 (still approaching 4). The bound on N = 2000 is 3.7× its error.
  const p = figureEight();
  const errs = [500, 1000, 2000].map((N) => maxAbsDiff(run(p, p.period! / N, N).y, p.y0));
  for (const o of orders(errs)) assert.ok(o > 3.8 && o < 4.4, `observed order ${o} (errors ${errs})`);
  assert.ok(errs[2]! < 2e-9, `N = 2000: ${errs[2]}`);
});
