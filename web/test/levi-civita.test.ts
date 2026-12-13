// Tests for Levi-Civita regularization of Kepler (src/regularize/levi-civita.ts).
//
// Bounds (measured 2026-12-02). Round trips and starting values: 1e-15, rounding (a few units in the
// last place of values up to 3, whose unit is 4.4e-16). Integrated values, at tolerance 1e-13: 1e-12,
// about 10× the largest error measured in each test.

import assert from "node:assert/strict";
import test from "node:test";

import { Dop853 } from "../src/integrate/dop853.ts";
import { fromLeviCivita, keplerEnergy, RegularizedKepler, toLeviCivita } from "../src/regularize/levi-civita.ts";

const close = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);

/** [z, z′, t] over (q, q̇) at t = 0. */
function start(q: Float64Array, v: Float64Array): Float64Array {
  const y = new Float64Array(5);
  toLeviCivita(q, v, y);
  return y;
}

/** Integrate the regularized system from y0 to fictitious time sEnd; the final state. */
function integrate(system: RegularizedKepler, y0: Float64Array, sEnd: number): Float64Array {
  const stepper = new Dop853(system, { rtol: 1e-13, atol: 1e-13 });
  stepper.reset(0, y0);
  while (stepper.t < sEnd) assert.equal(stepper.step(sEnd), "ok");
  return stepper.y.slice();
}

test("round trip (q, q̇) → (z, z′) → (q, q̇), in every quadrant and on the negative axis", () => {
  // Measured: ≤ 4.4e-16 (one unit in the last place of q = −2), most errors 0.
  const w = new Float64Array(4), q = new Float64Array(2), v = new Float64Array(2);
  for (const [qx, qy] of [[1, 0.3], [-0.7, 0.2], [-0.4, -1.1], [0.5, -0.5], [-2, 0], [0, 3]] as const) {
    const q0 = Float64Array.of(qx, qy), v0 = Float64Array.of(0.3, -0.8);
    toLeviCivita(q0, v0, w);
    assert.ok(w[0]! >= 0, "principal branch");
    fromLeviCivita(w, q, v);
    for (let k = 0; k < 2; k++) {
      close(q[k]!, q0[k]!, 1e-15, `q[${k}] at (${qx}, ${qy})`);
      close(v[k]!, v0[k]!, 1e-15, `v[${k}] at (${qx}, ${qy})`);
    }
  }
});

test("an eccentric ellipse closes at s = π/ω, after one Kepler period", () => {
  const mu = 2, q0 = Float64Array.of(1, 0), v0 = Float64Array.of(0, 0.4); // apocenter, e ≈ 0.92
  const h = keplerEnergy(mu, q0, v0), lc = new RegularizedKepler({ mu, energy: h }), y0 = start(q0, v0);
  close(lc.constraint(y0), 0, 1e-15, "starts on the energy level"); // measured 0
  // z oscillates with ω = √(−h/2); q = z² has half its period.
  const a = -mu / (2 * h), T = 2 * Math.PI * Math.sqrt(a ** 3 / mu), y = integrate(lc, y0, Math.PI / Math.sqrt(-h / 2));
  const q = new Float64Array(2), v = new Float64Array(2);
  fromLeviCivita(y, q, v);
  // Measured: time 9.6e-14, q 9.1e-15, v 4.5e-14, constraint 4.4e-15.
  close(y[4]!, T, 1e-12, "physical time = Kepler period");
  for (let k = 0; k < 2; k++) {
    close(q[k]!, q0[k]!, 1e-12, `q[${k}]`);
    close(v[k]!, v0[k]!, 1e-12, `v[${k}]`);
  }
  close(lc.constraint(y), 0, 1e-12, "stays on the energy level");
});

test("head-on collision: from rest at q = (1, 0), through q = 0 at t = π/4, and back at t = π/2", () => {
  // μ = 2, h = −2: ω = 1, z = cos s. The degenerate ellipse has a = 1/2, T = π/2.
  const lc = new RegularizedKepler({ mu: 2, energy: -2 }), y0 = start(Float64Array.of(1, 0), Float64Array.of(0, 0));
  // Measured: z at the collision 9.6e-15, its time 2.9e-14; return time 9.0e-14, z 1.2e-15, q 2.4e-15,
  // velocity 4.5e-14.
  const mid = integrate(lc, y0, Math.PI / 2);
  close(Math.hypot(mid[0]!, mid[1]!), 0, 1e-12, "z = 0 (collision)");
  close(mid[4]!, Math.PI / 4, 1e-12, "collision time");
  const end = integrate(lc, y0, Math.PI), q = new Float64Array(2), v = new Float64Array(2);
  fromLeviCivita(end, q, v);
  close(end[4]!, Math.PI / 2, 1e-12, "return time");
  close(end[0]!, -1, 1e-12, "z has gone to the other sheet, −1");
  close(q[0]!, 1, 1e-12, "q back at (1, 0)");
  close(Math.hypot(v[0]!, v[1]!), 0, 1e-12, "at rest again");
});
