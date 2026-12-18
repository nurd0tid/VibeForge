# Control-by-control audit (UI-AUD-0001), 15 December 2026

macOS Intel (darwin x64), Electron 45.7 against the `pnpm dev` server, working tree on `main` at `2e6ce31` plus uncommitted changes. Fictional fixture data only.

## How it was run

```bash
node scripts/desktop-control-audit.mjs <output-directory> [route ...]
node scripts/desktop-workspace-explorer-e2e.mjs [screenshot-directory]
node scripts/desktop-work-consistency-e2e.mjs [screenshot-directory]
```

`desktop-control-audit.mjs` opens each of the 18 routes in Electron and presses every visible control in turn. It records what changed: the URL, an overlay that opened, focus, text, the clipboard, a download, a new window, or a brief change of the page such as a spinner. After each press it returns the page to its start state.

- **Fixture data.** Project, task, schedule, plan, log and agent reads come from an in-memory fixture served through DevTools `Fetch`.
- **Blocked writes.** Every write to `/api` is answered with 409 and never reaches NocoDB, Docker or the file system.
- **Skipped controls.** Controls whose label names a side effect outside the page are recorded as skipped, not pressed: delete, remove, install, start, stop, run, send, connect, import, and open… (a native file dialog).
- **Shell controls.** Sidebar, status bar and agent dock controls are pressed once, on the first route.
- **Load errors.** Errors raised while a page loads are recorded separately.

## Result ([report.md](report.md))

Third run, 15 December 2026. The audit opens every dialog, menu and list and presses each control inside it, reloading the page and reopening the overlay before each one. It also opens every dropdown inside a dialog and chooses each of its options; for a Select, the field must then show the chosen option's label. Each save is refused with 409, and the app must then show a message (a toast, an alert or an inline error).

| Outcome | Count |
|---|---|
| Works | 284, of which 154 inside dialogs and menus (81 dropdown options chosen one by one), plus 369 shell controls pressed on the first route |
| Silent failure, covered, error, load error | 0 |
| No effect | 2: Projects › New Project › Status showed the stored value (`planning`) instead of its label. Fixed; a rerun of `/projects` shows 0 |
| Gone after reset | 2: API Workbench "New request" (adds a tab, by design), and one Add Provider option the audit could not reopen in time; it works in the rerun and in Edit Provider |
| Skipped (side effects outside the page) | 21, each tested in `desktop-side-effects-e2e.mjs` or its workbench's E2E (below) |

Keyboard shortcuts, the desktop menu and the command palette: `node scripts/desktop-shortcuts-e2e.mjs`, 7 of 7. Every menu command is checked from a page other than the Workspace.

## Defects found and fixed

