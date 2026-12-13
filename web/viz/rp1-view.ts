// A small SVG circle showing RP¹, the space of lines through the origin: each
// syzygy's line (through the center of mass) is one point. The line at angle φ
// (mod π) sits at angle 2φ on the circle, so lines are points, not antipodal pairs:
// horizontal on the right, vertical on the left, the two diagonals at top and
// bottom. A short segment just inside the circle at each of those four places
// shows the line it stands for. A syzygy is a dot in the color of the middle body;
// a (near-)collision is a ✕ whose two strokes are the colliding bodies' colors.
// The newest mark is drawn larger. Outside the circle, a histogram of all marks
// so far: BINS bins around the circle, each drawn outward with length in
// proportion to its count, the fullest reaching DENSITY_LENGTH.

import { currentTheme, onThemeChange, type Theme } from "./theme.ts";

const SIZE = 190;     // px, the whole view
const R = 52;         // px, the circle
const GLYPH = 5;      // px, half-length of the reference segments
const BINS = 90;      // histogram bins around the circle (2° of line angle each)
const DENSITY_GAP = 4;     // px between the circle and the histogram
const DENSITY_LENGTH = 34; // px, the fullest bin
const MAX_MARKS = 4000;
const NEWEST = 1.6;   // scale of the newest mark
const NS = "http://www.w3.org/2000/svg";

/** A mark on the circle; `bodies[k]` is the body whose color child k takes. */
interface Mark { readonly g: SVGGElement; readonly bodies: readonly number[] }

export class Rp1View {
  private readonly svg: SVGSVGElement;
  private readonly markLayer: SVGGElement;
  private readonly countLabel: SVGTextElement;
  private theme: Theme = currentTheme();
  private readonly marks: Mark[] = [];
  private readonly counts = new Uint32Array(BINS);
  private readonly density: SVGPathElement;

  constructor(container: HTMLElement) {
    const svg = el("svg", { viewBox: `${-SIZE / 2} ${-SIZE / 2} ${SIZE} ${SIZE}`, width: SIZE, height: SIZE, class: "rp1-view" }) as SVGSVGElement;
    this.density = el("path", { class: "rp1-density", "fill-rule": "evenodd" }) as SVGPathElement;
    svg.append(this.density, el("circle", { r: R, class: "rp1-circle" }));
    // Reference segments: the line at angle φ, drawn at the circle's angle 2φ.
    for (const phi of [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4]) {
      const cx = (R - 11) * Math.cos(2 * phi), cy = -(R - 11) * Math.sin(2 * phi);
      const dx = GLYPH * Math.cos(phi), dy = -GLYPH * Math.sin(phi);
      svg.append(el("line", { x1: cx - dx, y1: cy - dy, x2: cx + dx, y2: cy + dy, class: "rp1-glyph" }));
    }
    const title = el("text", { y: -4, class: "rp1-title" });
    title.textContent = "RP¹";
    this.countLabel = el("text", { y: 12, class: "rp1-count" }) as SVGTextElement;
    svg.append(title, this.countLabel);
    this.markLayer = el("g", {}) as SVGGElement;
    svg.append(this.markLayer);
    container.append(svg);
    this.svg = svg;
    onThemeChange((t) => { this.theme = t; for (const m of this.marks) this.paint(m); });
    this.clear();
  }

  /** A syzygy whose line is at angle φ (any real; taken mod π), with body `middle` in the middle. */
  add(phi: number, middle: number): void {
    this.push(phi, [el("circle", { r: 2.5, class: "rp1-point" })], [middle]);
  }

  /** A (near-)collision of bodies i and j, on the line at angle φ through them and the third body. */
  addCollision(phi: number, i: number, j: number): void {
    const s = 3.5;
    this.push(phi, [
      el("line", { x1: -s, y1: -s, x2: s, y2: s, class: "rp1-cross" }),
      el("line", { x1: -s, y1: s, x2: s, y2: -s, class: "rp1-cross" }),
    ], [i, j]);
  }

  clear(): void {
    for (const m of this.marks) m.g.remove();
    this.marks.length = 0;
    this.counts.fill(0);
    this.drawDensity();
    this.countLabel.textContent = "0";
  }

  /** The histogram: an outer step outline (radius by count), minus the inner circle. */
  private drawDensity(): void {
    const max = Math.max(...this.counts), r0 = R + DENSITY_GAP;
    if (max === 0) { this.density.setAttribute("d", ""); return; }
    const pt = (r: number, a: number) => `${(r * Math.cos(a)).toFixed(2)} ${(-r * Math.sin(a)).toFixed(2)}`;
    let d = "";
    this.counts.forEach((c, k) => {
      const r = r0 + (DENSITY_LENGTH * c) / max, a0 = (2 * Math.PI * k) / BINS, a1 = (2 * Math.PI * (k + 1)) / BINS;
      d += `${k === 0 ? "M" : "L"} ${pt(r, a0)} L ${pt(r, a1)} `;
    });
    d += `Z M ${r0} 0 A ${r0} ${r0} 0 1 0 ${-r0} 0 A ${r0} ${r0} 0 1 0 ${r0} 0 Z`;
    this.density.setAttribute("d", d);
  }

  private push(phi: number, children: SVGElement[], bodies: number[]): void {
    const turn = (2 * phi) / (2 * Math.PI);
    this.counts[Math.floor((turn - Math.floor(turn)) * BINS) % BINS]! += 1;
    this.drawDensity();
    const last = this.marks.at(-1);
    if (last !== undefined) last.g.setAttribute("transform", this.place(last.g, 1));
    const g = el("g", {}) as SVGGElement;
    g.dataset.x = String(R * Math.cos(2 * phi));
    g.dataset.y = String(-R * Math.sin(2 * phi));
    g.setAttribute("transform", this.place(g, NEWEST));
    g.append(...children);
    const mark = { g, bodies };
    this.paint(mark);
    this.markLayer.append(g);
    this.marks.push(mark);
    if (this.marks.length > MAX_MARKS) this.marks.shift()!.g.remove();
    this.countLabel.textContent = `${this.marks.length}`;
  }

  private place(g: SVGGElement, scale: number): string {
    return `translate(${g.dataset.x} ${g.dataset.y}) scale(${scale})`;
  }

  private paint(m: Mark): void {
    const colors = this.theme.bodies;
    [...m.g.children].forEach((c, k) => {
      const color = colors[m.bodies[k]! % colors.length]!;
      c.setAttribute(c.tagName === "line" ? "stroke" : "fill", color);
    });
  }
}

function el(name: string, attrs: Record<string, string | number>): SVGElement {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}
