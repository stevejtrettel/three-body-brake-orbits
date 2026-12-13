// Tests for the two section maps (src/sections/figure-eight.ts, src/sections/brake-342.ts).
// Truths: periodic orbits published independently of this code (Simó's E and H3; the brake search's
// periodic brake orbit and Ivan Hristov's H1, H2), which must be fixed points of their maps, and the
// second regularization (Lemaître) for the brake section. Measured 2026-12-02, at the default tolerance
// 1e-12; the errors fall about 10× at tolerance 1e-13 (measured on the eight's section), so they are
// integration error. Bounds are about 10× the measured values.

import assert from "node:assert/strict";
import test from "node:test";

import { freeFallStart } from "../src/ics/free-fall.ts";
import { sampleAt } from "../src/integrate/sample.ts";
import { RegularizedStepper } from "../src/regularize/switching.ts";
import * as B from "../src/sections/brake-342.ts";
import * as F from "../src/sections/figure-eight.ts";

const close = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
const gap = (p: readonly number[], q: readonly number[]) => Math.max(...p.map((x, k) => Math.abs(x - q[k]!)));

test("figure-eight section: the start has energy h = −1/2 and zero angular momentum", () => {
  // Measured: both exact. Bound: rounding of values of size ~1.
  const y = F.startState(F.SIMO.E.x, F.SIMO.E.y), q = y.subarray(0, 6), v = y.subarray(6);
  close(F.system.energy(q, v), F.ENERGY, 1e-15, "energy");
  close(F.system.angularMomentum(q, v), 0, 1e-15, "angular momentum");
});

test("figure-eight section: Simó's E and H3 are fixed points of the map (6 passages)", () => {
  // Measured: drift from the start ≤ 4.7e-11 (E) and 4.9e-11 (H3) over 10 iterates, growing steadily.
  for (const [name, o] of Object.entries(F.SIMO)) {
    const r = F.sectionRun(o.x, o.y, 10 * F.PASSAGES_PER_MAP);
    assert.equal(r.stopped, "returns", name);
    assert.equal(r.points.length, 11, name);
    for (const [k, p] of r.points.entries()) assert.ok(gap(p, r.points[0]!) < 5e-10, `${name}, iterate ${k}: ${gap(p, r.points[0]!)}`);
  }
});

test("brake section: at a rest, the section point is the start (x, y, 0, 0)", () => {
  // Measured: exact. Bound: rounding.
  const p = B.sectionRun(0.3, 0.2, 0).points[0]!;
  [0.3, 0.2, 0, 0].forEach((x, k) => close(p[k]!, x, 1e-15, `component ${k}`));
});

test("brake section: the velocity part of a section point is the rate of its position part", () => {
  // Central differences of (x′, y′) along H1, step h = 1e-4, at six times: error O(h²), measured 7.5e-6
  // (7.5e-4 at h = 1e-3, 7.5e-8 at 1e-5), with |ż| up to 4.5. The fixed-point tests cannot see an error
  // in the velocity part, since they compare it only with itself.
  const st = new RegularizedStepper(B.system, { rtol: 1e-13, atol: 1e-13 }), y = new Float64Array(12), h = 1e-4;
  st.reset(0, freeFallStart(B.system, B.IVAN.H1.x, B.IVAN.H1.y, B.ENERGY).y0);
  for (const t of [0.3, 0.7, 1.1, 1.5, 2.0, 2.6]) {
    assert.equal(sampleAt(st, t - h, y), "ok"); const a = B.shape(y);
    assert.equal(sampleAt(st, t, y), "ok"); const m = B.shape(y);
    assert.equal(sampleAt(st, t + h, y), "ok"); const b = B.shape(y);
    for (const k of [0, 1]) close((b[k]! - a[k]!) / (2 * h), m[k + 2]!, 1e-4, `t = ${t}, component ${k + 2}`);
  }
});

test("brake section: the periodic orbits return to their start after their number of crossings", () => {
  // Over 3 periods. Measured, largest error: X0 1.1e-11, H1 3.1e-12, H2 1.4e-10.
  const orbits: [string, number, number, number, number][] = [
    ["periodic brake orbit X0", B.X0, 0, 1, 1e-10],
    ["H1", B.IVAN.H1.x, B.IVAN.H1.y, B.IVAN.H1.crossings, 3e-11],
    ["H2", B.IVAN.H2.x, B.IVAN.H2.y, B.IVAN.H2.crossings, 1.5e-9],
  ];
  for (const [name, x, y, n, bound] of orbits) {
    const r = B.sectionRun(x, y, 3 * n);
    assert.equal(r.stopped, "returns", name);
    for (const k of [1, 2, 3]) assert.ok(gap(r.points[k * n]!, r.points[0]!) < bound, `${name}, period ${k}: ${gap(r.points[k * n]!, r.points[0]!)}`);
  }
});

test("brake section: the switching and Lemaître integrators give the same section points", () => {
  // H1, first 20 points. Measured: ≤ 9.1e-12.
  const a = B.sectionRun(B.IVAN.H1.x, B.IVAN.H1.y, 20), b = B.sectionRun(B.IVAN.H1.x, B.IVAN.H1.y, 20, { integrator: "lemaitre" });
  assert.equal(a.points.length, 21);
  assert.equal(b.points.length, 21);
  for (const [k, p] of a.points.entries()) assert.ok(gap(p, b.points[k]!) < 1e-10, `point ${k}: ${gap(p, b.points[k]!)}`);
});
