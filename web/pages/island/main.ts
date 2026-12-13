// The 3–4–2 stable island (see data/decay/README.md). Two decay-time maps of free fall,
// computed by slop/decay-map.ts: the whole triangle for each of the six placements of the
// masses 3, 4, 2 at A = (−1/2, 0), B = (1/2, 0), C = (x, y), and a zoom on the white island
// that appears for A = 3, B = 4, C = 2. Click a pixel on either map to integrate that start
// live (switching Levi-Civita regularization: the orbits in the island pass within ~1e-5 of
// a collision). Starts are scaled to the energy E = −M^{5/3}/2 (M = total mass), where the
// mean crossing time τ = M^{5/2} / (2|E|)^{3/2} is 1, so the clock reads in τ.
// Optional URL parameters: ?x=…&y=…&p=<placement index>&speed=<τ per second>

import triangleUrl from "../../data/decay/triangle-342.json?url";
import islandUrl from "../../data/decay/island-342.json?url";
import "../../viz/viz.css";
import "../../viz/page.css";
import { freeFallStart, NBodySystem } from "../../src/index.ts";
import { DecayMapView, describeOutcome, LEGEND, type DecayMapData, type DecayPoint } from "../../viz/decay-map-view.ts";
import { LiveOrbit } from "../../viz/live-orbit.ts";
import { currentTheme, onThemeChange } from "../../viz/theme.ts";

const VIEW_FACTOR = 2.5; // view half-width, in units of the start's largest distance from the center of mass
const $ = (id: string) => document.getElementById(id)!;
const params = new URLSearchParams(location.search);

const [triangle, island] = await Promise.all([triangleUrl, islandUrl].map(async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`could not load ${url} (${r.status}); see data/decay/README.md`);
  return (await r.json()) as DecayMapData;
})) as [DecayMapData, DecayMapData];

const sameMasses = (a: readonly number[], b: readonly number[]) => a.every((m, k) => m === b[k]);
const label = (m: readonly number[]) => `A = ${m[0]}, B = ${m[1]}, C = ${m[2]}`;
const ISLAND_MASSES = island.panels[0]!.masses;

// --- the orbit --------------------------------------------------------------------------------

const speedSelect = $("speed") as HTMLSelectElement;
if (params.has("speed")) {
  const option = document.createElement("option");
  option.value = option.textContent = params.get("speed")!;
  if (![...speedSelect.options].some((o) => o.value === option.value)) speedSelect.append(option);
  speedSelect.value = option.value;
}
const clock = $("clock");
const live = new LiveOrbit($("orbit"), $("overlay"), {
  speed: Number(speedSelect.value),
  tolerance: 1e-12,
  trailLength: 3000,
  regularize: true,
  onSample: (_, t) => { clock.textContent = `t = ${t.toFixed(2)} τ`; },
});
speedSelect.addEventListener("change", () => live.setSpeed(Number(speedSelect.value)));

let current: { x: number; y: number; masses: readonly number[] } | null = null;

function launch(x: number, y: number, masses: readonly number[]): void {
  current = { x, y, masses };
  const system = new NBodySystem({ masses: [...masses] });
  const M = masses.reduce((a, b) => a + b, 0);
  const { y0 } = freeFallStart(system, x, y, -(M ** (5 / 3)) / 2);
  let r = 0;
  for (let i = 0; i < 3; i++) r = Math.max(r, Math.hypot(y0[2 * i]!, y0[2 * i + 1]!));
  const R = VIEW_FACTOR * r;
  live.start(masses, y0, { xmin: -R, xmax: R, ymin: -R, ymax: R });
  showCurrent();
  const url = new URL(location.href);
  url.searchParams.set("x", String(x));
  url.searchParams.set("y", String(y));
  url.searchParams.set("p", String(triangle.panels.findIndex((p) => sameMasses(p.masses, masses))));
  history.replaceState(null, "", url);
}

// --- the maps ---------------------------------------------------------------------------------

const hover = $("hover"), currentText = $("current");
const showHover = (view: DecayMapView, tMax: number) => (p: DecayPoint | null) => {
  hover.textContent = p ? `(${p.x.toFixed(3)}, ${p.y.toFixed(3)}): ${describeOutcome(p, view.masses, tMax)}` : " ";
};

const triangleView: DecayMapView = new DecayMapView($("triangle"), triangle, {
  onHover: (p) => showHover(triangleView, triangle.settings.tMax)(p),
  onClick: (p) => launch(p.x, p.y, triangleView.masses),
});
const islandView: DecayMapView = new DecayMapView($("island"), island, {
  onHover: (p) => showHover(islandView, island.settings.tMax)(p),
  onClick: (p) => launch(p.x, p.y, ISLAND_MASSES),
});

/** Mark the current start on the maps of its placement, and describe it. */
function showCurrent(): void {
  if (!current) return;
  const { x, y, masses } = current;
  triangleView.setCurrent(sameMasses(triangleView.masses, masses) ? current : null);
  islandView.setCurrent(sameMasses(ISLAND_MASSES, masses) ? current : null);
  currentText.textContent = `Showing ${label(masses)}, start (${x.toFixed(4)}, ${y.toFixed(4)}).`;
}

// Placements: the triangle map has all six; the island only exists for one.
const placement = $("placement") as HTMLSelectElement;
triangle.panels.forEach((p, k) => placement.append(new Option(label(p.masses), String(k))));
function setPlacement(k: number): void {
  placement.value = String(k);
  triangleView.setPanel(k);
  const islandHere = sameMasses(triangle.panels[k]!.masses, ISLAND_MASSES);
  triangleView.setBox(islandHere ? island.window : null);
  $("island").classList.toggle("off", !islandHere);
  $("island-caption").classList.toggle("off", !islandHere);
  showCurrent();
}
placement.addEventListener("change", () => setPlacement(Number(placement.value)));

// Legend: the bodies in their colors, and the map's colors.
function paintBodies(): void {
  const colors = currentTheme().bodies, m = triangleView.masses;
  $("bodies").replaceChildren(...["A", "B", "C"].map((name, k) => {
    const row = document.createElement("span");
    row.innerHTML = `<span class="sw" style="background:${colors[k]}"></span>${name} = ${["(−½, 0)", "(½, 0)", "(x, y)"][k]}, mass ${m[k]}`;
    return row;
  }));
}
placement.addEventListener("change", paintBodies);
onThemeChange(paintBodies);
$("ramp").style.background = LEGEND.ramp;
$("sw-survivor").style.background = LEGEND.survivor;
$("sw-failure").style.background = LEGEND.failure;

// --- start ------------------------------------------------------------------------------------

const p0 = Number(params.get("p") ?? triangle.panels.findIndex((p) => sameMasses(p.masses, ISLAND_MASSES)));
setPlacement(p0 >= 0 && p0 < triangle.panels.length ? p0 : 0);
paintBodies();
if (params.has("x") && params.has("y")) launch(Number(params.get("x")), Number(params.get("y")), triangleView.masses);
else launch(0.075, 0.01, ISLAND_MASSES); // inside the island
