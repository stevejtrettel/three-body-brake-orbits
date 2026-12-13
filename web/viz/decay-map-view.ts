// A decay-time map of free-fall starts (written by slop/decay-map.ts): bodies A, B, C at
// rest at (−1/2, 0), (1/2, 0), (x, y); each grid point (x, y) colored by how long the triple
// lasts before one body escapes, white if none has by tMax. Drawn on a canvas at equal
// aspect, with axes, the triangle x ≥ 0, y ≥ 0, (x + 1/2)² + y² ≤ 1, a marked current
// start, and optionally the outline of another map's window. Hover and click report the
// grid point under the mouse.

import { DOMAIN_HEIGHT, domainBoundary } from "../src/coords/anosova.ts";
import { currentTheme, onThemeChange, type Theme } from "./theme.ts";

/** The triangle's boundary from E round to L (src/coords/anosova.ts). */
const BOUNDARY = domainBoundary(120);

/** One placement of the masses: masses[k] at body k (A, B, C). */
export interface DecayMapPanel {
  readonly masses: readonly number[];
  /** Row-major, row 0 at y = y0. 0, 1, 2: that body escapes; SURVIVED; FAILED; −1: not computed. */
  readonly codes: readonly number[];
  /** Escape time (or when the integrator stopped), in mean crossing times τ. */
  readonly times: readonly number[];
}

/** The JSON written by slop/decay-map.ts. */
export interface DecayMapData {
  readonly name: string;
  /** The rectangle computed, or null for the triangle (its bounding box, points outside it skipped). */
  readonly window: readonly [number, number, number, number] | null;
  readonly x0: number;
  readonly y0: number;
  readonly spacing: number;
  readonly cols: number;
  readonly rows: number;
  readonly settings: { readonly tMax: number; readonly tol: number; readonly regularize: boolean };
  readonly panels: readonly DecayMapPanel[];
}

export const SURVIVED = 3, FAILED = 4;

/** A grid point and what happened to it. */
export interface DecayPoint {
  readonly x: number;
  readonly y: number;
  readonly code: number;
  readonly t: number;
}

/** In words, e.g. "B (mass 4) escapes at t = 12.3τ". */
export function describeOutcome(p: DecayPoint, masses: readonly number[], tMax: number): string {
  if (p.code < 0) return "not computed";
  if (p.code === SURVIVED) return `no escape by t = ${tMax}τ`;
  if (p.code === FAILED) return `integrator stopped at t = ${p.t.toFixed(2)}τ`;
  return `${"ABC"[p.code]} (mass ${masses[p.code]}) escapes at t = ${p.t.toFixed(2)}τ`;
}

type RGB = readonly [number, number, number];
// Escapes: dark (early) to pale (late), on a log scale of t. Survivors white. (As in slop/decay-map.ts.)
const RAMP: readonly RGB[] = [[0x14, 0x16, 0x3d], [0x3a, 0x4f, 0xa8], [0x4a, 0xa3, 0xc4], [0xc6, 0xe8, 0xe2]];
const SURVIVOR: RGB = [0xff, 0xff, 0xff];
const FAILURE: RGB = [0xd6, 0x45, 0x2a];

/** The color of an outcome; null for a point not computed. */
export function decayColor(code: number, t: number, tMax: number): RGB | null {
  if (code < 0) return null;
  if (code === SURVIVED) return SURVIVOR;
  if (code === FAILED) return FAILURE;
  return rampColor(Math.log1p(t) / Math.log1p(tMax));
}

/** The escape-time ramp at f ∈ [0, 1] (0: escapes at once, 1: at tMax). */
function rampColor(f: number): RGB {
  const s = Math.min(1, Math.max(0, f)) * (RAMP.length - 1), k = Math.min(RAMP.length - 2, Math.floor(s)), u = s - k;
  const a = RAMP[k]!, b = RAMP[k + 1]!;
  return [a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1]), a[2] + u * (b[2] - a[2])];
}

