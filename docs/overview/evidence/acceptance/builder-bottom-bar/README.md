# Builder bottom bar: a nav bar that stays at the bottom of short pages

Ledger: FF-WGT-0080 (Bottom bar page slot). Tested on macOS 15.8.3 x86_64, Flutter 3.47.4, 15 December 2026.

## The defect

A custom navigation bar placed as the last child of a page's body Column sits right under the content. On a short page it floats up the screen instead of staying at the bottom edge. The test `reproduction: a bar drawn inside a short body floats up under the content` keeps this visible: on a 375x812 phone, the Legacy page's bar ends above y=200.

The Material navigation bar style was not affected, because its shell already uses `Scaffold.bottomNavigationBar`. The defect hit pages that draw their own bar: the Custom bar style, or a checkout or action bar on any page.

## The fix

Pages have a new **Bottom bar** part, next to Drawer, End drawer and Floating action button. Add it from the palette under Navigation to the page root. It holds one child, which is your bar.

- The Builder generates it as `Scaffold(bottomNavigationBar: Material(color: …, child: SafeArea(top: false, child: …)))`. Scaffold lays it out at the bottom edge, outside the scrolling body, so its position does not depend on how much content the page has.
- **Clear the bottom safe area** (on by default) keeps the bar's content above the home indicator while the bar's color reaches the screen edge.
- The canvas shows it under the body, as the app does. With the keyboard open it is covered, as on a phone.
- A navigation bar tab with the Material bar style and its own bottom bar would show two bars. The Issues panel warns about it, names the page, and suggests the Custom style or removing the bar. It is a warning, not a refusal: a user who picks the tabs before switching to the Custom style passes through this state, as the ACC-0002B run does.

## Evidence

| File | What it holds |
|---|---|
| `bottom-bar.ts` | Builds the demo with Builder operations: Home and Activity are Custom style tabs whose bars sit in the new slot; Legacy draws the same bar inside its body, as before. Run with `node --experimental-strip-types bottom-bar.ts <flutter project>`. |
| `project/` | The generated Flutter project (`lib/vibeforge`, the editable Builder document in `.vibeforge/builder`), with `test/bottom_bar_test.dart`. The build output is not kept. |
| `flutter-commands.log` | `flutter analyze` (no issues) and `flutter test` (10 tests, exit 0). |
| `screenshots/bottom-bar-canvas.png` | The Builder canvas (Electron, iPhone 16 frame) after the GUI journey: the bar with its Text sits on the bottom edge, above the home indicator, under a short body. |

GUI journey: `node --experimental-strip-types scripts/desktop-builder-bottom-bar-e2e.mjs [screenshots]` (3/3 in Electron, darwin x64). With the page selected, a palette search for "bottom bar" plus Enter adds the bar to the page, not to its body. The canvas shows the bar on the device's bottom edge, under the body. A second bar is refused with "Home already has a bottom bar".

The widget tests check real Flutter layout:

1. At 320x568, 375x812, 430x932, 812x375, 768x1024 and 1280x800, the bar's bottom edge is the screen's bottom edge on a short page, on a 60-row page, and after scrolling that page.
2. The reproduction of the old layout, described above.
3. With a 34 px bottom inset and text scale 2, the bar reaches the screen edge, its buttons stay above the inset, and nothing overflows.
4. A 300 px keyboard shrinks the body without overflow.
5. Six tab switches through the custom bar leave one route on the navigator (no stacking), and a tab keeps its scroll position when you come back to it.

## Open

- The generated app has been checked with widget tests and on the Builder canvas, but not yet by eye in Flutter Web or on a simulator.
- The converted finance app (ACC-0002B) still draws its navigation bar inside the body. The converter should map a detected bottom nav to this slot; that is tracked under D2C.
