# NEXT_ACTION.md — Upcoming Work

This file tracks the project backlog. Update it after completing a listed task.

---

## Current Status

| Check | Status |
|-------|--------|
| Workspace chat modes and review | ✅ Desktop fixture E2E for Agent, Plan, Ask, and Debug |
| Terminal and Source Control | ✅ Task and agent output, clickable diagnostics, native PTY, bulk Git actions, live diffs, and visual history tested on macOS |
| Remote workbenches | ✅ Live SSH and htop, live PostgreSQL through SSH, plus MySQL and MariaDB fixtures, Unix sockets, and custom-CA TLS |
| Desktop app | ✅ Workspace fills the window. `pnpm desktop:build` packages the standalone server. GitHub release is the remaining publish step. |
| Build | ✅ Passing |
| TypeScript | ✅ Passing |
| Lint | ✅ 0 errors |

---

## Next Tasks (Priority Order)

1. **Verify chat with a real provider on desktop** — Save an OpenAI-compatible credential with NocoDB disabled, then run a prompt that reads a file and follows up using the selected model. The packaged Mac flow has passed against a local test provider.

2. **Add drag-and-drop to Kanban Board** — Implement card dragging between status columns using `@dnd-kit/core` or a similar library already in the project.

3. **Weekly logs auto-generation** — Implement the `/weekly-log` skill or a scheduled API route that aggregates daily logs into a weekly summary and saves it to NocoDB.

## Desktop distribution backlog

- Verify signed and notarized macOS packaging and trusted Windows signing before shipping a new updater.
- Measure download size and completion time for a differential update and a full fallback on supported platforms.
- Build and test an AppImage on Linux. Verify install, launch, and the provider-to-chat flow before adding the asset to a published release.
