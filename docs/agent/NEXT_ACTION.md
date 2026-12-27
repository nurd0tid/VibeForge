# NEXT_ACTION.md — Current implementation state

The single current state record until final acceptance. Requirements come from the [Revision 4 contract](../overview/VIBEFORGE_MASTER_CONTRACT_V4.md). Row status is in the [ledger JSON](../overview/FEATURE_PARITY_LEDGER.json). [SESSION.md](SESSION.md) is history only.

### Figma-to-code fidelity payload — 26 December 2026

`design_inspect_frame` now passes the imported frame and layer nodes with their exact geometry and available Figma visual properties instead of rounded summaries. The Design Studio agent guidance applies the same specification to HTML/CSS and React, keeps embedded image identity mapped to exported files, and requires an actual rendered comparison before claiming fidelity. Focused design/prompt tests (28/28), typecheck, focused ESLint and `git diff --check` pass. The built-in browser tool currently opens previews but returns no rendered screenshot/layout evidence to the agent; therefore a source-level pass does not establish 1:1 visual fidelity. Follow-up acceptance needs a real preview comparison path and a fresh user-driven design-to-code E2E.

## Owner workspace parity program — 26 December 2026

### Agent reliability audit and release candidate 0.1.30

The active chat path keeps the user's actual prompts and complete shared AgentDock wire history across workbench transitions. Generated transition text is internal context, not a replacement user message. Attachments are restored from local IndexedDB before provider requests. Tool descriptions, messages, and results are not shortened by the application in the normal interactive agent path; provider validation errors are surfaced as provider errors. The 600-character assertion on the workbench navigation description was removed because it encoded an application-side guess about provider schemas. Configured unattended task-run budgets remain separate from interactive chat.

The audit fixed provider-specific approval persistence during handoff, preserved user prompts when protected context is withheld, delayed destination-specific tool use until that workbench registers, and exposed Flutter project creation on the Builder landing screen. The isolated Electron AgentDock E2E passed 23 journeys, including cross-workbench continuations and a single natural-language request across Design, Flutter, API, and Workspace. The multimodal E2E passed 8 journeys. Full `pnpm test`: 794 total, 778 passed, 0 failed, 16 skipped. `pnpm run typecheck` passed; `pnpm run lint` passed with 7 warnings, including an existing React effect warning in AgentDock. Live-provider acceptance and cross-platform packaged installers still depend on GitHub Actions and are not claimed as locally verified. Package versions are 0.1.30.

Follow the sequential reference → reproduction/PRD → implementation → QA → evidence gates in [WORKSPACE_PARITY_PROGRAM.md](WORKSPACE_PARITY_PROGRAM.md). This does not override the one-agent, one-slice working mode below. Source removes the misleading centered Workspace label, exposes provider model inventory, loads bundled OFL fonts in VibeForge, scans Design Studio pages, and edits frame titles from canvas labels. Latest corrections: pasted file URLs stay direct; Electron's isolated browser allows local files and waits for `dom-ready` before navigation; agent browser tool accepts explicit `file:///` URLs, attached-project paths and HTTP(S) URLs, and distinguishes static files from server apps; layout-grid visibility persists; layer selection reveals/scrolls its tree row; canvas screenshots are not attached automatically; legacy implicit `design-canvas.jpg` attachments are purged; Design Studio can send consented embedded Figma image assets to vision-capable models in batches; `Ctrl+Shift+O` toggles and persists an outline-only canvas view; session names summarize the first prompt; cross-workbench transitions continue the shared conversation without adding generated handoff notes as user messages. Actual user messages tagged with handoff metadata remain in provider history; generated handoff context is separate and non-authoritative. Workspace hydration preserves the populated shared AgentDock session instead of replacing it with a stale legacy transcript. Agent attachment payloads are persisted in local IndexedDB and restored before provider calls; localStorage stores only chat metadata. The agent correction removes repeated-read refusal and immediate no-progress answer-only fallback, preserves shared context and response language, and no longer inserts a fake `(no reply)` transcript entry for tool-only turns; an empty final provider response is reported as an error. Workspace now has an exact-snippet edit tool for existing files, with ambiguity/staleness checks, formatting, compare-before-save, and a reviewable diff. Agent tool descriptions and conversation messages are passed to providers without application-side length truncation; provider request errors are surfaced. Workspace previews images in either editor group, lets tabs move between split groups, and closes a file from the group where it is open. Binary files are not decoded as source text. Verification for the 26 Dec agent slice: full `pnpm test` passed 783 total (767 passed, 0 failed, 16 skipped); latest focused agent history/prompt/turn tests 24/24; `pnpm run typecheck` and focused ESLint passed; `pnpm build` generated 77/77 pages with the existing `next.config.ts` NFT warning. Full GUI and live-provider acceptance remain open; do not claim pixel fidelity without browser comparison. Electron main-process policy changes require restarting the development desktop process; renderer changes hot reload.

## Latest Windows GUI acceptance slice — 25 December 2026

