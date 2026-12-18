# Genuine .fig import — acceptance evidence (Track A)

Recorded 15 December 2026, macOS (darwin x64, Intel), Electron dev window against `pnpm dev` on 127.0.0.1:3456.
Base commit `2e6ce31` with uncommitted working tree (several parallel tracks). Importer `vibeforge-fig-import` 1.0.0.
Fixtures and licenses: `scripts/fixtures/fig/README.md`.

## What ran

| Command | Result |
|---|---|
| `node --test desktop/fig-import.test.cjs` | 9/9 pass (decoder round-trip, synthetic mapping, zstd, malformed/hostile input, geometry, two real fixtures validated by the Rust engine, import job progress/errors/cancel, workbench save + import record) |
| `node --experimental-strip-types --test src/lib/fig-import-report.test.ts` | 4/4 pass |
| `pnpm test` | 227/227 pass |
| `pnpm run typecheck` | exit 0 |
| `pnpm run lint` | 0 errors in Track A files; 74 pre-existing warnings; 1 error in another track's file (`builder-hybrid-code/hybrid.ts`, prefer-const) |
| `node scripts/desktop-fig-import-e2e.mjs <shots> <keep>` | 11/11 GUI journeys pass in Electron |
| `node scripts/desktop-design-export.mjs <keep>/medium_complex.vfdesign.json <out> GreatSeal` | 1/1 pass, 1462 x 1218 PNG |
| `python3 scripts/visual-diff.py medium-complex-thumbnail.png visual-diff greatseal=GreatSeal@2x.png@0,0,400,333` | see below |

## GUI journeys (all mouse/keyboard through CDP, real native file chooser answered by CDP)

1. Design home shows **Import .fig file…** (also in the open design's **File menu**).
2. A plain-text file named `.fig` → error "not a Figma design file", nothing saved (`screenshots/fig-import-error-malformed.png`).
3. Cancel while running → "Import cancelled", nothing saved (`fig-import-cancelled.png`).
4. `openpencil-checkout.fig` → report: 1 page, 45 layers, 2 components, 20 text, fonts Inter (installed) and Roboto Mono (missing, flagged), unsupported/approximated properties grouped (`fig-import-checkout-report.png`).
5. Saved design records source path, SHA-256, importer version; original hash unchanged; no layer rasterised.
6. Editable layer tree (`fig-import-checkout-canvas.png`).
7. Nested text layer selected in the tree, text changed to "Order summary" (`fig-import-edited-text.png`).
8. Undo and redo via toolbar.
9. Text inside an imported instance edited → stored as an override of that instance; the main component is unchanged (`fig-import-instance-override.png`).
10. Close, reopen: edits persist; **File > Import report** reopens the record (`fig-import-report-reopened.png`).
11. `openfig-medium-complex.fig` via File menu: 4 pages, 995 layers, 18 components, 30 instances (`fig-import-medium-report.png`, `fig-import-medium-canvas.png`).

## Visual comparison (honest numbers)

Reference: the `thumbnail.png` Figma stored in `openfig-medium-complex.fig` (400 x 333). Candidate: the imported
GreatSeal frame exported from Design Studio. **MAE 29.88, mismatch 49.42 %, SSIM 0.565** (`visual-diff/metrics.json`,
side-by-side `visual-diff/greatseal-comparison.png`). This is not a fidelity pass. Known causes: boolean results drawn as
separate filled subpaths (holes are not cut — the engine has no compound paths), OUTSIDE strokes drawn centered,
gradient handle placement approximated, and the thumbnail's framing is Figma's own crop, not exactly the frame bounds.
No tolerance has been set; none is claimed.

## Known limits (all reported in the import report, raw data kept on the layer)

Live boolean operations (result kept as vectors, operands hidden), masks, variables/modes (resolved values applied),
layout constraints, letter spacing / mixed text style runs / text auto-resize (fixed text boxes can clip after edits),
multiple fills (top-most visible used), radial/angular/diamond gradients (approximated as linear), inner shadows and
blurs, stroke alignment, independent corner radii (max used), skewed transforms, instance swaps (detached to frames),
even-odd holes. Engine limits: 10,000 layers and 4 MiB per document; larger files fail with a clear error.
