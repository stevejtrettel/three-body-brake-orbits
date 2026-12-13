// DOP853: explicit Runge–Kutta 8(5,3) with order-7 dense output (Hairer).
// Algorithm: docs/plans/dop853.md. Build plan: docs/plans/integrator-build.md.
//
// Implemented following docs/plans/dop853.md and docs/plans/integrator-build.md.

import { dop853Tableau as T } from "./dop853-coefficients.ts";
import type { OdeSystem, StepStats, StepStatus, Stepper } from "./types.ts";

const EPS = Number.EPSILON; // Hairer's uround

/** The nonzero entries of one row of the tableau, in increasing stage order. */
interface SparseRow {
  readonly stages: Int32Array;      // 0-based stage indices J−1
  readonly coefs: Float64Array;
}

function sparse(row: readonly number[], upTo: number): SparseRow {
  const stages: number[] = [], coefs: number[] = [];
  for (let j = 0; j < upTo; j++) {
    if (row[j] !== 0) { stages.push(j); coefs.push(row[j]!); }
  }
  return { stages: Int32Array.from(stages), coefs: Float64Array.from(coefs) };
}

// ROWS[S−1] = couplings of stage S (2..16) to earlier stages; ROWS[0] unused.
const ROWS: readonly SparseRow[] = T.a.map((row, s) => sparse(row, s));
// Weights of the 8th-order solution (stages 1, 6..12).
const B = sparse(T.b, 12);
// 5th-order error estimator (stages 1, 6..12).
const ER = sparse(T.er, 12);
// 3rd-order estimator weights, at stages 1, 9, 12.
const BHH1 = T.bhh[0]!, BHH2 = T.bhh[8]!, BHH3 = T.bhh[11]!;
// Dense-output coefficients d_K, K = 4..7 (stages 1, 6..16).
const D = T.d.map((row) => sparse(row, 16));

// The weighted sums of stages, Σ_q c_q k_{J_q}[i], are the hot loop of the method. They are
// generated once per dimension n with the coefficients and offsets as literals, which V8 compiles
// to straight-line code. The sum is taken in the same order as the plain loop (acc = 0, then the
// terms in increasing stage order), so the results are bit-for-bit the same.

/** stage[i] = y[i] + h Σ c k[i]: the state at which a stage is evaluated. */
type StageSum = (K: Float64Array, y: Float64Array, stage: Float64Array, h: number) => void;
/** out[i] = Σ c k[i]. */
type WeightedSum = (K: Float64Array, out: Float64Array) => void;

interface Sums {
  readonly stages: StageSum[];   // ROWS[s]
  readonly b: WeightedSum;       // B
  readonly er: WeightedSum;      // ER
  readonly d: WeightedSum[];     // D[K]
}

const SUMS = new Map<number, Sums>();

function sumsFor(n: number): Sums {
  let sums = SUMS.get(n);
  if (sums === undefined) {
    // Number → string is exact (the shortest decimal that reads back as the same double).
    const acc = (row: SparseRow) => `let acc = 0; ${Array.from(row.coefs, (c, q) => `acc += ${c} * K[${row.stages[q]! * n} + i];`).join(" ")}`;
    const stage = (row: SparseRow) => new Function("K", "y", "stage", "h", `for (let i = 0; i < ${n}; i++) { ${acc(row)} stage[i] = y[i] + h * acc; }`) as StageSum;
    const weighted = (row: SparseRow) => new Function("K", "out", `for (let i = 0; i < ${n}; i++) { ${acc(row)} out[i] = acc; }`) as WeightedSum;
    sums = { stages: ROWS.map(stage), b: weighted(B), er: weighted(ER), d: D.map(weighted) };
    SUMS.set(n, sums);
  }
  return sums;
}