const css = (c: RGB) => `rgb(${c.map(Math.round).join(",")})`;
/** CSS colors for legends: the ramp as a gradient (early to late), survivors, failures. */
export const LEGEND = {
  ramp: `linear-gradient(90deg, ${Array.from({ length: 6 }, (_, k) => css(rampColor(k / 5))).join(", ")})`,
  survivor: css(SURVIVOR),
  failure: css(FAILURE),
};

/** About n round-numbered ticks in [lo, hi], and the decimals to print them with. */
function ticks(lo: number, hi: number, n: number): { values: number[]; digits: number } {
  const raw = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw)!;
  const values: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) values.push(Math.round(v / step) * step);
  return { values, digits: Math.max(0, -Math.floor(Math.log10(step) + 1e-9)) };
}

export interface DecayMapViewOptions {
  readonly onHover?: (p: DecayPoint | null) => void;
  readonly onClick?: (p: DecayPoint) => void;
}

const PAD = { l: 44, r: 10, t: 8, b: 26 };

export class DecayMapView {
  private readonly canvas: HTMLCanvasElement;
  private readonly image: HTMLCanvasElement; // one pixel per grid point
  private panel = 0;
  private current: { x: number; y: number } | null = null;
  private box: readonly [number, number, number, number] | null = null;
  private theme: Theme = currentTheme();
  private scale = 1; // CSS pixels per grid cell
  private readonly container: HTMLElement;
  private readonly data: DecayMapData;

  constructor(container: HTMLElement, data: DecayMapData, options: DecayMapViewOptions = {}) {
    this.container = container;
    this.data = data;
    this.canvas = document.createElement("canvas");
    this.canvas.style.display = "block";
    this.canvas.style.cursor = "crosshair";
    container.append(this.canvas);
    this.image = document.createElement("canvas");
    this.image.width = data.cols;
    this.image.height = data.rows;
    this.paintImage();
    new ResizeObserver(() => this.draw()).observe(container);
    onThemeChange((t) => { this.theme = t; this.draw(); });
    this.canvas.addEventListener("mousemove", (e) => options.onHover?.(this.pointAt(e)));
    this.canvas.addEventListener("mouseleave", () => options.onHover?.(null));
    this.canvas.addEventListener("click", (e) => {
      const p = this.pointAt(e);
      if (p) options.onClick?.(p);
    });
  }

  /** The masses of the placement shown. */
  get masses(): readonly number[] { return this.data.panels[this.panel]!.masses; }

  /** Show placement `index` of the data. */
  setPanel(index: number): void {
    this.panel = index;
    this.paintImage();
    this.draw();
  }

  /** Mark the current start (null: none). */
  setCurrent(p: { x: number; y: number } | null): void {
    this.current = p;
    this.draw();
  }

  /** Outline a rectangle [x0, y0, x1, y1] (e.g. another map's window); null: none. */
  setBox(box: readonly [number, number, number, number] | null): void {
    this.box = box;
    this.draw();
  }

  /** The grid point under a mouse event, or null outside the map. */
  private pointAt(e: MouseEvent): DecayPoint | null {
    const r = this.canvas.getBoundingClientRect(), { cols, rows, x0, y0, spacing } = this.data;
    const c = Math.floor((e.clientX - r.left - PAD.l) / this.scale), row = rows - 1 - Math.floor((e.clientY - r.top - PAD.t) / this.scale);
    if (c < 0 || c >= cols || row < 0 || row >= rows) return null;
    const i = row * cols + c, panel = this.data.panels[this.panel]!;
    return { x: x0 + c * spacing, y: y0 + row * spacing, code: panel.codes[i]!, t: panel.times[i]! };
  }

  private paintImage(): void {
    const { cols, rows, settings } = this.data, panel = this.data.panels[this.panel]!;
    const ctx = this.image.getContext("2d")!, img = ctx.createImageData(cols, rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c, rgb = decayColor(panel.codes[i]!, panel.times[i]!, settings.tMax);
      const o = ((rows - 1 - r) * cols + c) * 4; // y up
      if (rgb) { img.data[o] = rgb[0]; img.data[o + 1] = rgb[1]; img.data[o + 2] = rgb[2]; img.data[o + 3] = 255; }
    }
    ctx.putImageData(img, 0, 0);
  }

