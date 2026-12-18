# Track F: Beginner-friendly environment setup (Setup / Environment Center)

Date: 2026-12-15. Contract Section 32. Ledger rows: SETUP-0001 (advanced), SETUP-0002 (not started).

## What was built

- **Route `/setup`** (`src/app/(app)/setup/page.tsx`). It has two tabs.
  - **Guided setup** walks a beginner through five steps: choose a target (Android, iOS, Web or Desktop; iOS is disabled off macOS), check and fix prerequisites with a live "x of y ready" count, verify with `flutter doctor`, create or open a Flutter project, then run it.
    - Create reuses Flutter Devices `create-project`; open reuses the desktop folder picker.
    - The run step opens `/flutter-builder`, or its `?surface=devices` / `?surface=web` view.
  - **All tools** shows every capability with paths, versions and components, plus Re-check all, the Flutter SDK selection (set or reset) and Flutter doctor.
- **Reusable `<ReadinessCard capability="flutter|dart|android|ios|docker|git|node|chrome" required? reason? defaultOpen? />`**, exported from `src/features/setup/index.ts` together with `useReadiness`, `recheckAll`, `DoctorPanel` and `SdkPathForm`.
  - It shows a state badge, summary, path and version, and Re-check / Cancel.
  - "How to fix" shows why the tool is needed, the official link, copyable commands, a disk/network note and real action buttons.
  - Details list each component, with Start buttons for Android AVDs (via Flutter Devices `start-emulator`).
- **Probes** (`desktop/environment-probes.cjs`) cover:
  - Flutter: selected path, FLUTTER_ROOT, PATH, FVM global or versions, common locations; `flutter --version --machine`; minimum 3.16.
  - Dart: Flutter's bundled Dart, plus a note when a different Dart is first on PATH.
  - Android: flutter config, ANDROID_HOME/ROOT, default and Homebrew locations; cmdline-tools, adb, platforms and build-tools; JDK (flutter config, Studio JBR, JAVA_HOME, java_home; minimum 17); licenses via `sdkmanager --licenses` answering "n"; emulator and AVDs.
  - Xcode: `xcode-select -p`, CLT-only vs Xcode, `xcodebuild -version` license errors, simctl iOS runtimes, CocoaPods.
  - Docker: CLI and engine checked separately; context and endpoint; OrbStack, Docker Desktop, Rancher and Colima providers; Compose.
  - Also Git (guarded against the macOS /usr/bin/git installer pop-up), Node/pnpm and Chrome.
  - Distinct states: not-required, not-installed, not-detected, incompatible, missing-dependency, license, not-running, permission-denied, offline, broken, ready.
  - Flutter doctor parsing: `flutter doctor -v` output is turned into categories with states and actions.
- **Handler** (`desktop/environment-center.cjs`):
  - Probing: runs only when asked (verified: nothing at app start), caches until an explicit re-check, joins in-flight probes, cancels per request, times out at 180 s.
  - Jobs: streamed logs with cancel (`flutter-doctor`, `flutter-config-android-sdk` behind a confirm dialog, `xcode-select-install`, `ios-download-platform` behind a confirm dialog, `docker-start` which opens the provider app and waits for the engine).
  - Terminal actions: catalog only. Each writes a script that prints the command and waits for Return before running it. Nothing is sent through `curl | sh` and there is no hidden sudo; the user types their password.
  - Links: an allowlist of official links. The manual SDK path is validated and verified, then saved atomically into the same `flutter-devices.json` that the Builder, preview and devices use. There is also a `project` check (pubspec depends on the Flutter SDK).
  - The renderer only sends action ids; command lines are built in the desktop module.
