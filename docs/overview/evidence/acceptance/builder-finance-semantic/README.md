# ACC-0002B: semantic Design-to-Flutter conversion of the finance design

Recorded 14 December 2026 and rerun twice on 15 December 2026 on macOS (Intel), Flutter 3.47.4 stable. The first 15 December rerun added the navigation bar tabs. The latest one adds spacing-wrapper folding and puts the bottom navigation in each page's Bottom bar part. The native iOS, web runtime and visual-diff results below are from the earlier runs and have not been redone since these converter changes. The checkout was based on commit `2e6ce31`, with uncommitted work in the tree, so this run is not tied to a published commit.

This is the second conversion run. It does not replace the [fixed-position baseline](../builder-finance/README.md), which stays as it was. ACC-0002A (building the screens by hand in the Builder) and ACC-0002C (keeping manual Dart through regeneration) are separate acceptance runs and are **not** covered here.

## What was run

`scripts/desktop-builder-finance-e2e.mjs` drives the real Electron window over CDP and uses only visible controls:

1. Create the "Finance App" Builder app in a new Flutter project.
2. In **Pages → Add pages from Design Studio**, choose Home, Live Chart and Deposit from the accepted finance design (`design-finance-components/Finance App.vfdesign.json`). Leave the conversion review at its defaults: **Page layout: Responsive** and **Drawn status bar: Use the device status bar (Safe area)**. This produces 541 widgets.
3. In the page settings, make Home the start page and delete the starter page.
4. Set the navigation in the Builder. For each widget: find it with the widget tree search, select its row, then add an On tap action in the Actions inspector.

   | Page | Widget | On tap |
   |---|---|---|
   | Home | Chart item | Navigate to Live Chart |
   | Home | Wallet item | Navigate to Deposit |
   | Home | AAPL stock row | Navigate to Live Chart |
   | Home | Profile item | Snack bar: "Profile is not part of this demo app." |
   | Live Chart | Back | Back |
   | Live Chart | Buy Stock | Snack bar: "Demo only: no real trade is made." |
   | Deposit | Back | Back |
   | Deposit | Home item | Navigate to Home |
   | Deposit | Chart item | Navigate to Live Chart |

5. **Generate Dart**, then **Use as app entry**.

All data is fictional. No action trades or moves money; Buy Stock only shows a demo notice.

Five checks pass:
- the GUI steps;
- `flutter analyze`: no issues;
- `flutter test`: **46/46**;
- `flutter build web --release`;
- a portable copy (see below).

## Flutter tests (46)

| Tests | What they check |
|---|---|
| 3 content tests | Each screen renders its key content. |
| 1 navigation test | Starts the real `VibeForgeApp` and uses real taps. The bottom bar and the AAPL row open the other screens, Back returns, Buy Stock and Profile show their notices, and no exception is raised. |
| 42 responsive tests | 3 screens × 7 sizes × text scale 1.0 and 1.3, each failing on any Flutter layout error. The sizes are 320×568, 375×812, 390×844, 430×932, 768×1024, 844×390 (landscape) and 1280×800. All pass with no overflow. |

## Conversion changes in this run

- **Status bar.** The drawn 9:41 bar is detected and left out. The page uses the device status bar with Safe area on, so the clock and icons are no longer doubled. Choosing "Keep it as page content" in the review keeps it as page content.
- **Responsive layout.**
  - Content is laid out in bands that scroll vertically, and the bottom bar stays pinned below them.
  - Items that sit side by side become Rows with flexible gaps.
  - Wide items stretch with the screen; centred items stay centred.
  - Stacked texts become Columns.
  - The tab strip, which is wider than the screen in the design (430 of 375 pt), scrolls sideways.
- **Text.** Text grows with its content and with text scale. Single-word values are kept to one line and cut with an ellipsis instead of breaking mid-number.
- **Charts and sparklines.** Wide charts stretch to the screen width (VectorPath **Fit: width**). Vector artwork lets taps through to the widgets under it. Before this fix the AAPL sparkline blocked taps on its row.
- **Actions on any widget.** Containers, Rows, Columns, Stacks, Text, Icons, Images, vectors and the other layout widgets can take an **On tap** action. The generated code wraps them in a `GestureDetector`, announced as a button to screen readers.

