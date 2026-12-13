// Tests for landing on a time limit inside a regularized step (src/regularize/physical-time.ts:
// landAtTime, as PhysicalTimeStepper and RegularizedStepper use it).
//
// The case: equal masses at rest at (−½, 0), (½, 0), (0, 3). Bodies 1 and 2 fall straight at each
// other and collide at tc ≈ 0.78, a regular point of both regularizations. There the clock's rate
// dt/ds is 0 and t(s) flattens to a triple root, which is where landing is hardest: Newton's method
// on t(s) = tLimit divides by the rate. Before 2026-12-03 the landing was plain Newton, 4 corrections.
// On the 2900 landings of the first two tests it failed 394 times:
//   - 4 times (switching, tolerances 1e-13 and 1e-12, limits within 3e-13 of tc) a correction went to
//     before the start of the step, and step() returned "reachedLimit" about 1e-4 short of the limit,
//     on every later call too;
//   - 390 times a step ended past the limit: Lemaître at tolerance 1e-12 (4 times, by up to 7e-8),
//     the rest at tolerances 1e-9 and looser (by up to 2e-3).
//
// Truths.
//   - The contract of Stepper.step(tLimit): never past tLimit, "ok" until t is tLimit exactly.
//   - That the state reported at tLimit is the state at that time: plain DOP853, which lands by
//     shortening its own step and shares no code with landAtTime, where it can still follow the fall;
//     and the two regularizations against each other at and around the collision.
//
// Near the collision the bodies move fast (the separation goes as |t − tc|^(2/3)), so a tiny error
// in time is a large error in position. The comparisons are therefore measured as a time: the
// position difference divided by the pair's relative speed (as compute/test/fast/collision.jl does).
//
// Bounds (measured 2026-12-03): about 10× the largest time error measured at tolerance 1e-13 or 2e-13.

import assert from "node:assert/strict";
import test from "node:test";

import { Dop853 } from "../src/integrate/dop853.ts";
import type { Stepper } from "../src/integrate/types.ts";
import { NBodySystem } from "../src/model/nbody.ts";
import { LemaitreThreeBody } from "../src/regularize/lemaitre.ts";
import { PhysicalTimeStepper } from "../src/regularize/physical-time.ts";
import { RegularizedStepper } from "../src/regularize/switching.ts";

const MASSES = [1, 1, 1];
const system = new NBodySystem({ masses: MASSES });
const Y0 = Float64Array.of(-0.5, 0, 0.5, 0, 0, 3, 0, 0, 0, 0, 0, 0);
system.toCenterOfMassFrame(Y0, Y0);

const KINDS = ["switching", "lemaitre"] as const;
type Kind = (typeof KINDS)[number];
const make = (kind: Kind, tol: number): Stepper => kind === "switching"
  ? new RegularizedStepper(system, { rtol: tol, atol: tol })
  : new PhysicalTimeStepper(system, (energy) => new LemaitreThreeBody({ masses: MASSES, energy }), { rtol: tol, atol: tol });

const separation = (y: Float64Array) => Math.hypot(y[2]! - y[0]!, y[3]! - y[1]!);
const relativeSpeed = (y: Float64Array) => Math.hypot(y[8]! - y[6]!, y[9]! - y[7]!);
const positionDifference = (a: Float64Array, b: Float64Array) => { let m = 0; for (let k = 0; k < 6; k++) m = Math.max(m, Math.abs(a[k]! - b[k]!)); return m; };

/**
 * The collision time: the minimum of the separation, by ternary search on the dense output of the
 * Lemaître step that contains it. The separation there is below 1e-9, so the time is good to rounding
 * (the separation is 2.08 |t − tc|^(2/3): measured, see the last test).
 */
function collisionTime(): number {
  const st = make("lemaitre", 1e-13), yi = new Float64Array(12);
  st.reset(0, Y0);
  const at = (t: number) => { st.interpolate(Math.min(Math.max(t, st.tPrev), st.t), yi); return separation(yi); };
  for (let steps = 0; steps < 10_000; steps++) {
    assert.equal(st.step(), "ok");
    const N = 200, h = (st.t - st.tPrev) / N;
    let jBest = 0, best = Infinity;
    for (let j = 0; j <= N; j++) { const d = at(st.tPrev + j * h); if (d < best) { best = d; jBest = j; } }
    if (best > 1e-4) continue;
    let lo = st.tPrev + Math.max(0, jBest - 1) * h, hi = st.tPrev + Math.min(N, jBest + 1) * h;
    for (let it = 0; it < 200; it++) { const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3; if (at(a) < at(b)) hi = b; else lo = a; }
    const tc = (lo + hi) / 2;
    assert.ok(at(tc) < 1e-9, `separation at the collision time found: ${at(tc)}`);
    return tc;
  }
  throw new Error("no collision found");
}
const TC = collisionTime();

