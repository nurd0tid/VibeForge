# ACC-0002 — finance app built in Flutter Builder from the finance design (macOS Intel, 14 Dec 2026)

The source is the component-based finance design, `../design-finance-components/Finance App.vfdesign.json`. It was only read; its evidence is unchanged.

## How it was built

Run: `node scripts/desktop-builder-finance-e2e.mjs "<design>" docs/overview/evidence/acceptance/builder-finance`

1. `flutter create` makes a disposable project with the web and macOS platforms; iOS was added later for the simulator run. The design and its image are saved into the project's `.vibeforge/design/`, where Design Studio keeps project designs.
2. In the real Electron app, through GUI controls only:
   - Create the "Finance App" Builder app.
   - Open **Pages → Add pages from Design Studio…**, choose the design, tick **Home**, **Live Chart** and **Deposit**, then **Add 3 pages**.
   - Make Home the start page and delete the starter page.
   - **Generate Dart**, then **Use as app entry**.
3. The SDK steps then run on the files the GUI wrote: `flutter pub get`, `flutter analyze`, `flutter test` (the widget test below), and `flutter build web --release --no-web-resources-cdn`.

**Result:** 4/4 GUI journeys passed. `flutter analyze` found no issues. 3/3 widget tests passed. The web build succeeded. Command output is in `flutter-commands.log`.

The widget test was written by hand in `test/widget_test.dart`, as a developer would write one; it is not generated. It opens each route at 375 × 812, checks the key texts and vectors, and fails on any Flutter layout exception, including overflows.

## What the conversion produced

| | |
|---|---|
| Widgets | 462 Builder widgets across 3 pages: 85 Text, 26 Vector (CustomPaint), 9 Row, 15 Column and 1 asset Image, plus Container, Stack, Positioned and Expanded |
| Generated Dart | `lib/vibeforge/pages/home_page.dart` (1,714 lines), `live_chart_page.dart` (1,247), `deposit_page.dart` (1,328), `vectors.dart` and `app.dart`. A copy is in `generated-source/`. |
| Image | The avatar was copied to `assets/vibeforge/bccbc6d2297f5562.png`, and `assets/vibeforge/` was declared in `pubspec.yaml` (backup in `.vibeforge/backups/`) |
| Report | `conversion-report.txt` lists everything not carried over exactly |

## Runtime evidence

- `web-runtime/`: the release web build served locally and captured at 375 × 812, 2× scale, with `scripts/flutter-web-screens.cjs`. Routes use Flutter's default hash URLs (`/#/live-chart`).
- `native-ios/Home-iphone16-simulator.png`: the debug build running natively on the iPhone 16 simulator (iOS 18.3). Text renders in Avenir Next, which Flutter web cannot load. The full-width bottom bar stays anchored to the bottom of the taller 393 × 852 screen. Live Chart and Deposit were not reached natively, because the design has no navigation actions yet.

## Measured fidelity

All comparisons use `scripts/visual-diff.py` at 375 × 812.

| Screen | Flutter web vs the design's own export: MAE / differing / SSIM | Flutter web vs the reference image | Design vs the reference (for comparison) |
|---|---|---|---|
| Home | 10.29 / 5.96 % / **0.858** | 12.41 / 9.04 % / 0.811 | 11.35 / 9.17 % / 0.809 |
| Live Chart | 4.07 / 2.19 % / **0.951** | 9.12 / 6.89 % / 0.861 | 8.56 / 7.21 % / 0.872 |
| Deposit | 5.43 / 4.20 % / **0.886** | 7.49 / 6.27 % / 0.834 | 7.50 / 6.21 % / 0.831 |

The side-by-side heat maps are in `visual-diff-vs-design/` and `visual-diff-vs-reference/`.

## Known differences and limits, from review

- **Fonts on web:** Flutter web cannot use macOS system fonts, so Avenir Next falls back to Roboto. This is the largest share of the Home difference. Native iOS uses Avenir Next.
- **Stock rows:** the text sits about 9 pt lower in Flutter than in the design.
- **Status bar:** the design draws a "9:41" status bar. On a real device the system status bar sits on top of it; see the native screenshot. A conversion option to drop or replace it is still open.
- **Instances:** these become editable widgets in place. Builder components with parameters are not created from design components yet.
- **Not converted yet:** dashed strokes are drawn solid, and only the first shadow is kept. Polygons and stars are not converted.
- **Overflow and borders:** where the design lets laid-out content run into a fixed frame's padding (Method card, 3 pt), the padding shrinks so Flutter lays it out the same way without an overflow. Flutter borders inset content, so padding is reduced by the border width. Both changes are listed in the report.
- **Debug banner:** the native screenshot is a debug build, so it shows Flutter's DEBUG banner.
- **Project location:** the disposable project lives in a temporary folder; see `project-path.txt`.
