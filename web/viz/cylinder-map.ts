// The cylinder sets of equal-mass free fall, drawn as in the paper's figures: the starts that share
// their first k syzygies form one set, and sets that touch get different soft colors.
//
// Two views of the same census (viz/census.ts):
//   "domain": the Anosova domain, x ≥ 0, y ≥ 0, (x + 1/2)² + y² ≤ 1, where the census was computed;
//   "disc":   the upper hemisphere of the shape sphere, flattened by the equal-area projection, the
//             collision of the paper's bodies 1 and 3 at the top. Every shape is a relabeled, perhaps
//             mirrored, copy of one in the domain: fold the disc onto the domain, read the word
//             there, and rename its bodies.
// Words are in the paper's body names (viz/paper.ts).
//
// Drawing. Each pixel of the canvas is a start: its census word is read from the tiles, cut to k
// letters, and colored. A line is drawn where neighboring pixels have different words, darker and
// wider the earlier the letter at which the words first differ. A sliver of starts without a trusted
// word between two sets (at most two samples across) is drawn as their border.
//
// Colors (after the figure code of the paper, choreographies figures/lib/shape-disc.ts). They are
// chosen once, on a raster of the whole view, for k = 1, 2, … in turn:
//   disc:   a color for each set (word). From the largest set down, a set takes the color no touching
//           set has, the one with the least area so far. Before that, the largest set inside each
//           set of k − 1 keeps that set's color, if no neighbor has it.
//   domain: the same, for each connected region of the raster instead of each word, so the parts
//           of one set may differ. A pixel takes the color of the region under it on that raster;
//           where the raster has another word there (at borders, or zoomed in on a set too thin
//           for it), the color of its word's largest region, or the first color if it has none.
// Near the collision B of the domain the census left out a disc of radius 0.05. As in the figures,
// a start there reads the start just outside that disc on the same ray from B; only a core of
// radius 0.01 stays blank.

import { clampInside, DOMAIN_HEIGHT, domainBoundary, foldFreeFall, foldTriangle, inDomain, PERMUTATIONS, permIndex, planeOfTriangle, type Fold } from "../src/coords/anosova.ts";
import { ThreeBodyShape } from "../src/coords/shape.ts";
import { trustedLength, type Census } from "./census.ts";
import { CensusTiles, type Tile } from "./census-tiles.ts";
import { PAPER_NAME, PASTELS } from "./paper.ts";

export type CylinderView = "domain" | "disc";

/** What is at a point of the map. */
export interface CylinderPoint {
  /** The start: the paper's body 1 at (x, y), bodies 2 and 3 at (−1/2, 0) and (1/2, 0). */
  readonly x: number;
  readonly y: number;
  /** The first letters of its word that the census trusts, at most k of them, in the paper's names. */
  readonly word: string;
  /** Whether the census trusts all k letters. */
  readonly trusted: boolean;
}

export interface CylinderMapOptions {
  readonly view?: CylinderView;
  readonly k?: number;
  readonly onHover?: (p: CylinderPoint | null) => void;
  readonly onClick?: (p: CylinderPoint) => void;
  /** Called when the colors are ready, and with what is being loaded before that. */
  readonly onStatus?: (text: string) => void;
}

/** The slider's range: the survey drew the borders out to about letter 15 (public/census/README.md). */
export const MAX_K = 15;

const HOLE = 0.052, CORE = 0.01; // the census's hole about B, and the part of it left blank
const REF_ZOOM = 3; //              the tiles the reference rasters read
const REF_DOMAIN_H = 700, REF_DISC = 800; // the reference rasters' sizes, in samples
const BLANK: readonly [number, number, number] = [236, 235, 230];
const INK: readonly [number, number, number] = [38, 37, 34];
const ALPHA = Math.PI / 6; //       the disc's turn: B13 at the top, E1 to its right

const shape = new ThreeBodyShape([1, 1, 1]);

