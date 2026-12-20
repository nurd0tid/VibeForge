# Flutter Builder accessibility semantics Windows acceptance evidence

- Date: 20 December 2026
- Platform: Windows 11 x64 Flutter fixture
- Ledger row: `FF-APP-0004`
- Reference: [FlutterFlow accessibility documentation](https://docs.flutterflow.io/concepts/accessibility)

## Result

The generated Flutter surface exposes accessible labels, hints, button actions, headings and excluded decorative content. The Builder inspector stores and validates those semantics, and the generated widgets preserve them in Flutter's semantics tree. Gesture targets are exposed as actionable buttons, while heading and decorative nodes are handled as configured.

## Verification

- Focused Builder unit suite: **85/85 passed** (`src/lib/flutter-builder.test.ts`), including semantic wrapper generation, validation and gesture behavior.
- Real Flutter Windows fixture: passed. The accessibility widget test found the labelled gesture target with its hint, tap and long-press actions; found the configured heading; and confirmed the excluded decorative node was absent from the semantics tree.
- The full fixture passed `flutter analyze`, Dart formatting and widget tests across **83 widget types, 15 routes and 4 components**, including the shared-preferences/localizations rerun.
- No private paths, credentials, device identifiers or binary fixtures were added to the repository.

## Remaining acceptance gate

The host has no targetable Narrator window and Inspect.exe cannot expose a real screen-reader tree at the required Windows integrity level. Therefore this row records the generated semantics implementation and automated tree evidence, while formal screen-reader verification remains open until a real Narrator/physical screen-reader session is available. This is an environment gate, not a generated-app failure.
