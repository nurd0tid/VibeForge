# SESSION.md — Current Project Session

This file tracks the current development phase, recent changes, and active blockers. Update this file at the end of every work session.

---

## Current Goal

**VibeForge MVP** — Build a fully functional AI Coding Workspace with autonomous tool execution, visual agent activity timeline, and full provider management.

## Current Phase

**Desktop app and first-run workspace**

The workspace fills the window. Opening the app with no folder shows a project home: Open project, Clone repo, and recent folders. A newer GitHub release shows an in-app Restart / Later notice. List pages stay empty when NocoDB is not configured. The beginner guide is `docs/agent/VIBE_CODING.md`. Desktop installers are built with `pnpm desktop:build` and published from a `v*` tag.

Chat UI now lives in `WorkspaceChatPane`, `WorkspaceComposer`, `agent/menus.ts`, and `agent/live-diff.ts`. The agent stream stays in the workspace page so the running loop was not rewritten. `pnpm release` runs typecheck, lint, test, and build before tagging.

## Key Changes This Session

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

## Current Blockers

None.

## Next Action

Read [NEXT_ACTION.md](NEXT_ACTION.md).
