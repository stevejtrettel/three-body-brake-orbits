// Running a regularized three-body system in physical time.
//
// A regularized system is smooth in a fictitious time s and carries the
// physical time t in its state, with dt/ds = timeRate(w) ≥ 0 (zero exactly at
// the collisions it regularizes). It maps to and from Cartesian states
// [q | v] in the center-of-mass frame. Examples: LeviCivitaPair (one pair) and
// LemaitreThreeBody (all pairs).
//
// PhysicalTimeStepper wraps one such system as a Stepper in t, with y the
// Cartesian state, so every driver (traceTo, sampleAt, EventLocator) and
// LiveOrbit can use it. RegularizedStepper (switching.ts) uses the same pieces
// for its Levi-Civita legs. A physical time t inside a step in s is found as
// the s with t(s) = t (t increases with s).

import { Dop853 } from "../integrate/dop853.ts";
import type { OdeSystem, StepStats, StepStatus, Stepper } from "../integrate/types.ts";
import type { NBodySystem } from "../model/nbody.ts";

export interface RegularizedSystem extends OdeSystem {
  /** Index of the physical time t in the state. */
  readonly timeIndex: number;
  /** dt/ds at state w. */
  timeRate(w: Float64Array): number;
  /** The state over a Cartesian state y = [q | v] (center-of-mass frame) at time t. */
  fromCartesian(y: Float64Array, t: number, out: Float64Array): void;
  /** The Cartesian state [q | v] (center-of-mass frame) of w. */
  toCartesian(w: Float64Array, out: Float64Array): void;
}

const EPS = Number.EPSILON;

/**
 * The s in the last step of `stepper` (integrating `system` in s) with
 * t(s) = t: safeguarded Newton, using t′ = timeRate. `scratch` has the
 * system's dimension.
 */
export function sAtTime(stepper: Stepper, system: RegularizedSystem, t: number, scratch: Float64Array): number {
  const ti = system.timeIndex;
  let lo = Math.min(stepper.tPrev, stepper.t), hi = Math.max(stepper.tPrev, stepper.t);
  stepper.interpolate(lo, scratch);
  const tLo = scratch[ti]!;
  stepper.interpolate(hi, scratch);
  const tHi = scratch[ti]!;
  let s = tHi === tLo ? lo : lo + ((hi - lo) * (t - tLo)) / (tHi - tLo);
  for (let it = 0; it < 100; it++) {
    stepper.interpolate(s, scratch);
    const f = scratch[ti]! - t;
    if (f === 0) return s;
    if (f < 0) lo = s; else hi = s;
    let next = s - f / system.timeRate(scratch);
    if (!(next > lo && next < hi)) next = 0.5 * (lo + hi);
    if (Math.abs(next - s) <= 2 * EPS * Math.max(Math.abs(lo), Math.abs(hi), 1e-300)) return next;
    s = next;
  }
  return s;
}

/**
 * How a landing ended: "landed", the step now ends at tLimit; "short", the stepper took a shorter step,
 * which ends before tLimit; or the status of a failed step (the stepper is then back at the step's start).
 */
export type Landing = "landed" | "short" | Exclude<StepStatus, "ok" | "reachedLimit">;

/**
 * The step just taken by `stepper` went past physical time tLimit: retake it to end at the s with
 * t(s) = tLimit.
 *
 * The dense output gives a first s (sAtTime), good to about the tolerance. Each retaken step's end is
 * then corrected by Newton's method on its own clock, kept inside a bracket: t increases with s, so
 * the s sought lies between the step's start and its old end, and each retake narrows that. A
 * correction that would leave the bracket, or that follows one which did not halve the miss, bisects
 * the bracket instead. Plain Newton is not enough: at a collision the rate t′ is 0 and t(s) flattens
 * to a triple root, where a correction can land before the start of the step
 * (test/physical-time.test.ts).
 *
 * Landed means the clock is within 4 ε of tLimit, or the bracket has shrunk to rounding in s (the
 * clock cannot be brought closer). This is the only test of having landed: the caller then takes the
 * time to be tLimit exactly.
 */
