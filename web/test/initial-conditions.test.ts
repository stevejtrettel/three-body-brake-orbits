// Tests for the initial-condition data files (data/ics/) and their loader (src/ics/).
//
// Bounds (measured 2026-12-02). Values computed from the data without integrating: rounding, about
// 10 units in the last place of the largest value involved (2.2e-16 for values near 1), unless the
// comment says otherwise. Closures after one period: about 10× the largest closure measured, unless
// the data itself is less accurate (said at the bound).

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import { freeFallStart } from "../src/ics/free-fall.ts";
import { initialState, orbitType, runLength, type InitialCondition, type InitialConditionSet } from "../src/ics/initial-conditions.ts";
import { Dop853 } from "../src/integrate/dop853.ts";
import { NBodySystem } from "../src/model/nbody.ts";

const DIR = new URL("../data/ics/", import.meta.url);
const sets: InitialConditionSet[] = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(new URL(f, DIR), "utf8")) as InitialConditionSet);
const set = (id: string) => {
  const s = sets.find((x) => x.id === id);
  assert.ok(s !== undefined, `no data file with id ${id}`);
  return s;
};

/** max |y(T) − R(θ) y(0)| after one period (θ = 0 unless the entry has a rotation). */
function closure(s: InitialConditionSet, ic: InitialCondition, tol: number): number {
  const { masses, y0 } = initialState(s, ic), { period: T, rotation } = runLength(ic);
  assert.ok(T !== undefined, `${ic.name}: period`);
  const sys = new NBodySystem({ masses }), st = new Dop853(sys, { rtol: tol, atol: tol });
  st.reset(0, y0);
  while (st.t !== T) assert.equal(st.step(T), "ok", `${s.id} / ${ic.name}`);
  const target = new Float64Array(y0.length);
  sys.rotateAboutCenterOfMass(y0, rotation ?? 0, target);
  let e = 0;
  for (let k = 0; k < y0.length; k++) e = Math.max(e, Math.abs(st.y[k]! - target[k]!));
  return e;
}

test("every data file parses into valid states, with a source and links", () => {
  assert.ok(sets.length > 0, "no data files found");
  const ids = new Set<string>();
  for (const s of sets) {
    assert.ok(!ids.has(s.id), `duplicate set id ${s.id}`);
    ids.add(s.id);
    assert.ok(s.source.length > 0, `${s.id}: source required`);
    if (s.id !== "alexs-orbit") assert.ok((s.links?.length ?? 0) > 0, `${s.id}: links`); // its paper is not out yet
    for (const ic of s.orbits) {
      const { masses, y0 } = initialState(s, ic);
      assert.equal(y0.length, 4 * masses.length);
      assert.ok(y0.every(Number.isFinite), `${s.id} / ${ic.name}`);
      for (const c of ic.computed ?? []) assert.ok(c in ic, `${s.id} / ${ic.name}: computed field ${c} is present`);
    }
  }
});

test("orbit types: every orbit is sorted as its paper says", () => {
  const types = (id: string) => {
    const counts: Record<string, number> = {};
    for (const ic of set(id).orbits) { const t = orbitType(set(id), ic); counts[t] = (counts[t] ?? 0) + 1; }
    return counts;
  };
  for (const id of ["figure-eight", "suvakov-li-liao", "hristov-2022-trivial-choreographies", "hristov-2024-nontrivial-choreographies"]) {
    assert.deepEqual(types(id), { "periodic, J = 0": set(id).orbits.length }, id);
  }
  assert.deepEqual(types("li-liao-2018-free-fall"), { "free fall": 234 });
  for (const id of ["alexs-orbit", "li-liao-2020-bhh-satellites", "liao-li-yang-2022-bhh-satellites", "jankovic-2020-bhh-satellites"]) {
    assert.deepEqual(types(id), { "relative periodic": set(id).orbits.length }, id);
  }
  // Simó: #1 is the figure-eight (J = 0 up to the data's ~1e-6 accuracy); the other 344 have J ≠ 0.
  const simo = set("simo-choreographies");
  assert.equal(orbitType(simo, simo.orbits[0]!), "periodic, J = 0");
  assert.ok(simo.orbits.slice(1).every((ic) => orbitType(simo, ic) === "periodic, J ≠ 0"));
  // Li, Li & Liao: J = 0 exactly when m2 = m3 (the equal-mass seed, and m = (m1, 1, 1)).
  const lll = set("li-li-liao-2020-unequal-masses");
  for (const ic of lll.orbits) {
    const { masses } = initialState(lll, ic);
    assert.equal(orbitType(lll, ic), masses[1] === masses[2] ? "periodic, J = 0" : "periodic, J ≠ 0", ic.name);
  }
});