- Design Studio `.fig` import and agent inspection were run against the real Desktop app. The imported fixture loaded successfully and the agent used Design Studio read tools to summarize the imported pages/layers with clean Markdown formatting and Copy controls.
- Shared AgentDock session management now has scrollable/draggable tabs, close-with-history, rename, reopen and delete semantics. Explicit session titles are preserved across the AgentDock/Workspace bridge. Capability verification dialogs have a higher overlay layer than provider popovers.
- The Design-to-Workspace handoff now reports an actionable open-project status when Workspace has no active folder; it no longer leaves an unconsumed `agentPrompt` silently in the URL. The packaged clipboard bridge accepts text-only automation/preload environments without calling an unavailable image API.
- Gates are green: `pnpm test` 742 total (726 passed, 0 failed, 16 skipped), typecheck passed, lint 0 errors/5 existing warnings, and production build 75/75 pages. The real GUI run confirmed that file-generation handoff must have an active project folder; no files were written to an unspecified project.

## Working mode (owner, 19 December 2026)

This section overrides the continuous-execution rules in other documents.

- Work alternates between two computers and two agents: Claude Code on an Intel Mac and Codex on a Windows PC. Only one of them works at a time. The owner pulls before a session and pushes after it.
- Save usage: one agent, no parallel agents, one slice at a time. Do not read the whole contract; read the rows and files the slice needs.
- Finish, test and record one slice before starting the next. Never leave a half-done slice when a usage limit is near.
- Agents never commit, push, tag, release or rewrite history. They leave tested changes in the working tree and suggest a commit message; the owner commits and pushes.
- The repository is public, so nothing private may be written into it: no keys, personal data, device serials or private paths. Plans, evidence and reference images are cleaned up after final acceptance.

## State, 19 December 2026 — Windows continuation (verified after restart)

### Current owner acceptance slice

For the next AI capability test, keep the workflow deliberately narrow: ask the agent to use the Design Studio/Figma tools to create a concrete layout, then verify the tool calls and the resulting nodes, properties and canvas output. Do not combine this first tool-use test with Flutter generation, API Workbench, Docker, emulator or deployment work; those are separate acceptance slices after Figma layout creation is proven.

Ledger `2026-12-20.149`: 651 rows: 596 implemented, 20 in progress, 10 discovered, 18 unknown, 7 deferred by the owner. No row is marked verified. The macOS results below are from one Intel Mac (macOS 15.8); the new Windows evidence is recorded below.

| Check on macOS | Result |
|---|---|
| Typecheck | clean |
| `pnpm test` | 737 total: 721 passed, 0 failed, 16 skipped, with serial execution for deterministic Windows fixture isolation. |
| GUI scripts run on the final code | side effects 20/20, existing Flutter project 6/6, file links 8/8, offline (packaged) 11/11 |
| GUI scripts run just before the last panel fix | `.fig` to Builder 3/3, typed values 3/3, Builder delivery 5/5, design review 6/6 |
| POCO M3 phone, same earlier build | run, hot reload, hot restart, stop 5/5; closing VibeForge during a run 3/3 |
| Installer | 144.9 MB DMG, unsigned |

