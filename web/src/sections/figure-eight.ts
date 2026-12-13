// The figure eight's section, Simó's way (slop/prototypes/eight-section/NOTES.md): equal masses 1/3 (total 1), G = 1, h = −1/2,
// c = 0. Simó's bodies m1, m2, m3 are our indices 0, 1, 2.
//
// Section 𝒞: passages through collinear configurations (both directions). A point of 𝒞 is
// (ẋ2, ẏ2, ẋ3, ẏ3) in the frame where the bodies lie on the x-axis with m1 left of m2; the
// positions follow from h, c and the center of mass. The eight passes 𝒞 six times per period,
// so the Poincaré map is the sixth return.
//
// Starts: Simó's 2D subsection 𝒞₂, v1 = v2 = −½ v3, labelled by v3 = (ẋ3, ẏ3). (His text prints
// ẏ2 = ½ẏ3, but E and his fig. 5 have ẏ2 = −½ẏ3.) Then c = 0 forces the Euler configuration:
// m3 at the origin, m1, m2 at ∓a, with a from the energy.

import { signedArea, signedAreaRate } from "../coords/syzygy.ts";
import { EventLocator } from "../integrate/events.ts";
import { NBodySystem } from "../model/nbody.ts";
import { RegularizedStepper } from "../regularize/switching.ts";

export const MASSES = [1 / 3, 1 / 3, 1 / 3];
export const ENERGY = -0.5;
export const system = new NBodySystem({ masses: MASSES });

/** Simó's orbits (v3 on 𝒞₂, period). E is the eight; H3 is the hyperbolic–elliptic orbit on 𝒞₂. */
export const SIMO = {
  E: { x: 0.74944219107779222899, y: 1.15017898575022750240, period: 1.67611892375927 },
  H3: { x: 0.731439355699436, y: 1.155504509033398, period: 1.676119195947797 },
};
/** His fig. 4 sample points (number of map iterates he used). */
export const SIMO_DATA = [
  { x: 0.74, y: 1.1525, iterates: 10000 }, { x: 0.7325, y: 1.155, iterates: 10000 }, { x: 0.78, y: 1.18, iterates: 20000 },
  { x: 0.8, y: 1.17, iterates: 10000 }, { x: 0.9, y: 1.28, iterates: 30000 },
];
export const PASSAGES_PER_MAP = 6;

/** The state at the 𝒞₂ point v3 = (vx, vy): Euler configuration, v1 = v2 = −½ v3, energy h. */
export function startState(vx: number, vy: number): Float64Array {
  const K = (vx * vx + vy * vy) / 4; // ½ · ⅓ · (¼ + ¼ + 1)|v3|²
  const a = 5 / (18 * (K - ENERGY)); //  U = ⅑ (1/a + 1/a + 1/2a) = K − h
  return Float64Array.from([-a, 0, a, 0, 0, 0, -vx / 2, -vy / 2, -vx / 2, -vy / 2, vx, vy]);
}

export type SectionPoint = [number, number, number, number]; // ẋ2, ẏ2, ẋ3, ẏ3

/** The 𝒞 coordinates of a collinear state: rotate the line to the x-axis with m1 left of m2. */
export function sectionCoords(y: Float64Array): SectionPoint {
  const dx = y[2]! - y[0]!, dy = y[3]! - y[1]!, r = Math.hypot(dx, dy), c = dx / r, s = dy / r;
  const rot = (vx: number, vy: number) => [c * vx + s * vy, -s * vx + c * vy];
  const [a, b] = rot(y[8]!, y[9]!), [p, q] = rot(y[10]!, y[11]!);
  return [a!, b!, p!, q!];
}

export interface SectionRun {
  x: number; y: number;
  points: SectionPoint[]; // the start, then every 6th passage (the Poincaré map)
  passages: number;
  stopped: "returns" | "time" | "integrator" | "escape" | "collision";
  closest: number; // smallest pair distance seen
  seconds: number;
}

/**
 * Iterate the start v3 = (x, y) for up to `passages` passages through 𝒞. Simó's stops: a pair
 * closer than 1e-6 ("collision"), or a pair farther than 10 ("escape"). Options: `tol` (default 1e-12) and `onPoint`, which sees
 * each map point as it is found.
 */
export function sectionRun(x: number, y: number, passages: number, { tol = 1e-12, onPoint }: { tol?: number; onPoint?: ((p: SectionPoint) => void) | undefined } = {}): SectionRun {
  const t0 = Date.now();
  const st = new RegularizedStepper(system, { rtol: tol, atol: tol });
  const events = new EventLocator({ g: (_, s) => signedArea(s), slope: (_, s) => signedAreaRate(s) }, 12);
  const y0 = startState(x, y);
  st.reset(0, y0);
  events.begin(0, st.y);
  const out: SectionRun = { x, y, points: [sectionCoords(y0)], passages: 0, stopped: "returns", closest: Infinity, seconds: 0 };
  const tMax = 3 * (passages / PASSAGES_PER_MAP) * SIMO.E.period;
  const yi = new Float64Array(12);
  const dist = (t: number) => { st.interpolate(t, yi); return system.closestPair(yi.subarray(0, 6)).distance; };
  while (out.passages < passages) {
    if (st.t >= tMax) { out.stopped = "time"; break; }
    if (st.step(tMax) !== "ok") { out.stopped = "integrator"; break; }
    const q = st.y;
    const d01 = Math.hypot(q[2]! - q[0]!, q[3]! - q[1]!), d02 = Math.hypot(q[4]! - q[0]!, q[5]! - q[1]!), d12 = Math.hypot(q[4]! - q[2]!, q[5]! - q[3]!);
    if (Math.max(d01, d02, d12) > 10) { out.stopped = "escape"; break; }
    // A close pass can hide inside one step: when a step ends near one, sample it densely.
    let near = Math.min(d01, d02, d12, dist(st.tPrev));
    if (near < 0.02) {
      const a = st.tPrev, b = st.t, N = 64;
      let jBest = 0;
      for (let j = 0; j <= N; j++) { const d = dist(a + ((b - a) * j) / N); if (d < near) { near = d; jBest = j; } }
      let lo = a + ((b - a) * Math.max(0, jBest - 1)) / N, hi = a + ((b - a) * Math.min(N, jBest + 1)) / N;
      for (let it = 0; it < 100 && hi - lo > 0; it++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if (dist(m1) < dist(m2)) hi = m2; else lo = m1; }
      near = Math.min(near, dist((lo + hi) / 2));
    }
    out.closest = Math.min(out.closest, near);
    if (near < 1e-6) { out.stopped = "collision"; break; }
    for (const c of events.scan(st)) {
      out.passages++;
      if (out.passages % PASSAGES_PER_MAP === 0) { const p = sectionCoords(c.y); out.points.push(p); onPoint?.(p); }
      if (out.passages >= passages) break;
    }
  }
  out.seconds = (Date.now() - t0) / 1000;
  return out;
}
