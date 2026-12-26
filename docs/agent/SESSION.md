# SESSION.md — Session history

History only. The current state and next work are in [NEXT_ACTION.md](NEXT_ACTION.md).

This file tracks the current development phase, recent changes, and active blockers. Update this file at the end of every work session.

### 26 December 2026 — Provider cache shape crash in AgentDock

- The desktop renderer showed a full-page load failure on `/design`. Electron DevTools captured `TypeError: en.filter is not a function` in `AgentDock`; its provider query expected a flattened array while other screens cached the paginated `{ list, pageInfo }` response under the same React Query key (`['providers']`).
- AgentDock and Workspace now store the flattened all-pages array under `['providers', 'all']`. Existing invalidations of `['providers']` still invalidate both keys by prefix.
- Verification: `pnpm run typecheck` passed, targeted ESLint passed for both changed files, and `git diff --check` passed. Desktop development opened `/workspace` with the change loaded. The old packaged app was the failing build.

### 26 December 2026 — Keep generated handoff text out of the chat

- A workbench transition passed the model-generated `app_open_workbench.instruction` back as a new user message. This made an English implementation note visible as if the owner had typed it and allowed it to compete with the actual request.
- Destination runs now receive the note as explicitly non-authoritative internal context; they continue from the actual shared conversation and do not append a synthetic user message. Legacy handoff-note bodies are hidden in the transcript and filtered from future provider history. Removed the extra English “Opened …” assistant sentence after route changes.
- Verification: focused agent history/prompt/turn tests 24/24; typecheck, focused ESLint, and `git diff --check` passed. No GUI/live-provider rerun; active in-flight calls are not retroactively changed. No commit or release.

### 26 December 2026 — Empty agent turns shown as “no reply”

- The runner inserted the literal `(no reply)` into conversation history whenever a provider turn had no text, including tool-only turns. It now omits the assistant transcript entry for tool-only turns. An empty final response with no tool calls is surfaced as an error while leaving the user's prompt in the conversation.
- Verification: focused agent prompt/turn tests 21/21, TypeScript typecheck passed, focused ESLint passed, and `git diff --check` passed. No GUI/live-provider rerun, commit, or release.

### 26 December 2026 — Handoff language continuity

- Internal workbench handoff summaries can be English even when the user's conversation is Indonesian. The agent system prompt now explicitly chooses the response language from the latest natural-language message authored by the user before the handoff, excluding generated summaries, route notices, tool output and quoted project content.
- Verification: focused agent prompt tests 18/18, TypeScript typecheck passed, and focused ESLint passed. No GUI/live-provider rerun, commit, or release.

### 26 December 2026 — Codex Workspace partial edit and visible handoff prompt

- The user prompt passed through a workbench handoff was stored with `handoff` metadata, but AgentDock rendered only a route status and hid the actual prompt text. The user-facing transcript now shows the original prompt plus a small handoff status.
- Workspace exposed whole-file write but no focused edit tool. Added `workspace_edit_file`: it replaces an exact snippet, rejects stale or ambiguous matches, formats supported source files, uses a compare-before-save API path, records the before/after diff, and opens the changed file in Workspace. The system prompt now directs the agent to use it for focused changes.
- Verification: focused agent and text-edit tests passed 23/23; full `pnpm test` passed 783 total (767 passed, 0 failed, 16 skipped); `pnpm run typecheck` and focused ESLint passed; `pnpm build` generated 77/77 pages with the existing `next.config.ts` NFT warning. Full GUI/live-provider acceptance was not run in this slice. No commit or release.

### 25 December 2026 — Codex Windows agent read/tool and binary preview correction

- Manual E2E showed the agent stopping after repeated Figma reads, plus a provider rejection where a tool description exceeded its 600-character limit. Removed the hidden repeated-read refusal/final-answer-only path and clamp provider-facing descriptions to 600 characters.
- The latest Workspace handoff response claimed no file tools despite the shared dock reporting seven. The runner rebuilds its active/global tool set on every model turn; this follow-up preserves shared context and removes prompt wording that converted a failed transition into an immediate stop.
- Workspace file reads no longer decode files containing binary NUL bytes as UTF-8. Image tabs load the scoped asset endpoint and render a contained preview; other detected binary files show an informational state in the editor.
- Verification so far: agent/file tests 20/20 and typecheck passed. ESLint passed individual agent, store and API files; the new image preview component passed after its effect-state correction. The large Workspace page ESLint process still OOMs at the local Node heap limit, and full suite/GUI rerun remain pending. No commit or release.

### 25 December 2026 — Codex Windows cross-workbench return fix

- The owner E2E exposed that the global workbench tool persisted a visited-workbench trail and rejected returning to a workbench already visited in the same task. The agent runner treated that response as a no-progress stop, producing “handoff skipped” and leaving the requested project/assets unfinished.
- Removed the visited-route restriction and its sessionStorage state. The same shared conversation can now move between workbenches and return as often as the task needs; selecting the already active workbench gives an informational result and lets the agent keep using current tools.
- Verification: focused workbench tests 9/9, typecheck passed, ESLint passed for the touched agent files, and `git diff --check` passed. The live GUI handoff/project-creation journey has not yet been rerun; the source change is available to the running dev renderer through HMR.

### 25 December 2026 — Codex Windows Design Studio GUI E2E and shared-session pass

- Ran a real Desktop GUI E2E against the imported `.fig` fixture in Design Studio. Import completed with 4 pages, 1,160 layers, 76 components, 75 instances and the expected fidelity/font warnings. The agent read the imported layer structure through the Design Studio tools and returned headings, bullets, a table, blockquote and fenced code with working Copy controls.
- The requested design-to-code handoff exposed two real issues: the packaged Design Studio clipboard bridge could call a missing `readImage` function, and a handoff opened Workspace without an active project and left the prompt stranded in the URL. The clipboard path now treats image access as optional, and Workspace now consumes the handoff with a clear open-project status instead of silently doing nothing.
- Agent session tabs now support horizontal wheel scrolling and pointer dragging, visible hover-close (close keeps history), double-click rename, and a History overlay with reopen, rename and permanent delete actions. Renamed titles are preserved when the shared session is converted between AgentDock and Workspace.
- Dialog overlays now render above capability popovers, preventing the Verify capabilities dialog from appearing underneath the provider modal.
- Verification: full serial suite 742 total, 726 passed, 0 failed, 16 skipped; typecheck passed; lint passed with 0 errors and 5 existing warnings; production build generated 75/75 pages; `git diff --check` passed. The GUI E2E also confirmed that actual file creation requires a project to be open; no project files were fabricated when the app was on Workspace home.

### 22 December 2026 — Codex Windows global agent and transcript formatting pass

- Unified the user-visible transcript formatting across AgentDock and Code Workspace. Both surfaces now remove complete and shorthand XML tool envelopes before rendering, normalize excess blank lines, render Markdown/GFM through the same component map, and add a Copy action for assistant replies, tool results and fenced code blocks.
- Agent tool JSON results are displayed with readable two-space formatting instead of dense raw output. Existing persisted sessions are sanitized at render time as well, so old malformed tool markup does not reappear.
- Registered the global project-file and cross-workbench adapter while Workspace is open, not only while the contextual dock is visible. Workspace keeps its editor-specific chat surface, but the agent contract for project access, shared sessions and handoffs is global.
- Verification: targeted formatting/stream tests 12/12; full suite 726 passed, 0 failed, 16 skipped; typecheck passed; lint 0 errors with 5 pre-existing warnings; production build generated 75/75 pages; Electron agent E2E passed 23/23 journeys, including cross-workbench shared-session navigation.

### 19 December 2026 — Codex Windows agent, Android, screen-reader and benchmark pass

- The unattended task-runner E2E now passes **18/18** in packaged Electron on Windows. The runner rehydrates the selected project after persisted-state restart, and the owned-command fixture now uses a Windows-portable PowerShell command. Coverage includes retry/disconnect, dependencies, approval/Ask/Play, linked Design-to-Flutter tasks, provider selection, unfinished design, budgets, pause/resume, owned-command Stop, crash/restart, continuation and history.
- Rebuilt the Windows packaged server after finding the prior unpacked artifact lacked `resources/server`; staging now explicitly includes Next's private `@next/env` package so the packaged server starts under pnpm's virtual store layout. The benchmark then completed on the rebuilt artifact.
- Windows runtime benchmark: one fresh-profile run recorded workspace HTTP 5,727 ms, renderer request 6,032 ms, five owned processes, settled RSS proxy 908.1 MB, startup RSS 967,632 KiB and approximately 0.009% machine CPU. Footprint and raw samples are in `docs/overview/evidence/desktop-windows-runtime.json` and `desktop-windows-footprint.json`; the 300 MB memory target remains open and no Windows perf baseline was invented.
- Windows follow-up GUI reruns: menu views 5/5, Data Storage 10/10, lifecycle 1/1 across 20 cycles, and Deployment 10/10 including real Flutter Web build. Windows fixes cover project hydration and tree separators, PowerShell UTF-8 terminal markers, DOM-click races, migration fixture isolation, SFTP stream uploads, symlink replacement fallback and Flutter `.bat` discovery.
- Windows Builder/design follow-up rerun is now green: backend 6/6 after installing `sqlite3` online and using its Windows native asset for the real SQLite channel, widget tree 5/5 from an automatically generated 122-row/19-level fixture, typed values 3/3, widgets 12/12 and Design styles 8/8. Fixed the Windows dialog sub-pixel check, header save-status selector, Windows path normalization, panel flex shrink and the stale/missing tree fixture.
- Physical Android inventory is explicit: Flutter doctor clean, Android SDK/licenses present and adb installed, but `adb devices` was empty and Flutter listed no Android target. No physical-device pass is claimed.
- Screen-reader follow-up is explicit: automated keyboard/focus audit is 16/16 routes with zero issues; Narrator exposed no targetable window and Inspect.exe UI Automation was blocked by integrity level. The real screen-reader gate remains blocked by the host harness.
- Ledger advanced to `2026-12-19.129` for evidence only; counts remain 573 implemented, 26 in progress, 27 discovered, 18 unknown and 7 deferred, with 0 formal verified. No commit, push, tag or release was made.

### 19 December 2026 — Codex Windows exhaustive GUI sweep

- Ran the remaining Windows-compatible suites: overlap audit 108/108 configurations with 0 findings; Work consistency 8/8; Side-effects 20/20; package manager 6/6; database GUI passed all TCP/MySQL/SSH journeys with only Unix-domain socket skipped for the Windows Node fixture; deployment unit coverage passed 6/6 through WSL; and the full serial unit gate passed 725 total, 709 pass, 0 fail, 16 skips.
- Made Windows execution portable in `src/lib/package-changes.ts` (`npm.cmd`/`pnpm.cmd` plus shell mode), made the database E2E explicitly skip unsupported Unix sockets on Windows, and changed the task-runner acceptance check from POSIX `grep` to a cross-platform text check.
- The desktop deployment E2E build now runs on Windows, but its local OpenSSH fixture still cannot validate the deployed symlink contents correctly; the Windows WSL-backed deployment unit suite is the authoritative pass. Menu/storage/task-runner late GUI states and several stale Builder/design fixtures remain open and were not claimed as passes.
- Ledger remains `2026-12-19.128` at 573 implemented because evidence is not an automatic counter: no newly completed row crossed its full acceptance/platform gate, and no formal row was marked verified. No commit, push or release was made.

### 19 December 2026 — Codex Windows completion pass

- Resolved the remaining Windows unit failures across SSH metrics/processes, Git CRLF fixtures, remote drive paths, SFTP cancellation cleanup, Docker terminal cleanup and deterministic fixture isolation.
- `pnpm test` passed serially: 725 total, 709 passed, 0 failed, 16 explicit environment skips.
- Full Android device E2E passed 5/5, including real Run/Debug, hot reload and stop. Docker Desktop/WSL real-engine readiness, Workbench, Compose/database/browser and SSH tunnel validation passed. API Workbench restart, Builder, SSH, Design, Figma import and setup E2Es remain green.
- Final gates passed: typecheck, high-memory lint (0 errors, 7 pre-existing warnings), production build (75/75 static pages), and visual core release build. No commit, push or release was made.
- Follow-up acceptance pass: Windows accessibility audit passed 16 routes with 0 name/focus/dialog issues; ACC-0001 Design Studio finance rerun passed 7/7; ACC-0002 Builder rerun passed 7/7, analyze clean, 47/47 widget tests and release web build. Universal agent adapter passed 12/12 on Windows. Ledger moved to `2026-12-19.128`; formal verified count remains 0 because cross-platform/packaged and owner acceptance gates are still open.
- Corrected two stale ACC-0002 acceptance selectors (`ChartItem` navigation versus `ChartLine` on Live Chart). The multimodal provider-details journey was corrected to target the Details control rather than the capability popover and the Windows rerun now passes 8/8.

---

### 19 December 2026 — Codex Windows GUI continuation

- Fixed the API Workbench E2E menu-state race and folder-tab wait; the complete Windows run passed 26 main journeys and 2 restart journeys.
- Fixed the Builder GUI select helper for Base UI selects, Windows Flutter `.bat` spawning in delivery/types/services, language-client model typings, and Presentation's initial ResizeObserver sizing. The main Builder E2E passed 38 journeys; the prototype sizing fix is typechecked and built.
- Installed Windows OpenSSH and adapted its fixture for Git Bash, named-pipe agent, Windows SFTP and process-list semantics; final SSH E2E passed 16/16. Installed Android command-line tools, accepted licenses, created a temporary API 35 AVD, and passed the Devices & SDK start journey 2/2. Installed Visual Studio Build Tools with C++/v142/CMake/Windows SDK; `flutter doctor -v` now reports no issues.
- Docker Desktop and WSL are installed. `wsl --install --no-distribution` completed successfully but reports that a reboot is required before the Docker Linux engine can be started and validated. Full Android Run and Debug still has one device-discovery timeout. Typecheck, visual core build, production build and high-memory ESLint pass (0 errors, 7 warnings). Full units remain 669/725 pass, 6 fail, 50 skip; all failures remain in Windows `debug-session` behavior.
- No commit, push, release or ledger verification was made.

## Current Goal

Build the professional local-first workspace under the [Revision 4 Master Development Contract](../overview/VIBEFORGE_MASTER_CONTRACT_V4.md). Revision 3 is [archived](../overview/archive/VIBEFORGE_MASTER_CONTRACT_V3.md) and inactive. Preserve the existing coding, agent, and infrastructure workflows while expanding the product through the [parity ledger](../overview/FEATURE_PARITY_LEDGER.md).

