# Track A — genuine editable .fig import (report)

Date 15 December 2026, macOS x64. No commits. **No new npm dependencies**: Electron 45 / Node 24 ships
`zlib.zstdDecompressSync` and `inflateRawSync`, and the Kiwi/ZIP decoding is our own code.

## Files

Added
- `desktop/fig-kiwi.cjs`: safe ZIP reader (path-traversal/absolute/backslash names rejected, ZIP64/encrypted refused), fig-kiwi header, zstd/deflate-raw chunks with inflate budgets, Kiwi schema + message decoder with value/depth/array bounds. Limits: 256 MB file, 512 MB total inflated, 20k entries.
- `desktop/fig-map.cjs`: maps Figma nodes to VibeForge layers (stable ids `f<session>-<local>`), pages, frames/groups/sections, shapes, vector networks and command paths, booleans (result vectors + hidden operands), text and fonts, auto layout, sizing, paints/gradients/images (assets by SHA-256), strokes/dashes/arrows, drop shadows, clipping, components/instances (expanded, overrides marked, swaps detached), and an import record with counts, fonts and every unsupported/approximated property. Unmapped fields are kept raw in `extensions.figma` on the layer.
- `desktop/fig-import.cjs`: import job in a worker thread (progress phases, cancel = terminate worker, one job at a time, original read-only and hashed).
- `desktop/fig-import.test.cjs`, `src/lib/fig-import-report.ts`, `src/lib/fig-import-report.test.ts`.
- `src/features/design/fig-import/FigImport.tsx`: hidden file input, progress dialog with Cancel, error and cancelled states, report (counts, installed/missing fonts, grouped issues with layer links).
- `scripts/desktop-fig-import-e2e.mjs`, `scripts/fixtures/fig/` (2 MIT fixtures + README with URLs, commits, hashes and license text).
- `docs/overview/evidence/acceptance/fig-import/` (README, 10 screenshots, visual-diff).

Anchored edits (commented "Track A")
- `desktop/design-workbench.cjs`: `import-report` action and `importDocument()` (save document + images through the engine).
- `desktop/main.cjs`: lazy `vibeforge:fig-import` IPC handler with progress events.
- `desktop/preload.cjs`: `figImport`, `figImportCancel`, `onFigImportProgress` (uses `webUtils.getPathForFile`).
- `src/app/(app)/design/page.tsx`: hook, Import .fig buttons on home, File menu "Import .fig file…" and "Import report".

## Integrator actions needed
- `package.json` `build.files`: add `desktop/fig-import.cjs`, `desktop/fig-kiwi.cjs`, `desktop/fig-map.cjs` (otherwise the packaged app shows ".fig import is not available in this build.").
- Ledger rows (proposed):
  - FIG-IMP-0001 → **verified** (macOS x64): local import, original byte-identical (hash before/after in unit and GUI tests).
  - FIG-IMP-0002 → **verified**: editable pages and layer hierarchy with stable source ids.
  - FIG-IMP-0003 → **implemented** (vector networks and paths editable; even-odd holes and compound paths not yet).
  - FIG-IMP-0004 → **implemented** (text, family, weight, size, line height, align; missing fonts reported; style runs/letter spacing not yet).
  - FIG-IMP-0005 → **implemented** (direction, gap, padding, alignment, hug/fill/absolute; constraints reported only).
  - FIG-IMP-0006 → **verified** for definitions, instance links and text overrides (GUI); swaps detach (reported).
  - FIG-IMP-0007 → **in progress**: values resolved and variables kept raw in the import record; no variable model yet.
  - FIG-IMP-0008 → **discovered**: prototype data kept raw only.
  - FIG-IMP-0009 → **implemented**: image fills imported as content-addressed assets (≤8 MB, sniffed types); crop/fit transforms reported.
  - FIG-IMP-0010 → **verified**: every unmapped field reported and kept raw.
  - FIG-IMP-0011 → **verified**: bounds, malformed/bomb/traversal tests, worker parse, no network.
  - FIG-IMP-0012/0013 unchanged.

## Results
- Unit: fig import 9/9, report 4/4; `pnpm test` 227/227; typecheck exit 0; lint 0 errors in Track A files (74 warnings pre-existing; 1 error in another track's `docs/overview/evidence/acceptance/builder-hybrid-code/hybrid.ts`).
- GUI E2E: 11/11 journeys (import, error, cancel, report, nested edit, undo/redo, instance override, close/reopen, report reopen, 995-layer import).
- Visual diff vs the file's own thumbnail: SSIM 0.565, MAE 29.88, mismatch 49.4 %. Not a fidelity pass; causes listed in the evidence README.

## Open items (next step)
1. Compound paths / even-odd fill in the engine, so boolean results and holes render correctly (needs Rust model change, design track owner).
2. Stroke alignment inside/outside, inner shadows, blurs, multiple fills, radial gradients in the engine.
3. Text: auto-resize modes, letter spacing, mixed style runs.
4. Variables/modes, prototype links, constraints once the shared model supports them.
5. Documents over 10,000 layers or 4 MiB fail with a clear error; needs engine limit review or page-split import.
6. Windows/Linux and packaged-app verification not run.
