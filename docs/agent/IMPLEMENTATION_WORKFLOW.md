# VibeForge implementation workflow

Use this workflow when implementing changes in VibeForge.

---

## Required Reading

Follow the reading order in [AGENTS.md](../../AGENTS.md). Use the [development workflow](../workflow/development-workflow.md), [UI standards](../ui-ux/ui-ux-standard.md), and [NocoDB schema](../database/nocodb-schema.md) for changes in those areas.

The [Master Development Contract](../overview/VIBEFORGE_MASTER_CONTRACT_V4.md) sets the dependency order and evidence requirements for expansion. Use [NEXT_ACTION.md](NEXT_ACTION.md), [SESSION.md](SESSION.md), and the [parity ledger](../overview/FEATURE_PARITY_LEDGER.md) at each checkpoint. Continue the next eligible slice within the authorized session.

---

## Strict Definition of Done

A task is **NOT** done if any of the following are true:

- There is an unresolved blocker or known bug.
- `pnpm build` fails.
- `pnpm run typecheck` fails.
- `pnpm run lint` has errors in modified files.
- Acceptance criteria are incomplete.
- Required NocoDB sync is missing for a connected workspace (tasks, logs, agent runs).
- Daily log has not been created.
- Project context update is needed but not done.
- UI states (loading, empty, error) are missing.
- Old branding (KarsaDesk) remains anywhere.

If a task cannot be completed, use one of these statuses: `blocked`, `in_progress`, `review`, or `testing`.

---

## No Report-Only Completion

Do not only report progress in chat. All progress **must** be persisted to:

- **NocoDB** — daily logs, task status updates, and agent run records when connected.
- **Memory Bank** — `.vibeforge/memory-bank/` files (`activeContext.md`, `progress.md`, `decisionLog.md`).
- **Session Files** — `docs/agent/SESSION.md` and `docs/agent/NEXT_ACTION.md`.

---

## Continuous Execution Loop

After completing any task:

1. Update task status and daily logs in a connected NocoDB workspace.
2. Record changes and verification in the session notes.
3. Update project context files if architecture, features, or roadmap changed.
4. Update `docs/agent/SESSION.md` and `docs/agent/NEXT_ACTION.md`.
5. Continue with pending work covered by the current request.

### Owner continuous execution protocol (December 14)

The owner made this protocol standing for every session and agent. It applies without the owner repeating it.

- **Loop.** Read `NEXT_ACTION.md` and the ledger, select the next dependency-ready unfinished row, inspect the existing code, implement the real behavior, integrate it into the workspace, run targeted and regression checks, fix failures, verify acceptance, update the ledger and resume files, then start the next row immediately. A finished task, slice, benchmark, test run, installer, or milestone is not a reason to end the session or send a final report.
- **Scope.** A foundation is not a module. A rectangle editor is not Design Studio parity. A counter app is not Flutter Builder parity. A container list is not the Docker Workbench, and GET and POST are not the API Workbench. Every inventoried tool, menu, property, shortcut, interaction, widget, action, import or export path, and workflow needs a ledger row and evidence. Do not omit, simplify, add placeholders, or claim completion early.
- **Efficiency.** Use targeted tests, development builds, the Electron E2E drivers such as `scripts/desktop-design-e2e.mjs`, and integration fixtures during normal work. Run full production builds, packaged smoke tests, installer benchmarks, and the wider regression suite at milestone gates or when the changed subsystem needs packaged verification.
- **Blockers.** Missing Apple Silicon or Windows hardware, OrbStack, devices, accounts, or services block only the specific verification. Record that check in the ledger row and continue independent work.
- **Valid stops.** Stop only when the approved contract is fully implemented and verified, a real execution, context, or environment limit is reached, a required owner authorization or architecture decision leaves no independent work, or continuing would create unacceptable security, data-loss, or regression risk. When stopping early, report the actual reason, remaining dependency-ready work, verification state, and the exact resume point. Never claim a limit that did not occur.

### Product experience correction (December 14)

Follow the priority order in the [product experience correction](../overview/PRODUCT_EXPERIENCE_CORRECTION.md) when choosing the next dependency-ready row. Electron E2E suites share `scripts/electron-cdp.mjs`. It fails a journey on an uncaught page exception or when the window frame scrolls. `scripts/desktop-shell-e2e.mjs` covers navigation, the frame and the Flutter studio surfaces.

### Parallel execution

Treat the contract stages as requirement and release gates; Revision 4 Section 37 sets the current scheduling order. Start independent implementation when its technical dependencies exist, even when another stage still has verification gaps. Keep desktop performance, security, retention, and distribution targets active as a continuous track. Record which OS, engine, SDK, device, or credential is needed for each blocked verification. Revisit those checks when the environment is available.

Assign non-overlapping file ownership, publish interface contracts early, and use one integration owner for shared entry points and packaged builds. Close each slice with evidence for the environments that ran. A developer fixture supports only the scenarios it exercises. Missing native evidence leaves the corresponding capability open in the ledger.

---

## UI/UX Rule

VibeForge must feel like **VS Code + Linear + AI Agent**.

- Do **not** build generic admin dashboards or CRUD-only pages.
- Every page must have loading, empty, and error states.
- Use `react-resizable-panels` v4 for panel layouts.
- `DialogTrigger` from shadcn/ui uses `render={}` prop, **not** `asChild`.

---

## MCP Tool Rules

- **Context7**: Always use for up-to-date package/library documentation. Never rely on stale training data.
- **Sequential Thinking**: Always use for complex, multi-step tasks (architecture, planning, debugging).
- If MCP provides fresher or more accurate information than model memory, **MCP wins**.

---

## Security Rules

- You may read `.env.local` for development purposes.
- **Never** reveal, copy, commit, log, or expose secrets in any output.
- Only non-secret values may use `NEXT_PUBLIC_` prefix.
- If a token is accidentally exposed, flag it immediately for rotation.

---

## Memory Bank Rules

- **Read before work**: Always review relevant memory bank files before starting a task.
- **Write after work**: Always update the memory bank after completing a task.
- The memory bank (`.vibeforge/memory-bank/`) is the persistent source of truth for project context.
- Use `UMB` or `update memory bank` command to trigger a full sync.
