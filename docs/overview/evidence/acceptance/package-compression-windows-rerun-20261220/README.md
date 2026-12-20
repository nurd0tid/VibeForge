# P0-PKG-0005 — Windows installer compression benchmark

Run: 20 December 2026, Windows 11 x64, the same staged VibeForge source tree and the same electron-builder 26.x configuration. The benchmark built two NSIS installers with only `compression` changed, installed each silently into a disposable directory, and verified `resources/app.asar` after installation.

| Setting | Installer | SHA-256 | Build | Silent install |
|---|---:|---|---:|---:|
| `store` | 162,485,939 bytes (154.96 MiB) | `007831aa7f37930e9a7df9f2030e33727263dfb5583b4efb7a25d1f872a212bd` | 111.937 s | 72.807 s |
| `maximum` | 161,497,211 bytes (154.02 MiB) | `7714884c27881b262b6e0ff4f22eb60e3ca0b74bfb277258425d83cca93a9f9d` | 100.757 s | 57.445 s |

`maximum` was 988,728 bytes smaller (0.61%) and installed 15.362 seconds faster in this run. Both packages completed silent installation and exposed the full unpacked app, including `resources/app.asar`.

Raw configuration, installer hashes and installed-file hash manifests are in [`report.json`](report.json), [`store.json`](store.json), [`maximum.json`](maximum.json), and [`source-manifest.json`](source-manifest.json). The reusable benchmark is [`scripts/desktop-package-compression-benchmark.mjs`](../../../../../scripts/desktop-package-compression-benchmark.mjs).
