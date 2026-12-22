# MethodChannel Windows acceptance evidence

- Date: 20 December 2026
- Platform: Windows 11 x64 Flutter fixture
- Ledger row: `FF-CODE-0006`
- Reference: [FlutterFlow Integrating Native SDKs Using Method Channels](https://docs.flutterflow.io/concepts/advanced/method-channels)

## Implemented slice

Flutter Builder now exposes a validated Call native method channel action with a safe channel name, method name and String output. Generated Dart invokes the channel asynchronously, catches `MissingPluginException` as `Unsupported on this target`, and converts native `PlatformException` failures to a visible status string without exposing native error messages. The inspector exposes the channel, method and output fields.

## Verification

- Focused MethodChannel generator test: passed, including invalid channel/method rejection and generated fallback handling.
- Focused Builder suite: **88/88 passed**; typecheck passed (`pnpm run typecheck`).
- Real Flutter Windows fixture: passed `flutter analyze`, Dart formatting and widget tests across **83 widget types, 15 routes and 4 components**, including the shared-preferences/localizations rerun. The fixture includes a generated MethodChannel action and confirms the web-target source compiles.
- Android emulator acceptance: a disposable Flutter Android fixture used the generated Builder action plus a project-owned Kotlin `MethodChannel` handler. The app built, installed and ran on the Pixel 9 emulator; tapping the generated `Read native value` button returned `native-ok`, which was verified from the Android UI hierarchy. The scoped channel and method therefore have a real native result, while the web fallback remains explicitly covered.
- No private paths, credentials, device identifiers or binary fixtures were added to the repository.

## Remaining platform note

Android native acceptance is complete on the available emulator. iOS native acceptance remains a macOS-only platform check and is not claimed from Windows; web/unsupported behavior remains explicitly represented and verified.
