// three.js view of a planar N-body configuration: bodies as discs with fading
// trails. Alternatively ("dots" mode) the trails are drawn as fading dots at
// given points instead, e.g. the integrator's accepted steps. Knows nothing
// about integration: it is fed positions [x0, y0, x1, y1, …].

import * as THREE from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";

import type { Theme } from "./theme.ts";

export interface Bounds { xmin: number; xmax: number; ymin: number; ymax: number }

/** Optional look (all default to the original behaviour). */
export interface OrbitViewStyle {
  /** Trail fade exponent: color at age fraction a is lerp(surface, body, a^fade). 1 = linear (default); > 1 keeps old trail faint longer. */
  readonly fade?: number;
  /** Disc radius as a multiple of the default. Default 1. */
  readonly bodyScale?: number;
  /** A soft disc of the body color behind each body: [radius multiple, opacity]. Default none. */
  readonly halo?: readonly [number, number];
  /** Draw the x and y axes through the origin. Default true. */
  readonly axes?: boolean;
}

const DEFAULT_TRAIL = 900; // samples kept per body
const TRAIL_WIDTH = 2;    // px, for the heaviest body
const MIN_TRAIL_WIDTH = 0.75; // px
const BODY_RADIUS = 0.012; // fraction of the larger view span, for the heaviest body
const DOT_SIZE = 3;        // px
const DOT_CAP = 6000;      // dots kept (oldest dropped first)
const FLASH_MS = 800;      // a flashed line fades out over this long (wall-clock)
const FLASH_WIDTH = 1.5;   // px
const LINK_WIDTH = 1.5;    // px
const LINK_OPACITY = 0.6;

