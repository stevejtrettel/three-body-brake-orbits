// Shared by the examples: integrate an N-body state live and draw it in an
// OrbitView. Trails are sampled by distance (traceTo), so close encounters stay
// smooth. If the integration stops (e.g. a near-collision collapses the step
// size), a one-line message appears in `overlay`.
//
// Periodic orbits: given a period T, the integration runs exactly to T and then
// starts over, so a periodic orbit loops forever without drifting. A relative
// periodic orbit (y(T) = R(θ) y(0), rotating about the center of mass) can be
// drawn in either frame:
//   inertial: restart from R(θ) times the previous start, so the orbit turns by θ per period;
//   rotating: restart from y(0) and draw R(−θ t/T) y(t), in which the orbit closes.
//             The background axes are the inertial x and y directions, so they turn
//             by −θ per period.
//
// Syzygies (three bodies, with onSyzygy): each accepted step is scanned for
// collinear instants; when the animation reaches one, a line through the three
// bodies flashes and onSyzygy is called. With a period T, a period's syzygies
// are those in [0, T − δ), δ = 1e-7 T: a crossing at T is the next period's
// starting syzygy, so it is counted once, at the start.
//
// Regularization (three Newtonian bodies, with `regularize`): integrate with
// RegularizedStepper, which switches to Levi-Civita coordinates for a pair while
// it is close (src/regularize/switching.ts). Steps taken in Levi-Civita
// coordinates are drawn as dots in the text color, a line joins the regularized
// pair while it is regularized, and onChart reports each change of chart when
// the animation reaches it.

import {
  Dop853, EventLocator, NBodySystem, RegularizedStepper, samePair, SyzygyDetector, TraceState, traceTo,
  type Crossing, type EventFunction, type Pair, type SampleStatus, type Stepper, type Syzygy,
} from "../src/index.ts";
import { OrbitView, type Bounds, type OrbitViewStyle } from "./orbit-view.ts";
import { currentTheme, onThemeChange } from "./theme.ts";

/** A syzygy line extends past each outer body by this times their separation (total 1 + 2·this). */
const SYZYGY_LINE_EXTEND = 0.5;
/** Coded syzygy lines (setCodedSyzygies) fade over this long, so a few are on screen at once. */
const CODED_FLASH_MS = 3500;

/**
 * Why an integration stopped, in words. A collapsed step (or overflow) almost
 * always means a near-collision: name the closest pair and their distance.
 * Bodies are numbered from 1, as in the papers.
 */
export function stopMessage(system: NBodySystem, t: number, y: Float64Array, status: SampleStatus): string {
  const { i, j, distance } = system.closestPair(y.subarray(0, system.configDimension));
  const what = status === "stepTooSmall" || status === "nonFinite" ? "near-collision" : status === "tooManySteps" ? "too many steps" : "the step was rejected too often";
  return `Stopped at t = ${t.toFixed(4)}: ${what}. Bodies ${i + 1} and ${j + 1} were ${distance.toExponential(1)} apart (${status}).`;
}

export interface LiveOrbitOptions {
  /** Time units per second of wall-clock time. */
  readonly speed: number;
  /** rtol = atol for DOP853. */
  readonly tolerance: number;
  readonly trailLength?: number;
  /** Draw the trails as dots at the accepted integrator steps instead of curves. Default false. */
  readonly showSteps?: boolean;
  /** Called with every state drawn (each trail sample, and the start), e.g. to feed a second view. */
  readonly onSample?: (y: Float64Array, t: number) => void;
  /** Three bodies: detect syzygies, flash the line through the bodies, and report each one when it is drawn. */
  readonly onSyzygy?: (s: Syzygy) => void;
  /** Optional: the style of each syzygy's line (color, fade time in ms), or null for no line. Default: the view's neutral flash. */
  /**
   * Any Poincaré section: crossings of event.g = 0 (in `direction` only, if given) are reported
   * through onCrossing when the animation reaches them (like syzygies). A crossing at the start is
   * not reported. Use this for sections other than syzygies (e.g. İ = 0).
   */
  readonly section?: {
    readonly event: EventFunction;
    readonly direction?: 1 | -1;
    readonly onCrossing: (c: Crossing) => void;
    /** Optional: segments [x0, y0, x1, y1] to flash at the crossing (drawn frame), with their color and fade time; null for none. Asked just before onCrossing. */
    readonly flash?: (c: Crossing) => { readonly segments: readonly (readonly [number, number, number, number])[]; readonly color?: string; readonly ms?: number } | null;
  };
  /** Optional look of the orbit view (trail fade, body size, halo, axes); see OrbitViewStyle. */
  readonly viewStyle?: OrbitViewStyle;
  readonly syzygyStyle?: (s: Syzygy) => { readonly color?: string; readonly ms?: number } | null;
  /** Three Newtonian bodies: regularize close pairs (RegularizedStepper). Default false. */
  readonly regularize?: boolean;
  /** With regularize: the chart (a pair in Levi-Civita coordinates, or null for Cartesian) from time t on, when drawn. */
  readonly onChart?: (chart: Pair | null, t: number) => void;
}

