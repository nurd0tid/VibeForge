# CORE-LYT-0001 — layout semantics in the Builder import report (Windows rerun)

Run: 20 December 2026, Windows 11 x64, isolated Electron development server, real Flutter SDK.

The finance Design Studio document was imported through **Flutter Builder → Pages → Add pages from Design Studio**. The real GUI opened the conversion report after adding Home, Live Chart and Deposit. The report is persisted in [`conversion-report.txt`](conversion-report.txt) and the visible report is captured in [`finance-builder-02-conversion-report.png`](screenshots/finance-builder-02-conversion-report.png).

The report names the cases where Design Studio's absolute/constraint layout and Flutter's constrained layout differ, including a sideways-scrolling row, padding/overflow mapping, and the chosen editable-widget mapping. The design document remains unchanged; the generated Builder document stays editable.

Evidence from the same run:

- 8/8 Electron journeys passed on Windows x64.
- `flutter analyze`: no issues found.
- `flutter test`: 47 tests passed.
- `flutter build web --release --no-web-resources-cdn`: passed.
- The Builder report was read from the live `[aria-label="Conversion report"]` element before the journey continued.

This closes the former blocker that claimed the Builder report did not show layout notes. Native screen-reader verification and other platform runs remain separate ledger gates.
