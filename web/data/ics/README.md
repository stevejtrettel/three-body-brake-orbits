# Initial conditions from papers

One JSON file per paper. Every file here appears automatically in the
"Periodic orbits from papers" demo (`npm run dev`) and is validated by
`test/initial-conditions.test.ts`. Most files were generated from the raw
downloads by `slop/import-ics.ts`; `slop/check-ics.ts` measures how well every
orbit closes. Where the data comes from: `docs/plans/data-sources.md`.

| File | Paper | Orbits | Type |
|---|---|---|---|
| `figure-eight.json` | Chenciner–Féjoz–Montgomery 2005 | 1 | periodic, J = 0 |
| `suvakov-li-liao.json` | Šuvakov–Dmitrašinović 2013 (Li & Liao values) | 10 | periodic, J = 0 |
| `hristov-2022-trivial-choreographies.json` | Hristov et al. 2022 (180 digits) | 462 | periodic, J = 0 |
| `hristov-2024-nontrivial-choreographies.json` | Hristov et al. 2024 (180 digits) | 164 | periodic, J = 0 |
| `li-liao-2018-free-fall.json` | Li & Liao 2018, Tables A1–A5 | 234 | free fall (start at rest; J = 0) |
| `simo-choreographies.json` | Simó 2001 | 345 | periodic, J ≠ 0 (#1, the figure-eight: J = 0) |
| `li-li-liao-2020-unequal-masses.json` | Li, Li & Liao 2020 (a sample of 135,445) | 28 | periodic; J = 0 exactly when m2 = m3 |
| `alexs-orbit.json` | (paper to come) | 1 | relative periodic (T, θ computed by us) |
| `li-liao-2020-bhh-satellites.json` | Li & Liao 2020, Table I | 6 | relative periodic |
| `liao-li-yang-2022-bhh-satellites.json` | Liao, Li & Yang 2022 (a sample of ~65,000) | 14 | relative periodic |
| `jankovic-2020-bhh-satellites.json` | Janković, Dmitrašinović & Šuvakov 2020, Tables 3–6 | 99 | relative periodic (θ computed by us) |

The type is not written in the files: `orbitType` in
`src/ics/initial-conditions.ts` computes it from the numbers (rotation θ, starting
at rest, then angular momentum), and the tests check it against what each paper says.

## Format

Enter numbers **exactly as printed**, as strings, so all published digits are
kept (fractions like `"1/3"` are allowed). Each entry's `kind` says how the
paper parametrizes the state:

| kind | fields | state |
|---|---|---|
| `cartesian` | `q`, `v` (body-major, length 2N each) | as given |
| `collinear-vertical` | `x`, `ydot` (one per body) | q_i = (x_i, 0), v_i = (0, ẏ_i) |
| `suvakov` | `vx`, `vy` | bodies at (−1,0), (1,0), (0,0); velocities v, v, −2v |
| `free-fall` | `x`, `y` | bodies at rest at (−1/2, 0), (1/2, 0), (x, y) (Li–Liao brake orbits) |
| `simo` | `c` = [c1 … c5] | q = (−2c1, 0), (c1, c2), (c1, −c2); v = (0, −2c4), (c3, c4), (−c3, c4); period 3 c5 |
| `li-collinear` | `x1`, `v1`, `v2` | q = (x1, 0), (1, 0), (0, 0); v = (0, v1), (0, v2), (0, −(m1 v1 + m2 v2)/m3) |
| `jacobi-collinear` | `L`, `a`, `c` | equal masses; Jacobi ρ = (r1 − r2)/√2 = (a, 0), λ = (r1 + r2 − 2r3)/√6 = (1, 0), ρ̇ = (0, c), λ̇ = (0, L − ac) |

Optional per entry:
- `masses`: when they differ from the set's;
- `period`;
- `rotation` θ: radians, counterclockwise, for relative periodic orbits, y(T) = R(θ) y(0) about the center of mass;
- `duration`: suggested run length when there is no period;
- `computed`: the fields we computed rather than copied, e.g. `["period", "rotation"]`;
- `notes`.

Per set: `links`, a list of `{ label, url }` (arXiv when there is one, else the
DOI or publisher, plus the data page).

```json
{
  "id": "short-id",
  "title": "Author et al. year: what (shown as the paper's name)",
  "source": "Full citation, table numbers",
  "links": [{ "label": "arXiv:…", "url": "https://arxiv.org/abs/…" }],
  "masses": [1, 1, 1],
  "notes": "Normalization, checks done on the numbers.",
  "orbits": [
    { "name": "…", "kind": "li-collinear", "masses": [0.5, 0.8, 1], "x1": "…", "v1": "…", "v2": "…", "period": "…", "rotation": "…" }
  ]
}
```

A new parametrization means a new `kind` in
`src/ics/initial-conditions.ts`, with a test.
