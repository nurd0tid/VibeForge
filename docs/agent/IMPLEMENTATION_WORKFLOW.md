# VibeForge implementation workflow

Use this workflow when implementing changes in VibeForge.

---

## Required Reading

Follow the reading order in [AGENTS.md](../../AGENTS.md). Use the [development workflow](../workflow/development-workflow.md), [UI standards](../ui-ux/ui-ux-standard.md), and [NocoDB schema](../database/nocodb-schema.md) for changes in those areas.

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
