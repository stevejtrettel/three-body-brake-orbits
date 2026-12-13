// The section view (slop/prototypes/section-demo/NOTES.md §4): a torus (the launched or scrubbed start's section points) and,
// on top, the animation's live returns, the newest landing with a "ping". 2D: two of the scene's
// four coordinates, with faint grid lines and tick marks at round values (no numbers); pan/zoom.
// 3D: three of them, colored by the fourth, rotatable. Points stay in raw coordinates inside one
// group whose scale and offset are the fit, eased each frame, so moving between tori glides.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { look } from "./look.ts";
import type { Scene } from "./scene.ts";

const VIRIDIS = ["#440154", "#472d7b", "#3b528b", "#2c728e", "#21918c", "#28ae80", "#5ec962", "#addc30", "#fde725"].map((h) => new THREE.Color(h));
const ramp = (t: number, out: THREE.Color) => {
  const u = Math.min(1, Math.max(0, t)) * (VIRIDIS.length - 1), i = Math.min(VIRIDIS.length - 2, Math.floor(u));
  return out.copy(VIRIDIS[i]!).lerp(VIRIDIS[i + 1]!, u - i);
};
const MAX_LIVE = 6000; // live returns kept
const EASE = 0.25;     // fraction of the way to the target fit per frame
const RECENT = 24;     // live returns drawn at full color; older ones settle to OLD
const OLD = 0.65;
const PING = 450;      // ms for a new return to settle (from 33 px, faint, to 11 px)
/** 2D plot area margins (px): the panel title above, axis names left and below, the status line at the foot. */
const PLOT = { top: 40, bottom: 44, left: 40, right: 22 };

type Range = [number, number];
const el = (parent: HTMLElement, cls: string) => { const e = document.createElement("div"); e.className = cls; parent.append(e); return e; };

export class SectionView {
  mode: "2d" | "3d" = "2d";
  /** 2D: index into scene.views. */
  pair = 0;
  /** 3D: the three coordinates on the axes; the fourth is the color. */
  axes: [number, number, number] = [0, 1, 2];

  private torus: Float32Array = new Float32Array(0);
  private live: number[][] = [];
  private fitted = false; // the first torus is always fitted
  private R: Range[] = [[0, 1], [0, 1], [0, 1], [0, 1]]; // fit target, per coordinate
  private landedAt = -Infinity; // when the newest live return arrived (ms)

  private readonly renderer: THREE.WebGLRenderer;
  private readonly world = new THREE.Scene();
  private readonly persp = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
  private readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
  private readonly c3: OrbitControls;
  private readonly c2: OrbitControls;
  private readonly data = new THREE.Group(); // raw coordinates; its transform is the fit
  private readonly frameBox = new THREE.Group();
  /** The 2D frame's square on the canvas (CSS pixels): center and half-side. */
  private square = { cx: 0, cy: 0, k: 1 };
  private torusPts: THREE.Points | null = null;
  private readonly zero = new THREE.Group(); // the zero-velocity set (scene.zeroVelocity): reference + touching points
  /** Over the torus, past its start: the closest approach to zero velocity, |rates| (NaN: no such set, or no torus). */
  zeroMin = NaN;
  private readonly livePts: THREE.Points;
  private readonly newest: THREE.Points;
  private readonly startPt: THREE.Points; // a ring at the launched initial condition
  private start: number[] | null = null;

  // Overlays (DOM): axis names, the 3D color legend, 2D grid lines and tick marks.
  private readonly names: [HTMLElement, HTMLElement, HTMLElement];
  private readonly legend: HTMLElement;
  private labels3: { el: HTMLElement; at: THREE.Vector3 }[] = [];
  private readonly gridlines: HTMLElement[] = [];
  private readonly tickmarks: HTMLElement[] = [];

  private readonly wrap: HTMLElement;
  private readonly scene: Scene;