## Current Phase

**P0 — Desktop baseline, optimization and distribution verification**

### 19 December 2026 — Codex Windows baseline continuation

- Read the complete Revision 4 contract and reconciled the current ledger before editing.
- Fixed Windows-only Docker mount serialization, database fixture temp/socket handling, license newline comparison and stale generated license outputs, and Git fixture CRLF isolation.
- Verified typecheck and targeted Windows checks: Docker 26/26, Flutter Git 4/4, About/license 3/3, MySQL 10 passed with 2 explicit Windows skips, PostgreSQL workbench 11 passed with 3 explicit Windows skips.
- Remaining confirmed Windows work is concentrated in `src/lib/debug-session.test.ts`; no ledger row was marked verified from fixture-only checks.

The workspace fills the window. Opening the app with no folder shows a project home: Open project, Clone repo, and recent folders. A newer GitHub release shows an in-app Restart / Later notice. List pages stay empty when NocoDB is not configured. The beginner guide is `docs/agent/VIBE_CODING.md`. Desktop installers are built with `pnpm desktop:build` and published from a `v*` tag.

Chat UI now lives in `WorkspaceChatPane`, `WorkspaceComposer`, `agent/menus.ts`, and `agent/live-diff.ts`. The agent stream stays in the workspace page so the running loop was not rewritten. `pnpm release` runs typecheck, lint, test, and build before tagging.

## Key Changes This Session

### 15 December 2026 — "finish the product" pass

- **Builder (ACC-0002A):** the finance app was built by hand in the GUI, with a new LineChart widget and hex colour fields. analyze and format are clean, `flutter test` passes 45/45, and the web build passes. [Evidence](../overview/evidence/acceptance/builder-finance-manual/README.md).
- **Design Studio:** handle editing, snapping, batch rename, copy/paste properties, gradients, stroke join and cap, blend modes, inner shadow, blur, text spacing, wrap, min/max sizes. Exports PNG (transparent), SVG and PDF. Parity E2E 15/15.
- **Code Workspace:**
  - TS and Dart language servers (`src/lib/language-server.ts`).
  - Tabs scoped per project.
  - Format fixed to format the active file only.
  - Resize handles fixed: `aria-orientation` styling and no `disabled` on the terminal separator.
  - Diff editor model disposal fixed.
  - Interrupted replies stay resumable.
- **SSH:** SFTP files, process signals and port forwards. E2E 16/16 against a disposable local sshd.
- **API Workbench:** WebSocket and GraphQL.
- **Docker:** provider catalog (Docker Desktop, Colima, Rancher, Podman, Engine, WSL 2), verified by fixtures.
- **App-wide:**
  - Menu commands and the command palette: router in `src/lib/app-commands.ts`.
  - Workspace light theme.
  - Toasts no longer cover drawers.
  - `responseError` shows the server's reason.
  - Providers and Projects hydration fixed.
- **Lint:** 72 → 17 warnings. **Docs:** 12 duplicate files merged; README rewritten with two showcases.
- **Blockers:**
  - No database server, and OrbStack is stopped by the owner, so the DB rows and the Docker live journeys are blocked.
  - The chat-turn tests write `agent_runs` records into the connected NocoDB base.

### 15 December 2026 — product audit: trees, converter wrappers, NocoDB, bottom bar

- **Widget tree** (`FF-SHELL-0029`): full labels, sideways scroll, deep reveal, path bar, resizable side panel that remembers its width (`src/components/layout/SideResizer.tsx`). Same for Design Studio layers. Tree E2E 5/5, Design E2E 26/26.
- **Converter** (`D2C-0006`): folds padding-only Container wrappers into the inner Container's margin. 490 → 438 widgets; 9/9 goldens identical.
- **NocoDB** (`WS-NOCO-0001/0002`): table IDs resolved by name; Base ID vs Workspace ID validated; clear Settings status; project delete cascades with counts. Fixture tests 5/5. Read-only check of the real base passed.
- **Bottom bar** (`FF-WGT-0080`): new page part generated as `Scaffold.bottomNavigationBar`. Flutter widget tests 10/10 (six sizes, safe area, text scale 2, keyboard, no route stacking). GUI 3/3. The clearer refusal message is in `flutter-builder/page.tsx`.
- **NocoDB cleanup (owner approved):** deleted 9 records left from deleted projects (schedules 1–2, task_plans 1–2, tasks 1–5) and closed agent run 5 as `cancelled` with a note. A dry run afterwards finds 0 orphans and 0 stale runs.
- **Converter bottom nav** (`D2C-0007`): a full-width bar on a frame's bottom edge becomes the page's Bottom bar, using the bar's fill. Its safe area is on unless the design already leaves 20 pt or more below the bar's content. A Material-style tab with its own bar is now an Issues warning instead of a refusal; the refusal broke the first ACC-0002B rerun. ACC-0002B rerun: GUI 7/7, analyze clean, 47/47 tests, web build. Results went to a staging folder and replaced the evidence only after it passed.
- **Route audit** (`UI-AUD-0002`): new read-only `scripts/desktop-route-audit.mjs` covers 18 routes × 2 sizes × 2 themes in Electron. It found no exceptions, console errors or failed requests. Fixed:
  - unlabelled Settings switches and the MCP delete button;
  - the dead disabled Application Name field;
  - truncated names with no tooltip;
  - the Flutter Builder dead end for a non-Flutter folder (new `MissingProject.tsx`);
  - empty states with no next step (`EmptyState` `actionHref`);
  - a red zero Blocked count.

  After the fixes: 72/72 clean. Workspace ignores the light theme: logged as `UI-AUD-0003`, not fixed. Gates: typecheck clean, 239/239 tests, lint 0 errors (74 old warnings), docs 0 broken links.
- **Control audit** (`UI-AUD-0001`, `WS-EXPL-0001`): new `scripts/desktop-control-audit.mjs` presses every visible control on 18 routes in Electron, against fixture data, with every `/api` write blocked. Final run: 133 page controls work, 0 with no effect, 0 errors, 0 load errors; 16 side-effect controls skipped. Fixed:
  - Workspace New File, New Folder, Rename and Forward a Port were dead in Electron (`window.prompt`); they now use the in-app `src/lib/ask-text.tsx` dialog, and Delete uses `confirmDelete`;
  - New File overwrote an existing file; the file API now refuses with 409;
  - the Projects hydration error;
  - Schedule's day **+** sending `PATCH /api/schedules/undefined`;
  - Docs cards not operable from the keyboard;
  - unnamed icon buttons.

  Explorer E2E 7/7; work consistency E2E 8/8. [Evidence](../overview/evidence/acceptance/control-audit/README.md). Still open: controls inside dialogs and menus, the skipped controls, shortcuts and the palette, other platforms. 
- **Control audit, second level** (`UI-AUD-0001`): the audit now presses every control inside each dialog, menu and list, reloading and reopening before each, and requires a message for every refused save. Final run: 215 controls work (82 inside overlays); 0 silent failures, 0 covered, 0 no effect, 0 errors. Fixed: Edit Provider opened with no preset and Update Provider did nothing, for providers saved without a `presetId` (the page read `provider.type`, NocoDB returns `Type`; the fallback preset id did not exist). New `presetForStored` with tests 2/2. Open: options of lists inside dialogs, the 21 skipped controls, shortcuts and the palette.
- **Skipped controls tested** (`UI-AUD-0001`, `WS-ERR-0001`, `WS-TASK-0010`): new `scripts/desktop-side-effects-e2e.mjs`, 14/14. It covers native pickers (answered through the main-process inspector, `launchWorkspace({ mainProcess: true })`), Projects Browse, the terminal, four deletes with Cancel and a refused delete, and Play Task with a scripted agent reply. Fixed: refused saves and deletes now show the server's reason (`src/lib/response-error.ts`); Play Task now shows the agent chat and the Tasks panel instead of running out of sight. API and .fig import and Start OrbStack are covered by their own E2Es.
- **File API restricted** (`WS-SEC-0001`, owner approved): `/api/workspace/file` now needs the app's own header and the open folder as `root`, and every target must resolve strictly inside it after symbolic links (`src/lib/workspace-file-access.ts`). The disk root and the home folder are refused as roots; the project folder itself cannot be deleted or renamed. Unit 3/3; HTTP probe of 11 cases; explorer E2E 8/8 including open and save.
- **Work consistency** (`WS-WORK-0001/0002/0003/0004`): new `src/lib/work-records.ts` holds the shared statuses, labels, project check and `createEach`.
  - Task and schedule cache keys are split.
  - `useTasks` and `useSchedules` take `{ all: true }`, used by the Dashboard, Kanban and Schedule.
  - The Planner reports honestly, blocks double conversion and refreshes caches.
  - The duplicate `TaskDrawer` on the Tasks page is removed; the drawer footer is pinned.
  - Select labels are fixed (drawer, Schedule, Providers).
  - The agent tools validate the project and statuses; the Workspace refreshes after them.

  Results: GUI E2E `scripts/desktop-work-consistency-e2e.mjs` 7/7, 242/242 tests, lint 0 errors (72 warnings).
- **ACC-0002B runtime redone** with the new bar:
  - iOS 18.3 simulator walkthrough of Home, Live Chart, Buy Stock and Deposit, with new screenshots;
  - 12 web captures pixel-identical to the stored ones;
  - visual-diff scores unchanged.
- **Gates:** `pnpm test` 239/239; lint 0 errors (74 old warnings); docs links 0 broken; Builder desktop 10/10.
- **Incident:** a shell output filter printed `.env.local` lines, including the NocoDB token, into this agent session's tool output. Nothing was written elsewhere. Rotating the token is the owner's decision.

### Multi-track execution — 2026-12-15 (interactive session)

The owner's full-scope execution correction moved work to eight parallel tracks. This interactive session holds the dev-autopilot lease, and the scheduled autopilot is paused. Five background agents each owned separate files; this session integrated and checked their results. Nothing has been committed. The resume state for every track is in [NEXT_ACTION.md](NEXT_ACTION.md).

**Track B (this session)**
- Navigation bar tabs share one `NavBarShell` with an `IndexedStack`, so state is kept and routes don't pile up (`FF-APP-0013`).
- Custom code widgets (`FF-CODE-0002`) and custom code actions (`FF-CODE-0003`) live in developer-owned `lib/` files, created once and never overwritten. The ACC-0002C hybrid demo passes `flutter analyze` and its widget tests, and its developer files come through regeneration byte-identical.
- In conversion, instances of one design component become one Builder component, with text differences as parameters. This is the **Design components** review choice, on by default.
- Placed components take On tap.
- **Color data type (`FF-STATE-0014`).**
  - Page, app and component variables and parameters can be `Color`.
  - Container fill and border, Text colour and Icon colour can bind to them.
  - Persisted Colors are saved as ARGB ints.
  - API JSON values stay String/int/double/bool, so item fields and call variables never offer Color.
  - Conversion turns colour-only differences into Color parameters. The finance MethodCard is now one component used three times, and the widget count drops from 541 to 487.
  - The real analyzer caught a missing `dart:ui` import in `app_state.dart`, which is now fixed.
- **Custom code functions (`FF-CODE-0004`).**
  - They are synchronous Dart functions in developer-owned `lib/` files.
  - They are usable as a **Custom function** value, with typed arguments, in actions, conditions and component values.
  - They share one panel implementation with custom actions.
  - The desktop check finds plain signatures, including Color defaults.
  - Hybrid evidence, step 7: developer-written `changeLabel` and `changeColor` survive regeneration, `flutter analyze` is clean and 3/3 tests pass.
  - The Builder E2E has a new custom function journey and passes 36/36.
- **Fix.** A Color parameter in the custom code panels now starts at `#000000`; it used to start at `0`, which validation rejects.
- **Generator fix.** A nav-bar navigate now uses a braced `if`. The finance GUI acceptance had failed `flutter analyze` on `curly_braces_in_flow_control_structures`.
- **Finance GUI rerun (ACC-0002B).** It passes with navigation bar tabs: analyze clean, 47/47 tests, web build at 4 viewports.
  - The rerun script now restores the preserved README, native iOS and visual-diff evidence on every exit.
  - The portable project copy is re-copied and checked again in a fresh folder: analyze clean, 47/47 tests.

**Integrated from the agents**
- **A:** `.fig` import (GUI E2E 11/11).
- **C:** API Workbench (15 + 1 journeys).
- **D:** Docker Workbench on real OrbStack (20 journeys). OrbStack was left stopped, and all test resources were removed.
- **E:** agent dock with real tools (12/12, fixture provider).
- **F:** `/setup` (15 journeys).
- **H:** licence and notices.

**Integration fixes by this session**
- The Agent dock's floating launcher covered the inspector's Add child widget button, which failed the Builder E2E. The launcher is now a 28 px strip in the layout row. Builder E2E 35/35 and agent E2E 12/12 pass.
- `build.files` was missing six runtime desktop modules: Docker, Setup and the three `.fig` modules. They are added, with a guard test.
- Setup is in the sidebar and the command palette.
- Package author and licence metadata are set, and the notices ship in `legal/`.
- `images.unoptimized` is on and sharp/libvips is excluded from tracing. A production build and an unpacked Intel package (`release/track-g-sharp`, nothing published) confirm the saving:
  - The app is 335.3 MB of regular files, against 352.5 MB on 13 December.
  - Logos load unoptimized.
  - Idle RSS is 474 MiB, +4.4% against the 13 Dec build measured back to back. The JS heap is +0.4 MB, so the growth is renderer and GPU memory. The 300 MB goal is still open.
  - [Evidence](../overview/evidence/desktop-intel-optimization.md).

**Gates:** `pnpm test` 232/232, typecheck clean, lint 0 errors (74 old warnings), licence audit exit 0, docs links 0 broken.

### Dashed Container borders and rotated layers in conversion — 2026-12-14 (scheduled run)

- **Scheduled run** `scheduled-202612142333`, track V4-01 (`FF-IMPORT-0004`, in part).
- **Dashed Container borders.** A Container gains **Border dash pattern (lengths)**, shown once it has a border color.
  - Generated as `CustomPaint(foregroundPainter: DashedBorderPainter(...))` in `vectors.dart`, inside the box and along its rounded outline.
  - The margin moves to an outer `Padding`. A conditional border color or width still applies.
  - The canvas draws an SVG dashed overlay.
  - The converter keeps the dashes of design frames and rectangles.
