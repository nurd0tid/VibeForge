# ACC-0002A: finance app built by hand in the Flutter Builder

Recorded 18 December 2026 (it replaces the 15 December build) on macOS (Intel), Flutter 3.47.4 stable, in a dev Electron window against an isolated dev server running the repository source. The checkout was based on commit `2e6ce31` with uncommitted work in the tree, so this run is not tied to a published commit.

The three finance screens (Home, Live Chart, Deposit) were built in a **new, empty** Builder project with visible controls only. The accepted design (`../design-finance/Finance App.vfdesign.json` and its screens) was used as a visual reference only. Nothing was converted or imported: no "Add pages from Design Studio" was used, no JSON was injected and no Dart was written by script. The conversion route (ACC-0002B) is a separate run in `../builder-finance-semantic/`.

## Files

| Path | What it is |
|---|---|
| `project/` | The portable Flutter project: `pubspec.yaml`, `lib/`, `test/`, `web/`, `fonts/work_sans/` (Work Sans, with `OFL.txt`) and `tool/price_fixture.dart` (the local fixture API). The editable Builder document is `project/.vibeforge/builder/app.vfapp.json`: 3 pages, 4 components and 159 widgets. `assets/vibeforge/` holds the avatar, an original drawing made by `scripts/builder-png.mjs`. |
| `builder.png` | The Builder at 1440 x 900 with the finished Live Chart page and its chart selected. |
| `app.png` | The built web app (release) running at 375 x 812: Home, Live Chart, Deposit. Home's list is loaded from the fixture API. |
| `builder-build.gif` | Screen recording of the whole build, made from real Electron window frames. **Time-lapse at 16x speed** (about 6.8 minutes in 25 s). It shows an earlier build of the same day, before the price column in the stock rows got a fixed width and "Instan" was corrected to "Instant"; the project and screenshots here are from the later build. |
| `flutter-commands.log` | Output of every Flutter command below. |

Open the Builder project in VibeForge: **Flutter Builder → open folder `project/`**. Run it outside VibeForge with standard tooling: `cd project && flutter pub get`, then in one terminal `dart run tool/price_fixture.dart` (fictional prices on `http://127.0.0.1:8787/v1/trending`) and in another `flutter run -d chrome` (or any device). Without the fixture the trending list is empty; the rest of the app works.

## How it was built (`scripts/desktop-builder-manual-finance-e2e.mjs`)

The script drives the real Electron window over CDP with the palette, widget tree, inspector, Cmd+B (wrap), Cmd+D (duplicate), and the Theme, API, Components, State and Actions panels:

1. Create the "Finance Manual" app in a new Flutter project, add the Live Chart (`/live-chart`) and Deposit (`/deposit`) pages, and set a custom 375 x 812 canvas.
2. **Theme panel**: add Work Sans 400/500/600/700 with its licence file (four font files chosen in the file picker), make it the app font, set the seed color `#0038FF` and light mode, and add six theme colors (background, surface, card, ink, muted, border) with a light and a dark value that the pages use. The fonts are copied to `fonts/work_sans/`, declared in `pubspec.yaml` and drawn on the canvas.
3. **API panel**: an API group on `http://127.0.0.1:8787` and a `Trending stocks` call (`GET /v1/trending`), tested from the editor against the local fixture, with the suggested `$.stocks` list path added.
4. Build four reusable components with typed parameters:
   - **StockRow**: symbol, company, price, change, letter and `direction`. A compact Line chart (sparkline) and the change text are green; by conditional values the line falls and both turn red when direction is `down`.
   - **NavBar**: an `active` parameter. Four items made with Cmd+D copies, with conditional icon and text colors. Home, Chart and Wallet switch tabs; Profile shows a demo notice.
   - **PeriodTab**: `label` and `active` parameters. A conditional fill and text color apply when active equals label.
   - **MethodCard**: five parameters. A conditional 2 px blue border applies when selected equals value.
5. **Home**: header with a bell (demo notice) and an Image avatar chosen from disk, the portfolio card, and two market cards (Cmd+D copy). **Top Trending Stocks** is a Column with **Repeat for API call** on `Trending stocks` (item `stock`); its one StockRow takes every value from the item's fields (`$.symbol`, `$.price`, …) and opens Live Chart. The NavBar sits in the Bottom bar.
6. **Live Chart**: back arrow to the Home tab, stock card, quote, and a page variable `period`. A **Line chart** has five conditional data series on `period`. Six PeriodTab instances, each in an Expanded, have `active` bound to `period` and an Update state on tap. A **Tab bar** with Statistics, News, Risk and Exchange views, statistic rows with icons, a **Buy Stock Button** styled in the inspector (fill `#0038FF`, white text, 15/w600, height 50, radius 12, elevation 0) with a demo notice, and the NavBar on Chart.
7. **Deposit**: back to the Home tab and a page variable `method`. Four MethodCard instances (Bank Transfer, BNI, Mandiri, BRI) have `selected` bound to `method`, plus Update state and a demo notice on tap. The NavBar has Wallet active.
8. **Page settings**: Home, Live Chart and Deposit are navigation bar tabs with the bar drawn by each page. The generated `NavBarShell` keeps all three in an `IndexedStack`, so a tab switch keeps its state and adds no route.
9. **Generate Dart**. The report asks for `http`; **Add http to pubspec.yaml** runs `flutter pub add` and generates again. Then **Use as app entry**.