export interface Dop853Options {
  /** Relative tolerance. Required. */
  rtol: number;
  /** Absolute tolerance: a scalar, or one per error component (length errorDimension). Required. */
  atol: number | Float64Array;
  /** Maximum step magnitude. Default Infinity. */
  hmax?: number;
  /** Safety factor in step-size prediction (Hairer `safe`). Default 0.9. */
  safety?: number;
  /** Lower bound on hnew/h (Hairer `fac1`). Default 0.333. */
  minFactor?: number;
  /** Upper bound on hnew/h (Hairer `fac2`). Default 6. */
  maxFactor?: number;
  /** Lund stabilization exponent (Hairer `beta`). Default 0. */
  beta?: number;
  /** Kahan-compensated update y ← y + Δ. Default true. */
  compensated?: boolean;
  /** Consecutive rejections allowed within one step() call. Default 50. */
  maxRejections?: number;
  /** No error control: every step has size h0 (which reset() then requires). Default false. */
  fixedStep?: boolean;
}

export class Dop853 implements Stepper {
  readonly system: OdeSystem;

  // --- problem size --------------------------------------------------------
  private readonly n: number;      // state dimension
  private readonly nErr: number;   // error control on y[0 .. nErr)

  // --- options (resolved) --------------------------------------------------
  private readonly rtol: number;
  private readonly atol: Float64Array;  // length nErr (a scalar atol is expanded)
  private readonly hmax: number;
  private readonly safety: number;
  private readonly minFactor: number;
  private readonly maxFactor: number;
  private readonly beta: number;
  private readonly compensated: boolean;
  private readonly maxRejections: number;
  private readonly fixedStep: boolean;

  // --- buffers, all length n, allocated once ---------------------------------
  // k[S−1] holds stage S (Hairer's numbering, 1..16). k[12] = f(t + h, y_new).
  // The stages share one buffer, kAll (stage S at offset (S−1)·n), and k[S−1] is a view of it:
  // the weighted sums (sumsFor) read kAll at fixed offsets.
  private readonly kAll: Float64Array;
  private readonly k: Float64Array[];
  private readonly sums: Sums;               // the weighted sums of stages for this n
  private readonly e5: Float64Array;         // scratch: the 5th-order error terms
  private readonly stage: Float64Array;      // scratch: y + h Σ a k
  private readonly bsum: Float64Array;       // Σ b_J k_J (the increment without h)
  private readonly yNew: Float64Array;       // candidate new state
  private readonly yCur: Float64Array;       // current state (public as `y`)
  private readonly yPrev: Float64Array;      // state at tPrev
  private readonly carry: Float64Array;      // Kahan compensation of yCur
  private readonly carryNew: Float64Array;   // compensation of yNew
  private readonly carryPrev: Float64Array;  // compensation of yPrev
  private readonly r: Float64Array[];        // dense-output coefficients r0..r7

  // --- scalar state ------------------------------------------------------------
  private tCur = Number.NaN;
  private tStart = Number.NaN;               // tPrev
  private hLast = Number.NaN;               // size of the last accepted step, as used in its stages
  private h = Number.NaN;                   // signed proposed next step (hNext)
  private direction: 1 | -1 = 1;
  private facOld = 1e-4;                    // step-control memory (Lund stabilization)
  private rejectedLast = false;             // was the last attempt rejected?
  // True between an accepted step and the next step() call: k[0..12] still
  // describe the last step, and k[12] = f(t, y) is waiting to become stage 1.
  private fsalPending = false;
  private denseValid = false;               // r0..r7 describe the last step
  private canRewind = false;
  // Values at the start of the last accepted step's step() call, for rewind():
  private hPrev = Number.NaN;
  private facOldPrev = 1e-4;
  private rejectedLastPrev = false;

  private readonly statsData: StepStats = { evaluations: 0, accepted: 0, rejected: 0, lastError: Number.NaN };

