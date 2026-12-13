// Tests for the DOP853 stepper, grouped by build step (docs/plans/integrator-build.md §6).
// A group is marked `todo` until its step is implemented: todo tests run and
// report, but don't fail the suite. Remove the marker when the step is done.
//
// Thresholds were calibrated on 2026-10-30 against a throwaway fixed-step
// implementation of the same tableau; see the comments on each test.
// Rechecked 2026-12-02 (unchanged); tests without a calibration have the measured
// values beside them. Errors are bounded by about 10× the measurement; observed
// orders by a range around the theoretical order.

import assert from "node:assert/strict";
import test from "node:test";

import { Dop853, type Dop853Options } from "../src/integrate/dop853.ts";
import type { OdeProblem } from "./helpers/ode-problems.ts";
import {
  arenstorf, blowUp, explicitTime, harmonicOscillator, kepler, withCounter,
} from "./helpers/ode-problems.ts";

const fixedOptions: Dop853Options = { rtol: 0, atol: 0, fixedStep: true };

/** Run `steps` fixed steps of size h from (t0, y0) in the given direction. */
function runFixed(p: OdeProblem, h: number, steps: number, direction: 1 | -1 = 1,
                  t0 = p.t0, y0 = p.y0): Dop853 {
  const stepper = new Dop853(p.system, fixedOptions);
  stepper.reset(t0, y0, direction, h);
  for (let k = 0; k < steps; k++) assert.equal(stepper.step(), "ok");
  return stepper;
}

function maxAbsDiff(a: Float64Array, b: Float64Array): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
}

// --- Step B: fixed-step DOP853 -------------------------------------------------

test("B: reset costs 1 evaluation and each fixed step costs 12", () => {
  const p = harmonicOscillator(), { system, count } = withCounter(p.system);
  const stepper = new Dop853(system, fixedOptions);
  stepper.reset(0, p.y0, 1, 0.1);
  assert.equal(count(), 1);
  for (let k = 1; k <= 5; k++) {
    assert.equal(stepper.step(), "ok");
    assert.equal(count(), 1 + 12 * k);
  }
  assert.equal(stepper.stats.evaluations, count());
  assert.equal(stepper.stats.accepted, 5);
  assert.equal(stepper.stats.rejected, 0);
});

test("B: time, previous time, and step size are tracked", () => {
  const p = harmonicOscillator(), h = 0.125;
  const stepper = runFixed(p, h, 3);
  assert.equal(stepper.t, 3 * h);        // exact: h is a power of two
  assert.equal(stepper.tPrev, 2 * h);
  assert.equal(stepper.hNext, h);
  const back = runFixed(p, h, 3, -1);
  assert.equal(back.t, -3 * h);
  assert.equal(back.hNext, -h);
});

test("B: stepper.y is the same buffer for the stepper's lifetime", () => {
  const p = harmonicOscillator();
  const stepper = new Dop853(p.system, fixedOptions);
  stepper.reset(0, p.y0, 1, 0.1);
  const ref = stepper.y;
  stepper.step();
  stepper.step();
  stepper.reset(1, p.y0, 1, 0.1);
  assert.equal(stepper.y, ref);
  assert.notEqual(stepper.y, p.y0, "reset must copy y0, not keep it");
});

test("B: global order 8 on the harmonic oscillator", () => {
  // Calibration (one period, N steps): N=8: 5.8e-8, N=16: 2.3e-10, N=32: 8.9e-13,
  // observed orders 7.99, 8.00.
  const p = harmonicOscillator(), exact = new Float64Array(2);
  const errs = [8, 16, 32].map((N) => {
    const stepper = runFixed(p, p.period! / N, N);
    p.exact!(stepper.t, exact);
    return maxAbsDiff(stepper.y, exact);
  });
  for (let k = 1; k < errs.length; k++) {
    const order = Math.log2(errs[k - 1]! / errs[k]!);
    assert.ok(order > 7.5 && order < 8.5, `observed order ${order} (errors ${errs})`);
  }
});

