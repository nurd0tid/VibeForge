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
- No private paths, credentials, device identifiers or binary fixtures were added to the repository.

## Remaining blocker

The generated bridge has no project-owned Android/iOS native handler yet. The acceptance requirement for a real native result therefore remains open until a lawful native SDK/plugin fixture is attached to an Android/iOS target and the channel is exercised there. Web/unsupported behavior is explicitly represented and verified; it is not claimed as native parity.