| Defect | Fix | Proof |
|---|---|---|
| Workspace New File, New Folder, Rename and Forward a Port did nothing and threw `prompt() is not supported` (Electron has no `window.prompt`) | In-app name dialog `src/lib/ask-text.tsx` with name checks; Delete uses the app's own confirmation | `desktop-workspace-explorer-e2e.mjs`: 7 of 7, screenshots in [explorer/](explorer/) |
| New File with an existing name silently overwrote the file | `PUT /api/workspace/file` with `createOnly` writes with `wx` and returns 409 "`name` already exists." | same E2E: README.md keeps its content |
| Projects page failed hydration when the list arrived before hydration ended | The grid keeps the skeleton until hydration ends | audit load check: no load error on `/projects` |
| Schedule: a day's **+** opened "Edit Schedule Item", and Update sent `PATCH /api/schedules/undefined` | A prefilled item without an `Id` is a new item | `desktop-work-consistency-e2e.mjs`: 8 of 8 |
| Docs category cards were not focusable or pressable from the keyboard | Each card is a real button; the back button is labelled | audit: 16 Docs controls work |
| Unnamed icon buttons on Projects (copy path, copy URL, delete) and the Kanban card checkboxes | `aria-label` and `title` | audit: no unnamed controls remain |
| Menu commands (Settings, New Agent, Save, Show Terminal, Go to File, Open Recent, Workspace Guide) did nothing on any page but the Workspace | App-wide command router `src/lib/app-commands.ts` + `AppCommandRouter`: the open page's handler runs, else the command's default; Workspace commands open the Workspace first | `desktop-shortcuts-e2e.mjs` 7/7; `src/lib/app-commands.test.ts` 2/2 |
| ⌘J could not close the terminal while it had focus; a terminal that finished starting took focus from an open palette or field | Workspace shortcuts listen in the capture phase; the terminal takes focus on start only if nothing else has it | `desktop-shortcuts-e2e.mjs` |
| The command palette listed "Settings" twice and both entries highlighted together | One entry; the palette gained an Actions group (New Agent, Open Folder, Go to File, Show Terminal, theme) | same |
| Projects › New Project › Status showed `planning` instead of "Planning" | The Select gets its `items` | audit rerun of `/projects` |
| Workspace ignored the light theme | The Workspace's colours became theme variables; the editor, diff view and terminal follow the theme | explorer and side-effect E2Es |
| A toast covered a side drawer's Save and Delete buttons | Toasts move to the bottom left while a right drawer is open | `desktop-side-effects-e2e.mjs` asserts no overlap |
| Edit Provider opened with "Select provider..." for providers saved without a `presetId`, and Update Provider then did nothing: the page read `provider.type`, while NocoDB returns the title `Type`, and fell back to a preset id that does not exist | `presetForStored` in `src/lib/provider-presets.ts` matches the preset by id, then type, then Custom; Update explains a missing type instead of returning silently; the table and the row's Test button read the title-case fields | `src/lib/provider-presets.test.ts` 2/2; audit: Update Provider sends its save |

## Skipped controls: isolated tests

The audit does not press controls that act outside the page. Each of the 21 is covered by an isolated test instead.

`node scripts/desktop-side-effects-e2e.mjs [screenshot-directory]` runs 14 of 14 journeys in Electron. Screenshots are in [side-effects/](side-effects/).

- **Native pickers.** These open the operating system's picker from Electron's main process. The test harness starts that process with its inspector (`launchWorkspace({ mainProcess: true })`) and answers the picker once with a temporary folder or file, or cancels it. The app has no test hook.
  - **Workspace Open Folder:** shows the project home. Cancelling the picker and going back keeps the folder open; choosing a folder opens it.
  - **Flutter Builder "Open a Flutter project…":** opens the chosen Flutter folder.
  - **Design Studio Open…:** a file that is not a design shows an error; a `.vfdesign.json` copy opens. The evidence file is unchanged.
- **Projects Browse:** the app's own folder list, over real temporary folders. It opens `pick-me` and fills in the path and name.
- **Terminal.** Show Terminal starts a real shell in the open folder (`echo vf-$((6*7))` printed `vf-42`). The activity bar's Terminal button hides and shows it.
- **Deletes.** Project, provider, schedule item and task, against fixture data:
  - each one asks first, and Cancel sends nothing;
  - Delete sends the request and removes the item;
  - a delete the server refuses shows the server's reason and keeps the item.
- **Play Task.** Opens the Workspace with the agent chat and Tasks panel visible, and runs the agent with the task. The fixture supplies the reply, so no provider is called. It then saves the report and marks the task done.

Covered by existing tests instead:
- **API Workbench Import and "Import cURL or Postman":** `desktop-api-e2e.mjs`.
- **Design Studio "Import .fig…":** `desktop-fig-import-e2e.mjs`.
- **Docker "Start OrbStack":** `desktop-docker-e2e.mjs --from-stopped`. That test stops and restarts the real engine, so it is run by hand and not here.

Defects these tests found and fixed:

| Defect | Fix |
|---|---|
| A refused save or delete (tasks, schedules, projects, providers, MCP servers, plans, logs) said only "Failed to …", dropping the server's reason | `src/lib/response-error.ts` (test 1/1) uses the server's `error` or `message`, else names the HTTP status |
| Play Task ran the agent out of sight: the Workspace reset the side panel to the explorer, and the chat stayed closed | Playing a task opens the agent chat and the Tasks panel |

Noted, not changed: a toast at the bottom right covers a side drawer's footer buttons for a few seconds.

## Not covered (still open in UI-AUD-0001)

- Right-click menus outside the Workspace.
- Windows, Linux and the packaged app.