test("B: stage nodes c are used correctly (explicit time dependence)", () => {
  // One step from t0 = 0.7. Calibration: h=0.4: 3.0e-10, h=0.2: 8.7e-14 (local
  // order > 9). With any wrong node (even c9 off by 1e-3) the error at h=0.2 is
  // ~1e-5 and the observed order drops to ~2.
  const p = explicitTime(), t0 = 0.7, y0 = new Float64Array(1), exact = new Float64Array(1);
  p.exact!(t0, y0);
  const err = (h: number): number => {
    const stepper = runFixed(p, h, 1, 1, t0, y0);
    p.exact!(t0 + h, exact);
    return Math.abs(stepper.y[0]! - exact[0]!);
  };
  const e1 = err(0.4), e2 = err(0.2);
  assert.ok(e2 < 1e-12, `local error at h=0.2: ${e2}`);
  assert.ok(Math.log2(e1 / e2) > 8, `local order ${Math.log2(e1 / e2)}`);
});

test("B: fixed steps forward then backward return to the start", () => {
  // Calibration: 32 steps over one period and back: 1.3e-13. Time: measured 2.2e-16.
  const p = harmonicOscillator(), N = 32, h = p.period! / N;
  const forward = runFixed(p, h, N);
  const back = runFixed(p, h, N, -1, forward.t, Float64Array.from(forward.y));
  assert.ok(Math.abs(back.t - p.t0) < 1e-14, `t = ${back.t}`);
  assert.ok(maxAbsDiff(back.y, p.y0) < 1e-12, `error ${maxAbsDiff(back.y, p.y0)}`);
});

// --- Step C: error control -------------------------------------------------------

/** Step with error control until t = tEnd exactly. Returns the final status. */
function integrateTo(stepper: Dop853, tEnd: number, onStep?: () => void): string {
  for (let guard = 0; guard < 1_000_000; guard++) {
    if (stepper.t === tEnd) return "reached";
    const status = stepper.step(tEnd);
    if (status !== "ok") return status;
    onStep?.();
  }
  return "guard";
}

function adaptive(p: OdeProblem, tol: number, extra: Partial<Dop853Options> = {}): Dop853 {
  return new Dop853(p.system, { rtol: tol, atol: tol, ...extra });
}

test("C: reset without h0 chooses a step (hinit) at the cost of one extra evaluation", () => {
  const p = kepler(0.5), { system, count } = withCounter(p.system);
  for (const dir of [1, -1] as const) {
    const stepper = new Dop853(system, { rtol: 1e-10, atol: 1e-10 });
    const before = count();
    stepper.reset(0, p.y0, dir);
    assert.equal(count() - before, 2);
    assert.equal(stepper.stats.evaluations, 2);
    assert.ok(Number.isFinite(stepper.hNext) && stepper.hNext * dir > 0, `hNext = ${stepper.hNext}`);
  }
});

test("C: Kepler e = 0.9: energy error tracks the tolerance; steps grow like tol^(-1/8)", () => {
  // Calibration (3 periods): energy error ≈ 10–20 × tol; accepted steps 79 → 124
  // → 209 → 349 (ratios 1.57–1.69; ideal 100^(1/8) ≈ 1.78). Position error is
  // ~2e4 × tol: the run ends at pericentre, where the orbital speed turns the
  // accumulated phase drift into a large position error. That is the problem,
  // not the method, so position error is only required to decrease.
  const p = kepler(0.9), tEnd = 3 * p.period!, exact = new Float64Array(4);
  p.exact!(tEnd, exact);
  const energy = (y: Float64Array) => 0.5 * (y[2]! ** 2 + y[3]! ** 2) - 1 / Math.hypot(y[0]!, y[1]!);
  const tols = [1e-6, 1e-8, 1e-10, 1e-12];
  const runs = tols.map((tol) => {
    const stepper = adaptive(p, tol);
    stepper.reset(p.t0, p.y0);
    assert.equal(integrateTo(stepper, tEnd), "reached");
    return {
      tol,
      energyErr: Math.abs(energy(stepper.y) + 0.5),
      posErr: maxAbsDiff(stepper.y, exact),
      steps: stepper.stats.accepted,
    };
  });
  for (let k = 0; k < runs.length; k++) {
    const { tol, energyErr, posErr, steps } = runs[k]!;
    assert.ok(energyErr / tol > 0.1 && energyErr / tol < 100, `tol ${tol}: energy error ${energyErr}`);
    if (k > 0) {
      const prev = runs[k - 1]!;
      if (k < 3) assert.ok(posErr < prev.posErr, `position error should decrease: ${prev.posErr} → ${posErr}`);
      const ratio = steps / prev.steps;
      assert.ok(ratio > 1.3 && ratio < 2.5, `step ratio ${ratio} (${prev.steps} → ${steps})`);
    }
  }
});

