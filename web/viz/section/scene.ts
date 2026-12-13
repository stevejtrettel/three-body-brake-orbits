// A scene: everything problem-specific about a Poincaré-section demo (slop/prototypes/section-demo/NOTES.md §1). The panels
// (starts map, section view, orbit) and the page know only this interface; each problem (the
// figure eight, the 3:4:2 progenitor, …) is one file in scenes/.

import type { EventFunction } from "../../src/index.ts";

/** The lattice the starts are drawn on: cell (i, j) at x = x0 + i·step, y = y0 + j·step (pack.ts). */
export interface Grid { readonly x0: number; readonly y0: number; readonly step: number; readonly nx: number; readonly ny: number }

/** How a run ended. "stable": it lasted all the returns asked for. */
export type Fate = "stable" | "collision" | "escape" | "other";

/** One section point: the scene's four coordinates. */
export type SectionPoint = [number, number, number, number];

/** The result of one section run (in a worker, or in a survey). */
export interface Run {
  /** The start and then one point per return, flattened: [c₀, c₁, c₂, c₃]… */
  readonly points: Float32Array;
  readonly fate: Fate;
  /** Section crossings completed before the run stopped. */
  readonly crossings: number;
}

/**
 * A picture of the stable region, used as the map when there is no survey of starts: the plane
 * point (x, y) is the picture's pixel (i, j) = (i0 + sx·x, j0 − sy·y), rounded, and a dark pixel is
 * a stable start. Every lattice cell is then a start at its own centre, and `words` say what the
 * picture's run found for a dark and for a light pixel (shown in the map's readout).
 */
export interface MaskData {
  readonly mask: string;
  readonly torus?: undefined; // a picture has no stored tori
  readonly i0: number; readonly sx: number; readonly j0: number; readonly sy: number;
  readonly words: { readonly dark: string; readonly light: string };
}

export interface Scene {
  readonly key: string;
  /** Page title and the panels' titles. */
  readonly title: string;
  readonly mapTitle: string;
  readonly sectionTitle: string;

  // --- the system -------------------------------------------------------------------------------
  readonly masses: readonly number[];
  /** The initial state [q | v] of the start at the plane point (x, y). */
  start(x: number, y: number): Float64Array;

  // --- the starts plane (the map) ------------------------------------------------------------------
  /** Names of the plane's coordinates, e.g. ["ẋ₃", "ẏ₃"]. */
  readonly planeNames: readonly [string, string];
  readonly grid: Grid;
  /** "tall": the map is a tall column at the left of the page, for a plane region taller than wide. Otherwise it sits above the orbit. */
  readonly mapShape?: "tall";
  /** The view the map opens on (and double-click returns to). */
  readonly frame: { readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number };
  /** Marked points (a dot each), e.g. the periodic orbit. */
  readonly landmarks: readonly { readonly name: string; readonly x: number; readonly y: number }[];
  /** Launch buttons in the header. */
  readonly presets: readonly { readonly name: string; readonly x: number; readonly y: number; readonly title: string; /** precomputed stable run (pack-presets.ts) */ readonly stored?: { readonly url: string; readonly returns: number } }[];
  /** The start shown when the page opens. */
  readonly initial: { readonly x: number; readonly y: number };

  // --- the section -------------------------------------------------------------------------------
  /** Its crossings are the zeros of event.g (in `direction` only, if given). */
  readonly event: EventFunction;
  readonly direction?: 1 | -1;
  /** Crossings per return of the map (the eight: 6 syzygies; the progenitor: 1). */
  readonly perReturn: number;
  /** What a crossing is called, singular and plural: ["syzygy", "syzygies"]. */
  readonly crossingName: readonly [string, string];
  /** The section point of a state at a crossing. */
  coords(y: Float64Array): SectionPoint;
  readonly coordNames: readonly [string, string, string, string];
  /** The 2D views offered (pairs of coordinate indices), the first being the default. */
  readonly views: readonly { readonly pair: readonly [number, number]; readonly label: string }[];
  /**
   * The zero-velocity set inside the section, if the scene shows it: the section points where the
   * two coordinates `rates` vanish (the island: shape rate (ẋ′, ẏ′) = 0, every rest). Drawn as a
   * faint reference; torus points within `near` × the torus's rate span of it are highlighted.
   */
  readonly zeroVelocity?: { readonly rates: readonly [number, number]; readonly near: number };
  /** Returns asked for in the survey (a "stable" start lasted all of them). */
  readonly maxReturns: number;

  // --- runs and stops ----------------------------------------------------------------------------
  /** A section run of a start for `returns` returns, with the survey's stopping rules: used by the live torus source. */
  run(x: number, y: number, returns: number, onPoint?: (p: SectionPoint) => void): Run;
  /** Returns computed for a live torus (fewer than the survey's where a full run takes too long in a browser). */
  readonly liveReturns: number;
  /** During the animation, past the survey's last crossing: is this drawn state where it stopped? (y0: the start.) */
  stopHere(y: Float64Array, fate: Fate, y0: Float64Array): boolean;
  /** "Simó's run" or "The survey's run": who stopped it, for the note. */
  readonly stopper: string;
  /** Plain words for a fate, e.g. "near-collision: two bodies within 10⁻⁶". */
  fateWords(fate: Fate): string;

  // --- drawing -----------------------------------------------------------------------------------
  /** Half-width of the orbit view, in the system's units. */
  readonly orbitExtent: number;
  /** Segments [x0, y0, x1, y1] to flash in the orbit at a crossing (the eight: the line through the collinear bodies; the island: the triangle), or null. */
  flash(y: Float64Array): [number, number, number, number][] | null;
  /** A line under the initial-condition preview, e.g. "v₃ = (…), v₁ = v₂ = −½ v₃". */
  describeStart(x: number, y: number): string;
  /** The info panel's text (HTML). */
  readonly info: string;

  // --- data --------------------------------------------------------------------------------------
  /** Where the packed starts file lives (relative to the page, or absolute), and (local survey data only) the stored tori; or a
   *  picture of the stable region to draw instead (MaskData); null: no data, everything computed live. */
  readonly data: { readonly starts: string; readonly torus?: (id: number) => string } | MaskData | null;
}
