# Rive Animation Windows acceptance evidence

- Date: 20 December 2026
- Platform: Windows 11 x64
- Ledger row: `FF-WGT-0063`
- Reference: [FlutterFlow Rive Animation documentation](https://docs.flutterflow.io/concepts/animations/rive-animation/)
- Package reference: [`rive` 0.14.11](https://pub.dev/packages/rive)

## Result

Passed for the implemented Builder/generator scope on the Windows host. Flutter Builder now exposes RiveAnimation with network or local asset source, path, artboard, state-machine selection, auto-animation, fit, dimensions and semantic label. Generated Dart uses the current `rive` API (`RiveWidgetBuilder`, `FileLoader`, `RiveWidgetController`) and writes a package-backed `rive_animation.dart` helper only when the widget is used.

The disposable fixture copies the package's public `button.riv` example into a temporary project, adds `rive`, runs `dart run rive_native:setup --verbose --clean --platform windows`, and verifies generated output stability. No animation binary or private path is written to the repository.

## Verification

- Focused Builder unit tests: **4/4 passed** for CreditCardForm, MediaDisplay, LottieAnimation and RiveAnimation generation.
- `pnpm exec tsc --noEmit`: passed.
- Targeted ESLint: passed; the repository's existing `.eslintignore` deprecation warning remains.
- Real Flutter fixture: `rive` dependency install, native setup, `flutter analyze`, Dart formatting, widget tests and the shared-preferences/localization rerun passed across **83 widget types, 15 routes and 4 components**.
- Stable generated output and no-op regeneration remained covered by the fixture (`55` managed files written on first generation and `55` unchanged on regeneration).
- The current Windows `flutter_tester` cannot safely pump a Rive route: loading `rive_native.dll` terminates the native test isolate even after setup. The route is therefore kept outside the VM behavioral routes while the generated page is still analyzed and the native setup is executed. This matches the upstream Rive Windows test-runtime limitation; it is not a Builder generation or typecheck failure.

## Scope boundary

The documented Rive source, artboard, state-machine selection, auto-play toggle, fit, dimensions and semantics are implemented. Action-triggered state-machine input control is a separate follow-up because the current Builder action model has no Rive-specific controller target. Physical Windows GUI observation of the Rive route remains an environment/native-test-runner check, not a reason to block unrelated Builder parity work.