export function landAtTime(stepper: Stepper, system: RegularizedSystem, tLimit: number, scratch: Float64Array): Landing {
  const ti = system.timeIndex, sStart = stepper.tPrev, forward = stepper.t > sStart;
  // t(lo) < tLimit < t(hi): the step's two ends, in increasing s.
  let lo = Math.min(sStart, stepper.t), hi = Math.max(sStart, stepper.t);
  let s = sAtTime(stepper, system, tLimit, scratch);
  if (!(s > lo && s < hi)) s = 0.5 * (lo + hi);
  let missBefore = Infinity; // |miss| of the retake before, if a Newton correction followed it
  for (;;) {
    stepper.rewind();
    const status = stepper.step(s);
    if (status === "reachedLimit") throw new Error("landAtTime: a trial at the start of the step");
    if (status !== "ok") return status;
    const sEnd = stepper.t, miss = stepper.y[ti]! - tLimit;
    if (Math.abs(miss) <= 4 * EPS * Math.max(1, Math.abs(tLimit))) return "landed";
    // A shorter step than asked for, ending before the limit, is an ordinary step.
    if (sEnd !== s && (miss < 0) === forward) return "short";
    if (miss < 0) lo = sEnd; else hi = sEnd;
    if (hi - lo <= 4 * EPS * Math.max(Math.abs(lo), Math.abs(hi))) return "landed";
    s = sEnd - miss / system.timeRate(stepper.y);
    if (s > lo && s < hi && Math.abs(miss) <= 0.5 * missBefore) missBefore = Math.abs(miss);
    else { s = 0.5 * (lo + hi); missBefore = Infinity; }
  }
}

/**
 * The uniform motion of a three-body system's center of mass,
 * c(t) = c0 + u (t − t0), to move states into and out of its frame.
 */
export class CenterOfMassMotion {
  private t0 = 0;
  private readonly c0 = new Float64Array(2);
  private readonly u = new Float64Array(2);

  /** Record the motion of y0's center of mass at time t0; write y0 in its frame into frame. */
  reset(system: NBodySystem, y0: Float64Array, t0: number, frame: Float64Array): void {
    const M = system.masses[0]! + system.masses[1]! + system.masses[2]!;
    this.t0 = t0;
    system.centerOfMass(y0.subarray(0, 6), this.c0);
    system.linearMomentum(y0.subarray(6), this.u);
    this.u[0] = this.u[0]! / M;
    this.u[1] = this.u[1]! / M;
    system.toCenterOfMassFrame(y0, frame);
  }

  /** A center-of-mass-frame state at time t, back in the original frame. */
  fromFrame(frame: Float64Array, t: number, out: Float64Array): void {
    const cx = this.c0[0]! + this.u[0]! * (t - this.t0), cy = this.c0[1]! + this.u[1]! * (t - this.t0);
    for (let i = 0; i < 3; i++) {
      out[2 * i] = frame[2 * i]! + cx;
      out[2 * i + 1] = frame[2 * i + 1]! + cy;
      out[6 + 2 * i] = frame[6 + 2 * i]! + this.u[0]!;
      out[6 + 2 * i + 1] = frame[6 + 2 * i + 1]! + this.u[1]!;
    }
  }
}

export interface PhysicalTimeStepperOptions {
  /** Relative and absolute tolerance of the inner DOP853 (in s). */
  readonly rtol: number;
  readonly atol: number;
}

/**
 * One regularized system as a Stepper in physical time t. The system depends
 * on the energy of the start, so it is built at each reset() by `regularize`.
 */
export class PhysicalTimeStepper<S extends RegularizedSystem = RegularizedSystem> implements Stepper {
  /** The Cartesian system that y solves. */
  readonly system: NBodySystem;
  private readonly regularize: (energy: number) => S;
  private readonly options: PhysicalTimeStepperOptions;
  private regularized: S | null = null;
  private inner: Dop853 | null = null;
  private readonly motion = new CenterOfMassMotion();
  private tCur = Number.NaN;
  private tStart = Number.NaN;
  private readonly yCur = new Float64Array(12);
  private readonly yPrev = new Float64Array(12);
  private readonly frame = new Float64Array(12);
  private scratch = new Float64Array(0);
  private hasStep = false;
  private canRewind = false;

