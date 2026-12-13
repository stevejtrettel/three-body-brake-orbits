// Test ODEs for integrators. Each one is chosen to catch a particular kind of bug;
// see docs/plans/integrator-build.md §5.

import type { OdeSystem } from "../../src/integrate/types.ts";

export interface OdeProblem {
  readonly name: string;
  readonly system: OdeSystem;
  readonly t0: number;
  readonly y0: Float64Array;
  /** Exact solution through (t0, y0), if known. */
  readonly exact?: (t: number, out: Float64Array) => void;
  /** Exact flow from any state (s, ys) to time t, if known (for local-error tests). */
  readonly flow?: (s: number, ys: Float64Array, t: number, out: Float64Array) => void;
  readonly period?: number;
}

/** Wraps a system so that calls to rhs are counted independently of the stepper. */
export function withCounter(system: OdeSystem): { system: OdeSystem; count: () => number } {
  let calls = 0;
  const counted: OdeSystem = {
    dimension: system.dimension,
    ...(system.errorDimension === undefined ? {} : { errorDimension: system.errorDimension }),
    rhs(t, y, out) { calls += 1; system.rhs(t, y, out); },
  };
  return { system: counted, count: () => calls };
}

/** y′ = λy. */
export function exponential(lambda = -0.7): OdeProblem {
  return {
    name: `exponential(λ=${lambda})`,
    system: { dimension: 1, rhs(_t, y, out) { out[0] = lambda * y[0]!; } },
    t0: 0,
    y0: Float64Array.of(1),
    exact(t, out) { out[0] = Math.exp(lambda * t); },
    flow(s, ys, t, out) { out[0] = ys[0]! * Math.exp(lambda * (t - s)); },
  };
}

/**
 * y′ = cos(t)·y, exact exp(sin t). Explicitly time-dependent, so it is the
 * only problem here that detects wrong stage nodes c (autonomous problems
 * never use them).
 */
export function explicitTime(): OdeProblem {
  return {
    name: "explicit time y′ = cos(t)·y",
    system: { dimension: 1, rhs(t, y, out) { out[0] = Math.cos(t) * y[0]!; } },
    t0: 0,
    y0: Float64Array.of(1),
    exact(t, out) { out[0] = Math.exp(Math.sin(t)); },
    flow(s, ys, t, out) { out[0] = ys[0]! * Math.exp(Math.sin(t) - Math.sin(s)); },
  };
}

/** x″ = −x as y = [x, v]. The flow is a rotation, so local exact solutions are available. */
export function harmonicOscillator(): OdeProblem {
  return {
    name: "harmonic oscillator",
    system: { dimension: 2, rhs(_t, y, out) { out[0] = y[1]!; out[1] = -y[0]!; } },
    t0: 0,
    y0: Float64Array.of(1, 0),
    exact(t, out) { out[0] = Math.cos(t); out[1] = -Math.sin(t); },
    flow(s, ys, t, out) {
      const c = Math.cos(t - s), sn = Math.sin(t - s), x = ys[0]!, v = ys[1]!;
      out[0] = x * c + v * sn;
      out[1] = -x * sn + v * c;
    },
    period: 2 * Math.PI,
  };
}

/**
 * Planar Kepler problem, μ = 1, semi-major axis 1 (period 2π), starting at
 * pericentre. y = [x, y, vx, vy]. Exact solution via Kepler's equation.
 */
export function kepler(e: number): OdeProblem {
  const b = Math.sqrt(1 - e * e);
  return {
    name: `Kepler e=${e}`,
    system: {
      dimension: 4,
      rhs(_t, y, out) {
        const x = y[0]!, yy = y[1]!, r2 = x * x + yy * yy, inv3 = 1 / (r2 * Math.sqrt(r2));
        out[0] = y[2]!;
        out[1] = y[3]!;
        out[2] = -x * inv3;
        out[3] = -yy * inv3;
      },
    },
    t0: 0,
    y0: Float64Array.of(1 - e, 0, 0, Math.sqrt((1 + e) / (1 - e))),
    exact(t, out) {
      const E = solveKepler(t, e), cosE = Math.cos(E), sinE = Math.sin(E), dE = 1 / (1 - e * cosE);
      out[0] = cosE - e;
      out[1] = b * sinE;
      out[2] = -sinE * dE;
      out[3] = b * cosE * dE;
    },
    period: 2 * Math.PI,
  };
}

