// Tests for syzygy detection (src/coords/syzygy.ts).
//
// Bounds (measured 2026-12-02). Rounding: 1e-15 on angles up to 3π/4 (unit 4.4e-16), and 5e-15 on
// the area at a located syzygy (positions of size 1, unit 2.2e-16). Syzygy times, at tolerance
// 1e-12: 1e-9, 30× the largest error measured.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { middleBody, signedArea, signedAreaRate, SyzygyDetector, syzygyLineAngle, syzygyWord, type Syzygy } from "../src/coords/syzygy.ts";
import { initialState, runLength, type InitialConditionSet } from "../src/ics/initial-conditions.ts";
import { Dop853 } from "../src/integrate/dop853.ts";
import { NBodySystem } from "../src/model/nbody.ts";

const load = (id: string) => JSON.parse(readFileSync(new URL(`../data/ics/${id}.json`, import.meta.url), "utf8")) as InitialConditionSet;

/** All syzygies on [0, tEnd], including one at the start. */
function syzygies(masses: number[], y0: Float64Array, tEnd: number): Syzygy[] {
  const stepper = new Dop853(new NBodySystem({ masses }), { rtol: 1e-12, atol: 1e-12 });
  const detector = new SyzygyDetector(), found: Syzygy[] = [];
  stepper.reset(0, y0);
  const first = detector.begin(0, y0);
  if (first !== null) found.push(first);
  while (stepper.t < tEnd) {
    assert.equal(stepper.step(tEnd), "ok");
    found.push(...detector.scan(stepper));
  }
  return found;
}

test("signed area, its rate (against a finite difference), and the middle body", () => {
  // A triangle moving with velocities v: Δ(t + ε) ≈ Δ + ε Δ̇. Δ is quadratic in t, so the forward
  // difference is off by exactly ε Δ̈/2 = 3.2e-7 (Δ̈ = 0.64), plus rounding ~1e-10. Measured 3.2e-7.
  const y = Float64Array.of(0, 0, 2, 0.3, 0.7, 1.1, 0.1, -0.4, 0.5, 0.2, -0.3, 0.6), e = 1e-6;
  const moved = y.slice(0, 6).map((x, k) => x + e * y[6 + k]!);
  assert.ok(Math.abs((signedArea(moved) - signedArea(y)) / e - signedAreaRate(y)) < 1e-6);
  assert.equal(signedArea(Float64Array.of(0, 0, 1, 0, 0, 1)), 0.5, "counterclockwise 1 → 2 → 3 is positive");
  assert.equal(middleBody(Float64Array.of(0, 0, 1, 0, 3, 0)), 1);
  assert.equal(middleBody(Float64Array.of(-1, 0, 2, 0, 0.5, 0)), 2);
  assert.equal(middleBody(Float64Array.of(0, 0, -1, 0, 3, 0)), 0);
});

test("the syzygy line's angle in [0, π), whichever way the bodies are ordered", () => {
  const close = (a: number, b: number) => Math.abs(a - b) < 1e-15; // measured 0, all five
  assert.ok(close(syzygyLineAngle(Float64Array.of(-1, 0, 0, 0, 2, 0)), 0));
  assert.ok(close(syzygyLineAngle(Float64Array.of(2, 0, 0, 0, -1, 0)), 0), "reversed: still 0, not π");
  assert.ok(close(syzygyLineAngle(Float64Array.of(0, 1, 0, -2, 0, 0.5)), Math.PI / 2));
  assert.ok(close(syzygyLineAngle(Float64Array.of(1, 1, -1, -1, 3, 3)), Math.PI / 4));
  assert.ok(close(syzygyLineAngle(Float64Array.of(1, -1, -2, 2, 0, 0)), (3 * Math.PI) / 4));
});

test("figure-eight: six syzygies per period, T/6 apart, sequence (abc)(abc), alternating sides", () => {
  const set = load("figure-eight"), ic = set.orbits[0]!, { masses, y0 } = initialState(set, ic), T = runLength(ic).period!;
  // One period, minus a little so the syzygy at T (= the start) isn't counted twice.
  const found = syzygies(masses, y0, T - 1e-6);
  assert.equal(found.length, 6, `${found.length} syzygies: ${syzygyWord(found)}`);
  // It starts at an Euler configuration with body 3 (index 2) in the middle.
  assert.equal(found[0]!.t, 0);
  assert.equal(found[0]!.middle, 2);
  // Measured: times 3.3e-11, |Δ| 3.5e-16; closeness 0.5 at every syzygy (> 0.4: none is near a collision).
  found.forEach((s, k) => assert.ok(Math.abs(s.t - (k * T) / 6) < 1e-9, `syzygy ${k} at ${s.t}, expected ${(k * T) / 6}`));
  const w = syzygyWord(found);
  assert.equal(w.slice(3), w.slice(0, 3), `word ${w} repeats with period 3`);
  assert.deepEqual([...w.slice(0, 3)].sort(), ["1", "2", "3"], `word ${w} visits all three`);
  found.forEach((s, k) => k > 0 && assert.equal(s.direction, -found[k - 1]!.direction, "crossings alternate"));
  for (const s of found) assert.ok(Math.abs(signedArea(s.y)) < 5e-15 && s.closeness > 0.4);
});

test("a collinear start is a syzygy at t = 0; a brake (free-fall) start is not", () => {
  const alex = load("alexs-orbit"), a = initialState(alex, alex.orbits[0]!);
  const first = new SyzygyDetector().begin(0, a.y0);
  assert.ok(first !== null && first.t === 0);
  // Bodies 1, 2 start 7.6e-4 apart: a near-binary-collision syzygy. Measured 0.0182 = 7.56e-4 / 0.0416
  // (closest / farthest pair), against 0.5 at the figure-eight's syzygies.
  assert.ok(first.closeness < 0.02, `closeness ${first.closeness}`);
  const ff = load("li-liao-2018-free-fall"), f = initialState(ff, ff.orbits[0]!);
  assert.equal(new SyzygyDetector().begin(0, f.y0), null);
});

test("Šuvakov–Dmitrašinović orbits: the syzygy word repeats from one period to the next", () => {
  const set = load("suvakov-li-liao");
  for (const name of ["butterfly I", "moth I", "yin-yang I"]) {
    const ic = set.orbits.find((o) => o.name === name)!, { masses, y0 } = initialState(set, ic), T = runLength(ic).period!;
    const two = syzygies(masses, y0, 2 * T - 1e-3), one = two.filter((s) => s.t < T - 1e-3);
    const w1 = syzygyWord(one), w2 = syzygyWord(two.filter((s) => s.t >= T - 1e-3));
    assert.ok(one.length >= 2, `${name}: ${one.length} syzygies`);
    assert.equal(w2, w1, `${name}: ${w1} then ${w2}`);
  }
});
