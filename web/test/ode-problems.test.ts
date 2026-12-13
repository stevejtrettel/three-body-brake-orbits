// Self-tests for the test problems: exact solutions really solve their ODEs.
//
// Bounds (measured 2026-12-02). Closed forms checked against each other or a conserved quantity:
// rounding, a few units in the last place of the values involved (up to 9.5, whose unit is 1.8e-15).
// Central differences: truncation and rounding, written with the test.

import assert from "node:assert/strict";
import test from "node:test";

import {
  arenstorf, blowUp, explicitTime, exponential, figureEight, harmonicOscillator,
  kepler, solveKepler, withCounter, type OdeProblem,
} from "./helpers/ode-problems.ts";

const withExact: OdeProblem[] = [
  exponential(), explicitTime(), harmonicOscillator(), kepler(0.5), kepler(0.9), blowUp(),
];
const sampleTimes = (p: OdeProblem) => (p.name.startsWith("blow-up") ? [0.1, 0.5, 0.9] : [0.3, 1.7, 4.1, 9.2]);

test("exact solutions start at y0", () => {
  // Measured: 0, except 8.9e-16 on Kepler e = 0.9's v = 4.36: one unit in its last place. Bound: 4ε
  // relative (ε = 2.2e-16), 2 to 4 units in the last place of each component.
  for (const p of withExact) {
    const out = new Float64Array(p.system.dimension);
    p.exact!(p.t0, out);
    for (let i = 0; i < out.length; i++) assert.ok(Math.abs(out[i]! - p.y0[i]!) <= 4 * Number.EPSILON * Math.max(1, Math.abs(p.y0[i]!)), `${p.name}[${i}]`);
  }
});

test("exact solutions satisfy the ODE (central differences)", () => {
  // Central difference, step 1e-5: truncation h²|y‴|/6, largest for the blow-up at t = 0.9
  // (y‴ = 6/(1 − t)⁴ = 6e4: 1e-6, relative to 1 + |f| = 101: 1e-8); rounding ε|y|/h ≈ 2e-10.
  // Measured (relative): 9.9e-9 for the blow-up at t = 0.9, ≤ 6.0e-10 elsewhere.
  const delta = 1e-5;
  for (const p of withExact) {
    const n = p.system.dimension;
    const yp = new Float64Array(n), ym = new Float64Array(n), y = new Float64Array(n), f = new Float64Array(n);
    for (const t of sampleTimes(p)) {
      p.exact!(t + delta, yp);
      p.exact!(t - delta, ym);
      p.exact!(t, y);
      p.system.rhs(t, y, f);
      for (let i = 0; i < n; i++) {
        const fd = (yp[i]! - ym[i]!) / (2 * delta);
        assert.ok(Math.abs(fd - f[i]!) <= 1e-7 * (1 + Math.abs(f[i]!)), `${p.name} t=${t} [${i}]: ${fd} vs ${f[i]}`);
      }
    }
  }
});

test("exact flows agree with exact solutions", () => {
  // Values up to 1.3. Measured ≤ 2.2e-16.
  for (const p of withExact.filter((q) => q.flow !== undefined)) {
    const n = p.system.dimension;
    const ys = new Float64Array(n), viaFlow = new Float64Array(n), direct = new Float64Array(n);
    p.exact!(1.3, ys);
    p.flow!(1.3, ys, 2.9, viaFlow);
    p.exact!(2.9, direct);
    for (let i = 0; i < n; i++) assert.ok(Math.abs(viaFlow[i]! - direct[i]!) < 2e-15, `${p.name}[${i}]`);
  }
});

test("Kepler: solver accuracy, conserved energy and angular momentum", () => {
  // Rounding of E − e·sin E − M, of size max(1, |M|). Measured ≤ 2.2e-16 × max(1, |M|).
  for (const e of [0, 0.5, 0.9, 0.99]) {
    for (const M of [-7, -1, 0, 0.001, 2, 3.1, 20]) {
      const E = solveKepler(M, e);
      assert.ok(Math.abs(E - e * Math.sin(E) - M) < 2e-15 * Math.max(1, Math.abs(M)), `e=${e} M=${M}`);
    }
  }
  // Energy: kinetic energy up to 9.5 at pericentre; measured 3.6e-15 there, ≤ 3.3e-16 elsewhere.
  // J ≤ 0.9: measured ≤ 2.2e-16.
  for (const e of [0.5, 0.9]) {
    const p = kepler(e), y = new Float64Array(4);
    for (const t of [0, 1, 2.5, 5, 12]) {
      p.exact!(t, y);
      const energy = 0.5 * (y[2]! ** 2 + y[3]! ** 2) - 1 / Math.hypot(y[0]!, y[1]!);
      const J = y[0]! * y[3]! - y[1]! * y[2]!;
      assert.ok(Math.abs(energy + 0.5) < 1e-13, `e=${e} t=${t} energy ${energy}`);
      assert.ok(Math.abs(J - Math.sqrt(1 - e * e)) < 2e-15, `e=${e} t=${t} J ${J}`);
    }
  }
});

test("figure-eight: zero total momentum and force, zero angular momentum", () => {
  const p = figureEight(), f = new Float64Array(12);
  p.system.rhs(0, p.y0, f);
  // Measured 0: the start is symmetric, so the terms cancel in pairs exactly.
  let px = 0, py = 0, fx = 0, fy = 0, J = 0;
  for (let i = 0; i < 3; i++) {
    px += p.y0[6 + 2 * i]!; py += p.y0[6 + 2 * i + 1]!;
    fx += f[6 + 2 * i]!; fy += f[6 + 2 * i + 1]!;
    J += p.y0[2 * i]! * p.y0[6 + 2 * i + 1]! - p.y0[2 * i + 1]! * p.y0[6 + 2 * i]!;
  }
  for (const [label, v] of [["px", px], ["py", py], ["fx", fx], ["fy", fy]] as const) {
    assert.ok(Math.abs(v) < 1e-15, `${label} = ${v}`);
  }
  assert.ok(Math.abs(J) < 1e-15, `J = ${J}`);
});

test("Arenstorf right-hand side is finite at the start", () => {
  const p = arenstorf(), f = new Float64Array(4);
  p.system.rhs(0, p.y0, f);
  assert.ok(f.every(Number.isFinite));
});

test("withCounter counts calls and forwards results", () => {
  const p = harmonicOscillator(), { system, count } = withCounter(p.system), out = new Float64Array(2);
  system.rhs(0, p.y0, out);
  system.rhs(0, p.y0, out);
  assert.equal(count(), 2);
  assert.deepEqual([...out], [0, -1]);
});
