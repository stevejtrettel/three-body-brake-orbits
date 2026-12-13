// Initial conditions as data, entered in the form a paper prints them.
// Each data file (data/ics/*.json) is an InitialConditionSet, usually one per
// paper; each entry has a `kind` that says how to turn it into the state [q | v]
// (docs/plans/plan.md). Numbers may be strings, so long published digits are
// kept verbatim; fractions like "1/3" are allowed.

import { NBodySystem } from "../model/nbody.ts";

type Num = number | string;

interface Common {
  readonly name: string;
  /** Masses for this entry, if they differ from the set's. */
  readonly masses?: readonly Num[];
  /** Period, if the source gives one (or a candidate period). */
  readonly period?: Num;
  /**
   * For a relative periodic orbit: the angle θ (radians, counterclockwise) with
   * y(T) = R(θ) y(0), rotating about the center of mass. Absent for orbits that
   * close in the inertial frame.
   */
  readonly rotation?: Num;
  /** Suggested run length when there is no period. */
  readonly duration?: Num;
  /** Fields computed by us rather than taken from the source, e.g. ["period", "rotation"]. */
  readonly computed?: readonly string[];
  readonly notes?: string;
}

export type InitialCondition = Common & (
  | { readonly kind: "cartesian"; readonly q: readonly Num[]; readonly v: readonly Num[] }
  /** All bodies on the x-axis with vertical velocities: q_i = (x_i, 0), v_i = (0, ẏ_i). */
  | { readonly kind: "collinear-vertical"; readonly x: readonly Num[]; readonly ydot: readonly Num[] }
  /** Šuvakov–Dmitrašinović: bodies at (−1,0), (1,0), (0,0); velocities v, v, −2v with v = (vx, vy). */
  | { readonly kind: "suvakov"; readonly vx: Num; readonly vy: Num }
  /** Li–Liao free fall (brake orbits): bodies at rest at (−1/2, 0), (1/2, 0), (x, y). */
  | { readonly kind: "free-fall"; readonly x: Num; readonly y: Num }
  /**
   * Simó's choreographies, c = [c1, c2, c3, c4, c5]: q = (−2c1, 0), (c1, c2), (c1, −c2);
   * v = (0, −2c4), (c3, c4), (−c3, c4). c5 is a third of the period (T = 3 c5).
   */
  | { readonly kind: "simo"; readonly c: readonly Num[] }
  /**
   * Li–Liao collinear form: q = (x1, 0), (1, 0), (0, 0);
   * v = (0, v1), (0, v2), (0, −(m1 v1 + m2 v2)/m3).
   */
  | { readonly kind: "li-collinear"; readonly x1: Num; readonly v1: Num; readonly v2: Num }
  /**
   * Janković–Dmitrašinović–Šuvakov (equal masses): Jacobi vectors ρ = (r1 − r2)/√2 = (a, 0),
   * λ = (r1 + r2 − 2 r3)/√6 = (1, 0), ρ̇ = (0, c), λ̇ = (0, d) with d = L − a c,
   * center of mass at rest at the origin.
   */
  | { readonly kind: "jacobi-collinear"; readonly L: Num; readonly a: Num; readonly c: Num }
);

export interface InitialConditionSet {
  readonly id: string;
  /** Shown as the paper's name in the demos. */
  readonly title: string;
  /** Full citation: authors, title, journal or arXiv id, table numbers. */
  readonly source: string;
  /** Links to the paper (arXiv when there is one) and to the data. */
  readonly links?: readonly { readonly label: string; readonly url: string }[];
  /** Default masses for the entries. */
  readonly masses: readonly Num[];
  readonly notes?: string;
  readonly orbits: readonly InitialCondition[];
}

const num = (x: Num, what: string): number => {
  let v: number;
  if (typeof x === "number") v = x;
  else {
    const s = x.replace(/\s+/g, ""), slash = s.indexOf("/");
    v = slash < 0 ? Number(s) : Number(s.slice(0, slash)) / Number(s.slice(slash + 1));
  }
  if (!Number.isFinite(v)) throw new RangeError(`${what}: not a number: ${String(x)}`);
  return v;
};