/**
 * Solve E − e·sin E = M by Newton's method. Reduces M to [0, π] (using
 * periodicity and oddness), where starting from E = M (e < 0.8) or E = π
 * converges for all 0 ≤ e < 1.
 */
export function solveKepler(M: number, e: number): number {
  const turns = Math.round(M / (2 * Math.PI));
  const m = M - 2 * Math.PI * turns; // in [−π, π]
  const sign = m < 0 ? -1 : 1;
  const ma = Math.abs(m);
  let E = e < 0.8 ? ma : Math.PI;
  for (let i = 0; i < 100; i++) {
    const dE = (E - e * Math.sin(E) - ma) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) <= 4e-16) break;
  }
  return sign * E + 2 * Math.PI * turns;
}

/**
 * Arenstorf orbit: restricted three-body problem in the rotating frame, from
 * Hairer–Nørsett–Wanner I, §II.0. y = [y1, y2, y1′, y2′]. Periodic with the
 * period below; starts and ends close to the Moon (distance ≈ 6e-3).
 * Checked 2026-10-30: closes to ~1e-9 with 4·10⁶ fixed RK4 steps.
 */
export function arenstorf(): OdeProblem {
  const mu = 0.012277471, mup = 1 - mu;
  return {
    name: "Arenstorf orbit",
    system: {
      dimension: 4,
      rhs(_t, y, out) {
        const y1 = y[0]!, y2 = y[1]!, v1 = y[2]!, v2 = y[3]!;
        const a2 = (y1 + mu) * (y1 + mu) + y2 * y2, D1 = a2 * Math.sqrt(a2);
        const b2 = (y1 - mup) * (y1 - mup) + y2 * y2, D2 = b2 * Math.sqrt(b2);
        out[0] = v1;
        out[1] = v2;
        out[2] = y1 + 2 * v2 - mup * (y1 + mu) / D1 - mu * (y1 - mup) / D2;
        out[3] = y2 - 2 * v1 - mup * y2 / D1 - mu * y2 / D2;
      },
    },
    t0: 0,
    y0: Float64Array.of(0.994, 0, 0, -2.00158510637908252240537862224),
    period: 17.0652165601579625588917206249,
  };
}

/**
 * Figure-eight choreography, equal masses, G = 1, period 2π.
 * y = [x0, y0, x1, y1, x2, y2 | vx0, vy0, …]. Initial condition from
 * Chenciner–Féjoz–Montgomery, "Rotating eights" §4.4 (bodies 0, 1 at ±q,
 * body 2 at the origin). Closes to ~2e-13 (see docs/plans/literature.md §5).
 * A test-only N-body right-hand side until the model module exists.
 */
export function figureEight(): OdeProblem {
  const qx = 0.965631465375792, qy = 0.241991664955778;
  const vx = -0.934516204162903, vy = 0.866687230530148;
  return {
    name: "figure-eight",
    system: {
      dimension: 12,
      rhs(_t, y, out) {
        for (let k = 0; k < 6; k++) { out[k] = y[6 + k]!; out[6 + k] = 0; }
        for (let i = 0; i < 3; i++) {
          for (let j = i + 1; j < 3; j++) {
            const dx = y[2 * j]! - y[2 * i]!, dy = y[2 * j + 1]! - y[2 * i + 1]!;
            const r2 = dx * dx + dy * dy, inv3 = 1 / (r2 * Math.sqrt(r2));
            out[6 + 2 * i] = out[6 + 2 * i]! + dx * inv3;
            out[6 + 2 * i + 1] = out[6 + 2 * i + 1]! + dy * inv3;
            out[6 + 2 * j] = out[6 + 2 * j]! - dx * inv3;
            out[6 + 2 * j + 1] = out[6 + 2 * j + 1]! - dy * inv3;
          }
        }
      },
    },
    t0: 0,
    y0: Float64Array.of(qx, qy, -qx, -qy, 0, 0, -vx / 2, -vy / 2, -vx / 2, -vy / 2, vx, vy),
    period: 2 * Math.PI,
  };
}

/** y′ = y², y(0) = 1: blows up at t = 1. For testing failure paths. */
export function blowUp(): OdeProblem {
  return {
    name: "blow-up y′ = y²",
    system: { dimension: 1, rhs(_t, y, out) { out[0] = y[0]! * y[0]!; } },
    t0: 0,
    y0: Float64Array.of(1),
    exact(t, out) { out[0] = 1 / (1 - t); },
  };
}
