// Free-fall (brake) orbits, equal masses: bodies at rest at (−1/2, 0), (1/2, 0), (x, y),
// scaled to energy E = −1 (positions × U, see freeFallStart), so (x, y) only picks
// the starting shape. Click (x, y) in the region x ≥ 0, y ≥ 0, (x + 1/2)² + y² ≤ 1
// to integrate it live, in the center-of-mass frame, in a view sized to the start.
// The scaled motion is λ^{3/2} times slower (λ = U); playback is sped up by the
// same factor, so every start animates at its natural pace.
// "regularize" (on by default): integrate with RegularizedStepper, which switches to Levi-Civita
// coordinates for a pair of bodies while that pair is close (its distance under
// 0.1 of the distance to the third body; back to Cartesian above 0.2). The badge
// shows the chart being drawn, a line joins the regularized pair, the corner log
// lists the switches, and in "steps" mode the steps taken in Levi-Civita
// coordinates are drawn in the text color. Orbits through near-collisions that
// stop without it carry on with it.
// At each syzygy the line through the bodies (flashed if "syzygy lines" is on) has a direction (a line
// through the center of mass, so a point of RP¹), which is left as a mark on the circle
// in the corner of the triangle: a dot in the color of the middle body, or, for
// a near-collision, a ✕ in the colors of the colliding pair. A near-collision is
// a syzygy whose closest pair is under COLLISION_DISTANCE apart; it gives a quick
// run of syzygies (the pair swings past the line), merged into one ✕.
// "syzygy lines" (off by default, ?lines=1) also flashes the line through the bodies at
// each syzygy in the orbit view; the marks on the circle are made either way.
// Optional URL parameters: ?x=…&y=…&speed=<multiplier>&tol=<tolerance>&steps=1&reg=0&lines=1

import "../../viz/viz.css";
import "../../viz/page.css";
import { domainBoundary, freeFallStart, inDomain, initialState, NBodySystem, syzygyLineAngle, type InitialConditionSet, type Pair, type Syzygy } from "../../src/index.ts";
import { RegionPicker } from "../../viz/region-picker.ts";
import { LiveOrbit } from "../../viz/live-orbit.ts";
import { Rp1View } from "../../viz/rp1-view.ts";

const MASSES = [1, 1, 1];
const ENERGY = -1;
const VIEW_FACTOR = 2.5; // view half-width, in units of the start's largest distance from the center of mass
// Near-collisions, in the units of energy −1, where a start's size is of order 1.
const COLLISION_DISTANCE = 1e-2; // closest pair at a syzygy under this: a near-collision
const ENCOUNTER_TIME = 1e-2;     // near-collision syzygies of the same pair this close in time: one encounter

const params = new URLSearchParams(location.search);
const speedFactor = Number(params.get("speed") ?? 1);
const regBox = document.getElementById("regularize") as HTMLInputElement;
regBox.checked = params.get("reg") !== "0";
const badge = document.getElementById("chart")!, switchLog = document.getElementById("switches")!;
const MAX_LOG = 8;
const rp1 = new Rp1View(document.getElementById("rp1")!);
const live = new LiveOrbit(document.getElementById("orbit")!, document.getElementById("overlay")!, {
  speed: speedFactor,
  tolerance: Number(params.get("tol") ?? 1e-12),
  trailLength: 2000,
  showSteps: params.get("steps") === "1",
  regularize: regBox.checked,
  onChart: showChart,
  onSyzygy: markSyzygy,
});

/** The last syzygy marked (or merged), to merge the syzygies of one near-collision. */
let lastSyzygy: { t: number; i: number; j: number; collision: boolean } | null = null;
function markSyzygy(z: Syzygy): void {
  const { i, j, distance } = system.closestPair(z.y.subarray(0, 6)), collision = distance < COLLISION_DISTANCE;
  const l = lastSyzygy, sameEncounter = collision && l !== null && l.collision && l.i === i && l.j === j && z.t - l.t < ENCOUNTER_TIME;
  lastSyzygy = { t: z.t, i, j, collision };
  if (sameEncounter) return;
  if (collision) rp1.addCollision(syzygyLineAngle(z.y), i, j);
  else rp1.add(syzygyLineAngle(z.y), z.middle);
}

