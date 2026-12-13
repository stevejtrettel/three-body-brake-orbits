// A Poincaré-section page (slop/prototypes/section-demo/NOTES.md): wires a scene's starts map, orbit
// and section view together. mountSectionPage writes the page's body and runs it; a page is
//   mountSectionPage({ scenes: [scene], makeWorker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }) })
//   Drag on the map: preview the start (initial condition in the orbit panel, its torus in the
//   section if one is stored). Release: launch it; its torus comes from the torus source, and the
//   orbit's returns land on it as the animation reaches them.
// URL: ?scene=… (several scenes) · ?x=…&y=… a start · ?speed=… · ?mode=3d · ?live=1 (with stored
// tori: compute every torus in a worker anyway, as the pages without stored tori do).

import "../viz.css";
import "../page.css";
import "./demo.css";
import { initialLook, look, onLook, setLook } from "./look.ts";
import { OrbitPanel, type Stop } from "./orbit-panel.ts";
import type { Scene } from "./scene.ts";
import { SectionView } from "./section-view.ts";
import { Starts, type Start } from "./starts.ts";
import { StartsMap } from "./starts-map.ts";
import { LiveTori, StoredTori, type Torus, type TorusSource } from "./tori.ts";

export interface SectionPageOptions {
  /** The problems this page shows; the first is the default. More than one: a selector in the header. */
  readonly scenes: readonly Scene[];
  /** The page's worker module (it calls serveScenes with the same scenes). */
  readonly makeWorker: () => Worker;
  /** Use the scene's stored tori where it has them (local survey data); otherwise all live. */
  readonly stored?: boolean;
}

const BODY = `
<header>
      <h1><select id="scene" aria-label="Problem"></select><span id="sceneTitle"></span></h1>
      <span class="group">orbit</span>
      <span id="presets" class="ctl"></span>
      <label>speed <input type="range" id="speed" min="0" max="3" step="0.01" value="0.7" /> <span id="speedVal"></span></label>
      <span class="sep"></span>
      <span class="ctl">
        <span class="group">section</span>
        <span class="seg"><button id="m2">2D</button><button id="m3">3D</button></span>
        <select id="pair"></select>
        <span id="axes3"><select></select><select></select><select></select></span>
        <button id="fit" class="quiet" title="Fit the frame to the current torus. (While you drag across starts the frame holds still, so you can watch the tori change; each launch refits.)">fit</button>
      </span>
      <button id="lookBtn" class="round" aria-label="Light or dark"></button>
      <button id="infoBtn" class="round" title="What is this?" aria-label="About this page">i</button>
    </header>
    <main>
      <div class="pane" id="mapPane"><h2 id="mapTitle"></h2><canvas id="map" class="fill"></canvas><div id="readout" class="readout"></div></div>
      <div class="pane" id="orbitPane"><h2 id="orbitTitle">orbit (fixed frame)</h2></div>
      <div class="pane" id="secPane"><h2 id="secTitle"></h2><canvas id="sec" class="fill"></canvas><div id="status" class="status"></div></div>
    </main>
    <div id="info" class="info" hidden>
      <div class="info-card" role="dialog" aria-label="About this page">
        <button id="infoClose" class="info-close" aria-label="Close">×</button>
        <h2 id="infoTitle"></h2>
        <h3>The panels</h3>
        <p><b>Top left:</b> starting conditions. <b>Bottom left:</b> the bodies moving. <b>Right:</b> the Poincaré section, where each orbit traces out a torus.</p>
        <div id="sceneInfo"></div>
        <h3>Using it</h3>
        <ul>
          <li><b>Drag</b> on the starts: see each start's initial condition (arrows: velocities) and its whole torus. <b>Release</b> to launch it.</li>
          <li><b>Pinch</b> or the <b>mouse wheel</b> zooms the starts, <b>two-finger scroll</b> (or shift-drag) pans, <b>double-click</b> goes back.</li>
          <li>Section: <b>2D / 3D</b> (3D colors by the 4th coordinate; drag to rotate). The frame holds still while you drag across starts, so you can watch the tori change; each launch refits, and <b>fit</b> refits on demand. In 2D, <b>drag</b> or <b>two-finger scroll</b> pans the section and <b>pinch</b> zooms it; <b>fit</b> resets it.</li>
          <li>As the orbit plays, each return of the map lands on the torus, the newest in orange.</li>
        </ul>
      </div>
    </div>
`;