test("Alex's Orbit: collinear start, E = −1, J = 0, center of mass at rest at the origin", () => {
  const s = set("alexs-orbit"), { masses, y0 } = initialState(s, s.orbits[0]!);
  const sys = new NBodySystem({ masses }), q = y0.subarray(0, 6), v = y0.subarray(6), c = new Float64Array(2), P = new Float64Array(2);
  for (let i = 0; i < 3; i++) {
    assert.equal(q[2 * i + 1], 0, "y_i = 0");
    assert.equal(v[2 * i], 0, "xdot_i = 0");
  }
  // K ≈ 1369.8 and U ≈ 1370.8 cancel to E = −1. One unit in the last place of 1370 is 2.3e-13, and
  // rounding the 25-digit x to doubles moves the 7.6e-4 gap between bodies 0 and 1 by up to 1.7e-18,
  // so 1/r ≈ 1322 by up to 3e-12. Measured: |E + 1| 6.8e-13, J 6.2e-17 (terms ~0.5),
  // center of mass 1.2e-18 (x ~0.03), momentum 5.2e-15 (ẏ ~37, unit 7.1e-15).
  assert.ok(Math.abs(sys.energy(q, v) + 1) < 1e-11, `E = ${sys.energy(q, v)}`);
  assert.ok(Math.abs(sys.angularMomentum(q, v)) < 1e-15, `J = ${sys.angularMomentum(q, v)}`);
  sys.centerOfMass(q, c);
  sys.linearMomentum(v, P);
  assert.ok(Math.abs(c[0]!) < 1e-17 && Math.abs(P[1]!) < 1e-13, `center of mass ${c[0]}, momentum ${P[1]}`);
  // Our fitted period and rotation: θ ≈ −52.71° (the literals here are rounded: off by 2e-10 and
  // 4.8e-5). The closure is limited by the close approach at t = 0 (measured 6.3e-4 at tol 1e-13,
  // 1e-1 at tol 1e-12).
  const { period, rotation } = runLength(s.orbits[0]!);
  assert.ok(Math.abs(period! - 10.12656189) < 1e-7 && Math.abs((rotation! * 180) / Math.PI + 52.7114) < 1e-3);
  assert.ok(closure(s, s.orbits[0]!, 1e-13) < 5e-3);
});

test("Li & Liao free fall, Tables A1–A5: 234 orbits at rest, bound; well-behaved ones close", () => {
  const s = set("li-liao-2018-free-fall"), counts: Record<string, number> = {};
  for (const ic of s.orbits) {
    const { masses, y0 } = initialState(s, ic);
    counts[masses.join(", ")] = (counts[masses.join(", ")] ?? 0) + 1;
    assert.ok(y0.subarray(6).every((v) => v === 0), `${ic.name} at rest`);
    assert.ok(new NBodySystem({ masses }).energy(y0.subarray(0, 6), y0.subarray(6)) < 0, `${ic.name} bound`);
  }
  assert.deepEqual(counts, { "1, 1, 1": 30, "1, 0.8, 0.8": 29, "1, 0.8, 0.6": 69, "1, 0.8, 0.4": 44, "1, 0.8, 0.2": 32, "0.6, 0.8, 1": 30 });
  // F15 (1, 1, 1): min distance 3.7e-4, closure 3.3e-8. F6 (1, 0.8, 0.8): min distance 6e-4, closure 4.1e-8.
  for (const name of ["F15 (1, 1, 1)", "F6 (1, 0.8, 0.8)"]) {
    const e = closure(s, s.orbits.find((o) => o.name === name)!, 1e-12);
    assert.ok(e < 1e-6, `${name}: closure ${e}`);
  }
});