/** The limits tried: 1e-15 apart across the collision (where landing used to fail), then out to 1e-3 on both sides. */
const OFFSETS: number[] = [];
for (let k = -50; k <= 50; k++) OFFSETS.push(k * 1e-15);
for (let e = 13; e >= 3; e--) OFFSETS.push(-(10 ** -e), 10 ** -e, -3 * 10 ** -e, 3 * 10 ** -e);

/**
 * Step to tLimit, checking the contract at every step: "ok", and never past tLimit. Returns a
 * description of the first violation, or null.
 */
function violation(st: Stepper, tLimit: number, direction: 1 | -1): string | null {
  for (let steps = 0; st.t !== tLimit; steps++) {
    if (steps > 100_000) return `no landing in 100000 steps (t − tLimit = ${st.t - tLimit})`;
    const status = st.step(tLimit);
    if (status !== "ok") return `step() returned ${status} at t − tLimit = ${st.t - tLimit}`;
    if ((st.t - tLimit) * direction > 0) return `a step ended past the limit, by ${Math.abs(st.t - tLimit)}`;
  }
  return null;
}

const TOLERANCES = [1e-13, 1e-12, 1e-9, 1e-6, 1e-4];

test("landing at limits at and around a collision: every step ok, none past the limit, the last one on it", () => {
  for (const kind of KINDS) for (const tol of TOLERANCES) {
    const failed: string[] = [];
    for (const d of OFFSETS) {
      const st = make(kind, tol);
      st.reset(0, Y0);
      const v = violation(st, TC + d, 1);
      if (v !== null) failed.push(`tc ${d < 0 ? "−" : "+"} ${Math.abs(d)}: ${v}`);
    }
    assert.deepEqual(failed, [], `${kind}, tolerance ${tol}: ${failed.length} of ${OFFSETS.length} landings`);
  }
});

test("the same integrating backward, from after the collision", () => {
  // A state after the collision, from a forward run.
  const t1 = 1.2, fwd = make("switching", 1e-13);
  fwd.reset(0, Y0);
  assert.equal(violation(fwd, t1, 1), null);
  const y1 = Float64Array.from(fwd.y);
  for (const kind of KINDS) for (const tol of TOLERANCES) {
    const failed: string[] = [];
    for (const d of OFFSETS) {
      const st = make(kind, tol);
      st.reset(t1, y1, -1);
      const v = violation(st, TC + d, -1);
      if (v !== null) failed.push(`tc ${d < 0 ? "−" : "+"} ${Math.abs(d)}: ${v}`);
    }
    assert.deepEqual(failed, [], `${kind}, tolerance ${tol}: ${failed.length} of ${OFFSETS.length} landings`);
  }
});

test("the state landed on is the state at that time: against plain DOP853 before the collision", () => {
  // Plain DOP853 lands by shortening its own step. It follows the fall down to a separation of 4e-3
  // (at tc − 1e-4). At tc − 0.1 the switching stepper is still in its Cartesian chart, so only Lemaître
  // lands through landAtTime there.
  let worst = 0;
  for (const d of [-1e-1, -1e-2, -1e-3, -1e-4]) {
    const plain = new Dop853(system, { rtol: 1e-13, atol: 1e-13 });
    plain.reset(0, Y0);
    assert.equal(violation(plain, TC + d, 1), null);
    for (const kind of KINDS) {
      const st = make(kind, 1e-13);
      st.reset(0, Y0);
      assert.equal(violation(st, TC + d, 1), null);
      worst = Math.max(worst, positionDifference(st.y, plain.y) / relativeSpeed(plain.y));
    }
  }
  // Measured: 2.2e-14 (4.4e-14 at tolerance 2e-13); switching alone 7.0e-15. It is Lemaître's
  // integration error, about the same at all four times.
  assert.ok(worst < 4e-13, `worst time error against plain DOP853: ${worst}`);
});

test("the two regularizations land on the same state, at and around the collision (as a time error)", () => {
  let worst = 0;
  for (const d of [-1e-3, -1e-6, -1e-9, -1e-12, -1e-14, 0, 1e-14, 1e-12, 1e-9, 1e-6, 1e-3]) {
    const a = make("switching", 1e-13), b = make("lemaitre", 1e-13);
    for (const st of [a, b]) { st.reset(0, Y0); assert.equal(violation(st, TC + d, 1), null); }
    worst = Math.max(worst, positionDifference(a.y, b.y) / Math.min(relativeSpeed(a.y), relativeSpeed(b.y)));
    // The fall itself: the separation is 2.08 |t − tc|^(2/3) (the leading term; measured to 1% at 1e-6).
    if (Math.abs(d) === 1e-6) assert.ok(Math.abs(separation(a.y) / (2.08 * 1e-4) - 1) < 0.01, `separation at tc ± 1e-6: ${separation(a.y)}`);
  }
  // Measured: 1.4e-14 (3.0e-14 at tolerance 2e-13), no larger at the collision than away from it.
  assert.ok(worst < 3e-13, `worst time error between the two: ${worst}`);
});
