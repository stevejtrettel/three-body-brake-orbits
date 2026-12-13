// Global regularization of the planar three-body problem: every binary collision
// at once, with no switching. Lemaître's map with Moeckel–Montgomery's time
// change, without rotation reduction or blow-up (so triple collision stays
// singular). Derivation: docs/plans/pullback-regularization.md.
//
// Downstairs (center-of-mass frame): A = X12 = q1 − q2 and B = X31 = q3 − q1
// (so X23 = −A − B), with momenta P = G (Ȧ, Ḃ). Here G is the 2×2 mass metric,
// K_kin = ½ Ȧᵀ G Ȧ, acting on the x and y parts alike. The energy is
// H = ½ P* G⁻¹ P − U.
//
// Upstairs: x = (x1, x2) ∈ ℂ², with
//   z12 = 2i x1x2,  z31 = x1² + x2²,  z23 = i(x1² − x2²),  X_ij = z_ij²,
// so r_ij = |z_ij|², and momenta ξ = (DΦ)* P (the cotangent lift of
// Φ: x ↦ (A, B)). On the energy level h,
//   K = τ (H − h),  τ = r12 r23 r31 / S³,  S = r12 + r23 + r31 = 2‖x‖⁴,
// and every 1/r cancels, leaving a polynomial over S³:
//   K = (T̃ − Ũ − h Π) / S³,
//   Π = r12 r23 r31,  Ũ = m1m2 r31 r23 + m3m1 r12 r23 + m2m3 r12 r31,
//   T̃ = (a r31 |c|² + 2b Re W + e r12 |d|²) / 32,  W = i z31 z̄12 c̄ d,
//   c = x̄2 ξ1 − x̄1 ξ2,  d = x̄1 ξ1 − x̄2 ξ2,  G⁻¹ = [[a, b], [b, e]].
// Hamilton's equations in the fictitious time s, with Wirtinger derivatives:
//   x′ = 2 ∂K/∂ξ̄,  ξ′ = −2 ∂K/∂x̄,  t′ = τ.
// Their solutions on K = 0 are Newton's, traced with dt = τ ds. A binary
// collision is a regular point; x = 0 (triple collision) is not.
//
// State [x1, x2, ξ1, ξ2, t] as reals:
//   [Re x1, Im x1, Re x2, Im x2, Re ξ1, Im ξ1, Re ξ2, Im ξ2, t]  (length 9).
// Cartesian states are [q | v] (length 12) in the center-of-mass frame.

import type { RegularizedSystem } from "./physical-time.ts";

/** A complex number [re, im]. */
type C = readonly [number, number];
const add = (a: C, b: C): C => [a[0] + b[0], a[1] + b[1]];
const sub = (a: C, b: C): C => [a[0] - b[0], a[1] - b[1]];
const mul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const scale = (s: number, a: C): C => [s * a[0], s * a[1]];
const conj = (a: C): C => [a[0], -a[1]];
const timesI = (a: C): C => [-a[1], a[0]];
const abs2 = (a: C): number => a[0] * a[0] + a[1] * a[1];
const NEG = (a: C): C => [-a[0], -a[1]];

/** The principal square root. */
function sqrtC(a: C): C {
  const r = Math.hypot(a[0], a[1]);
  if (r === 0) return [0, 0];
  // Without cancellation: the larger part from a sum, the other from Im a = 2·re·im.
  if (a[0] >= 0) {
    const re = Math.sqrt(0.5 * (r + a[0]));
    return [re, a[1] / (2 * re)];
  }
  const im = (a[1] < 0 ? -1 : 1) * Math.sqrt(0.5 * (r - a[0]));
  return [a[1] / (2 * im), im];
}

export interface LemaitreThreeBodyOptions {
  readonly masses: readonly number[];
  /** The total energy h = K − U of the motion, e.g. NBodySystem.energy at the start. */
  readonly energy: number;
}

export class LemaitreThreeBody implements RegularizedSystem {
  readonly dimension = 9;
  readonly timeIndex = 8;
  readonly masses: Float64Array;
  readonly energy: number;

  // G⁻¹ = [[a, b], [b, e]] in the coordinates (A, B), and G itself.
  private readonly a: number;
  private readonly b: number;
  private readonly e: number;
  private readonly G: readonly [number, number, number]; // [G_AA, G_AB, G_BB]