/** How to loop a (relative) periodic orbit. */
export interface Loop {
  readonly period: number;
  /** θ with y(T) = R(θ) y(0). Default 0. */
  readonly rotation?: number;
  /** Frame to draw a relative periodic orbit in. Default "inertial". */
  readonly frame?: "inertial" | "rotating";
  /** Called at the end of every period with max |y(T) − R(θ) y(0)|. */
  readonly onPeriod?: (closure: number) => void;
}

export class LiveOrbit {
  private readonly view: OrbitView;
  private readonly overlay: HTMLElement;
  private readonly options: LiveOrbitOptions;
  private codedSyzygies = false;
  private syzygyLines = true;
  private system: NBodySystem | null = null;
  private stepper: Stepper | null = null;
  private regularize: boolean;
  private trace: TraceState | null = null;
  private y = new Float64Array(0);
  // The state the current period started from, and where the next one starts.
  private start0 = new Float64Array(0);
  private next = new Float64Array(0);
  private loop: Loop | null = null;
  // Accepted steps not yet reached by the drawn trail (the stepper runs ahead of
  // the frame time); each becomes a dot once the trail gets there.
  private pendingSteps: { t: number; y: Float64Array; regularized: boolean }[] = [];
  // Chart changes not yet reached by the animation, and the chart of the latest step taken.
  private pendingCharts: { t: number; chart: Pair | null }[] = [];
  private stepChart: Pair | null = null;
  // Syzygies found but not yet reached by the animation (null: not detecting).
  private syzygies: SyzygyDetector | null = null;
  private pendingSyzygies: Syzygy[] = [];
  // The optional general section (options.section): its locator, and crossings not yet drawn.
  private sectionEvents: EventLocator | null = null;
  private pendingCrossings: Crossing[] = [];
  private skipSyzygiesBefore = -Infinity; // just after a start syzygy, the same crossing found again
  private bounds: Bounds = { xmin: -1, xmax: 1, ymin: -1, ymax: 1 };
  private simT = 0;
  private periods = 0; // full periods completed since start()
  private status: SampleStatus = "ok";
  private lastFrame: number | null = null;
  private speed: number;

  constructor(container: HTMLElement, overlay: HTMLElement, options: LiveOrbitOptions) {
    this.overlay = overlay;
    this.options = options;
    this.speed = options.speed;
    this.regularize = options.regularize ?? false;
    this.view = new OrbitView(container, currentTheme(), { ...(options.trailLength !== undefined ? { trailLength: options.trailLength } : {}), ...(options.viewStyle ? { style: options.viewStyle } : {}) });
    onThemeChange((t) => this.view.applyTheme(t));
    this.view.setDotsVisible(options.showSteps ?? false);
    requestAnimationFrame((now) => this.frame(now));
  }

  /**
   * Start integrating state y0 = [q | v] for the given masses, drawn in
   * `bounds`. With a `loop`, start over at the end of every period.
   */
  start(masses: readonly number[], y0: Float64Array, bounds: Bounds, loop?: Loop): void {
    this.system = new NBodySystem({ masses: [...masses] });
    const tol = { rtol: this.options.tolerance, atol: this.options.tolerance };
    this.stepper = this.regularizing(this.system) ? new RegularizedStepper(this.system, tol) : new Dop853(this.system, tol);
    this.stepper.reset(0, y0);
    this.trace = new TraceState(y0.length);
    this.trace.begin(0, y0);
    this.y = Float64Array.from(y0);
    this.start0 = Float64Array.from(y0);
    this.next = new Float64Array(y0.length);
    this.loop = loop !== undefined && loop.period > 0 ? loop : null;
    this.bounds = bounds;
    this.simT = 0;
    this.periods = 0;
    this.view.setAxesAngle(0);
    this.pendingSteps = [];
    this.status = "ok";
    this.overlay.hidden = true;
    this.view.setBodyCount(this.system.bodies, masses);
    this.view.setBounds(bounds);
    this.view.push(this.y);
    this.options.onSample?.(this.y, 0);
    this.syzygies = this.options.onSyzygy !== undefined && this.system.bodies === 3 ? new SyzygyDetector() : null;
    this.beginSyzygies(this.start0);
    this.beginSection(this.start0);
    this.beginCharts(0);
  }

  /** Stop integrating (the view keeps its last picture) until the next start(). */
  stop(): void {
    this.system = null;
    this.stepper = null;
    this.trace = null;
  }

