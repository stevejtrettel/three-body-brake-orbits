// Colors for views, from the validated reference palette (light and dark are
// separately chosen steps, not an automatic flip). Body colors are categorical
// slots 1–3, which pass the all-pairs colorblind checks in both modes.

export interface Theme {
  readonly dark: boolean;
  readonly surface: string;
  readonly text: string;
  readonly textSecondary: string;
  readonly muted: string;
  readonly grid: string;
  readonly bodies: readonly string[];
}

export const lightTheme: Theme = {
  dark: false,
  surface: "#fcfcfb",
  text: "#0b0b0b",
  textSecondary: "#52514e",
  muted: "#898781",
  grid: "#e1e0d9",
  bodies: ["#2a78d6", "#eb6834", "#1baf7a"],
};

export const darkTheme: Theme = {
  dark: true,
  surface: "#1a1a19",
  text: "#f0efec",
  textSecondary: "#c3c2b7",
  muted: "#898781",
  grid: "#2c2c2a",
  bodies: ["#3987e5", "#d95926", "#199e70"],
};

const query = (): MediaQueryList => window.matchMedia("(prefers-color-scheme: dark)");

// A page may override the system choice (e.g. a light/dark toggle): setThemeOverride(theme), or null
// to follow the system again. Listeners hear both kinds of change.
let override: Theme | null = null;
const listeners: ((theme: Theme) => void)[] = [];

export function currentTheme(): Theme {
  return override ?? (query().matches ? darkTheme : lightTheme);
}

/** Calls `listener` with the new theme whenever the system color scheme or the page's override changes. */
export function onThemeChange(listener: (theme: Theme) => void): void {
  listeners.push(listener);
  query().addEventListener("change", () => { if (override === null) listener(currentTheme()); });
}

/** Use `theme` instead of the system's choice (null: follow the system again). */
export function setThemeOverride(theme: Theme | null): void {
  override = theme;
  for (const l of listeners) l(currentTheme());
}
