// Where a start's torus comes from (slop/prototypes/section-demo/NOTES.md §3). The page asks `torus(start)` and gets the section
// points; it doesn't care how:
//   StoredTori: the survey's saved points for grid starts (instant; the local, precomputed version),
//               falling back to LiveTori for anything else;
//   LiveTori:   the scene's run() in a worker (a couple of seconds; needs no data, so it can be
//               hosted anywhere). The page makes the worker: its own module that calls
//               serveScenes (serve.ts) with its scenes, so Vite bundles exactly those.

import type { Fate, Scene } from "./scene.ts";
import type { Starts } from "./starts.ts";

export interface Torus { readonly points: Float32Array; readonly fate: Fate; readonly crossings: number; readonly source: "stored" | "live" }

export interface TorusSource {
  /** The torus of the start at (x, y). Calls for older starts may resolve late; callers keep the latest.
   *  `grow`, if given, sees the points found so far (start first) while a live run is going. */
  torus(x: number, y: number, grow?: (points: Float32Array) => void): Promise<Torus>;
  /** Only what is instant (stored), or null: for scrubbing, where waiting for a worker makes no sense. */
  quick(x: number, y: number): Promise<Torus | null>;
}

export class LiveTori implements TorusSource {
  private worker: Worker | null = null;
  private running = false; // a run is in the worker: a new launch replaces the worker
  private token = 0;
  private current: { token: number; done: (t: Torus) => void; grow: ((points: Float32Array) => void) | undefined; buf: Float32Array; n: number } | null = null;

  private readonly scene: Scene;
  private readonly makeWorker: () => Worker;

  constructor(scene: Scene, makeWorker: () => Worker) { this.scene = scene; this.makeWorker = makeWorker; }

  private start(): Worker {
    const w = this.makeWorker();
    w.onmessage = (e: MessageEvent<{ token: number; part?: Float32Array; points?: Float32Array; fate?: Fate; crossings?: number }>) => {
      const c = this.current;
      if (!c || c.token !== e.data.token) return;
      if (e.data.part) {
        const p = e.data.part;
        if (c.n + p.length > c.buf.length) { const b = new Float32Array(Math.max(2 * c.buf.length, c.n + p.length)); b.set(c.buf.subarray(0, c.n)); c.buf = b; }
        c.buf.set(p, c.n); c.n += p.length;
        c.grow?.(c.buf.subarray(0, c.n));
        return;
      }
      this.running = false; this.current = null;
      c.done({ points: e.data.points!, fate: e.data.fate!, crossings: e.data.crossings!, source: "live" });
    };
    return w;
  }

  torus(x: number, y: number, grow?: (points: Float32Array) => void): Promise<Torus> {
    // A run can't be interrupted from outside, and runs are long now (they grow until liveReturns):
    // a new launch ends the old run with its worker.
    if (this.running) { this.worker?.terminate(); this.worker = null; }
    this.worker ??= this.start();
    const token = ++this.token, first = this.scene.coords(this.scene.start(x, y)), buf = new Float32Array(4096);
    buf.set(first);
    this.running = true;
    this.worker.postMessage({ token, scene: this.scene.key, x, y });
    return new Promise((done) => { this.current = { token, done, grow, buf, n: first.length }; });
  }

  quick(): Promise<Torus | null> { return Promise.resolve(null); }
}

export class StoredTori implements TorusSource {
  private readonly cache = new Map<number, Promise<Float32Array>>();
  private readonly live: LiveTori;

  private readonly scene: Scene;
  private readonly starts: Starts;

  constructor(scene: Scene, starts: Starts, makeWorker: () => Worker) { this.scene = scene; this.starts = starts; this.live = new LiveTori(scene, makeWorker); }

  /** The grid start exactly at (x, y) that has saved points (the survey keeps ≥ 50 returns), or null. */
  private storedAt(x: number, y: number) {
    const c = this.starts.at(x, y);
    return c && Math.abs(c.x - x) < 1e-9 && Math.abs(c.y - y) < 1e-9 && c.returns >= 50 ? c : null;
  }

  private load(id: number): Promise<Float32Array> {
    if (!this.cache.has(id)) {
      const url = this.scene.data!.torus!(id);
      this.cache.set(id, fetch(url).then(async (r) => (r.ok ? new Float32Array(await r.arrayBuffer()) : new Float32Array(0))));
    }
    return this.cache.get(id)!;
  }

  private readonly presetCache = new Map<string, Promise<Float32Array>>();

  async quick(x: number, y: number): Promise<Torus | null> {
    const p = this.scene.presets.find((q) => q.stored && q.x === x && q.y === y);
    if (p) {
      const url = p.stored!.url;
      if (!this.presetCache.has(url)) this.presetCache.set(url, fetch(url).then(async (r) => (r.ok ? new Float32Array(await r.arrayBuffer()) : new Float32Array(0))));
      const points = await this.presetCache.get(url)!;
      if (points.length) return { points, fate: "stable", crossings: p.stored!.returns, source: "stored" };
    }
    const c = this.storedAt(x, y);
    return c ? { points: await this.load(c.id), fate: c.fate, crossings: c.crossings, source: "stored" } : null;
  }

  async torus(x: number, y: number, grow?: (points: Float32Array) => void): Promise<Torus> {
    return (await this.quick(x, y)) ?? this.live.torus(x, y, grow);
  }
}
