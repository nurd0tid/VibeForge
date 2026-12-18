# Definition of Done

A task is **ONLY** considered complete when ALL criteria below are met with verifiable evidence. Claims without proof are rejected. "Seems right," "should work," and "I believe it's fixed" are non-answers.

This is the single definition of done for VibeForge tasks. It absorbs the former `docs/standards/definition-of-done.md` and `docs/checklists/done-checklist.md`. For the expansion scope, the evidence rules in [Section 14 of the master contract](../overview/VIBEFORGE_MASTER_CONTRACT_V4.md#14-quality-gates-and-evidence) and the status rules of the [parity ledger](../overview/FEATURE_PARITY_LEDGER.md) also apply: `implemented` is not `verified`, and only real evidence verifies a row. [IMPLEMENTATION_WORKFLOW.md](IMPLEMENTATION_WORKFLOW.md#strict-definition-of-done) lists the conditions that make a task not done.

---

## Non-Negotiable Principle: Evidence Over Claims

Do not output: *"I have fixed the issue."*

Output: *"I have fixed the issue. Here is the output of `pnpm run typecheck` showing zero errors: `[paste output]`"*

Every completion statement must be accompanied by command output, tool results, or an observable artifact proving the criterion is satisfied.

---

## 1. Acceptance Criteria and Blockers

- **Functional match**: Every bullet in the task's acceptance criteria is implemented, verified and working. Any deviation is explicitly approved by the user and documented.
- **No unresolved blockers**: The task has no active blocker. In a connected NocoDB workspace, every `blockers` record for the task is `resolved` with `resolved_at` set.
- **Task checklist**: The task's own checklist is fully checked.

---

## 2. Code Integrity

| Check | Command | Required Result |
|-------|---------|-----------------|
| Build | `pnpm build` | Completes with no fatal errors |
| Typecheck | `pnpm run typecheck` | Returns **0 errors** |
| Lint | `pnpm run lint` | Returns **0 errors or warnings** on modified files |
| Tests | `pnpm test` (and targeted suites) | All passing |

All applicable checks must be run and their output recorded as evidence. Skipping any one of them fails the Done criteria.

- **No debug logging**: Remove `console.log()` calls added during development unless production logging needs them.
- **Error handling**: Every API route, database call and async operation has a `try/catch` or error boundary with graceful recovery.
- **Path validation**: File paths are verified, never assumed, and file system endpoints validate the paths they receive.

---

## 3. Runtime Integrity

- **Console Clean**: The browser console must contain zero errors or warnings attributable to the change.
- **No Undefined in Toasts**: All user-facing notifications display valid, human-readable strings. No `undefined`, `null`, or `[object Object]` values.
- **No Silent Failures**: Async operations must have error boundaries or catch blocks that surface failures visibly.

---

## 4. UI/UX Integrity

- **UI states**: Loading (skeleton or spinner), empty (clear message and action), error (actionable message), and success (Sonner toast) states are handled and visually distinct.
- **Confirmation**: Destructive actions (delete, overwrite, reset) require a confirmation dialog.
- **Layout Not Broken**: The change adheres strictly to `UI_LAYOUT_RULES.md`. No overlapping panels, incorrect z-index stacking, or broken flexbox/grid structures.
- **Responsiveness Verified**: Elements scale, collapse, or reflow correctly across viewport sizes.
- **No Visual Regressions**: Existing UI elements unrelated to the change are visually unaffected.

---

## 5. Core Functionality and Data

- **Provider/Model Connectivity**: If agent configurations were modified, at least one successful prompt execution through the AI provider (OpenAI, Anthropic, etc.) must be confirmed.
- **NocoDB Persistence**: Data is accurately written to and read from the database. Fields are accessed using the correct column **Title** keys. `getField()` and `getFieldBool()` helpers are used where appropriate. TanStack Query caches are invalidated (or updated optimistically) after mutations.
- **No Broken Flows**: All user flows connected to the changed surface area (auth, project creation, task execution, etc.) remain fully operational.

---

## 6. Security and Branding

- No API keys, passwords or tokens are hardcoded, logged, exposed in the client, or committed.
- No outdated branding or placeholder copy remains.

---

## 7. Memory Bank, Logs and Context (Mandatory)

- The project memory bank (`.vibeforge/memory-bank/` and its `.vibeforge/memory-bank.md` index) **must** be updated to reflect:
  - What was changed and why.
  - Any new architectural decisions made.
  - Any known issues or follow-up items discovered.
- In a connected NocoDB workspace, a `daily_logs` entry is written, and a `project_context_updates` record is added when schemas, APIs or settings changed.
- Memory sync is not optional. An unsynchronized memory bank means the task is **not done**.

---

## 8. Workflow Completeness

- **Doubt-Driven Development Resolved**: Any open doubts raised during the debug cycle have been definitively reconciled — not rationalized away.
- **Regression Guard Passed**: No previously working feature has been broken. See `REGRESSION_GUARD.md`.
- **Files Summarized**: A list of all modified files has been provided in the session update.
- **Remaining Risks Surfaced**: Any incomplete work, known edge cases, or potential follow-up issues are explicitly stated. Do not leave hidden risks.

---

## Done Checklist Template

Use this verbatim when declaring a task complete:

```
## Done Declaration

**Task**: [Task name/description]

**Evidence**:
- Acceptance criteria: [all met / exceptions approved]
- Blockers: [none open]
- `pnpm build`: [PASS / output snippet]
- `pnpm run typecheck`: [PASS / 0 errors]
- `pnpm run lint`: [PASS / 0 warnings on modified files]
- `pnpm test`: [PASS / counts]
- UI states and confirmations: [checked]
- Console clean: [Yes / No issues observed]
- Memory bank and logs updated: [Yes — updated activeContext.md, progress.md, daily log]

**Files Modified**:
- src/components/Foo.tsx
- src/lib/bar.ts

**Remaining Risks**:
- [None | Or explicit statement of risk]
```