- **Rotated and flipped layers.** Frames, rectangles, text and images keep their size and design centre, wrapped in Transform rotate (degrees) and/or Transform scale −1 (mirror).
  - The shared `boxIn` gives the same centred box for placement, bands, padding and hug height.
- **Checks:**
  - `pnpm test` 146/146; typecheck clean; lint 0 errors and the same 74 warnings.
  - A converted fixture is clean under `flutter analyze`, and its widget test passes. Its golden render places every layer where the design does.
  - Builder GUI E2E 35/35, including a new Border dash pattern journey.
  - Finance rerun: GUI 6/6, `flutter analyze` clean, `flutter test` 47/47, and the release web build.
  - [Evidence](../overview/evidence/design-to-flutter-borders-rotation/README.md).
- **E2E harness.** Unattended runs timed out at random tree-row and dialog-close steps.
  - The likely cause is frame throttling of a covered window; it is not proven.
  - The test Electron now launches with Chromium's anti-throttling switches, and `pickRow` retries tree-row clicks.
  - The passing run needed no retries.
- **Not run:** iOS simulator. The simulator tools refuse an unattended session.

### Period tabs and deposit methods as page state, conditional values — 2026-12-14 (scheduled run)

- **Scheduled run** `scheduled-202612142229`, track V4-01. It took the lease after the interactive session released it cleanly.
- **Conditional values (`FF-PROP-0026`).**
  - A widget property holds cases (condition, value), checked in order; when none holds, the fixed value applies.
  - Supported so far: Container color, border color and border width, and Text text and color.
  - Model: `conditional`, `conditionalProps` and `setConditional` in `model.ts`. A conditional property cannot also be bound, item-bound or responsive.
  - `logic.ts`: conditions are validated and follow variable renames. `evaluateCondition` drives the canvas preview with initial state.
  - `dart.ts`: generates nested ternaries. App state in a condition makes the page listen.
  - `propActive`: a conditional border color reveals and applies Border width.
  - Inspector: `ConditionalValueEditor` (If / Else if, + Case).
- **ACC-0002-RT run** with `scripts/desktop-builder-finance-e2e.mjs`.
  - The new GUI journey sets the Live Chart `period` and Deposit `method` page variables, Update state on tap, and conditional fills, text colors and borders.
  - GUI 6/6; `flutter analyze` clean; `flutter test` 47/47, including a real-tap state test; release web build.
  - A portable copy was re-verified in a fresh folder.
  - [Evidence](../overview/evidence/acceptance/builder-finance-state/README.md).
  - Not run: the iOS simulator and web captures for this slice.
- **Tab-style bottom navigation (`FF-ACT-0020`).** Navigate actions gain the reference's **Allow back navigation** checkbox. When it is off, the generated code calls `pushNamedAndRemoveUntil(route, (route) => false)`.
  - The rerun sets Wallet and Deposit's Home item as tab switches, and sends Deposit's Back to the Home tab.
  - The navigation test asserts `canPop()` is false after each switch. GUI 6/6, `flutter test` 47/47, and the portable copy was re-verified.
- **Polygons and stars (`FF-IMPORT-0004`, in part).** Design-to-Flutter conversion now turns them into closed `VectorPath` widgets.
  - The corners come from the shared `src/lib/design-shapes.ts`, which the Design Studio canvas now also uses.
  - Unit test passes. A converted star and hexagon compile (`flutter analyze` clean), pass a widget test and render.
  - [Evidence](../overview/evidence/design-to-flutter-shapes/README.md).
- **Dashed strokes (`FF-IMPORT-0004`, in part).** The Vector widget gains **Dash pattern (lengths)**.
  - The generated `VectorPainter.dashed` draws it along each contour, and the canvas uses SVG `stroke-dasharray`.
  - Converted vectors, lines, polygons and stars keep their dash lengths.
  - A dashed line and a dashed star rendered correctly in a Flutter golden capture.
  - The finance E2E passed again: 6/6, analyzer clean, 47/47.
- **Every shadow (`FF-IMPORT-0004`, in part).** A Container gains **More shadows**, one `color blur spread x y` line per shadow, up to 8.
  - Generated as extra `BoxShadow`s in order, and previewed as a CSS shadow list.
  - The converter carries every design shadow, so the "only the first shadow" note is gone.
  - A two-shadow card compiled and rendered in Flutter.
  - Still open: dashed Container borders and rotated non-vector layers.
- **Native run not made.** The iOS simulator tools refuse an unattended session, so the native run of this slice waits for an attended session.
- **Checks:** `pnpm test` 144/144; Builder regression E2E 34/34; typecheck clean; lint 0 errors and the same 74 warnings.

### Revision 4 activation, responsive Design-to-Flutter conversion and runtime navigation — 2026-12-14

- **Revision 4 registered.**
  - The [Revision 4 contract](../overview/VIBEFORGE_MASTER_CONTRACT_V4.md) is now linked from `AGENTS.md`, `.claude/CLAUDE.md`, `.cursor/rules/vibeforge.mdc`, `INDEX.md` and the agent and overview docs.
  - Revision 3 moved to `docs/overview/archive/` with an inactive banner. The earlier correction documents carry a note that their scheduling is superseded.
  - The ledger gained 12 Revision 4 rows: ACC-0002A/B/C/RT, AGENT-WB, SETUP, AUTO, LIC-0001 and UI-AUD-0001.
- **Development lease:** `scripts/dev-autopilot.mjs` (acquire, heartbeat, release, status, pause, resume) with `scripts/dev-autopilot.test.mjs` (4/4). It keeps two agent sessions from working the same tree at once and records why each session stopped and what is next, in `.vibeforge/dev-autopilot/`, which git ignores.
- **ACC-0002B, conversion review.** The import dialog gains Page layout and Drawn status bar choices. A drawn status bar is detected and replaced by Safe area, so the clock is no longer doubled.
- **ACC-0002B, responsive layout.**
  - Content becomes scrolling bands with the bottom bar pinned.
  - Side-by-side items become Rows with Spacer gaps and Expanded, and over-wide rows scroll sideways.
  - Items keep their edge or centre anchors. Text and auto-layout frames grow with their content, and single-word values are cut with an ellipsis.
  - VectorPath gains **Fit: width**, which scales the path in `VectorPainter`.
- **Actions.**
  - Layout and display widgets accept On tap; it is generated as `Semantics(button) > GestureDetector`.
  - Vector artwork no longer swallows taps. Before this fix, a sparkline blocked taps on its stock row natively.
  - The old unit test that said Text has no On tap event was changed on purpose. Spacer is now the example of a widget with no tap event.
- **ACC-0002 run** with `scripts/desktop-builder-finance-e2e.mjs`.
  - GUI: the conversion, then navigation and demo notices set with the widget tree search and the Actions inspector.
  - `flutter test` 46/46: content, real-tap navigation, and 42 responsive cases.
  - Release web build; captures at 4 sizes. Aligned content SSIM against the design is 0.843 / 0.942 / 0.874.
  - All three screens reached on the iOS simulator.
  - A portable project copy is stored and verified with the standard CLI.
  - [Evidence](../overview/evidence/acceptance/builder-finance-semantic/README.md).
- **Checks:** `pnpm test` 138/138; Builder regression E2E 34/34; typecheck clean; lint 0 errors and the same 74 warnings as before.
- **Continuation:** see the continuation section below.

### Stage 3 finance app from the design, and the ACC-0001 recording — 2026-12-14

- **Recording:** the full Design Studio finance run was recorded with an opt-in CDP screencast (`VF_RECORD` in `scripts/electron-cdp.mjs`). It is encoded to WebM by `scripts/recording-encoder.cjs`, and `scripts/recording-gif.py` makes a labelled 12× GIF. [Evidence](../overview/evidence/acceptance/design-finance-recording/README.md).
- **Design → Builder conversion:** `src/lib/flutter-builder/from-design.ts` and the Pages panel dialog `src/features/flutter-builder/DesignImport.tsx`.
  - Free placement becomes Stack/Positioned.
  - Auto layout becomes Row/Column with gap, padding, alignment, hug, fill and absolute children.
  - Text keeps its font and line height.
  - Image fills become project assets.
  - Vectors become a new `VectorPath` widget generated as CustomPaint.
  - Each page is one undoable edit, and a report lists what was not carried over exactly.
- **Flutter Builder backend:** `putAsset` and `readAsset` in `desktop/flutter-builder.cjs` (type, magic-byte and hash checks; pubspec backup).
- **ACC-0002 run:** GUI 4/4 passed. `flutter analyze` is clean, the widget tests pass 3/3, and the release web build succeeds. The web output is captured by `scripts/flutter-web-screens.cjs` and compared with `scripts/visual-diff.py`. Home runs on the iPhone 16 simulator. [Evidence](../overview/evidence/acceptance/builder-finance/README.md).
- **Regression fix:** the existing Builder E2E's Page view "Add page" text match now targets the Properties panel, because the Pages panel has "Add pages from Design Studio…".
- **Checks:** `pnpm test` 132/132; `desktop/flutter-builder.test.cjs` 7/7; typecheck clean; lint 0 errors.

### Stage 2 finance design acceptance and real-world mandate — 2026-12-14

- **Mandate:** the owner's [real-world acceptance mandate](../overview/REAL_WORLD_ACCEPTANCE.md) is registered. It is linked from `AGENTS.md` and `NEXT_ACTION.md`.
- **Finance reference:** stored at `docs/overview/evidence/acceptance/reference/finance-app-reference.png`.
- **Design Studio additions:**
  - **Pen tool.** It creates vector layers with straight and cubic segments, and a path can be closed.
  - **Paints and effects.** Linear gradients and drop shadows.
  - **Image fills.** Images are stored by digest by the desktop workbench (`put-image`, `get-image`).
  - **Inspector controls:**
    - Hex colors can be typed.
    - Fills have an opacity percentage.
    - Fill type and font weight are chosen from in-app menus.
  - **Test driver.** It can now answer file choosers and wait for events.
- **Acceptance (`ACC-0001`):** 6 of 6 journeys passed on Intel macOS.
  - All three screens were built through the GUI, then the app was restarted, the design reopened and edited.
  - [Evidence](../overview/evidence/acceptance/design-finance/README.md).
  - The row stays in progress because components and auto layout are still missing.
- **Checks:**
  - Rust `cargo test`: 19 passed. Clippy is clean.
  - `pnpm test`: 125 of 125 passed.
  - Typecheck is clean. Lint has 0 errors and the same 74 warnings as before.
  - Design E2E: 26 of 26 passed. Finance E2E: 6 of 6 passed.
- **Changed files:**
  - Rust core: `crates/visual-core/src/{model,operations,scene}.rs`, `crates/visual-core/tests/document.rs`.
  - Desktop: `desktop/design-workbench.cjs` and its test.
  - Design Studio UI: `src/features/design/{client.ts,DesignCanvas.tsx,Inspector.tsx,Panels.tsx,Toolbar.tsx}`, `src/app/(app)/design/page.tsx`.
  - Libraries: `src/lib/design-commands.ts` and its test.
  - Scripts: `scripts/electron-cdp.mjs`, `scripts/desktop-finance-design-e2e.mjs`, `scripts/fixtures/make-avatar.py`.
  - Docs: the evidence under `docs/overview/evidence/acceptance/`, the ledger files, `NEXT_ACTION.md`, `AGENTS.md`, `REAL_WORLD_ACCEPTANCE.md`.

### Stage 1 editor layout parity — 2026-12-14

**Flutter Builder (FlutterFlow-style editor)**
- One editor bar holds undo, redo, page and route, ⌘K command search, Generate Dart, app entry and Run.
- An icon rail switches the left panels.
- The widget catalog has grid and list views and sections.
- The widget tree has guides, collapse and row actions.
- The device canvas has 28 sourced presets, custom size, orientation, zoom and Fit, full screen, frame, status bar, cutouts, safe areas and a keyboard preview.
- Canvas screenshots go through the validated `vibeforge:capture-region` bridge.
- The inspector is tabbed and searchable, with widget names and opacity. Opacity generates `Opacity(...)`.

**Design Studio (Figma-style editor)**
- The Rust core gained line, arrow, polygon, star and section layers, plus page backgrounds.
- The toolbar gained Region and Shape families.
- The properties header gained a zoom menu, with shortcuts.
- With nothing selected, the panel shows Page properties.
- The inspector is in compact sections.

**Checks on Intel**
- Rust 17/17, clippy clean.
- `pnpm test` 124/124, typecheck clean, lint with 0 errors.
- Electron journeys: Design 26, Builder 34 (on two consecutive runs; one earlier run had a flaky timeout), Builder states 5, Shell 6.

**Evidence and ledger**
- The eight reviewed screenshots: [Evidence](../overview/evidence/editor-layout-stage1-intel.md).
- Ledger revision 2026-12-14.43.

**Resume point:** Stage 2 (`ACC-0001`) needs the owner's finance screenshot in the session and Pen/vector paths (`FD-VEC-0006`+).

**Changed files**
- `crates/visual-core/{src/model.rs,src/operations.rs,src/scene.rs,tests/document.rs}`
- `desktop/{main,preload}.cjs`
- `src/app/(app)/{design,flutter-builder}/page.tsx`
- `src/features/design/{client.ts,DesignCanvas.tsx,Inspector.tsx,Panels.tsx,Toolbar.tsx}`
- `src/features/flutter-builder/{client.ts,DeviceCanvas.tsx,LayoutPreview.tsx,Panels.tsx,widget-icons.tsx}`
- `src/lib/{design-commands,design-selection}.ts` and their tests
- `src/lib/flutter-builder/{model,dart,devices}.ts` and their tests
- `scripts/{electron-cdp,desktop-design-e2e,desktop-builder-e2e,desktop-builder-states,desktop-shell-e2e}.mjs`
- The ledger, evidence, and `NEXT_ACTION.md`

### Product experience correction — 2026-12-14

The owner's [correction](../overview/PRODUCT_EXPERIENCE_CORRECTION.md) is registered in AGENTS.md and IMPLEMENTATION_WORKFLOW.md. Browser automation was not connected in this session, so the owner's Figma and FlutterFlow sessions were not inspected directly. The new ledger rows cite the owner's screenshots instead.

- **Frame stability** (`SHELL-0001`). The defect was reproduced in Electron:
  - An `sr-only` legend in the Builder widget panel was positioned against the app-shell root, 1878 px down.
  - That made the `overflow: hidden` shell scrollable.
  - Bringing an inspector field into view scrolled the whole frame up by 253 px and left a blank band at the bottom.
  
  The fix uses `overflow: clip` on html, body and the shell containers, and positioned scroll panels. `scripts/electron-cdp.mjs` now fails any journey whose frame scrolls.
