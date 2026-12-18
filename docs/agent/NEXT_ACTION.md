# NEXT_ACTION.md — Current implementation state

The single current state record until final acceptance. Requirements come from the [Revision 4 contract](../overview/VIBEFORGE_MASTER_CONTRACT_V4.md). Row status is in the [ledger JSON](../overview/FEATURE_PARITY_LEDGER.json). [SESSION.md](SESSION.md) is history only.

## Working mode (owner, 19 December 2026)

This section overrides the continuous-execution rules in other documents.

- Work alternates between two computers and two agents: Claude Code on an Intel Mac and Codex on a Windows PC. Only one of them works at a time. The owner pulls before a session and pushes after it.
- Save usage: one agent, no parallel agents, one slice at a time. Do not read the whole contract; read the rows and files the slice needs.
- Finish, test and record one slice before starting the next. Never leave a half-done slice when a usage limit is near.
- Agents never commit, push, tag, release or rewrite history. They leave tested changes in the working tree and suggest a commit message; the owner commits and pushes.
- The repository is public, so nothing private may be written into it: no keys, personal data, device serials or private paths. Plans, evidence and reference images are cleaned up after final acceptance.

## State, 19 December 2026

Ledger `2026-12-19.123`: 651 rows: 573 implemented, 26 in progress, 27 discovered, 18 unknown, 7 deferred by the owner. Nothing is marked verified: the evidence is from one Intel Mac (macOS 15.8).

| Check on macOS | Result |
|---|---|
| Typecheck | clean |
| `pnpm test` | 725/725 |
| GUI scripts run on the final code | side effects 20/20, existing Flutter project 6/6, file links 8/8, offline (packaged) 11/11 |
| GUI scripts run just before the last panel fix | `.fig` to Builder 3/3, typed values 3/3, Builder delivery 5/5, design review 6/6 |
| POCO M3 phone, same earlier build | run, hot reload, hot restart, stop 5/5; closing VibeForge during a run 3/3 |
| Installer | 144.9 MB DMG, unsigned |

Known loose ends:

- One of six side-effects runs lost the Play Task click on `/tasks`. One of five unit test runs reported one unnamed failure. Neither came back; the causes are unknown.
- Starting an Android emulator from Devices & SDK is unproven. Unplugging a phone during a run is untested.
- The API call dialog was not checked at other window sizes or in the light theme.
- Builder projects made before `.vibeforge/created-by-builder` existed get no offline Roboto font.

## Next work on the Windows PC, in this order

1. **Baseline (no product changes).** Install, typecheck, `pnpm test`, `pnpm visual:build`, `pnpm build`, `pnpm desktop`. Record every failure before fixing any.
2. **Make the checks run on Windows.** Nothing here has ever run on Windows. Likely causes: `spawn('pnpm')` without a shell in `scripts/e2e-server.mjs`, `Path` versus `PATH`, symlinks that need Developer Mode, `/dev/null` and `/bin/ps` in scripts, `:` as path separator, process trees that `SIGTERM` does not end. Fix the product when the product is wrong; skip a test on Windows only when it checks something macOS-only, and say so.
3. **GUI scripts on Windows:** workspace regression, offline, side effects, file links, then Design Studio and Flutter Builder.
4. **Windows package:** NSIS installer as in `.github/workflows/release.yml` with `--publish never`: install to a test folder, start, terminal (ConPTY), Git, database drivers, uninstall. Rows P0-PKG-0007, P0-PKG-0003, P0-REG-0001, P0-BASE-0002/0004, P0-SEC-0002 (Windows credential storage).
5. **Flutter on Windows:** SDK and device detection, Windows desktop and web runs, hot reload, Android emulator start (FL-DEV-0005), a real phone when the owner connects one (FL-DEV-0006, FF-RUN-0001).
6. **Docker Desktop and WSL 2** (DK-CTX-0003) and the agent scenario on real Docker (AGENT-WB-0002), only after the owner says Docker may be used.
7. **Remaining Builder rows:** FF-WGT-0027, 0036, 0062, 0063, 0070, 0071, 0072, FF-WGT-0005, FF-APP-0004, 0007, 0010, FF-CODE-0006, FF-SHELL-0009, 0026, FF-IMPORT-0004, D2C-0004, 0005, XWB-0007.
8. **Other open rows:** UI-AUD-0001, P0-A11Y-0001 (screen reader), CORE-REN-0001/0002, CORE-LYT-0001, FIG-IMP-0014, ACC-0001/0002, P0-PKG-0005/0006/0009, XWB-0011.

macOS-only work stays for the Mac: iOS simulator (FL-DEV-0007), Apple Silicon (P0-PKG-0002), first start after a reboot.

After all rows: README with the two showcases, public documentation, repository cleanup, final installers, one final report.

## Owner decisions

- Deferred to a later version, not removed: FF-WGT-0059/0060/0061 (Google Maps), FF-APP-0008 (push), FL-DEV-0008 (physical iPhone), FL-RUN-0002, FL-RUN-0010.
- Still to ask, do not start: real-time collaboration in Design Studio (FD-COLLAB-0004/0005/0006/0010), other Figma products and Figma AI (FD-EXT-0003/0004), plugins (FD-EXT-0001), `.fig` export (FIG-IMP-0012), Figma API (FIG-IMP-0013), more databases (DB-0010), Docker VM and Kubernetes management (DK-CTX-0006), API-0015, Builder collaboration (FF-COLLAB-0001).
- Unknown rows that need reference research first: FF-SHELL-0012, FF-SHELL-0013, FF-PROP-0021, FF-ACT-0016, FF-ACT-0019, FF-APP-0011, FF-CODE-0009, FL-RUN-0011.
- The MIT license and the credit to Muhamad Nur / nurd0tid stay.

## Blockers

- No live database server and no authorized AI provider credentials: local stand-ins only.
- No Linux or Apple Silicon machine.

## Test isolation

- GUI tests run only against `node scripts/e2e-server.mjs <temporary data folder>` (port 3456). It blanks NocoDB and keeps provider, connection, MCP and settings files in that folder. `scripts/electron-cdp.mjs` refuses any other server.
- Tests never use the OS credential store, an SSH agent, or the owner's Docker, SSH or Git configuration, containers, databases or VPS.
- Packaging needs Rust (`cargo`). Run one GUI script at a time.

## Recording results

Set a row to `implemented` only with a passing test, name the platform in `platformEvidence` (for example `Windows 11 x64`), and keep macOS evidence. Apply changes with `node scripts/ledger-patch.mjs <patch.json>` (`{ "revision": "...", "rows": { "ID": { ... } } }`; the patch file stays outside the repository).

## Session log (newest first, at most ten lines each)

- **19 Dec 2026, Claude Code, Mac:** phone run and stop, build-failure message, VibeForge stops apps it started when it closes, hand-written files untouched by generation, panel choice kept after a project opens. Next: Windows step 1.
