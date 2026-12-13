// The census map's tiles: 256 × 256 PNGs of
// codes (see census.ts), fetched when wanted, decoded, and kept while recently
// used. Zoom z covers the square [0, S] × [0, S] (S = √3/2) with 2^z × 2^z tiles,
// numbered from the top left; only the tiles listed in the census exist.

import type { Census } from "./census.ts";

export interface Tile {
  readonly key: string;
  readonly z: number;
  readonly x: number;
  readonly y: number;
  state: "new" | "queued" | "ready" | "failed";
  /** The frame it was last wanted or used in. */
  used: number;
  codes?: Uint32Array;
}

const MAX_TILES = 900, KEEP_TILES = 700, IN_FLIGHT = 8;

export class CensusTiles {
  readonly census: Census;
  private readonly onLoad: () => void;
  private readonly tiles = new Map<string, Tile>();
  private queue: Tile[] = [];
  private inflight = 0;
  /** Whether tiles are being fetched or wait to be. */
  get busy(): boolean { return this.inflight > 0 || this.queue.length > 0; }
  /** Advance once per drawn frame: a tile queued but not wanted for two frames isn't fetched. */
  frame = 0;

  /** `onLoad` is called after every tile that arrives (or fails). */
  constructor(census: Census, onLoad: () => void) {
    this.census = census;
    this.onLoad = onLoad;
  }

  /** The side of a pixel at zoom z. */
  pixel(z: number): number { return this.census.S / this.census.tile / 2 ** z; }
  exists(z: number, x: number, y: number): boolean { return this.census.tiles.get(z)?.has(`${x}_${y}`) ?? false; }
  get(z: number, x: number, y: number): Tile | undefined { return this.tiles.get(`${z}/${x}_${y}`); }
  values(): IterableIterator<Tile> { return this.tiles.values(); }

  /** The tile, marked as wanted this frame and queued for fetching if need be (call pump() after). */
  want(z: number, x: number, y: number): Tile {
    const key = `${z}/${x}_${y}`;
    let t = this.tiles.get(key);
    if (!t) { t = { key, z, x, y, state: "new", used: 0 }; this.tiles.set(key, t); }
    t.used = this.frame;
    if (t.state === "new") { t.state = "queued"; this.queue.push(t); }
    return t;
  }

  /** Start fetching the most recently wanted tiles; drop the least recently used beyond MAX_TILES. */
  pump(): void {
    this.queue.sort((a, b) => a.used - b.used); // the most recently wanted last
    while (this.inflight < IN_FLIGHT && this.queue.length > 0) {
      const t = this.queue.pop()!;
      if (t.used < this.frame - 2) { t.state = "new"; continue; } // out of view before its turn
      this.inflight++;
      this.load(t).catch(() => { t.state = "failed"; }).finally(() => { this.inflight--; this.onLoad(); this.pump(); });
    }
    if (this.tiles.size > MAX_TILES) {
      const old = [...this.tiles.values()].filter((t) => t.state === "ready" || t.state === "failed").sort((a, b) => a.used - b.used);
      for (const t of old.slice(0, this.tiles.size - KEEP_TILES)) this.tiles.delete(t.key);
    }
  }

  /** The tile, fetched now if it isn't ready. */
  async ensure(z: number, x: number, y: number): Promise<Tile> {
    const t = this.want(z, x, y);
    if (t.state !== "ready") {
      this.queue = this.queue.filter((u) => u !== t);
      try { await this.load(t); } catch { t.state = "failed"; }
    }
    return t;
  }

  private async load(t: Tile): Promise<void> {
    const T = this.census.tile;
    const blob = await (await fetch(`${this.census.url}tiles/${t.key}.png`)).blob();
    const bmp = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    const oc = new OffscreenCanvas(T, T), g = oc.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, T, T).data, codes = new Uint32Array(T * T);
    for (let i = 0; i < codes.length; i++) codes[i] = (d[4 * i]! << 16) | (d[4 * i + 1]! << 8) | d[4 * i + 2]!;
    t.codes = codes;
    t.state = "ready";
  }

  /**
   * The code at (x, y) from the deepest ready tile at zoom ≤ zMax, and the center of its
   * pixel (code 0: no start there, or no tile loaded).
   */
  codeAt(x: number, y: number, zMax: number): { v: number; cx: number; cy: number } {
    const T = this.census.tile, S = this.census.S;
    for (let z = zMax; z >= 0; z--) {
      const p = this.pixel(z), tx = Math.floor(x / (T * p)), ty = Math.floor((S - y) / (T * p));
      const t = this.get(z, tx, ty);
      if (!t || t.state !== "ready") continue;
      const c = Math.floor(x / p) - tx * T, r = Math.floor((S - y) / p) - ty * T;
      if (c < 0 || r < 0 || c >= T || r >= T) break;
      t.used = this.frame;
      return { v: t.codes![r * T + c]!, cx: (tx * T + c + 0.5) * p, cy: S - (ty * T + r + 0.5) * p };
    }
    return { v: 0, cx: x, cy: y };
  }
}
