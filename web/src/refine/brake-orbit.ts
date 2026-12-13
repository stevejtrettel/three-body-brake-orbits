// Periodic brake orbits of three bodies, found by Newton's method.
//
// A free-fall start (bodies at rest at (−1/2, 0), (1/2, 0), (x, y), scaled to a fixed
// energy, as in freeFallStart) that comes to rest again at a time τ > 0 is periodic: at
// rest, time reversal retraces the motion, so the orbit runs back to the start by 2τ and
// repeats. Its period is 2τ.
//
// At rest means no velocities. With angular momentum 0 (true for every start at rest),
// that is the same as: no distance r_ij changing. So we solve
//     G(x, y, τ) = (ṙ_AB, ṙ_AC, ṙ_BC) at time τ = 0,
// three equations in three unknowns, by Newton's method:
//   - G: integrate the start to τ (switching Levi-Civita by default, as the orbits may
//     pass very close to collisions) and read off ṙ_ij = (Δq·Δv)/r;
//   - ∂G/∂τ: r̈_ij at τ, from the accelerations there;
//   - ∂G/∂x, ∂G/∂y: central differences, integrating x ± h and y ± h.
// A collinear start (y = 0) stays collinear, and mirroring (y ↦ −y) leaves every r_ij
// alone, so ∂G/∂y = 0 there: the 3 × 3 system is singular. `collinear: true` keeps y = 0
// and solves for (x, τ) instead, in the least-squares sense (on a line the three ṙ_ij
// have only two independent combinations).
//
// G is measured in units of v = √(2|E|/M), a typical speed at energy E.

import { EventLocator } from "../integrate/events.ts";
import { Dop853 } from "../integrate/dop853.ts";
import type { Stepper } from "../integrate/types.ts";
import { freeFallStart } from "../ics/free-fall.ts";
import type { NBodySystem } from "../model/nbody.ts";
import { RegularizedStepper } from "../regularize/switching.ts";

/** A brake orbit: the start (x, y) and the time τ of the next rest (half the period). */
export interface BrakeOrbit {
  readonly x: number;
  readonly y: number;
  readonly tau: number;
}

export interface BrakeOptions {
  /** Energy of the start (< 0). Default −1. */
  readonly energy?: number;
  /** rtol = atol of the integrator. Default 1e-13. */
  readonly tolerance?: number;
  /** Integrate with switching Levi-Civita regularization. Default true. */
  readonly regularize?: boolean;
}

export interface BrakeNewtonOptions extends BrakeOptions {
  /** Keep y = 0 and solve for (x, τ) only. Default: true exactly when the guess has y = 0. */
  readonly collinear?: boolean;
  /** Finite-difference step in x and y. Default 1e-6. */
  readonly step?: number;
  /** Stop when |G| (max norm, in units of v) is below this. Default 1e-11. */
  readonly target?: number;
  readonly maxIterations?: number; // default 20
}

/** One Newton iterate: where it was, and |G| there. */
export interface BrakeIterate extends BrakeOrbit {
  readonly residual: number;
}

export interface BrakeNewtonResult extends BrakeIterate {
  readonly converged: boolean;
  /** Every iterate, the guess first. */
  readonly iterates: readonly BrakeIterate[];
}

const PAIRS = [[0, 1], [0, 2], [1, 2]] as const;

/** Integrates free-fall starts of one system at one energy. */
class BrakeIntegrator {
  readonly system: NBodySystem;
  readonly energy: number;
  /** The speed unit v = √(2|E|/M). */
  readonly speed: number;
  private readonly stepper: Stepper;

  constructor(system: NBodySystem, options: BrakeOptions) {
    if (system.bodies !== 3) throw new RangeError("brake orbits: three bodies");
    this.system = system;
    this.energy = options.energy ?? -1;
    const M = system.masses.reduce((a, b) => a + b, 0);
    this.speed = Math.sqrt((2 * -this.energy) / M);
    const tol = options.tolerance ?? 1e-13;
    this.stepper = options.regularize ?? true
      ? new RegularizedStepper(system, { rtol: tol, atol: tol })
      : new Dop853(system, { rtol: tol, atol: tol });
  }

  /** The state at time τ of the start (x, y). Throws if the integrator stops. */
  stateAt(x: number, y: number, tau: number): Float64Array {
    const st = this.stepper;
    st.reset(0, freeFallStart(this.system, x, y, this.energy).y0);
    while (st.t !== tau) {
      const status = st.step(tau);
      if (status !== "ok") throw new Error(`brake orbit (${x}, ${y}): integrator stopped at t = ${st.t} (${status})`);
    }
    return Float64Array.from(st.y);
  }

