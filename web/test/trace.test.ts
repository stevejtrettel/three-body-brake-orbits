// Tests for drawing samples spaced by distance (src/integrate/trace.ts).
//
// Bounds (measured 2026-12-02). Spacing: at most ds by construction. Sample error, at tolerance
// 1e-10: about 10× the largest error measured. dtMax: rounding on times up to 10 (unit 1.8e-15).

import assert from "node:assert/strict";
import test from "node:test";

import { Dop853 } from "../src/integrate/dop853.ts";
import { TraceState, traceTo } from "../src/integrate/trace.ts";
import { exponential, kepler } from "./helpers/ode-problems.ts";

interface Sample { t: number; y: Float64Array }

function traceFrames(tol: number, e: number, ds: number, dtMax: number, frames: number, frameDt: number) {
  const p = kepler(e), stepper = new Dop853(p.system, { rtol: tol, atol: tol });
  stepper.reset(p.t0, p.y0);
  const state = new TraceState(4), samples: Sample[] = [{ t: p.t0, y: Float64Array.from(p.y0) }];
  state.begin(p.t0, p.y0);
  let onSteps = 0;
  for (let f = 1; f <= frames; f++) {
    const status = traceTo(stepper, f * frameDt, state, (t, y) => samples.push({ t, y: Float64Array.from(y) }),
      { ds, dtMax, positions: 2, onStep: () => { onSteps += 1; } });
    assert.equal(status, "ok");
    assert.equal(samples[samples.length - 1]!.t, f * frameDt, "each call ends with a sample at tEnd");
  }
  return { p, stepper, samples, onSteps };
}

const gap = (a: Float64Array, b: Float64Array) => Math.max(Math.abs(a[0]! - b[0]!), Math.abs(a[1]! - b[1]!));

test("samples are spaced by distance, including through pericentre (Kepler e = 0.99)", () => {
  const ds = 0.02, { samples } = traceFrames(1e-10, 0.99, ds, 10, 200, 0.05);
  let worst = 0;
  for (let k = 1; k < samples.length; k++) {
    assert.ok(samples[k]!.t > samples[k - 1]!.t, "times increase");
    worst = Math.max(worst, gap(samples[k]!.y, samples[k - 1]!.y));
  }
  // Every piece is halved until it moves at most ds. Measured 0.9995 ds.
  assert.ok(worst <= ds, `largest gap ${worst} (ds = ${ds})`);
});

test("samples are accurate and the steps are unchanged (bitwise)", () => {
  const { p, stepper, samples, onSteps } = traceFrames(1e-10, 0.9, 0.05, 0.5, 120, 0.05);
  const exact = new Float64Array(4);
  let worst = 0;
  for (const s of samples) {
    p.exact!(s.t, exact);
    for (let i = 0; i < 4; i++) worst = Math.max(worst, Math.abs(s.y[i]! - exact[i]!));
  }
  assert.ok(worst < 1e-7, `worst sample error ${worst}`); // measured 7.3e-9
  assert.equal(onSteps, stepper.stats.accepted, "onStep once per accepted step");
  const plain = new Dop853(p.system, { rtol: 1e-10, atol: 1e-10 });
  plain.reset(p.t0, p.y0);
  while (plain.stats.accepted < stepper.stats.accepted) assert.equal(plain.step(), "ok");
  assert.equal(plain.t, stepper.t);
  assert.deepEqual([...plain.y], [...stepper.y]);
});

test("dtMax bounds the time between samples when nothing moves, whatever the step sizes", () => {
  // Steps longer than dtMax (no hmax), and shorter: a step shorter than dtMax emits nothing, and the
  // next step's samples must still keep within dtMax of the last one. Before the fix of 2026-12-03 the
  // gaps were 0.300 (hmax 0.2) and 0.307 (hmax 0.15). Measured after it, largest gap: 0.2494 (no
  // hmax), 0.200, 0.232, 0.200. The bound is dtMax itself, plus rounding of times up to 10.
  for (const hmax of [Infinity, 0.2, 0.15, 0.1]) {
    const p = exponential(-1e-3), stepper = new Dop853(p.system, { rtol: 1e-10, atol: 1e-10, hmax });
    stepper.reset(0, p.y0);
    const state = new TraceState(1), times: number[] = [0];
    state.begin(0, p.y0);
    assert.equal(traceTo(stepper, 10, state, (t) => times.push(t), { ds: 1, dtMax: 0.25, positions: 1 }), "ok");
    for (let k = 1; k < times.length; k++) {
      assert.ok(times[k]! > times[k - 1]!, `hmax ${hmax}: times increase`);
      assert.ok(times[k]! - times[k - 1]! <= 0.25 + 1e-14, `hmax ${hmax}: gap ${times[k]! - times[k - 1]!} at t = ${times[k]}`);
    }
    assert.equal(times[times.length - 1], 10);
  }
});