// Closure after one period, per set: which orbits, integrator tolerance, bound.
// `why` gives the closures over the whole set (slop/check-ics.ts, 2026-10-31). Over the orbits picked
// here (2026-12-02): figure-eight 6.1e-11, Šuvakov 7.0e-8, Hristov 2022 7.4e-9 (9.4e-8 over all),
// Hristov 2024 1.4e-9, Simó 5.2e-7, Li–Li–Liao 1.1e-7, Li–Liao 3.9e-9, Liao–Li–Yang 1.5e-10,
// Janković 1.8e-7. Bounds about 10× those; Hristov 2022 is held to 2× the whole set, Simó to its data.
const CLOSURES: { id: string; pick: (k: number) => boolean; tol: number; bound: number; why: string }[] = [
  { id: "figure-eight", pick: () => true, tol: 1e-12, bound: 5e-10, why: "15 digits: 6e-11" },
  { id: "suvakov-li-liao", pick: () => true, tol: 1e-12, bound: 5e-7, why: "10 digits: 5e-11 … 7e-8" },
  { id: "hristov-2022-trivial-choreographies", pick: (k) => k % 25 === 0, tol: 1e-14, bound: 2e-7, why: "180 digits, long periods: ≤ 9e-8 at tol 1e-14" },
  { id: "hristov-2024-nontrivial-choreographies", pick: (k) => k === 0 || k === 4 || k === 11, tol: 1e-14, bound: 1e-8, why: "the best-behaved three (#1, #5, #12): 1.4e-9; most have close encounters doubles cannot follow" },
  { id: "simo-choreographies", pick: (k) => k === 48 || k === 49 || k === 40, tol: 1e-14, bound: 2e-6, why: "the best three (#41, #49, #50): ≤ 5.2e-7; most are unstable and their data is good to ~1e-6" },
  { id: "li-li-liao-2020-unequal-masses", pick: () => true, tol: 1e-12, bound: 1e-6, why: "10 and 15 digits: ≤ 1.1e-7" },
  { id: "li-liao-2020-bhh-satellites", pick: () => true, tol: 1e-12, bound: 5e-8, why: "15 digits, relative: ≤ 3.9e-9" },
  { id: "liao-li-yang-2022-bhh-satellites", pick: () => true, tol: 1e-12, bound: 2e-9, why: "16 digits, relative: ≤ 1.5e-10" },
  { id: "jankovic-2020-bhh-satellites", pick: (k) => k % 5 === 0, tol: 1e-12, bound: 2e-6, why: "12 digits, θ fitted by us: ≤ 2.4e-7" },
];
for (const { id, pick, tol, bound, why } of CLOSURES) {
  test(`${id} closes after one period (${why})`, () => {
    const s = set(id);
    s.orbits.forEach((ic, k) => {
      if (!pick(k)) return;
      const e = closure(s, ic, tol);
      assert.ok(e < bound, `${ic.name}: closure ${e}`);
    });
  });
}

test("Šuvakov form: energy E = −5/2 + 3|v|², zero momentum and angular momentum", () => {
  for (const s of [set("suvakov-li-liao"), set("hristov-2022-trivial-choreographies")]) {
    for (const ic of s.orbits) {
      if (ic.kind !== "suvakov") continue;
      const { masses, y0 } = initialState(s, ic), sys = new NBodySystem({ masses }), q = y0.subarray(0, 6), v = y0.subarray(6), P = new Float64Array(2);
      const vx = Number(ic.vx), vy = Number(ic.vy);
      // Measured: E and momentum 0 for all 472 orbits (|E| ≤ 2.5, unit 4.4e-16; |v| ≤ 2.4).
      assert.ok(Math.abs(sys.energy(q, v) - (-2.5 + 3 * (vx * vx + vy * vy))) < 5e-15, `${ic.name}: E`);
      sys.linearMomentum(v, P);
      assert.ok(Math.abs(P[0]!) < 1e-15 && Math.abs(P[1]!) < 1e-15, `${ic.name}: momentum`);
      assert.equal(sys.angularMomentum(q, v), 0, `${ic.name}: J`);
    }
  }
});

test("Simó's choreographies: masses 1/3, E = −1/2, period 3 c5", () => {
  const s = set("simo-choreographies");
  assert.equal(s.orbits.length, 345);
  for (const ic of s.orbits) {
    const { masses, y0 } = initialState(s, ic), sys = new NBodySystem({ masses });
    assert.deepEqual(masses, [1 / 3, 1 / 3, 1 / 3]);
    // Printed to 16 digits: measured |E + 1/2| ≤ 8.9e-16 over all 345.
    assert.ok(Math.abs(sys.energy(y0.subarray(0, 6), y0.subarray(6)) + 0.5) < 1e-14, `${ic.name}: E`);
    if (ic.kind === "simo") assert.equal(runLength(ic).period, 3 * Number(ic.c[4]));
  }
});

