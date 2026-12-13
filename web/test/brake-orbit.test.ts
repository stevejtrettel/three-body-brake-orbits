// Tests for Newton's method on periodic brake orbits (src/refine/brake-orbit.ts),
// on Li & Liao's free-fall orbits (data/ics/li-liao-2018-free-fall.json): every one is a
// periodic brake orbit, printed to 10 digits.
//
// Bounds (measured 2026-12-02). solveLeastSquares: 1e-14, rounding (values up to 3, unit 4.4e-16).
// Newton stops at |G| < 1e-11, its default target. Refined against printed starts: 1e-9, 20× the
// printed rounding (measured up to 4.8e-11). Integrated values at tolerance 1e-13: about 10× the
// largest error measured.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { freeFallStart } from "../src/ics/free-fall.ts";
import { initialState, type InitialConditionSet } from "../src/ics/initial-conditions.ts";
import { NBodySystem } from "../src/model/nbody.ts";
import { brakeResidual, refineBrakeOrbit, restReturns, solveLeastSquares, type BrakeOrbit } from "../src/refine/brake-orbit.ts";

const SET = JSON.parse(readFileSync(new URL("../data/ics/li-liao-2018-free-fall.json", import.meta.url), "utf8")) as InitialConditionSet;

/** A Li–Liao orbit as a brake orbit at energy −1: τ is half the period, rescaled. */
function liLiao(name: string): { system: NBodySystem; orbit: BrakeOrbit } {
  const ic = SET.orbits.find((o) => o.name === name);
  if (!ic) throw new Error(`no orbit ${name}`);
  const { masses, y0 } = initialState(SET, ic);
  const system = new NBodySystem({ masses });
  const x = y0[4]!, y = y0[5]!, { scale } = freeFallStart(system, x, y, -1);
  return { system, orbit: { x, y, tau: (Number((ic as { period: string }).period) / 2) * scale ** 1.5 } };
}

test("solveLeastSquares: square and overdetermined systems", () => {
  // [[2, 1], [1, 3]] δ = [3, 5] → δ = [0.8, 1.4] (columns given).
  const d = solveLeastSquares([[2, 1], [1, 3]], [3, 5]); // measured 2.2e-16, 4.4e-16; the mean 4.4e-16
  assert.ok(Math.abs(d[0]! - 0.8) < 1e-14 && Math.abs(d[1]! - 1.4) < 1e-14, String(d));
  // Fit c to (1, 1, 1) c = (1, 2, 6): the mean, 3.
  assert.ok(Math.abs(solveLeastSquares([[1, 1, 1]], [1, 2, 6])[0]! - 3) < 1e-14);
});

test("Li–Liao orbits are brake orbits: Newton moves them only by the printed rounding", () => {
  for (const name of ["F10 (1, 1, 1)", "F1 (1, 0.8, 0.8)", "F5 (1, 0.8, 0.6)", "F4 (1, 1, 1)"]) {
    const { system, orbit } = liLiao(name);
    // Measured: |G| ≤ 2.8e-13 after one Newton step; moved ≤ 4.4e-11 in x, y, and τ ≤ 4.8e-11 relative.
    const r = refineBrakeOrbit(system, orbit);
    assert.ok(r.converged, `${name}: |G| = ${r.residual}`);
    assert.ok(r.residual < 1e-11, `${name}: |G| = ${r.residual}`);
    // 10 significant digits: the printed start is within ~5e-11 of the true one.
    assert.ok(Math.abs(r.x - orbit.x) < 1e-9 && Math.abs(r.y - orbit.y) < 1e-9, `${name} moved (${r.x - orbit.x}, ${r.y - orbit.y})`);
    assert.ok(Math.abs(r.tau - orbit.tau) < 1e-9 * orbit.tau, `${name}: τ moved ${r.tau - orbit.tau}`);
  }
});

test("Newton converges from a guess 0.002 off, to the same orbit", () => {
  const { system, orbit } = liLiao("F4 (1, 1, 1)");
  const r = refineBrakeOrbit(system, { x: orbit.x + 2e-3, y: orbit.y - 2e-3, tau: orbit.tau * 1.01 });
  // Measured: moved 3.8e-11, 7.3e-12, τ 2.2e-12 relative (as from the printed start); |G|
  // 1.9e-1 → 2.2e-2 → 4.3e-4 → 3.7e-7 → 2.0e-13, a last ratio of 5.5e-7.
  assert.ok(r.converged, `|G| = ${r.residual} after ${r.iterates.length - 1} iterations`);
  assert.ok(Math.abs(r.x - orbit.x) < 1e-9 && Math.abs(r.y - orbit.y) < 1e-9 && Math.abs(r.tau - orbit.tau) < 1e-9 * orbit.tau);
  // Quadratic convergence: the last steps cut |G| by far more than a constant factor.
  const res = r.iterates.map((i) => i.residual);
  assert.ok(res.length >= 3 && res.at(-1)! < 1e-3 * res.at(-2)!, `residuals ${res.map((v) => v.toExponential(1)).join(" → ")}`);
});

test("brakeResidual is the same with and without regularization when nothing comes close", () => {
  // F1 (1, 0.8, 0.8): its bodies stay over 0.1 apart, so the regularization never switches in.
  // (F10 comes within 0.004: there the plain integrator is off by ~1e-5 at tolerance 1e-13.)
  const { system, orbit } = liLiao("F1 (1, 0.8, 0.8)");
  const off = { ...orbit, tau: orbit.tau * 0.9 }; // not at rest: G ≠ 0
  const a = brakeResidual(system, off), b = brakeResidual(system, off, { regularize: false });
  // Measured: 8.0e-14 apart; |G| = 0.34.
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(a[k]! - b[k]!) < 1e-12, `ṙ ${k}: ${a[k]} vs ${b[k]}`);
  assert.ok(Math.max(...Array.from(a, Math.abs)) > 1e-3);
});

test("restReturns finds the rest at τ as a maximum of I with no kinetic energy", () => {
  const { system, orbit } = liLiao("F10 (1, 1, 1)");
  const r = refineBrakeOrbit(system, orbit);
  const returns = restReturns(system, r.x, r.y, 2.5 * r.tau, { tolerance: 1e-13 });
  const atRest = returns.filter((ret) => ret.kinetic < 1e-8); // measured: ≤ 1.2e-20 at the rests, 0.70 elsewhere
  assert.ok(atRest.length >= 2, `returns: ${JSON.stringify(returns)}`);
  // At τ (the other end of the orbit) and at 2τ (back at the start). Measured 2.3e-15 and 1.5e-12
  // relative (τ came from the same integrator at the same tolerance).
  assert.ok(Math.abs(atRest[0]!.t - r.tau) < 2e-14 * r.tau, `first rest at ${atRest[0]!.t}, τ = ${r.tau}`);
  assert.ok(Math.abs(atRest[1]!.t - 2 * r.tau) < 2e-11 * r.tau, `second rest at ${atRest[1]!.t}, 2τ = ${2 * r.tau}`);
});
