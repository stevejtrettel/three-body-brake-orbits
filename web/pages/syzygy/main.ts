// Cylinder sets of equal-mass free fall. Left: the map (viz/cylinder-map.ts), the starts colored by
// the first k letters of their syzygy word, on the Anosova domain or on the disc of triangle shapes.
// Click a start and, right, its orbit is integrated live (switching Levi-Civita) at a slow pace. A
// line is drawn at each syzygy and its letter, the middle body, is spelled in that body's color. The
// orbit runs through k syzygies, then continues a little (STOP_AFTER) and stops. The word is never
// longer than that: a syzygy beyond it is not spelled, and stops the orbit.
// Bodies are named and colored as in the paper (viz/paper.ts): body 1 starts at (x, y), bodies 2 and
// 3 at (−1/2, 0) and (1/2, 0).
// Loads the census in public/census/ (see its README).
// Optional URL parameters: ?view=<domain or disc>&k=<1 to 15>&x=…&y=…&speed=<multiplier>

import "../../viz/viz.css";
import "../../viz/page.css";
import { freeFallStart, NBodySystem } from "../../src/index.ts";
import { loadCensus } from "../../viz/census.ts";
import { CylinderMap, MAX_K, type CylinderPoint, type CylinderView } from "../../viz/cylinder-map.ts";
import { LiveOrbit } from "../../viz/live-orbit.ts";
import { colorOfName, PAPER_NAME, paperTheme } from "../../viz/paper.ts";
import { darkTheme, lightTheme, setThemeOverride } from "../../viz/theme.ts";

const MASSES = [1, 1, 1];
const ENERGY = -1;
const VIEW_FACTOR = 2.5; // view half-width, in units of the start's largest distance from the center of mass
/** After the last syzygy, the orbit runs on for this fraction of the time since the syzygy before it (at least MIN_EXTRA). */
const STOP_AFTER = 0.3, MIN_EXTRA = 0.02;

const $ = (id: string) => document.getElementById(id)!;
const params = new URLSearchParams(location.search);
const system = new NBodySystem({ masses: MASSES });
const speed = Number(params.get("speed") ?? 0.5);

// The paper's colors: the free body blue, the left one orange, the right one green.
const dark = window.matchMedia("(prefers-color-scheme: dark)");
let theme = paperTheme(dark.matches ? darkTheme : lightTheme);
setThemeOverride(theme);

let k = Math.min(Math.max(Number(params.get("k") ?? 3), 1), MAX_K);
let current: { x: number; y: number } | null = null;
let spelled = "", stopAt = Infinity, stopped = false, lastSyzygyT = 0;

const live = new LiveOrbit($("orbit"), $("overlay"), {
  speed: 1,
  tolerance: 1e-12,
  trailLength: 2000,
  regularize: true,
  onSample: (_y, t) => {
    if (t < stopAt) return;
    live.stop();
    stopped = true;
    showWord();
  },
  onSyzygy: (z) => {
    if (spelled.length >= k) { // one more than asked for: not part of the word
      live.stop();
      stopped = true;
      showWord();
      return;
    }
    spelled += String(PAPER_NAME[z.middle]!);
    if (spelled.length === k) stopAt = z.t + Math.max(STOP_AFTER * (z.t - lastSyzygyT), MIN_EXTRA);
    lastSyzygyT = z.t;
    showWord();
  },
});
live.setCodedSyzygies(true);

const letter = (ch: string) => `<span style="color:${colorOfName(theme, Number(ch))}">${ch}</span>`;
const spell = (word: string) => [...word].map(letter).join("");

function showWord(): void {
  $("words").hidden = current === null;
  $("word").innerHTML = spell(spelled);
  $("status").textContent = stopped ? `${k === 1 ? "The first syzygy" : `The first ${k} syzygies`}, and a little after.`
    : spelled.length === 0 ? "Waiting for the first syzygy…" : `${spelled.length} of ${k} syzygies`;
}

function setUrl(set: Record<string, string>): void {
  const url = new URL(location.href);
  for (const [name, value] of Object.entries(set)) url.searchParams.set(name, value);
  history.replaceState(null, "", url);
}

function launch(x: number, y: number): void {
  const { y0, scale } = freeFallStart(system, x, y, ENERGY);
  let r = 0;
  for (let i = 0; i < 3; i++) r = Math.max(r, Math.hypot(y0[2 * i]!, y0[2 * i + 1]!));
  const R = VIEW_FACTOR * r;
  current = { x, y };
  spelled = ""; stopAt = Infinity; stopped = false; lastSyzygyT = 0;
  live.setSpeed(speed * scale ** 1.5); // the scaled motion is scale^{3/2} slower: keep its natural pace
  live.start(MASSES, y0, { xmin: -R, xmax: R, ymin: -R, ymax: R });
  map.setMarker({ x, y });
  $("title").textContent = `Body 1 starts at (${x.toFixed(4)}, ${y.toFixed(4)})`;
  showWord();
  setUrl({ x: String(x), y: String(y) });
}

// --- The map and its controls.
const IDLE = "Hover to read a start's word; click to watch its orbit.";
let status = "";
function hover(p: CylinderPoint | null): void {
  const box = $("hover");
  if (status) { box.className = "census-card empty"; box.textContent = status; return; }
  if (p === null) { box.className = "census-card empty"; box.textContent = IDLE; return; }
  box.className = "census-card";
  box.innerHTML = p.word === "" ? "no word here in the census"
    : `<span class="census-word">${spell(p.word)}</span>${p.trusted ? "" : ` <span class="census-meta">the census trusts only ${p.word.length} letter${p.word.length === 1 ? "" : "s"} here</span>`}`;
}

const census = await loadCensus(new URL("../census/", location.href).href);
const map = new CylinderMap($("map"), census, {
  view: params.get("view") === "disc" ? "disc" : "domain",
  k,
  onHover: hover,
  onClick: (p) => launch(p.x, p.y),
  onStatus: (text) => { status = text; hover(null); },
});

(window as unknown as { __map: unknown }).__map = map; // DEBUG
const slider = $("k") as HTMLInputElement;
function setK(value: number): void {
  k = value;
  slider.value = String(k); $("kValue").textContent = String(k);
  map.setK(k);
  setUrl({ k: String(k) });
  if (current !== null) launch(current.x, current.y); // the same start, now through k syzygies
}
slider.addEventListener("input", () => setK(Number(slider.value)));

function setView(view: CylinderView): void {
  map.setView(view);
  for (const b of $("view").querySelectorAll<HTMLButtonElement>("button")) b.classList.toggle("on", b.dataset.v === view);
  setUrl({ view });
}
for (const b of $("view").querySelectorAll<HTMLButtonElement>("button")) b.onclick = () => setView(b.dataset.v as CylinderView);

function keys(): void { [1, 2, 3].forEach((name) => { $(`k${name}`).style.color = colorOfName(theme, name); }); }
dark.addEventListener("change", () => { theme = paperTheme(dark.matches ? darkTheme : lightTheme); setThemeOverride(theme); keys(); showWord(); });

keys();
setView(map.viewMode);
setK(k);
hover(null);
if (params.has("x") && params.has("y")) launch(Number(params.get("x")), Number(params.get("y")));