test("C: Arenstorf orbit closes after one period", () => {
  const p = arenstorf(), stepper = adaptive(p, 1e-12);
  stepper.reset(p.t0, p.y0);
  assert.equal(integrateTo(stepper, p.period!), "reached");
  // Calibration: closure 8.1e-10 with 298 accepted / 61 rejected steps.
  const err = maxAbsDiff(stepper.y, p.y0);
  assert.ok(err < 1e-8, `closure error ${err} after ${stepper.stats.accepted} steps`);
});

test("C: adaptive forward then backward returns to the start", () => {
  const p = kepler(0.5), fwd = adaptive(p, 1e-12);
  fwd.reset(p.t0, p.y0);
  assert.equal(integrateTo(fwd, p.period!), "reached");
  const back = adaptive(p, 1e-12);
  back.reset(fwd.t, Float64Array.from(fwd.y), -1);
  assert.equal(integrateTo(back, p.t0), "reached");
  assert.ok(maxAbsDiff(back.y, p.y0) < 1e-9, `error ${maxAbsDiff(back.y, p.y0)}`); // measured 9.9e-11
});

test("C: step(tLimit) lands exactly, then reports reachedLimit", () => {
  const p = kepler(0.5), stepper = adaptive(p, 1e-9), tLimit = 1.2345678901234567;
  stepper.reset(p.t0, p.y0);
  assert.equal(integrateTo(stepper, tLimit), "reached");
  assert.equal(stepper.t, tLimit);
  assert.equal(stepper.step(tLimit), "reachedLimit");
  assert.equal(stepper.t, tLimit);
});

test("C: a limit a few ulps ahead: the step lands, and the next step is the one that was proposed", () => {
  // Before 2026-12-03 the step after a landing was proposed from the cut step alone (at most
  // maxFactor = 6 times it): here 5e-15, and the step after that returned "stepTooSmall".
  const p = harmonicOscillator(), stepper = adaptive(p, 1e-12);
  stepper.reset(p.t0, p.y0);
  assert.equal(integrateTo(stepper, 5), "reached");
  const proposed = stepper.hNext, tLimit = 5 + 5 * Number.EPSILON; // one ulp of 5 ahead
  assert.equal(stepper.step(tLimit), "ok");
  assert.equal(stepper.t, tLimit);
  assert.equal(stepper.hNext, proposed);
  assert.equal(stepper.step(), "ok");
  assert.ok(stepper.t - tLimit > 0.1, `the step after the landing: ${stepper.t - tLimit}`); // measured 0.20
});

