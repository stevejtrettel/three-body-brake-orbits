// The figure eight, Simó's section (../../eight-section/NOTES.md, Simó 2002): equal masses 1/3,
// h = −½, c = 0. Section 𝒞: every syzygy (collinear moment), both directions; the map is the 6th
// return. Starts on his slice 𝒞₂ (v₁ = v₂ = −½v₃, the Euler configuration), by v₃ = (ẋ₃, ẏ₃).

import { signedArea, signedAreaRate } from "../../src/index.ts";
import { MASSES, PASSAGES_PER_MAP, SIMO, SIMO_DATA, sectionCoords, sectionRun, startState } from "../../src/sections/figure-eight.ts";
import type { Fate, Scene } from "../../viz/section/scene.ts";
import startsUrl from "../../data/section/figure-eight/starts.bin?url";

const pairDistances = (y: Float64Array) => [[0, 1], [0, 2], [1, 2]].map(([i, j]) => Math.hypot(y[2 * j!]! - y[2 * i!]!, y[2 * j! + 1]! - y[2 * i! + 1]!));

export const eight: Scene = {
  key: "eight",
  title: "The figure eight: Simó's section",
  mapTitle: "initial velocity v₃ · solid: stable, shaded: lost",
  sectionTitle: "section 𝒞 · the map's returns",

  masses: MASSES,
  start: startState,

  planeNames: ["ẋ₃", "ẏ₃"],
  grid: { x0: 0.35, y0: 0.95, step: 0.0025, nx: 441, ny: 201 }, // the survey's grid + fine phases
  frame: { x0: 0.35, x1: 1.45, y0: 1.0, y1: 1.4 }, // Simó's fig. 2
  // Simó's orbits E and H3, and the five sample points of his fig. 4 (src/sections/figure-eight.ts).
  landmarks: [
    { name: "E", x: SIMO.E.x, y: SIMO.E.y }, { name: "H3", x: SIMO.H3.x, y: SIMO.H3.y },
    ...SIMO_DATA.map((d, k) => ({ name: String(k + 1), x: d.x, y: d.y })),
  ],
  presets: [
    { name: "E", x: SIMO.E.x, y: SIMO.E.y, title: "Launch the figure eight itself" },
    { name: "H3", x: SIMO.H3.x, y: SIMO.H3.y, title: "Launch H3, Simó's hyperbolic–elliptic periodic orbit" },
    ...SIMO_DATA.map((d, k) => ({ name: String(k + 1), x: d.x, y: d.y, title: `Launch Simó's sample point ${k + 1} of his fig. 4, v₃ = (${d.x}, ${d.y})` })),
  ],
  initial: { x: 0.78, y: 1.18 }, // Simó's data 3

  event: { g: (_t, y) => signedArea(y), slope: (_t, y) => signedAreaRate(y) },
  perReturn: PASSAGES_PER_MAP,
  crossingName: ["syzygy", "syzygies"],
  coords: (y) => sectionCoords(y),
  coordNames: ["ẋ₂", "ẏ₂", "ẋ₃", "ẏ₃"],
  views: [
    { pair: [2, 3], label: "(ẋ₃, ẏ₃)" }, { pair: [0, 1], label: "(ẋ₂, ẏ₂)" },
    { pair: [0, 2], label: "(ẋ₂, ẋ₃)" }, { pair: [1, 3], label: "(ẏ₂, ẏ₃)" }, { pair: [0, 3], label: "(ẋ₂, ẏ₃)" }, { pair: [1, 2], label: "(ẏ₂, ẋ₃)" },
  ],
  maxReturns: 5000,

  liveReturns: 100000, // drawn as they come (≈ 40 s for all); a new launch stops it
  run(x, y, returns, onPoint) {
    const r = sectionRun(x, y, PASSAGES_PER_MAP * returns, { onPoint }), points = new Float32Array(4 * r.points.length);
    r.points.forEach((p, k) => points.set(p, 4 * k));
    const fate: Fate = r.stopped === "returns" ? "stable" : r.stopped === "collision" ? "collision" : r.stopped === "escape" ? "escape" : "other";
    return { points, fate, crossings: r.passages };
  },
  // Simó's stops are a pair within 1e-6 or beyond 10; the drawn states are sampled, so a pair
  // within 1e-3 marks the near-collision.
  stopHere(y, fate) {
    const d = pairDistances(y);
    return (fate === "collision" && Math.min(...d) < 1e-3) || (fate === "escape" && Math.max(...d) > 10);
  },
  stopper: "Simó's run",
  fateWords: (f) => (f === "collision" ? "near-collision: two bodies within 10⁻⁶" : f === "escape" ? "near-escape: two bodies more than 10 apart" : f === "stable" ? "stable" : "stopped"),

  orbitExtent: 0.62, // the eight at h = −½ spans about ±0.55
  /** The line through the three (collinear) bodies, past the outer two by half their separation. */
  flash(y) {
    const d = pairDistances(y), far = d.indexOf(Math.max(...d)), [i, j] = ([[0, 1], [0, 2], [1, 2]] as const)[far]!;
    const dx = y[2 * j]! - y[2 * i]!, dy = y[2 * j + 1]! - y[2 * i + 1]!;
    return [[y[2 * i]! - 0.5 * dx, y[2 * i + 1]! - 0.5 * dy, y[2 * j]! + 0.5 * dx, y[2 * j + 1]! + 0.5 * dy]];
  },
  describeStart: (x, y) => `v₃ = (${x.toFixed(4)}, ${y.toFixed(4)}),  v₁ = v₂ = −½ v₃`,
  info: `
    <h3>The section and the map</h3>
    <p>Three equal masses (1/3 each), energy h = −½, angular momentum 0. The section 𝒞 is every moment the bodies are collinear (a syzygy). A point of 𝒞 is the velocities (ẋ₂, ẏ₂, ẋ₃, ẏ₃) with the line rotated to the x-axis, m₁ left of m₂: 4 numbers, which with h and c fix the state. The eight crosses 𝒞 six times per period, so the map is the <i>6th</i> return (one return = 6 syzygies), and the eight is a fixed point of it. Orbits near the eight fill 2D tori in this 4D section; the right panel shows a 2D or 3D projection.</p>
    <h3>The starts</h3>
    <p>Simó's 2D slice 𝒞₂ of 𝒞: v₁ = v₂ = −½ v₃, which forces the Euler configuration (m₃ at the center). Each point is a start, labelled by v₃ = (ẋ₃, ẏ₃). <b>Solid:</b> stable: survives 30 000 syzygies, i.e. 5000 returns. <b>Shaded:</b> lost: the run was stopped (as Simó does) at a <i>near-collision</i> (two bodies within 10⁻⁶) or a <i>near-escape</i> (two bodies more than 10 apart); shading toward solid the longer it lasted. These are stopping rules, not proofs: nothing after the stop is computed. The dot is the eight. This is his fig. 2, on a 0.0025 grid.</p>
    <p class="note">Simó's text prints ẏ₂ = ½ẏ₃ for 𝒞₂; his own data for the eight needs ẏ₂ = −½ẏ₃, which is what we use.</p>
    <h3>The buttons</h3>
    <p><b>E</b> launches the figure eight itself: a fixed point of the map, so its torus is a single dot. <b>H3</b> launches Simó's hyperbolic–elliptic periodic orbit. <b>1</b> to <b>5</b> launch the five sample points of his fig. 4. Each is also a dot on the starts.</p>
    <h3>How it's computed</h3>
    <p>8th-order Runge–Kutta (DOP853), switching to Levi-Civita coordinates near close approaches, tolerance 10⁻¹²; syzygies located exactly (zeros of the signed area). Over 5000 returns energy is kept to ~2·10⁻⁸; individual points drift along the torus by ≲ 10⁻⁵, the tori themselves are exact to the eye. All five of Simó's sample tori reproduce his figures.</p>
    <p class="ref">C. Simó, <i>Dynamical properties of the figure eight solution of the three-body problem</i>, in Celestial Mechanics (Chenciner et al., eds.), Contemp. Math. 292, AMS (2002), 209–228.</p>`,

  data: { starts: startsUrl }, // data/section/figure-eight/starts.bin, the survey's packed starts; tori are computed live
};
