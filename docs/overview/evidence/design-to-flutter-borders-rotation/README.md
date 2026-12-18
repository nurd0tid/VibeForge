# FF-IMPORT-0004 (part): dashed Container borders, and rotated or flipped layers in Design-to-Flutter conversion

Recorded 14 December 2026 on macOS (Intel), Flutter 3.47.4 stable, by the unattended scheduled session `scheduled-202612142333`. The checkout was based on commit `2e6ce31`, with uncommitted work in the tree.

## What changed

### Dashed Container borders

The Builder's **Container** has a new property, **Border dash pattern (lengths)**, such as `6 3`. It appears once the Container has a border color. Empty means a solid border, as before.

- **Validation.** Up to 16 lengths from 0 to 10000, with at least one above 0. Same rule as the Vector dash pattern.
- **Generated code.** `BoxDecoration` has only solid borders, so a dashed Container is wrapped in `CustomPaint(foregroundPainter: DashedBorderPainter(...))`.
  - The painter draws inside the box, as `Border.all` does, along the rounded outline (`BorderRadius.toRRect`, deflated by half the width).
  - It reuses `VectorPainter.dashed`. Both are in the generated `vectors.dart`, which is now also written when only a dashed Container needs it.
  - The margin moves to an outer `Padding`, so the dashes follow the box, not the margin.
  - A conditional border color or width still works. With no color, nothing is drawn.
- **Canvas.** The editor draws the dashes with an SVG overlay (`stroke-dasharray`) in place of the CSS border.
- **Conversion.** A design frame or rectangle with a dashed stroke keeps its dash lengths. The note "dashed borders are drawn solid in Flutter" is gone.

### Rotated and flipped layers

Before this change, a rotated or flipped frame, rectangle, text or image was converted unrotated, with the note "rotation and flips of … layers are not converted".

- Now the layer keeps its own size and its design centre, and is wrapped in `Transform` widgets:
  - **Transform → rotate**, in degrees;
  - **Transform → scale** with X −1 for a horizontal mirror. A vertical flip is a mirror plus 180°.
- Flutter turns the box about its centre when painting, as the design does. Layout space is not changed.
- The same centred box is used everywhere the converter measures a child: placement, band layout, frame padding and hug height. So a turned layer does not shift the layers after it.
- Vectors, lines, polygons and stars were already converted turned, through their path. They are unchanged.

## Checks

| Check | Result |
|---|---|
| Unit test `dashed borders keep their dashes, and rotated or flipped boxes turn about their centre` (`src/lib/flutter-builder-from-design.test.ts`) | Pass. Dashes `6 3` are kept. A 30° card is placed at left 100, top 280, 100 × 40 (centre 150, 300). A mirrored text becomes Transform scale −1, 1. No "not converted" notes. The generated code has the painter and both transforms. |
| Unit test `a dashed Container border is painted over the box, outside the margin, and its color can be conditional` (`src/lib/flutter-builder.test.ts`) | Pass. Checks the `Padding` → `CustomPaint` → `Container` structure, the conditional color, no `Border.all`, and that `vectors.dart` is written and imported. It refuses `0 0`, `4 -1`, `dots` and 17 lengths. An empty pattern gives back the solid conditional `Border.all`, with no `vectors.dart`. |
| Generated fixture in a new Flutter project (`generate.ts`) | `flutter analyze`: no issues. Conversion notes: none. |
| Widget test `flutter/widget_test.dart` | Pass, twice. It finds both dashed painters (`8 4` and `2 2`) and the label's 30° `Transform`, with no exception. |
| Render `render-375x812.png` (Flutter golden capture) | All positions match the design. The dashed green ticket has 12 pt corners. The card is turned 30° about (130, 240). The mirrored blue tag is at 20–140 × 360–400. The yellow box is turned 180° and has a dashed 2 2 border, at 40–120 × 445–475. Text shows as boxes because Flutter test goldens use the Ahem font. |
| Finance rerun `scripts/desktop-builder-finance-e2e.mjs` (output in a scratch folder; stored evidence not overwritten) | GUI 6/6; `flutter analyze` clean; `flutter test` 47/47; release web build. The conversion report has no rotation or dashed-border notes. |
| Builder GUI regression `scripts/desktop-builder-e2e.mjs` | **35/35** ([log](builder-e2e.log)). The new journey sets Border color on the grid cell. Border dash pattern appears. `0 0` is refused and not saved; `6 3` is saved. The canvas draws an SVG dashed rect with no CSS border ([screenshot](canvas-dashed-border.png)). Generation now writes 12 files, including `vectors.dart`. `flutter analyze` of the GUI-built app is clean, and its widget tests pass. |

**Running the check again.** In a new `flutter create --platforms web --project-name tickets_app` project:
1. Run `node --experimental-strip-types docs/overview/evidence/design-to-flutter-borders-rotation/generate.ts <project>` from the repository root.
2. Copy `flutter/widget_test.dart` into the project's `test/`.
3. Run `flutter test --update-goldens`.

`flutter/tickets_page.dart` is the generated page and `flutter/vectors.dart` the generated painters.

## E2E harness fix (flaky unattended runs)

Three runs in this session timed out at different steps of the wrap / unwrap / copy-paste journey. Two waited for a tree row to be selected, and one waited for the wrap picker to close. In the failure screenshot no dialog was visible, but a `[role="dialog"]` was still mounted.

The likely cause: the unattended test window was covered by other windows, and Chromium throttled its frames. An exit animation then never ends, so the dialog stays mounted. This cause is not proven.

- `scripts/electron-cdp.mjs` now starts the test Electron with `--disable-renderer-backgrounding`, `--disable-background-timer-throttling` and `--disable-backgrounding-occluded-windows`.
- `scripts/desktop-builder-e2e.mjs` gains `pickRow`, which retries a tree-row click up to twice. Each retry prints a `RETRY` line.

The passing run printed no `RETRY` lines, and the change affects test launches only. The packaged app is unchanged.

## Limits

- **Per-corner radii on the canvas.** The editor's SVG dash overlay uses the Container's main corner radius, so per-corner radii show as uniform corners on the canvas. The generated Flutter code uses each corner.
- **Turned ellipses.** A rotated non-circular ellipse is still converted unrotated, as before; it is a vector path.
- **No native run.** This slice was not run on the iOS simulator or captured on web, because the simulator tools refuse an unattended session.
- **Not in the finance design.** The finance design has no dashed frames and no rotated boxes, so the finance acceptance does not exercise them.
