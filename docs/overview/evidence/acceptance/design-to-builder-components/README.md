# ACC-0002B: design components become Builder components

Date: 15 December 2026. Machine: macOS Intel, Flutter 3.47.4. The work is uncommitted on `main`, after `2e6ce31`.

## What this shows

When **Add pages from Design Studio** converts frames, the instances of one design component become one reusable Builder component:

- An instance is first converted into widgets as before.
- `shareComponents` (`src/lib/flutter-builder/from-design.ts`) then compares the converted widgets of each component's instances.
- Instances that differ only in text or colours share one component. Each differing text becomes a `String` parameter, and each differing fill, border, text or icon colour becomes a `Color` parameter (added later on 15 December). The first instance is extracted with the normal `extractComponent` operation. Each other instance becomes a `ComponentInstance` with its own values, and keeps its layer name (`StockRow2`).
- Instances that differ in anything else stay as editable widgets, and the report names them. Examples are a shadow, a stroke width, a size, or a fill or border that one instance has and another lacks.
- A component with only one matching instance is not created.
- Inner instances are shared before the ones around them.
- In the dialog, the review choice **Design components** offers *Reusable Builder components* (the default) or *Editable widgets in place*.
- A placed component now also takes **On tap** for the whole instance, unless the component already has an `onTap` callback.

## Run on the accepted finance design

`share-run.ts <design.vfdesign.json> <output dir>`:

- opens a copy of `../design-finance-components/Finance App.vfdesign.json` through the real design engine (`crates/visual-core` release build);
- converts the Home, Live Chart and Deposit frames, shares components and generates Dart.

`conversion-output.txt` has the result:

- 17 instances were converted.
- Three became components:
  - **StockRow**: 2 uses; parameters `logo`, `ticker`, `company`, `price`, `change`.
  - **Tab**: 2 uses; parameter `label`.
  - **MethodCard**: 3 uses; parameters `badgeColor`, `glyph`, `glyphColor` and `title`. The first and last are `Color` parameters, from each card's logo badge.
- The widget count went from 492 to 440: wrapper folding (below), plus one Bottom bar part on each of Home and Deposit. Before the bottom bar mapping it went from 490 to 438. Before folding it went from 541 to 487; before Color parameters, to 524, with the method cards left as widgets.
- The other instances stay as widgets because they differ by more than text and colour. `share-diff.ts` prints the differences, for example:
  - the selected method card's border, which the other cards lack;
  - stock rows and tabs whose fills or borders differ in more than colour;
  - the active bottom-navigation item.

## Spacing wrappers folded (15 December)

The converter places each band of a page in an unnamed Container whose only job is padding. Around a single Container child, that wrapper is only a `Padding`: Flutter applies a Container's margin outside its size and decoration, so the child with that much more margin lays out the same.

- `foldSpacingWrappers` (`src/lib/flutter-builder/from-design.ts`) now removes such wrappers after conversion and moves their padding into the child's margin.
- A wrapper is kept when it has a size, decoration, alignment, margin, name, opacity, bindings or logic.
- A wrapper is also kept when its child already has a margin or is a component instance.
- On the finance design this removes 51 wrappers (541 → 490 widgets before sharing; 487 → 438 after). The deepest Home branch loses up to 6 levels of nesting, and the same three components are shared.

**Layout check.** `wrapper-fold/geometry_test.dart` renders Home, Live Chart and Deposit at 320, 375 and 430 logical px, before and after folding:
- all 9 golden images (`wrapper-fold/goldens/`, from the version before folding) match pixel for pixel;
- every one of the 243 texts is at the same position and size (`wrapper-fold/geometry-summary.json`).

Folded Containers report larger keyed boxes because their key now wraps the margin; nothing on screen moves. The test needs `GEOMETRY_OUT=<file>` for its JSON output.

`project/sharefin` is a scratch Flutter project holding the generated `lib/vibeforge` and a `main.dart`. The run in `flutter-commands.log` passed (exit 0):
- `flutter analyze`: no issues;
- `test/shared_components_test.dart`:
  - renders Home and finds two `StockRowWidget`s, the second showing its own `GOOG` value;
  - renders Deposit and finds three `MethodCardWidget`s with three different badge colours.

## Limits

- **Colour parameters cover four properties.** They are Container fill and border, Text colour and Icon colour (FF-STATE-0014). Other colours, such as a vector fill, a gradient or a shadow, still keep an instance as widgets.
- **Images are placeholders.** The script maps every design image to a placeholder asset path, so the scratch project's images are not real. The GUI dialog copies the real images.
- **Not yet run in the GUI.** The finance GUI journey (`scripts/desktop-builder-finance-e2e.mjs`) chooses *Editable widgets in place*, because it adds page state to each tab and card. A GUI run with shared components has not been done yet.
- **Unit tests:** `src/lib/flutter-builder-from-design.test.ts`, covering instances of one design component and On tap on a placed component.

## Bottom navigation becomes the page's Bottom bar (15 December)

Before this change, a full-width bar resting on the bottom edge was converted as the last child of the page's body Column, under the scrolling content. That kept it low on the screen, but inside the page's Safe area. On a phone with a home indicator, the page background showed under the bar instead of the bar's colour, and the bar was not a page part the Builder could treat as one.

The converter now puts that bar in the page's **Bottom bar** part, which generates `Scaffold.bottomNavigationBar` ([FF-WGT-0080](../builder-bottom-bar/README.md)):

- The part's colour is the bar's own fill, so the white reaches the screen edge under the home indicator.
- **Clear the bottom safe area** is on when the bar's content runs close to its bottom edge, and off when the design already leaves 20 pt or more below it for the indicator. The finance bar is 70 pt with its items ending 10 pt above its bottom, so it is on. The conversion report says which applied and why.
- **Keep design positions** (the fixed layout choice) is unchanged and keeps the bar where it was drawn.

`project/sharefin/test/bottom_bar_test.dart` checks Home and Deposit at 320x568, 375x812 and 430x932 (both with a 34 pt inset), and 768x1024 (20 pt inset). In each case:

- the bar's bottom is the screen's bottom;
- its height is the drawn 70 pt plus the inset;
- all four labels (Home, Chart, Wallet, Profile) end above the inset.

`flutter analyze` is clean and `flutter test` passes 10/10 (`flutter-commands.log`).
