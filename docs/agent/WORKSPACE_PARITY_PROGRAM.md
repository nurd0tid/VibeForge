# Workspace Workbench Parity Program

This program tracks the owner's request to make Code Workspace follow familiar VS Code workbench behavior. It is a supporting plan; `NEXT_ACTION.md` remains the canonical pointer for the next executable slice.

## Working method

Each change moves through these gates in order. Keep ownership serial: the current `NEXT_ACTION.md` mode says one agent and one slice at a time, so role changes are review gates, not concurrent writers. A subagent may provide a read-only audit when the owner changes that mode; it must not edit files owned by the active implementation slice. Every gate leaves a reviewable artifact and a clear pass condition; do not skip directly from a screenshot to a broad redesign.

1. **Reference researcher** — inspect official VS Code docs and RSCode's compatibility ledger. Deliver a behavior map for shell regions, editor tabs/groups, Explorer roots, panels, window title, and command/keybinding behavior. Pass when every requirement links to observed reference behavior or is explicitly VibeForge-specific.
2. **QA investigator** — reproduce one owner report at a time in the live Windows app. Deliver a repro card with build, window size, preconditions, exact actions, expected/actual result, screenshot or DOM evidence, and regression boundary. Pass when another person can repeat the same result. The owner currently asked us not to use computer use while their Design Studio E2E is active, so new GUI repro cards wait for that session to finish; existing owner screenshots remain recorded as reported evidence, not fresh verification.
3. **Product analyst** — turn confirmed repro cards into journeys and acceptance criteria, with severity and dependencies. Deliver a compact PRD/table linking each finding to a user outcome and a test. Pass when acceptance criteria are observable and have a clear owner.
4. **Implementer** — make one dependency-ready vertical slice, preserving existing work and approval/security rules. Deliver a focused diff and migration/compatibility notes where state changes.
5. **QA reviewer** — rerun that slice's GUI journey plus targeted checks, inspect active window sizes and keyboard paths, and report evidence and failures. Pass only when the original repro no longer occurs and neighboring flows still work.
6. **Integrator** — update the relevant parity row and this program's phase only after evidence passes; then choose the next eligible slice in `NEXT_ACTION.md`. Never call a source-only fix GUI-accepted.

## Ordered work queue

| Order | Work package | Exit condition |
|---|---|---|
| 1 | Shell identity and model choice | No misleading centered project label; active file is identified by editor tab/breadcrumb; shared Agent model list reflects provider inventory and sends the selected model. Source changes are in place; do GUI regression when the owner releases the active E2E surface. |
| 2 | Explorer and multi-root | Add/close/remove roots have distinct semantics; roots stay in Explorer; opening a root does not unexpectedly navigate to a separate home surface; every file operation resolves under the selected root. |
| 3 | Editor and workbench layout | File open, tab close/reorder, split groups, breadcrumbs, panel and sidebars follow the documented workbench model; the titlebar does not masquerade as a second project header. |
| 4 | Shared Agent continuity | One session and history across workbenches; switching tools does not mint a session; collapse/maximize preserves navigation and running work; model/provider selection stays synchronized. |
| 5 | Import and handoff | Batch-load bundled OFL fonts, accurately label external acquisition, keep unsupported metadata explicit, and verify design-to-code/Flutter transitions without inventing unavailable content. |
| 6 | Acceptance and parity ledger | Run the supported human journeys on Windows, then macOS where available; record remaining platform-only limitations with evidence rather than broad parity claims. |

## Repro inventory captured from owner screenshots

