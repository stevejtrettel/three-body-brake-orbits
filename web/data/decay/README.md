# Decay-time maps

Free-fall starts (bodies A, B, C at rest at (−½, 0), (½, 0), (x, y)), each integrated
until one body escapes or t = tmax (in mean crossing times τ). Written by
`slop/decay-map.ts --data=<file>`; shown by `examples/decay-island/`.

| File | What | Command |
|---|---|---|
| `triangle-342.json` | the triangle, all six placements of masses 3, 4, 2; spacing 0.01, tmax 1000τ | `node slop/decay-map.ts --masses=3,4,2 --all-perms --spacing=0.01 --tmax=1000 --data=triangle-342` |
| `island-342.json` | A = 3, B = 4, C = 2, the stable island; spacing 0.001, tmax 1000τ | `node slop/decay-map.ts --masses=3,4,2 --window=0.02,0,0.14,0.05 --spacing=0.001 --tmax=1000 --data=island-342` |

Format: the `MapData` JSON of `slop/decay-map.ts` (`DecayMapData` in `viz/decay-map-view.ts`).
