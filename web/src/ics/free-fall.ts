// Free-fall (brake) starts on the Li–Liao triangle: bodies at rest at (−1/2, 0),
// (1/2, 0), (x, y), moved to the center-of-mass frame and scaled to a fixed
// energy (default −1), so that (x, y) only chooses the starting shape.
// At rest E = −U, and scaling positions by λ multiplies U by 1/λ, so the
// positions are multiplied by λ = U(q)/(−E); time then runs λ^{3/2} times slower.

import type { NBodySystem } from "../model/nbody.ts";

export interface FreeFallStart {
  /** The state [q | v] (v = 0), center of mass at rest at the origin, energy as asked. */
  readonly y0: Float64Array;
  /** λ: positions relative to the unscaled triangle. Times scale by λ^{3/2}. */
  readonly scale: number;
}

/** The free-fall start with the third body at (x, y), scaled to `energy` (< 0). Three bodies. */
export function freeFallStart(system: NBodySystem, x: number, y: number, energy = -1): FreeFallStart {
  if (system.bodies !== 3) throw new RangeError("freeFallStart is for three bodies");
  const y0 = Float64Array.of(-0.5, 0, 0.5, 0, x, y, 0, 0, 0, 0, 0, 0);
  system.toCenterOfMassFrame(y0, y0);
  const scale = system.scaleToEnergy(y0, energy, y0);
  return { y0, scale };
}
