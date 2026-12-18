# Development Workflow

## Main Flow

```txt
Project Context Ready
  │
  ├─► Context Review & Setup
  │
  ├─► AI Plan Generation (task_plans)
  │
  ├─► Schedule Breakdown (schedules)
  │
  ├─► Ticket Creation (tasks)
  │
  ├─► Workspace Check & Path Validation
  │
  ├─► Agent Execution Loop (AI Operating Loop)
  │
  ├─► Code Review & Quality Checks
  │
  ├─► Automated Testing & Verification
  │
  ├─► Agent Logging (daily_logs)
  │
  ├─► Context Synchronization (project_context_updates)
  │
  └─► Task Marked Done
```

## 1. Project Context & Setup
Before writing code, agents must consume the project context, checking the `README.md`, `AGENTS.md`, and `docs/agent/AI.md`. Understanding the base Next.js 16 (App Router), Tailwind v4, and NocoDB stack is mandatory.

## 2. Planning (task_plans)
Agents must outline an execution strategy detailing components, data flow, API endpoints, and potential edge cases. This is stored in NocoDB under the `task_plans` table using the **Title** column keys. 

## 3. Schedule (schedules)
Large or multi-day tasks must be mapped to specific days in the NocoDB `schedules` table, providing a timeline for review and testing.

## 4. Task Structure (tasks)
No work occurs without a formal ticket. Every task in NocoDB must define:
- **title** (clear, actionable)
- **description** (context and "why")
- **priority** (Low, Medium, High, Critical)
- **estimate** (in points or hours)
- **acceptance_criteria** (bullet points strictly defining Done)
- **related_docs** (file paths)
- **dependencies** (other blocked/blocking tasks)
- **status** (todo, in-progress, blocked, in-review, done)

## 5. Agent Logging
After substantial work, the agent must record progress.
- **Daily Logs:** Stored in NocoDB `daily_logs`. Covers what was done, what blockers were hit, and what comes next.
- **Weekly Summaries:** Aggregated logs stored in `weekly_logs` to maintain macro context.

## 6. Context Synchronization
Any architectural decision, DB schema change, new UI pattern, or security update must trigger a contextual update. Store these in NocoDB `project_context_updates` to prevent future agent hallucinations.

## 7. Agent Operating Loop

This section absorbs the former `agent-operating-loop.md`. The universal loop is in [AI.md](../agent/AI.md#operating-loop); in a NocoDB-connected workspace each task also runs through these steps:

1. **Load context**: `README.md`, `AGENTS.md`, `docs/agent/AI.md`, `docs/agent/NEXT_ACTION.md` and the project memory bank.
2. **Identify the task**: Pull the active `in-progress` ticket from `tasks` and extract its acceptance criteria, edge cases and styling rules.
3. **Check library docs**: Use Context7 for version-specific APIs (Next.js 16, `@base-ui/react`, Tailwind v4) and Sequential Thinking for multi-step analysis.
4. **Plan**: Store the step list in `task_plans`.
5. **Implement**: Make focused changes that follow the App Router structure and existing patterns.
6. **Verify**: `pnpm run typecheck`, `pnpm run lint`, tests; confirm loading, empty and error states and accessibility; run the [regression guard](../agent/REGRESSION_GUARD.md).
7. **Log**: Write a `daily_logs` entry listing files touched and status; record schema, API, environment or architecture changes in `project_context_updates` and the memory bank.
8. **Update status**: Set the task to `in-review` when verified, or `blocked` under the [blocker policy](blocker-policy.md); then move to the next ready task.
