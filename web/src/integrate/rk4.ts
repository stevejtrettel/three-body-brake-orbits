// The classical fourth-order Runge–Kutta method with a fixed step size, for
// comparison with the adaptive DOP853. No error estimate, no step control:
// every step has the size given to reset() (except a shortened last step that
// lands on tLimit).
//
//   k1 = f(t, y)
//   k2 = f(t + h/2, y + h/2 k1)
//   k3 = f(t + h/2, y + h/2 k2)
//   k4 = f(t + h,   y + h k3)
//   y ← y + h/6 (k1 + 2 k2 + 2 k3 + k4)            local error O(h⁵), global O(h⁴)
//
// Dense output: the cubic Hermite interpolant through (y, f) at both ends of
// the step (local error O(h⁴)). f at the end is the next step's k1 ("first
// same as last"), so a step costs 4 evaluations, dense output included.

import type { OdeSystem, StepStats, StepStatus, Stepper } from "./types.ts";

export class Rk4 implements Stepper {
  readonly system: OdeSystem;
  private readonly n: number;

  // Buffers, all length n, allocated once.
  private readonly yCur: Float64Array;   // state at t (public as `y`)
  private readonly yPrev: Float64Array;  // state at tPrev
  private readonly yNew: Float64Array;   // candidate state
  private fCur: Float64Array;            // f(t, y): k1 of the next step
  private fPrev: Float64Array;           // f(tPrev, yPrev)
  private fNew: Float64Array;            // f at the candidate state
  private readonly k2: Float64Array;
  private readonly k3: Float64Array;
  private readonly k4: Float64Array;
  private readonly stage: Float64Array;  // scratch: y + c h k

  private tCur = Number.NaN;
  private tStart = Number.NaN;           // tPrev
  private hLast = Number.NaN;            // size of the last step, as used in its stages
  private h = Number.NaN;                // signed step size
  private canRewind = false;
  private hasStep = false;               // [tPrev, t] is a step that can be interpolated

  private readonly statsData: StepStats = { evaluations: 0, accepted: 0, rejected: 0, lastError: Number.NaN };

  constructor(system: OdeSystem) {
    this.system = system;
    this.n = system.dimension;
    if (!Number.isInteger(this.n) || this.n < 1) throw new RangeError(`dimension must be a positive integer, got ${this.n}`);
    const n = this.n, buf = () => new Float64Array(n);
    this.yCur = buf(); this.yPrev = buf(); this.yNew = buf();
    this.fCur = buf(); this.fPrev = buf(); this.fNew = buf();
    this.k2 = buf(); this.k3 = buf(); this.k4 = buf(); this.stage = buf();
  }

  get t(): number { return this.tCur; }
  get y(): Float64Array { return this.yCur; }
  get tPrev(): number { return this.tStart; }
  get hNext(): number { return this.h; }
  /** accepted = steps taken; rejected is always 0 and lastError NaN (no error estimate). */
  get stats(): Readonly<StepStats> { return this.statsData; }

  /** Start at (t0, y0). The step size h0 (> 0) is required: RK4 has no way to choose one. */
  reset(t0: number, y0: Float64Array, direction: 1 | -1 = 1, h0?: number): void {
    if (y0.length !== this.n) throw new RangeError(`y0 has length ${y0.length}, expected ${this.n}`);
    if (h0 === undefined || !(h0 > 0 && Number.isFinite(h0))) throw new RangeError(`Rk4 needs a step size h0 > 0, got ${h0}`);
    this.yCur.set(y0);
    this.yPrev.set(y0);
    this.tCur = this.tStart = t0;
    this.h = direction * h0;
    const s = this.statsData;
    s.evaluations = 0; s.accepted = 0; s.rejected = 0; s.lastError = Number.NaN;
    this.evaluate(t0, this.yCur, this.fCur);
    this.canRewind = false;
    this.hasStep = false;
  }

