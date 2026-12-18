# Flutter Devices verification on Intel macOS

Measured December 13, 2026 on macOS 15.8.3, Intel x64. The Flutter Devices workbench uses the SDK already installed on the computer and the existing VibeForge Desktop IPC boundary.

| Test | Result |
| --- | --- |
| Installed SDK and runtime | Flutter 3.47.4 stable, Dart 3.13.3. VibeForge resolved the installed SDK and recorded its provenance. |
| Connected Flutter inventory | Real machine output reported supported macOS and Chrome targets. |
| Android AVD inventory | The real Flutter daemon returned one configured AVD. Flutter Doctor identified Android SDK 36.0.0 and reported incomplete Android licenses. |
| iOS Simulator inventory | Xcode 16.2 and the iOS 18.3 runtime exposed 11 available simulator entries in the normal device set. They were shut down. |
| Project SDK selection | A temporary profile retained the selected SDK across a new service instance. Reset removed only the project-specific entry. A project-controlled FVM directory never reached child process creation. |
| Exact emulator target selection | Tests exercised platform-specific inventory selection and readiness. Android polling matched the selected AVD ID. Xcode commands carried an exact simulator UUID. |
| Diagnostics | Real Flutter Doctor output returned with its exit status, including actionable toolchain issues. |

The workbench uses `flutter --version --machine`, `flutter devices --machine`, and `flutter doctor -v`. The installed CLI rejected machine output for `flutter emulators`, so Android AVD inventory and launch use the documented Flutter daemon protocol. The macOS adapter uses Xcode's `simctl` to work with individual iOS Simulator devices. [Flutter CLI](https://docs.flutter.dev/reference/flutter-cli) · [Flutter daemon protocol](https://github.com/flutter/flutter/blob/master/packages/flutter_tools/doc/daemon.md)

`node --test desktop/flutter-devices.test.cjs` passed five tests. Targeted ESLint and `pnpm run typecheck` passed. Native Android startup, attached-device runs, simulator app execution, and Windows and Apple Silicon checks remain open.