/** The badge shows the chart being drawn; every change after the start goes in the log. */
function showChart(chart: Pair | null, t: number): void {
  const name = chart === null ? "Cartesian" : `Levi-Civita, bodies ${chart[0] + 1}–${chart[1] + 1}`;
  badge.textContent = name;
  badge.classList.toggle("lc", chart !== null);
  if (t === 0) return;
  const li = document.createElement("li");
  li.textContent = `t = ${t.toFixed(3)} → ${name}`;
  switchLog.append(li);
  while (switchLog.children.length > MAX_LOG) switchLog.firstElementChild!.remove();
}

// "steps": draw the trails as dots at the integrator's accepted steps instead of
// curves (which are drawn from dense output between steps). Also ?steps=1.
const linesBox = document.getElementById("lines") as HTMLInputElement;
linesBox.checked = params.get("lines") === "1";
live.setSyzygyLines(linesBox.checked);
linesBox.addEventListener("change", () => live.setSyzygyLines(linesBox.checked));
const stepsBox = document.getElementById("steps") as HTMLInputElement;
stepsBox.checked = params.get("steps") === "1";
stepsBox.addEventListener("change", () => live.setShowSteps(stepsBox.checked));
// Toggling regularization restarts the current orbit.
regBox.addEventListener("change", () => {
  live.setRegularize(regBox.checked);
  launch(current.x, current.y);
});
const system = new NBodySystem({ masses: MASSES });

// The Anosova domain (src/coords/anosova.ts). Its boundary: the x-axis from (0, 0) to (1/2, 0), the
// arc of radius 1 about (−1/2, 0) up to (0, √3/2), then down the y-axis.
const inRegion = inDomain, boundary = domainBoundary(60);

// Known periodic orbits: Li & Liao, the equal-mass ones (Table A1).
const files = import.meta.glob<InitialConditionSet>("../../data/ics/li-liao-2018-free-fall.json", { eager: true, import: "default" });
const table = Object.values(files)[0]!;
const points = table.orbits.filter((ic) => ic.masses?.every((m) => m === 1) ?? true).map((ic) => {
  const { y0 } = initialState(table, ic);
  return { label: ic.name.replace(/ \(.*\)$/, ""), x: y0[4]!, y: y0[5]! }; // "F15 (1, 1, 1)" → "F15"
});

let current = { x: 0, y: 0 };
function launch(x: number, y: number): void {
  current = { x, y };
  const { y0, scale } = freeFallStart(system, x, y, ENERGY);
  let r = 0;
  for (let i = 0; i < 3; i++) r = Math.max(r, Math.hypot(y0[2 * i]!, y0[2 * i + 1]!));
  const R = VIEW_FACTOR * r;
  live.setSpeed(speedFactor * scale ** 1.5);
  switchLog.replaceChildren();
  rp1.clear();
  lastSyzygy = null;
  badge.textContent = "plain DOP853";
  badge.classList.remove("lc");
  live.start(MASSES, y0, { xmin: -R, xmax: R, ymin: -R, ymax: R }); // with regularize, this sets the badge
  picker.setCurrent(x, y);
  const url = new URL(location.href);
  url.searchParams.set("x", String(x));
  url.searchParams.set("y", String(y));
  if (regBox.checked) url.searchParams.delete("reg"); else url.searchParams.set("reg", "0");
  history.replaceState(null, "", url);
}

const picker = new RegionPicker(document.getElementById("picker")!, {
  xRange: [-0.06, 0.62],
  yRange: [-0.06, 0.92],
  boundary,
  contains: inRegion,
  points,
  tick: 0.1,
  grid: false,
  onPick: (x, y) => launch(x, y),
});

// Start at the URL's point, or at F15 (a periodic orbit with no close encounters).
const f15 = points.find((p) => p.label === "F15")!;
const px = Number(params.get("x")), py = Number(params.get("y"));
if (params.has("x") && params.has("y") && inRegion(px, py)) launch(px, py);
else launch(f15.x, f15.y);