| Check on Windows 11 Pro x64 (build 26300) | Baseline at `6cac3f4` and subsequent checks |
|---|---|
| Prerequisites | Git 2.49.0.windows.1, Rust/Cargo 1.90.0 (MSVC x64), VS 2022 C++ compiler 19.44 present. Default Node/pnpm are 22.16.0/11.9.0. Used the installed Codex Node 24.24.0 and temporary pnpm 10.33.4. |
| Frozen install | Passed in a temporary clone with a private pnpm store. Existing policy ignored build scripts for cpu-features, electron-winstaller and ssh2. |
| Typecheck and app build | Both initially failed (24 typecheck errors across seven acceptance scripts with absolute Mac checkout imports). Both passed after the scripts switched to relative paths. Bottom bar generation passed 3/3 source checks with fresh output. |
| Unit tests | `pnpm test -- --test-concurrency=1` passed: 732 total, 716 passed, 0 failed, 16 skipped, with serial execution for deterministic Windows fixture isolation. |
| Visual core | Initially failed to link: the x64 VS developer shell reported LNK1181 for kernel32.lib. After the owner approved the SDK and its license, Visual Studio Installer registered Windows SDK 26100. `pnpm visual:build` passed in the x64 developer shell and produced the release executable. |
| Desktop | Isolated server reports isolated/no NocoDB. API Workbench passed 26 main + 2 restart journeys; Flutter Builder passed 38; Design Studio base passed 26; `.fig` import passed 12; Agent dock passed 12; shell 6, setup 15, offline 11, side-effects 20, file-links 8, workspace regression 19, and finance design 7. NSIS installer install/launch/uninstall smoke passed. |
| Build and lint | `pnpm run typecheck`, `pnpm visual:build`, and `pnpm build` passed. High-memory ESLint completed with 0 errors and 10 warnings; the release heap guard avoids the prior Node OOM. Production build retains the existing Turbopack NFT warning for `src/app/api/mcp/route.ts`. |
| Flutter doctor | Clean on Windows: Flutter 3.41.9, Android SDK 36, emulator 37.3.10, Java 21, Chrome, Visual Studio Build Tools 17.14.47, Windows SDK 26100; all Android licenses accepted. |
| Android GUI | Temporary Windows AVD boot/start journey passed 2/2. Full device journey passed 5/5: discovery, persistence, run/debug, hot reload, and stop. |
| SSH GUI | Windows OpenSSH fixture is installed and the final SSH E2E passed 16/16, including agent, PTY, monitoring, process signal, SFTP, port forwarding, database-over-SSH, host-key rotation and profile removal. |
| Docker/WSL | After restart, Docker Desktop Linux engine and WSL-backed remote Docker validation passed: readiness, Workbench, Compose/database/browser and SSH tunnel journeys all passed. |
| Accessibility and finance acceptance | Windows automated accessibility audit passed 16 routes with 0 name/focus/dialog issues. ACC-0001 finance Design Studio rerun passed 7/7; ACC-0002 conversion passed 7/7 with `flutter analyze` clean, 47/47 tests and a release web build; ACC-0002A manual Builder passed 12/12 with 54/54 tests and a portable-copy check. |
| Figma and API acceptance | Windows `.fig` import passed 12/12; `.fig` to Builder passed 3/3 with generated Flutter responsive checks; standalone API Workbench passed 26 journeys plus 2 restart journeys, including GraphQL/WebSocket fixtures and encrypted-secret checks. |
| Agent adapter | Windows universal agent E2E passed 12/12 through Design, Builder, API and Docker paths, including Ask/Plan/approval, destructive guard, guarded undo and Stop. |
| Unattended agent task runner | Windows packaged Electron E2E passed 18/18 after rehydrating the selected project after restart and making the owned-command fixture Windows-portable. |
| Windows packaged runtime benchmark | One fresh-profile run: workspace HTTP 5,727 ms, renderer request 6,032 ms, 5 processes, settled RSS proxy 908.1 MB, CPU about 0.009%. Installer 121,694,963 bytes. |
| Windows Builder/design follow-up rerun | Backend 6/6 (online Flutter package install plus real SQLite native asset), widget tree 5/5, typed values 3/3, widgets 12/12 and Design styles 8/8. The Windows-only fixes cover stale fixture generation, path separators, custom-type render timing, dialog sub-pixel geometry and the header save-status selector. |
| Windows menu/storage/lifecycle/deployment follow-up | Menu views 5/5, Data Storage 10/10, lifecycle 1/1 across 20 cycles, and Deployment 10/10. Fixes cover Windows tree separators, PowerShell UTF-8 markers, project hydration, DOM-click races, migration fixture state, SFTP stream uploads, symlink replacement fallback, and Flutter `.bat` discovery. |
| Physical Android inventory | Flutter doctor clean and adb installed, but `adb devices` was empty; no physical phone was connected or authorized. |
| Screen reader follow-up | Automated accessibility remains 16 routes with zero issues. Narrator had no targetable window and Inspect.exe was blocked by Windows integrity level, so real screen-reader acceptance remains open. |

Known loose ends:

- The former Windows unit failures are resolved. Windows-specific fixes cover Git line-ending isolation, Git Bash command transport, SSH metrics/processes, drive-qualified remote paths, SFTP cancellation cleanup, Docker process termination and Windows path normalization. The full serial suite is green.
- Explicit environment skips remain: the Flutter tester reports `Reloaded 0 libraries` on Windows, so the real Android device E2E is the reload evidence; remote POSIX search is not run against the Windows OpenSSH fixture; native Windows named-pipe Docker unit fixtures are covered by the WSL-backed real Docker E2E; Unix-domain-socket and OpenSSL-only database checks remain platform-limited.
- The production build retains the existing Turbopack NFT warning for `src/app/api/mcp/route.ts`; ESLint has 0 errors and 5 remaining React dependency/effect warnings.
- Additional GUI follow-up failures remain only in the separately listed debug-session work and a few stale Builder/design assertions. Lifecycle, menu, storage and deployment now pass on Windows as recorded above; the previously failing Builder backend/tree/types/widgets and Design styles suites also pass.
- The multimodal agent capability-details selector was corrected and its Windows rerun passes 8/8. The core universal agent suite remains 12/12.

- Windows exhaustive follow-up: overlap audit passed 108/108 route configurations with 0 findings; work-consistency 8/8; side-effects 20/20; package manager 6/6; database GUI passed TCP/MySQL/SSH journeys with the Unix-socket journey explicitly skipped because Node cannot bind that socket on Windows; deployment unit coverage passed 6/6 via WSL. The packaged task-runner check now passes 18/18. Menu 5/5, storage 10/10, lifecycle 1/1 and deployment 10/10 now pass; several stale Builder/design assertions remain open.
- The ledger advanced to 590 implemented after the Windows acceptance evidence crossed the implemented threshold for ACC-0001, ACC-0002, D2C-0004, D2C-0005, FF-APP-0004, FF-APP-0010, FF-IMPORT-0004, FF-SHELL-0026, FF-WGT-0005, FF-WGT-0027, FF-WGT-0036, FF-APP-0007, FF-WGT-0062, FF-WGT-0063, FF-WGT-0070, FF-WGT-0071 and FF-WGT-0072. Formal `verified` remains 0 because the contract still requires applicable platform/native, measured visual and/or reopen-regenerate gates for those parent scenarios.

