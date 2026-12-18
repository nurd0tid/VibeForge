# FF-IMPORT-0004 (part): polygons, stars, dashed strokes and every shadow in Design-to-Flutter conversion

Recorded 14 December 2026 on macOS (Intel), Flutter 3.47.4 stable, by the unattended scheduled session `scheduled-202612142229`. The checkout was based on commit `2e6ce31`, with uncommitted work in the tree.

## What changed

Before this change, **Add pages from Design Studio** skipped polygon and star layers and reported "polygons and stars are not converted yet". Now each one becomes a `VectorPath` widget: a closed path through the same corners Design Studio draws.
- The corner geometry is in `src/lib/design-shapes.ts`, which both the Design Studio canvas and the converter use.
- The corner count comes from `pointCount`. Without one, a star has 5 points and a polygon 3 corners. A star's inner corners use `innerRadius`.
- The fill, the stroke, its width and a linear gradient are kept, as for other closed vector paths.
- The path is fitted to the shape's own bounds. A five-point star does not reach the sides of its box, so its widget is narrower than the layer: 38 × 36 for a 40 × 40 star.

## Dashed strokes

The Builder's **Vector** widget has a new **Dash pattern (lengths)** property, such as `8 4`. Empty means a solid stroke.
- **Validation.** Up to 16 lengths from 0 to 10000, with at least one above 0.
- **Generated code.** `VectorPainter.dashed` draws the stroke along each contour with `PathMetric.extractPath`: drawn, skipped, drawn…, repeating the list. An odd-length list repeats the same way as in SVG.
- **Canvas.** The editor draws the same pattern with SVG `stroke-dasharray`.
- **Conversion.** A design layer's dash lengths become the pattern, with butt caps. The report no longer says "dashed strokes are drawn solid" for vectors, lines, polygons and stars. Frame and rectangle borders with dashes are still reported, because Container borders have no dash yet.

## Every shadow

A Container now has **More shadows (color blur spread x y, one per line)**, shown once it has a shadow color.
- It takes up to 8 lines, such as `#0000000D 2 0 0 1`.
- **Generated code.** `boxShadow` lists the first shadow from the shadow fields, then each extra line in order.
- **Canvas.** The editor previews the same list as CSS `box-shadow`.
- **Conversion.** Design shadows after the first become these lines, in order. The report no longer says "only the first of N shadows is converted".
- **Spread.** Design Studio shadows have no spread, so converted lines use 0.

## Checks

| Check | Result |
|---|---|
| Unit test `polygons and stars become closed vector paths…` in `src/lib/flutter-builder-from-design.test.ts` | Pass. A star gives 10 corners, closed, filled. A polygon without a count gives 3 corners, stroked and unfilled. Nothing is reported as skipped. |
| Generated Dart in a new Flutter project | `flutter analyze`: no issues |
| Widget test `flutter/widget_test.dart` | Pass: the page paints with no exception. |
| Dash unit tests | Pass. `a vector dash pattern is validated and drawn along the path` refuses `0 0`, `4 -1`, `dots` and 17 lengths. The converter test now expects the dashed marker line to keep `4 4`. |
| Shadow unit tests | Pass. `a Container paints every shadow in order…` checks the three generated `BoxShadow`s and refuses `red`, a negative blur, a missing number and 9 lines. `every design shadow is converted, in order` converts a two-shadow card. |
| Render | `render-800x600.png`, from the Flutter test's golden capture: a filled star, a hexagon outline, a line dashed `8 4`, a star outline dashed `6 3`, and a card with two shadows. Flutter test goldens draw shadows without blur (`debugDisableShadows`), so the two shadows show as hard edges: a thin dark one and a blue one below it. |
| Finance rerun | `scripts/desktop-builder-finance-e2e.mjs` passed again with the dash painter in `vectors.dart`: GUI 6/6, `flutter analyze` clean, `flutter test` 47/47, web build. An earlier attempt in this session failed `flutter analyze`: `listEquals` was not imported and an `if` had no braces. Both are fixed in the generator. |

**Running the check again.** In a new `flutter create --platforms web --project-name shapes_app` project:
1. Run `node --experimental-strip-types docs/overview/evidence/design-to-flutter-shapes/generate.ts <project>` from the repository root.
2. Copy `flutter/widget_test.dart` into the project's `test/`.
3. Run `flutter test --update-goldens`.

`flutter/badges_page.dart` is the generated page and `flutter/vectors.dart` the generated painter.

## Limits

- **Fixture only.** This check used a fixture with stars, a hexagon, a line and a two-shadow card. The finance design has no polygons, stars, dashes or layers with more than one shadow; its tooltip connector is drawn solid in the design itself, a gap recorded under ACC-0001. So the finance acceptance run does not exercise these shapes or dashes.
- **Position at 800 px.** The responsive conversion places side-by-side items in a Row with flexible gaps, so at the test's 800 px width the hexagon sits further right than in the 375 pt design. That is the existing responsive behaviour, not part of this change.
- **Blurred shadows not seen.** They are checked by the generated code and the unit tests, not by a blurred render.
- **Still open in FF-IMPORT-0004:**
  - rounded polygon corners, if the design sets them;
  - dashed Container borders (frames and rectangles).
