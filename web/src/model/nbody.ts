// The planar N-body system: masses and the force function U = Σ_{i<j} m_i m_j / r_ij^a.
// Conventions (docs/decisions/2026-10-30-conventions-and-objects.md):
//   K = ½ Σ m_i |q̇_i|²,  L = K + U,  H = K − U,  m_i q̈_i = ∂U/∂q_i,  G = 1.
// Layouts (docs/decisions/2026-10-30-raw-indexing.md): positions, velocities,
// forces are body-major [x0, y0, x1, y1, …] (length 2N). As an OdeSystem the
// state is [q | v] (length 4N): all positions, then all velocities.

import type { OdeSystem } from "../integrate/types.ts";

export interface NBodyOptions {
  /** Masses m_0 … m_{N−1}, all > 0. */
  readonly masses: readonly number[];
  /** Exponent a in U = Σ m_i m_j / r^a. Default 1 (Newton); a = 2 is the strong force. */
  readonly exponent?: number;
}

export class NBodySystem implements OdeSystem {
  /** Number of bodies N. */
  readonly bodies: number;
  readonly masses: Float64Array;
  /** Exponent a of the force function. */
  readonly exponent: number;
  /** Length of a position or velocity vector: 2N. */
  readonly configDimension: number;
  /** Length of the ODE state [q | v]: 4N. */
  readonly dimension: number;

  private readonly massProducts: Float64Array; // m_i m_j, row-major N×N
  private readonly threeNewton: boolean;       // N = 3 and a = 1: rhs() takes the unrolled rhs3()