| Finding | Evidence available | Current disposition |
|---|---|---|
| Centered `project + folders · Workspace` label remained visible above an empty/open editor and misrepresented what was active. | Owner screenshot plus prior source/live review. | Removed from source; require GUI regression after the active user E2E session. |
| Model control showed one model as plain text and did not expose the provider's other available models. | Owner screenshot plus prior live model inventory response. | Shared Agent selector now queries provider inventory, keeps a custom/current model option, and has a text fallback; require a send-model GUI check. |
| Workspace folder handling looked unlike VS Code and roots/actions were confusing. | Multiple owner screenshots and requests; no fresh repro allowed during current owner E2E. | Multi-root source path exists; action semantics still need the ordered Explorer repro card and acceptance check. |
| Import report used per-font “Install” links that only opened vendor pages. | Owner screenshot and source inspection. | Link labels now say “Get”; one action lazy-loads bundled OFL Eudoxus Sans/Lobster in VibeForge. This is not OS-wide installation. |
| Figma import showed missing style/metadata and other unsupported properties. | Owner screenshots and real-file import report. | Explicitly remains an engine representation backlog; font loading does not claim to solve metadata fidelity. |
| Agent repeated `design_list_layers`, filled the conversation with duplicate read cards, and failed to identify the `Design` page without the owner opening it. | New Design Studio screenshots show repeated unchanged tool calls; the page list contains `Welcome!`, `Design`, and `Logo`. | Source now supplies page IDs, names, layer counts and top-level frames across pages; adds `design_list_pages`; allows `design_list_layers(pageId)` and stops the turn after an identical read repeats. Needs GUI + provider E2E to prove it picks the right page and answers cleanly. |
| The message stream is hard to scan, uses a serif-looking fallback in the Agent dock, and does not reliably land at the latest message. | New screenshots show tool calls dominating the transcript and reply text in a serif style. | Agent dock explicitly uses the app sans font; the scroll effect now sets the conversation list's own scroll position to its bottom. The duplicate-read cap reduces the major spam source. Needs live check during a real response. |
| Opening a local `C:\\...\\index.html` produced an HTTPS address and a blank/unreachable page; the agent had no browser tool for that file. | New Workspace browser screenshots show `https://C:\\Users...\\index.html` and the failed host page. | Source creates a proper `file:///C:/...` URL, checks that an agent-requested HTML file exists inside an attached Workspace root, and adds global `app_open_browser` handoff. Direct browser local-file handoffs are rejected outside attached roots. Needs installed Desktop/webview E2E. |
| The Figma frame title drawn above a frame did not enter edit mode on double-click. | Owner report and cropped canvas screenshot. | Canvas double-click on a frame/section title now opens an inline rename field and commits through the existing design update path. Needs GUI confirmation with a real imported frame. |
| Agent-generated HTML did not visually match the Figma source; screenshots do not establish a 1:1 comparison, and current tool context contains structural data rather than a rendered screenshot of every page. | Owner report and screenshots of imported design / blank browser. | Page discovery and local preview paths are addressed in source. Exact visual comparison remains unverified; the agent must not claim a match without rendered evidence. |

## Acceptance tracks

### A. Workbench shell and editor semantics

- The shell uses distinct, understandable regions: Activity Bar, Primary Side Bar, editor groups with tabs, optional Panel, optional Secondary Side Bar, and Status Bar.
- Open files are identified by editor tabs and breadcrumbs. A decorative centered label must not duplicate or misstate the active file/workspace. Empty editor state offers actions without pretending a file is open.
- Multi-root folders remain peers in Explorer. Adding a folder adds a root; opening a project follows the explicit Open Project behavior. File actions stay in their owning root.
- Sidebar and panel visibility, editor split, tab close/reorder, context menus, keyboard shortcuts, and focus behavior are checked as interactions, not just screenshots.
- Maximize Agent occupies the editor/content region while preserving the Activity Bar and primary navigation. Minimize hides the surface while a running session remains alive.

### B. Shared Agent and provider/model flow

- All workbenches render the same shared Agent surface, session tabs, and history; tools and context follow the active workbench.
- Provider selection and model selection use the current provider/model inventory, retain a deliberate custom-model path where supported, and stay synchronized with the actual model sent in requests and shown in status/messages.
- Changing project or workbench does not silently create a new conversation or lose relevant context. Cross-workbench handoffs name the source and destination and preserve the user's session.
- Agent output, tool activity, approvals, errors, code blocks, copy controls, and cancellation remain legible and stable during streaming.

