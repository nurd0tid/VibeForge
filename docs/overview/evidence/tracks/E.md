# Track E — Universal AI Agent across workbenches

Date: 2026-12-15. Owner: Track E agent. Contract Section 31; ledger rows AGENT-WB-0001, AGENT-WB-0002.

## What was built

A contextual, collapsible agent dock in every app route except Code Workspace (which keeps its existing chat agent unchanged). It extends the existing system rather than adding a second one:

- **Providers**: same provider records and key resolution as `/api/ai/chat` (keys stay on the server). New route `src/app/api/ai/agent/route.ts` runs one model turn, streams it, and returns tool calls parsed with the existing `readStreamWithEmit` / `parseToolCalls` (`<tool_use>` protocol). `/api/ai/chat` is untouched.
- **Approval**: reuses Code Workspace's `approvalMode` (manual/auto, shared setting) and the Agent/Ask/Plan semantics. Read tools run directly; Ask/Plan refuse writes; writes follow the approval mode; destructive tools always ask (Allow/Deny card with an exact preview). Logic in `src/lib/agent-tools.ts` (`decideToolPermission`).
- **Tool registry** (`src/features/agent/registry.ts`): `useAgentWorkbench(id, { label, context, tools })`; tools are zod-typed with risk levels and run through each workbench's own validated command path.
- **Runner** (`src/features/agent/runner.ts`): loop of model turn → validate args (zod) → permission → run → result (redacted, clipped, wrapped as UNTRUSTED DATA with tool markup defused) → next turn; max 8 iterations; Stop aborts fetch, pending approvals and in-flight tool requests (API cancel). Action history per workbench: tool, risk, input, status, result/error, duration, permission, Undo where the editor history supports it (refuses if the document changed since).
- **Dock UI** (`src/features/agent/AgentDock.tsx`): side column (340 px) when open, floating launcher when collapsed (no canvas room taken), Cmd/Ctrl+Shift+J, provider select + model field, mode radiogroup, "Ask before changes" toggle, per-workbench persisted sessions (localStorage, bounded), empty state linking to Providers when none is configured.

### Tools
| Workbench | Tools (risk) | Path used |
|---|---|---|
| Design Studio | design_read_selection, design_list_layers, design_select (read); design_create_frame, design_create_rectangle, design_create_text, design_update_layer, design_set_auto_layout (write); design_delete_layer (destructive) | `designRequest` apply/undo (Rust visual core), query cache like the canvas |
| Flutter Builder | builder_read_page, builder_list_widget_types, builder_analyze (read); builder_add_widget, builder_set_property, builder_set_action, builder_generate_code (write); builder_remove_widget (destructive) | `applyOperations` + `builderRequest` save/undo/generate, `diagnose`, `generate` |
| API Workbench | api_read_request (read); api_create_request, api_send_request (write, GET/HEAD/OPTIONS); api_send_mutating_request (destructive) | Track C model (`newRequest`, `buildPayload`, `evaluateAssertions`) and `apiBridge` send/cancel; opens a tab and records history like Send. Host allow-list: localhost + hosts in the user's tabs/history/collections |
| Docker | docker_list_contexts, docker_list_containers, docker_inspect_container, docker_container_logs (read); docker_start_container (write); docker_restart/stop/remove_container (destructive) | `dockerInventory` bridge (thin adapter in my dir) + Track D `docker()` / `startStream` public functions |
| Tasks | tasks_list (read), tasks_create (write) | `/api/tasks` as the Kanban |
| Database / VPS | database_list_connections, vps_list_servers (read, no secrets) | `/api/remote/profiles` |
| All | app_open_workbench (read) | router |

## Files

Added: `src/lib/agent-tools.ts`, `src/lib/agent-tools.test.ts`, `src/app/api/ai/agent/route.ts`, `src/features/agent/{registry.ts,store.ts,runner.ts,workbenches.ts,AgentDock.tsx}`, `src/features/agent/tools/{design.ts,builder.ts,api.ts,docker.ts,general.tsx}`, `scripts/desktop-agent-e2e.mjs`, `docs/overview/evidence/acceptance/universal-agent/` (README, e2e-run.log, provider-trace.json, 7 screenshots), this file.

Edited (small anchored insertions, marked "Track E"):
- `src/app/(app)/layout.tsx`: import + `<AgentDock />` after `</main>`.
- `src/app/(app)/design/page.tsx`: import + `useDesignAgent({ view: fileData, current, pageId: page?.id, selection, setSelection })`.
- `src/app/(app)/flutter-builder/page.tsx`: import + `useBuilderAgent({ projectPath, page, selectedId, setSelected })`.
- `src/app/(app)/api-workbench/page.tsx` (Track C's new page): import + `useApiAgent({ ws, commit, runs, setRuns, environment })`.
Docker, Tasks, Database, VPS pages were not edited; their tools are mounted by the dock per route.

## Verification
- `node scripts/desktop-agent-e2e.mjs docs/overview/evidence/acceptance/universal-agent` → exit 0, 12/12 Electron journeys (see evidence README).
- `pnpm test` → 213/213 pass (8 new agent-tools tests).
- `pnpm run typecheck` → no errors in Track E files; at the time of the run other tracks had in-progress errors in `src/lib/flutter-builder/dart.ts` (TS2366 line 353) and `src/lib/flutter-builder/model.ts` (TS2339 `block` on ActionBlock, line 1287).
- `eslint` on all Track E files → 0 errors, 0 warnings.

## Ledger proposal
- AGENT-WB-0001 → **implemented**, partially verified: verified (GUI E2E + tests) for Design Studio, Flutter Builder, API Workbench, Docker (approval denial path), Stop, permission modes, per-workbench sessions. Implemented, not E2E-verified: Tasks, Database, VPS, Settings/Projects/Planner (navigation tool only), no-provider state, real-provider run.
- AGENT-WB-0002 (cross-workbench design → Builder → API on isolated Docker → run → fix) → stays **discovered/in progress**: the building blocks exist per workbench, but there is no tool yet for Design-to-Builder conversion, Compose up, or Flutter run, and no single multi-workbench scenario was run.

## Open items (next steps)
1. Integrator: ledger/SESSION/NEXT_ACTION updates; no dependency or nav entry needed.
2. Cross-workbench E2E (AGENT-WB-0002): add tools for Builder "import from design" (from-design.ts), Docker compose-up through `startStream({kind:'compose-up'})` (destructive), Flutter web run; then script one multi-route run.
3. Docker mutation success path (allow → container start/stop on a `vibeforge-test-` container) not yet exercised; only denial.
4. Code Workspace: the dock is hidden there by design; selected-visual-widget → code cross-reference is not built.
5. Database read-only query tool through the Database workbench's read-only enforcement (`database-read-only.ts`) and VPS read-only diagnostics.
6. Design: a tool to create/open a design document (today the user opens one; tools report "no design open").
7. Real-provider smoke (one cheap call) when the owner wants it; token/cost display per turn (usage is streamed but not shown).
8. Agent run records in NocoDB `agent_runs` (Code Workspace logs them; the dock keeps local history only).
