# web/: the interactive pages

Pages that accompany the paper *Surveying three-body brake orbits*. Every orbit is integrated
live in the browser, in double precision.

```bash
npm install
npm run dev          # the pages, at the address Vite prints
npm test             # tests of src/ (node --test)
npm run typecheck
npm run build        # the static site, to dist/
```

There is no build step for development: Node and Vite run the `.ts` sources directly.

| Page | What it is |
|---|---|
| `pages/anosova/` | Equal masses. Click a start in the Anosova domain and its brake orbit is integrated. Dots: Li and Liao's periodic orbits |
| `pages/syzygy/` | Equal masses. The cylinder sets of the first k syzygies, k = 1 to 15, on the Anosova domain or on the disc of triangle shapes, colored as in the paper's figures. Click a start to read its word and watch its orbit, with a line at each syzygy |
| `pages/island/` | Masses 2, 3, 4. A decay-time map of the stable island; click a start to integrate it |
| `pages/simo/` | Equal masses. Simó's Poincaré section of the figure eight: which starts on his slice stay stable, and the torus each one traces |
| `pages/quasiperiodic/` | Masses 2, 3, 4. The island, and the Poincaré section at maxima of the moment of inertia; click a start and its torus is computed |

## Layout

```text
src/      the mathematics: model, integrator, regularizations, coordinates, initial conditions, sections
          (no DOM, no Node APIs; checked by src/tsconfig.json)
viz/      drawing: the orbit view, the maps, the section view
pages/    one folder per page; pages/index.html lists them
data/     what the pages and the tests read
public/   served as is: the syzygy census's map tiles (public/census/, see its README)
test/     tests of src/
scripts/  writes the cross-language test fixture; makes the quasiperiodic page's map of the island
```

Imports run one way, `pages/ → viz/ → src/`; `test/layers.test.ts` enforces it.

## Where this came from

Copied on 2026-12-13 from the repository `choreographies`, commit `c93885a`:

- `src/`, `test/`, `data/ics/`, `scripts/cross-language-fixture.ts`: unchanged, except
  `test/layers.test.ts` (folder names).
- `viz/`: the 18 files these pages use. Changed: `viz/section/{scene,starts,starts-map,page}.ts`,
  so a section page's map can be a picture of the stable region instead of a survey of starts.
- `pages/anosova/` (was `examples/free-fall/`): unchanged.
- `pages/island/` (was `examples/decay-island/`): unchanged except where it loads its two maps.
- `pages/quasiperiodic/` (was `examples/brake-search-section/`): its map is now `data/island/island-234.png`
  in place of the section survey's table of starts, and the map is a tall column at the left
  (`viz/section/demo.css`).
- `pages/simo/` (was `examples/figure-eight-section/`): unchanged except where it loads its map, and
  that H3 and the five sample points of Simó's fig. 4 are now dots and launch buttons.
- `data/section/figure-eight/starts.bin`: the survey's packed starts (88 641 of them), downloaded on
  2026-12-13 from the published page, `demos.stevejtrettel.site/2026/fig8-stability/data/starts.bin`.
  It was not in the `choreographies` checkout.
- `pages/syzygy/`: new here. It starts from `examples/syzygy-triangle/` (click a start, the orbit runs
  through k syzygies, a line and a letter at each). New: `viz/cylinder-map.ts`, the map on the
  domain or the disc, with the coloring rule of the paper's figure code
  (`figures/lib/shape-disc.ts`: `mapColoring` for discs, `regionColoring` for the domain) and its
  six pastels; `viz/paper.ts`, the paper's body names and colors; `viz/census.ts`, the census
  loader, cut from `viz/census-map.ts`. `viz/census-tiles.ts` is copied.
- `public/census/`: copied from `data/census/`, zooms 0 to 5 only (see its README).
- `data/decay/`: copied from `data/decay/`.
- `data/island/2-3-4-sweep-15x-anosova-black.png`: copied from `data/stable-orbits/`. It is the
  black region of the paper's escape-time picture of the island. `node scripts/island-map.ts`
  makes `island-234.png` from it: the black pieces of at least 100 pixels, cut to the rectangle
  0.0625 ≤ x ≤ 0.089, 0 ≤ y ≤ 0.0425. New here.