- **Navigation** (`SHELL-0002`, `SHELL-0003`):
  - The sidebar is grouped as Work, Design & Build, Developer Tools, Infrastructure, AI, Library and System.
  - `/flutter` and `/flutter-preview` redirect in `next.config.ts` to Builder surfaces.
  - The command palette opens each surface.
- **One Flutter studio** (`FF-SHELL-0020`):
  - The tabs are Build, Web preview and Devices & SDK. Surfaces stay mounted once opened, so a running preview survives tab switches.
  - Without a project, a launcher offers Create (new `create-project` action running `flutter create` in a chosen folder, with unit tests), Open, Recent and SDK setup.
  - The page bodies moved to `src/features/flutter/DevicesPanel.tsx` and `src/features/flutter-preview/WebPreviewPanel.tsx`.
- **Checks on Intel macOS:**
  - The new `scripts/desktop-shell-e2e.mjs` passes 6 journeys, including a real Flutter Web preview.
  - Builder E2E passes 34 journeys and Design E2E 20, both with the frame guard.
  - Repository tests pass 117/117. Typecheck is clean. Lint has 0 errors and the same 74 warnings.
- **Design Studio without a project** (`FD-SHELL-0012`, in progress):
  - The design home offers New design, Open… and Recent.
  - New designs are drafts in `<profile>/designs`, written on every edit.
  - Open… and Save As… use native dialogs. The main process accepts an external file only after a dialog or from Recent.
  - Recent (`design-recent.json`) survives restarts.
  - A project, when one is open, is an optional source; its existing documents still open.
- **Immersive editor** (`FD-SHELL-0013`, `FD-SHELL-0014`, in progress):
  - An open design hides the app navigation and status bar.
  - The left panel holds the document, the File menu, Pages and Layers. The right panel holds the Design inspector. Cmd+\ toggles the panels.
  - The floating bottom toolbar has tool-family menus and lists only tools that work.
- **Checks:** Design E2E passes 22 journeys, and the design workbench unit tests include drafts, dialog-only file access, Save As and Recent. Repository tests pass 118/118.
- **Ledger:** revision 2026-12-14.41 has 557 rows: 156 implemented and 30 in progress. The new rows cover the shell, the Flutter studio, the editor layout seen in the screenshots, independent design documents, standalone API, Docker diagnosis, and the two acceptance designs.


### Builder page parts — 2026-12-14

- **Floating action button, drawer, end drawer** (`FF-WGT-0012` to `FF-WGT-0014`) with Open drawer, Open end drawer and Close drawers actions. Parent-type messages now use widget labels (Page instead of Scaffold).
- **AppBar** (`FF-WGT-0011`): Show default button, Center title, colors, elevation and up to ten App bar actions with On tap actions. Project issues warn when actions leave an end drawer without a way to open it. 31 Builder unit tests, 100 repository tests, the real Flutter verifier with 43 widget types, and 29 E2E journeys pass on Intel.
- **Page view and Control page view** (`FF-WGT-0015`, `FF-ACT-0018`): the reference page view and indicator properties, the current page as an int widget value, On change, and Previous, Next, First, Last and Jump to. New rows `FF-WGT-0067` to `FF-WGT-0069` track the remaining reference page view features. 32 Builder unit tests, 101 repository tests, 44 widget types in the real Flutter verifier, 32 diagnostics cases and 30 E2E journeys pass on Intel.
- **Page view starter pages and Active page** (`FF-WGT-0069`): a palette insertion creates three pages; the inspector has Add page; Active page on canvas is editor-only. 33 Builder unit tests and 102 repository tests pass.
- **Keep page state alive** (`FF-WGT-0067`): a generated `keep_alive.dart`, written only when used and accepted by the desktop writer as an optional managed file. The real Flutter test, with a negative control, proves swiped-away pages stay built.
- **Page view from an API list** (`FF-WGT-0068`, in progress): one page per item, dots per loaded item, and Last over the loaded extent, tested against the local HTTP fixture. 34 Builder unit tests and 103 repository tests pass.
- **Infinite scroll** (`FF-BACK-0006`, which completes `FF-WGT-0068`): List view, Grid view and Page view load page by page with Next page index, Number of loaded items or a Last response cursor; an empty page ends the list and a failed page shows Retry. The API verifier makes 17 real requests and asserts the exact paging sequence. Pull to refresh is a new row, `FF-BACK-0018`. 35 Builder unit tests and 104 repository tests pass.
- **Pull to refresh** (`FF-BACK-0018`): RefreshIndicator on List view and Grid view queries. A failed refresh keeps the items; an infinite list restarts from page 0, and a generation counter drops stale pages. The API verifier makes 29 real requests. 36 Builder unit tests and 105 repository tests pass.
- **Responsive visibility, breakpoints and canvas devices** (`FF-PROP-0005`, `FF-APP-0012`, `FF-SHELL-0019`): per-widget hidden screen sizes, a generated `responsive.dart` with the theme breakpoints, a Breakpoints panel, and Mobile, Tablet, Tablet landscape and Desktop canvas widths. A page now gets its own message when hidden by a condition, where before it got a broken parent message. 38 Builder unit tests, 107 repository tests and 31 E2E journeys pass.
- **Responsive values** (`FF-PROP-0006`): Mobile, Tablet, Desktop and Wide values for width, height, padding, font size, icon size and spacing, generated as `responsiveValue(context, ...)` and shown on the canvas device switch. 39 Builder unit tests, 108 repository tests, 31 E2E journeys, 29 real API requests and 32 diagnostics cases pass; lint has 0 errors and 74 existing warnings.
- **Persisted app state** (`FF-STATE-0012`): a Persisted checkbox on app variables; generated `AppState` loads from `shared_preferences` before the first page and saves on change, and the package is added through the explicit Add package flow. `scripts/flutter-builder-persist-verify.mjs` runs 4 real widget tests. New row `FF-STATE-0013` tracks Secure Persisted Fields. 39 Builder unit tests, 108 repository tests and 31 E2E journeys pass; lint is unchanged.
- **Secure persisted fields** (`FF-STATE-0013`): an app state setting that stores persisted values with `flutter_secure_storage` and moves plain-preference values over on first start. The persistence verifier now runs 8 real widget tests. Device keychain and keystore runs are still open. 108 repository tests and 31 E2E journeys pass.
- **Action blocks** (`FF-ACT-0008`): App, Page and Component level blocks with typed parameters, an optional return value and Execute action block. They are generated as `ActionBlocks` statics or State methods. The Action blocks panel edits them. The E2E caught a crash when opening an App level block editor (it walked a missing page root), which is fixed. Real Flutter Blocks page tests, 32 E2E journeys and 109 repository tests pass. Early return is the new unknown row `FF-ACT-0019`.
- **Dividers, Transform and Blur** (`FF-WGT-0029`, `FF-WGT-0030`, `FF-WGT-0047`, `FF-WGT-0022`): the reference line styles via a generated `dividers.dart` painter, all four transform types with origin, and child or backdrop blur with clips and a bindable switch. The analyzer caught Containers with only a size (`sized_box_for_whitespace`), so those now generate SizedBox. The real Flutter verifier covers 47 widget types. 110 repository tests and 32 E2E journeys pass.
- **Badge, Tooltip, Progress bar, Count controller and Rating bar** (`FF-WGT-0020`, `FF-WGT-0046`, `FF-WGT-0039`, `FF-WGT-0026`, `FF-WGT-0040`): reference properties through generated helpers (`badges.dart`, `tooltips.dart`, `progress_bars.dart`, `count_controls.dart`, `rating_bars.dart`), each written only when used. Count controller and Rating bar are full inputs with widget state, On change, Set form field and Reset form field. A display-only Rating bar keeps no field, and form actions on it are refused. Real Flutter tests found two issues, both fixed: the tooltip hide timer now starts at release, as in Flutter's Tooltip, and the linear progress label no longer sizes the bar. The analyzer caught a mistyped Set form field value on the new inputs, also fixed. The verifier covers 52 widget types. 113 repository tests and 32 E2E journeys pass; one earlier E2E run timed out once focusing the palette search and passed on rerun. Remaining reference details are tracked as `FF-WGT-0070` to `FF-WGT-0072`.
- **Mouse region and Timer** (`FF-WGT-0037`, `FF-WGT-0058`):
  - Mouse region runs actions On mouse enter and exit, with cursor and opacity.
  - Timer counts down, or counts up with an optional end; runs On timer end; and takes the new Start, Stop and Reset timer action. Its generated `timers.dart` controller counts ticks, so it does not drift, and is disposed with the page.
  - The generated-app test in the E2E found a real layout error: a Mouse region without a child fills its parent and overflows a Column. Project issues now flag it, and the diagnostics verifier confirms four new real Flutter cases (36 in total).
  - The E2E's generated tests now render at 800 by 2400, because the UI-built Home page outgrew 1800.
  - Results: verifier 54 widget types, 115 repository tests, 33 E2E journeys; lint unchanged at 0 errors and 74 warnings.
  - Flake: one more E2E run timed out at the component child-widgets journey, and the next run passed.
- **Flippable card and Expandable** (`FF-WGT-0034`, `FF-WGT-0033`):
  - A new fixed-slot registry rule backs the reference slots: Card front and Card back; Header, Collapsed view and Expanded view.
  - Palette insertion creates the slots. Deleting, duplicating or moving a slot is refused.
  - Edit back of card, Active view and slot selection switch the canvas.
  - Generated `flip_cards.dart` turns in 3D and keeps both sides. Generated `expandables.dart` cross-fades the views and toggles from the icon, header or body.
  - The diagnostics verifier now adds starter slots and confirms 37 real Flutter cases.
  - Results: verifier 61 widget types (including the slot types), 116 repository tests, 34 E2E journeys. That makes two timeouts, both in journeys 20 to 21, which today's changes do not touch. This is worth watching.
- Evidence: 98 repository tests, 28 Builder E2E journeys, `flutter-builder-verify.mjs` (42 widget types, 9 routes), the diagnostics verifier and the API verifier. Lint is unchanged at 74 warnings.

### Builder gradients and shadows — 2026-12-14

- **Gradients and box shadows** (`FF-PROP-0008`, `FF-PROP-0011`) on Container, with an ordered color-stop editor. The real Flutter test samples rendered pixels.
- Evidence: 97 repository tests, 27 Builder E2E journeys, `flutter-builder-verify.mjs`, the diagnostics verifier and the API verifier. Lint is unchanged at 74 warnings.

### Builder page parameters — 2026-12-14

- **Page parameters** (`FF-SHELL-0007`). Pages declare typed parameters, optionally required; Navigate actions pass values, and generated pages read them from route arguments or URL queries.
- The E2E `fill` and palette helpers now wait for focus before typing, which turns a lost click into a named timeout.
- Evidence: 96 repository tests, 26 Builder E2E journeys, `flutter-builder-verify.mjs` (39 widget types, 3 components, a deep-link test), the diagnostics verifier and the API verifier. Lint is unchanged at 74 warnings.

### Builder widget builders — 2026-12-14

- **Widget builders** (`FF-STATE-0011`). Components declare widget builders with typed values; placeholders pass values from the component scope, and each instance chooses a compatible component. Generated as nullable `Widget Function(...)` fields.
- Evidence: 95 repository tests, 25 Builder E2E journeys, `flutter-builder-verify.mjs` with 39 widget types and 3 components, the diagnostics verifier (29 cases) and the API verifier. Lint is unchanged at 74 warnings.

### Builder child widgets — 2026-12-14

- **Child widgets** (`FF-STATE-0010`). Components declare child widgets with placeholders; each instance supplies its own widget, built in the instance's page. Generated as nullable `Widget` fields.
- Evidence: 94 repository tests, 24 Builder E2E journeys, `flutter-builder-verify.mjs` with 38 widget types, the diagnostics verifier (29 cases) and the API verifier. Lint is unchanged at 74 warnings.

### Builder component callbacks — 2026-12-14

- **Component callbacks** (`FF-STATE-0009`). Components declare named callbacks with typed values. Execute callback runs the instance's handler, which reads the values as outputs. Generated as nullable async function fields.
- Evidence: 93 repository tests, 23 Builder E2E journeys (now including a callback handled with a snack bar), and both Flutter verify scripts. Typecheck is clean; lint is unchanged at 74 warnings.

### Builder components — 2026-12-14

- **Components** (`FF-STATE-0008`, `FF-STATE-0003`). Components can be created from the Components list or with Convert to component. Each has typed parameters with defaults and its own state. Instances pass fixed values, variables or list item fields. Generation writes `lib/vibeforge/components/<name>_widget.dart`. Self-containment and page references are refused.
- Actions inside a repeated child can read the current item's fields.
- Evidence: 92 repository tests, 23 Builder E2E journeys, and `flutter-builder-verify.mjs` with 36 widget types, 8 routes and 2 components. `flutter-builder-api-verify.mjs` repeats a stateful component per item. Lint is unchanged at 74 warnings.

### Builder API lists — 2026-12-14

- **Repeat for API list** (`FF-BACK-0004`). List-capable widgets repeat their child for each item of a List JSON path, loaded once per page in a cached `FutureBuilder`. Children bind to item fields.
- Evidence: 89 repository tests, 22 Builder E2E journeys (the list built in the UI loads real data in its widget test), and `scripts/flutter-builder-api-verify.mjs`.

### Builder API calls — 2026-12-14

- **API calls and groups** (`FF-BACK-0001` to `0003`, `FF-ACT-0007`). The editor defines calls with variables, headers, query, JSON body and typed JSON paths, tests them through the API Workbench transport and suggests paths. An API call action exposes Succeeded, Status code, Body and each path to later actions.
- **Dart.** `lib/vibeforge/api_calls.dart` uses `package:http`. Generation waits until the user adds `http` from the report (`flutter pub add`, with pubspec backup and restore).

Evidence:
- 88 repository tests.
- 22 Builder E2E journeys.
- `scripts/flutter-builder-api-verify.mjs` sends real requests from widget tests.

### Builder confirm dialogs and action outputs — 2026-12-14

- **Confirm dialog.** A Show confirm dialog action awaits the user's choice and stores it as a named bool output (`FF-ACT-0003`, `FF-ACT-0017`). Later actions and nested branches read it; it is out of scope outside its list.
- **Rename.** Renaming the output updates every action that reads it.
- **Dart.** The output is declared only when read, and a `mounted` check follows the await.

