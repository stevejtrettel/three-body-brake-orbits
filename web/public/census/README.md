# The syzygy census of equal-mass free fall: map data

What `pages/syzygy/` loads. Copied on 2026-12-13 from the repository `choreographies`
(`data/census/`, commit `c93885a`), without its deepest zoom level: zooms 0 to 5 are here (13 MB of
the 34 MB of tiles), so the finest pixel is 0.000106 across. `datasets.json` and `tiles.json` were
edited to say so. `words.json` is unchanged.

## What was computed

- **The starts.** Equal masses start at rest at (−½, 0), (½, 0) and (x, y), then are moved to the
  centre-of-mass frame and scaled to energy −1. (x, y) ranges over the Anosova domain, x ≥ 0, y > 0,
  (x + ½)² + y² ≤ 1. A disk of radius 0.05 around the binary collision (½, 0) is left out.
- **The word.** Each start's syzygy word is the sequence of middle bodies at its syzygies, up to 25
  letters. Here the bodies are named 1 and 2 (on the axis) and 3 (at (x, y)); the paper names them
  2, 3 and 1. The page shows the paper's names.
- **The integration.** Each start is integrated twice, at tolerances 1e-10 and 1e-13, with DOP853 and
  switching Levi-Civita regularization of close pairs (the TypeScript library in `src/`).
- **Trust.** A letter is kept only while the two runs agree on it and the middle body is clearly
  decided. A word trusted to all 25 letters has reason "complete". Otherwise the word stops where
  trust ended, and the reason says why: diverged, disagree, doubtful, escape, time limit, collision
  or failed.
- **Where the starts are.** A coarse grid first (spacing 0.0025), then, round after round, more
  starts in the grid cells whose corners have different words, down to spacing 0.0000391. A second
  run refined the window x 0.17–0.25, y 0.64–0.72 further. The first run drew the borders out to
  about letter 15 to 17, which is why the page's slider stops at 15.

The raw runs (about 1.5 GB) are not in either repository.

## Files

- `datasets.json`: per run, its name, window, finest spacing, levels, deepest zoom and number of starts.
- `words.json`: `{reasons, words}`. Each word is `[word, reason index, starts]`. A word's letters stop
  where trust ended, unless the reason is "complete".
- `tiles.json`: the tiles that exist, per zoom.
- `tiles/<z>/<x>_<y>.png`: map tiles of 256 × 256 pixels. Zoom z has pixels of side
  (√3/2) / 256 / 2^z, with the top-left corner at (0, √3/2). A pixel is not a colour but a code:
  red·2^16 + green·2^8 + blue. 0 means no start. Otherwise bits 0–17 hold the word index + 1, bits
  18–20 the refinement level, and bits 21–23 the run. A pixel holds the finest start whose square
  contains the pixel's centre.
