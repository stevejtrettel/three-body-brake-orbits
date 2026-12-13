// The paper's names and colors.
//
// The code puts bodies 0 and 1 at (−1/2, 0) and (1/2, 0) and body 2 at (x, y). The paper calls the
// free body 1, and the two on the axis 2 (left) and 3 (right). Its colors go with its names: body 1
// blue, body 2 orange, body 3 green.

import type { Theme } from "./theme.ts";

/** The paper's name (1, 2, 3) of each body of the code, by the code's index 0, 1, 2. */
export const PAPER_NAME: readonly [number, number, number] = [2, 3, 1];

/** A theme whose body colors, by the code's index, are the paper's: the free body blue, the left one orange, the right one green. */
export const paperTheme = (t: Theme): Theme => ({ ...t, bodies: [t.bodies[1]!, t.bodies[2]!, t.bodies[0]!] });

/** The color of the body the paper calls `name` (1, 2, 3), in a theme made by paperTheme. */
export const colorOfName = (t: Theme, name: number): string => t.bodies[PAPER_NAME.indexOf(name)]!;

/**
 * The soft colors of the paper's cylinder-set figures. They carry no meaning: sets that touch get
 * different ones. Kept clear of the blue, orange and green that name the bodies.
 */
export const PASTELS: readonly (readonly [number, number, number])[] = [[246, 226, 179], [214, 200, 232], [244, 201, 207], [196, 222, 226], [231, 222, 205], [225, 236, 196]];