Evidence:
- 86 repository tests.
- 21 Builder E2E journeys; Design E2E passes 20 after the harness scroll change.
- The real Flutter signup test confirms, cancels and dismisses.

### Builder project issues — 2026-12-14

- **Diagnostics.** `diagnose()` reports layouts that Flutter rejects at runtime: flex in unbounded axes, unbounded lists and grids, Stack expand, AspectRatio, and width-hungry inputs.
- **UI.** The Issues panel jumps to the widget; the tree and canvas mark it.
- **Real Flutter check.** A 29-case fixture shows a layout error on exactly the 17 flagged pages and none on 12 valid near-misses. It also proved that a Slider is fine in a Row, so that refusal was removed.

Evidence:
- 85 repository tests.
- 20 Builder E2E journeys.
- `scripts/flutter-builder-diagnostics-verify.mjs` passes.
- `FF-SHELL-0018` is implemented on Intel. Ledger revision 2026-12-14.12.

### Builder forms and validation — 2026-12-14

- **Form widget and rules.** A Form widget, with the reference's text field rules: Required, min and max characters, a Username, Email, Website or Custom Regex validator, and Automatically validate. Rules outside a Form are refused.
- **Form actions.** Validate form stops the remaining actions on failure. Set form field writes any input, clamped or kept among its options. Reset form field restores one field.
- **Generated code.** A `TextFormField` with a braced validator, and a keyed Form inside a source-map `KeyedSubtree`.

Defects found and fixed:
- Generated single-line `if … return` statements were wrapped by the formatter, which then broke the analyzer's brace lint; they are always braced now.
- The UI-built home page overflows 800×600, so the widget tests use a taller surface; the editor should flag this (next row).

Evidence:
- Repository tests: 84/84. Typecheck and lint pass (0 errors, 74 warnings).
- Real Flutter SDK: 35 widget types and 7 routes; a register test runs every rule, set and reset.
- Builder E2E: 19 journeys.
- `FF-WGT-0057` and `FF-ACT-0011` to `FF-ACT-0013` are implemented on Intel. Ledger revision 2026-12-14.11.

### Builder conditions, dialogs, input events and page load — 2026-12-14

- **Actions.** Conditional actions with and/or comparisons and nested If true / Otherwise lists, alert dialogs that later actions wait for, and an On page load list per page.
- **Inputs.** Inputs fire On change (and On submit for text fields), and their current values can feed any action value or comparison.
- **Generated code.** Input field names are assigned before generation, so actions can read inputs anywhere on the page.
- **Safety.** Deleting an input that an action reads is refused, and copies remap their own reads.

Defects found and fixed:
- Nested action lists overflowed the Properties panel, because a fieldset keeps its content's minimum width.
- The E2E harness now scrolls a control into view only when a scroll container clips it; scrolling covered canvas elements had broken a Design drag.

Evidence:
- Repository tests: 83/83. Typecheck and lint pass (0 errors, 74 warnings).
- Real Flutter SDK: six pages; a signup test runs page load, both branches, a nested condition after a dialog, On change, On submit and a checkbox written to app state.
- Builder E2E: 18 journeys. Design E2E: 20 journeys.
- `FF-ACT-0002`, `FF-ACT-0004`, `FF-ACT-0010` and `FF-STATE-0004` are implemented on Intel. Ledger revision 2026-12-14.10.

Files:
- `src/lib/flutter-builder/{logic,model,dart}.ts` and test
- `src/features/flutter-builder/LogicPanels.tsx`, `src/app/(app)/flutter-builder/page.tsx`
- `scripts/{flutter-builder-verify,desktop-builder-e2e,electron-cdp}.mjs`
- Ledger, evidence and screenshot `flutter-builder-logic-intel.png`

### Builder state, bindings and actions — 2026-12-14

The State panel adds typed page and app variables. Page variables become fields of a stateful page. App variables generate `lib/vibeforge/app_state.dart`, a `ChangeNotifier` singleton that pages listen to. Text, Button label, Image URL and input initial values bind to variables of a compatible type, and any eligible widget can be shown only when a bool variable is true. Each Button holds an ordered On tap action list: navigate, back, update state (set, increment, decrement, toggle) and snack bar. Renames rewrite references. A type change or delete of a variable that is in use is refused.

Defect found and fixed:
- The E2E widget test escaped a JavaScript interpolation, so the generated test failed analysis.

Evidence:
- Repository tests: 82/82.
- Typecheck and lint pass (0 errors, 74 warnings).
- Real Flutter SDK: 34 widget types across five pages; a state test drives page and app state, visibility and a snack bar.
- Builder E2E: 17 journeys. The UI-bound button increments a page counter by 2 in a real widget test.
- `FF-STATE-0001`, `FF-STATE-0002`, `FF-ACT-0001` and `FF-PROP-0007` are implemented on Intel. Ledger revision 2026-12-14.9.

[Evidence](../overview/evidence/flutter-builder-intel.md)

Files:
- `src/lib/flutter-builder/{logic,model,dart}.ts` and test
- `src/features/flutter-builder/{LogicPanels,Panels,LayoutPreview}.tsx`, `src/app/(app)/flutter-builder/page.tsx`
- `desktop/flutter-builder.cjs`, `scripts/{flutter-builder-verify,desktop-builder-e2e}.mjs`
- Ledger, evidence and screenshot `flutter-builder-state-intel.png`

### Builder form inputs and stateful pages — 2026-12-14

Ten input widgets were added: TextField, Switch, SwitchListTile, Checkbox, CheckboxListTile, Checkbox group, Radio buttons, Choice chips, Dropdown and Slider. A page that contains inputs now generates as a StatefulWidget, with fields named by type and order and disposed text controllers. Radio buttons use `RadioGroup` and Switch uses `activeTrackColor`, so the analyzer stays clean. The registry refuses widgets that need a bounded width as direct children of a Row. Palette search ranks names that start with the query first.

Defects found and fixed:
- Preview text inherited the app theme's light color.
- An E2E right-click could race the picker's closing overlay.

Evidence:
- Repository tests: 81/81.
- Typecheck and lint pass (0 errors, 74 warnings).
- Real Flutter SDK: 34 widget types; a widget test drives every input.
- Builder E2E: 16 journeys. The UI-built stateful home page passes `flutter analyze` and `flutter test`.
- `FF-WGT-0042` and `FF-WGT-0048` to `FF-WGT-0056` are implemented on Intel.

[Evidence](../overview/evidence/flutter-builder-intel.md)

Files:
- `src/lib/flutter-builder/{model,dart}.ts` and test
- `src/features/flutter-builder/{Panels,LayoutPreview}.tsx`
- `scripts/{flutter-builder-verify,desktop-builder-e2e}.mjs`
- the ledger and evidence pages

### Builder per-side padding and per-corner radii — 2026-12-14

Container, Padding and Card keep each uniform padding, margin and corner radius value and add nullable per-side or per-corner overrides, so saved apps stay valid. A toggle in the inspector reveals the four fields. Generated Dart switches between `EdgeInsets.all` and `fromLTRB`, and between `BorderRadius.circular` and `only`.

Evidence: repository tests 80/80; typecheck and lint pass (0 errors, 74 warnings); the real Flutter SDK measures the offsets and radii; the Builder E2E passes 15 journeys. `FF-PROP-0010` is implemented on Intel, and evidence is added to `FF-PROP-0001`.

Files:
- `src/lib/flutter-builder/{model,dart}.ts` and test
- `src/features/flutter-builder/{Panels,LayoutPreview}.tsx`
- `scripts/{flutter-builder-verify,desktop-builder-e2e}.mjs`
- the ledger and evidence pages

### Builder wrap, unwrap, copy and paste with a widget context menu — 2026-12-14

Cmd/Ctrl+B opens a Wrap with picker that lists only legal wrappers; the reference documents Cmd+B for wrapping. The new `unwrapWidget` operation replaces a widget with its children. The new `insertTree` operation pastes a copied subtree with fresh IDs, into the selected container or after the selection. The tree rows and the preview share a right-click menu: Wrap with, Unwrap, Copy, Cut, Paste, Duplicate, Move and Delete.

Evidence: repository tests 79/79; typecheck and lint pass (0 errors, 74 warnings); the Builder E2E passes 14 journeys. New ledger rows `FF-SHELL-0014` to `FF-SHELL-0017` are implemented on Intel. The unwrap and paste bindings are recorded as unknown in the reference. [Evidence](../overview/evidence/flutter-builder-intel.md)

Files:
- `src/lib/flutter-builder/model.ts` and test
- `src/app/(app)/flutter-builder/page.tsx`
- `scripts/desktop-builder-e2e.mjs`
- the ledger and evidence pages

### Builder drag and drop, layout widget catalog, Design layer drag and drop — 2026-12-14

Flutter Builder now supports drag and drop. A widget dragged from the palette onto the preview or a tree row is inserted there, and tree rows can be dragged to reorder or reparent them. Each drop is planned as one validated operation, with before, after or inside hints, and an illegal drop is refused. Ten layout widgets were added with real Dart and preview support: Stack, Positioned, Align, ListView (vertical, and horizontal with a bounded height), GridView, Wrap, Card, Flexible, Spacer and AspectRatio. Registry checks refuse property combinations that Flutter rejects at runtime. Design Studio layer rows can be dragged above, below or into frames and groups, keeping each layer's canvas position.

Evidence:
- Repository tests: 78/78.
- Typecheck and lint pass (0 errors, 74 pre-existing warnings).
- `flutter-builder-verify` passes on all 24 widget types: analyze, format, and a widget test that measures real layout geometry.
- Builder E2E: 13 journeys.
- Design E2E: 20 journeys.
- The E2E runs found a lost drag release, a harness launch race and a collapsed grid-cell preview; all three are fixed.

Ledger changes:
- Implemented on Intel: `FF-SHELL-0004`, `FF-WGT-0008`, `FF-WGT-0009`, `FF-WGT-0010`, `FF-WGT-0019`, `FF-WGT-0024`, `FF-WGT-0029`, `FF-WGT-0043` and `FF-PROP-0018`.
- New rows for Positioned, Align and Wrap.
- Layer drag and drop is recorded on `FD-HIER-0018`.

Evidence pages: [Builder](../overview/evidence/flutter-builder-intel.md), [Design](../overview/evidence/design-editor-intel.md).

Files:
- `src/lib/flutter-builder/{model,dart}.ts` and test
- `src/features/flutter-builder/{Panels,LayoutPreview}.tsx`
- `src/app/(app)/flutter-builder/page.tsx`
- `scripts/{flutter-builder-verify,desktop-builder-e2e,electron-cdp}.mjs`
- `src/lib/design-selection.ts` and test
- `src/features/design/Panels.tsx`
- `src/app/(app)/design/page.tsx`
- the ledger and evidence pages

### Design Studio groups, frame selection and clipping — 2026-12-14

The shared Rust document gained a group kind that always fits its children, `groupNodes` and `ungroupNode` operations, and frame `clipsContent` with clip-aware scene output and hit testing. Design Studio groups (Cmd/Ctrl+G), ungroups (Shift+Cmd/Ctrl+G), frames a selection (Option/Alt+Cmd/Ctrl+G), selects through groups with Cmd/Ctrl-click deep select and double-click to enter, clips frame content by default, and places shapes drawn inside a frame into it. Rust 15/15 with clippy clean, repository tests 75/75, typecheck, lint (0 errors, 74 pre-existing warnings), engine smoke and 19 Electron journeys passed. `FD-HIER-0004`, `FD-HIER-0007`, `FD-HIER-0008` and `FD-HIER-0014` are implemented on Intel. [Evidence](../overview/evidence/design-editor-intel.md)

Files: `crates/visual-core/src/{model,scene,operations,lib}.rs`, `crates/visual-core/tests/document.rs`, `src/lib/design-{selection,commands}.ts` and test, `src/features/design/{client.ts,DesignCanvas,Inspector,Panels}.tsx`, `src/app/(app)/design/page.tsx`, `scripts/desktop-design-e2e.mjs`, the ledger and evidence.

### Design Studio multi-selection and alignment — 2026-12-14

Design Studio selects several layers by Shift-click, Cmd/Ctrl-click and range-click in the layer list, by marquee, and by Cmd/Ctrl+A. Delete, duplicate, nudge, visibility, lock, stacking, flip and drag-move act on the whole selection as one undo step. Align (six edges and centers) and distribute spacing work from a new alignment bar, Option/Alt shortcuts and the context menu. 8 new unit tests; the Design E2E grew to 16 journeys and passed; repository tests 72/72, typecheck and lint (0 errors, 74 pre-existing warnings) passed. Ledger `FD-HIER-0002`, `FD-HIER-0003`, `FD-GEO-0005` and `FD-GEO-0006` are implemented on Intel. [Evidence](../overview/evidence/design-editor-intel.md)

Files: `src/lib/design-selection.ts` and test, `src/lib/design-commands.ts`, `src/features/design/{DesignCanvas,Panels,Inspector}.tsx`, `src/app/(app)/design/page.tsx`, `scripts/desktop-design-e2e.mjs`, the ledger and evidence.

### Flutter Builder core — 2026-12-14

The Flutter Builder now edits a versioned app document in the opened Flutter project and generates real Dart into `lib/vibeforge`. It has 14 widgets with typed, validated properties, page routes and a start page, a searchable palette, a widget tree, an inspector, undo and redo, and Button navigation. Hand-edited generated files block writes until the user chooses to replace them with a backup. An 11-journey Electron E2E builds an app through the UI, then `flutter analyze` reports no issues and a widget test taps the UI-built button to reach the second page. The every-widget fixture also passes analyze, format and tests. The E2E caught and fixed a crash when selecting a conflicting file. Repository tests 64/64, typecheck, lint (0 errors) and `pnpm build` passed. Design Studio's 13 journeys still pass on the shared harness. 30 Builder ledger rows moved forward (19 implemented, 11 in progress); none is `verified`. [Evidence](../overview/evidence/flutter-builder-intel.md)