export class OrbitView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
  private readonly resizeObserver: ResizeObserver;

  private theme: Theme;
  private bounds: Bounds = { xmin: -1.5, xmax: 1.5, ymin: -1, ymax: 1 };
  // size: √(m / m_max), so disc areas are proportional to the masses.
  // slot: index into theme.bodies for this body's color.
  private bodies: { disc: THREE.Mesh; halo: THREE.Mesh | null; line: Line2; material: LineMaterial; geometry: LineGeometry; trail: Float32Array; size: number; slot: number }[] = [];
  private readonly trailLength: number; // samples kept per body
  private filled = 0; // samples in the trails (≤ trailLength)
  private dirty = false; // trails changed since the last render
  private readonly axes: THREE.LineSegments;
  private readonly container: HTMLElement;
  // Dots along the trails. Each dot remembers the trail sample it belongs to
  // (a running count of push() calls), so dots disappear with their stretch of trail.
  private pushes = 0;
  private dots: THREE.Points | null = null;
  private dotPositions = new Float32Array(0);   // DOT_CAP × bodies × 3
  private dotSerial = new Float64Array(DOT_CAP);
  private dotHighlight = new Uint8Array(DOT_CAP); // 1: drawn in the text color, not the body colors
  private dotCount = 0;                          // dot rows in use (one row = all bodies)
  private dotsDirty = false;
  private dotsVisible = false;
  private readonly dotTexture = OrbitView.circleTexture();
  // Briefly shown lines (e.g. through the bodies at a syzygy), fading out.
  private flashes: { line: Line2; material: LineMaterial; born: number; ms: number }[] = [];
  // A line joining two bodies (e.g. a regularized pair), kept up to date at each render.
  private readonly link: Line2;
  private readonly linkMaterial: LineMaterial;
  private linkPair: readonly [number, number] | null = null;

  private readonly style: OrbitViewStyle;

  constructor(container: HTMLElement, theme: Theme, options: { trailLength?: number; style?: OrbitViewStyle } = {}) {
    this.container = container;
    this.style = options.style ?? {};
    this.trailLength = options.trailLength ?? DEFAULT_TRAIL;
    this.theme = theme;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    container.appendChild(this.renderer.domElement);

    const axesGeometry = new THREE.BufferGeometry();
    axesGeometry.setAttribute("position", new THREE.Float32BufferAttribute([-1e3, 0, 0, 1e3, 0, 0, 0, -1e3, 0, 0, 1e3, 0], 3));
    this.axes = new THREE.LineSegments(axesGeometry, new THREE.LineBasicMaterial({ color: theme.grid }));
    this.axes.visible = this.style.axes ?? true;
    this.scene.add(this.axes);

    this.linkMaterial = new LineMaterial({ color: theme.text, linewidth: LINK_WIDTH, worldUnits: false, transparent: true, opacity: LINK_OPACITY });
    this.link = new Line2(new LineGeometry(), this.linkMaterial);
    this.link.visible = false;
    this.scene.add(this.link);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.applyTheme(theme);
    this.resize();
  }

  /**
   * Prepare for `n` bodies; clears trails. With `masses`, disc areas and trail
   * widths scale with mass (radius ∝ √m), the heaviest body drawn at full size.
   * With `slots`, body i gets color theme.bodies[slots[i]] (default: slot i).
   */
  setBodyCount(n: number, masses?: readonly number[], slots?: readonly number[]): void {
    for (const b of this.bodies) {
      this.scene.remove(b.disc, b.line);
      if (b.halo) { this.scene.remove(b.halo); b.halo.geometry.dispose(); (b.halo.material as THREE.Material).dispose(); }
      b.disc.geometry.dispose();
      (b.disc.material as THREE.Material).dispose();
      b.geometry.dispose();
      b.material.dispose();
    }
    this.bodies = [];
    const mMax = masses !== undefined ? Math.max(...masses) : 1;
    for (let i = 0; i < n; i++) {
      const size = masses !== undefined ? Math.sqrt(masses[i]! / mMax) : 1;
      const slot = slots?.[i] ?? i, color = this.bodyColor(slot);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(1, 32), new THREE.MeshBasicMaterial({ color }));
      disc.position.z = 1;
      let halo: THREE.Mesh | null = null;
      if (this.style.halo) {
        halo = new THREE.Mesh(new THREE.CircleGeometry(1, 32), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: this.style.halo[1], depthWrite: false }));
        halo.position.z = 0.9;
        this.scene.add(halo);
      }
      const geometry = new LineGeometry();
      const material = new LineMaterial({ linewidth: Math.max(MIN_TRAIL_WIDTH, TRAIL_WIDTH * size), vertexColors: true, worldUnits: false });
      material.resolution.set(this.container.clientWidth, this.container.clientHeight);
      const line = new Line2(geometry, material);
      line.visible = false;
      this.scene.add(line, disc);
      this.bodies.push({ disc, halo, line, material, geometry, trail: new Float32Array(this.trailLength * 3), size, slot });
    }
    this.filled = 0;
    this.setupDots(n);
    this.clearFlashes();
    this.setLink(null);
    this.updateDiscScale();
  }

  /**
   * Show the segment (x0, y0)–(x1, y1) briefly; it fades out over `ms` (default FLASH_MS).
   * With `body`, it is drawn in that body's color, or with `color` in that CSS color,
   * twice as wide; otherwise in the text color.
   */
  flashLine(x0: number, y0: number, x1: number, y1: number, style: { readonly body?: number; readonly color?: string; readonly ms?: number } = {}): void {
    const geometry = new LineGeometry();
    geometry.setPositions([x0, y0, 0.5, x1, y1, 0.5]);
    const material = new LineMaterial({
      color: style.color ?? (style.body !== undefined ? this.bodyColor(style.body) : this.theme.text),
      linewidth: style.body !== undefined || style.color !== undefined ? 2 * FLASH_WIDTH : FLASH_WIDTH, worldUnits: false, transparent: true, opacity: 1,
    });
    material.resolution.set(this.container.clientWidth, this.container.clientHeight);
    const line = new Line2(geometry, material);
    this.scene.add(line);
    this.flashes.push({ line, material, born: performance.now(), ms: style.ms ?? FLASH_MS });
  }

  setBounds(bounds: Bounds): void {
    this.bounds = bounds;
    this.resize();
    this.updateDiscScale();
  }

  /** The point of the plane under the client (window) coordinates of a pointer event. */
  pointAt(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.renderer.domElement.getBoundingClientRect(), c = this.camera;
    const u = (clientX - r.left) / r.width, v = (clientY - r.top) / r.height;
    return { x: c.left + u * (c.right - c.left), y: c.top - v * (c.top - c.bottom) };
  }

  /** Turn the background axes by `angle` (radians, counterclockwise about the origin). */
  setAxesAngle(angle: number): void {
    this.axes.rotation.z = angle;
  }

  clearTrails(): void {
    this.filled = 0;
    for (const b of this.bodies) b.line.visible = false;
    this.dotCount = 0;
    this.dotsDirty = true;
  }

  /** Dots mode: draw the dots instead of the trail curves. */
  setDotsVisible(visible: boolean): void {
    this.dotsVisible = visible;
    if (this.dots) this.dots.visible = visible;
    for (const b of this.bodies) b.line.visible = !visible && this.filled >= 2;
    this.dotsDirty = true;
  }

  /** Join bodies i and j by a line that follows them (null: no line). */
  setLink(pair: readonly [number, number] | null): void {
    this.linkPair = pair;
    this.link.visible = pair !== null && pair[1] < this.bodies.length;
  }

  /**
   * Add a dot for every body at positions q (on the trail at its current end).
   * Highlighted dots are drawn in the text color instead of the body colors.
   */
  pushDot(q: Float64Array, highlight = false): void {
    const n = this.bodies.length;
    if (n === 0) return;
    if (this.dotCount === DOT_CAP) {
      // Full: drop the oldest quarter at once, so a stream of dots (e.g. a tiny
      // fixed step) costs O(1) per dot rather than a full shift each time.
      const drop = DOT_CAP / 4;
      this.dotPositions.copyWithin(0, 3 * n * drop, 3 * n * DOT_CAP);
      this.dotSerial.copyWithin(0, drop, DOT_CAP);
      this.dotHighlight.copyWithin(0, drop, DOT_CAP);
      this.dotCount -= drop;
    }
    const row = this.dotCount;
    for (let i = 0; i < n; i++) {
      this.dotPositions[3 * (row * n + i)] = q[2 * i]!;
      this.dotPositions[3 * (row * n + i) + 1] = q[2 * i + 1]!;
      this.dotPositions[3 * (row * n + i) + 2] = 0.5;
    }
    this.dotSerial[row] = this.pushes;
    this.dotHighlight[row] = highlight ? 1 : 0;
    this.dotCount += 1;
    this.dotsDirty = true;
  }

  /** Move the bodies to positions q and extend their trails (drawn at the next render). */
  push(q: Float64Array): void {
    const full = this.filled === this.trailLength;
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i]!, x = q[2 * i]!, y = q[2 * i + 1]!;
      b.disc.position.set(x, y, 1);
      b.halo?.position.set(x, y, 0.9);
      if (full) b.trail.copyWithin(0, 3); // drop the oldest sample
      const k = full ? this.trailLength - 1 : this.filled;
      b.trail[3 * k] = x;
      b.trail[3 * k + 1] = y;
      b.trail[3 * k + 2] = 0;
    }
    if (!full) this.filled += 1;
    this.pushes += 1;
    this.dirty = true;
  }

  render(): void {
    if (this.link.visible) this.updateLink();
    if (this.flashes.length > 0) this.fadeFlashes();
    if (this.dirty && this.filled >= 2) this.updateTrails();
    this.dirty = false;
    if (this.dotsDirty) this.updateDots();
    this.renderer.render(this.scene, this.camera);
  }

  applyTheme(theme: Theme): void {
    this.theme = theme;
    this.linkMaterial.color.set(theme.text);
    this.renderer.setClearColor(theme.surface);
    (this.axes.material as THREE.LineBasicMaterial).color.set(theme.grid);
    for (const b of this.bodies) {
      (b.disc.material as THREE.MeshBasicMaterial).color.set(this.bodyColor(b.slot));
      if (b.halo) (b.halo.material as THREE.MeshBasicMaterial).color.set(this.bodyColor(b.slot));
    }
    if (this.filled >= 2) this.updateTrails();
    this.dotsDirty = true;
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    this.setBodyCount(0);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // --- internals ------------------------------------------------------------------

  private fadeFlashes(): void {
    const now = performance.now();
    this.flashes = this.flashes.filter((f) => {
      const age = (now - f.born) / f.ms;
      if (age < 1) { f.material.opacity = 1 - age; return true; }
      this.scene.remove(f.line);
      f.line.geometry.dispose();
      f.material.dispose();
      return false;
    });
  }

  private clearFlashes(): void {
    for (const f of this.flashes) { this.scene.remove(f.line); f.line.geometry.dispose(); f.material.dispose(); }
    this.flashes = [];
  }

  private setupDots(n: number): void {
    if (this.dots) {
      this.scene.remove(this.dots);
      this.dots.geometry.dispose();
      (this.dots.material as THREE.Material).dispose();
      this.dots = null;
    }
    this.dotCount = 0;
    if (n === 0) return;
    this.dotPositions = new Float32Array(DOT_CAP * n * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.dotPositions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(DOT_CAP * n * 3), 3));
    geometry.setDrawRange(0, 0);
    const material = new THREE.PointsMaterial({
      size: DOT_SIZE, sizeAttenuation: false, vertexColors: true, map: this.dotTexture, alphaTest: 0.5, transparent: true,
    });
    this.dots = new THREE.Points(geometry, material);
    this.dots.frustumCulled = false;
    this.dots.visible = this.dotsVisible;
    this.scene.add(this.dots);
  }

  /** Drop dots whose stretch of trail is gone, then upload. */
  private updateDots(): void {
    this.dotsDirty = false;
    if (!this.dots) return;
    const n = this.bodies.length, oldest = this.pushes - this.filled;
    let drop = 0;
    while (drop < this.dotCount && this.dotSerial[drop]! < oldest) drop += 1;
    if (drop > 0) {
      this.dotPositions.copyWithin(0, 3 * n * drop, 3 * n * this.dotCount);
      this.dotSerial.copyWithin(0, drop, this.dotCount);
      this.dotHighlight.copyWithin(0, drop, this.dotCount);
      this.dotCount -= drop;
    }
    // Each body's color (or the text color, if highlighted), fading toward the
    // background with age, like the trails.
    const colors = this.dots.geometry.getAttribute("color") as THREE.BufferAttribute;
    const surface = new THREE.Color(this.theme.surface), c = new THREE.Color(), text = new THREE.Color(this.theme.text);
    const bodyColors = this.bodies.map((b) => new THREE.Color(this.bodyColor(b.slot)));
    for (let row = 0; row < this.dotCount; row++) {
      const f = 0.15 + (0.85 * (row + 1)) / this.dotCount, highlight = this.dotHighlight[row] === 1;
      for (let i = 0; i < n; i++) {
        c.copy(surface).lerp(highlight ? text : bodyColors[i]!, f);
        colors.setXYZ(row * n + i, c.r, c.g, c.b);
      }
    }
    colors.needsUpdate = true;
    const pos = this.dots.geometry.getAttribute("position") as THREE.BufferAttribute;
    pos.needsUpdate = true;
    this.dots.geometry.setDrawRange(0, this.dotCount * n);
  }

  private static circleTexture(): THREE.Texture {
    const size = 64, canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 2, 0, 2 * Math.PI);
    ctx.fill();
    return new THREE.CanvasTexture(canvas);
  }

  /** Trails fade from the surface color (oldest) to the body color (newest). */
  private updateTrails(): void {
    const n = this.filled, surface = new THREE.Color(this.theme.surface), c = new THREE.Color();
    this.bodies.forEach((b) => {
      const body = new THREE.Color(this.bodyColor(b.slot));
      const colors = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) {
        c.copy(surface).lerp(body, ((k + 1) / n) ** (this.style.fade ?? 1));
        colors[3 * k] = c.r; colors[3 * k + 1] = c.g; colors[3 * k + 2] = c.b;
      }
      // LineGeometry reallocates on every call; fine for a few bodies × trailLength points.
      b.geometry.dispose();
      b.geometry = new LineGeometry();
      b.geometry.setPositions(b.trail.subarray(0, 3 * n));
      b.geometry.setColors(colors);
      b.line.geometry = b.geometry;
      b.line.computeLineDistances();
      b.line.visible = !this.dotsVisible;
    });
  }

  private updateLink(): void {
    const [i, j] = this.linkPair!, a = this.bodies[i]!.disc.position, b = this.bodies[j]!.disc.position;
    // LineGeometry reallocates on every call; once per frame is fine.
    this.link.geometry.dispose();
    this.link.geometry = new LineGeometry();
    this.link.geometry.setPositions([a.x, a.y, 0.8, b.x, b.y, 0.8]);
  }

  private bodyColor(slot: number): string {
    return this.theme.bodies[slot % this.theme.bodies.length]!;
  }

  private updateDiscScale(): void {
    const span = Math.max(this.bounds.xmax - this.bounds.xmin, this.bounds.ymax - this.bounds.ymin);
    for (const b of this.bodies) {
      const r = BODY_RADIUS * span * b.size * (this.style.bodyScale ?? 1);
      b.disc.scale.setScalar(r);
      if (b.halo) b.halo.scale.setScalar(r * this.style.halo![0]);
    }
  }

  /** Fit the bounds into the container, preserving aspect ratio. */
  private resize(): void {
    const w = Math.max(1, this.container.clientWidth), h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    for (const b of this.bodies) b.material.resolution.set(w, h);
    for (const f of this.flashes) f.material.resolution.set(w, h);
    this.linkMaterial.resolution.set(w, h);

    const { xmin, xmax, ymin, ymax } = this.bounds;
    const cx = (xmin + xmax) / 2, cy = (ymin + ymax) / 2;
    let halfW = (xmax - xmin) / 2, halfH = (ymax - ymin) / 2;
    if (halfW / halfH > w / h) halfH = (halfW * h) / w; else halfW = (halfH * w) / h;
    this.camera.left = cx - halfW;
    this.camera.right = cx + halfW;
    this.camera.top = cy + halfH;
    this.camera.bottom = cy - halfH;
    this.camera.updateProjectionMatrix();
  }
}
