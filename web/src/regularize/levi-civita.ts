// Levi-Civita regularization of the planar Kepler problem
//   q̈ = −μ q / |q|³,   h = ½|q̇|² − μ/|q|  (constant),
// e.g. the relative motion q = q2 − q1 of two bodies, with μ = m1 + m2 (G = 1)
// and h the energy per unit reduced mass.
//
// Two changes of variables:
//   time:   dt = |q| ds   (Sundman; s is fictitious time, ′ = d/ds)
//   space:  q = z²        (z ∈ ℂ, so |q| = |z|²)
// On the energy level h they turn Kepler into a linear oscillator
//   z″ = (h/2) z,   on the level 2|z′|² − h|z|² = μ,
// and physical time comes back from t′ = |z|². A collision q = 0 is z passing
// through 0, where nothing is singular; ±z give the same q, so the collision
// orbit returns the way it came (an elastic bounce).
//
// Velocities: q̇ = q′/|q| = 2 z z′/|z|², so z′ = ½ q̇ z̄.

import type { OdeSystem } from "../integrate/types.ts";

/**
 * [z, z′] (into out[0..4)) over the physical state (q, q̇), taking z = √q on the
 * principal branch. q must be nonzero (at a collision q̇ is infinite and z′ is
 * determined only as a limit).
 */
export function toLeviCivita(q: Float64Array, v: Float64Array, out: Float64Array): void {
  const qx = q[0]!, qy = q[1]!, r = Math.hypot(qx, qy);
  if (!(r > 0)) throw new RangeError("toLeviCivita: q = 0 (collision)");
  // √q without cancellation: take the larger of x, y from a sum, the other from qy = 2xy.
  let x: number, y: number;
  if (qx >= 0) {
    x = Math.sqrt(0.5 * (r + qx));
    y = qy / (2 * x);
  } else {
    y = (qy < 0 ? -1 : 1) * Math.sqrt(0.5 * (r - qx));
    x = qy / (2 * y);
  }
  // z′ = ½ q̇ z̄.
  const vx = v[0]!, vy = v[1]!;
  out[0] = x;
  out[1] = y;
  out[2] = 0.5 * (vx * x + vy * y);
  out[3] = 0.5 * (vy * x - vx * y);
}

/** The physical state from [z, z′] = w[0..4): q = z² into q, q̇ = 2 z z′/|z|² into v (infinite at z = 0). */
export function fromLeviCivita(w: Float64Array, q: Float64Array, v: Float64Array): void {
  const x = w[0]!, y = w[1]!, dx = w[2]!, dy = w[3]!, r = x * x + y * y;
  q[0] = x * x - y * y;
  q[1] = 2 * x * y;
  v[0] = (2 * (x * dx - y * dy)) / r;
  v[1] = (2 * (x * dy + y * dx)) / r;
}

/** h = ½|q̇|² − μ/|q|, the Kepler energy (per unit reduced mass) of (q, q̇). */
export function keplerEnergy(mu: number, q: Float64Array, v: Float64Array): number {
  return 0.5 * (v[0]! * v[0]! + v[1]! * v[1]!) - mu / Math.hypot(q[0]!, q[1]!);
}

export interface RegularizedKeplerOptions {
  /** Gravitational parameter μ > 0 (m1 + m2 for two bodies, G = 1). */
  readonly mu: number;
  /** The energy level h = ½|q̇|² − μ/|q| of the orbits to be integrated. */
  readonly energy: number;
}

/**
 * Kepler on the energy level h, regularized: z″ = (h/2) z, t′ = |z|², in
 * fictitious time s, on the state [z, z′, t] = [x, y, x′, y′, t] (length 5).
 * Start it from toLeviCivita(q, q̇) with t appended, and h = keplerEnergy(μ, q, q̇).
 */
export class RegularizedKepler implements OdeSystem {
  readonly dimension = 5;
  readonly mu: number;
  readonly energy: number;

  constructor(options: RegularizedKeplerOptions) {
    if (!(options.mu > 0 && Number.isFinite(options.mu))) throw new RangeError(`mu must be finite and > 0, got ${options.mu}`);
    if (!Number.isFinite(options.energy)) throw new RangeError(`energy must be finite, got ${options.energy}`);
    this.mu = options.mu;
    this.energy = options.energy;
  }

  rhs(_s: number, y: Float64Array, out: Float64Array): void {
    const x = y[0]!, yy = y[1]!, k = 0.5 * this.energy;
    out[0] = y[2]!;
    out[1] = y[3]!;
    out[2] = k * x;
    out[3] = k * yy;
    out[4] = x * x + yy * yy;
  }

  /** 2|z′|² − h|z|² − μ: zero on the energy level h. A check on the integration. */
  constraint(y: Float64Array): number {
    const x = y[0]!, yy = y[1]!, dx = y[2]!, dy = y[3]!;
    return 2 * (dx * dx + dy * dy) - this.energy * (x * x + yy * yy) - this.mu;
  }
}