Files: `src/lib/flutter-builder/{model,dart}.ts`, `src/lib/flutter-builder.test.ts`, `desktop/flutter-builder.cjs` and test, `desktop/snapshot-history.cjs`, `desktop/{main,preload}.cjs`, `src/features/flutter-builder/{client.ts,Panels.tsx,LayoutPreview.tsx}`, `src/app/(app)/flutter-builder/page.tsx`, `src/app/(app)/layout.tsx`, `src/components/layout/Sidebar.tsx`, `scripts/{electron-cdp,desktop-builder-e2e}.mjs`, `scripts/flutter-builder-verify.mjs`, `scripts/desktop-design-e2e.mjs` (moved onto the shared harness), `package.json` (packaged file list), `tsconfig.json` (`allowImportingTsExtensions` for the shared model imported by Node tests), the ledger and evidence.

### Design Studio editing core and continuous execution protocol — 2026-12-14

The owner made continuous execution standing policy. It is registered once in [IMPLEMENTATION_WORKFLOW.md](IMPLEMENTATION_WORKFLOW.md#owner-continuous-execution-protocol-december-14) and linked from `AGENTS.md` and `RECOVERY.md`.

Design Studio gained undo and redo through the engine's validated snapshot restore, layer visibility, lock, opacity, rotation, flip, corner radius, stroke and text style in the shared Rust document, world-transform rendering and hit testing, resize and rotate handles, inline text editing, keyboard shortcuts, context menus, a nested layer tree, and page rename, delete and reorder. 13 Electron journeys driven through Chrome DevTools Protocol input passed on Intel, with every assertion read from the saved file. Rust 12/12, repository tests 52/52, typecheck, lint (0 errors) and `pnpm build` passed. 27 ledger rows moved forward; none is `verified` while Apple Silicon, Windows and native reference observation remain open. [Evidence](../overview/evidence/design-editor-intel.md)

Files: `crates/visual-core/src/{model,scene,operations}.rs`, `crates/visual-core/tests/document.rs`, `desktop/design-workbench.cjs`, `desktop/design-workbench.test.cjs`, `scripts/desktop-design-smoke.cjs`, `scripts/desktop-design-e2e.mjs`, `src/lib/design-{commands,geometry}.ts` and tests, `src/features/design/{client.ts,DesignCanvas,Inspector,Panels,DesignMenu}.tsx`, `src/app/(app)/design/page.tsx`, `AGENTS.md`, `docs/agent/{IMPLEMENTATION_WORKFLOW,RECOVERY,SESSION,NEXT_ACTION}.md`, the ledger and evidence.

### Native workbench integration — 2026-12-14

The Intel test installer includes the Rust visual core and working Design Studio, Docker Compose inventory, Flutter Devices, Flutter Web Preview and API Workbench slices. Native tests saved and reopened a two-page design, inspected a Compose container, ran Flutter Doctor, used a button in a real embedded Dart application, and sent GET and JSON POST to an isolated HTTP fixture. The production build, 40 Node tests, eight Rust tests and packaged regression smoke passed. The installer checksum passed. The compressed DMG is 146,975,633 bytes. The idle-memory, cross-platform and complete product gates remain active. [Acceptance evidence](../overview/evidence/native-product-workbenches.md)

Changes for this checkpoint include `crates/visual-core/`, `desktop/{after-pack,api-workbench,design-workbench,docker-inventory,flutter-devices,flutter-web-preview,main,preload,resource-monitor.test}.cjs`, workbench adapter tests, `src/app/(app)/{api-workbench,design,docker,flutter,flutter-preview}/`, `src/features/{api-workbench,design,flutter,flutter-preview}/`, navigation and layout, `scripts/{build-visual-core.cjs,desktop-design-smoke.cjs,desktop-docker-fixture.mjs}`, verification and release build steps, the installer footprint evidence, and the agent instructions and ledger. The existing checked-in release pipeline still owns publication. Local Rust tooling is isolated from the workstation shell configuration.

### Parallel product execution authorized — 2026-12-13

The owner directed the agent to keep the desktop measurements and targets active while implementing independent product capabilities. The instruction chain now treats missing platform or live service evidence as a verification blocker for the affected scenario. Schema and bridge contracts, integrated UI and device adapters are being implemented in separate source areas under one desktop integration owner.

### Master contract activation and Intel optimization — 2026-12-13

Started on `main` at `2e6ce31ec08b6f649194f212fb42a8b119161293`, matching upstream HEAD. The only initial untracked file was the owner's contract. It was moved byte-for-byte to its canonical path and registered in the agent instruction chain. The release baseline is 0.1.18. The installed 0.1.17 universal app was left intact. The parity ledger has 516 initial scenarios and explicit reference gaps.

The first Intel package measurement showed 177,633,268 compressed DMG bytes and 473,052,444 extracted app bytes. The optimized artifact used 149,725,677 and 352,157,589 bytes respectively. Median process-tree RSS fell from 462,472 to 429,620 KiB and median first renderer request from 2,040 to 1,831 ms. Startup and first-settle CPU fell from 4.47 to 3.68 CPU seconds. Idle CPU was effectively unchanged. Slowest renderer startup and idle memory remain above the contract targets. [Raw evidence and reproduction](../overview/evidence/desktop-intel-optimization.md)

The package hook removes foreign PTY binaries while preserving the Darwin helper on both architectures. Staging excludes local credentials and workspace state. Existing MCP runtime configuration now belongs in desktop user data, with migration when a legacy bundle-local configuration is present at launch. The local server supplies an instance proof, startup probes run closer together, and unused routes no longer preload eagerly. The isolated packaged smoke passed on Intel outside the checkout.

Files changed in this slice include `AGENTS.md`, `INDEX.md`, `README.md`, `.claude/CLAUDE.md`, `.cursor/rules/vibeforge.mdc`, `docs/agent/{AI,IMPLEMENTATION_WORKFLOW,MASTER_PROMPT,RECOVERY,SESSION,NEXT_ACTION}.md`, `docs/architecture/system-architecture.md`, `docs/overview/{vision,product-requirements,VIBEFORGE_MASTER_CONTRACT,FEATURE_PARITY_LEDGER}.md`, `docs/overview/FEATURE_PARITY_LEDGER.json`, `docs/overview/evidence/`, `desktop/{after-pack,main,stage-server,update-assets,update-assets.test}.cjs`, `scripts/{desktop-footprint,desktop-runtime-benchmark,desktop-packaged-smoke,desktop-native-mac}.mjs`, `.github/workflows/desktop-native-verification.yml`, `package.json`, `next.config.ts`, `src/app/api/{mcp,system/desktop-ready}/route.ts`, and `src/components/layout/Sidebar.tsx`.

### On-demand workbenches and resource attribution — 2026-12-13

The Intel installer was mounted and copied to a temporary install location. The extracted build passed the isolated packaged smoke. Three fresh-profile runs after deferring workspace chat, bottom panels, Markdown and provider startup took 1.53 to 1.85 seconds at the renderer request proxy. Median RSS was 422,728 KiB. These measurements still leave the idle memory target open. [Follow-up Intel evidence](../overview/evidence/desktop-intel-optimization.md)

The Docker workbench discovers existing contexts and inspects local containers through narrow desktop IPC. The installed Docker CLI accepted the Unix-socket fixture. The native workbench showed container and redacted inspection fields, cleared them when switching contexts, and restored its saved selection on restart. The actual OrbStack engine was stopped and reported offline. The global context remained unchanged. [Docker evidence](../overview/evidence/docker-intel-inventory.md)

Settings now samples app-owned Electron processes and the Next server on demand. The native Intel candidate showed Desktop, GPU, Network Service, Renderer and Workspace server with real CPU and resident memory. Closing the card unmounted its sampling query. The `Cmd+J` crash was reproduced, traced to the command palette, and verified fixed. The native palette opened Docker with `Cmd+Shift+P`. The latest packaged smoke passed all 20 additional PTY lifecycles and verified release of each stream. An unrelated loopback service failed the app instance proof. [Native evidence](../overview/evidence/desktop-intel-resources-and-shortcuts.md)

Additional files in this slice include `desktop/{docker-inventory,docker-inventory.test,resource-monitor,resource-monitor.test,server-resource-sampler,main,preload,stage-server}.cjs`, `src/app/(app)/{layout,workspace/page,docker/page,settings/page,settings/DesktopResourceUsage}.tsx`, `src/app/(app)/workspace/components/WorkspaceBrowser.tsx`, `src/components/{layout/Sidebar,layout/CommandPalette,ui/command}.tsx`, `src/stores/ui.store.ts`, `scripts/desktop-docker-fixture.mjs`, `package.json`, `docs/ai/project-context.md`, and the parity ledger and evidence. The local memory bank now links the canonical checkpoint.

### Connection screens and delete confirmation — 2026-12-13

VPS and database screens keep their layout while a connection opens. Monitoring can be paused and resumed, and Test connection, Save, and Connect show a busy state. A failed database connection names the reason instead of a blank failure. Delete confirmation uses the dark dialog and does not shift the page. Deleting the open project closes that workspace folder. A task can be deleted from its editor.

The installed app can reject every database connection with a plain server error while SSH still works. The database route loads the MySQL driver even for PostgreSQL, and that driver was packaged without `sql-escaper`. PostgreSQL now loads its own driver first. The MySQL driver loads only for a MySQL connection, and the desktop packager copies that driver's dependencies into the app.

Delete confirmation is a theme dialog. SweetAlert is no longer a dependency. A database can connect directly or through a saved VPS without opening the VPS screen. Deleting a project closes that folder in the workspace.

### One project per window, and runnable task, planner, schedule — 2026-12-13

The project list can hold more than one workspace. The empty workspace keeps the normal sidebar and does not add a menu button. Clone starts from a GitHub repository list, then asks for a destination folder. Planner output and saved plans are written in plain language. A running task writes what it is doing onto its card, and the finished card keeps that report. The workspace explorer uses the Material Icon Theme, a hover toolbar, and Outline and Timeline sections. A finished task stores a plain report on its kanban card. Clicking a task in the workspace opens that card. The editor can format the open file with Prettier. Task, plan, and schedule lists load further pages as you scroll. The chat composer is one row: Agent, Plan, Ask, or Debug, a short Auto or Read only chip, and a short model name. The @ button sits beside Send. On an empty agent the mention list opens under the composer. New Agent adds another tab even when the current agent has no prompt yet. The desktop package copies Material Icon Theme and Prettier into the app server so a fresh install can show file icons and format files. Connection files stay in the operating system user-data folder, so installing a newer build on the same computer keeps NocoDB, providers, VPS, and databases. Version is 0.1.18. The bottom panel uses Problems, Output, Debug Console, Terminal, and Ports, with a problem count, a filter field, and the view icons on that bar.

### Cursor-style shell layout — 2026-12-13

The app sidebar uses smaller rows, Work / Remote / AI / Library / System groups, a menu filter, and a scrollable list. VPS and Database headers stay on the same line as the logo bar. Source Control puts stage, unstage, and discard on the section headers as icons. Workspace Search searches file contents with replace, match options, and include/exclude filters. Markdown files open in a rendered preview, with a Markdown source view beside it.

### Retry a failed release on the same version — 2026-12-13

The Mac merge rejected `node-pty`'s `spawn-helper` because that binary has no `.node` or `.dylib` suffix. `x64ArchFiles` now includes it. `pnpm release` replaces an unpublished tag instead of requiring a higher version. `v0.1.17` is the current version and its Mac job failed before this fix.

### Mac universal package links — 2026-12-13

`desktop/stage-server.cjs` now copies the traced `mysql2`, `pg`, `ssh2`, and `node-pty` folders into the desktop server instead of leaving links back to `.next/standalone`. Those links made the Intel and Apple Silicon file lists disagree, so the universal Mac build stopped before publish. The `v0.1.17` tag was already pushed and its Mac job failed.

### Saved VPS and database reconnect — 2026-12-13

Opening Database or VPS restores the last saved profile and connects with the stored login. The editor is only for an actual change, and a blank password keeps the stored one. The YourDatabase VPS and its PostgreSQL database `your_db` are saved in the desktop connection file. The tunnel reaches schema `public`. Queries stay read-only until that option is turned off.

Changed files

- `src/features/remote/client.ts`, `src/features/remote/ConnectionProfiles.tsx`, `src/features/terminal/TerminalWorkbench.tsx`, `src/app/(app)/database/page.tsx`, and `src/app/(app)/vps/page.tsx`.

### Source Control, workspace panels, and live database validation — 2026-12-13

Source Control puts stage, unstage, and discard on the Staged Changes, Changes, and Untracked headers as icons. Discard retains the index, confirms whether to include untracked files, and leaves a recoverable Git stash. The lazy-loaded history renders colored branch and merge lanes with commit metadata. Git Diff opens the active changed file or the first available change and can select staged, working tree, and untracked variants.

Output streams workspace tasks and agent commands. Problems shows Monaco markers and parsed Dart, Flutter, and TypeScript diagnostics and opens the affected location. Agent Logs lists runs and tool outcomes from local chat history, grouped by project. The bottom panel closes independently of shell sessions. Chat no longer creates debug artifacts in the Git working tree.

Database now supports connection URI imports, Unix sockets, a custom TLS CA, connection tests before save, SSH key passphrases, and an available system SSH agent. The PostgreSQL and MySQL/MariaDB browser groups supported objects and shows indexes, constraints, and triggers. The query tool supports selection, EXPLAIN, session history, and CSV export of displayed rows.

Mac Intel desktop evidence

- The Git fixture included staged, unstaged, and untracked changes plus a merge. Desktop actions and packaged API checks verified bulk stage/unstage, stash-backed discard with staged work preserved, and correct diffs for each file state. The graph was inspected visually.
- A real Dart analysis run produced a type error in Output and Problems. Selecting the problem opened Monaco at line 1, column 27. The packaged runner also stopped a process before its delayed write. A Debug fixture produced a command failure visible in the Agent Logs and Agent commands output channels.
- The VPS application configuration supplied valid credentials. The packaged UI reached the real PostgreSQL server through SSH, opened `public` and table metadata, and ran a constant read-only query. No production writes were made. The live test profiles were removed from isolated application data.
- Packaged tests covered MySQL pre-save connection and metadata, MariaDB queries, both Unix socket transports, and PostgreSQL custom-CA TLS with an untrusted-CA failure case. Desktop UI verified URI import and the MySQL Test connection button.
- The production build, TypeScript, and 16 automated tests passed. ESLint reported 0 errors and 69 warnings. The tested build was installed in `/Applications/VibeForge.app`. The previous build is retained in `release/workspace-panels/previous-installed/`.

Changed files

- Git and panel UI — `src/app/(app)/workspace/{page.tsx,components/GitDiffPanel.tsx,components/GitHistory.tsx,components/GitSourceControl.tsx,components/WorkspaceRunPanels.tsx}`, `src/app/api/workspace/git/{action,status}/route.ts`, and `src/lib/git-parse.ts`.
- Output, diagnostics, and logs — `src/app/api/workspace/terminal/run/route.ts`, `src/app/api/ai/chat/route.ts`, `src/stores/workspace.store.ts`, `src/lib/workspace-diagnostics.ts`, and `src/lib/workspace-diagnostics.test.ts`.
- Database and SSH — `src/app/(app)/database/page.tsx`, `src/app/api/remote/database/route.ts`, `src/features/remote/{client.ts,ConnectionProfiles.tsx}`, `src/lib/remote/{profiles,database,ssh}.ts`, and `src/lib/database-read-only.ts`.
- Documentation — `README.md`, `docs/agent/NEXT_ACTION.md`, and `docs/agent/SESSION.md`.

### Workspace, SSH, and database workbenches — 2026-12-13

The workspace hamburger opens the app sidebar. Plan, Ask, and Debug have separate visual treatments, and Build uses the edited draft from its own chat. Changed-file cards open Monaco on the edited line. Agent command output streams into the terminal panel alongside independent interactive shells. Source Control loads its branch graph on demand and folds staged, modified, and untracked files independently.

VPS and Database live in the sidebar. VPS profiles pin SSH host keys and expose interactive shell tabs, a process monitor, and Linux resource snapshots. Database profiles connect directly or via a saved VPS and open PostgreSQL/MySQL schemas, relations, routines, and SQL results. Read-only query mode runs in a read-only transaction and rejects statements that could otherwise commit writes or export server-side files.

| Scenario | Mac desktop evidence |
|---|---|
| Chat and editor | Saved and tested a local provider with NocoDB off. The fixture received the edited Plan in Build. The draft survived switching chats. Ask blocked edits and shell commands. Debug showed the failed command and its patch. The chat card selected line 90 in Monaco. Allow and Skip applied only the approved edit. Stop and switching chats ended the slow provider requests within about 1.2 and 1.5 seconds. |
| Terminal and Git | Two native PTYs ran concurrently with independent directories. Verified input, resize, and Ctrl+C. Desktop UI showed Agent output and separate shell tabs. Verified collapsible Git sections, staging and unstaging a filename with spaces, opening a staged diff, and merge/branch lanes in the on-demand graph. |
| Live VPS | Verified fingerprint enforcement, password login, interactive `whoami`, live resource metrics, and `htop` in a separate tab. A mismatched host key was rejected before authentication. |
| Database | Separate PostgreSQL and MySQL containers passed direct and SSH tunnel tests, including schema discovery, table columns, view and function catalogs, routine definitions, SQL results, and read-only DML/DDL rejection. Ran a function in both database UIs and saw `42`. The provided VPS tunnel reached its PostgreSQL server, which rejected authentication for the supplied database account. |

Production build and Mac Intel packaging passed. TypeScript passed, all 15 automated tests passed, and ESLint reported 0 errors and 67 warnings. The packaged app was installed locally. It has no Developer ID signature. The previous installation was retained in `release/workbench-mac/previous-installed/`. Chat was tested with a local provider fixture. Test-only live connection profiles were removed from the isolated desktop data folder.

Changed files

- Desktop and dependencies — `desktop/main.cjs`, `desktop/stage-server.cjs`, `next.config.ts`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, and `scripts/prepare-pty.cjs`.
- Workspace — `src/app/(app)/workspace/page.tsx`, `agent/modes.ts`, `components/AiMessageBubble.tsx`, `components/GitSourceControl.tsx`, `components/WorkspaceChatPane.tsx`, `components/WorkspaceComposer.tsx`, and `src/stores/workspace.store.ts`. Removed `components/WorkspaceTerminal.tsx`.
- Terminal and agent — `src/app/api/ai/chat/route.ts`, `src/app/api/workspace/terminal/session/route.ts`, `src/features/terminal/TerminalView.tsx`, `src/features/terminal/TerminalWorkbench.tsx`, `src/features/terminal/agent-output.ts`, `src/lib/agent-changes.ts`, `src/lib/agent-file-edit.ts`, and `src/lib/remote/terminal.ts`.
- Git — `src/app/api/workspace/git/action/route.ts`, `src/app/api/workspace/git/diff/route.ts`, `src/app/api/workspace/git/status/route.ts`, `src/lib/git-parse.ts`, and `src/lib/git-parse.test.ts`.
- Navigation and remote workbenches — `src/app/(app)/layout.tsx`, `src/app/(app)/database/page.tsx`, `src/app/(app)/vps/page.tsx`, `src/components/layout/Sidebar.tsx`, `src/stores/ui.store.ts`, `src/app/api/remote/{database,profiles,vps}/route.ts`, `src/features/remote/{client.ts,ConnectionProfiles.tsx}`, `src/lib/remote/{database,local-request,profiles,ssh,vps}.ts`, `src/lib/database-read-only.ts`, and `src/lib/database-read-only.test.ts`.
- Documentation — `README.md`, `docs/agent/NEXT_ACTION.md`, and `docs/agent/SESSION.md`.

### Repository cleanup and desktop agent E2E — 2026-12-12

Root agent instructions now start at [AGENTS.md](../../AGENTS.md). The implementation workflow, bootstrap prompt, recovery steps, session notes, and backlog live under `docs/agent/`. Claude and Cursor use short pointers. The README lists all 23 mentions from the workspace menu and documents the desktop release flow.

The packaged app was tested on an Intel Mac with an isolated profile, a temporary Git project, an OpenAI-compatible fixture, and NocoDB off.

| Scenario | Verified behavior |
|---|---|
| Provider setup | Test Connection and Save Provider succeeded while NocoDB was off. The provider remained available after restarting. |
| Plan and Build | Plan read the project and refused a file creation. Build received the edited plan and switched to Agent mode. |
| Ask | Ask read the file and blocked both an edit and a shell command. The disk and Git checks confirmed no changes. |
| Debug | The chat displayed the expanded shell error with exit code 7. Debug applied a patch and displayed its inline diff. Keep All preserved a patch, and Revert Files restored it. |
| Agent review | The chat retained the old and new code for an edit and a new file. Monaco displayed both panes. Undo All restored the existing file and removed the new file. |
| Manual approval | The proposed change appeared before it touched disk. Allow applied the first edit, Skip omitted the second, and the same run delivered its final answer. Stop cancelled a waiting approval before it wrote. |
| Recovery | Undo restored a pending change after restarting. A separate conflict check preserved an intervening edit on disk. Stopping a run no longer prompted resume after restart. |
| Failure and cancellation | Chat displayed a provider 429 and an edit that could not find its original text. Stop and switching chats disconnected the slow provider within about 1.4 and 1.1 seconds respectively. |
| Onboarding and navigation | The workspace footer displayed the project and NocoDB state. Projects, Tasks, Schedule, Logs, and Agents showed content or empty states. The loading boundary was added for route transitions. |

Run the fixture with `node scripts/desktop-agent-fixture.mjs`. Its base URL is `http://127.0.0.1:39875/v1` and the model is `desktop-agent-fixture`. Use a disposable folder with a `fixture.ts` that contains `export const greeting = 'before';`. The fixture logs each selected mode, tool result, edited plan, and cancellation. The UI prompts and exact scenarios are documented in the fixture source.

The desktop build, typecheck, and 11 tests passed. Lint reported 0 errors and 65 warnings. Paid provider behavior and desktop packaging for other platforms require separate verification.

Changes in this pass

- Instructions and references — `AGENTS.md`, `.claude/CLAUDE.md`, `.cursor/rules/vibeforge.mdc`, `README.md`, `CONTRIBUTING.md`, `INDEX.md`, the moved agent documents, and their references in `docs/`.
- Agent runtime — `src/app/api/ai/chat/route.ts`, `src/app/api/workspace/apply-tool/route.ts`, `src/lib/agent-file-edit.ts`, `src/lib/agent-changes.ts`, `src/lib/agent-stream.ts`, and `src/lib/pending-agent-approval.ts`.
- Workspace UI — `src/app/(app)/workspace/page.tsx`, `AiMessageBubble.tsx`, `WorkspaceChatPane.tsx`, `WorkspaceComposer.tsx`, and `src/stores/workspace.store.ts`. Removed the old live diff animation that inferred file snapshots from the editor.
- Onboarding and status — `src/app/(app)/layout.tsx`, `src/app/(app)/loading.tsx`, `src/components/layout/StatusBar.tsx`, and `src/hooks/useNocoDBStatus.ts`.
- Tests — `scripts/desktop-agent-fixture.mjs`, `src/lib/agent-changes.test.ts`, and `src/lib/agent-stream.test.ts`.

### Desktop provider setup and chat cancellation — 2026-12-12

- Provider setup works without NocoDB. Desktop builds save local provider settings and keys to Electron user data. Existing NocoDB provider records remain available when connected.
- Stop cancels the provider stream and shell command. Starting or selecting another chat cancels the active run and saves its partial response in the original session.
- Mac Intel desktop E2E covered local provider save and chat, Stop, switching to a new or existing chat, and stopping a running command. The local OpenAI-compatible endpoint used a fixture key.
- Provider settings survived a desktop restart. The packaged build excluded a synthetic provider config from the app bundle. A separate local NocoDB fixture verified legacy provider CRUD, key migration, and cancelled run status.
- Desktop packaging, TypeScript, and all seven tests passed. ESLint reported zero errors and 67 warnings.

Changed files

- Desktop and build — `desktop/main.cjs`, `next.config.ts`, `tsconfig.json`
- Provider storage and API — `src/lib/local-config.ts`, `src/lib/nocodb.ts`, `src/lib/nocodb-fields.ts`, `src/lib/providers.ts`, `src/app/api/providers/route.ts`, `src/app/api/providers/[id]/route.ts`
- Provider and chat UI — `src/app/(app)/providers/page.tsx`, `src/app/(app)/workspace/page.tsx`, `src/app/(app)/workspace/components/WorkspaceComposer.tsx`, `src/stores/workspace.store.ts`
- Agent execution — `src/app/api/ai/chat/route.ts`
- Project notes — `SESSION.md`, `NEXT_ACTION.md`, `docs/ai/project-context.md`

### Server-Side Autonomous Tool Loop
- Completely rewrote `/api/ai/chat/route.ts` to implement a real server-side agent loop (max 10 iterations).
- Integrated actual tool execution:
  - `list_directory` — Reads directory contents on the server.
  - `read_file` — Reads text files locally.
  - `edit_file` — Applies precise search-and-replace modifications to local files.
  - `run_command` — Runs commands in the project's working directory.
- Tool outputs are fed recursively back to the LLM to form a logical chain of thought.

### Devin/Cline-Style Visual Chat Timeline
- **Thought** steps render as collapsible "Thinking: [reasoning]" blocks.
- **Tool calls** render as specific action cards (e.g., "Reading: path" or "Editing: path") with a loading spinner while in progress.
- **Tool results** display a checkmark (success) or error icon (failure) upon completion, with a collapsible output panel.

### Edit Provider Dialog & Inline Testing
- Added an **Edit** (pencil icon) button to provider rows on the `/providers` page.
- Pre-populates all NocoDB Title Case fields and retrieves local key configs securely.
- On save, updates both the NocoDB table and the local config in `.vibeforge/providers.local.json`.
- Added a **Test Connection** (zap icon) inline button next to each provider row for instant connectivity verification.

### Schedule Weekly Header Fix
- Changed static header navigation to show actual week range dates (e.g., `Jun 30 - Jul 06, 2026`).
- Navigation buttons now display `Prev Week` and `Next Week` labels instead of ambiguous icons.

### Design Studio agent E2E and release-memory fix — 2026-12-21

- Fixed Design Studio agent coordinate handling: page-space create/update coordinates are normalized to parent-local coordinates, selection reads are refreshed after selection, and design summaries expose corner radius and the rounded transform matrix.
- Prevented ordinary Design Studio runs from exposing the global `app_open_workbench` tool, which was causing an unnecessary context switch during a long design task. Increased the agent iteration budget from 8 to 24.
- Re-ran the Design Studio regression E2E with the OpenAI-compatible GLM provider. All six checks passed: coordinate normalization, selection/readback, page-space update, radius readback, long multi-section continuation, and duplicate/audit verification. The continuation design contained Hero, Services, Pricing, and CTA at the requested positions with one instance each.
- Fixed the Windows release lint failure by applying an 8 GB Node heap to the `pnpm lint` script. `scripts/release.mjs` already applies the same heap to its lint subprocess.
- Verification: targeted design tests 38/38 passed; full test suite 725 passed, 0 failed, 16 skipped; typecheck passed; lint passed with 0 errors and 5 existing React-hook warnings; production build passed with 75/75 static pages; `git diff --check` passed.

### API Workbench agent E2E and request serialization — 2026-12-21

- Browser fallback correctly reports that no API tools are available because the API Workbench agent requires the Electron desktop bridge. The real Desktop workbench exposes four tools: `api_create_request`, `api_read_request`, `api_send_request`, and `api_send_mutating_request`.
- Fixed stale same-turn response readback in `src/features/agent/tools/api.ts` by resolving agent-created request/response data through an imperative cache when React state has not committed yet. This keeps the final `api_read_request` accurate without reading refs during render.
- Fixed query parameter serialization in `src/lib/api-workbench-model.ts`: enabled request parameter rows are now rebuilt into the payload URL before sending. Added a regression assertion to `src/lib/api-workbench.test.ts`.
- GLM Desktop E2E reached the full four-tool sequence and final readback: non-null HTTP 200, `application/json`, JSON body, 221 bytes, not truncated. A follow-up ParamFix E2E also proved `args.source = "vibeforge-api-workbench"` was transmitted and echoed in the final response URL.
- Verification after the code fix: typecheck passed; full test suite 725 passed, 0 failed, 16 skipped; lint passed with 0 errors and 5 existing React-hook warnings; production build generated all 75 static pages successfully.

### API Workbench agent control surface completion — 2026-12-21

- Expanded the Desktop API Workbench agent from the basic request loop to 15 tools covering request creation/read/send, safe and mutating sends, collection listing/creation/saving/actions, environment listing/creation/activation, cURL/Postman export, cURL/Postman import, collection runner, and WebSocket connect/send/poll/disconnect.
- Kept the safety boundary explicit: mutating and destructive actions retain confirmation, secret values are not accepted or returned by agent tools, WebSocket and HTTP requests use the Desktop bridge, and exports redact secret values.
- Fixed collection-runner payload construction so saved collection variables are resolved when each request is executed, matching the editor's normal request path.
- Desktop GLM control E2E passed all nine non-network steps: created a request with a query parameter, created and saved a collection request, verified collection membership, created and activated an environment, verified the active environment, and produced valid cURL plus Postman collection exports. The UI reported `15 tools · session kept for this workbench`.
- Final verification after this slice: `pnpm run typecheck` passed; `pnpm run lint` passed with 0 errors and 5 existing React-hook warnings; `pnpm test` passed 725/725 executed tests with 0 failures and 16 explicit Windows/platform skips; `pnpm run build` generated 75/75 static pages; `git diff --check` passed.

### Design Studio and Flutter Builder agent E2E — 2026-12-21

- Design Studio agent E2E passed in the Desktop workbench. The agent created and audited a frame, rectangle, and two text layers using the design tools, then verified selection, layer listing, exact page-space bounds, parent IDs, corner radius, and zero invalid overlap. The run also exposed and recovered from an attempted workbench-context switch, proving the continuation path rather than accepting a one-call explanation.
- Flutter Builder agent E2E passed in a real Flutter project at `C:\Users\mnur2\Documents\Programming\Work\my_first_app`. After the Builder app was initialized through the visible setup control, the agent itself used `builder_read_page`, `builder_set_property`, `builder_add_widget`, `builder_list_widget_types`, `builder_set_action`, `builder_analyze`, `builder_generate_code`, and `builder_run_web_preview`; the live header exposed 10 tools.
- The verified Builder tree is `Scaffold` with AppBar title `Agent Flutter E2E`, a `Column`, a `Card` containing `Button("Tap Saya")` with a snackBar action, and `Text("Hello dari Agent E2E")`; `builder_analyze` returned zero issues and Dart generation reported zero conflicts and missing dependencies.
- The agent recovered from tool-level mismatches (`ElevatedButton` is represented by Builder type `Button` with `variant: elevated`; button text uses `label`; Card accepts one child) and continued to a passing audit instead of stopping at the first failure. After applying the generated app as `lib/main.dart` and restarting the embedded Flutter runtime, the live preview rendered `Agent Flutter E2E`, `Welcome to My App`, `Tap Saya`, and `Hello dari Agent E2E`.

### Menu-by-menu agent control E2E — 2026-12-21

This pass used a separate, explicit prompt for every requested menu and required the agent to call the menu tools. A prose explanation without a tool action was not accepted as evidence.

| Menu | Agent actions observed | Result |
|---|---|---|
| Planner | `plans_create`, then `plans_list`; the saved plan showed the requested objective and five concrete steps in Plan Output | PASS |
| Tasks | `tasks_read`, `tasks_update` (status to `done`), `tasks_read`, `tasks_list`; the task moved to the Done column | PASS |
| Schedule | `schedule_create`, `schedule_list`, `schedule_read`, `schedule_update` (status to `in_progress`), `schedule_read`, `schedule_list`; the item persisted on the Tuesday board | PASS |
| Design Studio | Real design create/select/list/read/audit tools created and verified the design layers, bounds, parents, radius, and overlap | PASS; detailed evidence above |
| Flutter Builder | Real Builder read/set/add/action/analyze/generate tools edited a Flutter tree; analyze had zero issues and code generation had zero conflicts or missing dependencies | PASS; detailed evidence above |
| API Workbench | Request, collection, environment, export/import, runner, and WebSocket tool surface was exercised; HTTP E2E returned 200 JSON and the query parameter echo was verified | PASS; detailed evidence above |
| Docker | `docker_list_contexts` and `docker_list_containers` succeeded against `desktop-linux` after Docker Desktop was started; the active engine returned `count: 0` | PASS for Windows read-path; Compose orchestration remains open |
| Database | `database_list_connections` executed and returned the real empty state (`[]`); the UI showed “No saved connections” | PASS for empty-state control |
| VPS | `vps_list_servers` executed and returned the real empty state (`[]`); the UI showed “No saved connections” | PASS for empty-state control |

During the first Tasks retest, the already-open development renderer had a stale bundle and reported `api is not defined` for the newly added read/update tools. The dev server was restarted and the same prompt was rerun; the fresh runtime completed all four actions successfully. The stale run is superseded and is retained only as diagnostic history.

Implementation changes for this pass:

- `src/features/agent/tools/general.tsx` now registers `tasks_read`, `tasks_update`, and a full Schedule agent with list/read/create/update tools using the real task and schedule APIs.
- `src/features/agent/workbenches.ts` now includes the Schedule workbench route.
- `src/features/agent/AgentDock.tsx` now mounts the Schedule agent in its workbench.
- `src/features/agent/tools/builder.ts` now exposes `builder_import_design` and `builder_run_web_preview`; `src/app/(app)/flutter-builder/page.tsx` wires the preview callback into the agent.
- `src/features/agent/tools/docker.ts` now exposes bounded `docker_compose_up` streaming for an isolated Compose fixture.

Final verification before the latest implementation slice: `pnpm run typecheck` passed; `pnpm run lint` passed with 0 errors and 5 existing warnings; `pnpm test` passed 725/725 executed tests with 0 failures and 16 Windows/platform skips; `git diff --check` passed. Docker Desktop was then started on Windows and the Docker agent rerun passed `docker_list_contexts` plus `docker_list_containers` against `desktop-linux` with `count: 0`.

The deep follow-up audit now has a complete real Windows cross-workbench trace. The agent imported a non-empty Design Studio document into Builder (the importer skipped an empty document), edited the imported root, reread and analyzed the page with zero issues, generated code with zero conflicts, and started the Web preview. Docker Desktop then ran the disposable Compose fixture `vibeforge-agent-e2e` with healthy nginx and Postgres containers; API Workbench reached the local nginx endpoint and its final read-back proved HTTP 200, `text/html`, 263 bytes, with the fixture body. A direct Builder UI edit changed the Home app-bar title to `Cross Workbench UI Edited`; the agent read that state back, analyzed it with zero issues, generated only the changed page with zero conflicts/missing dependencies, and started preview again. `AGENT-WB-0002` therefore has no remaining implementation, orchestration or Windows infrastructure blocker. Apple Silicon, physical Android and real screen-reader checks remain separate platform gates.

## Current Blockers

- The Windows Docker engine and the complete agent-controlled cross-workbench orchestration slice are ready and passed. The disposable fixture is intentionally still running as `vibeforge-agent-e2e` for inspection; it has not been removed. Mac/Apple Silicon Docker remains a separate platform evidence item.
- Apple Silicon and Windows native verification, signed upgrade and rollback, and representative long-running workloads remain open. The Intel idle memory budget has not been met.
- The configured NocoDB base responded successfully. Its projects table had no matching VibeForge record for this checkout. Progress is persisted locally and no tasks were attached to an unrelated project.
- During an installer-copy setup, native app selection launched a temporary bundle with default arguments and regenerated the normal profile's diagnostic server log. Later native tests used the isolated profile. The installed bundle and saved connection settings were preserved.

## Next Action

### Continuation across sessions (Revision 4 Section 36.1)

- **Scope.** The whole Revision 4 contract, as the 18 owner obligations in `completionTracks` of `docs/overview/FEATURE_PARITY_LEDGER.json` (V4-01 to V4-18, in Section 37 priority order). Each session reconciles its work against them.
- **Scheduler.** The desktop-app scheduled task `vibeforge-revision4-continuation` runs every 15 minutes, with up to about 15 minutes of dispatch delay.
  - A due run is held while another run is in progress, and a run that finds the lease taken exits at once without changes.
  - A run cannot start its own successor: `run_scheduled_task` refuses a task with a run in progress. So each run keeps working through slices and tracks for up to about 80 minutes.
  - Runs happen only while the Claude desktop app is open and the Mac is awake.
- **Lease and limits.** `scripts/dev-autopilot.mjs`:
  - `acquire` exits 3 if another session is active, 5 if paused, 6 past 36 sessions in 24 hours.
  - `next` picks the first eligible track: open, dependencies done, not parked.
  - `record` notes progress, no-progress or blocked. Three sessions in a row without progress, or a blocked report, park a track for 24 hours, and the run moves on to the next track.
  - Three failed or interrupted sessions in a row pause everything until the owner runs `resume`.
  - An interrupted session's lease goes stale after 90 minutes and the next session takes over, checking what the interrupted session left.
- **Owner controls.**
  - `node scripts/dev-autopilot.mjs pause "<reason>"` and `resume`, or turn off or delete the task in the app.
  - `status` shows the lease, pause reason, failure streak and per-track attempts. The history is in `.vibeforge/dev-autopilot/journal.jsonl`.
- **What runs may never do.** Commit, push, publish, relicense, install system software or SDKs, change OS or approval settings, handle credentials, or touch production or pre-existing resources. Each such need is recorded as a blocker.
- **Interactive sessions** take the same lease, so they never write alongside a scheduled run.

### Agent context and Workspace editor fixes — 2026-12-22

- AgentDock and the Workspace `WorkspaceChatPane` now use a shared, persistent session bridge with multiple session tabs across contextual workbenches. Existing Workspace sessions are migrated by ID, and the active tab, transcript, tool history and new sessions follow the user across routes while the active route still controls contextual tools.
- AgentDock replies now render Markdown/GFM and expose copy buttons for assistant replies and tool results, so code is readable and copyable instead of one long plain-text block.
- Workspace normal file opening no longer activates a pending agent/Git diff automatically. Diff mode is entered explicitly from the Changes/Source Control action and can be closed without changing the editable file view.
- Global agent adapters now let Design/Builder/API/Docker and other contextual workbenches list, read and write files inside the currently opened Workspace project. Writes remain approval-gated and use the existing project-root/security boundary.
- Windows development fallback for OpenAgentic is aligned to `gpt-6.2-sol`; the user-profile runtime configuration already used that model. No API key was printed or changed.
- Verification: typecheck passed; lint passed with 0 errors and 5 pre-existing warnings; full suite passed 726/726 executed tests with 16 explicit skips; production build compiled and generated all 75 pages; Electron Agent Dock E2E passed 23/23 journeys, including Planner, Tasks, Schedule, Docker, Database and VPS catalog coverage. No commit, tag, push or release was made.
- Database and VPS agents now expose real schema/object/query/EXPLAIN, metrics/process/SFTP read and bounded command tools. SQL and remote commands remain approval-gated where they can change data or servers; no saved connection credentials are sent to the model.
- The Workspace editor keeps its richer editor-specific chat surface, but it is no longer a separate conversation store: its sessions and history are synchronized with AgentDock in `workspace-session-bridge.ts`.

Read [NEXT_ACTION.md](NEXT_ACTION.md).

### Figma-to-Workspace asset handoff repair — 2026-12-25

- Fixed a live E2E dead end where a Design Studio prompt handed off to Workspace, then the destination agent claimed it could not create a project or export Figma assets. The Figma exporter had only been registered as a Design Studio tool, so it disappeared when the route changed.
- Added a retained, consent-gated bridge for the active design exporter. Workspace now receives `design_export_images` alongside project creation and file tools, and can export original embedded image bytes into the newly attached project after a handoff.
- Updated global agent context to state that `workspace_create_project` is available from every workbench and that Figma assets can be exported after opening Workspace. The bridge returns a direct, actionable error when no design is open.
- Verification: TypeScript typecheck passed; focused ESLint passed; focused bridge/workbench tests passed 10/10; `git diff --check` passed. This is a source fix; the next user-driven live prompt is still needed to verify the full GUI handoff and actual Foodieland asset export. No commit or release was made.
- Follow-up from the user-driven desktop run: project creation and cross-workbench handoff both succeeded, but all 39 asset writes returned 403 because the exporter omitted the local-workbench marker required by `/api/workspace/asset`. Added `X-VibeForge-Client: workbench` to each binary asset PUT, matching the existing Workspace request helper. The desktop run was stopped at the user's direction before any code generation; rerun the manual prompt to verify asset files now appear under `foodieland/assets`.
- Fixed two session UI issues found during the next manual review: Workspace-imported sessions now derive an automatic title from their first user prompt instead of keeping the generic `Workspace` label, while explicit renames remain protected. The empty `shared-default` bootstrap session is hidden from tabs and history once another session has real activity, and Workspace mirrors the same filtered session list instead of surfacing the placeholder as `New Agent`.
- Verification: typecheck passed; session-title, Workspace-bridge and session-visibility tests passed 7/7; focused lint passed with the existing React Compiler memoization rule disabled for its unrelated `workspace/page.tsx` finding (24 existing unused-variable warnings remain); `git diff --check` passed. No commit or release was made.

### Agent continuation and binary preview repair — 2026-12-25

- Removed the repeated-read refusal and no-progress fallback that forced an answer without tools after repeated inspection. Repeated reads remain available when the agent needs more evidence; the existing 50-iteration runaway guard remains.
- Clamp each provider-facing tool description to the OpenAI-compatible 600-character schema limit so an oversized design tool description cannot reject the entire agent request before it starts.
- Cross-workbench continuation now includes the global workbench context together with the destination context. The prior conversation and current user request remain in the shared session; Workspace guidance tells the agent to continue in the active project rather than restart discovery or create a replacement project.
- Workspace file reads now identify binary content before text decoding. Raster images open in an image preview tab, and other binary files show a clear non-text preview state instead of mojibake.
- Verification: `pnpm test` completed with 777 total, 761 passed, 0 failed and 16 skipped; `pnpm run typecheck` passed; focused lint passed on changed agent, API, store and preview files, while linting the large Workspace page exhausted Node's available heap; `git diff --check` passed. The source tests do not replace a live Electron/provider E2E, so visual Figma comprehension and live handoff behavior remain to be reviewed in the running desktop. No commit or release was made.
- Follow-up from the screenshot review: tool catalogs and official-provider payloads now preserve full descriptions. Only the final request for a custom OpenAI-compatible endpoint uses a concise sentence-level description when that endpoint's observed 600-character schema limit requires it; this does not shorten user prompts, conversation history, or tool results. Added wire tests for both official and custom paths.
- Fixed split editor groups to render image files with the same image preview as the primary group. Editor tabs can now be dragged between groups; the primary group hides tabs moved right, and closing a secondary tab closes the file instead of silently moving it back to the primary group.
- Follow-up verification: 33 focused agent, provider-wire and binary-reader tests passed; typecheck and focused lint for agent/wire/store/tab/preview files passed. Workspace page lint still exits from Node heap exhaustion. No live desktop E2E was run.
