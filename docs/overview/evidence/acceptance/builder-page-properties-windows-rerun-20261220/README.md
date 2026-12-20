# Builder page properties evidence — Windows rerun

Date: 2026-12-20

## Scope

The page root properties now expose Page Parameters, Route Settings and Page Imports at the top of the properties inspector.

## Evidence

- `scripts/desktop-builder-finance-e2e.mjs` — the finance acceptance journey passed 8/8 Electron journeys on Windows x64.
- The journey opened all three tabs, added and removed a temporary `probe` page parameter through the real saved document, opened the generated page-import preview, and asserted the `/home` route in Route Settings.
- The same run passed `flutter analyze`, `flutter test` 47/47, and `flutter build web --release --no-web-resources-cdn`.

## Verification boundary

This is Windows GUI and Flutter web evidence. It does not claim native iOS or physical Android verification.