  /** The point of the plane under client (window) coordinates, e.g. of a click. */
  pointAt(clientX: number, clientY: number): { x: number; y: number } {
    return this.view.pointAt(clientX, clientY);
  }

  /** Regularize from the next start() on (three Newtonian bodies only). */
  setRegularize(on: boolean): void {
    this.regularize = on;
  }

  private regularizing(system: NBodySystem): boolean {
    return this.regularize && system.bodies === 3 && system.exponent === 1;
  }

  /** After a (re)start at time t: show the stepper's starting chart. */
  private beginCharts(t: number): void {
    this.pendingCharts = [];
    this.stepChart = this.stepper instanceof RegularizedStepper ? this.stepper.chart : null;
    this.showChart(this.stepChart, t);
  }

  /** Join the regularized pair (if any) and report the chart. */
  private showChart(chart: Pair | null, t: number): void {
    this.view.setLink(chart);
    if (this.stepper instanceof RegularizedStepper) this.options.onChart?.(chart, t);
  }

  /** Start watching for syzygies from the start of a period (or run); report a start on one. */
  /** A section crossing reached by the animation: its flash (if any), then report it. */
  private showCrossing(c: Crossing): void {
    const sec = this.options.section!, f = sec.flash?.(c);
    if (f) for (const [x0, y0, x1, y1] of f.segments) this.view.flashLine(x0, y0, x1, y1, { ...(f.color ? { color: f.color } : {}), ...(f.ms ? { ms: f.ms } : {}) });
    sec.onCrossing(c);
  }

  /** Start watching for crossings of the general section (options.section), if any. */
  private beginSection(y: Float64Array): void {
    this.pendingCrossings = [];
    const sec = this.options.section;
    this.sectionEvents = sec ? new EventLocator(sec.event, y.length) : null;
    this.sectionEvents?.begin(0, y);
  }

  private beginSyzygies(y: Float64Array): void {
    this.pendingSyzygies = [];
    this.skipSyzygiesBefore = -Infinity;
    if (this.syzygies === null) return;
    const s = this.syzygies.begin(0, y);
    if (s !== null) {
      this.showSyzygy(s);
      this.skipSyzygiesBefore = 1e-7 * (this.loop?.period ?? 1);
    }
  }

  /** Flash the line through the bodies at syzygy s (in the drawn frame, unless lines are off) and report it. */
  private showSyzygy(s: Syzygy): void {
    if (!this.syzygyLines) { this.options.onSyzygy?.(s); return; }
    const q = new Float64Array(s.y.length), a = this.drawAngle(s.t);
    if (a === 0) q.set(s.y); else this.system!.rotateAboutCenterOfMass(s.y, a, q);
    // Through the two outer bodies (the pair other than the middle body), extended
    // past each by SYZYGY_LINE_EXTEND times their separation.
    const [i, j] = ([[1, 2], [0, 2], [0, 1]] as const)[s.middle], e = SYZYGY_LINE_EXTEND;
    const dx = q[2 * j]! - q[2 * i]!, dy = q[2 * j + 1]! - q[2 * i + 1]!;
    const style = this.options.syzygyStyle ? this.options.syzygyStyle(s) : this.codedSyzygies ? { color: "#ffffff", ms: CODED_FLASH_MS } : {};
    if (style !== null) this.view.flashLine(q[2 * i]! - e * dx, q[2 * i + 1]! - e * dy, q[2 * j]! + e * dx, q[2 * j + 1]! + e * dy, style);
    this.options.onSyzygy?.(s);
  }

  /** Flash a line through the bodies at each syzygy (true, the default) or not: syzygies are still detected and reported. */
  setSyzygyLines(on: boolean): void {
    this.syzygyLines = on;
  }

  /** Draw each syzygy line white, wide and fading slowly (true: the word's letters carry the colors), or neutral and quick (false). */
  setCodedSyzygies(coded: boolean): void {
    this.codedSyzygies = coded;
  }

  /** Draw the trails as dots at the accepted integrator steps (true) or as curves (false). */
  setShowSteps(show: boolean): void {
    this.view.setDotsVisible(show);
  }

  /** Time units per second of wall-clock time. */
  setSpeed(speed: number): void {
    this.speed = speed;
  }

  /** The angle to turn the state at time t (within a period) by before drawing it. */
  private drawAngle(t: number): number {
    const l = this.loop;
    return l !== null && l.frame === "rotating" && l.rotation !== undefined ? (-l.rotation * t) / l.period : 0;
  }