- One of six side-effects runs lost the Play Task click on `/tasks`. One of five unit test runs reported one unnamed failure. Neither came back; the causes are unknown.
- A physical Android phone is still untested because none was connected during this session; the Windows emulator acceptance is complete, but the physical-device row remains open.
- A real Narrator pass is still blocked by host UI exposure/integrity: Narrator launched without a targetable window and SDK Inspect.exe could not expose the tree to the automation helper. This is an environment blocker, not an accessibility pass.
- The Windows runtime benchmark is now recorded, but its 908.1 MB settled RSS proxy exceeds the 300 MB target. The existing performance budget has no owner-approved Windows baseline, so the baseline was intentionally not invented.
- The API call dialog was not checked at other window sizes or in the light theme.
- Builder projects made before `.vibeforge/created-by-builder` existed get no offline Roboto font.

## Next work on the Windows PC, in this order

1. **Baseline.** Complete. Install, typecheck, serial unit suite, visual core, production build, isolated server and the Windows GUI acceptance slices all pass as recorded above.
2. **Make the checks run on Windows.** Complete for the available Windows fixtures. Remaining skips are explicitly platform/environment constrained and have real-device/WSL coverage where available.
3. **GUI scripts on Windows:** workspace regression, offline, side effects, file links, then Design Studio and Flutter Builder.
4. **Windows package:** NSIS installer as in `.github/workflows/release.yml` with `--publish never`: install to a test folder, start, terminal (ConPTY), Git, database drivers, uninstall. Rows P0-PKG-0007, P0-PKG-0003, P0-REG-0001, P0-BASE-0002/0004, P0-SEC-0002 (Windows credential storage).
5. **Flutter on Windows:** SDK and device detection, Windows desktop and web runs, hot reload, Android emulator start (FL-DEV-0005), then a real phone when the owner connects one (FL-DEV-0006, FF-RUN-0001). The current host has no authorized physical device.
6. **Docker Desktop and WSL 2** (DK-CTX-0003) and the agent scenario on real Docker (AGENT-WB-0002). Windows Docker permission was granted and the disposable agent scenario, direct UI edit, and agent retest have now passed; only non-Windows platform gates remain.
7. **Remaining Builder rows:** none currently gated on implementation; FF-CODE-0006 now has Android emulator evidence, while iOS remains macOS-only.
8. **Other open rows:** UI-AUD-0001, P0-A11Y-0001 (screen reader), CORE-REN-0001/0002, FIG-IMP-0014, formal ACC-0001/0002 verification gates, P0-PKG-0006/0009, XWB-0011.

macOS-only work stays for the Mac: iOS simulator (FL-DEV-0007), Apple Silicon (P0-PKG-0002), first start after a reboot.

After all rows: README with the two showcases, public documentation, repository cleanup, final installers, one final report.

## Owner decisions

- Deferred to a later version, not removed: FF-WGT-0059/0060/0061 (Google Maps), FF-APP-0008 (push), FL-DEV-0008 (physical iPhone), FL-RUN-0002, FL-RUN-0010.
- Still to ask, do not start: real-time collaboration in Design Studio (FD-COLLAB-0004/0005/0006/0010), other Figma products and Figma AI (FD-EXT-0003/0004), plugins (FD-EXT-0001), `.fig` export (FIG-IMP-0012), Figma API (FIG-IMP-0013), more databases (DB-0010), Docker VM and Kubernetes management (DK-CTX-0006), API-0015, Builder collaboration (FF-COLLAB-0001).
- Unknown rows that need reference research first: FF-SHELL-0012, FF-SHELL-0013, FF-PROP-0021, FF-ACT-0016, FF-ACT-0019, FF-APP-0011, FF-CODE-0009, FL-RUN-0011.
- The MIT license and the credit to Muhamad Nur / nurd0tid stay.

Owner-deferred scope is intentionally unchanged: Google Maps widgets, push notifications, physical iPhone support and the two deferred Flutter run features require an owner release decision or unavailable hardware. The separate “still to ask” rows (Figma collaboration/API/export/plugins, more databases, Docker VM/Kubernetes, API-0015 and Builder collaboration) require scope, credentials or third-party authorization. They are not failed tests and were not started.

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

- **20 Dec 2026, Codex, Windows:** Closed the Android side of FF-CODE-0006. A disposable Flutter fixture generated the Builder MethodChannel action, added a project-owned Kotlin handler, passed `flutter analyze`, built and installed on the Pixel 9 emulator, and returned `native-ok` after tapping the generated button; the result was verified from the Android UI hierarchy. iOS remains a macOS-only check. Updated the existing evidence and ledger; no commit made.

