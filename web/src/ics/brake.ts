// Brake initial conditions from the shape sphere (docs/plans/shape-sphere.md §4a).
// A brake orbit starts at rest; at energy E = −h its size is fixed by its shape:
// U(q) = Û(s) / I^{a/2} = h, so √I = (Û(s)/h)^{1/a}.

import type { ThreeBodyShape } from "../coords/shape.ts";
import type { NBodySystem } from "../model/nbody.ts";

/**
 * Write the brake initial state [q | v] (v = 0) with shape s and energy
 * `energy` (< 0) into out (length 12). The force function and exponent come
 * from `system`; geometry from `shape` (same masses). Returns I.
 */
export function brakeState(
  system: NBodySystem, shape: ThreeBodyShape, s: ArrayLike<number>, energy: number, out: Float64Array,
): number {
  if (!(energy < 0)) throw new RangeError(`brake orbits need negative energy, got ${energy}`);
  if (system.bodies !== 3 || out.length !== 12) throw new RangeError("brakeState is for three bodies, state length 12");
  const q = out.subarray(0, 6);
  shape.configuration(s, 1, q);
  const Uhat = system.forceFunction(q);
  const r = (Uhat / -energy) ** (1 / system.exponent); // √I
  for (let k = 0; k < 6; k++) out[k] = out[k]! * r;
  out.fill(0, 6);
  return r * r;
}