### C. Human-use acceptance journeys

1. Open a project, add a second root, browse both roots, open and close files, and verify active-file identity.
2. Use Agent with a listed model, change model, send a harmless prompt, and verify the sent model and response metadata.
3. Move among Workspace, Design Studio, Flutter Builder, API Workbench, Docker, Database, VPS, Planner, Tasks, and Schedule while retaining the same session/history and verifying each workbench's permitted tools.
4. Hand off a design to code and code to design/Flutter; verify created artifacts, destination context, and recovery when no destination project exists.
5. Exercise window resize, collapsed/expanded sidebars, maximized Agent, panel, tab overflow, keyboard navigation, and close/reopen/history flows.
6. Import each available real `.fig` fixture, review the import report, install or resolve all missing fonts from one clearly labeled action, recheck rendering, and confirm unsupported Figma properties remain visible and are not described as fully supported.

### D. Import font resolution

- The import report must distinguish fonts already available, fonts VibeForge can install in one batch, and fonts that require a vendor license or an Apple platform source.
- A button must describe what it actually does. Opening a vendor page must not be labeled “Install”; successful OS installation must be verified before the report changes a font to installed.
- Batch installation must be explicit, user initiated, license compliant, limited to trusted sources, and report per-font success/failure. Recheck must update the rendered-font status.
- Circular Std is a commercial typeface and must not be redistributed without a license. SF Pro is an Apple platform font and cannot be treated as a generally redistributable Windows font. These entries require a licensed/platform-specific path; they cannot be silently included in a universal installer.
- Open-license fonts can be evaluated for a bundled batch path only after their exact license and redistribution terms are recorded. A source page alone is not an install artifact.

## Phase status

| Phase | State | Exit evidence |
|---|---|---|
| Reference baseline | Complete | Official VS Code workbench docs and RSCode README/compatibility ledger reviewed; owner screenshot and current app regions mapped. |
| Reproduction and PRD | In progress | The centered title and model-control reports are reproduced. Remaining shell/editor reports still need an action-by-action repro and acceptance criteria. The import report's per-font “Install” links only open vendor pages; there is no OS font installer bridge today. |
| Vertical implementation slices | In progress | Centered title removed, model catalog selector added, and the Figma import report has one action that loads bundled OFL Eudoxus Sans/Lobster into VibeForge. Typecheck, targeted ESLint, and production build pass. This is app-local font availability, not OS-wide installation; commercial/platform fonts remain vendor paths. Do not infer current GUI evidence after the owner requested no computer use. |
| Cross-workbench regression | Queued | Human-use journeys cover shared sessions, model selection, handoffs, editor layout and navigation. |
| Final acceptance record | Queued | Evidence linked from the existing parity ledger and `NEXT_ACTION.md`; no unsupported parity claim. |

## Current findings to carry forward