  step(tLimit?: number): StepStatus {
    if (Number.isNaN(this.tCur)) throw new Error("Rk4.step: call reset() first");
    const dir = Math.sign(this.h);
    if (tLimit !== undefined && (tLimit - this.tCur) * dir <= 0) return "reachedLimit";

    // Shorten the step to land exactly on tLimit (also when a full step would
    // fall within rounding of it, so no sliver of a step is left over).
    let h = this.h;
    const last = tLimit !== undefined && (this.tCur + h * (1 + 1e-9) - tLimit) * dir >= 0;
    if (last) h = tLimit - this.tCur;

    const n = this.n, t = this.tCur, y = this.yCur, k1 = this.fCur, stage = this.stage;
    for (let i = 0; i < n; i++) stage[i] = y[i]! + 0.5 * h * k1[i]!;
    this.evaluate(t + 0.5 * h, stage, this.k2);
    for (let i = 0; i < n; i++) stage[i] = y[i]! + 0.5 * h * this.k2[i]!;
    this.evaluate(t + 0.5 * h, stage, this.k3);
    for (let i = 0; i < n; i++) stage[i] = y[i]! + h * this.k3[i]!;
    this.evaluate(t + h, stage, this.k4);
    let finite = true;
    for (let i = 0; i < n; i++) {
      const v = y[i]! + (h / 6) * (k1[i]! + 2 * this.k2[i]! + 2 * this.k3[i]! + this.k4[i]!);
      this.yNew[i] = v;
      if (!Number.isFinite(v)) finite = false;
    }
    const tNew = last ? tLimit : t + h;
    if (finite) {
      this.evaluate(tNew, this.yNew, this.fNew); // the next k1, and the end slope for dense output
      for (let i = 0; i < n && finite; i++) if (!Number.isFinite(this.fNew[i]!)) finite = false;
    }
    // Overflow (e.g. at a near-collision): keep the state; a fixed step cannot retry smaller.
    if (!finite) return "nonFinite";

    this.yPrev.set(y);
    this.tStart = t;
    this.hLast = h;
    y.set(this.yNew);
    this.tCur = tNew;
    // Rotate the slopes: fPrev ← f(tPrev), fCur ← f(t); the old fPrev buffer is reused.
    const spare = this.fPrev;
    this.fPrev = this.fCur;
    this.fCur = this.fNew;
    this.fNew = spare;
    this.statsData.accepted += 1;
    this.canRewind = true;
    this.hasStep = true;
    return "ok";
  }

  /**
   * Cubic Hermite interpolant on the last step, θ = (t − tPrev)/h:
   * y(θ) = (1 − θ) y0 + θ y1 + θ(θ − 1) [(1 − 2θ)(y1 − y0) + (θ − 1) h f0 + θ h f1].
   */
  interpolate(t: number, out: Float64Array): void {
    if (out.length !== this.n) throw new RangeError(`out has length ${out.length}, expected ${this.n}`);
    if (t === this.tCur) { out.set(this.yCur); return; }
    if (!this.hasStep) throw new RangeError(`interpolate(${t}): no step to interpolate (only t = ${this.tCur} is available)`);
    if (t === this.tStart) { out.set(this.yPrev); return; }
    const h = this.hLast, theta = (t - this.tStart) / (this.tCur - this.tStart);
    if (!(theta >= 0 && theta <= 1)) throw new RangeError(`interpolate(${t}): outside the last step [${this.tStart}, ${this.tCur}]`);
    const y0 = this.yPrev, y1 = this.yCur, f0 = this.fPrev, f1 = this.fCur, a = theta * (theta - 1);
    for (let i = 0; i < this.n; i++) {
      const d = y1[i]! - y0[i]!;
      out[i] = y0[i]! + theta * d + a * ((1 - 2 * theta) * d + (theta - 1) * h * f0[i]! + theta * h * f1[i]!);
    }
  }

  rewind(): void {
    if (!this.canRewind) throw new Error("Rk4.rewind: no step to rewind (once per accepted step)");
    this.yCur.set(this.yPrev);
    this.tCur = this.tStart;
    const spare = this.fCur; // f(t) is no longer needed; f(tPrev) becomes current
    this.fCur = this.fPrev;
    this.fPrev = spare;
    this.canRewind = false;
    this.hasStep = false;
  }

  private evaluate(t: number, y: Float64Array, out: Float64Array): void {
    this.system.rhs(t, y, out);
    this.statsData.evaluations += 1;
  }
}
