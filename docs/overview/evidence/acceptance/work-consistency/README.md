# Tasks, Kanban, Planner, Schedule and Dashboard agree (WS-WORK-0001 to 0004)

Recorded 15 December 2026 on macOS 15.8.3 (Intel), Electron, with the dev server.

## What was wrong

| Defect | Effect | Fix |
|---|---|---|
| A single task and a project's task list used the same cache key, `['tasks', id]` (schedules too) | Opening task 41 in project 41 would show the list's data in the drawer, or the drawer's data in the list | Keys are now `['tasks','project',id]` and `['tasks','item',id]`. Invalidating `['tasks']` still refreshes both |
| The Dashboard counted only the first page of 24 tasks; Total Projects counted only one page of projects | Wrong Total, In Progress and Blocked counts, and Recent Tasks missed newer tasks, for any project with more than 24 tasks | `useTasks(id, { all: true })` loads every page. Total Projects uses the server's row count |
| The Kanban board and Schedule showed one page until **Load more** was pressed | Columns, the "N tasks" count and filters covered only part of the project | Both load every page |
| Planner's **Convert to Tasks** and **Convert to Schedule** did not refresh the caches | Tasks, Kanban, Schedule and Dashboard showed old data for up to a minute | Both refresh `['tasks']` or `['schedules']` when they finish |
| Planner counted only successes ("Successfully converted plan into 2 tasks") | A partial failure looked like success | "Created 2 of 3 tasks", with the server's reason |
| Planner could convert the same plan again | Duplicated every task or schedule item | Each button becomes "Added to Tasks" or "Added to Schedule" until a new plan is generated |
| The task drawer was mounted twice (layout and Tasks page) | Two identical drawers stacked, both with the form id `task-drawer-form`. **Update Task** submitted the hidden copy, so saving from the board did nothing | Only the layout mounts it |
| The drawer scrolled as one block | Form fields covered the Update and Delete buttons | Only the fields scroll; the header and footer stay fixed |
| The status, priority and type fields showed raw values ("blocked", "medium") | Raw values instead of the labels in the list | `items` on the Select. The same fix applies to the Schedule status field and the Providers API key mode |
| Dashboard Recent Tasks badges showed raw values ("in_progress") | As above | Shared `TASK_STATUS_LABELS` |
| Agent tools `nocodb_create_task` and `nocodb_create_schedule` fell back to project 1 and accepted any status | Records went into project 1 when no project was selected; this is how the orphans cleaned up on 15 December arose. A status like `completed` matched no Kanban column, so the task was invisible on the board | The project is required, with a clear error. Status, priority and type are checked against the shared lists, with common synonyms mapped (`completed` → `done`) |
| The Workspace did not refresh after those agent tools | New agent tasks were missing from Tasks until a reload | `tool_result` for either tool refreshes the cache |

The shared lists and rules are in `src/lib/work-records.ts`, tested by `src/lib/work-records.test.ts` (3 tests).

## How it was checked

`scripts/desktop-work-consistency-e2e.mjs` drives the real app in Electron and moves between pages through the sidebar, so the query cache is kept, as it is for a user. An in-memory fixture answers `/api/projects`, `/api/tasks`, `/api/schedules`, `/api/plans`, `/api/providers` and `/api/ai/chat` through the DevTools Fetch domain. No NocoDB base and no AI provider is touched. The fixture has:

- project 41 with 30 tasks: two pages, with 2 blocked, 3 in progress and a task 41;
- 26 schedule items;
- a two-phase plan with one task, "Fail me", that the fixture refuses.

`fixture-requests.log` lists every request the app made.

The 7 journeys, all passing:

1. Dashboard counts all 30 tasks (2 blocked, 3 in progress), and the newest task shows in Recent.
2. Kanban shows all 30 tasks and says "30 tasks".
3. Task 41 opens with its own data, with exactly one drawer. Status shows "Blocked", nothing covers the Update button, and the save reaches the API.
4. Dashboard shows 3 blocked straight away, with no reload.
5. Schedule loads all 26 items.
6. Planner reports "Created 2 of 3 tasks" with the reason, then disables a second conversion. Schedule conversion reports 2 items.
7. Tasks (32), Schedule (28 items) and Dashboard (32, new task in Recent as "To Do") all show the Planner's records, with no reload.

Screenshots are in `screenshots/`. Other gates: typecheck clean, 242/242 tests, lint 0 errors (72 warnings, down from 74), and the route audit clean on `/tasks /dashboard /planner /schedule /providers`.

## Not covered

- Run against a fixture API, not a real NocoDB base: the server routes and NocoDB mapping are covered by `src/lib/nocodb.test.ts`.
- The agent tools' new checks are unit-tested, not driven through a live agent run.
- Loading every page is unbounded. A project with thousands of tasks would load them all; a server-side count and virtualized columns would scale further.
- Only macOS was tested, with the dev server.