test("C: a limit costs at most the one step it splits, however short the piece", () => {
  // 20 pairs of limits, the second of each pair δ after the first, so every second landing is a
  // step of length δ. A limit splits a step in two, so it should add at most one step.
  // Before 2026-12-03 each limit added 1.6 (δ = 1e-3) to 7.6 (δ = 1e-12) steps, the step growing
  // back by maxFactor at a time. Measured now: 0.60 per limit (oscillator), 0.70 (Kepler), any δ.
  for (const [p, T, bound] of [[harmonicOscillator(), 20, 4e-9], [kepler(0.9), 6 * Math.PI, 2e-5]] as const) {
    const free = adaptive(p, 1e-10), exact = new Float64Array(p.y0.length);
    free.reset(p.t0, p.y0);
    assert.equal(integrateTo(free, T), "reached");
    p.exact!(T, exact);
    for (const delta of [1e-3, 1e-6, 1e-9, 1e-12]) {
      const stepper = adaptive(p, 1e-10), limits: number[] = [];
      for (let k = 0; k < 20; k++) { const L = (T * (k + 0.5)) / 20; limits.push(L, L + delta); }
      stepper.reset(p.t0, p.y0);
      for (const L of [...limits, T]) assert.equal(integrateTo(stepper, L), "reached", `${p.name}, δ = ${delta}, limit ${L}`);
      const extra = stepper.stats.accepted - free.stats.accepted;
      assert.ok(extra <= limits.length, `${p.name}, δ = ${delta}: ${extra} extra steps for ${limits.length} limits`);
      // And the answer is as good as without the limits. Measured, at tolerance 1e-10 and 2e-10:
      // 2.2e-10 and 4.4e-10 (oscillator; 2.8e-10 and 5.6e-10 without limits), 1.2e-6 and 1.7e-6 (Kepler;
      // 1.9e-6 and 2.7e-6 without).
      const err = maxAbsDiff(stepper.y, exact);
      assert.ok(err < bound, `${p.name}, δ = ${delta}: error at the end ${err}`);
    }
  }
});

test("C: an oversized first step is rejected, counted, and recovered from", () => {
  const p = kepler(0.9), stepper = adaptive(p, 1e-10), exact = new Float64Array(4);
  stepper.reset(p.t0, p.y0, 1, 3.0);
  assert.equal(integrateTo(stepper, 2), "reached");
  assert.ok(stepper.stats.rejected >= 1, `rejected = ${stepper.stats.rejected}`);
  p.exact!(2, exact);
  assert.ok(maxAbsDiff(stepper.y, exact) < 2e-9); // measured 2.9e-10
  // Evaluations: 1 (reset) + 12 per accepted step + 11 per rejected attempt.
  const s = stepper.stats;
  assert.equal(s.evaluations, 1 + 12 * s.accepted + 11 * s.rejected);
});

test("C: hmax bounds every step", () => {
  const p = kepler(0.5), hmax = 0.05, stepper = adaptive(p, 1e-6, { hmax });
  stepper.reset(p.t0, p.y0);
  let worst = 0;
  assert.equal(integrateTo(stepper, 2, () => { worst = Math.max(worst, stepper.t - stepper.tPrev); }), "reached");
  // t = tPrev + h rounds by up to half a unit of t < 2, 1.1e-16 = 2.2e-15 hmax; measured 8.9e-16 hmax.
  assert.ok(worst <= hmax * (1 + 1e-14), `largest step ${worst}`);
});

test("C: blow-up fails cleanly before the singularity, with a finite state", () => {
  const p = blowUp(), stepper = adaptive(p, 1e-10);
  stepper.reset(p.t0, p.y0);
  const status = integrateTo(stepper, 2);
  assert.ok(status === "stepTooSmall" || status === "tooManyRejections", `status ${status}`);
  // The numerical blow-up time differs from the exact one by about the tolerance
  // 1e-10 (calibration: stops at 1 + 1.2e-11).
  assert.ok(stepper.t < 1 + 1e-10, `t = ${stepper.t}`);
  assert.ok(stepper.y.every(Number.isFinite));
});

test("C: NaN from the right-hand side is a rejection, never an accepted state", () => {
  // y′ = 1, but the right-hand side is NaN once y ≥ 2 (think: past a collision).
  const system = { dimension: 1, rhs(_t: number, y: Float64Array, out: Float64Array) { out[0] = y[0]! < 2 ? 1 : Number.NaN; } };
  const stepper = new Dop853(system, { rtol: 1e-8, atol: 1e-8 });
  stepper.reset(0, Float64Array.of(0), 1, 0.5);
  const status = integrateTo(stepper, 5);
  assert.ok(status === "stepTooSmall" || status === "tooManyRejections", `status ${status}`);
  assert.ok(Number.isFinite(stepper.y[0]!) && stepper.y[0]! <= 2, `y = ${stepper.y[0]}`);
  assert.ok(Number.isFinite(stepper.hNext), `hNext = ${stepper.hNext}`);
});

