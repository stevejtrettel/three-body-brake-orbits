// The brake search's section (slop/prototypes/section/NOTES.md): masses 3, 4, 2, zero angular
// momentum, energy E = −M^{5/3}/2. Initial conditions at rest: A = 3 at (−½, 0), B = 4 at (½, 0),
// C = 2 at (x, y), scaled to the energy. The section is the maxima of the moment of inertia I.

import { freeFallStart } from "../ics/free-fall.ts";
import { EventLocator } from "../integrate/events.ts";
import type { Stepper } from "../integrate/types.ts";
import { NBodySystem } from "../model/nbody.ts";
import { LemaitreThreeBody } from "../regularize/lemaitre.ts";
import { PhysicalTimeStepper } from "../regularize/physical-time.ts";
import { RegularizedStepper } from "../regularize/switching.ts";

export const MASSES = [3, 4, 2];
export const ENERGY = -(9 ** (5 / 3)) / 2;
export const TAU0 = 1.77894476749354; // the periodic brake orbit's period (crossing times)
export const X0 = 0.07700356293284; //   the periodic brake orbit's initial condition
export const system = new NBodySystem({ masses: MASSES });

/** The same section for other masses [A, B, C] (C the middle body, started at (x, y)), at the energy
 *  −M^{5/3}/2 (M = A + B + C) that makes 3:4:2 the case above. One system per mass ratio, cached. */
const SYSTEMS = new Map<string, NBodySystem>([[MASSES.join(), system]]);
export function systemFor(masses: readonly number[]): NBodySystem {
  let s = SYSTEMS.get(masses.join());
  if (!s) { s = new NBodySystem({ masses: [...masses] }); SYSTEMS.set(masses.join(), s); }
  return s;
}
export const energyFor = (masses: readonly number[]) => -((masses[0]! + masses[1]! + masses[2]!) ** (5 / 3)) / 2;

/** Ivan Hristov's stable orbits (floquet/ivan-342.json): start, and crossings per period. */
export const IVAN = {
  H1: { x: 0.07730746661203507705, y: 0.01429022067121528296, crossings: 14 },
  H2: { x: 0.08554112710844177483, y: 0.00271129733943843144, crossings: 16 },
};

export type SectionPoint = [number, number, number, number]; // x′, y′, ẋ′, ẏ′

/** (x′, y′, ẋ′, ẏ′): the shape z = −½ + (q_C − q_A)/(q_B − q_A) and ż. At a rest, (x′, y′) is the start (x, y). */
export function shape(y: Float64Array): SectionPoint {
  const ux = y[2]! - y[0]!, uy = y[3]! - y[1]!, wx = y[4]! - y[0]!, wy = y[5]! - y[1]!;
  const dux = y[8]! - y[6]!, duy = y[9]! - y[7]!, dwx = y[10]! - y[6]!, dwy = y[11]! - y[7]!;
  const n = ux * ux + uy * uy;
  // w/u and d/dt (w/u) = (ẇ u − w u̇)/u², as complex numbers
  const zx = (wx * ux + wy * uy) / n, zy = (wy * ux - wx * uy) / n;
  const nx = dwx * ux - dwy * uy - (wx * dux - wy * duy), ny = dwx * uy + dwy * ux - (wx * duy + wy * dux);
  const u2x = ux * ux - uy * uy, u2y = 2 * ux * uy, m2 = u2x * u2x + u2y * u2y;
  return [-0.5 + zx, zy, (nx * u2x + ny * u2y) / m2, (ny * u2x - nx * u2y) / m2];
}

/** `escaper`: on an escape, the body farthest from the centre of mass when it fired (0 = A, 1 = B, 2 = C). */
export interface SectionRun { x: number; y: number; points: SectionPoint[]; stopped: "returns" | "time" | "integrator" | "escape"; seconds: number; escaper?: number }

/**
 * The integrator: "switching" = RegularizedStepper (Cartesian DOP853, Levi-Civita for the close pair
 * near a close pass; the default), or "lemaitre" = the global Lemaître regularization (all pairs at
 * once, one smooth system in a fictitious time).
 */
export type Integrator = "switching" | "lemaitre";
export function makeStepper(kind: Integrator, tol: number, masses: readonly number[] = MASSES): Stepper {
  const sys = systemFor(masses);
  return kind === "lemaitre"
    ? new PhysicalTimeStepper(sys, (energy) => new LemaitreThreeBody({ masses: [...masses], energy }), { rtol: tol, atol: tol })
    : new RegularizedStepper(sys, { rtol: tol, atol: tol });
}

/** The section points (maxima of I) of the rest start (x, y): the start itself, then up to `count` more. */
/** Options: `tol` (default 1e-12), `integrator` (default switching Levi-Civita), `masses` (default 3:4:2; see systemFor), and `onPoint`, which sees each section point as it is found (for drawing a torus as it grows). */
export function sectionRun(x: number, y: number, count: number, { tol = 1e-12, integrator = "switching", masses = MASSES, onPoint }: { tol?: number; integrator?: Integrator; masses?: readonly number[]; onPoint?: ((p: SectionPoint) => void) | undefined } = {}): SectionRun {
  const t0 = Date.now();
  const sys = systemFor(masses), st = makeStepper(integrator, tol, masses), m = sys.masses;
  // İ = 2 Σ m q·v; Ï = 4K − 2U (Lagrange–Jacobi).
  const Idot = (_: number, s: Float64Array) => { let d = 0; for (let i = 0; i < 3; i++) d += m[i]! * (s[2 * i]! * s[6 + 2 * i]! + s[2 * i + 1]! * s[6 + 2 * i + 1]!); return 2 * d; };
  const Iddot = (_: number, s: Float64Array) => 4 * sys.kineticEnergy(s, 6) - 2 * sys.forceFunction(s);
  const events = new EventLocator({ g: Idot, slope: Iddot }, 12);
  const y0 = freeFallStart(sys, x, y, energyFor(masses)).y0;
  const size0 = Math.hypot(y0[2]! - y0[0]!, y0[3]! - y0[1]!);
  st.reset(0, y0);
  events.begin(0, st.y);
  const out: SectionRun = { x, y, points: [shape(y0)], stopped: "returns", seconds: 0 };
  const tMax = 4 * count * TAU0;
  while (out.points.length <= count) {
    if (st.t >= tMax) { out.stopped = "time"; break; }
    if (st.step(tMax) !== "ok") { out.stopped = "integrator"; break; }
    const q = st.y, far = Math.max(Math.hypot(q[2]! - q[0]!, q[3]! - q[1]!), Math.hypot(q[4]! - q[0]!, q[5]! - q[1]!), Math.hypot(q[4]! - q[2]!, q[5]! - q[3]!));
    if (far > 20 * size0) {
      out.stopped = "escape";
      const M = m[0]! + m[1]! + m[2]!, cx = (m[0]! * q[0]! + m[1]! * q[2]! + m[2]! * q[4]!) / M, cy = (m[0]! * q[1]! + m[1]! * q[3]! + m[2]! * q[5]!) / M;
      const r = [0, 1, 2].map((i) => Math.hypot(q[2 * i]! - cx, q[2 * i + 1]! - cy));
      out.escaper = r.indexOf(Math.max(...r));
      break;
    }
    for (const c of events.scan(st)) if (c.direction === -1) { const p = shape(c.y); out.points.push(p); onPoint?.(p); }
  }
  out.seconds = (Date.now() - t0) / 1000;
  return out;
}