test("the entry kinds produce the documented states", () => {
  const s: InitialConditionSet = {
    id: "t", title: "t", source: "unit test", masses: [1, 1, 1],
    orbits: [
      { name: "c", kind: "cartesian", q: [1, 2, 3, 4, 5, 6], v: ["0.5", -1, 0, 0, 0, 0] },
      { name: "l", kind: "collinear-vertical", x: [-1, 0, 1], ydot: [0.5, -1, 0.5] },
      { name: "s", kind: "suvakov", vx: 0.3, vy: "0.4" },
      { name: "f", kind: "free-fall", x: "0.25", y: 0.5 },
      { name: "simo", kind: "simo", c: [1, 2, 3, 4, "5"] },
      { name: "li", kind: "li-collinear", masses: [0.5, 2, "1/4"], x1: -2, v1: 1, v2: 0.5 },
      { name: "jac", kind: "jacobi-collinear", L: 0.7, a: 0.5, c: -1 },
    ],
  };
  const state = (k: number) => [...initialState(s, s.orbits[k]!).y0];
  assert.deepEqual(state(0), [1, 2, 3, 4, 5, 6, 0.5, -1, 0, 0, 0, 0]);
  assert.deepEqual(state(1), [-1, 0, 0, 0, 1, 0, 0, 0.5, 0, -1, 0, 0.5]);
  assert.deepEqual(state(2), [-1, 0, 1, 0, 0, 0, 0.3, 0.4, 0.3, 0.4, -0.6, -0.8]);
  assert.deepEqual(state(3), [-0.5, 0, 0.5, 0, 0.25, 0.5, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(state(4), [-2, 0, 1, 2, 1, -2, 0, -8, 3, 4, -3, 4]);
  assert.equal(runLength(s.orbits[4]!).period, 15);
  // Li–Liao: v3 = −(m1 v1 + m2 v2)/m3 = −(0.5 + 1)/0.25 = −6; masses per entry, "1/4" allowed.
  assert.deepEqual(initialState(s, s.orbits[5]!).masses, [0.5, 2, 0.25]);
  assert.deepEqual(state(5), [-2, 0, 1, 0, 0, 0, 0, 1, 0, 0.5, 0, -6]);
  // Jacobi: ρ = (r1 − r2)/√2 = (a, 0), λ = (r1 + r2 − 2 r3)/√6 = (1, 0), center of mass 0, J = L.
  // Measured ≤ 4.4e-16 (two units in the last place of 1).
  const j = initialState(s, s.orbits[6]!).y0, r = (i: number) => [j[2 * i]!, j[2 * i + 1]!], close = (a: number, b: number) => Math.abs(a - b) < 1e-15;
  assert.ok(close((r(0)[0]! - r(1)[0]!) / Math.SQRT2, 0.5) && close((r(0)[0]! + r(1)[0]! - 2 * r(2)[0]!) / Math.sqrt(6), 1));
  assert.ok(close(r(0)[0]! + r(1)[0]! + r(2)[0]!, 0) && [1, 3, 5].every((k) => j[k] === 0));
  assert.ok(close(new NBodySystem({ masses: [1, 1, 1] }).angularMomentum(j.subarray(0, 6), j.subarray(6)), 0.7));
  assert.throws(() => initialState(s, { name: "bad", kind: "collinear-vertical", x: [1, 2], ydot: [0, 0, 0] }), RangeError);
  assert.throws(() => initialState({ ...s, masses: [1, 1, 2] }, s.orbits[6]!), RangeError, "Jacobi form needs equal masses");
});

test("freeFallStart: at rest, center of mass at the origin, energy −1, same shape as the triangle point", () => {
  const system = new NBodySystem({ masses: [1, 1, 1] });
  const { y0, scale } = freeFallStart(system, 0.25, 0.4);
  assert.ok(y0.subarray(6).every((v) => v === 0));
  // Measured: E 2.2e-16, center of mass 7.4e-17 (positions ≤ 2.2), the rest 0 (values ≤ 4.3).
  assert.ok(Math.abs(system.energy(y0.subarray(0, 6), y0.subarray(6)) + 1) < 2e-15);
  const c = new Float64Array(2);
  system.centerOfMass(y0.subarray(0, 6), c);
  assert.ok(Math.abs(c[0]!) < 5e-15 && Math.abs(c[1]!) < 5e-15);
  // λ = U of the unscaled start; distances scale by λ (bodies 1, 2 were 1 apart).
  const raw = Float64Array.of(-0.5, 0, 0.5, 0, 0.25, 0.4);
  assert.ok(Math.abs(scale - system.forceFunction(raw)) < 1e-14);
  assert.ok(Math.abs(Math.hypot(y0[2]! - y0[0]!, y0[3]! - y0[1]!) - scale) < 1e-14);
  assert.ok(Math.abs(system.energy(freeFallStart(system, 0.25, 0.4, -3).y0.subarray(0, 6), new Float64Array(6)) + 3) < 5e-15);
});
