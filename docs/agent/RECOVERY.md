# Recovering from context loss

Use this document whenever the AI session resets or context has been lost. Follow these steps in order to restore full situational awareness before continuing work.

## Step-by-Step Recovery Protocol

1. Read `README.md` — Get a high-level understanding of the project.
2. Read `AGENTS.md` — Reload all project rules, structure, and constraints.
   Read the [Master Development Contract](../overview/VIBEFORGE_MASTER_CONTRACT_V4.md) and reconcile [ledger evidence](../overview/FEATURE_PARITY_LEDGER.md) with the working tree.
3. Read `docs/agent/IMPLEMENTATION_WORKFLOW.md` for workflow and done criteria.
4. Read [the session notes](SESSION.md) for recent changes and blockers.
5. Read [the backlog](NEXT_ACTION.md) when resuming queued work.
6. Check recent daily logs and task status if NocoDB is connected.
7. Read [the project context](../ai/project-context.md) for the current architecture.
8. Resume the requested task from its most recent verified state. Then follow the [continuous execution protocol](IMPLEMENTATION_WORKFLOW.md#owner-continuous-execution-protocol-december-14): keep selecting the next dependency-ready ledger row until a listed stopping condition applies.

## Verifying State Before Continuing

If the state of the project is unclear, always verify the following before claiming any task is complete:

| Check | How to Verify |
|-------|--------------|
| Build | `pnpm build` |
| TypeScript | `pnpm run typecheck` |
| Lint | `pnpm run lint` |
| NocoDB Logs | Review the `daily_logs` and `agent_runs` tables |
| Acceptance Criteria | Check the task description in `tasks` table |
| UI State | Verify loading, error, and empty states exist |
| Blockers | Check `docs/agent/SESSION.md` current blockers section |

## After Recovery

Once context is restored, update `docs/agent/SESSION.md` with:
- Current phase
- Current active task
- Any blockers discovered
- Next planned action
