# Environment setup acceptance (Track F, SETUP-0001)

Date: 2026-12-15. Machine: Intel Mac (darwin x64), macOS 15.8.3, Flutter 3.47.4, Xcode 16.2. Dev server at 127.0.0.1:3456, Electron launched by `scripts/electron-cdp.mjs` with an isolated temp profile.

## Commands and results

| Command | Exit | Result |
|---|---|---|
| `node scripts/desktop-setup-e2e.mjs` | 0 | 8/8 real-tool journeys + 7/7 isolated journeys passed (real mouse/keyboard input) |
| `node --test desktop/environment-probes.test.cjs desktop/environment-center.test.cjs` | 0 | 17/17 |
| `node --experimental-strip-types --test src/lib/environment-readiness.test.ts` | 0 | 3/3 |
| `pnpm test` | 0 | 227/227 (whole repo at time of run) |
| `pnpm run typecheck` | 0 | clean |
| `npx eslint src/features/setup "src/app/(app)/setup" src/lib/environment-readiness*.ts desktop/environment-*.cjs desktop/main.cjs desktop/preload.cjs` | 0 | 0 errors, 0 warnings |

## Run A: real tools on this machine (`e2e-results.json` → `runs.real`, home folder redacted as `~`)

| Capability | State | Version | Notes |
|---|---|---|---|
| Flutter | ready | 3.47.4 | `/usr/local/share/flutter` via PATH |
| Dart | ready | 3.13.3 | Flutter's bundled Dart |
| Android | license | android-36 | SDK `/usr/local/share/android-commandlinetools` (flutter config), JDK 17.0.19, adb 1.0.41, AVD `expense_api36`; `sdkmanager --licenses`: 1 of 8 licenses not accepted (matches `flutter doctor`) |
| iOS / Xcode | ready | 16.2 | iOS 18.3 runtime, CocoaPods 1.16.2 |
| Docker | not-running | CLI 29.8.2 | OrbStack context `orbstack`, engine stopped at the time of the final run (an earlier run while it was up reported `ready`, engine 29.8.2, Compose 5.5.0) |
| Git | ready | 2.53.0 | |
| Node.js | ready | 24.14.1 | pnpm 10.33.0 |
| Chrome | ready | 158.0.8127.108 | |

`flutter doctor -v` (streamed job): 6 categories, 2 need attention (Flutter Intel deprecation warning; Android licenses).

Journeys: no probe at app start (desktop cache empty) → guided Android path → Android license remediation (why, `flutter doctor --android-licenses`, Terminal action shown but not clicked) → All tools → Android details → Re-check produces a fresh probe → cancel a running check keeps the previous result → flutter doctor parsed.

## Run B: simulated missing tools (isolated PATH/HOME)

`VF_SETUP_PATH_OVERRIDE=<fixture>/bin:<fixture>/tools:/bin` and `VF_SETUP_HOME_OVERRIDE=<fixture>/home`. `tools` holds symlinks to basic utilities and git, which Flutter's launcher needs. No Flutter, Android, Xcode, Docker, Node or Chrome. Only `desktop/environment-center.cjs` reads these variables. System locations such as /usr/local/bin and /Applications are skipped. The real installation and Flutter config are not touched: `flutter` runs with the fixture HOME.

Journeys: isolated banner → Web target: Flutter `not-installed`, Dart `missing-dependency`, 0 of 2 ready → remediation shows the official guide and the SDK-folder action → "install" (symlink the real SDK into fixture PATH) + Re-check → Flutter and Dart ready, 2 of 2 → remove it, re-check, enter the SDK folder manually → verified, saved to the temp profile's `flutter-devices.json`, used (`Found via: selected`, PATH hint optional) → All tools: android/ios/docker/node/chrome `not-installed`, Docker remediation → project step recognises the Flutter project → Open in Flutter Builder → Run step opens `/flutter-builder?surface=web`.

## Screenshots (`screenshots/`, captured from the real app)

real-01 guided Android · real-02 Android remediation · real-03 all tools · real-04 Android details · real-05 flutter doctor · isolated-01 Flutter missing · isolated-02 re-check ready · isolated-03 manual SDK · isolated-04 all tools missing · isolated-05 project step · isolated-06 Flutter Builder · isolated-07 web preview surface.

## Known limits

- Terminal actions (licenses, `sudo xcode-select`, `brew install cocoapods`, `sudo systemctl start docker`), opening official URLs, `xcode-select --install`, `xcodebuild -downloadPlatform iOS`, starting OrbStack, starting an AVD and `flutter config --android-sdk` are implemented and unit-tested where possible. They were not clicked in E2E because they would change the owner's real system or open external windows. Terminal actions are refused in isolated mode.
- `create-project` (native folder dialog) is reused from the Flutter Builder and was not driven in this E2E. The project came from `flutter create` in a temp folder.
- Only macOS was verified. Windows and Linux code paths (flutter via dart+snapshot, `cmd /k`, `x-terminal-emulator`, Docker Desktop/Engine detection) have no platform evidence.
