// Syzygies of the planar three-body problem: the instants at which the three
// bodies are collinear, i.e. the zeros of the signed area
//   Δ = ½ (r2 − r1) ∧ (r3 − r1)
// (the shape sphere's equator, s3 = 0). Found inside each integrator step by
// EventLocator, with the slope Δ̇ = ½ [(v2 − v1) ∧ (r3 − r1) + (r2 − r1) ∧ (v3 − v1)]
// to catch double crossings.
//
// The middle body is the one not in the farthest-apart pair; the sequence of
// middle bodies (1-based) is the orbit's syzygy sequence. Bodies 1, 2, 3 of the
// papers are indices 0, 1, 2. The state is [q | v] with q = [x1, y1, x2, y2, x3, y3].

import { EventLocator } from "../integrate/events.ts";
import type { Stepper } from "../integrate/types.ts";

export interface Syzygy {
  readonly t: number;
  /** Index (0, 1, 2) of the body between the other two. */
  readonly middle: 0 | 1 | 2;
  /** +1 if the triangle turns counterclockwise afterwards (Δ goes − → +), −1 otherwise. */
  readonly direction: 1 | -1;
  /**
   * Shortest over longest pairwise distance. Near 0 the "syzygy" is really a
   * (near-)binary collision, and which body is in the middle is fragile.
   */
  readonly closeness: number;
  /** The state at t. */
  readonly y: Float64Array;
}

/** Signed area Δ = ½ (r2 − r1) ∧ (r3 − r1) of the positions q (first 6 entries). */
export function signedArea(q: Float64Array): number {
  return 0.5 * ((q[2]! - q[0]!) * (q[5]! - q[1]!) - (q[3]! - q[1]!) * (q[4]! - q[0]!));
}

/** dΔ/dt along a motion with state y = [q | v]. */
export function signedAreaRate(y: Float64Array): number {
  const ax = y[2]! - y[0]!, ay = y[3]! - y[1]!, bx = y[4]! - y[0]!, by = y[5]! - y[1]!;
  const dax = y[8]! - y[6]!, day = y[9]! - y[7]!, dbx = y[10]! - y[6]!, dby = y[11]! - y[7]!;
  return 0.5 * (dax * by - day * bx + ax * dby - ay * dbx);
}

/** The body between the other two: the one not in the farthest-apart pair. */
export function middleBody(q: Float64Array): 0 | 1 | 2 {
  const d01 = Math.hypot(q[2]! - q[0]!, q[3]! - q[1]!);
  const d02 = Math.hypot(q[4]! - q[0]!, q[5]! - q[1]!);
  const d12 = Math.hypot(q[4]! - q[2]!, q[5]! - q[3]!);
  if (d01 >= d02 && d01 >= d12) return 2;
  return d02 >= d12 ? 1 : 0;
}

/**
 * The direction of the syzygy line, as a point of RP¹: the angle in [0, π) of the
 * line through the bodies of a collinear configuration q, measured from the x-axis.
 * Taken along the two outer bodies (the farthest-apart pair), which is
 * well-defined even when the middle body is nearly on top of one of them.
 */
export function syzygyLineAngle(q: Float64Array): number {
  const [i, j] = ([[1, 2], [0, 2], [0, 1]] as const)[middleBody(q)];
  const a = Math.atan2(q[2 * j + 1]! - q[2 * i + 1]!, q[2 * j]! - q[2 * i]!);
  return a < 0 ? a + Math.PI : a >= Math.PI ? a - Math.PI : a;
}

function describe(t: number, y: Float64Array, direction: 1 | -1): Syzygy {
  const d = [
    Math.hypot(y[2]! - y[0]!, y[3]! - y[1]!),
    Math.hypot(y[4]! - y[0]!, y[5]! - y[1]!),
    Math.hypot(y[4]! - y[2]!, y[5]! - y[3]!),
  ];
  return { t, middle: middleBody(y), direction, closeness: Math.min(...d) / Math.max(...d), y };
}

/** Watches a three-body integration for syzygies, one step at a time. */
export class SyzygyDetector {
  private readonly locator = new EventLocator({ g: (_t, y) => signedArea(y), slope: (_t, y) => signedAreaRate(y) }, 12);

  /**
   * Start watching at (t, y). If the bodies are collinear there (e.g. a
   * collinear initial condition), that syzygy is returned; otherwise null.
   * "Collinear" allows rounding: |Δ| ≤ 1e-12 · (largest distance)², so a
   * rotated collinear state still counts. If Δ is not exactly 0, scan() may
   * report the same crossing again within the first step; callers that count
   * syzygies should skip one found right after t.
   */
  begin(t: number, y: Float64Array): Syzygy | null {
    const area = this.locator.begin(t, y);
    const d = Math.max(Math.hypot(y[2]! - y[0]!, y[3]! - y[1]!), Math.hypot(y[4]! - y[0]!, y[5]! - y[1]!), Math.hypot(y[4]! - y[2]!, y[5]! - y[3]!));
    if (Math.abs(area) > 1e-12 * d * d) return null;
    const rate = signedAreaRate(y);
    return rate === 0 ? null : describe(t, Float64Array.from(y), rate > 0 ? 1 : -1);
  }

  /** After an accepted step: the syzygies in (tPrev, t], in time order. */
  scan(stepper: Stepper): Syzygy[] {
    return this.locator.scan(stepper).map((c) => describe(c.t, c.y, c.direction));
  }
}

/** The syzygy sequence as 1-based middle bodies, e.g. "123123". */
export function syzygyWord(syzygies: readonly Syzygy[]): string {
  return syzygies.map((s) => String(s.middle + 1)).join("");
}
