# Design-to-Flutter rounded polygon/star evidence — Windows rerun

Date: 2026-12-20

## Scope

This slice closes the rounded polygon/star path gap in the Design Studio to Flutter Builder bridge. `cornerRadius` is now exposed for polygon and star layers, and one shared rounded-path geometry is used by the Design Studio painter, vector export, and Flutter conversion.

## Evidence

- `pnpm exec tsc --noEmit` — pass.
- `pnpm exec node --experimental-strip-types --test src/lib/flutter-builder-from-design.test.ts` — 26/26 pass.
- The new regression test `rounded polygons and stars keep their rounded vertices in the Flutter path` asserts cubic corner segments and closed paths for both a rounded star and a rounded polygon.
- Existing polygon/star, shadow, dash, rotation and border tests remain in the same run.

## Verification boundary

This is implementation and automated Flutter-path evidence. It does not claim a physical iOS device run; that remains a platform verification environment item, not an implementation blocker for this Windows-validatable slice.
