// The 3:4:2 progenitor's island, İ = 0 section (../../section/NOTES.md): masses 3, 4, 2, starts at
// rest (A = 3 at (−½, 0), B = 4 at (½, 0), C = 2 at (x, y), scaled to E = −M^{5/3}/2), Ivan
// Hristov's map. Section: the maxima of the moment of inertia (İ = 0, going + → −); the map is the
// first return. Coordinates: the shape z = −½ + (q_C − q_A)/(q_B − q_A) and its rate, (x′, y′, ẋ′, ẏ′);
// at a rest, (x′, y′) is the start (x, y).

import { freeFallStart } from "../../src/index.ts";
import { ENERGY, IVAN, MASSES, sectionRun, shape, system } from "../../src/sections/brake-342.ts";
import type { Scene } from "../../viz/section/scene.ts";
import maskUrl from "../../data/island/island-234.png?url";

const RETURNS = 10000; // the survey's crossings per start
const m = system.masses;
const Idot = (s: Float64Array) => { let d = 0; for (let i = 0; i < 3; i++) d += m[i]! * (s[2 * i]! * s[6 + 2 * i]! + s[2 * i + 1]! * s[7 + 2 * i]!); return 2 * d; };
const Iddot = (s: Float64Array) => 4 * system.kineticEnergy(s.subarray(6)) - 2 * system.forceFunction(s.subarray(0, 6));
const span = (y: Float64Array) => Math.max(Math.hypot(y[2]! - y[0]!, y[3]! - y[1]!), Math.hypot(y[4]! - y[0]!, y[5]! - y[1]!), Math.hypot(y[4]! - y[2]!, y[5]! - y[3]!));

export const island: Scene = {
  key: "island",
  title: "Periodic Brake Orbit Search",
  mapTitle: "starts at rest (C at (x, y)) · solid: never seen to escape",
  sectionTitle: "section İ = 0 · the map's returns",

  masses: MASSES,
  start: (x, y) => freeFallStart(system, x, y, ENERGY).y0,

  planeNames: ["x", "y"],
  // The picture's rectangle, 0.0625 ≤ x ≤ 0.089, 0 ≤ y ≤ 0.0425, one cell per 2 × 2 of its pixels.
  grid: { x0: 0.0625, y0: 0, step: 0.00003125, nx: 849, ny: 1361 },
  mapShape: "tall",
  frame: { x0: 0.0625, x1: 0.089, y0: 0, y1: 0.0425 },
  landmarks: [{ name: "H1", x: IVAN.H1.x, y: IVAN.H1.y }, { name: "H2", x: IVAN.H2.x, y: IVAN.H2.y }],
  presets: [
    { name: "H1", x: IVAN.H1.x, y: IVAN.H1.y, title: "Stable periodic orbit H1 (14 returns per period)" },
    { name: "H2", x: IVAN.H2.x, y: IVAN.H2.y, title: "Stable periodic orbit H2 (16 returns per period)" },
  ],
  initial: { x: 0.07725, y: 0.003 }, // a stable start next to the progenitor

  event: { g: (_t, y) => Idot(y), slope: (_t, y) => Iddot(y) },
  direction: -1, // maxima of I
  perReturn: 1,
  crossingName: ["return", "returns"],
  coords: (y) => shape(y),
  coordNames: ["x′", "y′", "ẋ′", "ẏ′"],
  views: [
    { pair: [0, 2], label: "(x′, ẋ′)" }, { pair: [1, 3], label: "(y′, ẏ′)" }, { pair: [0, 1], label: "(x′, y′)" },
    { pair: [2, 3], label: "(ẋ′, ẏ′)" }, { pair: [0, 3], label: "(x′, ẏ′)" }, { pair: [1, 2], label: "(y′, ẋ′)" },
  ],
  // With c = 0 and İ = 0 the only motion left is the change of shape: at rest ⇔ (ẋ′, ẏ′) = 0.
  zeroVelocity: { rates: [2, 3], near: 0.003 },
  maxReturns: RETURNS,

  liveReturns: 100000, // drawn as they come (≈ 2 min for all); a new launch stops it
  run(x, y, returns, onPoint) {
    const r = sectionRun(x, y, returns, { onPoint }), points = new Float32Array(4 * r.points.length);
    r.points.forEach((p, k) => points.set(p, 4 * k));
    return { points, fate: r.stopped === "returns" ? "stable" : r.stopped === "escape" ? "escape" : "other", crossings: r.points.length - 1 };
  },
  // The survey's escape: a pair more than 20 times as far apart as the start's widest pair.
  stopHere: (y, fate, y0) => fate === "escape" && span(y) > 20 * span(y0),
  stopper: "The survey's run",
  fateWords: (f) => (f === "escape" ? "escape: a pair 20 times farther apart than at the start" : f === "stable" ? "stable" : "stopped"),

  orbitExtent: 1.35, // A starts at −1.22
  /** The triangle of the three bodies at the maximum of I. */
  flash: (y) => [[y[0]!, y[1]!, y[2]!, y[3]!], [y[2]!, y[3]!, y[4]!, y[5]!], [y[4]!, y[5]!, y[0]!, y[1]!]],
  describeStart: (x, y) => `C at rest at (${x.toFixed(5)}, ${y.toFixed(5)}); A and B at ∓½, all scaled to the energy`,
  info: `
    <h3>The problem</h3>
    <p>Three bodies A, B, C with masses 3, 4, 2, zero angular momentum and energy −M<sup>5/3</sup>/2 (M = 9), which makes the average time between returns 1.</p>
    <h3>The section</h3>
    <p>A return is a <b>maximum of the moment of inertia I</b>: İ crosses zero from + to −. Every moment the bodies are all at rest is such a maximum, so brake orbits start on the section. A point of the section is the shape of the triangle, z = −½ + (q<sub>C</sub> − q<sub>A</sub>)/(q<sub>B</sub> − q<sub>A</sub>) = x′ + i y′, together with its rate of change (ẋ′, ẏ′). Stable orbits fill 2-tori in this 4D section. The green set is where ẋ′ = ẏ′ = 0 (all at rest).</p>
    <h3>Initial conditions</h3>
    <p>All three bodies at rest: A and B at −½ and ½, C at (x, y), then scaled to the energy. <b>Solid:</b> the black region of the paper's escape-time picture of the island, where no body was seen to escape. Isolated black specks of that picture, under 100 of its pixels, are left out. Dots: two stable periodic orbits, H1 and H2.</p>
    <h3>Buttons</h3>
    <p>H1 and H2 launch the two periodic orbits; in the section they return to the same 14 and 16 points.</p>
    <h3>How it's computed</h3>
    <p>Newton's equations, integrated in double precision at tolerance 10⁻¹². When two bodies come close, that pair is switched to regularized coordinates until they separate. Rerunning about 1 300 initial conditions with a global regularization gives the same pictures; only initial conditions on the edge of the stable region can change.</p>`,

  // The map: data/island/island-234.png, which scripts/island-map.ts cuts from the black region of the
  // escape-time picture of the paper's figure "island times" (it keeps the black pieces of at least 100
  // pixels and prints this frame). Tori are computed live.
  data: {
    mask: maskUrl, i0: -3938.1, sx: 63004.3, j0: 2677.4, sy: 63005.7,
    words: { dark: "in the island: never seen to escape", light: "outside the island" },
  },
};
