// Tests for sampling frames from dense output (src/integrate/sample.ts).
//
// Bounds (measured 2026-12-02). Frames against the exact solution: about 10× the largest error
// measured, at the tolerance of each test.

import assert from "node:assert/strict";
import test from "node:test";

import { Dop853 } from "../src/integrate/dop853.ts";
import { sampleAt } from "../src/integrate/sample.ts";
import { blowUp, harmonicOscillator, kepler, withCounter } from "./helpers/ode-problems.ts";

function maxAbsDiff(a: Float64Array, b: Float64Array): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
}

test("sampled frames match the exact solution", () => {
  const p = kepler(0.5), stepper = new Dop853(p.system, { rtol: 1e-10, atol: 1e-10 });
  const out = new Float64Array(4), exact = new Float64Array(4);
  stepper.reset(p.t0, p.y0);
  let worst = 0;
  for (let f = 0; f <= 400; f++) {
    const t = f * 0.02;
    assert.equal(sampleAt(stepper, t, out), "ok");
    p.exact!(t, exact);
    worst = Math.max(worst, maxAbsDiff(out, exact));
  }
  assert.ok(worst < 5e-8, `worst frame error ${worst}`); // measured 6.4e-9
});

test("sampling never changes the steps (bitwise)", () => {
  const p = kepler(0.9), out = new Float64Array(4);
  const sampled = new Dop853(p.system, { rtol: 1e-9, atol: 1e-9 });
  const plain = new Dop853(p.system, { rtol: 1e-9, atol: 1e-9 });
  sampled.reset(p.t0, p.y0);
  plain.reset(p.t0, p.y0);
  for (let f = 1; f <= 600; f++) assert.equal(sampleAt(sampled, f * 0.01, out), "ok");
  while (plain.stats.accepted < sampled.stats.accepted) assert.equal(plain.step(), "ok");
  assert.equal(sampled.t, plain.t);
  assert.deepEqual([...sampled.y], [...plain.y]);
});

test("many frames inside one step cost only the 3 dense-output evaluations", () => {
  const p = harmonicOscillator(), { system, count } = withCounter(p.system), out = new Float64Array(2);
  const stepper = new Dop853(system, { rtol: 1e-6, atol: 1e-6 });
  stepper.reset(0, p.y0, 1, 0.5);
  assert.equal(sampleAt(stepper, 0.01, out), "ok"); // takes the first step
  const after = count();
  for (let f = 2; f <= 40; f++) assert.equal(sampleAt(stepper, f * 0.01, out), "ok");
  assert.ok(stepper.t >= 0.4, `the first step should cover all frames, t = ${stepper.t}`);
  assert.equal(count(), after);
});

test("a failing integration returns its status and the last good state", () => {
  const p = blowUp(), stepper = new Dop853(p.system, { rtol: 1e-10, atol: 1e-10 }), out = new Float64Array(1);
  stepper.reset(p.t0, p.y0);
  let status = "ok", f = 0;
  while (status === "ok" && f < 1000) status = sampleAt(stepper, ++f * 0.01, out);
  assert.ok(status === "stepTooSmall" || status === "tooManyRejections", `status ${status}`);
  assert.ok(Number.isFinite(out[0]!));
  assert.equal(out[0], stepper.y[0]);
});

test("backward integration samples decreasing times", () => {
  const p = harmonicOscillator(), stepper = new Dop853(p.system, { rtol: 1e-11, atol: 1e-11 });
  const out = new Float64Array(2), exact = new Float64Array(2);
  stepper.reset(0, p.y0, -1);
  // Measured ≤ 3.1e-11.
  for (let f = 1; f <= 100; f++) {
    const t = -f * 0.05;
    assert.equal(sampleAt(stepper, t, out), "ok");
    p.exact!(t, exact);
    assert.ok(maxAbsDiff(out, exact) < 1e-9);
  }
});

test("asking for a time before the last step throws", () => {
  const p = harmonicOscillator(), stepper = new Dop853(p.system, { rtol: 1e-8, atol: 1e-8 }), out = new Float64Array(2);
  stepper.reset(0, p.y0);
  assert.equal(sampleAt(stepper, 2, out), "ok");
  assert.throws(() => sampleAt(stepper, stepper.tPrev - 0.1, out), RangeError);
});
