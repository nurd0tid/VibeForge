# VibeForge

![VibeForge Banner](./public/banner.png)

**VibeForge** is an open-source AI coding workspace. The window is an agent chat with an editor, file tree, terminal, and in-app browser beside it. Tasks, plans, schedules, and logs stay in NocoDB once you connect it. A memory bank in the project folder lets a later model continue the work without the old chat.

You can open the app before any of that is configured. Connect a model when you want the agent to run. Connect NocoDB when you want projects and tasks to be saved.

## Who it is for

VibeForge is for a person who wants the coding agent on their own computer, next to the files it is changing. A chat window can suggest a patch, then the person still has to copy it into the project. VibeForge opens the folder, lets the agent read and edit it, and can wait for approval before anything is written.

It is not a hosted IDE. You bring your own model key. Task tracking in NocoDB is optional.

## Try it

A folder on your computer is enough to open the workspace. A model key is the next step, and only when you want the agent to answer. NocoDB is optional.

**Without cloning this repository**

Open the [latest release](https://github.com/nurd0tid/VibeForge/releases/latest). Leave the two Source code links alone.

- Mac, Intel or Apple Silicon: `VibeForge-0.1.15-mac.dmg`. Open it, then drag VibeForge to Applications. The `.zip` and `.tar.gz` beside it are the same app.
- Windows: `VibeForge-0.1.15-windows.exe`. Open it and the app installs.
- Linux is not in this release. Clone the repository and run the commands below.

The app is not signed. The first time macOS says it is from an unidentified developer, right-click VibeForge and choose Open.

**Inside the app**

1. Choose **Open project** and pick a folder.
2. Open **Providers** and connect one model. Until you do, the agent cannot reply.
3. Stop there. Projects, tasks, and logs stay empty until NocoDB is connected in Settings.

---

## 🌟 Key Features

- **Workspace IDE**: A fully featured environment with a file explorer, Monaco Editor, multi-tab editing, built-in terminal, and Git source control.
- **AI Agent Chat**: A streaming AI assistant with autonomous tool execution. Features a structured diff viewer (inline + side-by-side) with Accept/Reject controls and active context tracking.
- **Transparent Agent Activity**: Actionable tool-call cards showing file reads, edits, folder browsing, terminal commands, and memory bank operations—all organized in collapsible accordions.
- **Integrated Task Management**: A Kanban board with "Play Task" functionality, multi-select batch play, Pending/Done filter tabs, and an AI Task Creator.
- **Memory Bank**: `/init-memory` writes the project brain into `.vibeforge/`, including the brief, the next action, locked modules, and an append-only daily log. The guide is [docs/agent/VIBE_CODING.md](./docs/agent/VIBE_CODING.md).
- **Provider Agnostic**: Use any provider! OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek, Mistral, Groq, Ollama, LM Studio, or any OpenAI-compatible endpoint.
- **VPS Workbench**: Save multiple SSH hosts, open interactive shell tabs, and inspect CPU load, memory, disk usage, uptime, and processes from the sidebar.
- **Database Workbench**: Explore schemas, tables, views, functions, and procedures in PostgreSQL or MySQL. Run SQL over a direct connection or a saved VPS tunnel.
- **NocoDB Persistence**: All your Projects, Tasks, Daily Logs, Weekly Logs, Schedules, and Agent Runs are securely synced to NocoDB (Cloud or Self-Hosted). Use AI skills like `@create-task` and `@schedule` to instantly convert plans into NocoDB records.
- **Auto/Manual Diff Approval**: Toggle in Settings. Manual mode requires your explicit approval for code changes, while Auto mode applies them instantly.
- **Context Management**: Visual token usage progress bar, automatic context compaction at 90% threshold, and manual `/compact` command.
- **MCP Support**: Configure external Model Context Protocol (MCP) servers in Settings to extend the agent's capabilities (e.g., direct docs fetching via Context7).
- **23 Agent Skill Mentions**: Select workflow instructions and references from the chat's `@` menu.

## Preview

![Workspace](./docs/readme/workspace.png)

The first screen asks which project to open. Pick a folder on this computer, or clone a repository. Connect GitHub on that screen to see your own repos, including private ones.

![Projects](./docs/readme/projects.png)

Projects, tasks, and logs stay quiet until NocoDB is connected in Settings. An empty list is the first-run state, not a failure.

![Providers](./docs/readme/providers.png)

Connect a model from Providers. The workspace can plan and edit after that. Settings is where the NocoDB base is saved, and it stays on "Not set" until the test succeeds.

## 🛠️ Tech Stack

| Layer | Technology |
|-------|-----------|
| **Framework** | Next.js 16 (App Router) |
| **UI** | React 19, Tailwind CSS v4, shadcn/ui (via `@base-ui/react`) |
| **State** | Zustand (Persisted) |
| **Data Fetching**| TanStack React Query |
| **Editor** | Monaco Editor (`@monaco-editor/react`) |
| **Database** | NocoDB REST API v1 |
| **Icons** | Lucide React |

---

## 🚀 Getting Started

### Open the app first

Download a build from [GitHub Releases](https://github.com/nurd0tid/VibeForge/releases), or run `pnpm dev` from this repo and open [http://localhost:3456](http://localhost:3456). The workspace opens even when NocoDB is not connected. Dashboard, Projects, Tasks, Planner, Schedule, Logs, and Agents stay empty until Settings has a base that answers.

### NocoDB, when you want projects and logs saved

VibeForge stores projects, tasks, plans, schedules, logs, and agent runs in **NocoDB**. Skip this until you need those pages.

#### Option A: NocoDB Cloud (Easiest & Free)
1. Go to [app.nocodb.com](https://app.nocodb.com/) and Sign Up/Log In.
2. Create a new **Base** (database).
3. Get your API token from: **Team & Settings → Tokens → Add Token**.
4. Your Base URL is `https://app.nocodb.com`.
5. Get your `Workspace ID` and `Base ID` from the URL: `https://app.nocodb.com/#/nc/{WORKSPACE_ID}/{BASE_ID}`.

#### Option B: Self-Hosted (Docker)
1. Run NocoDB locally:
   ```bash
   docker run -d --name nocodb -p 8080:8080 nocodb/nocodb:latest
   ```
2. Open [http://localhost:8080](http://localhost:8080) and create an account, workspace, and base.
3. Get your API token from **Team & Settings → Tokens → Add Token**.
4. Extract IDs from the URL as above. Your Base URL is `http://localhost:8080`.

### Setup Instructions

1. **Install Dependencies**
   ```bash
   pnpm install
   ```

2. **Run the App**
   ```bash
   pnpm dev
   ```
   Open [http://localhost:3456](http://localhost:3456), then choose **Open project**. Port **3456** keeps the workspace off the port your own projects usually use.

3. **Connect a model** from Providers when you want the agent to reply. This is the only required configuration after the folder.

4. **Optional: save projects and tasks in NocoDB**
   ```bash
   cp .env.example .env.local
   ```
   Fill in `NOCODB_BASE_URL`, `NOCODB_BASE_ID`, and `NOCODB_API_TOKEN`, then run `node scripts/setup-nocodb.js`. Until this succeeds, those pages stay empty. That is the first-run state.

### Desktop app

`pnpm dev` runs VibeForge in a browser. The desktop installer includes the workspace and checks GitHub for a newer release on launch. **Update** downloads the installer and opens it. **Later** dismisses the notice, and **VibeForge → Check for Updates** runs the check again.

### VPS and Database

Open the workspace menu to show the app sidebar. In **VPS**, save a host, compare the detected SSH fingerprint with a trusted copy, and open a shell or process monitor. In **Database**, save a PostgreSQL or MySQL profile. Select a saved VPS as the tunnel when the database address only resolves from the remote host. Queries start in read-only mode, and profiles and their credentials are stored locally in the app data folder.

Database profiles accept host and port, connection URIs, and local Unix sockets. Use **Test connection** before saving and supply a trusted CA certificate when the server uses a private CA. The schema browser shows table columns, indexes, constraints, triggers, and supported views and routines. The query tool can run selected SQL, explain execution plans, recall queries from the current session, and export displayed results as CSV.

### Workspace panels

**Output** runs workspace commands and shows stdout, stderr, and exit status. Select **Agent commands** to follow commands from a chat run. **Problems** combines editor diagnostics with Dart, Flutter, and TypeScript analysis output. Select a problem to jump to its source. **Git Diff** compares staged, working, or untracked files, and **Agent Logs** opens recorded runs in their original chats.

**Discard All** in Source Control keeps staged work and saves discarded working changes to a Git stash. The confirmation lets you include untracked files.

### Publishing an update

Installed apps only notice an update after a published GitHub Release exists, with a version higher than the one they have, and with the `.dmg` and `.exe` attached. A draft release does not notify anyone.

1. For a new update, set the same higher version in `package.json` and `desktop/package.json`.
2. Commit that change and push `main`.
3. Run `pnpm release`. That command runs typecheck, lint, tests, and the production build. It creates the tag only if those pass.

That pushes the matching tag, such as `v0.1.15`. GitHub Actions builds and publishes the Mac and Windows installers. The update card appears in older desktop builds after the release is published.

If that build fails, keep the same version. The next `pnpm release` replaces the unpublished tag. Raise the version only after a release has actually been published.

---

## ⚡ Performance Optimization

For the fastest, most lightweight workspace experience (especially when streaming large outputs), we highly recommend running the production build:

```bash
pnpm build
pnpm start
```

*This drastically reduces memory usage, eliminates hot-reloads, and provides a near-instant IDE response.*

---

## ⌨️ Shortcuts & Commands

### Workspace Shortcuts
| Shortcut | Action |
|----------|--------|
| `Ctrl+S` / `Cmd+S` | Save active file |
| `Enter` | Send chat message |
| `Shift+Enter` | New line in chat |
| `@` | Trigger skill/file context menu |
| `#` | Trigger file search |
| `/` | Trigger command menu |

### Chat Commands
| Command | Action |
|---------|--------|
| `/new` | Start a new chat session |
| `/clear` | Clear conversation history |
| `/sessions` | View saved sessions |
| `/compact` | Compress LLM context |
| `/mcp-list` | View connected MCP servers |
| `/init-memory` | Initialize memory bank for current project |

### AI Skills (@ mentions)
| Skill | Action |
|-------|--------|
| `@create-task` | Parse a plan or `#file.md` and create atomic tasks in NocoDB. Tasks appear on the `/tasks` Kanban board. |
| `@schedule` | Parse a plan or `#file.md` and create schedule records in NocoDB. Schedules appear on the `/schedule` page. |
| `@planning` | Generate a structured development plan from an objective. |
| `@review-code` | Review code changes for quality and correctness. |
| `@debugging` | Debug and fix errors using Doubt-Driven Development. |
| `@update-memory-bank` | Update the project memory bank (UMB). |
| `@task-play-workflow` | Execute the full task play workflow. |
| `@audit` | Review the change against the project memory and the done criteria. |
| `@security` | Check secrets, auth, and logs without printing secret values. |
| `@cicd` | Review the release and deploy path. |
| `@api` | Review an API change for contracts and errors. |
| `@next-action` | Write the single next move into the memory bank. |
| `@daily-log` | Append a session to the daily log. |
| `@update-context` | Update project context. |
| `@context-engineering` | Review and optimize project context. |
| `@frontend-ui-engineering` | Build UI components and pages. |
| `@structured-file-editing` | Edit files with search and replace. |
| `@diff-viewer` | Review code changes. |
| `@nocodb-persistence` | Work with NocoDB records. |
| `@mcp-tooling` | Work with MCP server tools. |
| `@regression-guard` | Check for regressions. |
| `@documentation-update` | Update project documentation. |
| `@definition-of-done` | Verify the task's completion criteria. |

---

## 🤖 AI Provider Setup

1. Navigate to the **Providers** page in VibeForge.
2. Click **Add Provider**. Select a preset (OpenAI, Anthropic, Gemini, etc.) or use Custom.
3. Enter your Base URL, API Key, and Default Model.
4. Set Context Window and Max Output Tokens (use `-1` for provider defaults).
5. Click **Test Connection** to verify it works, then save.

---

## 📖 Documentation

All documentation is browsable directly inside the **Docs** page within the app. Categories include:
- Architecture & Tech Stack
- AI & MCP Integration
- AI Agent Workflows & Skills
- UI/UX Standards
- Database Schemas
- Prompt Templates & Checklists

## License

VibeForge is released under the [MIT License](./LICENSE). You can use it, change it, and contribute to it.

## 🤝 Contributing

Contributions are heavily encouraged! Before submitting a Pull Request, please read our [CONTRIBUTING.md](./CONTRIBUTING.md) and ensure you align with the rules set in `AGENTS.md`.

---

*Built for developers who want the power of autonomous AI with the safety of a structured, observable environment.*
