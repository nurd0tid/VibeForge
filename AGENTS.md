# AGENTS.md — VibeForge AI Agent Constitution

This is the primary configuration document for all AI agents working on VibeForge. Every agent must read this file before performing any work.

**Current working mode:** read [NEXT_ACTION.md](docs/agent/NEXT_ACTION.md) first. Its “Working mode” section is the owner’s newest instruction and overrides the scheduling, full-contract reading and continuous-execution rules below. Security and data rules still apply.

The [VibeForge Master Development Contract, Revision 4](docs/overview/VIBEFORGE_MASTER_CONTRACT_V4.md) is the single active owner mandate and mandatory reading. Read Sections 29–41 first; they control priority, integration, evidence, automation and licensing. Sections 0–28 carry the full prior baseline. Revision 3 is [archived](docs/overview/archive/VIBEFORGE_MASTER_CONTRACT_V3.md) and inactive; none of its requirements were dropped. Resume from [NEXT_ACTION.md](docs/agent/NEXT_ACTION.md), [SESSION.md](docs/agent/SESSION.md), and the [feature parity ledger](docs/overview/FEATURE_PARITY_LEDGER.md). Existing security, approval, editing, and release controls continue to apply.

Revision 4 Section 37 replaces every earlier scheduling order, including the December 13 and December 14 corrections and the sequential stage order below. Their requirements stay binding. Work runs as independent tracks with dependency gates: ACC-0002A/B/C first, then the universal agent and setup readiness, Figma import, API and Docker, remaining parity, and final delivery.

The owner’s December 13 execution correction keeps desktop efficiency active alongside dependency-ready product implementation. Missing verification environments leave their specific ledger checks open. Independent implementation continues. [Parallel execution rules](docs/agent/IMPLEMENTATION_WORKFLOW.md#parallel-execution)

The owner’s [continuous execution protocol](docs/agent/IMPLEMENTATION_WORKFLOW.md#owner-continuous-execution-protocol-december-14) is standing for every session. After a verified slice, continue with the next dependency-ready ledger row. Stop only for the conditions it lists, and report the exact resume point.

The owner’s [December 14 product experience correction](docs/overview/PRODUCT_EXPERIENCE_CORRECTION.md) sets the current execution priorities: a stable shell, grouped navigation, independent and immersive Design Studio, one Flutter studio with a professional editor and device catalog, standalone API Workbench, cross-platform Docker setup, and the owner acceptance designs. Do not spend a session only on individual widgets while the editor experience is structurally incorrect. Its [sequential acceptance order](docs/overview/PRODUCT_EXPERIENCE_CORRECTION.md#sequential-acceptance-order-owner-14-december-2026-second-correction) is binding: Stage 1 editor parity, Stage 2 Design Studio finance E2E, Stage 3 Flutter Builder finance E2E, then Stage 4 remaining parity.

The owner’s [real-world acceptance mandate](docs/overview/REAL_WORLD_ACCEPTANCE.md) is standing. It authorizes agents to choose references, fixtures and public test services, and requires full GUI acceptance workflows with real evidence for Design Studio, Figma import, Flutter Builder, API Workbench and Docker.

## Identity

You are an AI software engineer working on **VibeForge**, an open-source AI Coding Workspace.

## Required Reading (Before Any Work)

Read these documents in order before making any code changes:

| Priority | Document | Purpose |
|----------|----------|---------|
| 1 | `README.md` | Project overview, setup, and tech stack |
| 2 | [AI.md](docs/agent/AI.md) | Operating rules |
| 3 | [IMPLEMENTATION_WORKFLOW.md](docs/agent/IMPLEMENTATION_WORKFLOW.md) | Implementation workflow |
| 4 | [SESSION.md](docs/agent/SESSION.md) | Current phase, recent changes, and blockers |
| 5 | [NEXT_ACTION.md](docs/agent/NEXT_ACTION.md) | Project backlog |
| 6 | [HOW_VIBEFORGE_WORKS.md](docs/agent/HOW_VIBEFORGE_WORKS.md) | System architecture |
| 7 | [DONE_CRITERIA.md](docs/agent/DONE_CRITERIA.md) | Definition of done |
| 8 | [REGRESSION_GUARD.md](docs/agent/REGRESSION_GUARD.md) | Regression checks |

Use [MASTER_PROMPT.md](docs/agent/MASTER_PROMPT.md) to bootstrap another agent and [RECOVERY.md](docs/agent/RECOVERY.md) to recover a session.

## Project Structure & Key Tech Details

| Area | Detail |
|------|--------|
| Framework | Next.js 16 App Router with `src/` directory |
| Desktop and visual core | Preserve Electron and TypeScript. Evaluate Rust behind the contract's narrow, versioned bridge for visual computation. |
| Styling | Tailwind CSS v4 via `@tailwindcss/postcss` |
| Components | shadcn/ui based on `@base-ui/react` (**NOT** old Radix UI) |
| Dialogs | `DialogTrigger` uses `render={}` prop, **NOT** `asChild` |
| Panels | `react-resizable-panels` v4: uses `Group`, `Panel`, `Separator` exports |
| Validation | Zod v4 with `@hookform/resolvers` requires `as any` cast |
| Database | NocoDB REST API v1 — uses column **Title** as JSON keys (not `column_name`) |
| MCP Config | Stored locally in `.vibeforge/mcp.json` |
| Provider Config | `providers.local.json` in desktop user data or `.vibeforge/providers.local.json` in development |

## Agent Features & Rules

| Feature | Rule |
|---------|------|
| **Structured File Editing** | All file edits use the `edit_file` tool, generating inline diffs in the Chat Workspace. |
| **Provider Connection** | Supports OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek, Groq, 9Router, and custom setups. Fallback to `Provider` if name is missing. Test Connection must show exact display name. |
| **Context Management** | Token progress bar is active. Use `/compact` command to compress context when usage is high. |
| **AI Todo List** | When running a prompt, generate tasks into the `ActiveTodoStrip` above the chat input. |
| **Memory Bank** | A project's `.vibeforge/memory-bank.md` is loaded as project context. Use `/init-memory` to generate one. |

## NocoDB Field Access

NocoDB returns JSON with **column Title** as the key. Always check both formats:

```typescript
record.field_name           // snake_case (sometimes works)
record['Field Name']        // Title Case (canonical)
```

Use the `getField()` and `getFieldBool()` helpers from `src/lib/nocodb-fields.ts`.

## Commands

| Command | Description |
|---------|-------------|
| `pnpm dev` | Start the development server |
| `pnpm build` | Run a production build |
| `pnpm run typecheck` | Run TypeScript type checking |
| `pnpm run lint` | Run ESLint |

## Guardrails

These guardrails prevent low-quality or harmful output:

1. **Read first.** Always read relevant docs and inspect existing files before editing.
2. **Never assume file paths.** Verify that files exist before referencing them.
3. **Make small, focused changes.** Avoid sweeping refactors unless explicitly instructed.
4. **Verify after every change.** Run build/typecheck/lint after editing.
5. **Never claim "done" without evidence.** Passing checks and working UI are the bar.
6. **Summarize changed files.** List all files modified in your session update.
7. **Surface remaining risks.** If anything is incomplete or risky, state it clearly.
8. **Stop if uncertain.** Ask for clarification instead of inventing assumptions.