  constructor(system: OdeSystem, options: Dop853Options) {
    this.system = system;
    this.n = system.dimension;
    this.nErr = system.errorDimension ?? system.dimension;
    if (!Number.isInteger(this.n) || this.n < 1) throw new RangeError(`dimension must be a positive integer, got ${this.n}`);
    if (!Number.isInteger(this.nErr) || this.nErr < 0 || this.nErr > this.n) {
      throw new RangeError(`errorDimension must be in [0, ${this.n}], got ${this.nErr}`);
    }

    this.fixedStep = options.fixedStep ?? false;
    this.rtol = options.rtol;
    if (options.atol instanceof Float64Array) {
      if (options.atol.length !== this.nErr) {
        throw new RangeError(`atol array has length ${options.atol.length}, expected errorDimension = ${this.nErr}`);
      }
      this.atol = Float64Array.from(options.atol);
    } else {
      this.atol = new Float64Array(this.nErr).fill(options.atol);
    }
    const tolsValid = this.rtol >= 0 && Number.isFinite(this.rtol) && this.atol.every((a) => a >= 0 && Number.isFinite(a));
    if (!tolsValid) throw new RangeError("rtol and atol must be finite and ≥ 0");
    if (!this.fixedStep && this.rtol === 0 && this.atol.some((a) => a === 0)) {
      throw new RangeError("with rtol = 0, every atol must be > 0");
    }

    this.hmax = options.hmax ?? Infinity;
    this.safety = options.safety ?? 0.9;
    this.minFactor = options.minFactor ?? 0.333;
    this.maxFactor = options.maxFactor ?? 6;
    this.beta = options.beta ?? 0;
    this.compensated = options.compensated ?? true;
    this.maxRejections = options.maxRejections ?? 50;

    const n = this.n;
    this.kAll = new Float64Array(16 * n);
    this.k = Array.from({ length: 16 }, (_, s) => this.kAll.subarray(s * n, (s + 1) * n));
    this.sums = sumsFor(n);
    this.e5 = new Float64Array(n);
    this.stage = new Float64Array(n);
    this.bsum = new Float64Array(n);
    this.yNew = new Float64Array(n);
    this.yCur = new Float64Array(n);
    this.yPrev = new Float64Array(n);
    this.carry = new Float64Array(n);
    this.carryNew = new Float64Array(n);
    this.carryPrev = new Float64Array(n);
    this.r = Array.from({ length: 8 }, () => new Float64Array(n));
  }

  get t(): number { return this.tCur; }
  get y(): Float64Array { return this.yCur; }
  get tPrev(): number { return this.tStart; }
  get hNext(): number { return this.h; }
  get stats(): Readonly<StepStats> { return this.statsData; }

  reset(t0: number, y0: Float64Array, direction: 1 | -1 = 1, h0?: number): void {
    if (y0.length !== this.n) throw new RangeError(`y0 has length ${y0.length}, expected ${this.n}`);
    if (h0 !== undefined && !(h0 > 0 && Number.isFinite(h0))) throw new RangeError(`h0 must be finite and > 0, got ${h0}`);
    if (h0 === undefined && this.fixedStep) throw new RangeError("fixedStep requires h0");

    this.yCur.set(y0);
    this.yPrev.set(y0);
    this.carry.fill(0);
    this.carryPrev.fill(0);
    this.tCur = this.tStart = t0;
    this.direction = direction;

    const s = this.statsData;
    s.evaluations = 0; s.accepted = 0; s.rejected = 0; s.lastError = Number.NaN;

    this.evaluate(0, t0, this.yCur); // k1 = f(t0, y0)
    this.h = h0 === undefined ? this.initialStep() : direction * Math.min(h0, this.hmax);

    this.facOld = 1e-4;
    this.rejectedLast = false;
    this.fsalPending = false;
    this.denseValid = false;
    this.canRewind = false;
  }

