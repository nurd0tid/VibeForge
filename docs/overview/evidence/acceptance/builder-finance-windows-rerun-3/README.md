# ACC-0002 — finance app generated in Flutter Builder (Windows 11 x64)

Run: 19 December 2026, Electron development app and a disposable Flutter project. The ACC-0001 design was imported through **Pages → Add pages from Design Studio**, then the app was edited through the Builder UI, generated, and exercised by Flutter's real SDK.

Command:

```text
node scripts/desktop-builder-finance-e2e.mjs "docs/overview/evidence/acceptance/design-finance-windows-rerun/Finance App.vfdesign.json" docs/overview/evidence/acceptance/builder-finance-windows-rerun-3
```

Result: **7/7 GUI journeys passed**. The generated project passed `flutter analyze` with no issues, `flutter test` with **47/47 tests**, and `flutter build web --release --no-web-resources-cdn`. Evidence includes the conversion report, Flutter command log, screenshots and the generated project location outside the repository.

The acceptance script's Windows rerun also corrected two stale widget-name selectors: the bottom navigation widget is `ChartItem`; the drawn `ChartLine` belongs to the Live Chart page. Formal verification remains open until all required platforms and reopen/edit/regenerate gates are complete.