test("C: components beyond errorDimension don't control the step", () => {
  // y0′ = −y0 (smooth); y1′ = 50·cos(50 t) (fast, but excluded from error control).
  const make = (errorDimension: number) => ({
    dimension: 2, errorDimension,
    rhs(t: number, y: Float64Array, out: Float64Array) { out[0] = -y[0]!; out[1] = 50 * Math.cos(50 * t); },
  });
  const steps = (errorDimension: number): number => {
    const stepper = new Dop853(make(errorDimension), { rtol: 1e-10, atol: 1e-10 });
    stepper.reset(0, Float64Array.of(1, 0));
    assert.equal(integrateTo(stepper, 10), "reached");
    return stepper.stats.accepted;
  };
  const restricted = steps(1), full = steps(2); // measured 22 and 955 steps
  assert.ok(restricted * 5 < full, `steps with errorDimension=1: ${restricted}, with 2: ${full}`);
});

test("C: an atol array of the wrong length is rejected", () => {
  const p = kepler(0.5);
  assert.throws(() => new Dop853(p.system, { rtol: 1e-8, atol: new Float64Array(3) }), RangeError);
  assert.doesNotThrow(() => new Dop853(p.system, { rtol: 1e-8, atol: new Float64Array(4) }));
});

// --- Step D: dense output ---------------------------------------------------------

const THETAS = [0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9];

/** Max over interior θ of |interpolant − exact local flow| for one fixed step of size h from (t0, y(t0)). */
function denseLocalError(p: OdeProblem, t0: number, h: number): number {
  const n = p.system.dimension, y0 = new Float64Array(n), out = new Float64Array(n), exact = new Float64Array(n);
  p.exact!(t0, y0);
  const stepper = runFixed(p, h, 1, 1, t0, y0);
  let worst = 0;
  for (const th of THETAS) {
    const t = t0 + th * h;
    stepper.interpolate(t, out);
    p.flow!(t0, y0, t, exact);
    worst = Math.max(worst, maxAbsDiff(out, exact));
  }
  return worst;
}

test("D: dense output has local order 7 (error ~ h^8) on the harmonic oscillator", () => {
  // Measured, h = 0.8, 0.4, 0.2: 1.4e-7, 5.5e-10, 2.2e-12 (orders 7.96, 7.98).
  const p = harmonicOscillator();
  const errs = [0.8, 0.4, 0.2].map((h) => denseLocalError(p, 0.3, h));
  for (let k = 1; k < errs.length; k++) {
    const order = Math.log2(errs[k - 1]! / errs[k]!);
    assert.ok(order > 7.3, `observed local order ${order} (errors ${errs})`);
  }
});

test("D: dense output uses the extra stage nodes c14..c16 correctly (explicit time)", () => {
  // Calibration: h=0.2: 4.1e-11, h=0.1: 1.9e-13 (observed order 7.72; 7.31 at the
  // coarser pair 0.4/0.2, which is still pre-asymptotic).
  const p = explicitTime();
  const e1 = denseLocalError(p, 0.7, 0.2), e2 = denseLocalError(p, 0.7, 0.1);
  assert.ok(e2 < 1e-12, `dense error at h=0.1: ${e2}`);
  assert.ok(Math.log2(e1 / e2) > 7.3, `observed local order ${Math.log2(e1 / e2)}`);
});

test("D: interpolation at the step endpoints is exact (bitwise)", () => {
  const p = kepler(0.5), stepper = adaptive(p, 1e-10), out = new Float64Array(4);
  stepper.reset(p.t0, p.y0);
  for (let k = 0; k < 20; k++) {
    const yBefore = Float64Array.from(stepper.y);
    assert.equal(stepper.step(), "ok");
    stepper.interpolate(stepper.t, out);
    assert.deepEqual([...out], [...stepper.y]);
    stepper.interpolate(stepper.tPrev, out);
    assert.deepEqual([...out], [...yBefore]);
  }
});

