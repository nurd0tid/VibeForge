# Tooltip component and custom shadows Windows acceptance evidence

- Date: 20 December 2026
- Platform: Windows 11 x64
- Ledger row: `FF-WGT-0070`
- Reference: [FlutterFlow Tooltip documentation](https://docs.flutterflow.io/resources/ui/widgets/built-in-widgets/tooltip/)

## Result

Passed for the documented component-tooltip and custom-shadow scope. Tooltip now supports a text message or a parameterless custom component as the bubble body. The custom component is included in generated imports and dependency validation, and its widget replaces the text body. Custom shadows use the same bounded `#RRGGBB(AA) blur spread x y` format as Container shadows and are emitted as Flutter `BoxShadow` values.

## Verification

- Flutter Builder unit suite: **85/85 passed** (`src/lib/flutter-builder.test.ts`). The test covers component-body generation, custom shadow emission, helper fields, invalid directions/durations and helper omission when unused.
- TypeScript typecheck: passed (`pnpm run typecheck`).
- Real Flutter Windows fixture: passed. `flutter analyze`, Dart formatting, and `flutter test` passed across **83 widget types, 15 routes and 4 components**.
- No private paths, credentials, device identifiers or binary fixtures were added to the repository.

## Scope boundary

The owner-facing component selector and live editor preview use the selected component label and the generated Flutter app renders the component body. Components can keep their own parameters because generated component constructors provide validated defaults. Full parity of the reference builder's exact shadow-editor affordance and visual positioning remains a separate native-reference observation item, not a blocker for this implemented generator scope.
