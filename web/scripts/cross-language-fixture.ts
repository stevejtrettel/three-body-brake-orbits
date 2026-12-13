// The cross-language fixture: a few starts integrated by this library, for the Julia library to check
// (compute/test/fast/crosslanguage.jl). The two compare solutions, not algorithms.
//   node scripts/cross-language-fixture.ts   →  test/fixtures/cross-language.txt
// test/cross-language.test.ts checks that the file is what this script writes now, so a change to the
// results here cannot go unnoticed; when it is meant, run the script again and the Julia test with it.
//
// File format: lines starting with # are comments; each other line is one run,
//   name;integrator;tolerance;end time;masses;start state;final state
// with numbers separated by spaces, written so that they read back as the same doubles. States are
// [q | v], positions then velocities, body by body (the same layout as the Julia library's).

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { initialState, runLength, type InitialConditionSet } from "../src/ics/initial-conditions.ts";
import { Dop853 } from "../src/integrate/dop853.ts";
import type { Stepper } from "../src/integrate/types.ts";
import { NBodySystem } from "../src/model/nbody.ts";
import { RegularizedStepper } from "../src/regularize/switching.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const FIXTURE = `${ROOT}test/fixtures/cross-language.txt`;
const TOL = 1e-13;

interface Start { readonly name: string; readonly masses: number[]; readonly y0: Float64Array; readonly tend: number; readonly plain: boolean }

/** One orbit of a data file, run for its period. */
function fromData(file: string, orbit: string, plain: boolean): Start {
  const set = JSON.parse(readFileSync(`${ROOT}data/ics/${file}`, "utf8")) as InitialConditionSet;
  const ic = set.orbits.find((o) => o.name === orbit);
  if (ic === undefined) throw new Error(`${file}: no orbit ${orbit}`);
  const period = runLength(ic).period;
  if (period === undefined) throw new Error(`${file} / ${orbit}: no period`);
  return { name: `${set.id} / ${orbit}`, ...initialState(set, ic), tend: period, plain };
}

/**
 * The start of the Julia library's run-loop tests (compute/test/fast/reference.jl, THREE_BODY_START):
 * at rest, scaled so that H = −U = −1. Its close approaches need the charts, so no plain run.
 */
function escapeStart(): Start {
  const p = [2.2424568289346705, 0.6494186493582996, -1.6432981623935594, 0.6494186493582996, -0.5991586665411108, -1.2988372987165995];
  const U = new NBodySystem({ masses: [1, 1, 1] }).forceFunction(Float64Array.from(p));
  const y0 = new Float64Array(12);
  p.forEach((x, k) => { y0[k] = x * U; });
  return { name: "escape-test start", masses: [1, 1, 1], y0, tend: 6.5, plain: false };
}

function starts(): Start[] {
  return [
    fromData("figure-eight.json", "Figure-eight", true),
    fromData("li-liao-2018-free-fall.json", "F1 (1, 0.8, 0.8)", true),
    fromData("li-liao-2018-free-fall.json", "F10 (1, 1, 1)", false),
    escapeStart(),
  ];
}

/** Step to tend, landing on it exactly. */
function runTo(stepper: Stepper, y0: Float64Array, tend: number, what: string): Float64Array {
  stepper.reset(0, y0);
  for (let n = 0; stepper.t < tend; n++) {
    if (n >= 1_000_000) throw new Error(`${what}: too many steps`);
    const status = stepper.step(tend);
    if (status !== "ok") throw new Error(`${what}: ${status} at t = ${stepper.t}`);
  }
  if (stepper.t !== tend) throw new Error(`${what}: stopped at ${stepper.t}, not ${tend}`);
  return Float64Array.from(stepper.y);
}

const nums = (xs: ArrayLike<number>) => Array.from(xs, String).join(" ");

/** The fixture's text, computed now. */
export function fixtureText(): string {
  const lines = [
    "# Written by scripts/cross-language-fixture.ts; do not edit. Checked by test/cross-language.test.ts and",
    "# compute/test/fast/crosslanguage.jl.",
    "# name;integrator;tolerance;end time;masses;start state;final state",
  ];
  for (const s of starts()) {
    const system = new NBodySystem({ masses: s.masses });
    const runs: [string, Stepper][] = [["regularized", new RegularizedStepper(system, { rtol: TOL, atol: TOL })]];
    if (s.plain) runs.push(["plain", new Dop853(system, { rtol: TOL, atol: TOL })]);
    for (const [how, stepper] of runs) {
      const y = runTo(stepper, s.y0, s.tend, `${s.name} (${how})`);
      lines.push([s.name, how, String(TOL), String(s.tend), nums(s.masses), nums(s.y0), nums(y)].join(";"));
    }
  }
  return lines.join("\n") + "\n";
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(FIXTURE, fixtureText());
  console.log(`wrote ${FIXTURE}`);
}