All data is fictional. No action trades or moves money; every money-related tap only shows a "Demo only" notice. The fixture API serves fixed, made-up prices and never contacts a real financial service.

## Results of this run (18 December 2026)

- GUI build: 12/12 journeys passed (407 s to the generated app).
- `flutter analyze`: no issues. `dart format --output=none --set-exit-if-changed lib test`: 0 changed.
- `flutter test`: **54/54**.
  - `widget_test.dart`, 6 tests: the theme (light, brand seed, Work Sans in the text); the trending list loading (progress, one request to the fixture, three rows, green and red trend colors) and real taps through tabs, state kept across tabs (`1Y` survives a visit to Home), `canPop` false on every tab switch, the Buy and Profile notices; a failed request (503) leaving the list empty without an error; every period tab and the chart tap; every Deposit card. The Buy button is a real `FilledButton` with the design fill and a height of 50. The sixth test switches the app to dark mode and checks the page colors.
  - `responsive_test.dart`, 48 tests: all three screens at 320x568, 375x812, 390x844, 430x932, 768x1024, 844x390 and 1280x800, each at text scale 1.0 and 1.3, plus dark mode and an open keyboard. No layout errors, and the navigation bar's bottom edge is the screen's bottom edge on every size.
  - The tests serve the fixture JSON through the app's own API client (`apiClient` with `MockClient`), and lay text out with the bundled Work Sans (`test/real_fonts.dart`).
- `flutter build web --release --no-web-resources-cdn`: passed. The built app painted every screen at 375x812, 320x568 and 430x932, with Home loading its list from the fixture over HTTP.
- The copy in `project/` passed a fresh `flutter pub get`, `flutter analyze` and `flutter test` (54/54).

### Native iOS (15 December build)

The 18 December build was not run natively. A scratch copy of the earlier build was run on the iPhone 16 simulator (iOS 18.3, Xcode 16.2): `flutter create --platforms=ios .`, `flutter build ios --simulator --debug`, with `dart run tool/price_fixture.dart` serving the prices. Taps in the simulator showed:

- Home with the list from the fixture API, Work Sans, the device's own status bar only, and the bar on the bottom edge above the home indicator.
- The AAPL row opening the Chart tab; `1Y` switching the series; Buy Stock showing "Demo only: no real trade is made."
- Wallet opening Deposit; tapping BRI moving the border and showing its notice.
- Chart again still showing `1Y`: the tab kept its state.

The screenshots were not added to this folder, to keep it small. Android was not run: no emulator is installed.

### Measured fidelity at 375 x 812

`scripts/visual-diff.py`, web release build vs the design's 2x exports (`../design-finance-components/exports/`). Each cell is MAE / share of differing pixels / SSIM.

| Screen | Whole screen | Content aligned (design 44–742 pt vs app 0–698 pt) |
|---|---|---|
| Home | 33.58 / 20.45 % / 0.587 | 20.01 / 11.96 % / **0.667** |
| Live Chart | 31.26 / 20.25 % / 0.687 | 12.90 / 8.90 % / **0.797** |
| Deposit | 15.55 / 10.46 % / 0.668 | 12.28 / 8.22 % / **0.698** |

The whole-screen score includes the design's drawn 44 pt status bar, which the app leaves to the device. Against the 15 December build (0.668 / 0.747 / 0.698), Live Chart improved with its tabs and statistic icons; Home did not change, because the drawn avatar and sparklines differ from the design's photo and artwork. The other differences are the gain and loss badges and the design font (Avenir Next) against Work Sans.

## Known gaps

- Avenir Next is proprietary and is not bundled. Work Sans (SIL OFL 1.1) stands in, so text widths differ slightly from the design.
- The avatar is an original drawing, not the design's photo, and the sparklines are small charts, not the design's vector artwork.
- News, Risk and Exchange hold short demo text; the design does not show their content.
- On the Builder canvas, dark colors show only when the theme mode is Dark; System shows the light values.
- Only the iOS simulator and web were run. Android and physical devices were not.