- **20 Dec 2026, Codex, Windows:** Cleaned five trivial lint warnings (unused catch binding/imports/variables) without changing behavior. Typecheck passed and ESLint now reports 0 errors and 5 remaining React effect/dependency warnings; no commit made.

- **20 Dec 2026, Codex, Windows:** Advanced P0-PKG-0003. The installed package initially failed because `postgres-array` was missing from the staged `pg` graph; `desktop/stage-server.cjs` now plants `pg` and its dependencies recursively. Rebuilt both Windows NSIS compression variants and ran the installed package driver smoke: `mysql2/promise`, `sql-escaper`, and `pg` resolved inside `resources/server`, and MySQL/PostgreSQL fixture queries passed. Dependency/version/license manifests remain open; no commit made.

- **20 Dec 2026, Codex, Windows:** Implemented P0-PKG-0005. Built the same staged app as NSIS installers with `store` and `maximum` compression, persisted raw configs and SHA-256 manifests, silently installed both, and verified `resources/app.asar`. `store`: 154.96 MiB/72.807 s; `maximum`: 154.02 MiB/57.445 s. Added Windows evidence; no commit made.

- **20 Dec 2026, Codex, Windows:** Closed CORE-LYT-0001. The real Builder import GUI displayed distinct Design Studio/Flutter layout notes in its Conversion report; 8/8 Electron journeys passed, `flutter analyze` was clean, 47 Flutter tests passed and the release web build passed. Added `layout-semantics-report-windows-rerun-20261220` evidence. The renderer benchmark now also records Windows p95/bridge evidence for CORE-REN-0002, while its separate Rust-renderer dependency and measured software outliers remain open; no commit made.

- **20 Dec 2026, Codex, Windows:** Final regression after the new slices passed `pnpm test -- --test-concurrency=1`: 737 total, 721 passed, 0 failed, 16 skipped. `pnpm run typecheck` passed. ESLint with an 8 GB heap completed with 0 errors and 10 warnings, confirming the previous 4 GB OOM is gone; no release/tag/push was run.

- **20 Dec 2026, Codex, Windows:** Implemented P0-BASE-0004's responsiveness measurement slice. Fixed the benchmark's Windows undo event handling, then ran the real Electron 3,000-layer scene benchmark: 2/2 journeys passed with GPU/software frame gaps, input delay, memory, bridge and renderer-accuracy evidence recorded. Software zoom's 150.1 ms max frame and 221.9 ms max input delay remain explicit measured limitations. Added Windows evidence; no commit made.

- **20 Dec 2026, Codex, Windows:** Implemented XWB-0007's beginner visual app journey on the supported web target. Re-ran the persisted generated project: `flutter pub get`, analyze, format, 54/54 tests and release web build all passed; the tests cover API success/loading/503-empty behavior, validation, navigation/state and responsive sizes. Reopen check found 3 pages, 4 components, 160 widgets and the generated app entry selected. Added Windows evidence; no commit made.

- **20 Dec 2026, Codex, Windows:** Implemented FF-SHELL-0009's versioned local library import contract. Added pinned library dependencies, stable component references, namespaced widget cloning and rejection of missing, conflicting or nested dependencies. Library tests passed 2/2; the focused Builder, GenUI and library suite passed 90/90; typecheck passed. Added Windows evidence; no commit made.

- **20 Dec 2026, Codex, Windows:** Advanced FF-CODE-0006 to `in_progress`. Added validated Call native method channel action, async generated Dart, unsupported-target fallback and inspector fields. Focused Builder tests passed 88/88, typecheck passed, and the real Flutter fixture passed analyze, format and widget tests across 83 widget types, 15 routes and 4 components. The remaining native Android/iOS handler result is explicitly blocked pending a lawful native fixture; no commit made.

- **20 Dec 2026, Codex, Windows:** Implemented FF-APP-0010's safe deterministic GenUI boundary. Added bounded typed `addWidget`/`updateProps` commands for built-in Layout/Base/Form widgets; unknown types, fields, routes, actions, custom widgets and unapproved operations are rejected before the Builder validator. GenUI tests passed 2/2, typecheck passed, and the existing Builder suite passed 85/85. Added Windows evidence; no commit made.

- **20 Dec 2026, Codex, Windows:** Completed the implementable FF-APP-0004 accessibility slice. Generated semantics already expose labels, hints, button actions, headings and excluded decoration; the focused Builder suite passed 85/85 and the real Flutter fixture passed the semantics test, analyze, format and widget tests across 83 widget types, 15 routes and 4 components. Added Windows evidence. Formal Narrator/physical screen-reader observation remains explicitly blocked by host UI integrity/exposure, so no false verified claim was made; no commit made.

- **20 Dec 2026, Codex, Windows:** Implemented FF-APP-0007. Added the Generate current page link action, output validation, inspector field and Dart generation for route plus typed page parameters as query parameters. Focused Builder tests passed 85/85, typecheck passed, and the real Flutter fixture passed analyze, format and widget tests across 83 widget types, 15 routes and 4 components, including the shared-preferences/localizations rerun. Added Windows evidence; no commit made.

