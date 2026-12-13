// The orbit panel (slop/prototypes/section-demo/NOTES.md §4): the launched start integrated live (LiveOrbit, regularized), its
// section crossings counted through LiveOrbit's general section hook. Every crossing flashes the
// scene's segment faintly; every return of the map flashes it in the "now" color and hands the
// section point to the page. A start the survey lost freezes where the survey stopped, with a note
// ("continue anyway" lets the browser's integrator go on). While the map is being scrubbed, the
// orbit pauses and the scrubbed start's initial condition is drawn instead (velocities as arrows).

import { LiveOrbit } from "../live-orbit.ts";
import { currentTheme } from "../theme.ts";
import { look } from "./look.ts";
import type { Fate, Scene, SectionPoint } from "./scene.ts";

/** Where the survey stopped this start: after `crossings` crossings, by `fate`. */
export interface Stop { readonly crossings: number; readonly fate: Fate }

export interface OrbitEvents {
  /** A return of the map reached by the animation: its section point. */
  onReturn(p: SectionPoint): void;
  /** Counts changed (crossings, returns), or the run froze (frozen = true). */
  onCount(crossings: number, returns: number, frozen: boolean): void;
}

const ARROW = 0.12; // preview: world length per unit of velocity

export class OrbitPanel {
  private readonly live: LiveOrbit;
  private readonly preview: HTMLCanvasElement;
  private readonly note: HTMLElement;
  private crossings = 0;
  private returns = 0;
  private stop: Stop | null = null;
  private y0: Float64Array = new Float64Array(0); // the launched start's initial state
  private frozen = false;
  private previewing: { x: number; y: number } | null = null;
  private speed = 1;

  private readonly pane: HTMLElement;
  private readonly title: HTMLElement;
  private readonly scene: Scene;
  private readonly on: OrbitEvents;

  constructor(pane: HTMLElement, title: HTMLElement, scene: Scene, on: OrbitEvents) {
    this.pane = pane; this.title = title; this.scene = scene; this.on = on;
    const host = document.createElement("div"); host.className = "orbit-host"; pane.append(host);
    const overlay = document.createElement("div"); overlay.className = "overlay"; overlay.hidden = true; pane.append(overlay);
    this.preview = document.createElement("canvas"); this.preview.className = "orbit-preview"; this.preview.hidden = true; pane.append(this.preview);
    this.note = document.createElement("div"); this.note.className = "card stop-note"; this.note.hidden = true; pane.append(this.note);
    this.live = new LiveOrbit(host, overlay, {
      speed: this.speed, tolerance: 1e-12, trailLength: 3000, regularize: true,
      section: { event: scene.event, ...(scene.direction ? { direction: scene.direction } : {}), onCrossing: (c) => this.crossing(c.y), flash: (c) => this.flash(c.y) },
      onSample: (y) => this.sample(y),
      // Trails faint for most of their length, bright near the body; finer bodies with a halo; no axes.
      viewStyle: { fade: 2.2, bodyScale: 0.75, halo: [2.6, 0.18], axes: false },
    });
  }

  // --- the run ------------------------------------------------------------------------------------

  /** Start (x, y) from its initial state. `stop`: where the survey stopped it (null: stable, or not known yet). */
  launch(x: number, y: number, stop: Stop | null): void {
    this.crossings = 0; this.returns = 0; this.stop = stop; this.setFrozen(false);
    const r = this.scene.orbitExtent;
    this.y0 = this.scene.start(x, y);
    this.live.start(this.scene.masses, this.y0, { xmin: -r, xmax: r, ymin: -r, ymax: r });
    this.applySpeed();
    this.count();
  }
  /** The survey's stop, when it arrives later (e.g. from a worker). */
  setStop(stop: Stop | null): void { this.stop = stop; }
  setSpeed(s: number): void { this.speed = s; this.applySpeed(); }
  private applySpeed(): void { this.live.setSpeed(this.frozen || this.previewing ? 0 : this.speed); }
  private count(): void { this.on.onCount(this.crossings, this.returns, this.frozen); }

  private crossing(y: Float64Array): void {
    if (this.frozen) return; // one frame can deliver several crossings: none count after the stop
    if (this.stop && this.crossings >= this.stop.crossings) { this.freeze(); return; } // past the survey's last crossing
    this.crossings++;
    if (this.crossings % this.scene.perReturn === 0) { this.returns++; this.on.onReturn(this.scene.coords(y)); }
    this.count();
  }