test("D: the interpolant's derivative matches f at both ends of a step (C¹ across steps)", () => {
  const p = kepler(0.5), stepper = adaptive(p, 1e-12), f = new Float64Array(4);
  const p0 = new Float64Array(4), p1 = new Float64Array(4), p2 = new Float64Array(4);
  stepper.reset(p.t0, p.y0);
  for (let k = 0; k < 10; k++) {
    const yBefore = Float64Array.from(stepper.y);
    assert.equal(stepper.step(), "ok");
    const a = stepper.tPrev, b = stepper.t, d = 1e-4 * (b - a);
    // One-sided second-order differences: (3p(x) − 4p(x∓d) + p(x∓2d)) / (±2d). With d ≤ 5.5e-6 the
    // truncation d²/3 · |p‴| is ~1e-11 and the rounding ~4 · 2.2e-16 · |y| / d ≲ 1e-9 (measured ≤ 3.1e-10).
    for (const [x, sgn, yx] of [[b, 1, stepper.y], [a, -1, yBefore]] as const) {
      stepper.interpolate(x, p0);
      stepper.interpolate(x - sgn * d, p1);
      stepper.interpolate(x - sgn * 2 * d, p2);
      p.system.rhs(x, yx, f);
      for (let i = 0; i < 4; i++) {
        const fd = (3 * p0[i]! - 4 * p1[i]! + p2[i]!) / (2 * sgn * d);
        assert.ok(Math.abs(fd - f[i]!) < 5e-9 * (1 + Math.abs(f[i]!)), `step ${k} end ${sgn} [${i}]: ${fd} vs ${f[i]}`);
      }
    }
  }
});

test("D: dense output costs 3 evaluations, once per step", () => {
  const p = kepler(0.5), { system, count } = withCounter(p.system);
  const stepper = new Dop853(system, { rtol: 1e-9, atol: 1e-9 }), out = new Float64Array(4);
  stepper.reset(p.t0, p.y0);
  for (let k = 0; k < 3; k++) {
    assert.equal(stepper.step(), "ok");
    const before = count(), mid = (stepper.tPrev + stepper.t) / 2;
    stepper.interpolate(stepper.t, out);          // endpoint: no dense output needed
    assert.equal(count(), before);
    stepper.interpolate(mid, out);
    assert.equal(count(), before + 3);
    stepper.interpolate(stepper.tPrev + 0.3 * (stepper.t - stepper.tPrev), out);
    assert.equal(count(), before + 3);
  }
  assert.equal(stepper.stats.evaluations, count());
});

test("D: interpolating doesn't change the integration (bitwise)", () => {
  const p = arenstorf(), out = new Float64Array(4);
  const plain = adaptive(p, 1e-10), probed = adaptive(p, 1e-10);
  plain.reset(p.t0, p.y0);
  probed.reset(p.t0, p.y0);
  for (let k = 0; k < 100; k++) {
    assert.equal(plain.step(), "ok");
    assert.equal(probed.step(), "ok");
    probed.interpolate((probed.tPrev + probed.t) / 2, out);
    assert.equal(probed.t, plain.t);
    assert.deepEqual([...probed.y], [...plain.y]);
    assert.equal(probed.hNext, plain.hNext);
  }
});

test("D: with error control, interpolated values are as accurate as the steps", () => {
  const p = kepler(0.5), stepper = adaptive(p, 1e-10), out = new Float64Array(4), exact = new Float64Array(4);
  stepper.reset(p.t0, p.y0);
  let worstStep = 0, worstDense = 0;
  while (stepper.t !== p.period!) {
    assert.equal(stepper.step(p.period!), "ok");
    p.exact!(stepper.t, exact);
    worstStep = Math.max(worstStep, maxAbsDiff(stepper.y, exact));
    for (const th of THETAS) {
      const t = stepper.tPrev + th * (stepper.t - stepper.tPrev);
      stepper.interpolate(t, out);
      p.exact!(t, exact);
      worstDense = Math.max(worstDense, maxAbsDiff(out, exact));
    }
  }
  assert.ok(worstDense < 10 * worstStep, `dense ${worstDense} vs steps ${worstStep}`); // measured 6.3e-9 vs 4.7e-9
});