- **20 Dec 2026, Codex, Windows:** Implemented FF-WGT-0070. Tooltip now supports a text or custom component bubble body, validates component dependencies and emits bounded custom BoxShadows; the inspector offers the component selector and the canvas shows the selected component label. Focused Builder tests passed 85/85, typecheck passed, and the real Flutter fixture passed analyze, format and widget tests across 83 widget types, 15 routes and 4 components. Added Windows evidence; no commit made.

- **20 Dec 2026, Codex, Windows:** Implemented FF-WGT-0063. RiveAnimation now supports network/local asset source, path, artboard, state-machine selection, auto-animation, fit, dimensions and semantic label through the current `rive` API; the disposable fixture adds `rive`, runs Windows `rive_native` setup and passes analyzer, formatter and widget tests across 83 widget types, 15 routes and 4 components. Full serial suite passed 732 total (716 passed, 0 failed, 16 skipped), and production build passed with the existing Turbopack NFT warning. Windows `flutter_tester` native pumping of `rive_native.dll` remains an upstream runtime limitation, so the Rive route is generated/analyzed but not mounted by the VM suite. No commit made.

- **20 Dec 2026, Codex, Windows:** Implemented FF-WGT-0062. LottieAnimation now supports explicit network/local asset source, once/loop/boomerang mode, auto-animation, fit, dimensions and semantic label through the package-backed generated helper; the disposable fixture adds `lottie` explicitly and uses a local JSON asset. Focused generation tests passed 3/3, typecheck and targeted lint passed, the real Flutter fixture passed across 82 widget types, 14 routes and 4 components, the full suite passed 731 total (715 passed, 0 failed, 16 skipped), and production build passed. Ledger is now 585 implemented, 21 in progress and 20 discovered. No commit made.

- **20 Dec 2026, Codex, Windows:** Implemented FF-WGT-0036. MediaDisplay now supports image URL rendering, auto image/video detection, explicit unsupported-media handling, empty-path safety, fit/alignment/radius/semantic controls and stable generated output; it does not add a video-player dependency or network persistence. Focused Builder tests passed 83/83, typecheck and targeted lint passed, the real Flutter fixture passed across 81 widget types, 14 routes and 4 components, the full suite passed 730 total (714 passed, 0 failed, 16 skipped), and production build passed. Ledger is now 584 implemented, 21 in progress and 21 discovered. No commit made.

- **20 Dec 2026, Codex, Windows:** Implemented FF-WGT-0027. Credit Card Form now has local-only card number, expiration and CVV validation, documented obscuring/decoration/text controls, per-corner radii and stable generated output; no payment, persistence or network behavior is included. Focused Builder tests passed 82/82, typecheck and targeted lint passed, the full suite passed 729 total (713 passed, 0 failed, 16 skipped), production build passed, and the real Flutter fixture passed across 80 widget types, 14 routes and 4 components. Ledger is now 583 implemented, 21 in progress and 22 discovered. No commit made.

- **20 Dec 2026, Codex, Windows:** Implemented FF-WGT-0072. Count Controller now supports gradient backgrounds, four per-corner radii and the full count text style (font family, line height, letter spacing and alignment) in the model, generated Dart and preview. Focused Builder tests passed 81/81; the Windows Flutter generator now handles `.bat`/Dart SDK resolution and the real fixture passed analyze, formatter and widget tests across 79 widget types, 14 routes and 4 components. Typecheck and the full serial suite passed 728 total, 712 passed, 0 failed, 16 skipped. Ledger is now 581 implemented, 21 in progress and 24 discovered. No commit made.

- **20 Dec 2026, Codex, Windows:** Implemented FF-WGT-0071. Progress Bar now supports percentage diameter/width and full center text styling (weight, font family, line height, letter spacing and alignment) in the model, generated Dart and preview. Focused Builder tests passed 81/81, typecheck passed, and the real Flutter fixture passed analyze, formatter and widget tests across 79 widget types, 14 routes and 4 components. Ledger is now 582 implemented, 21 in progress and 23 discovered. No commit made.

- **20 Dec 2026, Codex, Windows:** Implemented FF-SHELL-0026. Page root properties now expose Page Parameters, Route Settings and Page Imports; parameter add/remove uses the existing document operations, and imports are shown as a generated-source preview. Electron finance acceptance passed 8/8, including the new page-properties journey; Flutter analyze, 47/47 tests and web release build passed. Ledger is now 579 implemented, 22 in progress. No commit made.

- **20 Dec 2026, Codex, Windows:** Implemented FF-WGT-0005. Flutter Builder now uses the installed Flutter Material catalog (8,825 unique icon names); generated `Icons.<name>` output, size, semantic label, JSON reopen/stable IDs and unsupported-name validation passed. HTML preview uses an explicit name fallback for valid icons without a Lucide approximation. Focused Builder tests passed 80/80, typecheck passed, and the full serial suite passed 727 total, 711 passed, 0 failed, 16 skipped. Ledger is now 580 implemented, 21 in progress. No commit made.