  /** The scene's segments at a crossing: faint, or in the "now" color at a return (asked before crossing()). */
  private flash(y: Float64Array) {
    if (this.frozen) return null;
    const segments = this.scene.flash(y);
    if (!segments) return null;
    const atReturn = (this.crossings + 1) % this.scene.perReturn === 0, L = look();
    return { segments, color: atReturn ? L.now : L.syzygy, ms: atReturn ? 1400 : 700 };
  }

  /** Each drawn state: once past the survey's last crossing, freeze where the survey stopped. */
  private sample(y: Float64Array): void {
    if (this.stop && !this.frozen && this.crossings >= this.stop.crossings && this.scene.stopHere(y, this.stop.fate, this.y0)) this.freeze();
  }

  private freeze(): void {
    const s = this.stop!, S = this.scene, ret = S.perReturn > 1 ? `, ${Math.floor(s.crossings / S.perReturn).toLocaleString()} returns` : "";
    this.setFrozen(true);
    this.note.innerHTML = "";
    this.note.append(`${S.stopper} stops here (${S.fateWords(s.fate)}) after ${s.crossings.toLocaleString()} ${S.crossingName[1]}${ret}. The survey computes nothing past this point. `);
    const go = document.createElement("button"); go.textContent = "continue anyway";
    go.addEventListener("click", () => { this.stop = null; this.setFrozen(false); });
    this.note.append(go);
  }
  private setFrozen(on: boolean): void { this.frozen = on; this.note.hidden = !on; this.applySpeed(); this.count(); }

  // --- the initial-condition preview ------------------------------------------------------------

  /** Pause and show the start (x, y) instead of the orbit (null: back to the orbit). */
  showPreview(at: { x: number; y: number } | null): void {
    this.previewing = at;
    this.preview.hidden = !at;
    (this.pane.querySelector(".orbit-host") as HTMLElement).style.visibility = at ? "hidden" : "";
    this.title.textContent = at ? "initial condition · release to launch" : "orbit (fixed frame)";
    this.applySpeed();
    if (at) this.drawPreview(at.x, at.y);
  }

  /** Redraw in the current look (the orbit view follows the theme by itself). */
  restyle(): void { if (this.previewing) this.drawPreview(this.previewing.x, this.previewing.y); }

  /** The bodies at the start, each with its velocity as an arrow, where the orbit view would put them. */
  private drawPreview(x: number, y: number): void {
    const c = this.preview, ctx = c.getContext("2d")!, dpr = devicePixelRatio, w = c.clientWidth, h = c.clientHeight;
    if (c.width !== w * dpr || c.height !== h * dpr) { c.width = w * dpr; c.height = h * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const r = c.getBoundingClientRect(), a = this.live.pointAt(r.left, r.top), b = this.live.pointAt(r.left + 100, r.top + 100);
    const X = (u: number) => ((u - a.x) / (b.x - a.x)) * 100, Y = (v: number) => ((v - a.y) / (b.y - a.y)) * 100;
    const y0 = this.scene.start(x, y), theme = currentTheme(), n = this.scene.masses.length;
    for (let i = 0; i < n; i++) {
      const px = X(y0[2 * i]!), py = Y(y0[2 * i + 1]!), qx = X(y0[2 * i]! + ARROW * y0[2 * n + 2 * i]!), qy = Y(y0[2 * i + 1]! + ARROW * y0[2 * n + 2 * i + 1]!);
      ctx.strokeStyle = ctx.fillStyle = theme.bodies[i % theme.bodies.length]!; ctx.lineWidth = 2;
      if (Math.hypot(qx - px, qy - py) > 2) {
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(qx, qy); ctx.stroke();
        const ang = Math.atan2(qy - py, qx - px);
        ctx.beginPath(); ctx.moveTo(qx, qy); ctx.lineTo(qx - 9 * Math.cos(ang - 0.4), qy - 9 * Math.sin(ang - 0.4)); ctx.lineTo(qx - 9 * Math.cos(ang + 0.4), qy - 9 * Math.sin(ang + 0.4)); ctx.fill();
      }
      ctx.beginPath(); ctx.arc(px, py, 6, 0, 2 * Math.PI); ctx.fill();
    }
    ctx.fillStyle = theme.textSecondary; ctx.font = "12px system-ui";
    ctx.fillText(this.scene.describeStart(x, y), 12, h - 14);
  }
}