- The live screenshot showed `my_first_app +1 folders · Workspace` centered above an empty editor state. That label duplicates the shell and does not identify an open file. The Workspace titlebar label has been removed in source; editor tabs and breadcrumbs remain the file identity.
- Agent's model control was a free-text input. Source now fetches `/api/providers/models` for the chosen provider and presents returned models in a selector, retaining the current model if it is not in the returned catalog. If inventory fetch fails or is empty, the text input remains available and displays a loading/error hint.
- Current screen captures prove layout at the tested Windows window size only. They do not establish full VS Code parity or macOS parity.
- The import report previously rendered one external link per missing font labeled “Install” even though it only opened the publisher's page. Those links now say “Get”. One click loads the bundled OFL Eudoxus Sans and Lobster families into VibeForge and rechecks rendering. This does not install fonts OS-wide. Circular Std still requires a commercial license; SF Pro is platform-specific; Satoshi still uses its publisher's distribution/license flow. They are not represented as installed by the batch action.
- The latest owner screenshot showed `file:///C:/.../index.html` being rewritten to an app-local project preview URL. Source now keeps pasted file URLs direct, accepts arbitrary local files in the isolated Electron browser, and keeps the app's privileged origin blocked. The agent browser tool accepts any explicit `file:///` URL, a project path scoped to an attached Workspace root, or a running HTTP(S) URL; its instructions distinguish static HTML from framework projects with a dev script. Electron main-process policy needs a process restart; renderer code hot reloads. Do not mark this GUI repro fixed until the owner reviews after restart.
- Session history previously showed closed AgentDock sessions only, even though Workspace maintains a mirrored legacy transcript. The panel now lists all AgentDock sessions, including active conversations, and offers a confirmed clear-all action disabled while any session is running. The bridge synchronizes Workspace transcripts into AgentDock. This source behavior still needs GUI review.
- The owner screenshots show Markdown using a serif face despite the workbench's sans-serif shell. Both legacy Workspace and AgentDock Markdown containers now opt into Typography's `prose-sans`. This source change has not been visually reviewed in the running Desktop app.
- The new AgentDock screenshots show repeated raw tool identifiers and a small Stop control. Source now groups calls per assistant turn into one expandable activity summary, uses readable labels for common design/workspace calls, and gives Stop a larger high-contrast button with an accessible name. No GUI claim until owner review.
- The selected custom OpenAI-compatible model had no curated reasoning metadata, so the picker showed only Default. An explicit user-selected Low/Medium/High override now sends `reasoning_effort`; the UI title states the endpoint may ignore or reject it and support is unverified. The wire test confirms the selected `high` value reaches the request body. This does not prove the user's endpoint honors that value or expose private chain-of-thought.
- Global body typography now explicitly uses the bundled Inter font before Windows system sans fallbacks, and the Markdown containers use `prose-sans`. Dev/release visual parity remains unverified without reviewing the running app.
- The Design Studio's `Ctrl+Shift+4` layout-grid toggle previously lived only in component state and returned to visible after reopening. Source now stores the grid visibility preference in localStorage. The app was not restarted or GUI-tested after this change.
- Design agent context previously sent page/layer metadata but no rendered image. Automatic whole-canvas snapshots were removed after the owner reported that they appeared on prompts without a request to capture or send a screenshot. Source now exposes `design_read_images`, which reads embedded image assets by page/layer and sends bounded batches as consented multimodal attachments; legacy implicit `design-canvas.jpg` attachments are removed from live history and provider payloads. Focused unit/type checks pass; real-model visual inspection in the running app remains an owner GUI acceptance gate.
- Workspace Browser's previous webview called `loadURL` before Electron emitted `dom-ready`, causing the runtime error shown in the owner's screenshot. It now waits for `dom-ready` and installs failure listeners before navigating; local-file failures identify the path and show a retry. This requires renderer hot reload, which is active in the development app.
- The owner clarified that “wireframe” means Figma's outline-only canvas view, not an agent screenshot. Design Studio now maps Windows `Ctrl+Shift+O` (also available as `Ctrl+Shift+O` on macOS) to an outline renderer for paths and text contours, with a menu entry and saved preference. Unit checks cover the shortcut mapping; visual acceptance remains pending because the owner requested no Computer Use during the active E2E session.
- Selecting a canvas object now reveals collapsed ancestors and scrolls only the layer-tree viewport to the matching row. Session titles now remove conversational filler and label the first request's intent (for example, `Memahami design pages`) unless the user manually renamed the session.

## Reference set

- [VS Code user interface](https://code.visualstudio.com/docs/editing/getting-started/userinterface) — workbench regions, editor groups, and side-by-side behavior.
- [VS Code custom layout](https://code.visualstudio.com/docs/configure/custom-layout) — visibility and positioning of Activity Bar, sidebars, Panel, and titlebar controls.
- [RSCode repository](https://github.com/rokartur/rscode) — VS Code rebuilt in Rust; its README links the compatibility ledger used to distinguish implemented behavior from visual resemblance.
