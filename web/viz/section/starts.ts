// The survey's starts (pack.ts writes them): a table of starts (true position, returns survived, how
// it ended, crossings, survey id) and the scene's lattice of indices into it, saying which start each
// cell shows (a coarse start fills a block of cells; empty cells have none).

import type { Fate, Grid, MaskData, Scene } from "./scene.ts";

export interface Start { readonly x: number; readonly y: number; readonly returns: number; readonly fate: Fate; readonly crossings: number; readonly id: number }

const FATES: readonly Fate[] = ["stable", "collision", "escape", "other"];

export class Starts {
  readonly grid: Grid;
  private readonly xy: Float64Array;
  private readonly info: Int32Array;
  private readonly index: Int32Array;
  /** From a picture (MaskData): one byte per lattice cell, 1 where the picture is dark. Then the table above is empty. */
  private readonly dark: Uint8Array | null;
  /** The words for a start from a picture, [light, dark]; null when the starts are a survey's. */
  readonly words: readonly [string, string] | null;

  private constructor(grid: Grid, xy: Float64Array, info: Int32Array, index: Int32Array, dark: Uint8Array | null = null, words: readonly [string, string] | null = null) {
    this.grid = grid; this.xy = xy; this.info = info; this.index = index; this.dark = dark; this.words = words;
  }

  /** Is the start in cell (i, j) of a picture dark (stable)? */
  isDark(i: number, j: number): boolean { return this.dark !== null && this.dark[j * this.grid.nx + i] === 1; }

  /** Read a picture of the stable region onto the lattice: each cell takes the pixel at its centre. */
  private static async fromMask(G: Grid, M: MaskData): Promise<Starts> {
    const bitmap = await createImageBitmap(await (await fetch(new URL(M.mask, location.href))).blob());
    const W = bitmap.width, H = bitmap.height, canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0);
    const px = ctx.getImageData(0, 0, W, H).data, dark = new Uint8Array(G.nx * G.ny);
    for (let j = 0; j < G.ny; j++) for (let i = 0; i < G.nx; i++) {
      const pi = Math.round(M.i0 + M.sx * (G.x0 + i * G.step)), pj = Math.round(M.j0 - M.sy * (G.y0 + j * G.step));
      if (pi >= 0 && pi < W && pj >= 0 && pj < H && px[4 * (pj * W + pi)]! < 128) dark[j * G.nx + i] = 1;
    }
    return new Starts(G, new Float64Array(0), new Int32Array(0), new Int32Array(0), dark, [M.words.light, M.words.dark]);
  }

  /** The packed starts of a scene, or none at all if it has no data (then everything is computed live). */
  static async load(scene: Scene): Promise<Starts> {
    const G = scene.grid;
    if (!scene.data) return new Starts(G, new Float64Array(0), new Int32Array(0), new Int32Array(G.nx * G.ny).fill(-1));
    if ("mask" in scene.data) return Starts.fromMask(G, scene.data);
    const buf = await (await fetch(new URL(scene.data.starts, location.href))).arrayBuffer(), N = new Int32Array(buf, 0, 1)[0]!;
    return new Starts(G, new Float64Array(buf, 8, 2 * N), new Int32Array(buf, 8 + 16 * N, 4 * N), new Int32Array(buf, 8 + 32 * N, G.nx * G.ny));
  }

  /** The start shown in lattice cell (i, j), or null (outside the lattice, or no start there). */
  cell(i: number, j: number): Start | null {
    const G = this.grid;
    if (i < 0 || i >= G.nx || j < 0 || j >= G.ny) return null;
    if (this.dark) return { x: G.x0 + i * G.step, y: G.y0 + j * G.step, returns: 0, fate: this.dark[j * G.nx + i] === 1 ? "stable" : "other", crossings: 0, id: -1 };
    const k = this.index[j * G.nx + i]!;
    if (k < 0) return null;
    return { x: this.xy[2 * k]!, y: this.xy[2 * k + 1]!, returns: this.info[4 * k]!, fate: FATES[this.info[4 * k + 1]!] ?? "other", crossings: this.info[4 * k + 2]!, id: this.info[4 * k + 3]! };
  }

  /** The start shown at the plane point (x, y), or null. */
  at(x: number, y: number): Start | null {
    const G = this.grid;
    return this.cell(Math.round((x - G.x0) / G.step), Math.round((y - G.y0) / G.step));
  }
}
