# VibeForge

![VibeForge](./public/banner.png)

VibeForge is a free, open-source, local-first desktop workspace for designing, building and shipping apps. It brings these tools into one window, all working on the same project:

- a design editor;
- a visual Flutter builder;
- a code editor with an AI agent;
- an API client;
- Docker, database and SSH workbenches;
- task planning.

No account is required, and the core tools run on your own computer.

## Showcase

### Design Studio

A three-screen finance app designed from a blank document in Design Studio. It uses components, auto layout, vectors and images, and every layer stays editable.

![Design Studio: building the finance design (12× speed)](./docs/overview/evidence/acceptance/design-finance-recording/video/finance-design-creation-12x.gif)

![Design Studio: the finished, editable finance design](./docs/overview/evidence/acceptance/design-finance-recording/screenshots/finance-05-all-screens.png)

The editable design file and its images are in [`design-finance-recording/`](./docs/overview/evidence/acceptance/design-finance-recording/). The GIF is a 12× time-lapse of the real GUI run, scripted with the same controls a user clicks.

### Flutter Builder

The same finance app was built by hand in Flutter Builder, widget by widget, rather than converted from the design. It has:

- reusable components;
- real navigation between the three screens;
- working chart tabs and a deposit-method choice;
- responsive layout;
- generated Dart that runs with the standard Flutter tools.

![Flutter Builder: building the finance app](./docs/overview/evidence/acceptance/builder-finance-manual/builder-build.gif)

![Flutter Builder: the finished app in the Builder](./docs/overview/evidence/acceptance/builder-finance-manual/builder.png)

The editable Builder project and the complete Flutter source project are in [`builder-finance-manual/`](./docs/overview/evidence/acceptance/builder-finance-manual/). All financial data in these examples is fictional.

## What is inside

| Workbench | What it does |
|---|---|
| **Design Studio** | An infinite canvas with pages, frames, layers and the usual shapes, pen and vector editing. It has fills, strokes and effects; text; auto layout and constraints; components, instances and variants; and prototyping. It exports PNG (with transparency), JPG, SVG and PDF, and can import `.fig` files. A design works on its own, or can be linked to a project. |
| **Flutter Builder** | A widget palette and tree, a device canvas with a device catalog, and an inspector. It has reusable components, state, actions and navigation, and API data binding. It turns designs into Flutter pages through a review step. The output is ordinary Dart that you can edit by hand without losing those changes. It also has a Flutter Web preview, and runs on devices and simulators through your own Flutter SDK. |
| **Code Workspace** | Monaco editor with TypeScript and Dart language servers (diagnostics, go to definition, references, rename with preview, symbols), file explorer, search, Git, terminal, problems and output panels, and an in-app browser. An AI agent edits through reviewable diffs. |
| **AI agent** | Works in every workbench, with its own tools for each. It uses your own provider: OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek, Groq, Ollama, LM Studio or any OpenAI-compatible endpoint. It asks for approval before it writes, and keeps project memory in `.vibeforge/`. |
| **API Workbench** | Collections, environments and variables; HTTP, GraphQL (with schema browser) and WebSocket. It also has auth, tests, a collection runner, history, and cURL and Postman import and export. No project is needed. |
| **Docker Workbench** | Containers, images, volumes, networks, Compose stacks, logs, a shell inside containers, and metrics. It works with OrbStack, Docker Desktop, Colima, Rancher Desktop, Podman, Docker Engine or WSL 2. VibeForge never changes your global Docker context. |
| **Database and VPS** | PostgreSQL and MySQL with SSH tunnels, a schema browser and read-only-first queries. SSH hosts with fingerprint checks, shells, monitoring, SFTP files, process signals and port forwards. |
| **Planning** | Projects, a Kanban board with "Play Task" (the agent works the task), a planner, a schedule and logs. These are stored in NocoDB when you connect one, and are optional. |
| **Setup Center** | Detects Flutter, Android, Xcode, CocoaPods, Docker, Git and Node.js. It explains what is missing and guides each installation. Nothing is installed without your approval. |

## Install

Download the latest build from [GitHub Releases](https://github.com/nurd0tid/VibeForge/releases/latest):

- **macOS:** the `.dmg`. Open it and drag VibeForge to Applications. The build is not signed, so the first time, right-click the app and choose **Open**.
- **Windows:** the `.exe` installer.
- **Linux:** no build yet. Run it from source (below).

The installed app checks GitHub for new releases. **Update** downloads the new installer.

Optional tools, each needed only for its own workbench:

- the [Flutter SDK](https://docs.flutter.dev/get-started/install) for running Flutter apps;
- a Docker engine for the Docker Workbench;
- a model provider for the AI agent;
- [NocoDB](https://nocodb.com) to save projects and tasks.

The Setup Center inside the app checks each of these.

## Run from source

```bash
pnpm install
pnpm dev
```

```bash
pnpm desktop
```

`pnpm dev` serves the app at `http://localhost:3456`; `pnpm desktop` opens the desktop window against it. To build a local macOS installer for your own architecture, run `pnpm desktop:installer:mac`. It needs Node.js and Rust (with Cargo), and the output is under `release/`.

| Command | Purpose |
|---|---|
| `pnpm run typecheck` | TypeScript |
| `pnpm run lint` | ESLint |
| `pnpm test` | Unit tests |
| `pnpm build` | Production build |

## First steps

1. Choose **Open project** and pick a folder, or open Design Studio or the API Workbench, which need no folder.
2. Open **Providers** and add a model when you want the agent to work.
3. To keep projects, tasks and logs, open **Settings** and connect NocoDB: NocoDB Cloud, or self-hosted with `docker run -d --name nocodb -p 8080:8080 nocodb/nocodb:latest`.

## Shortcuts

| Shortcut | Action |
|---|---|
| `⌘⇧P` / `Ctrl+Shift+P` | Command palette (navigation and actions) |
| `⌘N` / `Ctrl+N` | New agent chat |
| `⌘O` / `Ctrl+O` | Open folder |
| `⌘P` / `Ctrl+P` | Go to file |
| `⌘J` / `Ctrl+J` | Toggle the terminal |
| `⌘S` / `Ctrl+S` | Save |
| `⌘,` / `Ctrl+,` | Settings |

Menu commands work from every page. In chat, `/` opens commands (`/compact`, `/init-memory` and others), `@` opens skills and `#` attaches a file.

## Architecture

Electron and Next.js 16 (React 19, Tailwind CSS v4, shadcn/ui on Base UI) form the shell. A local server, reachable only from the app window, handles the file, Git, terminal, database and Docker work. Native work, such as SSH, Docker, Flutter, API requests and `.fig` parsing, runs in the Electron main process behind validated IPC. A Rust visual core handles design geometry. Credentials stay in local app data and are never sent to the model without consent. More in [docs/architecture/system-architecture.md](./docs/architecture/system-architecture.md).

## Documentation

- Start at [INDEX.md](./INDEX.md).
- Contributors and AI agents: [AGENTS.md](./AGENTS.md).
- The product requirements: the [master contract](./docs/overview/VIBEFORGE_MASTER_CONTRACT_V4.md).
- What is built and verified: the [feature ledger](./docs/overview/FEATURE_PARITY_LEDGER.md).

## License and credit

VibeForge is released under the [MIT License](./LICENSE). It was created by Muhamad Nur ([nurd0tid](https://github.com/nurd0tid)). Official builds are free on [GitHub Releases](https://github.com/nurd0tid/VibeForge/releases). Copies distributed by others are not official releases. See [NOTICE](./NOTICE) and [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

Contributions are welcome; read [CONTRIBUTING.md](./CONTRIBUTING.md) first.