/** Masses and the state [q | v] (length 4N) of one entry of a set. */
export function initialState(set: InitialConditionSet, ic: InitialCondition): { masses: number[]; y0: Float64Array } {
  const masses = (ic.masses ?? set.masses).map((m, i) => num(m, `${set.id} / ${ic.name} mass ${i}`));
  const N = masses.length, y0 = new Float64Array(4 * N), where = `${set.id} / ${ic.name}`;
  const expect = (arr: readonly Num[], len: number, what: string) => {
    if (arr.length !== len) throw new RangeError(`${where}: ${what} has length ${arr.length}, expected ${len}`);
  };
  const threeBodies = (form: string) => {
    if (N !== 3) throw new RangeError(`${where}: the ${form} form is for three bodies`);
  };
  switch (ic.kind) {
    case "cartesian":
      expect(ic.q, 2 * N, "q"); expect(ic.v, 2 * N, "v");
      ic.q.forEach((x, k) => { y0[k] = num(x, `${where} q[${k}]`); });
      ic.v.forEach((x, k) => { y0[2 * N + k] = num(x, `${where} v[${k}]`); });
      break;
    case "collinear-vertical":
      expect(ic.x, N, "x"); expect(ic.ydot, N, "ydot");
      for (let i = 0; i < N; i++) {
        y0[2 * i] = num(ic.x[i]!, `${where} x[${i}]`);
        y0[2 * N + 2 * i + 1] = num(ic.ydot[i]!, `${where} ydot[${i}]`);
      }
      break;
    case "suvakov": {
      threeBodies("Šuvakov");
      const vx = num(ic.vx, `${where} vx`), vy = num(ic.vy, `${where} vy`);
      y0.set([-1, 0, 1, 0, 0, 0, vx, vy, vx, vy, -2 * vx, -2 * vy]);
      break;
    }
    case "free-fall":
      threeBodies("free-fall");
      y0.set([-0.5, 0, 0.5, 0, num(ic.x, `${where} x`), num(ic.y, `${where} y`)]); // velocities stay 0
      break;
    case "simo": {
      threeBodies("Simó");
      expect(ic.c, 5, "c");
      const [c1, c2, c3, c4] = ic.c.slice(0, 4).map((x, k) => num(x, `${where} c${k + 1}`)) as [number, number, number, number];
      y0.set([-2 * c1, 0, c1, c2, c1, -c2, 0, -2 * c4, c3, c4, -c3, c4]);
      break;
    }
    case "li-collinear": {
      threeBodies("Li–Liao collinear");
      const x1 = num(ic.x1, `${where} x1`), v1 = num(ic.v1, `${where} v1`), v2 = num(ic.v2, `${where} v2`);
      const [m1, m2, m3] = masses as [number, number, number];
      y0.set([x1, 0, 1, 0, 0, 0, 0, v1, 0, v2, 0, -(m1 * v1 + m2 * v2) / m3]);
      break;
    }
    case "jacobi-collinear": {
      threeBodies("Jacobi collinear");
      if (!masses.every((m) => m === masses[0])) throw new RangeError(`${where}: the Jacobi collinear form needs equal masses`);
      const L = num(ic.L, `${where} L`), a = num(ic.a, `${where} a`), c = num(ic.c, `${where} c`), d = L - a * c;
      const r2 = Math.SQRT2, r6 = Math.sqrt(6);
      y0.set([a / r2 + 1 / r6, 0, -a / r2 + 1 / r6, 0, -2 / r6, 0, 0, c / r2 + d / r6, 0, -c / r2 + d / r6, 0, -2 * d / r6]);
      break;
    }
  }
  return { masses, y0 };
}

/** Period, rotation and suggested duration of an entry, as numbers (each undefined if not known). */
export function runLength(ic: InitialCondition): { period?: number; rotation?: number; duration?: number } {
  const period = ic.period !== undefined ? num(ic.period, `${ic.name} period`)
    : ic.kind === "simo" && ic.c[4] !== undefined ? 3 * num(ic.c[4], `${ic.name} c5`) : undefined;
  return {
    ...(period !== undefined ? { period } : {}),
    ...(ic.rotation !== undefined ? { rotation: num(ic.rotation, `${ic.name} rotation`) } : {}),
    ...(ic.duration !== undefined ? { duration: num(ic.duration, `${ic.name} duration`) } : {}),
  };
}

/**
 * How an orbit closes up. "free fall" orbits are periodic with J = 0 too, but
 * start at rest (brake orbits), so they are listed on their own.
 */
export type OrbitType = "periodic, J = 0" | "free fall" | "periodic, J ≠ 0" | "relative periodic";
export const ORBIT_TYPES: readonly OrbitType[] = ["periodic, J = 0", "free fall", "periodic, J ≠ 0", "relative periodic"];

/**
 * The type of an entry, from its numbers: relative periodic if it has a nonzero
 * rotation (mod 2π); free fall if every velocity is zero in the center-of-mass
 * frame; otherwise by its angular momentum about the center of mass,
 * J = 0 meaning |J| ≤ 1e-6 · Σ m_i |q_i| |v_i|. The least accurate data
 * (Simó's, good to about 1e-6) gives the figure-eight |J| ≈ 5e-8 on this scale;
 * the smallest genuine J in our data is 9e-5 (Li, Li & Liao).
 */
export function orbitType(set: InitialConditionSet, ic: InitialCondition): OrbitType {
  const { rotation } = runLength(ic);
  if (rotation !== undefined) {
    const r = Math.abs(rotation - 2 * Math.PI * Math.round(rotation / (2 * Math.PI)));
    if (r > 1e-12) return "relative periodic";
  }
  const { masses, y0 } = initialState(set, ic);
  const sys = new NBodySystem({ masses }), y = new Float64Array(y0.length), d = sys.configDimension;
  sys.toCenterOfMassFrame(y0, y);
  if (y.subarray(d).every((v) => v === 0)) return "free fall";
  let scale = 0;
  for (let i = 0; i < sys.bodies; i++) scale += masses[i]! * Math.hypot(y[2 * i]!, y[2 * i + 1]!) * Math.hypot(y[d + 2 * i]!, y[d + 2 * i + 1]!);
  const J = sys.angularMomentum(y.subarray(0, d), y.subarray(d));
  return Math.abs(J) <= 1e-6 * scale ? "periodic, J = 0" : "periodic, J ≠ 0";
}