  constructor(options: LemaitreThreeBodyOptions) {
    const m = options.masses;
    if (m.length !== 3) throw new RangeError(`need 3 masses, got ${m.length}`);
    if (!m.every((x) => x > 0 && Number.isFinite(x))) throw new RangeError("masses must be finite and > 0");
    if (!Number.isFinite(options.energy)) throw new RangeError(`energy must be finite, got ${options.energy}`);
    this.masses = Float64Array.from(m);
    this.energy = options.energy;
    // Velocities of the bodies from (Ȧ, Ḃ): q̇_k = L_k0 Ȧ + L_k1 Ḃ (see bodies()).
    const [m1, m2, m3] = [m[0]!, m[1]!, m[2]!], M = m1 + m2 + m3;
    const L = [[m2 / M, -m3 / M], [-(m1 + m3) / M, -m3 / M], [m2 / M, (m1 + m2) / M]];
    let gAA = 0, gAB = 0, gBB = 0;
    for (let k = 0; k < 3; k++) {
      gAA += m[k]! * L[k]![0]! * L[k]![0]!;
      gAB += m[k]! * L[k]![0]! * L[k]![1]!;
      gBB += m[k]! * L[k]![1]! * L[k]![1]!;
    }
    this.G = [gAA, gAB, gBB];
    const det = gAA * gBB - gAB * gAB;
    this.a = gBB / det;
    this.b = -gAB / det;
    this.e = gAA / det;
  }

  rhs(_s: number, w: Float64Array, out: Float64Array): void {
    const g = this.gradient(w);
    // x′ = 2 ∂K/∂ξ̄,  ξ′ = −2 ∂K/∂x̄.
    out[0] = 2 * g.dXi1[0]; out[1] = 2 * g.dXi1[1];
    out[2] = 2 * g.dXi2[0]; out[3] = 2 * g.dXi2[1];
    out[4] = -2 * g.dX1[0]; out[5] = -2 * g.dX1[1];
    out[6] = -2 * g.dX2[0]; out[7] = -2 * g.dX2[1];
    out[8] = g.tau;
  }

  /** K(w): zero along exact solutions (it is τ (H − h)). A check on the integration. */
  constraint(w: Float64Array): number {
    return this.gradient(w).K;
  }

  /** dt/ds = τ = r12 r23 r31 / (r12 + r23 + r31)³ ≤ 1/27. */
  timeRate(w: Float64Array): number {
    return this.gradient(w).tau;
  }

  /**
   * The state w (length 9) over a Cartesian state y = [q | v] (length 12, in the
   * center-of-mass frame, no two bodies colliding) at time t. Any of the 16
   * lifts is valid; this takes principal square roots.
   */
  fromCartesian(y: Float64Array, t: number, out: Float64Array): void {
    const A: C = [y[0]! - y[2]!, y[1]! - y[3]!], B: C = [y[4]! - y[0]!, y[5]! - y[1]!];
    const dA: C = [y[6]! - y[8]!, y[7]! - y[9]!], dB: C = [y[10]! - y[6]!, y[11]! - y[7]!];
    // x1² = (z31 − i z23)/2, x2² = (z31 + i z23)/2, for any roots z31 = √B, z23 = √(−A − B).
    const z31 = sqrtC(B), z23 = sqrtC(NEG(add(A, B)));
    const x1 = sqrtC(scale(0.5, sub(z31, timesI(z23)))), x2 = sqrtC(scale(0.5, add(z31, timesI(z23))));
    // P = G (Ȧ, Ḃ), ξ = (DΦ)* P.
    const [gAA, gAB, gBB] = this.G;
    const PA = add(scale(gAA, dA), scale(gAB, dB)), PB = add(scale(gAB, dA), scale(gBB, dB));
    const D = jacobian(x1, x2);
    const xi1 = add(mul(conj(D[0][0]), PA), mul(conj(D[1][0]), PB));
    const xi2 = add(mul(conj(D[0][1]), PA), mul(conj(D[1][1]), PB));
    out[0] = x1[0]; out[1] = x1[1]; out[2] = x2[0]; out[3] = x2[1];
    out[4] = xi1[0]; out[5] = xi1[1]; out[6] = xi2[0]; out[7] = xi2[1];
    out[8] = t;
  }

