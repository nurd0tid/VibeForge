# ACC-0002-RT: period tabs, deposit methods and bottom-bar tabs

Recorded 14 December 2026 on macOS (Intel), Flutter 3.47.4 stable. The checkout was based on commit `2e6ce31`, with uncommitted work in the tree, so this run is not tied to a published commit. It was made by an unattended scheduled session (`scheduled-202612142229`).

This run extends the [responsive semantic conversion](../builder-finance-semantic/README.md), which stays as it was. It adds one GUI journey and one runtime test. ACC-0002A (screens built by hand in the Builder) and ACC-0002C (manual Dart kept through regeneration) are **not** covered here.

## New in the Builder: conditional values (FF-PROP-0026)

A property can now take a **conditional value**, like the reference's Conditional Value.
- It holds cases, checked in order. Each case is a condition and the value it gives.
- When no case holds, the property's fixed value applies.
- Conditions compare page, app or component state, input widget values, or list item fields.
- The inspector shows **Conditional value** under each property that supports it. Each case has **If** / **Else if**, the condition builder, **then** the value, and **+ Case**.
- Supported so far: Container **Color**, **Border color** and **Border width**, and Text **Text** and **Color**.
- A Border width set while the fixed border color is None is shown and kept once the border color has a conditional case.
- In the generated Dart, page state rebuilds through `setState`, and app state through the page's `ListenableBuilder`.
- The canvas previews the case that holds for the initial state.
- Renaming a variable updates the conditions, and a variable that a condition uses cannot be removed.
- A conditional property cannot also be bound to a variable or an item field, or take responsive values.

## New in the Builder: Allow back navigation

A **Navigate to page** action now has the reference's **Allow back navigation** checkbox, on by default.
- With it off, the target page replaces the whole back stack: `Navigator.pushNamedAndRemoveUntil(route, (route) => false)`.
- Bottom-bar items use it, so switching tabs does not pile up routes.
- Each page draws its own bottom bar from the design, with its own item shown active. Tab switching therefore keeps the active item right.

## What was run

`scripts/desktop-builder-finance-e2e.mjs` drives the real Electron window over CDP with visible controls only. The first three journeys are the same as in the semantic run: create the app, convert the three frames, and set the start page.

The fourth journey sets navigation and demo notices as before, with two changes:
- **Tab switches.** Home's Wallet item and Deposit's Home item turn **Allow back navigation** off.
- **Deposit's Back.** It now goes to the Home tab with back navigation off, because after a tab switch there is no earlier route to return to.

The Home Chart item, the AAPL row and Deposit's Chart item still open Live Chart as a detail page, and its Back returns.

The new fifth journey:

1. On **Live Chart**, add the page variable `period` (String, initial `1D`) in **App and page state**.
2. For each period box (1D, 5D, 1M, 6M, YTD, 1Y):
   - add an **On tap → Update state** action that sets `page.period` to that period;
   - give the other boxes corner radius 6, the same as the 1D box in the design;
   - add conditional values:

   | Widget | Property | Condition | Value |
   |---|---|---|---|
   | 1D box | Color | `period` not equal to `1D` | None (fixed: #2B2D2E) |
   | 1D text | Color | `period` not equal to `1D` | #0B0B0F (fixed: white) |
   | Other boxes | Color | `period` equal to that period | #2B2D2E (fixed: None) |
   | Other texts | Color | `period` equal to that period | #FFFFFF (fixed: #0B0B0F) |

3. On **Deposit**, add the page variable `method` (String, initial `bank`).
4. For each method card:
   - add **On tap → Update state** that sets `page.method` to `bank`, `bni`, `mandiri` or `mandiri2`;
   - add a conditional **Border color**:
     - Bank Transfer: None while `method` is not `bank`. Its fixed border is #4160D7, width 2.
     - Each other card: #4160D7 while `method` equals its value, with Border width 2.

   The two Mandiri cards come from the design with the same text. Their values differ, so each one can be chosen on its own.

The native color picker cannot be driven over CDP. The script sets the color input's value and blurs it, as a picked color does.

All data is fictional. Choosing a method only changes which card is shown as chosen. Nothing is paid or transferred.

## Results

| Check | Result |
|---|---|
| GUI journeys | **6/6** passed in Electron (darwin x64). The last run in this session also generated the dash painter ([shapes evidence](../../design-to-flutter-shapes/README.md)). |
| `flutter analyze` | No issues |
| `flutter test` | **47/47**: 3 content, 1 navigation (now with back-stack checks), 1 new state test, 42 responsive |
| `flutter build web --release` | Built |
| Portable copy in a fresh folder | `pub get`, `analyze` clean, `test` 47/47 |

**The navigation test** starts the real app and taps the real widgets.
- Wallet opens Deposit as the only route: `Navigator.canPop()` is false.
- Chart on Deposit opens Live Chart, and Back returns to Deposit.
- Back on Deposit goes to the Home tab, again as the only route.
- Wallet, then Deposit's Home item, returns to Home with nothing left to pop.

**The state test** starts each page and taps the real widgets, which are found by their generated keys.
- **Live Chart.** Initially only 1D has the dark fill and white text. Tapping 5D, then YTD, then 1D moves the dark fill and the white text to that box only. Every other box has no fill and dark text.
- **Deposit.** Initially only Bank Transfer has a border (#4160D7, width 2). Tapping BNI, then the second Mandiri card, then Bank Transfer moves the border to that card only. The other cards have no border.
- No exception is raised.

## Files

| Path | Contents |
|---|---|
| `screenshots/finance-builder-07-period-tab-state.png` | The Builder after the Live Chart journey, with the last period text (1Y) selected |
| `screenshots/finance-builder-08-deposit-method-state.png` | The Builder after the Deposit journey. The fourth card's case is open in the inspector. The blue outline on that card is the selection marker. Bank Transfer shows its border for the initial state. |
| `screenshots/finance-builder-01…06` | The earlier journeys. Screenshot 06 shows the Deposit actions with Allow back navigation off. |
| `screenshots/earlier-attempt-operator-not-saved.png` | An earlier attempt in this session. The script re-chose the condition's variable and changed the operator while that save was still running, so the operator was not saved. The script now waits for the inspector, and the final run above passed. |
| `web-runtime-375x812/` | The release web build at 375 × 812 (device scale 2), for the hash routes `/#/home`, `/#/live-chart` and `/#/deposit`, captured with `scripts/flutter-web-screens.cjs`. These are the initial states. |
| `conversion-report.txt`, `flutter-commands.log`, `project-path.txt` | The conversion report, the SDK command output, and where the disposable original was made |
| `project/finance_app/` | **Portable copy:** `lib`, `test`, `assets`, `web`, `pubspec.yaml`/`.lock` and the editable Builder document `.vibeforge/builder/app.vfapp.json` |

**Opening the portable copy.** Copy `project/finance_app` anywhere and run `flutter pub get`, `flutter analyze` and `flutter test`. To edit it visually, open the copy as a project in VibeForge's Flutter Builder. To run it, use `flutter run -d chrome`. For native targets, run `flutter create --platforms=ios,android .` first.

## Not done in this run

- **Native and web captures.** This slice was not run on the iOS simulator: the simulator tools refuse a session with nobody attending, so the native run waits for an attended session. No web screenshots were taken of the chosen states. The state and tabs are checked by `flutter test` only.
- **Back on a tab root.** Live Chart opened as a detail page always has a route to return to. A page reached with back navigation off has none, so a plain **Navigate back** on it does nothing, as in the reference. This run sends Deposit's Back to the Home tab instead.
- **The chart.** The chart line and its tooltip do not change with the period. There is no per-period data yet.
- **Bottom bar.** The active bottom-bar item and tab-style navigation are still open.
- **Other open items:** dark theme, keyboard and focus, Android and physical devices.
- **Other properties.** Conditional values cover only the five properties listed above. The reference offers them on more properties.