test("D: backward integration interpolates too", () => {
  const p = harmonicOscillator(), stepper = adaptive(p, 1e-12), out = new Float64Array(2), exact = new Float64Array(2);
  stepper.reset(0, p.y0, -1);
  for (let k = 0; k < 5; k++) {
    assert.equal(stepper.step(), "ok");
    assert.ok(stepper.t < stepper.tPrev);
    const t = (stepper.tPrev + stepper.t) / 2;
    stepper.interpolate(t, out);
    p.exact!(t, exact);
    assert.ok(maxAbsDiff(out, exact) < 1e-11); // measured ≤ 2.1e-12
  }
});

test("D: interpolate outside the last step throws", () => {
  const p = harmonicOscillator(), stepper = adaptive(p, 1e-9), out = new Float64Array(2);
  stepper.reset(0, p.y0);
  assert.throws(() => stepper.interpolate(0.1, out), RangeError);   // no step yet
  stepper.interpolate(0, out);                                       // but t itself is fine
  assert.equal(stepper.step(), "ok");
  assert.throws(() => stepper.interpolate(stepper.t + 1e-3, out), RangeError);
  assert.throws(() => stepper.interpolate(stepper.tPrev - 1e-3, out), RangeError);
  assert.throws(() => stepper.interpolate(stepper.t, new Float64Array(3)), RangeError);
});

// --- Step E: rewind ---------------------------------------------------------------

test("E: rewind restores the start of the last step exactly", () => {
  const p = kepler(0.9), stepper = adaptive(p, 1e-10);
  stepper.reset(p.t0, p.y0);
  for (let k = 0; k < 5; k++) assert.equal(stepper.step(), "ok");
  const t = stepper.t, y = Float64Array.from(stepper.y), h = stepper.hNext;
  assert.equal(stepper.step(), "ok");
  stepper.rewind();
  assert.equal(stepper.t, t);
  assert.equal(stepper.tPrev, t);
  assert.equal(stepper.hNext, h);
  assert.deepEqual([...stepper.y], [...y]);
});

test("E: stepping again after rewind reproduces the step bitwise (also with a tLimit)", () => {
  const p = arenstorf(), a = adaptive(p, 1e-10), b = adaptive(p, 1e-10);
  a.reset(p.t0, p.y0);
  b.reset(p.t0, p.y0);
  for (let k = 0; k < 40; k++) { assert.equal(a.step(), "ok"); assert.equal(b.step(), "ok"); }
  // a: step, rewind, step again; b: step once.
  assert.equal(a.step(), "ok");
  a.rewind();
  assert.equal(a.step(), "ok");
  assert.equal(b.step(), "ok");
  assert.equal(a.t, b.t);
  assert.deepEqual([...a.y], [...b.y]);
  assert.equal(a.hNext, b.hNext);
  // Landing exactly on a time inside the step just taken (exact event landing).
  const tStar = (a.tPrev + a.t) / 2;
  a.rewind();
  while (a.t !== tStar) assert.equal(a.step(tStar), "ok");
  assert.equal(a.t, tStar);
});

test("E: rewind is allowed once per accepted step, and not after reset", () => {
  const p = harmonicOscillator(), stepper = adaptive(p, 1e-9), out = new Float64Array(2);
  stepper.reset(0, p.y0);
  assert.throws(() => stepper.rewind());
  assert.equal(stepper.step(), "ok");
  stepper.rewind();
  assert.throws(() => stepper.rewind());
  assert.throws(() => stepper.interpolate(stepper.t + 0.01, out), RangeError); // no step to interpolate
  assert.equal(stepper.step(), "ok");
});
