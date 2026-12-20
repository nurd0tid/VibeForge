# MediaDisplay Windows acceptance evidence

- Date: 20 December 2026
- Platform: Windows 11 x64
- Ledger row: `FF-WGT-0036`
- Scope: Flutter Builder MediaDisplay generation, preview, persistence and regeneration

## Result

Passed on the Windows host. MediaDisplay is registered as a Builder widget and supports:

- image URLs rendered by generated `Image.network` code;
- automatic image/video extension detection;
- an explicit unsupported-media state for video and unsupported types when no player is configured;
- width, height, fit, alignment, border radius and semantic label controls;
- empty-path handling without network calls or persistence;
- stable node IDs across save/reopen and no-op regeneration.

The implementation is intentionally local-only. It does not upload, persist, log or process payment/media credentials. Video playback is not silently faked: it remains an explicit placeholder until an approved Flutter video-player dependency and real-media acceptance are selected.

## Verification

- Focused Builder tests: **83/83 passed**.
- `pnpm exec tsc --noEmit`: passed.
- Targeted ESLint for the changed Builder files: passed; the repository's existing `.eslintignore` deprecation warning remains non-fatal.
- Real Flutter fixture: `flutter analyze`, Dart formatting, widget tests, and shared-preference localization rerun passed across **81 widget types, 14 routes and 4 components**.
- Full serial unit suite: **730 total, 714 passed, 0 failed, 16 skipped**.
- Production build: passed. The existing Turbopack NFT warning for `src/app/api/system/nocodb/route.ts` remains non-fatal.

## Changed implementation surface

- `src/lib/flutter-builder/model.ts`
- `src/lib/flutter-builder/dart.ts`
- `src/features/flutter-builder/LayoutPreview.tsx`
- `src/features/flutter-builder/widget-icons.tsx`
- `desktop/flutter-builder.cjs`
- `scripts/flutter-builder-verify.mjs`
- `src/lib/flutter-builder.test.ts`

The next independent Builder rows remain `FF-WGT-0062`, `FF-WGT-0063` and `FF-WGT-0070` after this slice.
