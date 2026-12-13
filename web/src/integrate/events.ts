// Event location: find the times at which a scalar function g(t, y) of the
// state crosses zero, by looking inside each accepted step of any Stepper.
// See docs/decisions/2026-10-30-integrator-interface.md (rule 8).
//
// After each accepted step, scan() compares g at the two ends of the step:
//   - a sign change brackets a root, found on the dense output by the Illinois
//     method (regula falsi that halves the stale end's weight);
//   - with no sign change, the slope of g at both ends (if given) can reveal a
//     double crossing (g goes out and back within the step): the extremum
//     between them is located, and if g changes sign there, both roots are found.
// Roots are reported in the order the integration passes them (time order going
// forward, the reverse going backward), each with the direction of the sign
// change as the integration sees it. A zero exactly at the end of a step is
// reported once, with that step.

import type { Stepper } from "./types.ts";

export interface EventFunction {
  /** The function whose zeros are events. */
  readonly g: (t: number, y: Float64Array) => number;
  /** Its time derivative along solutions, dg/dt (optional; enables double-crossing detection). */
  readonly slope?: (t: number, y: Float64Array) => number;
}

export interface Crossing {
  readonly t: number;
  /**
   * +1 if g goes from negative to positive along the integration, −1 the other way.
   * Integrating backward, that is the opposite of its change with increasing t.
   */
  readonly direction: 1 | -1;
  /** The state at t (dense output). A new array. */
  readonly y: Float64Array;
}

const EPS = 2.220446049250313e-16;

export class EventLocator {
  private readonly fn: EventFunction;
  private readonly yA: Float64Array;
  private readonly yB: Float64Array;
  private readonly yM: Float64Array;
  private tLast = Number.NaN;
  private gLast = Number.NaN;
  private sLast = Number.NaN;

  constructor(fn: EventFunction, dimension: number) {
    this.fn = fn;
    this.yA = new Float64Array(dimension);
    this.yB = new Float64Array(dimension);
    this.yM = new Float64Array(dimension);
  }

  /**
   * Start watching at (t, y). Returns g(t, y): if it is exactly 0, the caller
   * may count the start as an event; it is not reported again by scan().
   */
  begin(t: number, y: Float64Array): number {
    this.tLast = t;
    this.gLast = this.fn.g(t, y);
    this.sLast = this.fn.slope?.(t, y) ?? Number.NaN;
    return this.gLast;
  }

  /** After an accepted step of `stepper`: the crossings in (tPrev, t], in the order the step passes them. */
  scan(stepper: Stepper): Crossing[] {
    const a = stepper.tPrev, b = stepper.t;
    if (a !== this.tLast) throw new Error(`EventLocator.scan: expected a step starting at ${this.tLast}, got [${a}, ${b}]`);
    const g = this.fn.g, ga = this.gLast, sa = this.sLast;
    const yb = this.yB;
    yb.set(stepper.y);
    const gb = g(b, yb), sb = this.fn.slope?.(b, yb) ?? Number.NaN;
    this.tLast = b; this.gLast = gb; this.sLast = sb;

    const at = (t: number) => { stepper.interpolate(t, this.yM); return g(t, this.yM); };
    const out: Crossing[] = [];
    const report = (t: number, direction: 1 | -1) => {
      const y = new Float64Array(yb.length);
      stepper.interpolate(t, y);
      out.push({ t, direction, y });
    };

    if (gb === 0) {
      // A zero exactly at the end: one event, direction from the start (or the slope).
      if (ga !== 0) report(b, ga < 0 ? 1 : -1);
      return out;
    }
    if (ga === 0) return out; // reported with the previous step (or at begin)
    if ((ga < 0) !== (gb < 0)) {
      report(this.root(at, a, ga, b, gb), ga < 0 ? 1 : -1);
      return out;
    }
    // Same sign at both ends. If the slopes point back toward zero from both
    // ends (g moves toward zero at a and comes back from it at b), g may cross
    // and recross: find the extremum and check its sign. The slopes are dg/dt,
    // so along a backward step (b < a) g changes at minus the slope.
    const along = b > a ? 1 : -1;
    if (Number.isFinite(sa) && Number.isFinite(sb) && along * sa * ga < 0 && along * sb * gb > 0) {
      const m = this.extremum(at, Math.min(a, b), Math.max(a, b), ga > 0);
      const gm = at(m);
      if ((gm < 0) !== (ga < 0) && gm !== 0) {
        report(this.root(at, a, ga, m, gm), ga < 0 ? 1 : -1);
        report(this.root(at, m, gm, b, gb), gm < 0 ? 1 : -1);
      }
    }
    return out;
  }

  /** Illinois method on a bracket [a, b] with g(a), g(b) of opposite signs. */
  private root(at: (t: number) => number, a: number, ga: number, b: number, gb: number): number {
    let side = 0;
    for (let it = 0; it < 200; it++) {
      if (Math.abs(b - a) <= 4 * EPS * Math.max(Math.abs(a), Math.abs(b), 1e-300)) break;
      // The secant point, kept inside the bracket (rounding can put it just outside).
      const c = Math.min(Math.max((a * gb - b * ga) / (gb - ga), Math.min(a, b)), Math.max(a, b));
      const gc = at(c);
      if (gc === 0) return c;
      if ((gc < 0) === (gb < 0)) {
        b = c; gb = gc;
        if (side === -1) ga /= 2;
        side = -1;
      } else {
        a = c; ga = gc;
        if (side === 1) gb /= 2;
        side = 1;
      }
    }
    return Math.abs(ga) < Math.abs(gb) ? a : b;
  }

  /**
   * Golden-section search for the minimum (or maximum) of g on [a, b], a < b: it
   * minimizes f = ±g, and stops early once f < 0, i.e. once g has crossed zero.
   */
  private extremum(at: (t: number) => number, a: number, b: number, minimum: boolean): number {
    const r = (Math.sqrt(5) - 1) / 2, sign = minimum ? 1 : -1;
    let x1 = b - r * (b - a), x2 = a + r * (b - a), f1 = sign * at(x1), f2 = sign * at(x2);
    for (let it = 0; it < 80 && b - a > 4 * EPS * Math.max(Math.abs(a), Math.abs(b)); it++) {
      if (f1 < f2) { b = x2; x2 = x1; f2 = f1; x1 = b - r * (b - a); f1 = sign * at(x1); }
      else { a = x1; x1 = x2; f1 = f2; x2 = a + r * (b - a); f2 = sign * at(x2); }
      if (f1 < 0 || f2 < 0) return f1 < f2 ? x1 : x2; // already across zero
    }
    return f1 < f2 ? x1 : x2;
  }
}
