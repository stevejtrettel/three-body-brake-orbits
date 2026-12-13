// Tests for the three-body problem with one pair Levi-Civita regularized
// (src/regularize/levi-civita-pair.ts), for each of the three pairs.
//
// Bounds (measured 2026-12-02). Round trips and starting values: 1e-15 and 1e-14, rounding (a few
// units in the last place of values up to 1, and of Kepler energies of a few). Integrated values, at
// tolerance 1e-13: about 10× the largest error measured at tolerance 1e-13 or 2e-13 (the errors about
// double between the two).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { initialState, type InitialConditionSet } from "../src/ics/initial-conditions.ts";
import { Dop853 } from "../src/integrate/dop853.ts";
import { NBodySystem } from "../src/model/nbody.ts";
import { keplerEnergy } from "../src/regularize/levi-civita.ts";
import { LeviCivitaPair } from "../src/regularize/levi-civita-pair.ts";

const close = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
const load = (id: string) => JSON.parse(readFileSync(new URL(`../data/ics/${id}.json`, import.meta.url), "utf8")) as InitialConditionSet;
const PAIRS: [number, number][] = [[0, 1], [0, 2], [1, 2]];

/** The regularized system for `pair` on the energy of y0 (center-of-mass frame), and its start. */
function regularize(masses: number[], pair: [number, number], y0: Float64Array): { system: LeviCivitaPair; w0: Float64Array } {
  const energy = new NBodySystem({ masses }).energy(y0.subarray(0, 6), y0.subarray(6));
  const system = new LeviCivitaPair({ masses, pair, energy }), w0 = new Float64Array(9);
  system.fromCartesian(y0, 0, w0);
  return { system, w0 };
}

/** Integrate from w0 until physical time ≥ tEnd; the stepper. */
function integrate(system: LeviCivitaPair, w0: Float64Array, tEnd: number): Dop853 {
  const stepper = new Dop853(system, { rtol: 1e-13, atol: 1e-13 });
  stepper.reset(0, w0);
  while (stepper.y[8]! < tEnd) assert.equal(stepper.step(), "ok");
  return stepper;
}

test("round trip Cartesian → regularized → Cartesian; h is the pair's Kepler energy; on the constraint", () => {
  const masses = [1, 0.7, 1.3], nbody = new NBodySystem({ masses });
  const y = Float64Array.of(-0.4, 0.1, 0.6, -0.3, 0.2, 0.9, 0.3, -0.5, -0.2, 0.4, 0.1, 0.2);
  nbody.toCenterOfMassFrame(y, y);
  for (const [i, j] of PAIRS) {
    const { system, w0 } = regularize(masses, [i, j], y), back = new Float64Array(12);
    system.toCartesian(w0, back);
    // Measured: round trip 1.1e-16, h 8.9e-16, constraint 1.3e-15.
    for (let k = 0; k < 12; k++) close(back[k]!, y[k]!, 1e-15, `pair ${i}${j}, component ${k}`);
    const q = Float64Array.of(y[2 * j]! - y[2 * i]!, y[2 * j + 1]! - y[2 * i + 1]!);
    const v = Float64Array.of(y[6 + 2 * j]! - y[6 + 2 * i]!, y[6 + 2 * j + 1]! - y[6 + 2 * i + 1]!);
    close(system.pairEnergy(w0), keplerEnergy(masses[i]! + masses[j]!, q, v), 1e-14, `pair ${i}${j}, h`);
    close(system.constraint(w0), 0, 1e-14, `pair ${i}${j}, constraint`);
    assert.equal(system.third, 3 - i - j);
  }
});