- **Test mode:** `VF_SETUP_PATH_OVERRIDE` / `VF_SETUP_HOME_OVERRIDE` are read only by `environment-center.cjs`. They isolate PATH and HOME, skip system locations, refuse Terminal actions and show a banner.
- **Shared types and pure logic** (`src/lib/environment-readiness.ts`): states, labels, target requirements per host, progress, project platforms and run routes.
- **IPC:** `vibeforge:environment` (main.cjs, Track F block, `fromWorkspace`-guarded) and `window.vibeforgeDesktop.environment` (preload.cjs).

## Files

New:
- `desktop/environment-probes.cjs`, `desktop/environment-center.cjs` and their `.test.cjs` files
- `src/lib/environment-readiness.ts` and `.test.ts`
- `src/features/setup/{client.ts,jobs.tsx,ReadinessCard.tsx,DoctorPanel.tsx,SetupCenter.tsx,index.ts}`
- `src/app/(app)/setup/page.tsx`
- `scripts/desktop-setup-e2e.mjs`
- `docs/overview/evidence/acceptance/environment-setup/` (README, e2e-results.json, 12 screenshots)

Edited (anchored insertions): `desktop/main.cjs`, `desktop/preload.cjs`.

## Verification

- `node scripts/desktop-setup-e2e.mjs` exit 0: 8/8 real-tool journeys and 7/7 isolated-missing-tool journeys.
- `pnpm test` 227/227; Track F tests are 17 desktop + 3 lib.
- `pnpm run typecheck` clean; eslint on Track F files and main/preload: 0 errors, 0 warnings.

Real results on this Intel Mac:

| Tool | State | Details |
|---|---|---|
| Flutter | ready | 3.47.4 |
| Dart | ready | 3.13.3 |
| Android | license | 1 of 8 SDK licenses not accepted, which matches flutter doctor |
| Xcode | ready | 16.2 |
| Docker | not-running | OrbStack stopped; ready on an earlier run when it was up |
| Git | ready | 2.53.0 |
| Node | ready | 24.14.1 |
| Chrome | ready | 158 |

Details: `docs/overview/evidence/acceptance/environment-setup/README.md`.

## Proposed ledger status

- **SETUP-0001: implemented, and verified on macOS x64.** The GUI E2E plus unit tests cover every state, and missing tools were simulated with an isolated PATH/HOME. Not verified on Windows or Linux.
  - Contract acceptance item "isolated-PATH absence tests for … packages, provider" is only partly covered. The package (pub) and AI-provider readiness checks are not in this track.
- **SETUP-0002 (pub get/add/remove/update with preview): discovered, not started.**

## For the integrator

- Add a sidebar entry "Setup" → `/setup` (suggested group: System, or Work for beginners). Also consider adding `/setup` to the NocoDB banner exclusion list in `src/app/(app)/layout.tsx`, alongside `/settings`, `/docker` and so on.
- Other workbenches can replace dead-end "SDK missing" states with `import { ReadinessCard } from '@/features/setup'`, for example `<ReadinessCard capability="flutter" />` in the Flutter launcher and `<ReadinessCard capability="docker" />` when the Docker engine is offline. I did not edit those files.
- No new dependencies.

## Open items (next steps)

1. Terminal and vendor actions are real and unit-tested but were not clicked in E2E, to avoid changing the owner's system: licenses, xcode-select switch and license, brew cocoapods, Docker start, iOS runtime download, `flutter config --android-sdk`, official links.
   - Next: a disposable macOS VM or user account run.
2. Windows and Linux paths have no platform evidence: flutter via dart+snapshot, `cmd /k` scripts, `x-terminal-emulator`, Docker Desktop/Engine/Podman detection, Visual Studio and Linux toolchain handled only through doctor.
   - Next: run `desktop-setup-e2e` on those runners (desktop-native-verification workflow).
3. Readiness for pub packages (SETUP-0002), AI provider and NocoDB is not probed here.
4. Guided installation of the Flutter SDK itself (download, verify, unzip) is not automated. The UI links to the official guide and offers `brew install --cask flutter` as a copyable command.
5. FVM per-project SDKs are shown by Flutter Devices, not by Setup, which probes the global or selected SDK.