  step(tLimit?: number): StepStatus {
    if (Number.isNaN(this.tCur)) throw new Error("Dop853.step: call reset() first");
    const dir = this.direction;

    // Checked before the FSAL swap, so the last step stays interpolable.
    if (tLimit !== undefined && (tLimit - this.tCur) * dir <= 0) return "reachedLimit";

    // First-same-as-last: f(t, y) from the previous step becomes stage 1.
    // After this the previous step can no longer be interpolated or rewound.
    if (this.fsalPending) {
      this.kAll.copyWithin(0, 12 * this.n, 13 * this.n);
      this.fsalPending = false;
    }
    this.denseValid = false;
    this.canRewind = false;

    const hAtEntry = this.h, facOldAtEntry = this.facOld, rejectedAtEntry = this.rejectedLast;
    const expo1 = 1 / 8 - 0.2 * this.beta;
    let h = this.h;

    for (let rejections = 0; ;) {
      if (0.1 * Math.abs(h) <= Math.abs(this.tCur) * EPS) { this.h = h; return "stepTooSmall"; }
      const last = tLimit !== undefined && (this.tCur + 1.01 * h - tLimit) * dir > 0;
      const hProposed = h; // the controller's step, before the limit cuts it
      if (last) h = tLimit - this.tCur;

      this.computeStages(h);
      const finite = this.computeNewState(h);
      // A non-finite state or error (e.g. NaN from rhs near a collision) is a rejection.
      const err = this.fixedStep ? 0 : finite ? this.errorEstimate(h) : Infinity;
      this.statsData.lastError = err;

      if (err <= 1) { // false for NaN
        // --- accept -------------------------------------------------------------
        this.yPrev.set(this.yCur);
        this.carryPrev.set(this.carry);
        this.tStart = this.tCur;
        this.hPrev = hAtEntry;
        this.facOldPrev = facOldAtEntry;
        this.rejectedLastPrev = rejectedAtEntry;

        const tNew = last ? tLimit : this.tCur + h;
        this.hLast = h; // tNew − tStart can differ from h by rounding; dense output needs h
        this.evaluate(12, tNew, this.yNew); // k13 = f(t + h, y_new)
        this.yCur.set(this.yNew);
        this.carry.set(this.carryNew);
        this.tCur = tNew;

        if (!this.fixedStep) {
          // Hairer: fac uses the old facOld; then facOld is updated.
          const fac11 = err ** expo1;
          const fac = Math.max(1 / this.maxFactor, Math.min(1 / this.minFactor, fac11 / this.facOld ** this.beta / this.safety));
          let hNew = h / fac;
          this.facOld = Math.max(err, 1e-4);
          if (Math.abs(hNew) > this.hmax) hNew = dir * this.hmax;
          if (this.rejectedLast) hNew = dir * Math.min(Math.abs(hNew), Math.abs(h)); // no growth right after a rejection
          // A step cut short by tLimit says nothing against the step the controller had proposed
          // (growth from the cut step is capped at maxFactor, so after a short one the proposal
          // would be short too, and after one of a few ulps the next step would be too small).
          if (last && Math.abs(hNew) < Math.abs(hProposed)) hNew = hProposed;
          this.h = hNew;
        }
        this.rejectedLast = false;

        this.statsData.accepted += 1;
        this.fsalPending = true;
        this.canRewind = true;
        return "ok";
      }

      // --- reject ---------------------------------------------------------------
      const fac11 = Number.isFinite(err) ? err ** expo1 : Infinity;
      h = h / Math.min(1 / this.minFactor, fac11 / this.safety);
      this.rejectedLast = true;
      this.statsData.rejected += 1;
      if (++rejections > this.maxRejections) { this.h = h; return "tooManyRejections"; }
    }
  }