## Native iOS run

The portable copy was run on the iPhone 16 simulator (iOS 18.3, Xcode 16.2): `flutter create --platforms=ios .`, then `flutter build ios --simulator --debug`. Taps were made in the simulator.

| Screenshot | What it shows |
|---|---|
| `native-ios/1-home.png` | Home with the device's own status bar only, so no doubled clock. The text is Avenir Next and the bottom bar is pinned on the taller 393 × 852 screen. |
| `native-ios/2-live-chart-from-aapl-row.png` | Tapping the AAPL row, including on its sparkline, opens Live Chart. |
| `native-ios/3-buy-stock-demo-notice.png` | Buy Stock shows "Demo only: no real trade is made." |
| `native-ios/4-deposit-from-wallet.png` | Back returns to Home, and Wallet opens Deposit. |

One tap made straight after launch did not register. It worked when repeated, so the screenshots record only the taps that did. The build is a debug build, so it shows Flutter's DEBUG banner.

## Measured fidelity at 375 × 812

All figures come from `scripts/visual-diff.py`. Each cell gives MAE / share of differing pixels / SSIM.

| Screen | Whole screen vs the design's export | Whole screen vs the reference image | Content area, aligned, vs the design |
|---|---|---|---|
| Home | 33.29 / 20.39 % / 0.600 | 33.52 / 22.12 % / 0.585 | 11.72 / 7.01 % / **0.843** |
| Live Chart | 29.98 / 18.95 % / 0.700 | 30.99 / 22.39 % / 0.702 | 4.00 / 2.37 % / **0.942** |
| Deposit | 14.06 / 9.19 % / 0.724 | 14.57 / 10.08 % / 0.699 | 6.14 / 4.78 % / **0.874** |

**Why the whole-screen scores dropped.** The drop is the intended status-bar change, not a regression. The design draws a 44 pt status bar. In this run that bar is left to the device, and Flutter web has no status-bar inset, so all content sits 44 pt higher in the web capture.

**How the aligned column is measured.** It compares the design's rows 44–742 pt (below its drawn status bar, above the pinned bottom bar) with the web output's rows 0–698 pt.

**Comparison with the baseline.** The fixed-position baseline scored 0.858 / 0.951 / 0.886 over the whole screen. The responsive result is within about 0.015 SSIM of it.

**Where the heat maps are.** `visual-diff-vs-design/`, `visual-diff-vs-reference/` and `visual-diff-content-aligned/`.

## Files

| Path | Contents |
|---|---|
| `screenshots/` | The Builder at each GUI step, including the conversion review and the Deposit actions |
| `conversion-report.txt` | The report shown in the dialog: what was not carried over exactly |
| `web-runtime/<size>/` | The release web build at 375×812, 320×568, 430×932 and 844×390, captured with `scripts/flutter-web-screens.cjs` (`VF_VIEWPORT`) |
| `flutter-commands.log` | Output of `pub get`, `analyze`, `test` and `build web` |
| `project/finance_app/` | **Portable copy:** the generated Flutter project (`lib`, `test`, `assets`, `web`, `pubspec.yaml`/`.lock`) and the editable Builder document `.vibeforge/builder/app.vfapp.json` |
| `project-path.txt` | Where the disposable original was created |

**Opening the portable copy.** Copy `project/finance_app` anywhere, then run `flutter pub get`, `flutter analyze` and `flutter test`. A copy in a fresh folder gave no analyzer issues and 47/47 tests (15 December). To edit it visually, open the copy as a project in VibeForge's Flutter Builder. To run it, use `flutter run -d chrome`. Run `flutter create --platforms=ios,android .` first for native targets.

## Known differences and limits

- **Components.** This journey chooses **Design components: Editable widgets in place**, because it adds page state to individual tabs and cards. Shared Builder components with parameters are covered separately in [design-to-builder-components](../design-to-builder-components/README.md).
- **Navigation is not converted from the design.** The design has no prototype connections, so navigation was set by hand in the Builder, as listed above.
- **Not interactive yet** (ACC-0002-RT):
  - the period tabs, the chart tooltip and the Deposit method selection;
  - the active bottom-bar item (a Home or Deposit item that already looks active);
  - dark theme.
