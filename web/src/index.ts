// The mathematics. No DOM, no Node APIs: see src/tsconfig.json.
export * from "./integrate/index.ts";
export * from "./model/nbody.ts";
export * from "./coords/shape.ts";
export * from "./coords/syzygy.ts";
export * from "./coords/anosova.ts";
export * from "./regularize/levi-civita.ts";
export * from "./regularize/levi-civita-pair.ts";
export * from "./regularize/switching.ts";
export * from "./regularize/lemaitre.ts";
export * from "./regularize/physical-time.ts";
export * from "./ics/brake.ts";
export * from "./ics/free-fall.ts";
export * from "./ics/initial-conditions.ts";
export * from "./refine/brake-orbit.ts";
// The two Poincaré sections share their names (MASSES, system, sectionRun, …), so each is a namespace.
export * as figureEightSection from "./sections/figure-eight.ts";
export * as brake342Section from "./sections/brake-342.ts";