  constructor(options: NBodyOptions) {
    const N = options.masses.length;
    if (N < 2) throw new RangeError(`need at least 2 bodies, got ${N}`);
    if (!options.masses.every((m) => m > 0 && Number.isFinite(m))) throw new RangeError("masses must be finite and > 0");
    const a = options.exponent ?? 1;
    if (!(a > 0 && Number.isFinite(a))) throw new RangeError(`exponent must be finite and > 0, got ${a}`);
    this.bodies = N;
    this.masses = Float64Array.from(options.masses);
    this.exponent = a;
    this.configDimension = 2 * N;
    this.dimension = 4 * N;
    this.threeNewton = N === 3 && a === 1;
    this.massProducts = new Float64Array(N * N);
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) this.massProducts[i * N + j] = this.masses[i]! * this.masses[j]!;
  }

  /** U(q) = Σ_{i<j} m_i m_j / r_ij^a. Reads q[0 .. 2N), so a whole state [q | v] will do. */
  forceFunction(q: Float64Array): number {
    return this.kernel(q, 0, null, 0, false);
  }

  /** ∂U/∂q into out: the force on each body. */
  forces(q: Float64Array, out: Float64Array): void {
    this.kernel(q, 0, out, 0, false);
  }

  /** U(q), with ∂U/∂q written into out, in one pass. */
  forceFunctionAndForces(q: Float64Array, out: Float64Array): number {
    return this.kernel(q, 0, out, 0, false);
  }

  /** q̈_i = (1/m_i) ∂U/∂q_i into out. */
  accelerations(q: Float64Array, out: Float64Array): void {
    this.kernel(q, 0, out, 0, true);
  }

  /** K = ½ Σ m_i |v_i|², with the velocities at v[offset ..] (offset 2N for a state [q | v]). */
  kineticEnergy(v: Float64Array, offset = 0): number {
    let K = 0;
    for (let i = 0; i < this.bodies; i++) {
      const vx = v[offset + 2 * i]!, vy = v[offset + 2 * i + 1]!;
      K += this.masses[i]! * (vx * vx + vy * vy);
    }
    return 0.5 * K;
  }

  /** H = K − U. */
  energy(q: Float64Array, v: Float64Array): number {
    return this.kineticEnergy(v) - this.forceFunction(q);
  }

  /**
   * Rescale a state [q | v] (length 4N) to have energy `energy`, using the
   * scaling symmetry: q → λq, v → λ^(−a/2) v (and t → λ^(1+a/2) t) maps
   * solutions to solutions and multiplies H by λ^(−a). So
   * λ = (H / energy)^(1/a), which needs H and `energy` of the same sign
   * (both negative for bound motion). Writes into out (may be y); returns λ.
   * Example: a brake state (v = 0) has H = −U, so for energy −1 (Newtonian)
   * the positions are multiplied by U.
   */
  scaleToEnergy(y: Float64Array, energy: number, out: Float64Array): number {
    const d = this.configDimension, H = this.energy(y.subarray(0, d), y.subarray(d));
    if (!(H / energy > 0 && Number.isFinite(H / energy))) {
      throw new RangeError(`scaleToEnergy: energy ${H} cannot be scaled to ${energy} (signs must match)`);
    }
    const lambda = (H / energy) ** (1 / this.exponent), vFactor = lambda ** (-this.exponent / 2);
    for (let k = 0; k < d; k++) { out[k] = lambda * y[k]!; out[d + k] = vFactor * y[d + k]!; }
    return lambda;
  }

  /** The closest pair of bodies (i < j) in configuration q and their distance. */
  closestPair(q: Float64Array): { i: number; j: number; distance: number } {
    let best = { i: 0, j: 1, distance: Infinity };
    for (let i = 0; i < this.bodies; i++) {
      for (let j = i + 1; j < this.bodies; j++) {
        const r = Math.hypot(q[2 * j]! - q[2 * i]!, q[2 * j + 1]! - q[2 * i + 1]!);
        if (r < best.distance) best = { i, j, distance: r };
      }
    }
    return best;
  }

  /** J = Σ m_i (x_i ẏ_i − y_i ẋ_i), about the origin. */
  angularMomentum(q: Float64Array, v: Float64Array): number {
    let J = 0;
    for (let i = 0; i < this.bodies; i++) {
      J += this.masses[i]! * (q[2 * i]! * v[2 * i + 1]! - q[2 * i + 1]! * v[2 * i]!);
    }
    return J;
  }

  /** I = Σ m_i |q_i|², about the origin (equal to Montgomery's I when the center of mass is at 0). */
  momentOfInertia(q: Float64Array): number {
    let I = 0;
    for (let i = 0; i < this.bodies; i++) {
      const x = q[2 * i]!, y = q[2 * i + 1]!;
      I += this.masses[i]! * (x * x + y * y);
    }
    return I;
  }

  /** Center of mass (Σ m_i q_i / M) into out[0..2). */
  centerOfMass(q: Float64Array, out: Float64Array): void {
    let M = 0, cx = 0, cy = 0;
    for (let i = 0; i < this.bodies; i++) {
      const m = this.masses[i]!;
      M += m; cx += m * q[2 * i]!; cy += m * q[2 * i + 1]!;
    }
    out[0] = cx / M;
    out[1] = cy / M;
  }

  /** Total momentum Σ m_i v_i into out[0..2). */
  linearMomentum(v: Float64Array, out: Float64Array): void {
    let px = 0, py = 0;
    for (let i = 0; i < this.bodies; i++) {
      const m = this.masses[i]!;
      px += m * v[2 * i]!; py += m * v[2 * i + 1]!;
    }
    out[0] = px;
    out[1] = py;
  }

  /**
   * Shift a state [q | v] (length 4N) into the center-of-mass frame: subtract the
   * center of mass from every position and the center-of-mass velocity from
   * every velocity. Writes into out (may be the same array as y).
   */
  toCenterOfMassFrame(y: Float64Array, out: Float64Array): void {
    const N = this.bodies, d = this.configDimension;
    let M = 0, cx = 0, cy = 0, ux = 0, uy = 0;
    for (let i = 0; i < N; i++) {
      const m = this.masses[i]!;
      M += m;
      cx += m * y[2 * i]!; cy += m * y[2 * i + 1]!;
      ux += m * y[d + 2 * i]!; uy += m * y[d + 2 * i + 1]!;
    }
    cx /= M; cy /= M; ux /= M; uy /= M;
    for (let i = 0; i < N; i++) {
      out[2 * i] = y[2 * i]! - cx; out[2 * i + 1] = y[2 * i + 1]! - cy;
      out[d + 2 * i] = y[d + 2 * i]! - ux; out[d + 2 * i + 1] = y[d + 2 * i + 1]! - uy;
    }
  }

  /**
   * Rotate a state [q | v] (length 4N) counterclockwise by `angle` about the
   * center of mass: positions about the center of mass, velocities about the
   * center-of-mass velocity. Writes into out (may be the same array as y).
   * A relative periodic orbit with rotation θ satisfies y(T) = rotate(y(0), θ).
   */
  rotateAboutCenterOfMass(y: Float64Array, angle: number, out: Float64Array): void {
    const N = this.bodies, d = this.configDimension, c = Math.cos(angle), s = Math.sin(angle);
    let M = 0, cx = 0, cy = 0, ux = 0, uy = 0;
    for (let i = 0; i < N; i++) {
      const m = this.masses[i]!;
      M += m;
      cx += m * y[2 * i]!; cy += m * y[2 * i + 1]!;
      ux += m * y[d + 2 * i]!; uy += m * y[d + 2 * i + 1]!;
    }
    cx /= M; cy /= M; ux /= M; uy /= M;
    for (let i = 0; i < N; i++) {
      const x = y[2 * i]! - cx, yy = y[2 * i + 1]! - cy, vx = y[d + 2 * i]! - ux, vy = y[d + 2 * i + 1]! - uy;
      out[2 * i] = cx + c * x - s * yy; out[2 * i + 1] = cy + s * x + c * yy;
      out[d + 2 * i] = ux + c * vx - s * vy; out[d + 2 * i + 1] = uy + s * vx + c * vy;
    }
  }

  /**
   * Newton's equations as a first-order system on the state [q | v]:
   * q̇ = v, v̇ = accelerations(q). All components are under error control.
   */
  rhs(_t: number, y: Float64Array, out: Float64Array): void {
    if (this.threeNewton) { this.rhs3(y, out); return; }
    const d = this.configDimension;
    for (let k = 0; k < d; k++) out[k] = y[d + k]!;
    this.kernel(y, 0, out, d, true);
  }

  /**
   * rhs() for three bodies and the Newtonian force: kernel() unrolled, the same operations in
   * the same order (pairs 0–1, 0–2, 1–2; each acceleration summed from 0), so the result is
   * bit-for-bit the same. It is the right-hand side the brake surveys spend their time in.
   */
  private rhs3(y: Float64Array, out: Float64Array): void {
    const mm = this.massProducts, m = this.masses;
    const x0 = y[0]!, y0 = y[1]!, x1 = y[2]!, y1 = y[3]!, x2 = y[4]!, y2 = y[5]!;
    out[0] = y[6]!; out[1] = y[7]!; out[2] = y[8]!; out[3] = y[9]!; out[4] = y[10]!; out[5] = y[11]!;
    let ax0 = 0, ay0 = 0, ax1 = 0, ay1 = 0, ax2 = 0, ay2 = 0;
    {
      const dx = x1 - x0, dy = y1 - y0, r2 = dx * dx + dy * dy, r = Math.sqrt(r2), coef = mm[1]! / r / r2;
      const ci = coef / m[0]!, cj = coef / m[1]!;
      ax0 = ax0 + ci * dx; ay0 = ay0 + ci * dy; ax1 = ax1 - cj * dx; ay1 = ay1 - cj * dy;
    }
    {
      const dx = x2 - x0, dy = y2 - y0, r2 = dx * dx + dy * dy, r = Math.sqrt(r2), coef = mm[2]! / r / r2;
      const ci = coef / m[0]!, cj = coef / m[2]!;
      ax0 = ax0 + ci * dx; ay0 = ay0 + ci * dy; ax2 = ax2 - cj * dx; ay2 = ay2 - cj * dy;
    }
    {
      const dx = x2 - x1, dy = y2 - y1, r2 = dx * dx + dy * dy, r = Math.sqrt(r2), coef = mm[5]! / r / r2;
      const ci = coef / m[1]!, cj = coef / m[2]!;
      ax1 = ax1 + ci * dx; ay1 = ay1 + ci * dy; ax2 = ax2 - cj * dx; ay2 = ay2 - cj * dy;
    }
    out[6] = ax0; out[7] = ay0; out[8] = ax1; out[9] = ay1; out[10] = ax2; out[11] = ay2;
  }

  /**
   * The one hot loop. Reads positions from q[qOff ..], writes forces (or
   * accelerations, if `perMass`) into out[outOff ..] when out is given, and
   * returns U. Offsets let rhs() work on [q | v] without subarrays.
   */
  private kernel(q: Float64Array, qOff: number, out: Float64Array | null, outOff: number, perMass: boolean): number {
    const N = this.bodies, a = this.exponent, mm = this.massProducts, newton = a === 1;
    if (out !== null) for (let k = 0; k < 2 * N; k++) out[outOff + k] = 0;
    let U = 0;
    for (let i = 0; i < N; i++) {
      const xi = q[qOff + 2 * i]!, yi = q[qOff + 2 * i + 1]!;
      for (let j = i + 1; j < N; j++) {
        const dx = q[qOff + 2 * j]! - xi, dy = q[qOff + 2 * j + 1]! - yi;
        const r2 = dx * dx + dy * dy;
        // U_ij = m_i m_j r^−a and the force on i is a m_i m_j r^−(a+2) (q_j − q_i).
        let pairU: number, coef: number;
        if (newton) {
          const r = Math.sqrt(r2);
          pairU = mm[i * N + j]! / r;
          coef = pairU / r2;
        } else {
          pairU = mm[i * N + j]! * Math.pow(r2, -0.5 * a);
          coef = (a * pairU) / r2;
        }
        U += pairU;
        if (out !== null) {
          const ci = perMass ? coef / this.masses[i]! : coef;
          const cj = perMass ? coef / this.masses[j]! : coef;
          out[outOff + 2 * i] = out[outOff + 2 * i]! + ci * dx;
          out[outOff + 2 * i + 1] = out[outOff + 2 * i + 1]! + ci * dy;
          out[outOff + 2 * j] = out[outOff + 2 * j]! - cj * dx;
          out[outOff + 2 * j + 1] = out[outOff + 2 * j + 1]! - cj * dy;
        }
      }
    }
    return U;
  }
}
