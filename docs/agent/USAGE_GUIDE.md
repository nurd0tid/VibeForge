# VibeForge Agent Usage Guide

This guide is the reference for chat commands, skill mentions and agent tools. It absorbs the former `TOOLING_AND_COMMANDS.md`. The lists below match `src/app/(app)/workspace/agent/menus.ts` and the tool list in `src/app/api/ai/chat/route.ts`.

---

## Effective Prompting Strategies

### 1. Use @ to Invoke Skills
Type `@` in the chat input to invoke a skill:

| Skill | Purpose |
|-------|---------|
| `@planning` | Generate a task plan |
| `@create-task` | Create tasks in NocoDB from a file or plan |
| `@schedule` | Create schedule records in NocoDB from a file or plan |
| `@review-code` | Review code changes |
| `@daily-log` | Append a session to the daily log |
| `@audit` | Audit the project and list evidence |
| `@security` | Review auth, secrets, and input checks |
| `@cicd` | Check the build, test, and release path |
| `@api` | Write an API contract before the code |
| `@next-action` | Name the single next move |
| `@update-context` | Update project context |
| `@context-engineering` | Analyze and optimize project context |
| `@frontend-ui-engineering` | Build UI components and pages |
| `@structured-file-editing` | Edit files with search and replace |
| `@diff-viewer` | Review code diffs and changes |
| `@task-play-workflow` | Execute the task play workflow |
| `@nocodb-persistence` | Manage NocoDB data persistence |
| `@update-memory-bank` | Update the project memory bank (UMB) |
| `@mcp-tooling` | Use MCP server tools |
| `@debugging` | Debug and fix errors |
| `@regression-guard` | Check for regressions before shipping |
| `@documentation-update` | Update project documentation |
| `@definition-of-done` | Verify the task meets the done criteria |

Examples:
```
@planning create a plan for implementing auth with NextAuth
@create-task implement dark mode across all pages
```

### 2. Use # to Attach Files
Type `#` to search for and attach a file to the current context:
```
#src/app/page.tsx - include this file as context
```

### 3. Use / for Commands
```
/new          - Start a new chat session
/sessions     - Show saved sessions
/clear        - Clear the current conversation
/compact      - Compress context to save tokens
/mcp-list     - Show connected MCP servers
/init-memory  - Initialize the memory bank for the current project
```

### 4. Use UMB to Update Memory
Type `@update-memory-bank` or any of the following to trigger a memory bank update:
- `UMB`
- `update memory`
- `sync memory`
- `update memory bank`

The AI updates the memory bank files under `.vibeforge/memory-bank/` (`activeContext.md`, `progress.md`, `decisionLog.md`, and the others listed in [MEMORY_BANK_GUIDE.md](MEMORY_BANK_GUIDE.md)).

---

## Available Agent Tools

All tool calls are streamed and shown in the Chat Workspace; file changes appear as diffs.

| Tool | Function |
|------|----------|
| `list_directory` | List files and folders in a directory |
| `read_file` | Read the contents of a file |
| `edit_file` | Edit an existing file (search and replace) |
| `write_file` | Create a new file |
| `run_command` | Run a shell command and capture its output |
| `memory_list`, `memory_read`, `memory_write` | List, read and write memory bank files |
| `nocodb_create_task` | Create a task record in NocoDB |
| `nocodb_create_schedule` | Create a schedule record in NocoDB |
| `open_preview` | Open a page in the in-app browser beside the chat |

---

## Feature Notes (July 2026)

### Editor & Workspace
- **Auto-scroll to change location** — When the AI edits or creates a file, Monaco Editor automatically scrolls to the changed line.
- **Gutter decorations (green indicators)** — A green bar on the left side of the line numbers marks the area modified by the AI (similar to Git diff indicators in VS Code). Decorations are automatically removed after 6 seconds.
- **File auto-open** — Whenever the AI successfully reads, edits, or creates a file, that file is immediately opened in the editor.
- **Git Diff Side-by-Side** — The Git Diff panel at the bottom of the workspace uses a true Monaco DiffEditor.
- **File creation** — The agent creates new files with `write_file`; `edit_file` changes existing files.

### AI Chat Assistant
- **Per-message model & provider badge** — Each chat bubble displays the model and provider used to generate that specific response (e.g., `9Router · claude-sonnet-4.5`). The badge reflects the model at the time of generation, not the currently active model.
- **Context usage recalculated on model switch** — When the user switches provider or model, the context bar automatically re-estimates token usage based on the current conversation (estimation = characters / 4) and updates the limit according to the new provider's `context_window`.
- **Interrupted Task Resume Banner** — If the agent stops mid-task (e.g., the user switches tabs), a red "Task Interrupted" banner appears upon returning to the workspace, with a **Resume Task** button that restarts the task from the beginning without requiring the prompt to be re-entered.
- **Global AbortController** — The SSE stream is not bound to the component lifecycle, making it more stable during navigation.
- **Delete Session** — Any session in the Sessions popup can be deleted via an X button that appears on hover.
- **`isAgentRunning` is not persisted** — The UI will no longer be stuck in a "running" state after a page refresh or tab switch.

### Provider & Settings
- **Max Output Tokens = -1** — Consistent with Cline behavior: if set to -1 or left empty, the `max_tokens` parameter is not sent to the API, resulting in the provider's default (effectively unlimited).
- **Settings Popover in Chat Header** — Auto Approve and Auto Compact toggles use a clean Switch component inside a gear icon popover, replacing the previous cramped text buttons.
- **Context Usage Bar** — A progress bar in the chat header displays the estimated token usage based on the active provider.

### Memory Bank
- **`/init-memory`** creates the memory bank files under `.vibeforge/memory-bank/` and the `.vibeforge/memory-bank.md` index. [MEMORY_BANK_GUIDE.md](MEMORY_BANK_GUIDE.md) lists them.
- The AI reads the memory bank before beginning work and updates it upon completion.

### Tasks
- **Play Task** — Click the Play button (visible on task card hover) to send a task to the workspace and start the AI Todo Strip.
- **Multi-task batch play** — Select multiple tasks and click "Play X Tasks" to run them as a batch.
- **AI Task Creator** — Includes provider and model selection. The AI makes a real API call to generate tasks (no longer mocked).
- **Pending/Done filter tabs** — Filter the task list to show only pending or completed tasks.

### Docs
- The Docs menu has 16 categories, each reading the Markdown files of one folder under `docs/` (for example Agent Guide, Skills, Setup, Deployment, and Logging).
- Each skill file under `docs/skills/` includes an anti-rationalization table, a verification checklist, and failure handling instructions.

---

## Best Practice Tips

1. **Always run `/init-memory` first** before starting a new project so the AI has complete context.
2. **Run `UMB` after completing a task** so the memory bank is up to date for the next session.
3. **Use `/compact`** when the context bar is nearly full (≥70%) before starting a large task.
4. **Set `context_window` in provider settings** to match the model in use so the context bar is accurate.
5. **Set max output tokens to -1** if you want unlimited output from the provider.
6. **You can switch tabs freely** — if a task is interrupted, the Resume Task banner will appear when you return to the workspace.
