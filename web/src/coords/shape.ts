// Shape sphere of the planar three-body problem (Montgomery's conventions).
// Formulas, checks, and sources: docs/plans/shape-sphere.md.
//
// Positions are body-major [x1, y1, x2, y2, x3, y3] (bodies 1, 2, 3 of the
// papers are indices 0, 1, 2). Shapes are unit vectors s ∈ S² ⊂ R³:
//   s3 ∝ signed area, so the equator s3 = 0 is the set of collinear shapes
//   (syzygies) and s3 > 0 holds the counterclockwise triangles 1 → 2 → 3.

export type Vec3 = [number, number, number];

export interface SpecialPoints {
  /** Binary collisions; `pair` uses 0-based body indices. */
  readonly collisions: readonly { readonly pair: readonly [number, number]; readonly s: Vec3 }[];
  /** Euler (collinear) central configurations; `middle` is the body between the other two. */
  readonly euler: readonly { readonly middle: number; readonly s: Vec3 }[];
  /** Lagrange (equilateral) central configurations, counterclockwise (+1) and clockwise (−1). */
  readonly lagrange: readonly { readonly orientation: 1 | -1; readonly s: Vec3 }[];
}

export class ThreeBodyShape {
  readonly masses: readonly [number, number, number];
  readonly totalMass: number;
  private readonly mu1: number;      // m1 m2 / (m1 + m2)
  private readonly mu2: number;      // m3 (m1 + m2) / M
  private readonly areaFactor: number; // w3 = areaFactor · Δ
  private readonly scratch = new Float64Array(6);

  constructor(masses: readonly number[]) {
    if (masses.length !== 3 || !masses.every((m) => m > 0 && Number.isFinite(m))) {
      throw new RangeError("ThreeBodyShape needs three finite positive masses");
    }
    const [m1, m2, m3] = masses as [number, number, number];
    this.masses = [m1, m2, m3];
    this.totalMass = m1 + m2 + m3;
    this.mu1 = (m1 * m2) / (m1 + m2);
    this.mu2 = (m3 * (m1 + m2)) / this.totalMass;
    this.areaFactor = 2 * Math.sqrt((m1 * m2 * m3) / this.totalMass);
  }

  /**
   * Hopf vector w ∈ R³ of a configuration into out; returns I (moment of
   * inertia about the center of mass). |w| = I/2. Translation invariant.
   */
  hopf(q: Float64Array, out: Float64Array | Vec3): number {
    const [m1, m2] = this.masses;
    const cx = (m1 * q[0]! + m2 * q[2]!) / (m1 + m2), cy = (m1 * q[1]! + m2 * q[3]!) / (m1 + m2);
    const a1 = Math.sqrt(this.mu1), a2 = Math.sqrt(this.mu2);
    const z1x = a1 * (q[0]! - q[2]!), z1y = a1 * (q[1]! - q[3]!);   // Z1 = √μ1 (q1 − q2)
    const z2x = a2 * (q[4]! - cx), z2y = a2 * (q[5]! - cy);         // Z2 = √μ2 (q3 − c12)
    const n1 = z1x * z1x + z1y * z1y, n2 = z2x * z2x + z2y * z2y;
    out[0] = 0.5 * (n1 - n2);
    out[1] = z1x * z2x + z1y * z2y;    // Re(Z1 conj Z2)
    out[2] = z1y * z2x - z1x * z2y;    // Im(Z1 conj Z2)
    return n1 + n2;
  }

  /** Unit shape vector s of a configuration into out; returns I. */
  shape(q: Float64Array, out: Float64Array | Vec3): number {
    const I = this.hopf(q, out), len = Math.hypot(out[0]!, out[1]!, out[2]!);
    out[0] = out[0]! / len; out[1] = out[1]! / len; out[2] = out[2]! / len;
    return I;
  }

  /** Signed area Δ = ½ (q2 − q1) ∧ (q3 − q1); positive for counterclockwise 1 → 2 → 3. */
  signedArea(q: Float64Array): number {
    return 0.5 * ((q[2]! - q[0]!) * (q[5]! - q[1]!) - (q[3]! - q[1]!) * (q[4]! - q[0]!));
  }

  /** w3 = areaFactor · Δ. */
  get areaToW3(): number { return this.areaFactor; }

