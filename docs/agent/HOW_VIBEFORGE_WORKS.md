# How VibeForge Works

This is the single overview of the VibeForge system for agents. It absorbs the former `VIBEFORGE_OVERVIEW.md` and `AGENT_WORKFLOW.md`. The expanded product scope (Design Studio, Flutter Builder, API Workbench, Docker and the other workbenches) is defined in the [Revision 4 contract](../overview/VIBEFORGE_MASTER_CONTRACT_V4.md); its status lives in the [feature parity ledger](../overview/FEATURE_PARITY_LEDGER.md). This page describes the core workspace and its in-app agent.

## Overview

VibeForge is an AI-native IDE workspace and project management system. It integrates an AI assistant with structured file editing, terminal execution, persistent task tracking, optional database-backed state (NocoDB), and a memory bank that serves as each project's long-term brain. Every component is governed by guardrails that mandate verification and prohibit rationalization.

## Architecture and Tech Stack

VibeForge is a Next.js 16 App Router application, shipped as an Electron desktop app.

- **Frontend**: React, Tailwind CSS v4, shadcn/ui on `@base-ui/react`, and `react-resizable-panels` for the IDE layout. Forms use Zod v4 with react-hook-form.
- **Agent gateway**: Server routes (`/api/ai/chat`, `/api/ai/agent`) handle prompts, tool execution, context management and MCP integration.
- **Persistence**: Optional NocoDB REST API v1 for projects, tasks, logs and agent runs; local files for provider, MCP and workbench configuration.

Main modules: the **chat assistant** (connects to LLM providers), the **workspace and explorer** (progressive disclosure of the file system), the **editor and diff viewer** (agent edits are shown as diffs for approval), the **agent activity monitor**, and the **memory bank**.

---

## Agent Gateway and Task Lifecycle

Every non-trivial task passes through these phases in order. Skipping a phase is a protocol violation.

| Phase | Description | Output |
|-------|-------------|--------|
| **Define** | Establish concrete, unambiguous requirements and what "done" means. Do not begin coding. | Written requirements statement |
| **Plan** | Draft the approach. Write the plan to the memory bank before any code changes. | Plan in `activeContext.md` |
| **Build** | Execute incremental changes in thin vertical slices; each slice leaves the code valid. | Modified files, each verified |
| **Verify** | Run typecheck, lint, tests and build. All must be clean. | Command output as evidence |
| **Review** | Evaluate the output against [DONE_CRITERIA.md](DONE_CRITERIA.md). | Done Declaration |
| **Ship** | Sync the memory bank, summarize changed files, and surface remaining risks. | Updated memory bank, session summary |

---

## Chat Modes

The chat composer offers four modes (`src/app/(app)/workspace/agent/modes.ts`). Approval is a separate setting (manual or auto).

| Mode | Purpose | Key Constraint |
|------|---------|----------------|
| **Agent** | Edits the project and runs commands. | Obeys Chesterton's Fence; no code removed without understanding why it exists. Destructive tools always wait for an explicit Allow. |
| **Plan** | Writes a plan before any edits. | Read only until the plan is approved and built. |
| **Ask** | Answers from the project. | Read only; answers must be grounded in inspected evidence. |
| **Debug** | Finds a failure and checks the fix. | Follows the Doubt-Driven Development protocol below. |

### Doubt-Driven Development Protocol

| Step | Action | Output |
|------|--------|--------|
| **1. CLAIM** | State what you believe is happening as a concrete hypothesis. | Written hypothesis |
| **2. EXTRACT** | Pull the exact code, logs, error messages and data that relate to the claim. | Relevant snippets, verbatim |
| **3. DOUBT** | Challenge the claim: edge cases, alternative explanations, hidden assumptions. | Counter-hypotheses or gaps |
| **4. RECONCILE** | Match the evidence against reality: does the claim hold, fail, or stay indeterminate? | Confirmed diagnosis or narrowed investigation |
| **5. STOP** | If reconciled, implement the targeted fix. If indeterminate, stop and ask the user. Do not guess. | Fix or explicit request for input |

### When to Stop and Ask

- Required context is missing and cannot be found with the available tools.
- An unknown or undocumented API is encountered.
- Several consecutive attempts to fix a bug have failed.
- You are about to delete code whose purpose is not fully understood.
- The task scope has changed or expanded beyond its definition.
- An error cannot be explained after applying the protocol above.

