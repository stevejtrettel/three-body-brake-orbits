// Figure-eight section: the map of initial conditions is the survey's (data/section/figure-eight/); every torus is
// computed live in a worker when an initial condition is launched.
import { mountSectionPage } from "../../viz/section/page.ts";
import { eight } from "./scene.ts";

await mountSectionPage({ scenes: [eight], makeWorker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }) });
