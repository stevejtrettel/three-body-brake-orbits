// The starts map (slop/prototypes/section-demo/NOTES.md §4): the scene's plane of starts, one pixel per grid start. Stable: the
// look's solid ink; lost: shaded from ≈ the paper (lost at once) toward a mid tone (lasted long), by
// the log of the returns survived; empty cells (no start there) show the page.
// Pointer: press and drag scrubs through the starts, release launches the one under the pointer;
// plain hover only reports. Pinch or mouse wheel zooms about the pointer, two-finger scroll or
// shift-drag pans, double-click returns to the scene's frame; zoom and pan glide, within limits.

import { look } from "./look.ts";
import type { Scene } from "./scene.ts";
import type { Start, Starts } from "./starts.ts";

const cssVar = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function rgbOf(css: string): number[] {
  const c = document.createElement("canvas").getContext("2d")!;
  c.fillStyle = css; c.fillRect(0, 0, 1, 1);
  return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3);
}
type View = { cx: number; cy: number; s: number }; // center, px per unit

export interface StartsMapEvents {
  /** The pointer is down and over this start (null: none there). */
  scrub(s: Start | null): void;
  /** The pointer went up (or was cancelled): scrubbing is over. */
  end(): void;
  /** Released over this start: launch it. */
  pick(s: Start): void;
  /** The text for the start under the pointer ("" for none). */
  readout(text: string): void;
}

export class StartsMap {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly image = document.createElement("canvas"); // one pixel per grid start
  private view: View = { cx: 0, cy: 0, s: 1 };
  private goal: View = { cx: 0, cy: 0, s: 1 }; // where the view is gliding to
  private gliding = false;
  private fitted = false;
  private selected: { x: number; y: number } | null = null;

  private readonly canvas: HTMLCanvasElement;
  private readonly scene: Scene;
  private readonly starts: Starts;
  private readonly on: StartsMapEvents;

  constructor(canvas: HTMLCanvasElement, scene: Scene, starts: Starts, on: StartsMapEvents) {
    this.canvas = canvas; this.scene = scene; this.starts = starts; this.on = on;
    this.ctx = canvas.getContext("2d")!;
    this.listen();
    new ResizeObserver(() => { if (!this.fitted) this.fit(); this.draw(); }).observe(canvas);
    this.paint();
  }

  /** Repaint in the current look (after a light/dark switch). */
  restyle(): void { this.paint(); this.draw(); }
  /** Mark the launched start. */
  select(x: number, y: number): void { this.selected = { x, y }; this.draw(); }

  // --- what a start is, in words ------------------------------------------------------------------

  /** "v₃ = (…) · stable for all 30,000 syzygies (5,000 returns)", or how and when it was lost. */
  describe(s: Start): string {
    const S = this.scene, [x, y] = S.planeNames;
    const when = `${s.crossings.toLocaleString()} ${S.crossingName[1]}${S.perReturn > 1 ? ` (${Math.floor(s.crossings / S.perReturn).toLocaleString()} returns)` : ""}`;
    if (this.starts.words) return `(${x}, ${y}) = (${s.x.toFixed(5)}, ${s.y.toFixed(5)}) · ${this.starts.words[s.fate === "stable" ? 1 : 0]}`;
    const at = `(${x}, ${y}) = (${s.x.toFixed(4)}, ${s.y.toFixed(4)})`;
    if (s.fate === "stable") return `${at} · stable for all ${when}`;
    return `${at} · ${s.fate === "collision" ? "near-collision" : s.fate === "escape" ? "near-escape" : "stopped"} after ${when}`;
  }

  // --- input --------------------------------------------------------------------------------------