/** The shape at the disc point (X, Y), |(X, Y)| ≤ 1: Lambert's equal-area projection of the upper hemisphere. */
function shapeOfDisc(X: number, Y: number, out: [number, number, number]): [number, number, number] {
  const r2 = Math.min(1, X * X + Y * Y), f = Math.sqrt(2 - r2);
  out[0] = f * (Math.cos(ALPHA) * X + Math.sin(ALPHA) * Y); out[1] = f * (Math.sin(ALPHA) * X - Math.cos(ALPHA) * Y); out[2] = 1 - r2;
  return out;
}
/** The disc point of a shape of the upper hemisphere (s3 ≥ 0): the inverse of shapeOfDisc. */
function discOfShape(s: ArrayLike<number>): [number, number] {
  const f = Math.sqrt(1 + Math.max(0, s[2]!));
  return [(Math.cos(ALPHA) * s[0]! + Math.sin(ALPHA) * s[1]!) / f, (Math.sin(ALPHA) * s[0]! - Math.cos(ALPHA) * s[1]!) / f];
}

/** One sample: where it reads the census (a point of the domain), and how the census's bodies are relabeled there (an index into PERMUTATIONS). */
interface Sample { x: number; y: number; perm: number; ok: boolean; /** the start, for launching */ zx: number; zy: number }

type View = { cx: number; cy: number; s: number };

/** The colors of one k: see the header. */
interface Colors {
  /** Per census word: its set at this k (an index), or −1 if fewer than k letters are trusted. */
  readonly group: Int32Array;
  readonly groups: number;
  /** Disc: per set and relabeling (6 · set + perm), its color, or −1. */
  readonly discColor: Int8Array;
  /** Domain: per sample of the reference raster, its set and the color of its region (−1: none). */
  readonly refGroup: Int32Array;
  readonly refColor: Int8Array;
  /** Domain: per set, the color of its largest region (−1: none on the raster). */
  readonly wordColor: Int8Array;
  /** Carried to k + 1. */
  readonly regions: { region: Int32Array; color: number[] };
}

export class CylinderMap {
  private readonly canvas = document.createElement("canvas");
  private readonly ctx: CanvasRenderingContext2D;
  private readonly store: CensusTiles;
  private readonly census: Census;
  private readonly options: CylinderMapOptions;
  private mode: CylinderView;
  private depth: number;
  private view: View = { cx: 0, cy: 0, s: 1 };
  private fitted = false;
  private marker: { x: number; y: number } | null = null;
  private colors: Colors[] | null = null; // by k − 1
  private pending = false;
  private settle = 0; // timer: after moving, draw at full resolution
  private moving = false;
  // Reference rasters: per sample, the census word index (−1: none) and, on the disc, the relabeling.
  private refDomainW = 0;
  private refDomain: Int32Array = new Int32Array(0);
  private refDisc: Int32Array = new Int32Array(0);
  private refDiscPerm: Uint8Array = new Uint8Array(0);
  // The frame being drawn: one tile per key, looked up once.
  private frameTiles = new Map<number, Tile | null>();
  private readonly ink: string;

  constructor(parent: HTMLElement, census: Census, options: CylinderMapOptions = {}) {
    this.census = census; this.options = options;
    this.mode = options.view ?? "domain";
    this.depth = Math.max(1, Math.min(MAX_K, options.k ?? 3));
    this.store = new CensusTiles(census, () => this.requestDraw());
    this.canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:crosshair";
    parent.append(this.canvas);
    this.ctx = this.canvas.getContext("2d")!;
    this.ink = getComputedStyle(parent).color;
    this.listen();
    new ResizeObserver(() => { if (!this.fitted) this.fit(); this.requestDraw(); }).observe(this.canvas);
    void this.prepare();
  }

  // --- Settings.

  get k(): number { return this.depth; }
  setK(k: number): void { this.depth = Math.max(1, Math.min(MAX_K, Math.round(k))); this.requestDraw(); }
  get viewMode(): CylinderView { return this.mode; }
  setView(v: CylinderView): void { if (v === this.mode) return; this.mode = v; this.fit(); this.requestDraw(); }
  /** Mark a start (the paper's body 1 at (x, y)), or none. */
  setMarker(p: { x: number; y: number } | null): void { this.marker = p; this.requestDraw(); }

  // --- Samples.

  private readonly S: [number, number, number] = [0, 0, 1];
  private readonly Q = new Float64Array(6);
  private readonly F: Fold = { x: 0, y: 0, perm: [0, 1, 2], mirrored: false };
  private readonly Z: [number, number] = [0, 0];

