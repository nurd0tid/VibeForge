# Versioned library import Windows acceptance evidence

- Date: 20 December 2026
- Platform: Windows 11 x64 development host
- Ledger row: `FF-SHELL-0009`
- Reference: [FlutterFlow Project Libraries documentation](https://docs.flutterflow.io/resources/projects/libraries)

## Result

The Flutter Builder now accepts a self-contained, versioned local library package, imports a standalone component by stable library/component reference, pins the dependency in the project document, and places an instance in the requested parent. Imported widget IDs are namespaced, nested component/slot dependencies are rejected, and an installed version conflict is rejected instead of silently replacing the dependency.

## Verification

- `src/lib/flutter-builder-libraries.test.ts`: **2/2 passed**. The positive test imports a pinned component and verifies the dependency manifest, stable reference, namespaced root and placed instance. Rejection coverage verifies missing components, version conflicts and nested component dependencies.
- Existing Flutter Builder focused suite plus GenUI and library tests: **90/90 passed**.
- TypeScript typecheck: passed (`pnpm run typecheck`).
- No private paths, credentials, device identifiers or binary fixtures were added to the repository.

## Scope boundary

This slice implements the deterministic local package/import contract and version pinning. A remote library registry, network authentication and a visual Project Dependencies UI are separate integration surfaces; they are not claimed by this evidence.
