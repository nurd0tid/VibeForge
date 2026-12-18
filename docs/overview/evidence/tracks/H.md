# Track H: licensing, creator attribution and documentation hygiene

Ran on 15 December 2026, macOS Intel. Base commit `2e6ce31` with a shared dirty tree. Nothing was committed or pushed. LICENSE was not touched and nothing was relicensed.

## Files added

- `NOTICE`: creator credit, MIT reference, free official distribution, and a note that third-party copies are not official. It adds no conditions to MIT.
- `AUTHORS`
- `THIRD_PARTY_NOTICES.md` (generated)
- `scripts/license-audit.mjs`: offline walk of the dependency tree on disk. `--check` mode detects drift and unreviewed licenses.
- `scripts/docs-link-check.mjs`: checks relative links, images and `#anchors` in all Markdown files.
- `scripts/desktop-about-e2e.mjs`: real Electron GUI E2E for the About section.
- `src/features/about/`:
  - `AboutSection.tsx`
  - `about-info.ts`
  - `third-party-filter.ts`
  - `license-text.generated.ts`
  - `third-party.generated.json`
  - `third-party-texts.generated.json`
- `src/lib/about-license-audit.test.ts` (3 tests)
- `docs/legal/`:
  - `LICENSE_DECISION_MEMO.md`
  - `ASSET_PROVENANCE.md`
  - `PACKAGE_METADATA_PROPOSAL.md`
- `docs/overview/evidence/acceptance/license-audit/`: README, `license-audit.json`, logs, and 3 real screenshots.

## Files changed

- `src/app/(app)/settings/page.tsx`: one import plus `<AboutSection />` at the end, both marked "Track H".
- `INDEX.md`: rewritten as real relative links. It now lists the Revision 4 contract, the ledger (md and JSON), the correction and acceptance mandates, the archived Revision 3, evidence folders, legal docs and maintenance scripts.
- `docs/overview/roadmap.md`: banner marking it a historical plan superseded for scheduling by Revision 4.
- `docs/agent/VIBEFORGE_OVERVIEW.md`: one pointer to the Revision 4 scope. (That file was later merged into `docs/agent/HOW_VIBEFORGE_WORKS.md`.)

## Ledger rows (proposed status; the ledger file was not edited)

**LIC-0001 → implemented.**

- Done: MIT text preserved, no relicensing, memo delivered, About and NOTICE credit, and a reproducible dependency audit.
- Credit in installer metadata and README is proposed, not applied, because those files belong to the integrator.
- It becomes **verified** once the integrator applies the metadata, verifies a packaged build, and the crate licenses are confirmed.
- The About GUI itself is verified: E2E 7/7.

## Test results

| Check | Result |
|---|---|
| `pnpm test` | 189/189 |
| `pnpm run typecheck` | Clean |
| `pnpm run lint` | 0 errors; 75 warnings, none in Track H files |
| `node scripts/license-audit.mjs --check` | Exit 0 |
| `node scripts/docs-link-check.mjs` | Exit 0: 131 files, 330 links, 0 broken |
| `node scripts/desktop-about-e2e.mjs` | 7/7 journeys passed |

Earlier in the session the link check reported broken links to `acceptance/builder-finance-semantic/README.md` from `SESSION.md`, `NEXT_ACTION.md`, `FEATURE_PARITY_LEDGER.md` and `builder-finance-state/README.md`. Another agent was rewriting that README at the time. The final run found it present.

## Open items for the integrator or owner

1. **Package metadata.** Apply [PACKAGE_METADATA_PROPOSAL.md](../../../legal/PACKAGE_METADATA_PROPOSAL.md):
   - `author`, `license`, `repository` and `build.copyright` in `package.json` and `desktop/package.json`.
   - Ship LICENSE, NOTICE, AUTHORS and THIRD_PARTY_NOTICES via `extraResources`.
   - Add the README credit lines.
2. **LGPL libvips.** About 17 MB of libvips ships through `sharp`. Prefer `images.unoptimized` plus excluding `sharp` and `@img` from tracing in `next.config.ts`. Otherwise add LGPL source-offer compliance.
3. **Preload version.** `desktop/preload.cjs` exposes a hard-coded `version: '0.1.0'`, which is wrong; nothing reads it.
4. **Rust crate licenses.** With network access, run `cargo metadata --format-version 1 --manifest-path crates/visual-core/Cargo.toml` (or warm the cargo registry), then run `node scripts/license-audit.mjs`.
5. **Owner decisions.**
   - License option A, B or C (memo).
   - Confirm the brand art origin.
   - Decide storage for the restricted reference images (`acceptance/reference/*.png`, which are third-party designs and editor screenshots).
6. **Unused starter files.** `public/next.svg`, `vercel.svg`, `file.svg`, `globe.svg` and `window.svg` can be removed.
7. **Dead controls (not Track H).** The Settings > Workspace switches "Enable Terminal" and "Enable Git Integration" are uncontrolled `defaultChecked` switches with no effect. They violate the no-dead-controls rule (Section 33).
8. **Dependency changes and tests.** When dependencies change, rerun `node scripts/license-audit.mjs`. Until then the drift test in `pnpm test` fails on purpose.
9. **Possible scripts.** The integrator could add `license:audit` and `docs:links` package scripts, and a CI step for both checks.
