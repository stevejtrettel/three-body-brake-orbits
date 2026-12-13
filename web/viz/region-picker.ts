// SVG picker for a point (x, y) in a planar region, at equal aspect ratio.
// Shows the region, optional marked points, and the current choice; click
// inside the region to pick, hover for coordinates. Styling: rp-* classes.

export interface RegionPickerPoint { readonly label: string; readonly x: number; readonly y: number }

export interface RegionPickerOptions {
  /** Plot extent in data coordinates. */
  readonly xRange: readonly [number, number];
  readonly yRange: readonly [number, number];
  /** Region boundary as a closed polyline in data coordinates. */
  readonly boundary: readonly (readonly [number, number])[];
  readonly contains: (x: number, y: number) => boolean;
  readonly points?: readonly RegionPickerPoint[];
  /** Spacing of axis ticks (data units). */
  readonly tick?: number;
  /**
   * Draw grid lines across the plot (default true). Without: short ticks and
   * labels along the axes, over the region's extent only, and the coordinate
   * readout at the bottom right instead of the top right.
   */
  readonly grid?: boolean;
  readonly onPick: (x: number, y: number, point?: RegionPickerPoint) => void;
}

const SVG = "http://www.w3.org/2000/svg";
const PLOT_W = 400, PAD_L = 40, PAD_B = 30, PAD_T = 12, PAD_R = 14;

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export class RegionPicker {
  private readonly svg: SVGSVGElement;
  private readonly current: SVGCircleElement;
  private readonly readout: SVGTextElement;
  private readonly X: (x: number) => number;
  private readonly Y: (y: number) => number;

  constructor(container: HTMLElement, options: RegionPickerOptions) {
    const [x0, x1] = options.xRange, [y0, y1] = options.yRange;
    const scale = PLOT_W / (x1 - x0), plotH = (y1 - y0) * scale;
    const W = PAD_L + PLOT_W + PAD_R, H = PAD_T + plotH + PAD_B;
    const X = (x: number) => PAD_L + (x - x0) * scale, Y = (y: number) => PAD_T + (y1 - y) * scale;
    this.X = X; this.Y = Y;
    this.svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "rp", role: "img" });
    this.svg.appendChild(el("title")).textContent = "Click a point in the region to start that orbit";

    // Axes and ticks.
    const tick = options.tick ?? 0.1, grid = options.grid ?? true;
    if (!grid) this.axisTicks(options.boundary, tick);
    if (grid) for (let t = Math.ceil(x0 / tick) * tick; t <= x1 + 1e-9; t += tick) {
      const v = Math.round(t / tick) * tick;
      this.svg.append(el("line", { x1: X(v), y1: Y(y0), x2: X(v), y2: Y(y1), class: v === 0 ? "rp-axis" : "rp-grid" }));
      const label = el("text", { x: X(v), y: Y(y0) + 16, "text-anchor": "middle", class: "rp-tick" });
      label.textContent = v.toFixed(1);
      this.svg.append(label);
    }
    if (grid) for (let t = Math.ceil(y0 / tick) * tick; t <= y1 + 1e-9; t += tick) {
      const v = Math.round(t / tick) * tick;
      this.svg.append(el("line", { x1: X(x0), y1: Y(v), x2: X(x1), y2: Y(v), class: v === 0 ? "rp-axis" : "rp-grid" }));
      const label = el("text", { x: X(x0) - 6, y: Y(v) + 4, "text-anchor": "end", class: "rp-tick" });
      label.textContent = v.toFixed(1);
      this.svg.append(label);
    }

    // Region.
    const d = options.boundary.map(([x, y], k) => `${k === 0 ? "M" : "L"} ${X(x).toFixed(2)} ${Y(y).toFixed(2)}`).join(" ") + " Z";
    this.svg.append(el("path", { d, class: "rp-region" }));

    // Marked points (hover shows the label).
    for (const p of options.points ?? []) {
      const dot = el("circle", { cx: X(p.x), cy: Y(p.y), r: 4, class: "rp-point", tabindex: 0 });
      dot.appendChild(el("title")).textContent = `${p.label}: (${p.x}, ${p.y})`;
      dot.addEventListener("click", (e) => { e.stopPropagation(); options.onPick(p.x, p.y, p); });
      this.svg.append(dot);
    }

    this.current = el("circle", { r: 7, class: "rp-current", visibility: "hidden" });
    this.readout = el("text", { x: X(x1) - 4, y: grid ? Y(y1) + 14 : H - 6, "text-anchor": "end", class: "rp-readout" });
    this.svg.append(this.current, this.readout);

    const toData = (e: MouseEvent): [number, number] => {
      const pt = this.svg.createSVGPoint();
      pt.x = e.clientX; pt.y = e.clientY;
      const p = pt.matrixTransform(this.svg.getScreenCTM()!.inverse());
      return [x0 + (p.x - PAD_L) / scale, y1 - (p.y - PAD_T) / scale];
    };
    this.svg.addEventListener("mousemove", (e) => {
      const [x, y] = toData(e);
      this.readout.textContent = options.contains(x, y) ? `x = ${x.toFixed(4)}, y = ${y.toFixed(4)}` : "";
      this.svg.classList.toggle("rp-inside", options.contains(x, y));
    });
    this.svg.addEventListener("mouseleave", () => { this.readout.textContent = ""; });
    this.svg.addEventListener("click", (e) => {
      const [x, y] = toData(e);
      if (options.contains(x, y)) options.onPick(x, y);
    });
    container.appendChild(this.svg);
  }

  /** Ticks out from the axes x = 0 and y = 0, labeled, from 0 to the region's extent. */
  private axisTicks(boundary: readonly (readonly [number, number])[], tick: number): void {
    const { X, Y } = this, T = 5;
    const xmax = Math.max(...boundary.map(([x]) => x)), ymax = Math.max(...boundary.map(([, y]) => y));
    for (let k = 0; k * tick <= xmax + 1e-9; k++) {
      const v = k * tick;
      this.svg.append(el("line", { x1: X(v), y1: Y(0), x2: X(v), y2: Y(0) + T, class: "rp-axis" }));
      this.svg.appendChild(el("text", { x: X(v), y: Y(0) + T + 12, "text-anchor": "middle", class: "rp-tick" })).textContent = v.toFixed(1);
    }
    for (let k = 0; k * tick <= ymax + 1e-9; k++) {
      const v = k * tick;
      this.svg.append(el("line", { x1: X(0) - T, y1: Y(v), x2: X(0), y2: Y(v), class: "rp-axis" }));
      this.svg.appendChild(el("text", { x: X(0) - T - 4, y: Y(v) + 4, "text-anchor": "end", class: "rp-tick" })).textContent = v.toFixed(1);
    }
  }

  /** Mark the current point. */
  setCurrent(x: number, y: number): void {
    this.current.setAttribute("cx", String(this.X(x)));
    this.current.setAttribute("cy", String(this.Y(y)));
    this.current.setAttribute("visibility", "visible");
  }
}
