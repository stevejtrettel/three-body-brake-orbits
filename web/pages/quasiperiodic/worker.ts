// This page's torus worker: runs the scene's section run off the page's thread.
import { serveScenes } from "../../viz/section/serve.ts";
import { island } from "./scene.ts";

serveScenes([island]);
