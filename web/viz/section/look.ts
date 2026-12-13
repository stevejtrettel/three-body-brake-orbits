// The demo's look (slop/prototypes/section-demo/NOTES.md §5): two palettes by role, "night" (the design: warm charcoal,
// luminous tori) and "paper" (the same roles on warm off-white, ink, close to Simó's printed figures). A palette sets the
// page's CSS variables, the shared viz theme (so the orbit view follows), and is handed to every
// panel through onLook, which redraws. Stored per viewer (localStorage, if available).

import { setThemeOverride, type Theme } from "../theme.ts";

export interface Look {
  name: "paper" | "night";
  paper: string;     // page background
  panel: string;     // raised surfaces: buttons, cards
  ink: string;       // main text, axes ink
  ink2: string;      // secondary text
  muted: string;     // labels, ticks
  rule: string;      // frames, dividers
  grid: string;      // faint guides
  torus: string;     // the main torus (2D)
  torusAlpha: number;
  neighbor: string;  // background tori
  live: string;      // the animation's map iterates
  now: string;       // the accent for "now": newest point, the return's syzygy line, E
  select: string;    // the selected start's ring
  zero: string;      // the zero-velocity set in the section, and torus points on it
  start: string;     // the ring around the launched initial condition in the section
  stable: string;    // stable starts on the map
  lostEarly: string; // lost at once (≈ the paper)
  lostLate: string;  // lost late (toward stable)
  syzygy: string;    // the in-between syzygy lines
  bodies: [string, string, string];
}

export const LOOKS: Record<Look["name"], Look> = {
  paper: {
    name: "paper",
    paper: "#f6f3ec", panel: "#ece7dc", ink: "#1f1d1a", ink2: "#4d483f", muted: "#8a8376",
    rule: "rgba(31, 29, 26, 0.16)", grid: "#e4ded1",
    torus: "#1d3a63", torusAlpha: 0.7, neighbor: "#a59d8e",
    live: "#a86a12", now: "#c2421b", select: "#1d3a63", zero: "#2f8a55", start: "#b0186b",
    stable: "#2a2724", lostEarly: "#ede8de", lostLate: "#bdb4a3",
    syzygy: "#d6cfc1",
    bodies: ["#2c64a8", "#c2421b", "#2a7f60"],
  },
  night: {
    name: "night",
    paper: "#1b1a18", panel: "#262421", ink: "#ece7dc", ink2: "#bfb8aa", muted: "#8a8376",
    rule: "rgba(236, 231, 220, 0.14)", grid: "#2a2825",
    torus: "#8fb6ea", torusAlpha: 0.75, neighbor: "#6b665c",
    live: "#e5b45f", now: "#f07c48", select: "#9cc0ef", zero: "#6fdc96", start: "#ff6fb8",
    stable: "#ebe5d8", lostEarly: "#211f1d", lostLate: "#4d4942",
    syzygy: "#3a3733",
    bodies: ["#5f9be0", "#f07c48", "#4fb48c"],
  },
};

const listeners: ((look: Look) => void)[] = [];
let current: Look = LOOKS.paper;

export function look(): Look { return current; }
export function onLook(listener: (look: Look) => void): void { listeners.push(listener); }

export function setLook(name: Look["name"]): void {
  current = LOOKS[name];
  const r = document.documentElement.style, L = current;
  r.colorScheme = name === "paper" ? "light" : "dark";
  // The shared variables (viz.css, page.css) and the demo's own.
  const vars: Record<string, string> = {
    "--surface": L.paper, "--surface-2": L.panel, "--text": L.ink, "--text-2": L.ink2, "--muted": L.muted,
    "--border": L.rule, "--grid": L.grid, "--accent": L.select, "--now": L.now, "--torus": L.torus,
  };
  for (const [k, v] of Object.entries(vars)) r.setProperty(k, v);
  const theme: Theme = { dark: name === "night", surface: L.paper, text: L.ink, textSecondary: L.ink2, muted: L.muted, grid: L.grid, bodies: L.bodies };
  setThemeOverride(theme);
  try { localStorage.setItem("section-demo-look", name); } catch { /* no storage: fine */ }
  for (const l of listeners) l(current);
}

/** The stored choice, or night (the primary design). */
export function initialLook(): Look["name"] {
  try { const v = localStorage.getItem("section-demo-look"); if (v === "paper" || v === "night") return v; } catch { /* ignore */ }
  return "night";
}
