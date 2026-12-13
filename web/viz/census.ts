// The syzygy census of equal-mass free fall, as the pages load it (public/census/, see its README).
//
// The census is a set of map tiles: 256 × 256 PNGs whose pixels are codes, red·2^16 + green·2^8 +
// blue, with 0 for no start, and otherwise bits 0–17 the word index + 1, bits 18–20 the refinement
// level, bits 21–23 the dataset. Zoom z covers the square [0, S] × [0, S] (S = √3/2) with
// 2^z × 2^z tiles, numbered from the top left. A word index points into `words`.
//
// The words are in the census's body names: bodies 1 and 2 start at (−1/2, 0) and (1/2, 0), body 3
// at (x, y). The paper names the same bodies 2, 3 and 1 (viz/paper.ts).

export type Box = readonly [x0: number, y0: number, x1: number, y1: number];

export interface CensusDataset {
  readonly name: string;
  readonly window: Box;
  /** Spacing of the finest level. */
  readonly finest: number;
  readonly levels: number;
  /** The deepest zoom with tiles of this dataset. */
  readonly zoom: number;
  readonly starts: number;
}

export interface Census {
  /** The height of the triangle, √3/2: the side of the square that zoom 0 covers, from (0, 0) up. */
  readonly S: number;
  readonly tile: number;
  readonly maxZoom: number;
  readonly datasets: readonly CensusDataset[];
  /** Per word index: [word, reason index, starts]. */
  readonly words: readonly (readonly [string, number, number])[];
  readonly reasons: readonly string[];
  /** The length of the census's words. */
  readonly letters: number;
  /** Where the census is served, ending in "/". */
  readonly url: string;
  readonly tiles: ReadonlyMap<number, ReadonlySet<string>>;
}

/** Read a census's datasets, tile list and words. */
export async function loadCensus(url: string): Promise<Census> {
  const get = async <T>(f: string): Promise<T> => {
    const r = await fetch(url + f);
    if (!r.ok) throw new Error(`${url}${f}: ${r.status}`);
    return (await r.json()) as T;
  };
  const [d, m, w] = await Promise.all([
    get<{ S: number; tile: number; maxZoom: number; datasets: CensusDataset[] }>("datasets.json"),
    get<Record<string, string[]>>("tiles.json"),
    get<{ reasons: string[]; words: [string, number, number][] }>("words.json"),
  ]);
  const tiles = new Map(Object.entries(m).map(([z, list]) => [Number(z), new Set(list)]));
  return { ...d, words: w.words, reasons: w.reasons, letters: 25, url, tiles };
}

/** How many letters of word i the census trusts: all of them if its reason is "complete" (index 0), else the letters written. */
export function trustedLength(census: Census, i: number): number {
  const [w, r] = census.words[i]!;
  return r === 0 ? census.letters : w.length;
}