  interpolate(t: number, out: Float64Array): void {
    if (out.length !== this.n) throw new RangeError(`out has length ${out.length}, expected ${this.n}`);
    // Endpoints are exact.
    if (t === this.tCur) { out.set(this.yCur); return; }
    if (!this.fsalPending) {
      throw new RangeError(`interpolate(${t}): no step to interpolate (only t = ${this.tCur} is available)`);
    }
    if (t === this.tStart) { out.set(this.yPrev); return; }
    const theta = (t - this.tStart) / (this.tCur - this.tStart);
    if (!(theta >= 0 && theta <= 1)) {
      throw new RangeError(`interpolate(${t}): outside the last step [${this.tStart}, ${this.tCur}]`);
    }
    if (!this.denseValid) this.computeDense();

    // y(θ) = r0 + θ(r1 + θ′(r2 + θ(r3 + θ′(r4 + θ(r5 + θ′(r6 + θ r7))))))   (Hairer's contd8)
    const th1 = 1 - theta, r = this.r, n = this.n;
    const r0 = r[0]!, r1 = r[1]!, r2 = r[2]!, r3 = r[3]!, r4 = r[4]!, r5 = r[5]!, r6 = r[6]!, r7 = r[7]!;
    for (let i = 0; i < n; i++) {
      const conpar = r4[i]! + theta * (r5[i]! + th1 * (r6[i]! + theta * r7[i]!));
      out[i] = r0[i]! + theta * (r1[i]! + th1 * (r2[i]! + theta * (r3[i]! + th1 * conpar)));
    }
  }
  rewind(): void {
    if (!this.canRewind) throw new Error("Dop853.rewind: no step to rewind (once per accepted step)");
    this.yCur.set(this.yPrev);
    this.carry.set(this.carryPrev);
    this.tCur = this.tStart;
    this.h = this.hPrev;
    this.facOld = this.facOldPrev;
    this.rejectedLast = this.rejectedLastPrev;
    // k[0] still holds f(tPrev, yPrev): the FSAL swap had not happened yet.
    this.fsalPending = false;
    this.denseValid = false;
    this.canRewind = false;
  }

  // --- internals ------------------------------------------------------------------

  /**
   * Dense-output coefficients r0..r7 for the last step (docs/plans/dop853.md §4).
   * Computes stages 14..16 into k[13..15]: 3 evaluations. Needs k[0..12] of the
   * last step intact, i.e. fsalPending.
   */
  private computeDense(): void {
    const n = this.n, k = this.k, K = this.kAll, h = this.hLast, t0 = this.tStart, y0 = this.yPrev, stage = this.stage;
    for (let s = 13; s < 16; s++) {
      this.sums.stages[s]!(K, y0, stage, h);
      this.evaluate(s, t0 + T.c[s]! * h, stage);
    }

    const r = this.r, k1 = k[0]!, k13 = k[12]!, y1 = this.yCur;
    for (let i = 0; i < n; i++) {
      const ydiff = y1[i]! - y0[i]!;       // the actual difference, so θ = 1 gives y1
      const bspl = h * k1[i]! - ydiff;
      r[0]![i] = y0[i]!;
      r[1]![i] = ydiff;
      r[2]![i] = bspl;
      r[3]![i] = ydiff - h * k13[i]! - bspl;
    }
    for (let d = 0; d < 4; d++) {
      const rK = r[4 + d]!;
      this.sums.d[d]!(K, rK);
      for (let i = 0; i < n; i++) rK[i] = h * rK[i]!;
    }
    this.denseValid = true;
  }

  /** k[s] = f(t, y), counting the evaluation. */
  private evaluate(s: number, t: number, y: Float64Array): void {
    this.system.rhs(t, y, this.k[s]!);
    this.statsData.evaluations += 1;
  }

  /** Stages 2..12 for a step of size h from (tCur, yCur); stage 1 is already in k[0]. */
  private computeStages(h: number): void {
    const K = this.kAll, y = this.yCur, stage = this.stage, t = this.tCur, sums = this.sums.stages;
    for (let s = 1; s < 12; s++) {
      sums[s]!(K, y, stage, h);
      this.evaluate(s, t + T.c[s]! * h, stage);
    }
  }

