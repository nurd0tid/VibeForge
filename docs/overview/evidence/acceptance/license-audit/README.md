# LIC-0001: license audit, attribution and About section

Track H ran this on 15 December 2026. Environment:

- macOS Intel (darwin x64), Electron 45.7.0
- Dev server at `127.0.0.1:3456`
- Base commit `2e6ce31` on `main`, with a dirty working tree shared by parallel agents

## What ran

| Command | Result |
|---|---|
| `node scripts/license-audit.mjs` | Exit 0. Wrote the notices and the [license-audit.json](license-audit.json) report. |
| `node scripts/license-audit.mjs --check` | Exit 0 ([license-audit-check.log](license-audit-check.log)). The generated files are current, and no license is unreviewed strong copyleft or unknown. The Rust crates are recorded as unverified offline. |
| `node scripts/desktop-about-e2e.mjs docs/overview/evidence/acceptance/license-audit/screenshots` | Exit 0, 7/7 journeys passed in the real Electron window with real mouse and keyboard input ([about-e2e.log](about-e2e.log)) |
| `node scripts/docs-link-check.mjs` | See [docs-link-check.log](docs-link-check.log). Links in Track H files resolve. Any remaining entries belong to files other agents are writing. |
| `pnpm test` | 189/189 pass, including `src/lib/about-license-audit.test.ts` (3 tests) |
| `pnpm run typecheck` | Clean |
| `pnpm run lint` | 0 errors. The 75 warnings are all outside Track H files; Track H files have none. |

## Findings

- **LICENSE:** standard MIT text, `Copyright (c) 2026 nurd0tid`. Not modified.
- **Creator credit:** the repository itself only says `nurd0tid` (LICENSE, `package.json` author, all 50 Git commits). The full name "Muhamad Nur" comes from the owner's contract (Sections 1 and 38). Credit is written as **Muhamad Nur (nurd0tid)**.
- **npm production tree:** 580 packages.
  - 577 are permissive.
  - 3 are weak copyleft: Geist and Inter fonts (OFL-1.1), and `@img/sharp-libvips-darwin-x64` (LGPL-3.0-or-later).
  - No GPL or AGPL, and 0 unresolved packages.
  - 9 packages ship no license file; their metadata declares MIT or ISC.
- **Shipped LGPL binary:** libvips is about 17 MB in `desktop/server/node_modules/@img`. See [ASSET_PROVENANCE.md](../../../../legal/ASSET_PROVENANCE.md) and the proposed fix in [PACKAGE_METADATA_PROPOSAL.md](../../../../legal/PACKAGE_METADATA_PROPOSAL.md).
- **Rust visual core:** 11 third-party crates. Their licenses cannot be verified offline because there is no cargo and no registry cache on this machine.
- **Scope of the list:** it is a superset of what ships. Next standalone tracing ships fewer server packages, and client libraries are bundled into JS chunks.
- **Assets:** see [ASSET_PROVENANCE.md](../../../../legal/ASSET_PROVENANCE.md). Items still open:
  - Brand art origin needs owner confirmation.
  - The reference images in `../reference/` (an unknown-author finance design and screenshots of Figma and FlutterFlow) are restricted to internal comparison.
  - Five starter SVGs in `public/` are unused.

## About section (Settings > About)

[`src/features/about/AboutSection.tsx`](../../../../../src/features/about/AboutSection.tsx) shows:

- Product name, and the version from `package.json`.
- "Muhamad Nur (nurd0tid)".
- MIT License, with **View license**. This dialog shows the generated copy of `/LICENSE`; a unit test checks that it is byte-identical.
- **Third-party notices.** This dialog loads lazily and lists all 580 packages. It has a filter, a count, an empty state, and an error state with retry. Each row expands to the package's own license text.
- The official repository link, which the Electron main process opens in the external browser.
- The note on the free official distribution.

Screenshots taken from the real app:

- [about-card.png](screenshots/about-card.png)
- [about-license-dialog.png](screenshots/about-license-dialog.png)
- [about-third-party-geist.png](screenshots/about-third-party-geist.png)

Bundle cost: the notices are loaded only when the dialog opens, as two lazy chunks. They are about 93 KB and 464 KB raw (about 10 KB and 64 KB gzipped).

## Known limits

- The repository link is checked by its `href` and `target` and by the existing `setWindowOpenHandler` → `shell.openExternal` path. The E2E does not click it, because that would open the user's real browser.
- Crate licenses still need `cargo metadata` with network access. After that, rerun the script.
- The About screenshots come from the dev server, not a packaged build.