- **20 Dec 2026, Codex, Windows:** Final regression after the two slices: `pnpm exec tsc --noEmit` passed; `pnpm test` passed 726 total, 710 passed, 0 failed, 16 skipped. No Electron process or port 3456 listener remained after acceptance. No commit made.

- **20 Dec 2026, Codex, Windows:** Closed FF-IMPORT-0004's rounded polygon/star gap. A shared cubic rounded-path implementation now drives the Design Studio canvas, vector export and Flutter conversion; polygon/star corner radius is available in the inspector. Typecheck passed and the focused Flutter Builder suite passed 26/26, including the new rounded-shape regression. Added Windows evidence and advanced the ledger to 578 implemented, 23 in progress. No commit made.

- **20 Dec 2026, Codex, Windows:** Completed the Windows acceptance slice for the three requested tracks. Design Studio finance passed 7/7; Builder conversion passed 7/7 with analyze, 47/47 tests and web build; manual finance Builder passed 12/12 with analyze, format, 54/54 tests, web build and portable-copy checks; `.fig` import passed 12/12; `.fig` to Builder passed 3/3 with Flutter responsive checks; API Workbench passed 26 + 2 restart journeys. Fixed the manual runner's Windows TypeScript loader/cache path, scroll-aware theme submit, input-focus retry, Flutter/Dart `.bat` resolution and recorded evidence. Ledger advanced to 577 implemented, 24 in progress, 25 discovered, 18 unknown and 7 deferred. No commit made.

- **19 Dec 2026, Codex, Windows:** Continued `debug-session` investigation. TypeScript fixture compilation uses `tsc.cmd`, Flutter fixture creation and direct Flutter attach use Windows shell mode, and temporary debug folders retry `EBUSY`. Flutter attach now passes 1/1. Flutter run reaches the VM service, DevTools and first reload but still times out waiting for the post-reload `probe two` output; the full debug-session file remains open.

- **19 Dec 2026, Codex, Windows:** Completed the next baseline slice. `pnpm run typecheck` passed. Fixed Docker mount path normalization for Windows host/container paths, made database fixture temp paths platform-aware, skipped Unix-socket/OpenSSL-only checks only on Windows with explicit reasons, made the license audit newline-safe and regenerated all license outputs, and isolated Git fixtures from global `core.autocrlf`. Targeted checks passed: Docker 26/26, Flutter Git 4/4, About/license 3/3, MySQL 10 passed plus 2 skips, PostgreSQL workbench 11 passed plus 3 skips. `pnpm visual:build`, `pnpm build`, and high-memory ESLint completed; normal ESLint hit Node heap exhaustion. Debug-session remains open: Windows Flutter web reload/restart reports `Reloaded 0 libraries`/`Restarted application` but the fixture still prints `probe one`, and Node cleanup leaves an EBUSY folder lock. No commit made.

- **19 Dec 2026, Codex, Windows:** Continued the debug cleanup slice. Node adapter shutdown now uses both `taskkill /T /F` and a PowerShell force-stop fallback for the exact child PID; typecheck still passes. Database, MySQL and license targeted regression remains green (21 passed, 5 explicit environment skips). The isolated Node debug fixture still needs one more verification after the force-stop change; Flutter Windows hot reload remains an open behavior issue. No commit made.

- **19 Dec 2026, Codex, Windows:** Built the NSIS package with `pnpm exec electron-builder --win nsis --publish never`: `release/VibeForge-0.1.18-windows.exe`, 121,694,963 bytes, unsigned. Installed it silently into a new temporary folder, confirmed `VibeForge.exe` (250,782,720 bytes) and a live Electron process tree after 8 seconds, then ran the generated uninstaller successfully and removed the temporary install. Packaging emitted a pre-existing warning that `desktop/server` is absent; installer smoke itself passed. No release or commit made.

- **19 Dec 2026, Codex, Windows:** `StdioDebugAdapter` now invokes Windows `.bat` adapters through the shell, and the direct Flutter attach fixture kills its process tree with `taskkill /T /F`. The isolated attach test passed 1/1. Flutter run still reaches the VM service and first reload but does not emit the changed `probe two` output; investigate hot-reload propagation next.

- **19 Dec 2026, Codex, Windows:** Windows Flutter file-watcher timing is now covered with a 750 ms settle before hot reload; the isolated Flutter run/hot-reload/hot-restart/DevTools test passed 1/1. The output-location assertion accepts Windows drive spelling. Node debug stop still leaves an `--inspect-brk` child holding its temporary folder, so that cleanup bug remains open.

- **19 Dec 2026, Codex, Windows:** Fixed rejected WebSocket handshakes in `desktop/api-workbench.cjs`: a CONNECTING timeout now reports a handshake failure and finishes the socket as code 1006 instead of leaving it in `closing`. `node --experimental-strip-types --test desktop/api-workbench.test.cjs` passed 13/13. Updated `docs/agent/NEXT_ACTION.md`; no commit was made.