  /**
   * A configuration with shape s (unit vector) and moment of inertia I, center
   * of mass at 0, rotated so that Z1 = √μ1 (q1 − q2) is real and positive.
   *
   * |Z1|² = ½ I (1 + s1) and |Z2|² = ½ I (1 − s1), with Z1 conj(Z2) = ½ I (s2 + i s3). Near the
   * collision of bodies 1 and 2 (s1 → −1, Z1 → 0) the sum 1 + s1 cancels: a double s1 holds it only to
   * 1e-16, and the shape is really in s2 and s3. So on that side 1 + s1 is taken as
   * (s2² + s3²)/(1 − s1), which is the same number for a unit vector and has no cancellation.
   */
  configuration(s: ArrayLike<number>, I: number, out: Float64Array): void {
    const [m1, m2, m3] = this.masses, M = this.totalMass;
    const len = Math.hypot(s[0]!, s[1]!, s[2]!), s1 = s[0]! / len, s2 = s[1]! / len, s3 = s[2]! / len;
    const half = I / 2;
    let z1 = 0, z2x: number, z2y: number;
    if (s1 >= 0) {
      z1 = Math.sqrt(half * (1 + s1));     // Z1 real, positive
      z2x = (half * s2) / z1;              // Z2 = |w| (s2 − i s3) / Z1
      z2y = -(half * s3) / z1;
    } else {
      const rho = Math.hypot(s2, s3), size2 = Math.sqrt(half * (1 - s1)); // |Z2|
      if (rho > 0) {
        z1 = Math.sqrt(half / (1 - s1)) * rho;
        z2x = (size2 * s2) / rho;          // Z2 = |Z2| (s2 − i s3) / |(s2, s3)|
        z2y = -(size2 * s3) / rho;
      } else {                             // binary collision of bodies 1, 2
        z2x = size2;
        z2y = 0;
      }
    }
    const a1 = Math.sqrt(this.mu1), a2 = Math.sqrt(this.mu2);
    const cx = (-m3 * z2x) / (M * a2), cy = (-m3 * z2y) / (M * a2);
    const dx = z1 / a1;                    // q1 − q2 (real)
    out[0] = cx + (m2 / (m1 + m2)) * dx; out[1] = cy;
    out[2] = cx - (m1 / (m1 + m2)) * dx; out[3] = cy;
    out[4] = ((m1 + m2) * z2x) / (M * a2);
    out[5] = ((m1 + m2) * z2y) / (M * a2);
  }

  /** Shape potential Û(s) = √I · U, i.e. U on the sphere I = 1 (Newtonian, G = 1). */
  shapePotential(s: ArrayLike<number>): number {
    const q = this.scratch;
    this.configuration(s, 1, q);
    const [m1, m2, m3] = this.masses;
    const r12 = Math.hypot(q[0]! - q[2]!, q[1]! - q[3]!);
    const r13 = Math.hypot(q[0]! - q[4]!, q[1]! - q[5]!);
    const r23 = Math.hypot(q[2]! - q[4]!, q[3]! - q[5]!);
    return (m1 * m2) / r12 + (m1 * m3) / r13 + (m2 * m3) / r23;
  }

  /** Collision, Euler, and Lagrange points, computed from configurations (any masses). */
  specialPoints(): SpecialPoints {
    const shapeOf = (q: number[]): Vec3 => { const s: Vec3 = [0, 0, 0]; this.shape(Float64Array.from(q), s); return s; };
    const onLine = (x: [number, number, number]) => shapeOf([x[0], 0, x[1], 0, x[2], 0]);
    const collisions = ([[0, 1], [1, 2], [0, 2]] as const).map((pair) => {
      const x: [number, number, number] = [1, 1, 1];
      x[pair[0]] = 0; x[pair[1]] = 0;
      return { pair, s: onLine(x) };
    });
    const euler = [0, 1, 2].map((middle) => ({ middle, s: onLine(this.eulerPositions(middle)) }));
    const h = Math.sqrt(3) / 2;
    const lagrange = ([1, -1] as const).map((orientation) => ({ orientation, s: shapeOf([0, 0, 1, 0, 0.5, orientation * h]) }));
    return { collisions, euler, lagrange };
  }

  /**
   * Positions on a line of the Euler central configuration with body `middle`
   * between the other two. The outer bodies are at 0 and 1; the middle body's
   * position t solves the collinearity of (x_i, a_i), found by bisection.
   */
  eulerPositions(middle: number): [number, number, number] {
    const [left, right] = [0, 1, 2].filter((k) => k !== middle) as [number, number];
    const m = this.masses;
    const accel = (x: number[], i: number) => {
      let a = 0;
      for (let j = 0; j < 3; j++) if (j !== i) a += (m[j]! * Math.sign(x[j]! - x[i]!)) / (x[j]! - x[i]!) ** 2;
      return a;
    };
    // For a central configuration a_i is an affine function of x_i.
    const F = (t: number) => {
      const x = [0, 0, 0]; x[left] = 0; x[middle] = t; x[right] = 1;
      const aL = accel(x, left), aM = accel(x, middle), aR = accel(x, right);
      return aM - (aL + (aR - aL) * t);
    };
    let lo = 1e-9, hi = 1 - 1e-9;
    for (let k = 0; k < 200 && hi - lo > 1e-16; k++) {
      const mid = 0.5 * (lo + hi);
      if (Math.sign(F(mid)) === Math.sign(F(lo))) lo = mid; else hi = mid;
    }
    const x: [number, number, number] = [0, 0, 0];
    x[left] = 0; x[middle] = 0.5 * (lo + hi); x[right] = 1;
    return x;
  }
}
