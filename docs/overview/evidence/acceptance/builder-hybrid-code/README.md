# ACC-0002C — Builder output plus hand-written Dart (hybrid workflow)

Recorded 2026-12-15 on an Intel Mac with Flutter 3.47.4. Revision 4 contract Section 30.4.

## What this shows

1. **Builder UI.** A Builder app places a **custom code widget** (`StockTicker`) with typed values set in the Builder (`symbol: 'AAPL'`, `price: 152.87`, height 56).
   - The code is produced by `generate()` in `src/lib/flutter-builder/dart.ts`.
   - It is written by the same desktop module the GUI uses, `desktop/flutter-builder.cjs`, through its `generate` action.
2. **Starter file.** The Builder writes `lib/custom/stock_ticker.dart` once, through `createCustomFile`, which opens the file with the `wx` flag. A second call reports `created: false` and leaves the file alone.
3. **Developer edits.** The developer rewrites the starter as a `StatefulWidget` with tap-to-watch state, and adds a separate developer-owned helper, `lib/custom/price_format.dart`, which the Builder knows nothing about.
   - `flutter analyze` reports no issues.
   - The widget test passes: the Builder page shows the developer widget with the Builder's values, the helper's formatting, and the state change on a tap.
4. **Builder edit.** The managed value changes from `AAPL` to `MSFT`, and the app is regenerated.
   - Only `lib/vibeforge/pages/home_page.dart` is rewritten.
   - The SHA-256 of both developer files is identical before and after, and `createCustomFile` again leaves the file unchanged.
   - Analyze and test pass again.
5. **Conflicting manual edit.** A manual edit inside a generated file (`'Watchlist'` changed to `'My watchlist'` in `home_page.dart`) is reported as a `modified` conflict, with the current and next text, and nothing is written.
   - Only an explicit `overwrite` list writes the file, after a backup into `.vibeforge/backups/<time>/`.
   - That backup is the "with consent" path the GUI offers.

6. **Custom code action.** `hybrid-action.ts` adds a Builder button whose On tap runs **Run custom code action** `fetchQuote(context, symbol: 'MSFT')`, then shows its `String` result in a snack bar.
   - The starter `lib/custom/quote_actions.dart` is created once. The developer then implements it with fictional, deterministic quotes, using the helper file.
   - Recreating the widget starter leaves `stock_ticker.dart` untouched, with the same hash.
   - `customStatus` finds both the function and the class.
   - `flutter analyze` is clean and both widget tests pass (`flutter-commands.log`).

7. **Custom code functions (15 December).** `hybrid-function.ts` adds two custom functions in one developer file, `lib/custom/change_functions.dart`: `changeLabel` returns a `String` and `changeColor` returns a `Color`.
   - A page Text binds its text to a `String` page variable and its colour to a `Color` page variable.
   - A **Show change** button sets both variables, using the **Custom function** value source with `change: -1.25`.
   - The generated page imports the file and calls `changeLabel(change: -1.25)` and `changeColor(change: -1.25)`.
   - The starter is written once, with only the first function. `customStatus` first reports *Function not found* for `changeColor`.
   - The developer then writes both bodies by hand: a ▲/▼ label formatted with the existing helper, and green, red or grey.
   - The status then shows both as found. Regenerating leaves the file's SHA-256 unchanged.
   - `flutter analyze` is clean and 3/3 widget tests pass. The new test taps **Show change** and reads the Text: `▼ $1.25 today (demo data)` in `0xFFDC2626`.

8. **Merging and project changes (18 December).** Step 5 now merges instead of only asking. Edits apart from the app's change stay by themselves. Where both changed the same lines, nothing is written until each place has a choice, and the file as edited stays in the backups.
   - The same runs cover enums and records in state, renaming with a preview, and the app name, app ID, version and network access in the platform folders.
   - `scripts/flutter-builder-project-verify.mjs` checks this with the Flutter SDK, and `scripts/desktop-builder-project-e2e.mjs` (6/6) does it through the window. Pictures are `types-state-light`, `merge-conflict`, `rename-light` and `settings-review-light` in `screenshots/`.

## Files

- `project/hybrid_demo/` is a complete, portable Flutter project. Restore packages with `flutter pub get`, then run `flutter analyze` and `flutter test --dart-define=SYMBOL=MSFT`.
- `hybrid.ts` is the script for steps 1–4. Run `node --experimental-strip-types hybrid.ts <project> first|second`.
- `conflict.ts` is the script for step 5.
- `hybrid-action.ts` is the script for step 6.
- `hybrid-function.ts` is the script for step 7.
- `flutter-commands.log` holds the final analyze and test run (exit 0).

## Product changes behind this

- **Model.** `src/lib/flutter-builder/model.ts` adds:
  - `customWidgets` definitions (class name, `lib/` file outside `lib/vibeforge`, typed parameters);
  - the `CustomWidget` widget;
  - the `setCustomWidget` and `removeCustomWidget` operations.
  
  Validation refuses names that clash with Flutter or generated classes, files inside the generated folder, path escapes, bad parameters, and deleting a definition that is still placed. Values go through `setComponentArg` with the same type checks as component values.
- **Code generation.** `dart.ts` imports `../../<file>` and builds `KeyedSubtree(key, SizedBox(width/height, Custom(values)))`. `customWidgetStarter()` writes the starter class.
- **Desktop module.** `desktop/flutter-builder.cjs` adds `createCustomFile`, which never replaces a file, and `customStatus`. The status action is a text check that the file exists, declares the class and names each parameter; `flutter analyze` remains the full check.
- **UI.**
  - The Builder Components rail has a "Custom code widgets" panel, `src/features/flutter-builder/CustomWidgetsPanel.tsx`, to add a definition with parameters, place it in the selected widget, see the code check, and delete it.
  - The inspector has a "Values for <class>" editor.
  - The canvas shows a labelled placeholder; developer code runs only in Web preview and Run.

## Tests

- `src/lib/flutter-builder.test.ts`: "custom code widgets are placed with typed values…".
- `desktop/flutter-builder.test.cjs`: "custom widget files are created once, never replaced…".

## Open

- GUI coverage (15 December): the Builder E2E (36/36) defines a custom function in the Components rail and confirms its starter file is written once and reported as **Code found**. A button then shows `greetingFor(name: 'Ada')` in a snack bar, set in the Actions inspector. Deleting the function while it is used is refused. The generated page imports the file, and the final journey's `flutter analyze` and widget tests pass. [Screenshot](screenshots/builder-custom-function.png). The custom widget and custom action panels have no GUI journey yet.
- Custom functions are values in actions, conditions and component values (FF-CODE-0004). Widget properties bind to variables, so a function result reaches a property through a variable, as in step 7. A property whose value is a direct function call is not offered yet.
- Reverse mapping of arbitrary hand-written Dart back into Builder widgets is not offered; it is out of scope per Section 30.4. Custom code stays opaque and preserved.