test("figure-eight: every pair's system matches plain DOP853 at the same physical time", () => {
  const set = load("figure-eight"), { masses, y0 } = initialState(set, set.orbits[0]!), nbody = new NBodySystem({ masses });
  nbody.toCenterOfMassFrame(y0, y0);
  for (const pair of PAIRS) {
    const { system, w0 } = regularize(masses, pair, y0), reg = integrate(system, w0, 5), t = reg.y[8]!, y = new Float64Array(12);
    system.toCartesian(reg.y, y);
    const plain = new Dop853(nbody, { rtol: 1e-13, atol: 1e-13 });
    plain.reset(0, y0);
    while (plain.t < t) assert.equal(plain.step(t), "ok");
    // Measured: state 4.5e-12, constraint 1.7e-12 (9.6e-12 and 3.5e-12 at tolerance 2e-13).
    for (let k = 0; k < 12; k++) close(y[k]!, plain.y[k]!, 1e-10, `pair ${pair}, component ${k} at t = ${t}`);
    close(system.constraint(reg.y), 0, 1e-11, `pair ${pair}, constraint`);
  }
});

test("isosceles free fall: each pair collides head-on; its system goes through, plain DOP853 does not", () => {
  const masses = [1, 1, 1], nbody = new NBodySystem({ masses }), tEnd = 2;
  for (const [i, j] of PAIRS) {
    // At rest: i at (−1/2, 0), j at (1/2, 0), the third at (0, 2). By symmetry i and j meet on the y-axis.
    const k = 3 - i - j, y0 = new Float64Array(12);
    y0[2 * i] = -0.5; y0[2 * j] = 0.5; y0[2 * k + 1] = 2;
    nbody.toCenterOfMassFrame(y0, y0);
    const E = nbody.energy(y0.subarray(0, 6), y0.subarray(6));

    const plain = new Dop853(nbody, { rtol: 1e-13, atol: 1e-13 });
    plain.reset(0, y0);
    let status = "ok";
    while (plain.t < tEnd && status === "ok") status = plain.step(tEnd);
    assert.notEqual(status, "ok", `pair ${i}${j}: plain DOP853 reached t = ${plain.t}`);

    const { system, w0 } = regularize(masses, [i, j], y0), reg = integrate(system, w0, tEnd), y = new Float64Array(12);
    system.toCartesian(reg.y, y);
    assert.ok(reg.y[0]! < 0, `pair ${i}${j}: z went through 0 to the other sheet: z = ${reg.y[0]}`);
    assert.ok(reg.y[8]! > plain.t, `pair ${i}${j}: past where plain integration stopped`);
    // Measured: constraint 1.9e-13, energy 3.2e-13 (3.9e-13, 6.6e-13 at tolerance 2e-13); symmetry 0.
    close(system.constraint(reg.y), 0, 5e-12, `pair ${i}${j}, constraint`);
    close(nbody.energy(y.subarray(0, 6), y.subarray(6)), E, 5e-12, `pair ${i}${j}, energy of the Cartesian state`);
    close(y[2 * i]!, -y[2 * j]!, 1e-12, `pair ${i}${j}: x_i = −x_j`);
    close(y[2 * i + 1]!, y[2 * j + 1]!, 1e-12, `pair ${i}${j}: y_i = y_j`);
    close(y[2 * k]!, 0, 1e-12, `pair ${i}${j}: x_k = 0`);
  }
});

test("tidal ratio: tiny with the third body far away, of order 1 with it next to the pair", () => {
  const masses = [1, 1, 1], nbody = new NBodySystem({ masses });
  const ratio = (x3: number, y3: number) => {
    const y = Float64Array.of(-0.5, 0, 0.5, 0, x3, y3, 0, 0, 0, 0, 0, 0);
    nbody.toCenterOfMassFrame(y, y);
    const { system, w0 } = regularize(masses, [0, 1], y);
    return system.tidalRatio(w0);
  };
  // Far away the tidal pull is ≈ 2 m3 r12 / R³ (along the line): ratio ≈ 2 m3 r12³ / (μ R³) = 1e-6 at R = 100.
  // Exactly, m3 [(R − r12/2)⁻² − (R + r12/2)⁻²] = 2 m3 r12 R / (R² − r12²/4)²: relative excess
  // r12²/(2R²) = 5e-5, so 5e-11 (measured 5.0e-11).
  close(ratio(100, 0), 1e-6, 5e-10, "R = 100");
  // Measured: 1.05.
  assert.ok(ratio(0, 0.6) > 1, `next to the pair: ${ratio(0, 0.6)}`);
});