  /** (ṙ_AB, ṙ_AC, ṙ_BC) / v of a state; with `second`, also (r̈_AB, r̈_AC, r̈_BC) / v. */
  rates(s: Float64Array, out: Float64Array, second?: Float64Array): void {
    const a = second ? new Float64Array(6) : null;
    if (a) this.system.accelerations(s.subarray(0, 6), a);
    PAIRS.forEach(([i, j], k) => {
      const dx = s[2 * j]! - s[2 * i]!, dy = s[2 * j + 1]! - s[2 * i + 1]!;
      const wx = s[6 + 2 * j]! - s[6 + 2 * i]!, wy = s[6 + 2 * j + 1]! - s[6 + 2 * i + 1]!;
      const r = Math.hypot(dx, dy), dw = dx * wx + dy * wy;
      out[k] = dw / r / this.speed;
      if (a && second) {
        const ax = a[2 * j]! - a[2 * i]!, ay = a[2 * j + 1]! - a[2 * i + 1]!;
        second[k] = ((wx * wx + wy * wy + dx * ax + dy * ay) / r - (dw * dw) / (r * r * r)) / this.speed;
      }
    });
  }

  /** G(x, y, τ). */
  residual(x: number, y: number, tau: number): Float64Array {
    const g = new Float64Array(3);
    this.rates(this.stateAt(x, y, tau), g);
    return g;
  }
}

const maxAbs = (v: ArrayLike<number>) => { let m = 0; for (let k = 0; k < v.length; k++) m = Math.max(m, Math.abs(v[k]!)); return m; };

/** G(x, y, τ) = (ṙ_AB, ṙ_AC, ṙ_BC) / v at time τ of the free-fall start (x, y): zero at a brake orbit. */
export function brakeResidual(system: NBodySystem, orbit: BrakeOrbit, options: BrakeOptions = {}): Float64Array {
  return new BrakeIntegrator(system, options).residual(orbit.x, orbit.y, orbit.tau);
}

/**
 * Newton's method for a periodic brake orbit near `guess`. Each step solves J δ = −G
 * (least squares when collinear); if |G| does not go down, the step is halved (up to
 * 8 times) before giving up.
 */
export function refineBrakeOrbit(system: NBodySystem, guess: BrakeOrbit, options: BrakeNewtonOptions = {}): BrakeNewtonResult {
  const integ = new BrakeIntegrator(system, options);
  const collinear = options.collinear ?? guess.y === 0;
  const h = options.step ?? 1e-6, target = options.target ?? 1e-11, maxIterations = options.maxIterations ?? 20;

  let { x, y, tau } = guess;
  if (collinear) y = 0;
  let g = integ.residual(x, y, tau), res = maxAbs(g);
  const iterates: BrakeIterate[] = [{ x, y, tau, residual: res }];
  const done = (converged: boolean): BrakeNewtonResult => ({ x, y, tau, residual: res, converged, iterates });

  for (let it = 0; it < maxIterations && res > target; it++) {
    // Jacobian columns: ∂/∂x, (∂/∂y), ∂/∂τ.
    const gt = new Float64Array(3);
    integ.rates(integ.stateAt(x, y, tau), new Float64Array(3), gt);
    const gx = central(integ, x, y, tau, h, 0);
    const cols = collinear ? [gx, gt] : [gx, central(integ, x, y, tau, h, h), gt];
    const delta = solveLeastSquares(cols, Array.from(g, (v) => -v));

    // Take the step, halving it while |G| does not decrease.
    let lambda = 1, accepted = false;
    for (let halvings = 0; halvings <= 8; halvings++, lambda /= 2) {
      const nx = x + lambda * delta[0]!;
      const ny = collinear ? 0 : y + lambda * delta[1]!;
      const nt = tau + lambda * delta[collinear ? 1 : 2]!;
      if (!(nt > 0)) continue;
      let ng: Float64Array;
      try { ng = integ.residual(nx, ny, nt); } catch { continue; }
      const nres = maxAbs(ng);
      if (nres < res) { x = nx; y = ny; tau = nt; g = ng; res = nres; accepted = true; break; }
    }
    if (!accepted) return done(false);
    iterates.push({ x, y, tau, residual: res });
  }
  return done(res <= target);
}