  private listen(): void {
    const c = this.canvas, at = (e: MouseEvent) => this.starts.at(...this.toWorld(e.offsetX, e.offsetY));
    let mode: "scrub" | "pan" | null = null, last: [number, number] = [0, 0];
    const report = (s: Start | null) => this.on.readout(s ? this.describe(s) : "");
    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1, dx = e.deltaX * unit, dy = e.deltaY * unit;
      if (e.ctrlKey) this.zoomAt(e.offsetX, e.offsetY, Math.exp(-dy * 0.012)); // trackpad pinch (and ctrl-wheel)
      else if (e.deltaMode === 0 && (dx !== 0 || Math.abs(dy) < 40)) this.panBy(-dx, -dy); // trackpad two-finger scroll
      else this.zoomAt(e.offsetX, e.offsetY, Math.exp(-dy * 0.0018)); // mouse wheel
    }, { passive: false });
    c.addEventListener("pointerdown", (e) => {
      c.setPointerCapture(e.pointerId);
      mode = e.shiftKey ? "pan" : "scrub"; last = [e.offsetX, e.offsetY];
      if (mode === "scrub") { const s = at(e); this.on.scrub(s); report(s); }
    });
    c.addEventListener("pointermove", (e) => {
      if (mode === "pan") { this.panBy(e.offsetX - last[0], e.offsetY - last[1]); last = [e.offsetX, e.offsetY]; return; }
      const s = at(e);
      if (mode === "scrub") this.on.scrub(s);
      report(s);
    });
    const up = (e: PointerEvent) => {
      const was = mode; mode = null;
      if (was !== "scrub") return;
      const s = e.type === "pointerup" ? at(e) : null;
      this.on.end();
      if (s) this.on.pick(s);
    };
    c.addEventListener("pointerup", up);
    c.addEventListener("pointercancel", up);
    c.addEventListener("dblclick", () => { this.goal = this.fitView(); this.glide(); });
  }

  // --- the view: fit, limits, zoom and pan, gliding -----------------------------------------------

  /** The plot area: the canvas minus room for the title and readout (top) and the axes (left, bottom). */
  private plot(): { l: number; t: number; w: number; h: number } {
    const M = { l: 34, t: 48, r: 14, b: 32 };
    return { l: M.l, t: M.t, w: Math.max(1, this.canvas.clientWidth - M.l - M.r), h: Math.max(1, this.canvas.clientHeight - M.t - M.b) };
  }
  private toScreen(x: number, y: number): [number, number] { const p = this.plot(), v = this.view; return [p.l + p.w / 2 + (x - v.cx) * v.s, p.t + p.h / 2 - (y - v.cy) * v.s]; }
  private toWorld(px: number, py: number): [number, number] { const p = this.plot(), v = this.view; return [v.cx + (px - p.l - p.w / 2) / v.s, v.cy - (py - p.t - p.h / 2) / v.s]; }

  /** The view that shows the scene's frame. */
  private fitView(): View {
    const p = this.plot(), F = this.scene.frame;
    return { cx: (F.x0 + F.x1) / 2, cy: (F.y0 + F.y1) / 2, s: Math.min(p.w / (F.x1 - F.x0), p.h / (F.y1 - F.y0)) };
  }

  private fit(): void {
    if (!this.canvas.clientWidth || !this.canvas.clientHeight) return;
    this.view = this.fitView(); this.goal = { ...this.view };
    this.fitted = true;
  }

  /** Zoom between 0.9× and 60× the fitted scale; keep the view's center over the grid. */
  private clampGoal(): void {
    const f = this.fitView().s, g = this.goal, G = this.scene.grid;
    g.s = Math.min(60 * f, Math.max(0.9 * f, g.s));
    g.cx = Math.min(G.x0 + (G.nx - 1) * G.step, Math.max(G.x0, g.cx));
    g.cy = Math.min(G.y0 + (G.ny - 1) * G.step, Math.max(G.y0, g.cy));
  }

  /** Zoom the goal by `factor` about the screen point (px, py), keeping the point under it fixed. */
  private zoomAt(px: number, py: number, factor: number): void {
    const p = this.plot(), g = this.goal, ox = px - p.l - p.w / 2, oy = py - p.t - p.h / 2;
    const wx = g.cx + ox / g.s, wy = g.cy - oy / g.s;
    g.s *= factor; this.clampGoal();
    g.cx = wx - ox / g.s; g.cy = wy + oy / g.s;
    this.clampGoal(); this.glide();
  }

  private panBy(dx: number, dy: number): void { this.goal.cx -= dx / this.goal.s; this.goal.cy += dy / this.goal.s; this.clampGoal(); this.glide(); }

  /** Ease the shown view toward the goal each frame (scale in log, then center) until it arrives. */
  private glide(): void {
    if (this.gliding) return;
    this.gliding = true;
    const step = () => {
      const v = this.view, g = this.goal, E = 0.28;
      v.s = Math.exp(Math.log(v.s) + E * (Math.log(g.s) - Math.log(v.s)));
      v.cx += E * (g.cx - v.cx); v.cy += E * (g.cy - v.cy);
      const done = Math.abs(Math.log(g.s / v.s)) < 1e-3 && Math.abs(g.cx - v.cx) * v.s < 0.3 && Math.abs(g.cy - v.cy) * v.s < 0.3;
      if (done) this.view = { ...g };
      this.draw();
      if (done) this.gliding = false; else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // --- drawing ------------------------------------------------------------------------------------

  /** Color every grid start into the one-pixel-per-start image. */
  private paint(): void {
    const G = this.scene.grid, max = this.scene.maxReturns;
    this.image.width = G.nx; this.image.height = G.ny;
    const ic = this.image.getContext("2d")!, img = ic.createImageData(G.nx, G.ny);
    const L = look(), solid = rgbOf(L.stable), early = rgbOf(L.lostEarly), late = rgbOf(L.lostLate);
    if (this.starts.words) { // a picture: dark cells solid, the rest as "lost at once"
      for (let j = 0; j < G.ny; j++) for (let i = 0; i < G.nx; i++) {
        const c = this.starts.isDark(i, j) ? solid : early, p = 4 * ((G.ny - 1 - j) * G.nx + i);
        img.data[p] = c[0]!; img.data[p + 1] = c[1]!; img.data[p + 2] = c[2]!; img.data[p + 3] = 255;
      }
      ic.putImageData(img, 0, 0);
      return;
    }
    for (let j = 0; j < G.ny; j++) for (let i = 0; i < G.nx; i++) {
      const s = this.starts.cell(i, j), p = 4 * ((G.ny - 1 - j) * G.nx + i);
      if (!s) continue; // no start here: transparent
      const t = Math.log1p(s.returns) / Math.log1p(max);
      const c = s.fate === "stable" ? solid : early.map((b, m) => b + t * (late[m]! - b));
      img.data[p] = c[0]!; img.data[p + 1] = c[1]!; img.data[p + 2] = c[2]!; img.data[p + 3] = 255;
    }
    ic.putImageData(img, 0, 0);
  }

  draw(): void {
    const dpr = devicePixelRatio, w = this.canvas.clientWidth, h = this.canvas.clientHeight, ctx = this.ctx, P = this.plot(), G = this.scene.grid, L = look();
    if (this.canvas.width !== w * dpr || this.canvas.height !== h * dpr) { this.canvas.width = w * dpr; this.canvas.height = h * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // The plot area, clipped: the starts, where the grid ends, the landmarks, the launched start.
    ctx.save();
    ctx.beginPath(); ctx.rect(P.l, P.t, P.w, P.h); ctx.clip();
    ctx.imageSmoothingEnabled = false;
    const half = G.step / 2, [ax, ay] = this.toScreen(G.x0 - half, G.y0 + (G.ny - 1) * G.step + half);
    const gw = G.nx * G.step * this.view.s, gh = G.ny * G.step * this.view.s;
    ctx.drawImage(this.image, ax, ay, gw, gh);
    ctx.strokeStyle = cssVar("--border") || "#333"; ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(ax) + 0.5, Math.round(ay) + 0.5, Math.round(gw), Math.round(gh));
    ctx.fillStyle = L.now;
    for (const m of this.scene.landmarks) { const [px, py] = this.toScreen(m.x, m.y); ctx.beginPath(); ctx.arc(px, py, 3.5, 0, 2 * Math.PI); ctx.fill(); }
    if (this.selected) {
      const [px, py] = this.toScreen(this.selected.x, this.selected.y);
      ctx.strokeStyle = L.select; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(px, py, 8, 0, 2 * Math.PI); ctx.stroke();
    }
    ctx.restore();
    // Margins: tick marks at round values of whatever is in view (no numbers), and the axis names.
    const [x0, y0] = this.toWorld(P.l, P.t + P.h), [x1, y1] = this.toWorld(P.l + P.w, P.t);
    const step = (lo: number, hi: number, n: number) => { const r = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(r)); return [1, 2, 5, 10].map((m) => m * p).find((m) => m >= r)!; };
    const sx = step(x0, x1, Math.max(2, Math.floor(P.w / 80))), sy = step(y0, y1, Math.max(2, Math.floor(P.h / 50)));
    ctx.fillStyle = cssVar("--muted") || "#888";
    for (let k = Math.ceil(x0 / sx - 1e-9); k * sx <= x1 + 1e-9; k++) ctx.fillRect(this.toScreen(k * sx, 0)[0], P.t + P.h, 1, 5);
    for (let k = Math.ceil(y0 / sy - 1e-9); k * sy <= y1 + 1e-9; k++) ctx.fillRect(P.l - 5, this.toScreen(0, k * sy)[1], 5, 1);
    ctx.fillStyle = cssVar("--text-2") || "#aaa"; ctx.font = 'italic 15px "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
    ctx.textBaseline = "middle"; ctx.textAlign = "center";
    ctx.fillText(this.scene.planeNames[0], P.l + P.w / 2, P.t + P.h + 18);
    ctx.fillText(this.scene.planeNames[1], P.l - 18, P.t + P.h / 2);
    ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
  }
}