  constructor(wrap: HTMLElement, canvas: HTMLCanvasElement, scene: Scene) {
    this.wrap = wrap; this.scene = scene;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(devicePixelRatio);
    this.world.background = new THREE.Color(look().paper);
    this.persp.position.set(3.2, 2.4, 4.2);
    this.c3 = new OrbitControls(this.persp, canvas); this.c3.enableDamping = true;
    this.c2 = new OrbitControls(this.ortho, canvas); this.c2.enableRotate = false; this.c2.screenSpacePanning = true;
    this.c2.mouseButtons.LEFT = THREE.MOUSE.PAN; this.c2.touches.ONE = THREE.TOUCH.PAN; // 2D: drag pans
    // 2D wheel, as on the starts map: trackpad pinch zooms about the pointer, two-finger scroll pans,
    // a mouse wheel zooms. Caught on the way down (capture on the wrapper), so OrbitControls'
    // wheel-zoom never sees it; touch pinch and drag still go to OrbitControls.
    wrap.addEventListener("wheel", (e) => {
      if (this.mode !== "2d") return;
      e.preventDefault(); e.stopPropagation();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1, dx = e.deltaX * unit, dy = e.deltaY * unit;
      const r = canvas.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
      if (e.ctrlKey) this.zoom2(px, py, Math.exp(-dy * 0.012));
      else if (e.deltaMode === 0 && (dx !== 0 || Math.abs(dy) < 40)) this.pan2(dx, dy);
      else this.zoom2(px, py, Math.exp(-dy * 0.0018));
    }, { passive: false, capture: true });
    this.world.add(this.data, this.frameBox);

    const points = (n: number, size: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3 * n), 3));
      const p = new THREE.Points(g, new THREE.PointsMaterial({ size, sizeAttenuation: false, depthTest: false, transparent: true }));
      p.frustumCulled = false;
      return p;
    };
    this.livePts = points(MAX_LIVE, 4); // colored per point (age fade)
    this.livePts.geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(3 * MAX_LIVE), 3));
    (this.livePts.material as THREE.PointsMaterial).vertexColors = true;
    this.newest = points(1, 11);
    this.livePts.renderOrder = 2; this.newest.renderOrder = 3;
    this.startPt = points(1, 22);
    const ring = document.createElement("canvas"); ring.width = ring.height = 64;
    const cx = ring.getContext("2d")!; cx.strokeStyle = "white"; cx.lineWidth = 9;
    cx.beginPath(); cx.arc(32, 32, 25, 0, 2 * Math.PI); cx.stroke();
    cx.fillStyle = "white"; cx.beginPath(); cx.arc(32, 32, 5, 0, 2 * Math.PI); cx.fill();
    Object.assign(this.startPt.material as THREE.PointsMaterial, { map: new THREE.CanvasTexture(ring), alphaTest: 0.3 });
    this.startPt.renderOrder = 4; this.startPt.visible = false;
    this.data.add(this.livePts, this.newest, this.startPt, this.zero);

    this.names = [el(wrap, "axis"), el(wrap, "axis"), el(wrap, "axis")];
    this.legend = el(wrap, "card legend");
    this.legend.innerHTML = `<div class="legend-name"></div><div class="legend-bar"></div><div class="legend-ends"><span></span><span></span></div>`;
    (this.legend.querySelector(".legend-bar") as HTMLElement).style.background = `linear-gradient(to right, ${VIRIDIS.map((c) => "#" + c.getHexString()).join(",")})`;
    for (let k = 0; k < 16; k++) { this.gridlines.push(el(wrap, "gridline")); this.tickmarks.push(el(wrap, "tickmark")); }

    new ResizeObserver(() => this.resize()).observe(wrap);
    this.resize();
    this.restyle();
    const frame = () => { this.render(); requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
  }

  // --- what is shown ------------------------------------------------------------------------------

  /** The torus (null: none yet). Refits when asked, and the first time (with no glide in). */
  setTorus(points: Float32Array | null, refit = false): void {
    this.torus = points ?? new Float32Array(0);
    const first = !this.fitted && this.torus.length > 0;
    if (refit || first) { this.fit(); this.fitted = this.torus.length > 0; }
    this.rebuild();
    if (first) this.snap();
  }
  /** Fit the frame to the current torus now (and reset any zoom or pan). */
  fitNow(): void { this.fit(); this.rebuild(); this.c2.reset(); this.c3.reset(); }
  clearLive(): void { this.live = []; this.placeLive(); }
  /** The launched initial condition's point in the section, marked by a ring (null: none). */
  setStart(p: readonly number[] | null): void { this.start = p ? [...p] : null; this.placeStart(); }
  /** A live return, as the animation reaches it: it lands with a ping. */
  addLive(p: readonly number[]): void { this.live.push([...p]); this.landedAt = performance.now(); this.placeLive(); }
  setLiveVisible(on: boolean): void { this.livePts.visible = on; this.newest.visible = on && this.live.length > 0; }
  /** After mode / pair / axes change. */
  setView(): void { this.rebuild(); this.snap(); }
  /** Redraw in the current look (after a light/dark switch). */
  restyle(): void {
    const L = look();
    (this.world.background as THREE.Color).set(L.paper);
    (this.newest.material as THREE.PointsMaterial).color.set(L.now);
    (this.startPt.material as THREE.PointsMaterial).color.set(L.start);
    this.rebuild();
  }

  // --- geometry in raw coordinates ------------------------------------------------------------------

  /** The coordinates on the x, y, z axes (z = −1 in 2D). */
  private dims(): [number, number, number] { return this.mode === "3d" ? this.axes : [...this.scene.views[this.pair]!.pair, -1] as [number, number, number]; }
  private colorAxis(): number { return [0, 1, 2, 3].find((i) => !this.axes.includes(i))!; }

  /** The fit: each coordinate's range over the torus (or the live returns), padded 6 %. */
  private fit(): void {
    const r: Range[] = [0, 1, 2, 3].map(() => [Infinity, -Infinity]);
    const take = (p: ArrayLike<number>, o: number) => { for (let i = 0; i < 4; i++) { r[i]![0] = Math.min(r[i]![0], p[o + i]!); r[i]![1] = Math.max(r[i]![1], p[o + i]!); } };
    // No torus yet: keep the frame (fitting the start alone would zoom onto a point, then back out).
    if (!this.torus.length) return;
    for (let k = 0; k < this.torus.length; k += 4) take(this.torus, k);
    if (!(r[0]![1] >= r[0]![0])) return;
    // A floor on the span: a fixed point's ~1e-11 numerical scatter stays one dot instead of being
    // stretched to fill the frame.
    const MIN_SPAN = 1e-6;
    this.R = r.map(([lo, hi]) => { const m = (lo + hi) / 2, h = Math.max(hi - lo, MIN_SPAN) * 0.56; return [m - h, m + h]; });
  }

  private rebuild(): void {
    if (this.torusPts) { this.data.remove(this.torusPts); this.torusPts.geometry.dispose(); this.torusPts = null; }
    const is3 = this.mode === "3d", n = this.torus.length / 4, ac = this.colorAxis(), [a, b, c] = this.dims(), L = look();
    if (n) {
      const pos = new Float32Array(3 * n), rgb = new Float32Array(3 * n), col = new THREE.Color(), ink = new THREE.Color(L.torus), [lo, hi] = this.R[ac]!;
      for (let k = 0; k < n; k++) {
        const o = 4 * k;
        pos[3 * k] = this.torus[o + a]!; pos[3 * k + 1] = this.torus[o + b]!; pos[3 * k + 2] = c >= 0 ? this.torus[o + c]! : 0;
        const cc = is3 ? ramp((this.torus[o + ac]! - lo) / (hi - lo), col) : ink;
        rgb[3 * k] = cc.r; rgb[3 * k + 1] = cc.g; rgb[3 * k + 2] = cc.b;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.BufferAttribute(rgb, 3));
      // 2D: translucent points, so dense parts build up tone; night adds light (the folds glow).
      const glow = !is3 && L.name === "night";
      this.torusPts = new THREE.Points(g, new THREE.PointsMaterial({
        size: is3 ? 2.2 : 2, sizeAttenuation: false, vertexColors: true, transparent: !is3, opacity: is3 ? 1 : L.torusAlpha,
        depthWrite: is3, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
      }));
      this.torusPts.frustumCulled = false; this.torusPts.renderOrder = 1;
      this.data.add(this.torusPts);
    }
    this.buildZero();
    this.placeLive(); this.placeStart();
    // The frame: a square in 2D, a cube in 3D.
    for (const f of [...this.frameBox.children]) { this.frameBox.remove(f); (f as THREE.LineSegments).geometry.dispose(); }
    this.frameBox.add(new THREE.LineSegments(new THREE.EdgesGeometry(is3 ? new THREE.BoxGeometry(2, 2, 2) : new THREE.PlaneGeometry(2, 2)), new THREE.LineBasicMaterial({ color: L.muted, transparent: true, opacity: 0.45 })));
    // Axis names, and in 3D the color legend.
    const N = this.scene.coordNames, [nx, ny, nz] = this.names;
    nx.textContent = N[a]!; ny.textContent = N[b]!; nz.textContent = c >= 0 ? N[c]! : ""; nz.hidden = !is3;
    this.labels3 = is3 ? [{ el: nx, at: new THREE.Vector3(0, -1.15, 1.15) }, { el: ny, at: new THREE.Vector3(-1.15, 0, 1.15) }, { el: nz, at: new THREE.Vector3(1.15, -1.15, 0) }] : [];
    this.legend.hidden = !is3 || !n;
    (this.legend.querySelector(".legend-name") as HTMLElement).textContent = `color: ${N[ac]}`;
    const ends = this.legend.querySelectorAll(".legend-ends span");
    ends[0]!.textContent = this.R[ac]![0].toFixed(4); ends[1]!.textContent = this.R[ac]![1].toFixed(4);
  }

  /**
   * The zero-velocity set Z = {rates = 0}, a 2-plane in the 4D section, drawn in raw coordinates:
   * its projection as a faint reference (2D: a line where one axis is a rate, a cross at the origin
   * where both are, nothing where neither is, since then it fills the view; 3D: a plane or a line),
   * and the torus points truly near it (|rates| small in 4D, not just in the projection) on top.
   */
  private buildZero(): void {
    for (const o of [...this.zero.children]) { this.zero.remove(o); ((o as THREE.Mesh).geometry).dispose(); }
    this.zeroMin = NaN;
    const Z = this.scene.zeroVelocity;
    if (!Z) return;
    const L = look(), [r0, r1] = Z.rates, dims = this.dims().filter((d) => d >= 0), isRate = (d: number) => d === r0 || d === r1;
    // The reference, bounded by the frame (the fit's square or cube).
    const span = (d: number) => this.R[d]!;
    const at = (vals: Record<number, number>) => dims.map((d) => vals[d] ?? 0).concat(dims.length === 2 ? [0] : []);
    const free = dims.filter((d) => !isRate(d)), lineMat = new THREE.LineBasicMaterial({ color: L.zero, transparent: true, opacity: 0.7, depthTest: false });
    const seg: number[] = [];
    if (free.length === dims.length - 1) { // one rate axis: a line (2D) or a plane (3D) where it is 0
      if (free.length === 1) { const [lo, hi] = span(free[0]!); seg.push(...at({ [free[0]!]: lo }), ...at({ [free[0]!]: hi })); }
      else {
        const [u, v] = free as [number, number], [u0, u1] = span(u), [v0, v1] = span(v);
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute([...at({ [u]: u0, [v]: v0 }), ...at({ [u]: u1, [v]: v0 }), ...at({ [u]: u1, [v]: v1 }), ...at({ [u]: u0, [v]: v0 }), ...at({ [u]: u1, [v]: v1 }), ...at({ [u]: u0, [v]: v1 })], 3));
        this.zero.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: L.zero, transparent: true, opacity: 0.05, side: THREE.DoubleSide, depthWrite: false })));
        // Its border, where it meets the cube.
        seg.push(...at({ [u]: u0, [v]: v0 }), ...at({ [u]: u1, [v]: v0 }), ...at({ [u]: u1, [v]: v0 }), ...at({ [u]: u1, [v]: v1 }),
          ...at({ [u]: u1, [v]: v1 }), ...at({ [u]: u0, [v]: v1 }), ...at({ [u]: u0, [v]: v1 }), ...at({ [u]: u0, [v]: v0 }));
      }
    } else if (free.length === dims.length - 2) { // both rate axes: the origin (2D, a small cross) or a line along the free axis (3D)
      if (free.length === 1) { const [lo, hi] = span(free[0]!); seg.push(...at({ [free[0]!]: lo }), ...at({ [free[0]!]: hi })); }
      else for (const d of dims) { const w = 0.04 * (this.R[d]![1] - this.R[d]![0]); seg.push(...at({ [d]: -w }), ...at({ [d]: w })); }
    }
    if (seg.length) {
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(seg, 3));
      const l = new THREE.LineSegments(g, lineMat); l.renderOrder = 0; this.zero.add(l);
    }
    // The torus near Z: |rates| below `near` × the larger rate span; the start (on Z by construction for rests) included.
    const T = this.torus, n = T.length / 4;
    if (!n) return;
    let lo0 = Infinity, hi0 = -Infinity, lo1 = Infinity, hi1 = -Infinity, min = Infinity;
    for (let k = 0; k < n; k++) { const a = T[4 * k + r0]!, b = T[4 * k + r1]!; lo0 = Math.min(lo0, a); hi0 = Math.max(hi0, a); lo1 = Math.min(lo1, b); hi1 = Math.max(hi1, b); if (k > 0) min = Math.min(min, Math.hypot(a, b)); }
    this.zeroMin = min;
    const eps = Z.near * Math.max(hi0 - lo0, hi1 - lo1), [a, b, c] = this.dims(), pos: number[] = [];
    for (let k = 0; k < n; k++) {
      const o = 4 * k;
      if (Math.hypot(T[o + r0]!, T[o + r1]!) < eps) pos.push(T[o + a]!, T[o + b]!, c >= 0 ? T[o + c]! : 0);
    }
    if (!pos.length) return;
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ color: L.zero, size: 6, sizeAttenuation: false, depthTest: false }));
    p.frustumCulled = false; p.renderOrder = 1.5; this.zero.add(p);
  }

  /** The live returns, the last RECENT bright and older ones settled to OLD; the newest on top. */
  private placeStart(): void {
    const p = this.start, [a, b, c] = this.dims();
    this.startPt.visible = !!p;
    if (!p) return;
    const pos = this.startPt.geometry.getAttribute("position") as THREE.BufferAttribute;
    (pos.array as Float32Array).set([p[a]!, p[b]!, c >= 0 ? p[c]! : 0]); pos.needsUpdate = true;
  }
  private placeLive(): void {
    const n = Math.min(this.live.length, MAX_LIVE), start = this.live.length - n, [a, b, c] = this.dims(), L = look();
    const pos = this.livePts.geometry.getAttribute("position") as THREE.BufferAttribute, pa = pos.array as Float32Array;
    const col = this.livePts.geometry.getAttribute("color") as THREE.BufferAttribute, ca = col.array as Float32Array;
    const bright = new THREE.Color(L.live), paper = new THREE.Color(L.paper), cc = new THREE.Color();
    for (let k = 0; k < n; k++) {
      const p = this.live[start + k]!, age = n - 1 - k, t = age < RECENT ? 1 - (1 - OLD) * (age / RECENT) : OLD;
      pa[3 * k] = p[a]!; pa[3 * k + 1] = p[b]!; pa[3 * k + 2] = c >= 0 ? p[c]! : 0;
      cc.copy(paper).lerp(bright, t); ca[3 * k] = cc.r; ca[3 * k + 1] = cc.g; ca[3 * k + 2] = cc.b;
    }
    pos.needsUpdate = col.needsUpdate = true;
    this.livePts.geometry.setDrawRange(0, n);
    const last = this.live[this.live.length - 1], np = this.newest.geometry.getAttribute("position") as THREE.BufferAttribute;
    this.newest.visible = this.livePts.visible && !!last;
    if (last) { (np.array as Float32Array).set([last[a]!, last[b]!, c >= 0 ? last[c]! : 0]); np.needsUpdate = true; }
  }

  // --- the fit as the data group's transform, eased --------------------------------------------------

  private target(): { s: THREE.Vector3; o: THREE.Vector3 } {
    const [a, b, c] = this.dims(), S = (i: number) => 2 / (this.R[i]![1] - this.R[i]![0]), M = (i: number) => (this.R[i]![0] + this.R[i]![1]) / 2;
    const s = new THREE.Vector3(S(a), S(b), c >= 0 ? S(c) : 1);
    return { s, o: new THREE.Vector3(-M(a) * s.x, -M(b) * s.y, c >= 0 ? -M(c) * s.z : 0) };
  }
  /** Jump to the fit (first torus, change of axes: easing would mean nothing). */
  private snap(): void { const t = this.target(); this.data.scale.copy(t.s); this.data.position.copy(t.o); }
  /** One step toward the fit: scale in log (zooms span orders of magnitude), center linearly. */
  private ease(): void {
    const t = this.target(), d = this.data;
    for (const k of ["x", "y", "z"] as const) {
      const c0 = -d.position[k] / d.scale[k], c1 = -t.o[k] / t.s[k]; // raw coordinate at the view's center
      d.scale[k] = Math.exp(Math.log(d.scale[k]) + EASE * (Math.log(t.s[k]) - Math.log(d.scale[k])));
      d.position[k] = -(c0 + EASE * (c1 - c0)) * d.scale[k];
    }
  }

  // --- layout, overlays, rendering --------------------------------------------------------------------

  /** 2D: the frame [−1, 1]² as large as fits in the plot area, centered in it. */
  /** The 2D camera's world point under canvas pixel (px, py). */
  private world2(px: number, py: number): [number, number] {
    const o = this.ortho, w = this.wrap.clientWidth, h = this.wrap.clientHeight;
    const x = o.left + (px / w) * (o.right - o.left), y = o.top - (py / h) * (o.top - o.bottom);
    return [o.position.x + x / o.zoom, o.position.y + y / o.zoom];
  }
  /** Pan the 2D view by screen pixels (content moves opposite to the scroll, as on the map). */
  private pan2(dx: number, dy: number): void {
    const [x0, y0] = this.world2(0, 0), [x1, y1] = this.world2(dx, dy);
    this.ortho.position.x += x1 - x0; this.ortho.position.y += y1 - y0;
    this.c2.target.x += x1 - x0; this.c2.target.y += y1 - y0;
  }
  /** Zoom the 2D view by `factor` keeping the point under (px, py) fixed. */
  private zoom2(px: number, py: number, factor: number): void {
    const [x0, y0] = this.world2(px, py);
    this.ortho.zoom = Math.min(1e6, Math.max(0.05, this.ortho.zoom * factor)); this.ortho.updateProjectionMatrix();
    const [x1, y1] = this.world2(px, py);
    this.ortho.position.x += x0 - x1; this.ortho.position.y += y0 - y1;
    this.c2.target.x += x0 - x1; this.c2.target.y += y0 - y1;
  }

  private resize(): void {
    const w = this.wrap.clientWidth, h = this.wrap.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.persp.aspect = w / h; this.persp.updateProjectionMatrix();
    const W = Math.max(40, w - PLOT.left - PLOT.right), H = Math.max(40, h - PLOT.top - PLOT.bottom);
    const k = Math.min(W, H) / 2, cx = PLOT.left + W / 2, cy = PLOT.top + H / 2;
    this.square = { cx, cy, k };
    Object.assign(this.ortho, { left: -cx / k, right: (w - cx) / k, top: cy / k, bottom: -(h - cy) / k });
    this.ortho.updateProjectionMatrix();
  }

  /**
   * 2D overlays: grid lines across the frame and tick marks outside it, at round values of the
   * coordinate in view (value at scene u = (u − offset) / scale, so they follow the eased fit), and
   * the axis names. Camera pan/zoom moves the frame and these together.
   */
  private drawOverlays2D(cam: THREE.Camera, w: number, h: number): void {
    for (const e of [...this.gridlines, ...this.tickmarks]) e.hidden = true;
    if (this.mode !== "2d") return;
    const d = this.data, v = new THREE.Vector3(), MAX = 8;
    const px = (x: number, y: number) => { v.set(x, y, 0).project(cam); return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h] as const; };
    // The frame is the camera's square (it stays put on screen as the view pans and zooms): world
    // [c − 1/zoom, c + 1/zoom] on each axis.
    const o = this.ortho, z = 1 / o.zoom, W = { x: [o.position.x - z, o.position.x + z], y: [o.position.y - z, o.position.y + z] } as const;
    const [fx0, fy1] = px(W.x[0], W.y[0]), [fx1, fy0] = px(W.x[1], W.y[1]); // frame on screen: left, bottom, right, top
    (["x", "y"] as const).forEach((axis, a) => {
      const lo = (W[axis][0] - d.position[axis]) / d.scale[axis], hi = (W[axis][1] - d.position[axis]) / d.scale[axis];
      const raw = (hi - lo) / 5, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= raw)!;
      let k = 0;
      for (let t = Math.ceil(lo / step - 1e-9) * step; t <= hi + 1e-9 * step && k < MAX; t += step, k++) {
        const u = t * d.scale[axis] + d.position[axis], grid = this.gridlines[a * MAX + k]!, mark = this.tickmarks[a * MAX + k]!;
        const [sx, sy] = axis === "x" ? px(u, W.y[0]) : px(W.x[0], u);
        grid.hidden = mark.hidden = false;
        if (axis === "x") {
          Object.assign(grid.style, { left: `${sx}px`, top: `${fy0}px`, width: "1px", height: `${fy1 - fy0}px` });
          Object.assign(mark.style, { left: `${sx}px`, top: `${fy1}px`, width: "1px", height: "5px" });
        } else {
          Object.assign(grid.style, { left: `${fx0}px`, top: `${sy}px`, width: `${fx1 - fx0}px`, height: "1px" });
          Object.assign(mark.style, { left: `${fx0 - 5}px`, top: `${sy}px`, width: "5px", height: "1px" });
        }
      }
    });
    const [nx, ny] = this.names;
    nx.style.left = `${(fx0 + fx1) / 2}px`; nx.style.top = `${fy1 + 18}px`;
    ny.style.left = `${fx0 - 18}px`; ny.style.top = `${(fy0 + fy1) / 2}px`;
  }

  private render(): void {
    const is3 = this.mode === "3d", cam = is3 ? this.persp : this.ortho;
    this.c3.enabled = is3; this.c2.enabled = !is3;
    (is3 ? this.c3 : this.c2).update();
    this.ease();
    // The landing ping: the newest return arrives large and faint and settles (cubic ease-out).
    const t = Math.min(1, (performance.now() - this.landedAt) / PING), e = 1 - (1 - t) ** 3, nm = this.newest.material as THREE.PointsMaterial;
    nm.size = 11 + 22 * (1 - e); nm.opacity = 0.35 + 0.65 * e;
    // 2D: the frame stays put on screen while the content pans and zooms, and drawing is clipped to it.
    const r = this.renderer;
    if (is3) { this.frameBox.position.set(0, 0, 0); this.frameBox.scale.set(1, 1, 1); r.setScissorTest(false); r.render(this.world, cam); }
    else {
      const o = this.ortho, { cx, cy, k } = this.square, pad = 2;
      this.frameBox.position.set(o.position.x, o.position.y, 0); this.frameBox.scale.set(1 / o.zoom, 1 / o.zoom, 1);
      r.setScissorTest(false); r.setClearColor(look().paper); r.clear();
      r.setScissorTest(true); r.setScissor(cx - k - pad, this.wrap.clientHeight - (cy + k) - pad, 2 * k + 2 * pad, 2 * k + 2 * pad);
      r.render(this.world, cam);
      r.setScissorTest(false);
    }
    const w = this.wrap.clientWidth, h = this.wrap.clientHeight, v = new THREE.Vector3();
    for (const l of this.labels3) { v.copy(l.at).project(cam); l.el.style.left = `${((v.x + 1) / 2) * w}px`; l.el.style.top = `${((1 - v.y) / 2) * h}px`; }
    this.drawOverlays2D(cam, w, h);
  }
}
