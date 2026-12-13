// Driver for drawing: emit samples along a trajectory, spaced by distance
// travelled rather than by time, so close encounters (tiny, fast steps) are
// resolved and slow stretches aren't oversampled. Steps are never shortened.

import type { Stepper } from "./types.ts";
import { failure, type SampleStatus } from "./sample.ts";

export interface TraceOptions {
  /** Max distance between consecutive samples, measured on the position components. */
  readonly ds: number;
  /** Max time between consecutive samples. */
  readonly dtMax: number;
  /** Number of leading state components that are positions (e.g. 2N). */
  readonly positions: number;
  /** Called after every accepted step (e.g. to track closest approaches). */
  readonly onStep?: (stepper: Stepper) => void;
  readonly maxSteps?: number;
  /**
   * Most samples emitted within one step (default 10 000). A step that moves
   * absurdly far (e.g. a fixed-step method blowing up near a collision) would
   * otherwise be subdivided without end; past the cap, the step's end is emitted.
   */
  readonly maxSamplesPerStep?: number;
}

/** Remembers the last emitted sample between calls (one per trajectory). */
export class TraceState {
  readonly last: Float64Array;
  tLast = Number.NaN;
  private readonly cand: Float64Array;
  constructor(dimension: number) {
    this.last = new Float64Array(dimension);
    this.cand = new Float64Array(dimension);
  }
  /** Start a trajectory at (t, y); the start itself is not emitted. */
  begin(t: number, y: Float64Array): void { this.tLast = t; this.last.set(y); }
  /** @internal scratch for candidate samples */
  get scratch(): Float64Array { return this.cand; }
}

/**
 * Advance `stepper` (forward in time) to `tEnd`, calling `emit(t, y)` for
 * samples on (previous end, tEnd]. A sample is emitted when the positions have
 * moved more than `ds`, or `dtMax` has passed, since the last emitted sample;
 * the final sample at exactly tEnd is always emitted. `y` passed to `emit` is
 * scratch: copy it if you keep it.
 */
export function traceTo(
  stepper: Stepper, tEnd: number, state: TraceState,
  emit: (t: number, y: Float64Array) => void, options: TraceOptions,
): SampleStatus {
  const { ds, dtMax, positions, onStep } = options, maxSteps = options.maxSteps ?? 1_000_000;
  const maxSamples = options.maxSamplesPerStep ?? 10_000;
  const cand = state.scratch;

  const moved = () => {
    let d = 0;
    for (let k = 0; k < positions; k++) d = Math.max(d, Math.abs(cand[k]! - state.last[k]!));
    return d;
  };

  // The part of step [a, b] in (tLast, tEnd]. If the whole of it moves less
  // than ds and lasts less than dtMax (and doesn't end at tEnd), emit nothing
  // yet. Otherwise walk from the last sample to hi in pieces of nominal length
  // (hi − tLast)/n ≤ dtMax, halving any piece that would move more than ds, and
  // emit every piece end. The last sample may lie before this step (earlier
  // steps emitted nothing, and were shorter than dtMax in all): a piece end
  // that would fall before the step is moved to its start, which is less than
  // dtMax after the last sample.
  const scan = (a: number, b: number) => {
    const lo = Math.max(a, state.tLast), hi = Math.min(b, tEnd);
    if (!(hi > lo)) return;
    stepper.interpolate(hi, cand);
    const disp = moved();
    if (disp < ds && hi - state.tLast < dtMax && hi !== tEnd) return;
    const n = Math.min(maxSamples, Math.max(1, Math.ceil(disp / ds), Math.ceil((hi - state.tLast) / dtMax)));
    const piece = (hi - state.tLast) / n;
    for (let emitted = 0; state.tLast < hi; emitted++) {
      const base = Math.max(lo, state.tLast); // halving stays inside the step
      let t = Math.min(hi, Math.max(lo, state.tLast + piece));
      if (emitted >= maxSamples - 1) {
        t = hi; // cap reached: jump to the end of the step
      } else {
        // Halve the piece while it moves more than ds (at most 40 times).
        for (let halvings = 0; halvings < 40; halvings++) {
          stepper.interpolate(t, cand);
          if (moved() <= ds) break;
          t = base + (t - base) / 2;
        }
      }
      stepper.interpolate(t, cand);
      emit(t, cand);
      state.last.set(cand);
      state.tLast = t;
    }
  };

  // Part of the current step that lies beyond the last emitted sample.
  if (stepper.t > state.tLast && stepper.tPrev < stepper.t) scan(stepper.tPrev, stepper.t);
  for (let steps = 0; stepper.t < tEnd; steps++) {
    if (steps >= maxSteps) return "tooManySteps";
    const status = stepper.step();
    if (status !== "ok") return failure(status);
    onStep?.(stepper);
    scan(stepper.tPrev, stepper.t);
  }
  if (state.tLast < tEnd) scan(stepper.tPrev, stepper.t); // tEnd inside the already-taken step
  return "ok";
}
