# Lottie Animation Windows acceptance evidence

- Date: 20 December 2026
- Platform: Windows 11 x64
- Ledger row: `FF-WGT-0062`
- Reference: [FlutterFlow Lottie Animation documentation](https://docs.flutterflow.io/concepts/animations/lottie-animation/)

## Result

Passed on the Windows host. Flutter Builder now exposes LottieAnimation with network or local asset source, once/loop/boomerang play mode, auto-animation toggle, fit, dimensions and semantic label. Generated Dart uses the explicit `lottie` package and keeps the animation path local to the generated widget; it does not upload, persist or log the path.

The disposable fixture uses a local JSON asset so the acceptance does not depend on a third-party animation host. The package is not silently added to a user project: generation reports `lottie` as a missing dependency until the owner explicitly adds it through the package workflow.

## Verification

- Focused Builder unit tests: **4/4 passed** for CreditCardForm, MediaDisplay and LottieAnimation-related generation.
- `pnpm exec tsc --noEmit`: passed.
- Targeted ESLint: passed; the ignored fixture script produced only the repository's existing ignored-file warning.
- Real Flutter fixture: `flutter pub add lottie`, `flutter analyze`, Dart formatting, widget tests, and the shared-preferences/localization rerun passed across **82 widget types, 14 routes and 4 components**.
- Stable generated output and no-op regeneration remained covered by the fixture.

## Scope boundary

The documented Lottie asset/network, auto-play and once/loop/boomerang behavior is implemented. Button-triggered play/pause actions from the reference remain a separate follow-up because the current Builder action model has no Lottie-specific controller target; this is not a Windows or device blocker.
