# XWB-0007 beginner visual app journey — Windows rerun

- Date: 20 December 2026
- Platform: Windows 11 x64
- Ledger row: `XWB-0007`
- Source artifact: [`builder-finance-manual-windows-rerun-20261219`](../builder-finance-manual-windows-rerun-20261219/README.md)

## Result

The beginner-supported web flow creates a new Flutter Builder app and builds the three-screen visual app through visible Builder controls: palette, widget tree, inspector, theme, API, components, state and actions. No Dart was written to construct the app. The generated project is a real portable Flutter project with a selected generated entry point.

The local API fixture covers the required states: successful data renders the trending rows, an HTTP 503 leaves the list empty without a crash, and the loading path is asserted before completion. Form validation and stateful navigation are also exercised by the generated widget tests.

## Verification

- Existing GUI evidence: **12/12 journeys passed** on Windows, including creation, API binding, navigation, validation/state configuration, generation and app-entry selection.
- Rerun in the persisted project:
  - `flutter.bat pub get`: passed.
  - `flutter.bat analyze`: passed with no issues.
  - `dart.bat format --output=none --set-exit-if-changed lib test`: passed, 0 files changed.
  - `flutter.bat test`: **54/54 passed**, including success, loading, empty/failure API behavior, real taps, state persistence and responsive sizes.
  - `flutter.bat build web --release --no-web-resources-cdn`: passed and produced `build/web/index.html`.
- Reopen/persistence check: `.vibeforge/builder/app.vfapp.json` parsed successfully with 3 pages, 4 components and 160 persisted widgets; `lib/main.dart` still selects the generated app entry after reopening the artifact.

## Scope boundary

This completes the supported Windows web journey. Native Android/iOS runtime rows remain separate platform checks; they are not silently claimed by this row.
