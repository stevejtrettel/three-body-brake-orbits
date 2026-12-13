// Tests for event location (src/integrate/events.ts).
//
// Bounds (measured 2026-12-02). Root times at tolerance 1e-12: 1e-11, about 10× the largest error
// measured. g at a located root: rounding, since the root is found on the interpolant itself.

import assert from "node:assert/strict";
import test from "node:test";

import { Dop853 } from "../src/integrate/dop853.ts";
import { EventLocator, type Crossing, type EventFunction } from "../src/integrate/events.ts";
import { Rk4 } from "../src/integrate/rk4.ts";
import type { Stepper } from "../src/integrate/types.ts";
import { harmonicOscillator } from "./helpers/ode-problems.ts";

/** Step `stepper` to tEnd, collecting crossings. */
function collect(stepper: Stepper, fn: EventFunction, tEnd: number): Crossing[] {
  const loc = new EventLocator(fn, stepper.y.length), found: Crossing[] = [];
  loc.begin(stepper.t, stepper.y);
  while (stepper.t < tEnd) {
    assert.equal(stepper.step(tEnd), "ok");
    found.push(...loc.scan(stepper));
  }
  return found;
}

test("zeros of x = cos t: at π/2 + kπ, alternating direction, to dense-output accuracy", () => {
  const p = harmonicOscillator(), stepper = new Dop853(p.system, { rtol: 1e-12, atol: 1e-12 });
  stepper.reset(0, p.y0);
  const found = collect(stepper, { g: (_t, y) => y[0]!, slope: (_t, y) => y[1]! }, 10);
  assert.deepEqual(found.map((c) => c.direction), [-1, 1, -1]); // π/2, 3π/2, 5π/2 < 10 < 7π/2
  // Measured: root times 2.3e-13, 4.4e-13, 1.4e-12; x at the roots ≤ 7.5e-16 (the root is bracketed
  // to 4 units in the last place of t ≤ 8, 7e-15, and |x′| = 1).
  found.forEach((c, k) => {
    assert.ok(Math.abs(c.t - (Math.PI / 2 + k * Math.PI)) < 1e-11, `root ${k}: ${c.t}`);
    assert.ok(Math.abs(c.y[0]!) < 1e-14, "the state at the root has x ≈ 0");
  });
});

test("a zero exactly at a step end is reported once, with that step", () => {
  // g = t − 1 with steps of 0.25: g is exactly 0 at the end of the 4th step.
  const p = harmonicOscillator(), stepper = new Rk4(p.system);
  stepper.reset(0, p.y0, 1, 0.25);
  const found = collect(stepper, { g: (t) => t - 1 }, 2);
  assert.equal(found.length, 1);
  assert.equal(found[0]!.t, 1);
  assert.equal(found[0]!.direction, 1);
});

test("begin returns g at the start; a start exactly on a zero is not reported again", () => {
  const p = harmonicOscillator(), stepper = new Dop853(p.system, { rtol: 1e-12, atol: 1e-12 });
  stepper.reset(0, p.y0);
  const loc = new EventLocator({ g: (_t, y) => y[1]! }, 2); // v = −sin t: zero at 0, π, 2π
  assert.equal(loc.begin(0, p.y0), 0);
  const found: Crossing[] = [];
  while (stepper.t < 4) { stepper.step(4); found.push(...loc.scan(stepper)); }
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0]!.t - Math.PI) < 1e-11); // measured 5.0e-13
});

test("a double crossing inside one step is found when the slope is given (and missed without)", () => {
  // x = cos t exceeds 0.99 only for |t − 2π| < arccos(0.99) ≈ 0.1415: inside one step [6.0, 6.6].
  const p = harmonicOscillator(), y6 = Float64Array.of(Math.cos(6), -Math.sin(6));
  const fn: EventFunction = { g: (_t, y) => y[0]! - 0.99, slope: (_t, y) => y[1]! };
  const run = (f: EventFunction) => {
    const stepper = new Dop853(p.system, { rtol: 0, atol: 0, fixedStep: true });
    stepper.reset(6, y6, 1, 0.6);
    return collect(stepper, f, 6.6);
  };
  const found = run(fn), w = Math.acos(0.99);
  assert.deepEqual(found.map((c) => c.direction), [1, -1]);
  // Against the true roots: limited by the interpolant of one coarse step (measured 3.9e-10, 6.3e-8).
  assert.ok(Math.abs(found[0]!.t - (2 * Math.PI - w)) < 1e-6, `${found[0]!.t}`);
  assert.ok(Math.abs(found[1]!.t - (2 * Math.PI + w)) < 1e-6, `${found[1]!.t}`);
  // On the interpolant itself, the roots are exact to roundoff (measured 0).
  for (const c of found) assert.ok(Math.abs(fn.g(c.t, c.y)) < 1e-15, `g at root: ${fn.g(c.t, c.y)}`);
  assert.equal(run({ g: fn.g }).length, 0, "without the slope, same signs at both ends hide the pair");
});

test("double crossings wide and narrow, integrating forward and backward", () => {
  // The same step, [6.0, 6.6] around 2π, taken from either end. x = cos t exceeds the level for
  // |t − 2π| < w = arccos(level): w = 0.14, 0.014, 0.0014. At 0.99 the first two points the search
  // tries are already across; the narrower ones need the search itself to run.
  // Before 2026-12-03 the backward runs found nothing: the test on the slopes and the search for
  // the extremum both assumed t increases along the step.
  const p = harmonicOscillator();
  let worst = 0;
  for (const level of [0.99, 0.9999, 0.999999]) {
    const fn: EventFunction = { g: (_t, y) => y[0]! - level, slope: (_t, y) => y[1]! }, w = Math.acos(level);
    for (const dir of [1, -1] as const) {
      const t0 = dir === 1 ? 6.0 : 6.6, stepper = new Dop853(p.system, { rtol: 0, atol: 0, fixedStep: true });
      stepper.reset(t0, Float64Array.of(Math.cos(t0), -Math.sin(t0)), dir, 0.6);
      const loc = new EventLocator(fn, 2);
      loc.begin(stepper.t, stepper.y);
      assert.equal(stepper.step(), "ok");
      const found = loc.scan(stepper), label = `level ${level}, ${dir === 1 ? "forward" : "backward"}`;
      // In the order the integration passes them, and with the direction it sees: up, then down.
      assert.deepEqual(found.map((c) => c.direction), [1, -1], label);
      found.forEach((c, k) => {
        const truth = 2 * Math.PI + dir * (k === 0 ? -w : w);
        // The time error is the interpolant's error in x over the slope sin w, so it is measured as that error in x.
        worst = Math.max(worst, Math.abs(c.t - truth) * Math.sin(w));
        assert.ok(Math.abs(fn.g(c.t, c.y)) < 1e-15, `${label}: g at root ${fn.g(c.t, c.y)}`);
      });
    }
  }
  // Measured 2026-12-03: 1.7e-8 (backward, level 0.99), the interpolant of one step of 0.6.
  assert.ok(worst < 2e-7, `worst root error, as an error in x: ${worst}`);
});

test("scan must follow the steps in order", () => {
  const p = harmonicOscillator(), stepper = new Rk4(p.system), loc = new EventLocator({ g: (_t, y) => y[0]! }, 2);
  stepper.reset(0, p.y0, 1, 0.1);
  loc.begin(0, p.y0);
  stepper.step();
  stepper.step(); // skipped a scan
  assert.throws(() => loc.scan(stepper), Error);
});