  private draw(): void {
    const { cols, rows, x0, y0, spacing } = this.data, th = this.theme;
    const W = this.container.clientWidth, H = this.container.clientHeight;
    if (W === 0) return;
    // Square cells, as large as fit the container (its height too, if it has one).
    const byW = (W - PAD.l - PAD.r) / cols, byH = H > PAD.t + PAD.b ? (H - PAD.t - PAD.b) / rows : Infinity;
    this.scale = Math.max(0.5, Math.min(byW, byH));
    const iw = cols * this.scale, ih = rows * this.scale, cw = PAD.l + iw + PAD.r, ch = PAD.t + ih + PAD.b;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(cw * dpr);
    this.canvas.height = Math.round(ch * dpr);
    this.canvas.style.width = `${cw}px`;
    this.canvas.style.height = `${ch}px`;
    const ctx = this.canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    // Data → CSS pixels: grid point (c, r) is the center of its cell.
    const X = (x: number) => PAD.l + ((x - x0) / spacing + 0.5) * this.scale;
    const Y = (y: number) => PAD.t + ih - ((y - y0) / spacing + 0.5) * this.scale;
    ctx.fillStyle = th.grid;
    ctx.fillRect(PAD.l, PAD.t, iw, ih);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.image, PAD.l, PAD.t, iw, ih);

    // The triangle's boundary, clipped to the map.
    ctx.save();
    ctx.beginPath(); ctx.rect(PAD.l, PAD.t, iw, ih); ctx.clip();
    ctx.strokeStyle = th.dark ? "rgba(255,255,255,0.45)" : "rgba(11,11,11,0.4)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(X(0), Y(DOMAIN_HEIGHT));
    for (const [x, y] of BOUNDARY) ctx.lineTo(X(x), Y(y));
    ctx.stroke();
    if (this.box) {
      const [bx0, by0, bx1, by1] = this.box;
      ctx.strokeStyle = th.dark ? "#f0efec" : "#0b0b0b";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(X(bx0), Y(by1), X(bx1) - X(bx0), Y(by0) - Y(by1));
    }
    if (this.current) {
      const cx = X(this.current.x), cy = Y(this.current.y);
      for (const [color, width] of [["#0b0b0b", 4], ["#ffcf3a", 2]] as const) {
        ctx.strokeStyle = color; ctx.lineWidth = width;
        ctx.beginPath(); ctx.arc(cx, cy, 6, 0, 2 * Math.PI); ctx.stroke();
      }
    }
    ctx.restore();

    // Axes.
    const x1 = x0 + (cols - 1) * spacing, y1 = y0 + (rows - 1) * spacing;
    ctx.fillStyle = th.textSecondary;
    ctx.strokeStyle = th.muted;
    ctx.font = "11px system-ui, sans-serif";
    ctx.lineWidth = 1;
    const tx = ticks(x0, x1, Math.max(2, Math.floor(iw / 70)));
    ctx.textAlign = "center"; ctx.textBaseline = "top";
    for (const v of tx.values) {
      ctx.beginPath(); ctx.moveTo(X(v), PAD.t + ih); ctx.lineTo(X(v), PAD.t + ih + 4); ctx.stroke();
      ctx.fillText(v.toFixed(tx.digits), X(v), PAD.t + ih + 7);
    }
    const ty = ticks(y0, y1, Math.max(2, Math.floor(ih / 50)));
    ctx.textAlign = "right"; ctx.textBaseline = "middle";
    for (const v of ty.values) {
      ctx.beginPath(); ctx.moveTo(PAD.l - 4, Y(v)); ctx.lineTo(PAD.l, Y(v)); ctx.stroke();
      ctx.fillText(v.toFixed(ty.digits), PAD.l - 7, Y(v));
    }
  }
}
