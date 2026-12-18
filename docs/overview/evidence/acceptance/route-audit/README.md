# Route audit (UI-AUD-0002)

Recorded 15 December 2026 on macOS 15.8.3 (Intel), Electron, with the dev server.

`scripts/desktop-route-audit.mjs` loads each of the 18 app routes in the real Electron window. It uses a disposable profile and an empty disposable project folder, and it clicks, types and saves nothing. Each route is checked at 1440×900 and 1024×700, in the dark and the light theme: 72 passes. Each pass records:

- uncaught exceptions and console errors;
- failed requests (4xx, 5xx or network failures);
- Next.js error screens and nearly empty pages;
- content past the window edge that no scroll container holds;
- text clipped with no tooltip;
- controls with no accessible name, images with no alt text, and duplicate IDs.

Screen-reader-only text and elements hidden from assistive technology are not counted.

```
node scripts/desktop-route-audit.mjs <out-dir> [route ...]
```

## Before (`before/`)

No route had an exception, console error, failed request, error screen or off-screen content. The full reports are `before/report.md` and `report.json`, and the contact sheets are `before/sheet-*.png`. The findings, including those seen in the screenshots:

| Route | Finding | Fix |
|---|---|---|
| Settings | Dark Mode and the MCP server switches had no accessible name. The MCP delete button was an unnamed icon. | Labelled (`aria-labelledby`, `Use <server>`, `Remove <server>`) |
| Settings | Application Name was a disabled text field that always read "VibeForge": a dead control | Shown as plain text |
| Settings | MCP command line was cut off with no tooltip | Full command as a tooltip |
| Workspace | Folder name in the status bar and on the empty editor was cut off with no tooltip | Full path or name as a tooltip |
| Flutter Builder | A folder that is not a Flutter project gave a red error with only "Try again": a dead end | Explains why, with **Open a Flutter project…**, **Create a Flutter project in Setup** and **Check again** |
| Planner, Schedule, Dashboard | "No project selected" gave no way forward, unlike Tasks | **Go to Projects** button (new `actionHref` on `EmptyState`) |
| Dashboard | "Blocked Tasks 0" was red with a warning icon | Neutral when zero, with "Nothing is blocked" |
| Workspace | Stays dark in the light theme: its components hard-code a dark palette such as `#1c1c1c` and `#1e1e1e` | **Not fixed.** Tracked as UI-AUD-0003 with the Code Workspace track |

The first run also flagged screen-reader-only text and `aria-hidden` inputs inside switches. These were false positives in the script, which now leaves them out.

## After (`after/`)

All 72 passes are clean (`after/report.md`, plus `after/report-flutter-builder-rerun.md` after the last filter fix). `after/fixed-screens.png` shows the new Flutter Builder state, the Planner and Dashboard empty states, and Settings.

## Not covered

- This audit loads pages; it does not exercise controls. The full control inventory, which clicks every control and asserts its effect, is UI-AUD-0001 and is still open.
- Routes were seen with no NocoDB project selected (the configured base has no projects). They were not seen with large datasets.
- Only the dev server was audited, not the packaged app.
- Only macOS was audited.