  constructor(system: NBodySystem, regularize: (energy: number) => S, options: PhysicalTimeStepperOptions) {
    if (system.bodies !== 3 || system.exponent !== 1) throw new RangeError("PhysicalTimeStepper: three bodies, Newtonian force");
    this.system = system;
    this.regularize = regularize;
    this.options = options;
  }

  get t(): number { return this.tCur; }
  get y(): Float64Array { return this.yCur; }
  get tPrev(): number { return this.tStart; }
  get stats(): Readonly<StepStats> { return this.innerStepper().stats; }

  /** Signed size of the next step, in t (estimated as dt/ds times the step in s). */
  get hNext(): number {
    const inner = this.innerStepper();
    return inner.hNext * this.regularized!.timeRate(inner.y);
  }

  /** The regularized system of the current run (built at reset()). */
  get regularizedSystem(): S {
    if (this.regularized === null) throw new Error("PhysicalTimeStepper: call reset() first");
    return this.regularized;
  }

  /** The current regularized state (read, never write). */
  get w(): Float64Array { return this.innerStepper().y; }

  reset(t0: number, y0: Float64Array, direction: 1 | -1 = 1): void {
    if (y0.length !== 12) throw new RangeError(`y0 has length ${y0.length}, expected 12`);
    this.motion.reset(this.system, y0, t0, this.frame);
    const reg = this.regularize(this.system.energy(this.frame.subarray(0, 6), this.frame.subarray(6)));
    const w0 = new Float64Array(reg.dimension);
    reg.fromCartesian(this.frame, t0, w0);
    this.regularized = reg;
    this.scratch = new Float64Array(reg.dimension);
    this.inner = new Dop853(reg, { rtol: this.options.rtol, atol: this.options.atol });
    this.inner.reset(0, w0, direction);
    this.yCur.set(y0);
    this.yPrev.set(y0);
    this.tCur = this.tStart = t0;
    this.hasStep = false;
    this.canRewind = false;
  }

  step(tLimit?: number): StepStatus {
    const inner = this.innerStepper(), reg = this.regularized!, ti = reg.timeIndex;
    const dir = Math.sign(inner.hNext) || 1;
    if (tLimit !== undefined && (tLimit - this.tCur) * dir <= 0) return "reachedLimit";
    let status = inner.step(), landed = false;
    if (status === "ok" && tLimit !== undefined && (inner.y[ti]! - tLimit) * dir > 0) {
      const landing = landAtTime(inner, reg, tLimit, this.scratch);
      landed = landing === "landed";
      status = landing === "landed" || landing === "short" ? "ok" : landing;
    }
    if (status !== "ok") return status;
    this.yPrev.set(this.yCur);
    this.tStart = this.tCur;
    reg.toCartesian(inner.y, this.frame);
    this.tCur = landed ? tLimit! : inner.y[ti]!;
    this.motion.fromFrame(this.frame, this.tCur, this.yCur);
    this.hasStep = true;
    this.canRewind = true;
    return "ok";
  }

  interpolate(t: number, out: Float64Array): void {
    if (t === this.tCur) { out.set(this.yCur); return; }
    if (!this.hasStep) throw new RangeError(`interpolate(${t}): no step to interpolate (only t = ${this.tCur} is available)`);
    if (t === this.tStart) { out.set(this.yPrev); return; }
    if (!((t - this.tStart) * (t - this.tCur) <= 0)) throw new RangeError(`interpolate(${t}): outside the last step [${this.tStart}, ${this.tCur}]`);
    const inner = this.innerStepper(), reg = this.regularized!;
    inner.interpolate(sAtTime(inner, reg, t, this.scratch), this.scratch);
    reg.toCartesian(this.scratch, this.frame);
    this.motion.fromFrame(this.frame, t, out);
  }

  rewind(): void {
    if (!this.canRewind) throw new Error("PhysicalTimeStepper.rewind: no step to rewind (once per accepted step)");
    this.innerStepper().rewind();
    this.yCur.set(this.yPrev);
    this.tCur = this.tStart;
    this.hasStep = false;
    this.canRewind = false;
  }

  private innerStepper(): Dop853 {
    if (this.inner === null) throw new Error("PhysicalTimeStepper: call reset() first");
    return this.inner;
  }
}