export async function mountSectionPage(opts: SectionPageOptions): Promise<void> {
  document.body.innerHTML = BODY;
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const P = new URLSearchParams(location.search);
  const SCENES = Object.fromEntries(opts.scenes.map((s) => [s.key, s])), DEFAULT_SCENE = opts.scenes[0]!.key;
  const scene = SCENES[P.get("scene") ?? DEFAULT_SCENE] ?? SCENES[DEFAULT_SCENE]!;
  setLook(initialLook()); // before the panels read their colors

  // --- text from the scene ----------------------------------------------------------------------------

  document.title = scene.title;
  $("infoTitle").textContent = scene.title;
  $("mapTitle").textContent = scene.mapTitle;
  document.querySelector("main")!.classList.toggle("tall", scene.mapShape === "tall");
  $("secTitle").textContent = scene.sectionTitle;
  $("sceneInfo").innerHTML = scene.info;

  // --- the panels -----------------------------------------------------------------------------------

  const starts = await Starts.load(scene);
  const tori: TorusSource = opts.stored && scene.data?.torus && P.get("live") !== "1" ? new StoredTori(scene, starts, opts.makeWorker) : new LiveTori(scene, opts.makeWorker);
  const section = new SectionView($("secPane"), $<HTMLCanvasElement>("sec"), scene);
  const orbit = new OrbitPanel($("orbitPane"), $("orbitTitle"), scene, {
    onReturn: (p) => section.addLive(p),
    onCount: (crossings, returns) => { counts = { crossings, returns }; showStatus(); },
  });

  // --- the launched start, and scrubbing ----------------------------------------------------------------

  /** The launched start: its torus once it arrives, and the scrubbing state. */
  const launched: { x: number; y: number; torus: Torus | null } = { x: NaN, y: NaN, torus: null };
  /** The launched start's points so far, while its live torus grows. */
  let growing: Float32Array | null = null;
  const GROW_FIT = 40;
  let token = 0, counts = { crossings: 0, returns: 0 }, scrubbing = false, scrubToken = 0;

  function showStatus(): void {
    const t = launched.torus, [, many] = scene.crossingName;
    const torus = !t ? (growing ? `computing torus: ${(growing.length / 4 - 1).toLocaleString()} returns so far` : "computing torus…")
      : t.fate === "stable" ? `${t.source === "stored" ? "stored" : "computed"} torus: all ${(t.points.length / 4 - 1).toLocaleString()} returns`
      : `${t.source === "stored" ? "survey" : "computed"}: ${t.fate === "collision" ? "near-collision" : t.fate === "escape" ? "near-escape" : "stopped"} after ${Math.floor(t.crossings / scene.perReturn).toLocaleString()} returns`;
    const crossings = scene.perReturn > 1 ? `${counts.crossings.toLocaleString()} ${many} · ` : ""; // one crossing per return: say it once
    // The zero-velocity set (island): how close the torus comes to rest, after its start.
    const zero = scene.zeroVelocity && t && Number.isFinite(section.zeroMin) ? ` · nearest rest: |(${scene.coordNames[scene.zeroVelocity.rates[0]]}, ${scene.coordNames[scene.zeroVelocity.rates[1]]})| = ${section.zeroMin.toExponential(1)}` : "";
    $("status").textContent = `${crossings}${counts.returns.toLocaleString()} returns · ${torus}${zero}`;
  }

  /** What the survey says about the start exactly at (x, y), if it is a grid start. */
  function stopOf(x: number, y: number): Stop | null {
    const s = starts.words ? null : starts.at(x, y);
    if (!s || Math.abs(s.x - x) > 1e-9 || Math.abs(s.y - y) > 1e-9 || s.fate === "stable") return null;
    return { crossings: s.crossings, fate: s.fate };
  }

  function launch(x: number, y: number): void {
    const t = ++token;
    Object.assign(launched, { x, y, torus: null });
    growing = null;
    for (const b of document.querySelectorAll<HTMLButtonElement>("#presets button")) b.classList.toggle("on", Number(b.dataset.x) === x && Number(b.dataset.y) === y);
    map.select(x, y);
    section.clearLive();
    section.addLive(scene.coords(scene.start(x, y)));
    section.setStart(scene.coords(scene.start(x, y)));
    orbit.launch(x, y, stopOf(x, y));
    if (!scrubbing) section.setTorus(null);
    // A live torus is drawn as its points arrive; the frame follows (eased) once there are enough
    // points to say where the torus is.
    const grow = (points: Float32Array) => {
      if (t !== token) return;
      growing = points;
      showStatus();
      if (!scrubbing) section.setTorus(points, points.length / 4 >= GROW_FIT);
    };
    tori.torus(x, y, grow).then((torus) => {
      if (t !== token) return;
      launched.torus = torus;
      orbit.setStop(torus.fate === "stable" ? null : { crossings: torus.crossings, fate: torus.fate });
      if (!scrubbing) section.setTorus(torus.points, true);
      showStatus();
    });
    history.replaceState(null, "", `?${new URLSearchParams({ ...(scene.key !== DEFAULT_SCENE ? { scene: scene.key } : {}), x: String(x), y: String(y), ...(section.mode === "3d" ? { mode: "3d" } : {}) })}`);
    showStatus();
  }

  /** Scrubbing over a start: its initial condition in the orbit panel, its stored torus (if any) in the section. */
  async function scrub(s: Start | null): Promise<void> {
    const other = s && !(s.x === launched.x && s.y === launched.y) ? s : null; // the launched start: nothing to preview
    orbit.showPreview(other);
    const t = ++scrubToken, torus = other ? await tori.quick(other.x, other.y) : null;
    if (t !== scrubToken) return;
    scrubbing = !!torus;
    section.setLiveVisible(!torus);
    section.setTorus(torus ? torus.points : launched.torus?.points ?? growing, !torus);
  }
  function endScrub(): void {
    scrubToken++;
    orbit.showPreview(null);
    if (scrubbing) { scrubbing = false; section.setLiveVisible(true); section.setTorus(launched.torus?.points ?? growing, true); }
  }

  const map = new StartsMap($<HTMLCanvasElement>("map"), scene, starts, {
    scrub: (s) => { void scrub(s); },
    end: endScrub,
    pick: (s) => launch(s.x, s.y),
    readout: (text) => { $("readout").textContent = text; },
  });

  // --- header controls ------------------------------------------------------------------------------

  const sceneSel = $<HTMLSelectElement>("scene");
  sceneSel.innerHTML = Object.values(SCENES).map((S) => `<option value="${S.key}">${S.title}</option>`).join("");
  sceneSel.value = scene.key;
  sceneSel.hidden = opts.scenes.length < 2;
  $("sceneTitle").textContent = opts.scenes.length < 2 ? scene.title : "";
  sceneSel.addEventListener("change", () => { location.search = `?scene=${sceneSel.value}`; });

  $("presets").innerHTML = scene.presets.map((p) => `<button data-x="${p.x}" data-y="${p.y}" title="${p.title}">${p.name}</button>`).join("");
  for (const b of document.querySelectorAll<HTMLButtonElement>("#presets button")) b.addEventListener("click", () => launch(Number(b.dataset.x), Number(b.dataset.y)));

  const speedIn = $<HTMLInputElement>("speed");
  if (P.has("speed")) speedIn.value = String(Math.log10(Number(P.get("speed"))));
  const setSpeed = () => { const s = 10 ** Number(speedIn.value); orbit.setSpeed(s); $("speedVal").textContent = `${s.toFixed(1)}×`; };
  speedIn.addEventListener("input", setSpeed);
  setSpeed();

  const pairSel = $<HTMLSelectElement>("pair"), axSel = [...$("axes3").querySelectorAll("select")];
  pairSel.innerHTML = scene.views.map((v, i) => `<option value="${i}">${v.label}</option>`).join("");
  pairSel.addEventListener("change", () => { section.pair = Number(pairSel.value); section.setView(); });
  axSel.forEach((s, i) => {
    s.innerHTML = scene.coordNames.map((c, k) => `<option value="${k}">${c}</option>`).join(""); s.value = String(section.axes[i]);
    s.addEventListener("change", () => {
      const v = Number(s.value), j = section.axes.indexOf(v);
      if (j >= 0 && j !== i) { section.axes[j] = section.axes[i]!; axSel[j]!.value = String(section.axes[j]); } // keep three distinct
      section.axes[i] = v; section.setView();
    });
  });
  function setMode(m: "2d" | "3d"): void {
    section.mode = m;
    $("m2").classList.toggle("on", m === "2d"); $("m3").classList.toggle("on", m === "3d");
    pairSel.hidden = m !== "2d"; $("axes3").hidden = m !== "3d";
    section.setView();
  }
  $("m2").addEventListener("click", () => setMode("2d"));
  $("m3").addEventListener("click", () => setMode("3d"));
  setMode(P.get("mode") === "3d" ? "3d" : "2d");
  $("fit").addEventListener("click", () => section.fitNow());

  // Light / dark: every panel redraws from the look.
  const lookBtn = $("lookBtn");
  const showLookBtn = () => { lookBtn.textContent = look().name === "paper" ? "☾" : "☀"; lookBtn.title = look().name === "paper" ? "Dark mode" : "Light mode"; };
  lookBtn.addEventListener("click", () => setLook(look().name === "paper" ? "night" : "paper"));
  onLook(() => { map.restyle(); section.restyle(); orbit.restyle(); showLookBtn(); });
  showLookBtn();

  // The info panel: ⓘ opens it; ×, a click outside the card, or Escape closes it.
  const info = $("info");
  $("infoBtn").addEventListener("click", () => { info.hidden = false; });
  $("infoClose").addEventListener("click", () => { info.hidden = true; });
  info.addEventListener("click", (e) => { if (e.target === info) info.hidden = true; });
  addEventListener("keydown", (e) => { if (e.key === "Escape") info.hidden = true; });

  launch(Number(P.get("x") ?? scene.initial.x), Number(P.get("y") ?? scene.initial.y));
}