  /** The sample at a point of the view (the domain's plane, or the disc), into out. */
  private sampleAt(mode: CylinderView, u: number, v: number, out: Sample): Sample {
    out.ok = false;
    if (mode === "domain") {
      if (!inDomain(u, v)) return out;
      out.x = u; out.y = v; out.perm = 0; out.zx = u; out.zy = v;
    } else {
      if (u * u + v * v > 1) return out;
      shape.configuration(shapeOfDisc(u, v, this.S), 1, this.Q);
      const f = foldTriangle(this.Q, this.F);
      out.x = Math.max(0, f.x); out.y = f.y; out.perm = permIndex(f.perm);
      planeOfTriangle(this.Q, 0, 1, 2, this.Z);
      out.zx = this.Z[0]; out.zy = this.Z[1];
    }
    // The census's hole about B: read just outside it, on the same ray.
    const r = Math.hypot(out.x - 0.5, out.y);
    if (r < CORE) return out;
    if (r < HOLE) { const g = (1.02 * HOLE) / r; out.x = 0.5 + (out.x - 0.5) * g; out.y *= g; }
    out.ok = true;
    return out;
  }

  /** The census word index at a point of the domain, from the deepest ready tile at zoom ≤ z, down to REF_ZOOM (−1: no start there). */
  private wordAt(x0: number, y0: number, z: number): number {
    const T = this.census.tile, S = this.census.S;
    for (let zz = z; zz >= REF_ZOOM; zz--) {
      const p = this.store.pixel(zz), [x, y] = clampInside(x0, y0, 0.75 * p), tx = Math.floor(x / (T * p)), ty = Math.floor((S - y) / (T * p));
      const key = (zz * 8192 + tx) * 8192 + ty;
      let t = this.frameTiles.get(key);
      if (t === undefined) { t = this.store.exists(zz, tx, ty) ? this.store.want(zz, tx, ty) : null; this.frameTiles.set(key, t); }
      if (!t || t.state !== "ready") continue;
      const c = Math.floor(x / p) - tx * T, r = Math.floor((S - y) / p) - ty * T;
      if (c < 0 || r < 0 || c >= T || r >= T) return -1;
      return (t.codes![r * T + c]! & 0x3ffff) - 1;
    }
    return -1;
  }

  /** The first n letters of census word wi seen through relabeling perm, in the paper's names. */
  private paperWord(wi: number, perm: number, n: number): string {
    const [w] = this.census.words[wi]!, P = PERMUTATIONS[perm]!;
    let out = "";
    for (let i = 0; i < Math.min(n, w.length); i++) out += String(PAPER_NAME[P[Number(w[i]) - 1]!]!);
    return out;
  }

  /** What is at canvas point (px, py), or null outside the view's region. */
  private pointAt(px: number, py: number): CylinderPoint | null {
    const [u, v] = this.toWorld(px, py), s = this.sampleAt(this.mode, u, v, { x: 0, y: 0, perm: 0, ok: false, zx: 0, zy: 0 });
    if (!s.ok || !Number.isFinite(s.zx) || Math.hypot(s.zx, s.zy) > 1e6) return null;
    this.frameTiles.clear();
    const wi = this.wordAt(s.x, s.y, this.zoomNow());
    if (wi < 0) return { x: s.zx, y: s.zy, word: "", trusted: false };
    const n = Math.min(this.depth, trustedLength(this.census, wi));
    return { x: s.zx, y: s.zy, word: this.paperWord(wi, s.perm, n), trusted: n === this.depth };
  }

  // --- The colors: reference rasters, then a coloring for each k.