  /**
   * The Cartesian state [q | v] (length 12, center-of-mass frame) of w into out.
   * Velocities are infinite at a binary collision. The time is w[8].
   */
  toCartesian(w: Float64Array, out: Float64Array): void {
    const x1: C = [w[0]!, w[1]!], x2: C = [w[2]!, w[3]!], xi1: C = [w[4]!, w[5]!], xi2: C = [w[6]!, w[7]!];
    const z12 = timesI(scale(2, mul(x1, x2))), z31 = add(mul(x1, x1), mul(x2, x2));
    const A = mul(z12, z12), B = mul(z31, z31);
    // P = ((DΦ)*)⁻¹ ξ: solve the 2×2 system (DΦ)* P = ξ by Cramer's rule.
    const D = jacobian(x1, x2);
    const h00 = conj(D[0][0]), h01 = conj(D[1][0]), h10 = conj(D[0][1]), h11 = conj(D[1][1]); // (DΦ)* entries
    const det = sub(mul(h00, h11), mul(h01, h10));
    const PA = div(sub(mul(xi1, h11), mul(h01, xi2)), det), PB = div(sub(mul(h00, xi2), mul(xi1, h10)), det);
    // (Ȧ, Ḃ) = G⁻¹ P.
    const dA = add(scale(this.a, PA), scale(this.b, PB)), dB = add(scale(this.b, PA), scale(this.e, PB));
    this.bodies(A, B, out, 0);
    this.bodies(dA, dB, out, 6);
  }

  // --- internals ------------------------------------------------------------------

  /** Body positions (or velocities) from (A, B), center of mass at 0, into out[off ..]. */
  private bodies(A: C, B: C, out: Float64Array, off: number): void {
    const [m1, m2, m3] = [this.masses[0]!, this.masses[1]!, this.masses[2]!], M = m1 + m2 + m3;
    // q1 = (m2 A − m3 B)/M, q2 = q1 − A, q3 = q1 + B.
    const q1 = scale(1 / M, sub(scale(m2, A), scale(m3, B))), q2 = sub(q1, A), q3 = add(q1, B);
    out[off] = q1[0]; out[off + 1] = q1[1];
    out[off + 2] = q2[0]; out[off + 3] = q2[1];
    out[off + 4] = q3[0]; out[off + 5] = q3[1];
  }