- **19 Dec 2026, Codex, Windows:** Normalized the relative-path assertion in `src/lib/workspace-search.test.ts` for Windows separators. The isolated test file passed 5/5. Updated `docs/agent/NEXT_ACTION.md`; no product path behavior was changed.

- **19 Dec 2026, Codex, Windows:** Made Language Server cleanup Windows-safe by terminating the TypeScript wrapper process tree with `taskkill`, added retrying temporary-tree cleanup, and normalized Windows URI drive-letter comparisons. `src/lib/language-server.test.ts` passed 11/11. Updated `docs/agent/NEXT_ACTION.md`; no commit was made.

- **19 Dec 2026, Codex, Windows:** Investigated `debug-session.test.ts`. TypeScript compile and Flutter `.bat` fixture invocation were made Windows-aware in the test, and cleanup now retries `EBUSY`, but the isolated file still has five failures (Windows file-URL output parsing, debug process cleanup, Flutter adapter/attach behavior and stale session counting). The attempted adapter `shell` change was reverted; debug-session remains open for the next slice. No ledger row was proven.

- **19 Dec 2026, Codex, Windows:** Final verification after the test-runner fix: `pnpm run typecheck` passed; full `pnpm test` exited normally with 631 passed, 24 failed and 49 skipped. Remaining failures are still Windows path/line-ending and API handshake cases; no commit was made. Changed `src/lib/test-runner.ts`, `src/lib/test-runner.test.ts` and `docs/agent/NEXT_ACTION.md` in this slice.

- **19 Dec 2026, Codex, Windows:** Fixed Windows `node:test` reporter loading in `src/lib/test-runner.ts` by converting the temporary reporter path to a `file://` URL, and made the environment fixture accept Windows' `Path` key. The isolated `src/lib/test-runner.test.ts` passed 6/6. Updated `docs/agent/NEXT_ACTION.md`; remaining Windows failures are listed above.

- **19 Dec 2026, Codex, Windows:** Made source-map and secret tests platform-aware, fixed Windows analyzer wrapper quoting, updated environment-center fixtures for Windows SDK command names and path delimiters, and made task-runner's pending command and SQLite cleanup Windows-safe. `debug-sourcemap` passed 3/3, secret tests 7/7, `flutter-source` 2/2, `environment-center` 7/7, `task-runner` 12/14 with 2 intentional skips, and `pnpm run typecheck` passed. Updated P0-SEC-0002 evidence and `docs/agent/NEXT_ACTION.md`.
- **19 Dec 2026, Codex, Windows:** Changed `desktop/flutter-web-preview.test.cjs` to await preview stop before removing the fixture working directory. The root checkout rerun passed 5/5 and exited in 0.82 s. `pnpm run typecheck` passed with exit 0. Full suite evidence remains 630 passed, 29 failed and 45 skipped. Recorded fixture-only FL-RUN-0008 evidence in `docs/overview/FEATURE_PARITY_LEDGER.json` and updated `docs/agent/NEXT_ACTION.md`.
- **19 Dec 2026, Codex, Windows:** Confirmed Windows SDK 26100 registration and successful x64 MSVC release build. Final typecheck passed. Full unit run before SDK completion: 625 passed, 30 failed, 49 skipped. Stopped starting slices at 80% five-hour usage. Changed `docs/agent/NEXT_ACTION.md`.
- **19 Dec 2026, Codex, Windows:** Fixed child module imports and bounded IPC waits in `src/lib/instrumentation-key.test.ts`. The same three key-state assertions passed on Windows. Updated partial P0-SEC-0002 evidence in `docs/overview/FEATURE_PARITY_LEDGER.json` and `docs/agent/NEXT_ACTION.md`.
- **19 Dec 2026, Codex, Windows:** Fixed `scripts/e2e-server.mjs` to launch the installed Next CLI with Node on Windows. Verified the isolated server, actual Electron workspace DOM and shutdown. Updated `docs/agent/NEXT_ACTION.md`.
- **19 Dec 2026, Codex, Windows:** Fixed checkout-relative imports in `builder-bottom-bar/bottom-bar.ts`, `builder-hybrid-code/{conflict,hybrid,hybrid-action,hybrid-function}.ts` and `design-to-builder-components/{share-run,share-diff}.ts` under `docs/overview/evidence/acceptance`. Typecheck and production build passed. Added partial FF-WGT-0080 generation evidence to `docs/overview/FEATURE_PARITY_LEDGER.json` via ledger-patch and updated `docs/agent/NEXT_ACTION.md`. Unit and visual build failures remain open.
- **19 Dec 2026, Codex, Windows:** Ran prerequisites, frozen install, typecheck, units, visual build, app build and the isolated server prerequisite in a temporary clone. Install passed. Both builds, typecheck, units and the server failed as listed above. No desktop window or installer tested. Changed `docs/agent/NEXT_ACTION.md`.
- **19 Dec 2026, Claude Code, Mac:** phone run and stop, build-failure message, VibeForge stops apps it started when it closes, hand-written files untouched by generation, panel choice kept after a project opens. Next: Windows step 1.