  private async prepare(): Promise<void> {
    const say = this.options.onStatus ?? (() => {});
    say("Loading the census…");
    const side = 2 ** REF_ZOOM, wanted: Promise<Tile>[] = [];
    for (let tx = 0; tx < side; tx++) for (let ty = 0; ty < side; ty++) if (this.store.exists(REF_ZOOM, tx, ty)) wanted.push(this.store.ensure(REF_ZOOM, tx, ty));
    await Promise.all(wanted);
    say("Coloring the sets…");
    await new Promise((r) => setTimeout(r)); // let the message show
    const s: Sample = { x: 0, y: 0, perm: 0, ok: false, zx: 0, zy: 0 };
    // The domain's raster: its box [0, 1/2] × [0, √3/2].
    const H = REF_DOMAIN_H, W = Math.round((H * 0.5) / DOMAIN_HEIGHT);
    this.refDomainW = W; this.refDomain = new Int32Array(W * H).fill(-1);
    this.frameTiles.clear();
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      this.sampleAt("domain", ((i + 0.5) / W) * 0.5, (1 - (j + 0.5) / H) * DOMAIN_HEIGHT, s);
      if (s.ok) this.refDomain[j * W + i] = this.wordAt(s.x, s.y, REF_ZOOM);
    }
    // The disc's raster: its box [−1, 1]².
    const N = REF_DISC;
    this.refDisc = new Int32Array(N * N).fill(-1); this.refDiscPerm = new Uint8Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      this.sampleAt("disc", (2 * (i + 0.5)) / N - 1, 1 - (2 * (j + 0.5)) / N, s);
      if (s.ok) { this.refDisc[j * N + i] = this.wordAt(s.x, s.y, REF_ZOOM); this.refDiscPerm[j * N + i] = s.perm; }
    }
    const all: Colors[] = [];
    for (let k = 1; k <= MAX_K; k++) all.push(this.colorsFor(k, all[k - 2] ?? null));
    this.colors = all;
    say("");
    this.requestDraw();
  }

  private colorsFor(k: number, earlier: Colors | null): Colors {
    const C = this.census, n = PASTELS.length;
    // The sets: the distinct beginnings of k letters among the words trusted that far.
    const index = new Map<string, number>(), group = new Int32Array(C.words.length);
    C.words.forEach(([w], i) => {
      if (trustedLength(C, i) < k) { group[i] = -1; return; }
      const key = w.slice(0, k);
      let g = index.get(key);
      if (g === undefined) { g = index.size; index.set(key, g); }
      group[i] = g;
    });
    const groups = index.size;

    // --- Disc: a color per set and relabeling.
    const N = REF_DISC, key = new Int32Array(N * N);
    for (let p = 0; p < N * N; p++) { const wi = this.refDisc[p]!, g = wi < 0 ? -1 : group[wi]!; key[p] = g < 0 ? -1 : 6 * g + this.refDiscPerm[p]!; }
    // The set of k − 1 that a set lies in: through any of its words.
    let parent: Int32Array | null = null;
    if (earlier) {
      parent = new Int32Array(groups).fill(-1);
      for (let i = 0; i < group.length; i++) if (group[i]! >= 0 && parent[group[i]!]! < 0) parent[group[i]!] = earlier.group[i]!;
    }
    const discColor = new Int8Array(6 * groups).fill(-1);
    {
      const area = new Map<number, number>(), touch = new Map<number, Set<number>>();
      const link = (a: number, b: number) => {
        if (a < 0 || b < 0 || a === b) return;
        (touch.get(a) ?? touch.set(a, new Set()).get(a)!).add(b);
        (touch.get(b) ?? touch.set(b, new Set()).get(b)!).add(a);
      };
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const a = key[y * N + x]!;
        if (a < 0) continue;
        area.set(a, (area.get(a) ?? 0) + 1);
        if (x + 1 < N) link(a, key[y * N + x + 1]!);
        if (y + 1 < N) link(a, key[(y + 1) * N + x]!);
      }
      const total = new Array<number>(n).fill(0), claimed = new Set<number>();
      const order = [...area.keys()].sort((a, b) => area.get(b)! - area.get(a)!);
      const usedBy = (a: number) => {
        const used = new Array<number>(n).fill(0);
        for (const o of touch.get(a) ?? []) { const c = discColor[o]!; if (c >= 0) used[c]!++; }
        return used;
      };
      // First, the largest set inside each earlier set keeps that set's color (where no neighbor has it yet).
      if (earlier && parent) for (const a of order) {
        const g = Math.floor(a / 6), pg = parent[g]!, pk = pg < 0 ? -1 : 6 * pg + (a % 6), was = pk < 0 ? -1 : earlier.discColor[pk]!;
        if (was < 0 || claimed.has(pk)) continue;
        claimed.add(pk);
        if (usedBy(a)[was] === 0) { discColor[a] = was; total[was]! += area.get(a)!; }
      }
      for (const a of order) {
        if (discColor[a]! >= 0) continue;
        const used = usedBy(a);
        let pick = used.indexOf(0);
        for (let c = 0; c < n; c++) if (used[c] === 0 && total[c]! < total[pick]!) pick = c;
        if (pick < 0) pick = used.indexOf(Math.min(...used));
        discColor[a] = pick; total[pick]! += area.get(a)!;
      }
    }

    // --- Domain: a color per connected region of the raster.
    const W = this.refDomainW, H = REF_DOMAIN_H, refGroup = new Int32Array(W * H);
    for (let p = 0; p < W * H; p++) { const wi = this.refDomain[p]!; refGroup[p] = wi < 0 ? -1 : group[wi]!; }
    const region = new Int32Array(W * H).fill(-1), area: number[] = [], stack: number[] = [];
    for (let p0 = 0; p0 < W * H; p0++) {
      if (refGroup[p0]! < 0 || region[p0]! >= 0) continue;
      const r = area.length; area.push(0); region[p0] = r; stack.push(p0);
      while (stack.length) {
        const p = stack.pop()!; area[r]!++;
        const x = p % W, y = (p - x) / W;
        for (const q of [x > 0 ? p - 1 : -1, x + 1 < W ? p + 1 : -1, y > 0 ? p - W : -1, y + 1 < H ? p + W : -1]) {
          if (q >= 0 && region[q]! < 0 && refGroup[q] === refGroup[p0]) { region[q] = r; stack.push(q); }
        }
      }
    }
    const R = area.length, touch: Set<number>[] = Array.from({ length: R }, () => new Set<number>());
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const a = region[y * W + x]!; if (a < 0) continue;
      for (const b of [x + 1 < W ? region[y * W + x + 1]! : -1, y + 1 < H ? region[(y + 1) * W + x]! : -1]) if (b >= 0 && b !== a) { touch[a]!.add(b); touch[b]!.add(a); }
    }
    // The earlier region each region mostly lies in.
    const inside = new Int32Array(R).fill(-1);
    if (earlier) {
      const votes = Array.from({ length: R }, () => new Map<number, number>());
      for (let p = 0; p < W * H; p++) { const a = region[p]!, e = earlier.regions.region[p]!; if (a >= 0 && e >= 0) votes[a]!.set(e, (votes[a]!.get(e) ?? 0) + 1); }
      votes.forEach((v, a) => { let best = -1, most = 0; for (const [e, c] of v) if (c > most) { most = c; best = e; } inside[a] = best; });
    }
    const color = new Array<number>(R).fill(-1), total = new Array<number>(n).fill(0), claimed = new Set<number>();
    for (const a of [...area.keys()].sort((i, j) => area[j]! - area[i]!)) {
      const used = new Array<number>(n).fill(0);
      for (const o of touch[a]!) if (color[o]! >= 0) used[color[o]!]!++;
      const e = inside[a]!;
      if (earlier && e >= 0 && !claimed.has(e)) {
        claimed.add(e);
        const was = earlier.regions.color[e]!;
        if (used[was] === 0) { color[a] = was; total[was]! += area[a]!; continue; }
      }
      let pick = -1;
      for (let c = 0; c < n; c++) if (used[c] === 0 && (pick < 0 || total[c]! < total[pick]!)) pick = c;
      if (pick < 0) pick = used.indexOf(Math.min(...used));
      color[a] = pick; total[pick]! += area[a]!;
    }
    const refColor = new Int8Array(W * H).fill(-1), wordColor = new Int8Array(groups).fill(-1), largest = new Float64Array(groups);
    for (let p = 0; p < W * H; p++) {
      const r = region[p]!; if (r < 0) continue;
      refColor[p] = color[r]!;
      const g = refGroup[p]!;
      if (area[r]! > largest[g]!) { largest[g] = area[r]!; wordColor[g] = color[r]!; }
    }
    return { group, groups, discColor, refGroup, refColor, wordColor, regions: { region, color } };
  }

  // --- The view.

  /** The region's box in the view's coordinates: x0, y0, x1, y1. */
  private box(): [number, number, number, number] { return this.mode === "domain" ? [0, 0, 0.5, DOMAIN_HEIGHT] : [-1, -1, 1, 1]; }
  private fitView(): View {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, [x0, y0, x1, y1] = this.box(), pad = 34;
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, s: Math.max(1, Math.min((w - 2 * pad) / (x1 - x0), (h - 2 * pad) / (y1 - y0))) };
  }
  private fit(): void {
    if (!this.canvas.clientWidth || !this.canvas.clientHeight) return;
    this.view = this.fitView(); this.fitted = true;
  }
  private toScreen(x: number, y: number): [number, number] { const v = this.view; return [this.canvas.clientWidth / 2 + (x - v.cx) * v.s, this.canvas.clientHeight / 2 - (y - v.cy) * v.s]; }
  private toWorld(px: number, py: number): [number, number] { const v = this.view; return [v.cx + (px - this.canvas.clientWidth / 2) / v.s, v.cy - (py - this.canvas.clientHeight / 2) / v.s]; }
  /**
   * The tile zoom whose pixels are about a screen pixel's size in the domain. Never coarser than
   * REF_ZOOM: those tiles are all loaded before the first drawing, so a sample always has a word,
   * from a finer tile once it arrives.
   */
  private zoomNow(scale = 1): number {
    const size = (this.mode === "disc" ? 0.5 : 1) / (this.view.s * scale * devicePixelRatio);
    return Math.max(REF_ZOOM, Math.min(this.census.maxZoom, Math.ceil(Math.log2(this.store.pixel(0) / size) - 0.2)));
  }
  private clampView(): void {
    const f = this.fitView().s, v = this.view, [x0, y0, x1, y1] = this.box();
    v.s = Math.min(40 * f, Math.max(0.9 * f, v.s));
    v.cx = Math.min(x1, Math.max(x0, v.cx)); v.cy = Math.min(y1, Math.max(y0, v.cy));
  }
  private moved(): void {
    this.moving = true;
    clearTimeout(this.settle);
    this.settle = window.setTimeout(() => { this.moving = false; this.requestDraw(); }, 140);
    this.requestDraw();
  }

  private listen(): void {
    const c = this.canvas;
    let down: { x: number; y: number; dragged: boolean } | null = null;
    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1, dy = e.deltaY * unit, dx = e.deltaX * unit;
      if (!e.ctrlKey && e.deltaMode === 0 && (dx !== 0 || Math.abs(dy) < 40)) { this.view.cx += dx / this.view.s; this.view.cy -= dy / this.view.s; this.clampView(); this.moved(); return; } // trackpad scroll: pan
      const [wx, wy] = this.toWorld(e.offsetX, e.offsetY), ox = e.offsetX - c.clientWidth / 2, oy = e.offsetY - c.clientHeight / 2;
      this.view.s *= Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0018)); this.clampView();
      this.view.cx = wx - ox / this.view.s; this.view.cy = wy + oy / this.view.s;
      this.clampView(); this.moved();
    }, { passive: false });
    c.addEventListener("pointerdown", (e) => { c.setPointerCapture(e.pointerId); down = { x: e.offsetX, y: e.offsetY, dragged: false }; });
    c.addEventListener("pointermove", (e) => {
      if (down) {
        const dx = e.offsetX - down.x, dy = e.offsetY - down.y;
        if (!down.dragged && Math.hypot(dx, dy) < 4) return;
        down.dragged = true; down.x = e.offsetX; down.y = e.offsetY;
        this.view.cx -= dx / this.view.s; this.view.cy += dy / this.view.s; this.clampView(); this.moved();
        return;
      }
      this.options.onHover?.(this.pointAt(e.offsetX, e.offsetY));
    });
    c.addEventListener("pointerup", (e) => {
      const was = down; down = null;
      if (!was || was.dragged) return;
      const p = this.pointAt(e.offsetX, e.offsetY);
      if (p) this.options.onClick?.(p);
    });
    c.addEventListener("pointercancel", () => { down = null; });
    c.addEventListener("pointerleave", () => { if (!down) this.options.onHover?.(null); });
    c.addEventListener("dblclick", () => { this.fit(); this.moved(); });
  }

  // --- Drawing.

  private requestDraw(): void {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.draw(); });
  }

  private raster = document.createElement("canvas");

  private draw(): void {
    const cw = this.canvas.clientWidth, ch = this.canvas.clientHeight, dpr = devicePixelRatio;
    if (!cw || !ch) return;
    if (!this.fitted) this.fit();
    if (this.canvas.width !== Math.round(cw * dpr) || this.canvas.height !== Math.round(ch * dpr)) { this.canvas.width = Math.round(cw * dpr); this.canvas.height = Math.round(ch * dpr); }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    if (this.colors) this.drawSets(cw, ch);
    this.drawFrame();
  }

  /** The sets: one sample per device pixel (per three while the view is moving). */
  private drawSets(cw: number, ch: number): void {
    const q = (this.moving ? 1 / 3 : 1) * devicePixelRatio, w = Math.max(1, Math.round(cw * q)), h = Math.max(1, Math.round(ch * q));
    const K = this.colors![this.depth - 1]!, mode = this.mode, z = this.zoomNow(this.moving ? 1 / 3 : 1), words = this.census.words, k = this.depth;
    const set = new Int32Array(w * h).fill(-2), wordOf = new Int32Array(w * h), permOf = new Uint8Array(w * h), rgb = new Uint8Array(w * h);
    const s: Sample = { x: 0, y: 0, perm: 0, ok: false, zx: 0, zy: 0 }, RW = this.refDomainW, RH = REF_DOMAIN_H;
    this.store.frame++; this.frameTiles.clear();
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const [u, v] = this.toWorld((i + 0.5) / q, (j + 0.5) / q), p = j * w + i;
      this.sampleAt(mode, u, v, s);
      if (!s.ok) { if (mode === "domain" ? inDomain(u, v) : u * u + v * v <= 1) set[p] = -1; continue; }
      const wi = this.wordAt(s.x, s.y, z), g = wi < 0 ? -1 : K.group[wi]!;
      if (g < 0) { set[p] = -1; continue; }
      set[p] = 6 * g + s.perm; wordOf[p] = wi; permOf[p] = s.perm;
      let c: number;
      if (mode === "disc") c = K.discColor[6 * g + s.perm]!;
      else {
        const cell = Math.min(RH - 1, Math.max(0, Math.floor((1 - s.y / DOMAIN_HEIGHT) * RH))) * RW + Math.min(RW - 1, Math.max(0, Math.floor((s.x / 0.5) * RW)));
        c = K.refGroup[cell] === g && K.refColor[cell]! >= 0 ? K.refColor[cell]! : K.wordColor[g]!;
      }
      rgb[p] = c < 0 ? 0 : c;
    }
    this.store.pump();
    // The letter at which the words of two samples first differ (k + 1: they don't).
    const firstDifference = (a: number, b: number): number => {
      const wa = words[wordOf[a]!]![0], wb = words[wordOf[b]!]![0], pa = PERMUTATIONS[permOf[a]!]!, pb = PERMUTATIONS[permOf[b]!]!;
      for (let i = 0; i < k; i++) if (pa[Number(wa[i]) - 1] !== pb[Number(wb[i]) - 1]) return i + 1;
      return k + 1;
    };
    // Borders: the ink's strength per sample, by the earliest letter of a difference with a neighbor.
    const line = new Float32Array(w * h);
    const mark = (a: number, b: number) => {
      const j = firstDifference(a, b);
      if (j > k) return;
      const strength = Math.min(1, Math.max(0.22, 1.9 * 0.7 ** (j - 1)));
      if (strength > line[a]!) line[a] = strength;
      if (j <= 2 && strength > line[b]!) line[b] = strength; // the first borders: two samples wide
    };
    // A sliver of samples without a word (at most GAP across) between two samples with words: the
    // starts on a border, whose orbits pass too near a collision for the census to trust the next
    // letter. It is drawn as that border, or, between two samples of one set, as that set.
    const GAP = 2, near = (p: number, step: number, n: number): number => {
      for (let m = 1; m <= n; m++) { const a = set[p + m * step]; if (a === undefined || a === -2) return -1; if (a >= 0) return p + m * step; }
      return -1;
    };
    for (let j = GAP; j < h - GAP; j++) for (let i = GAP; i < w - GAP; i++) {
      const p = j * w + i;
      if (set[p] !== -1) continue;
      for (const step of [1, w]) {
        const a = near(p, -step, GAP), b = a < 0 ? -1 : near(p, step, GAP);
        if (b < 0) continue;
        if (set[a] === set[b]) { rgb[p] = rgb[a]!; line[p] = -1; } // marked: takes this color below
        else { const d = firstDifference(a, b); if (d <= k) { rgb[p] = rgb[a]!; line[p] = Math.max(line[p]!, Math.min(1, Math.max(0.22, 1.9 * 0.7 ** (d - 1)))); } }
        break;
      }
    }
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const p = j * w + i, a = set[p]!;
      if (a < 0) continue;
      if (i + 1 < w) { const b = set[p + 1]!; if (b >= 0 && b !== a) mark(p, p + 1); }
      if (j + 1 < h) { const b = set[p + w]!; if (b >= 0 && b !== a) mark(p, p + w); }
    }
    if (this.raster.width !== w || this.raster.height !== h) { this.raster.width = w; this.raster.height = h; }
    const rc = this.raster.getContext("2d")!, img = rc.createImageData(w, h), d = img.data;
    for (let p = 0; p < w * h; p++) {
      const a = set[p]!;
      if (a === -2) continue; // outside the region: transparent
      const filled = a >= 0 || line[p] !== 0, base = filled ? PASTELS[rgb[p]!]! : BLANK, t = Math.max(0, line[p]!);
      d[4 * p] = base[0] + t * (INK[0] - base[0]); d[4 * p + 1] = base[1] + t * (INK[1] - base[1]); d[4 * p + 2] = base[2] + t * (INK[2] - base[2]); d[4 * p + 3] = 255;
    }
    rc.putImageData(img, 0, 0);
    this.ctx.imageSmoothingEnabled = this.moving;
    this.ctx.drawImage(this.raster, 0, 0, cw, ch);
  }

  /** The region's outline, the names of its special points, and the marked start. */
  private drawFrame(): void {
    const ctx = this.ctx, ink = this.ink;
    ctx.strokeStyle = ink; ctx.fillStyle = ink; ctx.lineWidth = 1.4; ctx.lineJoin = "round";
    ctx.font = 'italic 15px "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const name = (text: string, sub: string, x: number, y: number) => {
      ctx.font = 'italic 15px "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
      const w = ctx.measureText(text).width;
      ctx.fillText(text, x - (sub ? 4 : 0), y);
      if (sub) { ctx.font = '10px "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'; ctx.fillText(sub, x - 4 + w / 2 + 5, y + 5); }
    };
    if (this.mode === "domain") {
      ctx.beginPath();
      domainBoundary(90).forEach(([x, y], i) => { const [px, py] = this.toScreen(x, y); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
      ctx.closePath(); ctx.stroke();
      const [ex, ey] = this.toScreen(0, 0), [bx, by] = this.toScreen(0.5, 0), [lx, ly] = this.toScreen(0, DOMAIN_HEIGHT);
      name("E", "", ex - 12, ey + 12); name("B", "", bx + 12, by + 12); name("L", "", lx - 12, ly - 8);
    } else {
      const [cx, cy] = this.toScreen(0, 0), R = this.view.s;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, 2 * Math.PI); ctx.stroke();
      const sp = shape.specialPoints();
      for (const c of sp.collisions) {
        const [X, Y] = discOfShape(c.s), [px, py] = this.toScreen(X, Y), ij = c.pair.map((b) => PAPER_NAME[b]!).sort().join("");
        ctx.beginPath(); ctx.arc(px, py, 3.2, 0, 2 * Math.PI); ctx.fill();
        name("B", ij, cx + (R + 18) * X, cy - (R + 18) * Y);
      }
      for (const e of sp.euler) {
        const [X, Y] = discOfShape(e.s), [px, py] = this.toScreen(X, Y);
        ctx.save(); ctx.fillStyle = getComputedStyle(this.canvas.parentElement!).backgroundColor || "#fff";
        ctx.beginPath(); ctx.arc(px, py, 3.2, 0, 2 * Math.PI); ctx.fill(); ctx.stroke(); ctx.restore();
        name("E", String(PAPER_NAME[e.middle]!), cx + (R + 18) * X, cy - (R + 18) * Y);
      }
    }
    if (this.marker) {
      let u = this.marker.x, v = this.marker.y;
      if (this.mode === "domain") { const f = foldFreeFall(u, v); u = f.x; v = f.y; }
      else {
        const q = Float64Array.of(-0.5, 0, 0.5, 0, u, v), s: [number, number, number] = [0, 0, 0];
        shape.shape(q, s); s[2] = Math.abs(s[2]);
        [u, v] = discOfShape(s);
      }
      const [px, py] = this.toScreen(u, v);
      ctx.lineWidth = 3.5; ctx.strokeStyle = "#fff"; ctx.beginPath(); ctx.arc(px, py, 7, 0, 2 * Math.PI); ctx.stroke();
      ctx.lineWidth = 1.8; ctx.strokeStyle = "#111"; ctx.beginPath(); ctx.arc(px, py, 7, 0, 2 * Math.PI); ctx.stroke();
    }
  }
}