---

## Memory Bank — The Project's Brain

`/init-memory` creates the memory bank in each user project: sub-files under `.vibeforge/memory-bank/` and an index at `.vibeforge/memory-bank.md`. It is the **single source of truth** for project context, decisions, and progress across sessions. The agent reads and writes it with the `memory_list`, `memory_read` and `memory_write` tools. See [MEMORY_BANK_GUIDE.md](MEMORY_BANK_GUIDE.md) for the file list and update rules.

Because the agent has no persistent memory between sessions, the memory bank **is** the agent's continuity:

- **Session start**: Read the project's agent rules, then at minimum `activeContext.md`, `progress.md`, `knownIssues.md` and `fixedDoNotBreak.md`. Confirm the task before acting.
- **Session end**: Update `activeContext.md`, `progress.md`, `knownIssues.md` and `fixedDoNotBreak.md` as needed, append to `updateLog.md`, and list all modified files. The task is not done until the memory bank is current.

---

## Workspace & File Explorer

- **Progressive Disclosure**: Load only the files and context needed for the current task. Do not dump entire directories into context.
- **Bi-Directional Sync**: When modifying the project, update the memory bank simultaneously — not after, not later.

---

## Agent Activity & Task Play

- **Agent Activity Log**: Records every tool invocation and step during a session, as an audit trail.
- **Task Play**: Tasks are sent to the workspace with Play; see [TASK_PLAY_WORKFLOW.md](TASK_PLAY_WORKFLOW.md).
- **ActiveTodoStrip**: A live task list generated above the chat input when a prompt is running.

---

## Structured Editing & Diff Viewer

- **Structured File Editing**: Existing files change through `edit_file`; new files are created with `write_file`. Both produce precise diffs. See [STRUCTURED_EDITING.md](STRUCTURED_EDITING.md).
- **Diff Viewer**: Removed lines in red, added lines in green; inline and side-by-side views.
- **Manual Approve Mode**: The agent pauses on each diff and waits for explicit approval.

---

## NocoDB Persistence

VibeForge uses NocoDB, when connected, as its persistent storage layer via the REST API v1. See the [schema](../database/nocodb-schema.md) and [setup](../database/nocodb-setup.md).

- **Column access uses the Title key**: `record['Field Name']` — not the snake_case column name.
- Always use the `getField()` and `getFieldBool()` helper functions from `src/lib/nocodb-fields.ts`.
- Never assume a field's key format without checking the NocoDB table schema.

---

## Provider Connections

The agent supports multiple LLM providers configured on the Providers page; keys stay in `providers.local.json` (desktop user data folder, or `.vibeforge/providers.local.json` in development). [Provider rules](../ai/provider-rules.md) list the presets and rules:

- Cloud, aggregator and local presets, including OpenAI, Anthropic, Gemini, OpenRouter, 9Router, DeepSeek, Groq, Mistral, Ollama and LM Studio.
- Custom OpenAI-compatible providers via Base URL + API Key + Model ID.
- Test Connection must display the correct provider display name. Toast messages must never show `undefined`.

---

## MCP Tools

- MCP servers are configured in Settings and stored in `mcp.json` (desktop user data folder, or `.vibeforge/mcp.json` in development). See [MCP rules](../ai/mcp-rules.md#4-mcp-servers-configured-in-vibeforge).
- Once connected, the agent discovers and routes relevant queries through the server's tools.
- API keys and credentials associated with MCP servers must never be logged or exposed.

---

## Skills

Skills encode **Process over Prose** — they are step-by-step workflows, not descriptions. See [SKILLS_INDEX.md](SKILLS_INDEX.md) for the catalog and [USAGE_GUIDE.md](USAGE_GUIDE.md) for the `@` mentions available in the chat.

---

## Approval, Error Handling & Verification

- **Manual Approve**: Critical or destructive changes require explicit user approval before execution.
- **Error Handling**: Stop and ask the user if encountering an unexplained error. Do not rationalize or skip errors.
- **Verification is Non-Negotiable**: `pnpm run typecheck`, `pnpm run lint`, and `pnpm build` must all pass before any task is declared done.

---

## Context Management

- **Token Progress Bar**: Monitors context window usage in real time.
- **Auto Compact**: When usage becomes high, trigger `/compact` to compress context. Load only the files required for the immediate next step.
