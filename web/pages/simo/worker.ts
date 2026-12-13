// This page's torus worker: runs the scene's section run off the page's thread.
import { serveScenes } from "../../viz/section/serve.ts";
import { eight } from "./scene.ts";

serveScenes([eight]);