/** ∂G/∂x (hy = 0) or ∂G/∂y (hy = h) by central differences with step h. */
function central(integ: BrakeIntegrator, x: number, y: number, tau: number, h: number, hy: number): Float64Array {
  const hx = hy === 0 ? h : 0;
  const up = integ.residual(x + hx, y + hy, tau), down = integ.residual(x - hx, y - hy, tau);
  return up.map((v, k) => (v - down[k]!) / (2 * h));
}

/**
 * Least-squares solution of A δ = b, A given by its columns (each of length m ≥ number
 * of columns), by Householder QR. For a square nonsingular A, the exact solution.
 */
export function solveLeastSquares(columns: readonly ArrayLike<number>[], b: readonly number[]): number[] {
  const n = columns.length, m = b.length;
  const A = columns.map((c) => Array.from(c)), r = b.slice();
  for (let k = 0; k < n; k++) {
    // Householder reflection zeroing column k below the diagonal.
    let norm = 0;
    for (let i = k; i < m; i++) norm += A[k]![i]! ** 2;
    norm = Math.sqrt(norm);
    if (norm === 0) throw new RangeError("solveLeastSquares: singular matrix");
    const alpha = A[k]![k]! > 0 ? -norm : norm;
    const v = new Array<number>(m).fill(0);
    for (let i = k; i < m; i++) v[i] = A[k]![i]!;
    v[k]! -= alpha;
    const vv = v.reduce((s, vi) => s + vi * vi, 0);
    if (vv === 0) continue;
    const reflect = (col: number[]) => {
      let d = 0;
      for (let i = k; i < m; i++) d += v[i]! * col[i]!;
      for (let i = k; i < m; i++) col[i]! -= (2 * d * v[i]!) / vv;
    };
    for (let j = k; j < n; j++) reflect(A[j]!);
    reflect(r);
  }
  // Back substitution with the upper-triangular R.
  const x = new Array<number>(n).fill(0);
  for (let k = n - 1; k >= 0; k--) {
    let s = r[k]!;
    for (let j = k + 1; j < n; j++) s -= A[j]![k]! * x[j]!;
    x[k] = s / A[k]![k]!;
  }
  return x;
}

/** A moment when the system is at its largest (İ = 0, I at a maximum), and how close to rest it is there. */
export interface RestReturn {
  readonly t: number;
  /** Kinetic energy / |E|: 0 exactly at rest. */
  readonly kinetic: number;
  /** |G| = max |ṙ_ij| / v there. */
  readonly residual: number;
}

/**
 * The maxima of the moment of inertia I up to time tMax, for the free-fall start (x, y).
 * Every rest is one (there İ = 0 and Ï = −2U < 0), so near-rests show up here as maxima
 * with small kinetic energy: guesses for brake orbits. Stops early if the integrator does.
 */
export function restReturns(system: NBodySystem, x: number, y: number, tMax: number, options: BrakeOptions = {}): RestReturn[] {
  const integ = new BrakeIntegrator(system, options), sys = system, m = sys.masses;
  const tol = { rtol: options.tolerance ?? 1e-12, atol: options.tolerance ?? 1e-12 };
  const stepper: Stepper = options.regularize ?? true ? new RegularizedStepper(sys, tol) : new Dop853(sys, tol);
  const v = new Float64Array(6);
  // İ = 2 Σ m q·v; Ï = 4K − 2aU (Lagrange–Jacobi; a = 1 for Newton).
  const Idot = (_: number, s: Float64Array) => { let d = 0; for (let i = 0; i < 3; i++) d += m[i]! * (s[2 * i]! * s[6 + 2 * i]! + s[2 * i + 1]! * s[6 + 2 * i + 1]!); return 2 * d; };
  const Iddot = (_: number, s: Float64Array) => 4 * sys.kineticEnergy(s.subarray(6)) - 2 * sys.exponent * sys.forceFunction(s.subarray(0, 6));
  const events = new EventLocator({ g: Idot, slope: Iddot }, 12);
  stepper.reset(0, freeFallStart(sys, x, y, integ.energy).y0);
  events.begin(0, stepper.y);
  const out: RestReturn[] = [];
  while (stepper.t < tMax) {
    if (stepper.step(tMax) !== "ok") break;
    for (const c of events.scan(stepper)) {
      if (c.direction !== -1) continue; // İ from + to −: a maximum of I
      v.set(c.y.subarray(6));
      const g = new Float64Array(3);
      integ.rates(c.y, g);
      out.push({ t: c.t, kinetic: sys.kineticEnergy(v) / -integ.energy, residual: maxAbs(g) });
    }
  }
  return out;
}