- **Chart marker.** On a stretched chart, the tooltip and its marker keep their design position. There is no data-driven chart choice yet.
- **Small screens.** At 320 pt the two index values (34,877.98 and 16,456.90) are cut with an ellipsis, because each card is then 145 pt wide.
- **Fonts on web.** Flutter web cannot load macOS system fonts, so the text uses Roboto.
- **Still unconverted.** Dashed strokes are drawn solid and only the first shadow is kept. Polygons and stars are not converted.
- **Bottom bar navigation.** Since 15 December, Home and Deposit are navigation bar tabs, set in page settings with the custom style (the pages draw their own bar). Generated code keeps both in one `NavBarShell` with an `IndexedStack`. A tab switch keeps each tab's state and adds no route, while Live Chart is still pushed and Back returns from it.
- **Native platforms.** Only iOS simulator runs were made. Android and physical devices have not been run.
- **Hit-test warnings.** The Flutter test prints hit-test warnings for bottom-bar items. The taps still land on the item's tap area: the key sits on the inner Container, and the wrapping GestureDetector receives the tap.

## Rerun with the Bottom bar part (15 December, latest)

`scripts/desktop-builder-finance-e2e.mjs` wrote into a staging folder. Its results replaced `project/`, `screenshots/`, `conversion-report.txt` and `flutter-commands.log` only after the whole run passed, and after a copy of the promoted project passed `flutter analyze` and `flutter test` again.

- GUI: 7/7 steps in Electron (darwin x64), with Generate Dart and Use as app entry taking 220 s.
- Flutter: `flutter analyze` clean, `flutter test` 47/47, and `flutter build web --release` succeeded.
- The conversion report now says: "Bottom navigation: became the page's bottom bar, on the screen's bottom edge however short the page is…". Home and Deposit generate it as `Scaffold.bottomNavigationBar` in white, with the safe area on. See [design-to-builder-components](../design-to-builder-components/README.md#bottom-navigation-becomes-the-pages-bottom-bar-15-december) and [builder-bottom-bar](../builder-bottom-bar/README.md).
- Choosing the tabs before switching to the Custom bar style briefly makes two bars show, so the Issues panel warns about it. The first rerun failed because this was a hard refusal; it is now a warning.
- Redone afterwards the same day; see the next section.

## Runtime and visual diffs redone with the Bottom bar (15 December, latest)

**Native iOS.** I copied the promoted `project/finance_app` to a scratch folder, ran `flutter create --platforms=ios .`, then `flutter build ios --simulator --debug`. It ran on the iPhone 16 simulator (iOS 18.3), with taps made in the simulator. The four `native-ios/` screenshots were replaced:

1. Home shows only the device's status bar, so there is no doubled clock.
2. Tapping the AAPL row on its sparkline opens Live Chart. As before, the first tap after launch did not register; the second did.
3. Buy Stock shows "Demo only: no real trade is made."
4. Back returns to Home, and Wallet opens Deposit, a short page whose bar still sits on the bottom edge.

The bar and the page are both white in this design, so these screenshots look the same as with the old layout below the bar. They show the app working with the new bar, not the geometry change itself. That change is measured by `design-to-builder-components/project/sharefin/test/bottom_bar_test.dart`: the bar reaches the screen edge, and its height is 70 pt plus the inset.

**Web runtime.** I recaptured the release web build from this run with `scripts/flutter-web-screens.cjs` at all four sizes, using the hash routes `/#/home`, `/#/live-chart` and `/#/deposit`. All 12 captures are **pixel-identical** to the stored `web-runtime/` files, so those were kept. A browser has no bottom inset, so the bar draws the same pixels whether it is the page's Bottom bar or the last row of the body. Wrapper folding does not change the pixels either.

**Visual diffs.** I reran `scripts/visual-diff.py` with the same inputs:

- the design's 2x exports;
- the owner's reference crops;
- the content-aligned rows 0–698 pt against the design's 44–742 pt.

Every score matched the table above to the reported precision, so the stored heat maps were kept. For example, the content-aligned SSIM is 0.843 / 0.942 / 0.874.

Not run: Android and physical devices.
