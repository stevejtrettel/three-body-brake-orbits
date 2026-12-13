// The worker side of LiveTori (tori.ts): a page's worker module is just
//   import { serveScenes } from "…/viz/section/serve.ts"; serveScenes([scene]);
// In: { token, scene, x, y }. Out, while running: { token, part } (the points found since the last
// message, every ~100 ms); at the end: { token, points, fate, crossings } (all points, transferred).

import type { Scene } from "./scene.ts";

const EVERY_MS = 100;

export function serveScenes(scenes: readonly Scene[]): void {
  const byKey = new Map(scenes.map((s) => [s.key, s]));
  self.onmessage = (e: MessageEvent<{ token: number; scene: string; x: number; y: number }>) => {
    const { token, scene, x, y } = e.data, post = (m: object, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
    let part: number[] = [], last = performance.now();
    const S = byKey.get(scene)!, r = S.run(x, y, S.liveReturns, (p) => {
      part.push(...p);
      const now = performance.now();
      if (now - last > EVERY_MS) { const a = new Float32Array(part); post({ token, part: a }, [a.buffer]); part = []; last = now; }
    });
    post({ token, points: r.points, fate: r.fate, crossings: r.crossings }, [r.points.buffer]);
  };
}