  /**
   * K and its Wirtinger derivatives ∂K/∂x̄_k, ∂K/∂ξ̄_k at w, and τ. With
   * F = T̃ − Ũ − hΠ and S³ = 8‖x‖¹²: K = F/S³, ∂K/∂x̄ = (∂F/∂x̄ − K ∂S³/∂x̄)/S³,
   * ∂K/∂ξ̄ = (∂F/∂ξ̄)/S³. For real F, ∂F/∂x̄ = conj(∂F/∂x).
   */
  private gradient(w: Float64Array): { K: number; tau: number; dX1: C; dX2: C; dXi1: C; dXi2: C } {
    const x1: C = [w[0]!, w[1]!], x2: C = [w[2]!, w[3]!], xi1: C = [w[4]!, w[5]!], xi2: C = [w[6]!, w[7]!];
    const [m1, m2, m3] = [this.masses[0]!, this.masses[1]!, this.masses[2]!], h = this.energy;
    const { a, b, e } = this;

    const z12 = timesI(scale(2, mul(x1, x2))), z31 = add(mul(x1, x1), mul(x2, x2)), z23 = timesI(sub(mul(x1, x1), mul(x2, x2)));
    const r12 = abs2(z12), r31 = abs2(z31), r23 = abs2(z23);
    // Holomorphic derivatives dz/dx_k, k = 1, 2.
    const dz12: [C, C] = [timesI(scale(2, x2)), timesI(scale(2, x1))];
    const dz31: [C, C] = [scale(2, x1), scale(2, x2)];
    const dz23: [C, C] = [timesI(scale(2, x1)), timesI(scale(-2, x2))];
    // ∂r/∂x̄_k = z · conj(dz/dx_k).
    const dr = (z: C, dz: [C, C]): [C, C] => [mul(z, conj(dz[0])), mul(z, conj(dz[1]))];
    const dr12 = dr(z12, dz12), dr31 = dr(z31, dz31), dr23 = dr(z23, dz23);

    const c = sub(mul(conj(x2), xi1), mul(conj(x1), xi2)), d = sub(mul(conj(x1), xi1), mul(conj(x2), xi2));
    const c2 = abs2(c), d2 = abs2(d);
    // ∂c/∂x̄_k, ∂d/∂x̄_k (c, d are antiholomorphic in x); ∂c̄/∂ξ̄_k, ∂d̄/∂ξ̄_k (holomorphic in x).
    const dc_dxb: [C, C] = [NEG(xi2), xi1], dd_dxb: [C, C] = [xi1, NEG(xi2)];
    const dcb_dxib: [C, C] = [x2, NEG(x1)], ddb_dxib: [C, C] = [x1, NEG(x2)];

    // W = i z31 z̄12 c̄ d, and T̃ = (a r31 |c|² + 2b Re W + e r12 |d|²)/32.
    const W = timesI(mul(mul(z31, conj(z12)), mul(conj(c), d)));
    const T = (a * r31 * c2 + 2 * b * W[0] + e * r12 * d2) / 32;
    const U = m1 * m2 * r31 * r23 + m3 * m1 * r12 * r23 + m2 * m3 * r12 * r31;
    const Pi = r12 * r23 * r31;
    const F = T - U - h * Pi;
    const n2 = abs2(x1) + abs2(x2), S3 = 8 * n2 ** 6;
    const K = F / S3;

    const dX: [C, C] = [[0, 0], [0, 0]], dXi: [C, C] = [[0, 0], [0, 0]];
    for (let k = 0; k < 2; k++) {
      // ∂T̃/∂x̄_k.
      const dT1 = add(scale(c2, dr31[k]!), scale(r31, mul(conj(c), dc_dxb[k]!))); //      ∂(r31 |c|²)
      const dT3 = add(scale(d2, dr12[k]!), scale(r12, mul(conj(d), dd_dxb[k]!))); //      ∂(r12 |d|²)
      // ∂Re W/∂x̄_k = ½ (∂W/∂x̄_k + conj(∂W/∂x_k)).
      const dcb_dx: C = k === 0 ? NEG(conj(xi2)) : conj(xi1); //                          ∂c̄/∂x_k
      const dW_dxb = timesI(mul(mul(z31, conj(c)), add(mul(conj(dz12[k]!), d), mul(conj(z12), dd_dxb[k]!))));
      const dW_dx = timesI(mul(mul(conj(z12), d), add(mul(dz31[k]!, conj(c)), mul(z31, dcb_dx))));
      const dReW = scale(0.5, add(dW_dxb, conj(dW_dx)));
      const dT = scale(1 / 32, add(add(scale(a, dT1), scale(2 * b, dReW)), scale(e, dT3)));
      // ∂Ũ/∂x̄_k and ∂Π/∂x̄_k by the product rule.
      const dU = add(add(
        scale(m1 * m2, add(scale(r23, dr31[k]!), scale(r31, dr23[k]!))),
        scale(m3 * m1, add(scale(r23, dr12[k]!), scale(r12, dr23[k]!)))),
        scale(m2 * m3, add(scale(r31, dr12[k]!), scale(r12, dr31[k]!))));
      const dPi = add(add(scale(r23 * r31, dr12[k]!), scale(r12 * r31, dr23[k]!)), scale(r12 * r23, dr31[k]!));
      const dF = sub(sub(dT, dU), scale(h, dPi));
      const xk = k === 0 ? x1 : x2;
      const dS3 = scale(48 * n2 ** 5, xk); //                                              ∂(8‖x‖¹²)/∂x̄_k
      dX[k] = scale(1 / S3, sub(dF, scale(K, dS3)));

      // ∂T̃/∂ξ̄_k (only T̃ depends on ξ).
      const dT1x = scale(r31, mul(c, dcb_dxib[k]!));
      const dT3x = scale(r12, mul(d, ddb_dxib[k]!));
      const dd_dxi: C = k === 0 ? conj(x1) : NEG(conj(x2)); //                           ∂d/∂ξ_k
      const dW_dxib = timesI(mul(mul(z31, conj(z12)), mul(d, dcb_dxib[k]!)));
      const dW_dxi = timesI(mul(mul(z31, conj(z12)), mul(conj(c), dd_dxi)));
      const dReWx = scale(0.5, add(dW_dxib, conj(dW_dxi)));
      dXi[k] = scale(1 / (32 * S3), add(add(scale(a, dT1x), scale(2 * b, dReWx)), scale(e, dT3x)));
    }
    return { K, tau: Pi / S3, dX1: dX[0], dX2: dX[1], dXi1: dXi[0], dXi2: dXi[1] };
  }
}

/** DΦ for Φ: x ↦ (A, B) = (z12², z31²): rows A, B; columns x1, x2. */
function jacobian(x1: C, x2: C): [[C, C], [C, C]] {
  const z12 = timesI(scale(2, mul(x1, x2))), z31 = add(mul(x1, x1), mul(x2, x2));
  // dA/dx_k = 2 z12 dz12/dx_k with dz12/dx = (2i x2, 2i x1); dB/dx_k = 2 z31 · 2x_k.
  return [
    [timesI(scale(4, mul(z12, x2))), timesI(scale(4, mul(z12, x1)))],
    [scale(4, mul(z31, x1)), scale(4, mul(z31, x2))],
  ];
}

function div(a: C, b: C): C {
  const d = abs2(b);
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
}