  private frame(now: number): void {
    // The clock starts at the first frame's own timestamp.
    const dt = this.lastFrame === null ? 0 : Math.min(Math.max(0, (now - this.lastFrame) / 1000), 0.1);
    this.lastFrame = now;
    const { system, stepper, trace } = this;
    if (system !== null && stepper !== null && trace !== null && this.status === "ok") {
      let target = this.simT + this.speed * dt;
      const span = Math.max(this.bounds.xmax - this.bounds.xmin, this.bounds.ymax - this.bounds.ymin);
      const draw = (t: number, s: Float64Array, out: Float64Array) => {
        const a = this.drawAngle(t);
        if (a === 0) out.set(s); else system.rotateAboutCenterOfMass(s, a, out);
      };
      const dot = new Float64Array(this.y.length);
      const emit = (t: number, s: Float64Array) => {
        while (this.pendingSyzygies.length > 0 && this.pendingSyzygies[0]!.t <= t) this.showSyzygy(this.pendingSyzygies.shift()!);
        while (this.pendingCrossings.length > 0 && this.pendingCrossings[0]!.t <= t) this.showCrossing(this.pendingCrossings.shift()!);
        while (this.pendingCharts.length > 0 && this.pendingCharts[0]!.t <= t) {
          const c = this.pendingCharts.shift()!;
          this.showChart(c.chart, c.t);
        }
        while (this.pendingSteps.length > 0 && this.pendingSteps[0]!.t <= t) {
          const p = this.pendingSteps.shift()!;
          draw(p.t, p.y, dot);
          this.view.pushDot(dot, p.regularized);
        }
        draw(t, s, this.y);
        this.view.push(this.y);
        this.options.onSample?.(this.y, t);
      };
      // Trail samples come from dense output (spaced by distance); each accepted
      // step also gets a dot, so the integrator's actual steps can be shown.
      const opts = {
        ds: 0.003 * span, dtMax: 0.05, positions: 2 * system.bodies,
        onStep: () => {
          // The chart this step was taken in; a change shows from the step's start.
          const chart = stepper instanceof RegularizedStepper ? stepper.lastChart : null;
          if (!samePair(chart, this.stepChart)) {
            this.pendingCharts.push({ t: stepper.tPrev, chart });
            this.stepChart = chart;
          }
          this.pendingSteps.push({ t: stepper.t, y: stepper.y.slice(), regularized: chart !== null });
          if (this.sectionEvents !== null) {
            const dir = this.options.section!.direction;
            for (const c of this.sectionEvents.scan(stepper)) if (c.t > 1e-9 && (dir === undefined || c.direction === dir)) this.pendingCrossings.push(c);
          }
          if (this.syzygies === null) return;
          // Keep this period's syzygies: after a start syzygy's echo, before T − δ.
          const end = this.loop !== null ? this.loop.period * (1 - 1e-7) : Infinity;
          for (const z of this.syzygies.scan(stepper)) if (z.t >= this.skipSyzygiesBefore && z.t < end) this.pendingSyzygies.push(z);
        },
      };
      // Finish each full period exactly, then start over (no drift).
      const loop = this.loop;
      while (loop !== null && target >= loop.period && this.status === "ok") {
        this.status = traceTo(stepper, loop.period, trace, emit, opts);
        if (this.status !== "ok") break;
        // Where the orbit should be now: R(θ) times where this period started.
        // (The stepper may have stepped past T; y(T) comes from dense output.)
        const theta = loop.rotation ?? 0;
        system.rotateAboutCenterOfMass(this.start0, theta, this.next);
        stepper.interpolate(loop.period, dot);
        let closure = 0;
        for (let k = 0; k < this.next.length; k++) closure = Math.max(closure, Math.abs(dot[k]! - this.next[k]!));
        loop.onPeriod?.(closure);
        // Inertial frame: carry on from R(θ) y(0). Rotating frame: back to y(0).
        if (loop.frame !== "rotating") this.start0.set(this.next);
        stepper.reset(0, this.start0);
        trace.begin(0, this.start0);
        this.pendingSteps = []; // steps past T belong to the discarded continuation
        this.beginSyzygies(this.start0);
        this.beginSection(this.start0);
        this.beginCharts(0);
        target -= loop.period;
        this.periods += 1;
      }
      if (this.status === "ok") this.status = traceTo(stepper, target, trace, emit, opts);
      this.simT = target;
      // The inertial axes, seen from the rotating frame: R(−θ (k + t/T)) after k periods.
      if (loop !== null) this.view.setAxesAngle(this.drawAngle(target) - (loop.frame === "rotating" ? (loop.rotation ?? 0) * this.periods : 0));
      if (this.status !== "ok") {
        this.overlay.hidden = false;
        this.overlay.textContent = stopMessage(system, stepper.t, stepper.y, this.status);
      }
    }
    this.view.render();
    requestAnimationFrame((t) => this.frame(t));
  }
}