  /**
   * yNew = yCur + h Σ b_J k_J, with Kahan compensation if enabled:
   *   δ = Δ + carry;  yNew = y + δ;  carryNew = δ − (yNew − y).
   * Also stores Σ b_J k_J in bsum. Returns false if any component is not finite.
   */
  private computeNewState(h: number): boolean {
    const n = this.n, y = this.yCur, yNew = this.yNew, bsum = this.bsum;
    this.sums.b(this.kAll, bsum);
    let finite = true;
    for (let i = 0; i < n; i++) {
      const delta = h * bsum[i]!;
      let yi: number;
      if (this.compensated) {
        const d = delta + this.carry[i]!;
        yi = y[i]! + d;
        this.carryNew[i] = d - (yi - y[i]!);
      } else {
        yi = y[i]! + delta;
        this.carryNew[i] = 0;
      }
      yNew[i] = yi;
      if (!Number.isFinite(yi)) finite = false;
    }
    return finite;
  }

  /** Hairer's error estimate (docs/plans/dop853.md §2.4). Accept iff ≤ 1. */
  private errorEstimate(h: number): number {
    const nErr = this.nErr;
    if (nErr === 0) return 0;
    const k = this.k, y = this.yCur, yNew = this.yNew, bsum = this.bsum, atol = this.atol, rtol = this.rtol;
    const e5s = this.e5;
    this.sums.er(this.kAll, e5s);
    const k1 = k[0]!, k9 = k[8]!, k12 = k[11]!;
    let err5 = 0, err3 = 0;
    for (let i = 0; i < nErr; i++) {
      const sk = atol[i]! + rtol * Math.max(Math.abs(y[i]!), Math.abs(yNew[i]!));
      const e3 = bsum[i]! - BHH1 * k1[i]! - BHH2 * k9[i]! - BHH3 * k12[i]!;
      const q3 = e3 / sk, q5 = e5s[i]! / sk;
      err3 += q3 * q3;
      err5 += q5 * q5;
    }
    let deno = err5 + 0.01 * err3;
    if (deno <= 0) deno = 1;
    return Math.abs(h) * err5 * Math.sqrt(1 / (nErr * deno));
  }

  /**
   * Hairer's initial step guess (hinit, docs/plans/dop853.md §3). Uses k[0] = f(t, y);
   * costs one evaluation (into k[1], which the first step overwrites).
   */
  private initialStep(): number {
    const n = this.n, nErr = this.nErr, y = this.yCur, f0 = this.k[0]!, atol = this.atol, rtol = this.rtol;
    const dir = this.direction;
    let dnf = 0, dny = 0;
    for (let i = 0; i < nErr; i++) {
      const sk = atol[i]! + rtol * Math.abs(y[i]!);
      const a = f0[i]! / sk, b = y[i]! / sk;
      dnf += a * a;
      dny += b * b;
    }
    let h = dnf <= 1e-10 || dny <= 1e-10 ? 1e-6 : Math.sqrt(dny / dnf) * 0.01;
    h = dir * Math.min(h, this.hmax);

    // One explicit Euler step, to estimate the second derivative.
    const y1 = this.stage;
    for (let i = 0; i < n; i++) y1[i] = y[i]! + h * f0[i]!;
    this.evaluate(1, this.tCur + h, y1);
    const f1 = this.k[1]!;
    let der2 = 0;
    for (let i = 0; i < nErr; i++) {
      const sk = atol[i]! + rtol * Math.abs(y[i]!);
      const d = (f1[i]! - f0[i]!) / sk;
      der2 += d * d;
    }
    der2 = Math.sqrt(der2) / h;

    // Choose h so that h^8 · max(‖f0‖, ‖f′‖) = 0.01.
    const der12 = Math.max(Math.abs(der2), Math.sqrt(dnf));
    const h1 = der12 <= 1e-15 ? Math.max(1e-6, Math.abs(h) * 1e-3) : (0.01 / der12) ** (1 / 8);
    return dir * Math.min(100 * Math.abs(h), h1, this.hmax);
  }
}
