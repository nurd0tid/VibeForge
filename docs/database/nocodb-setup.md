# NocoDB Setup

This document describes how to configure the NocoDB connection for VibeForge.

---

## 1. Connection

Open **Settings** in the app and save the NocoDB base URL, workspace ID, base ID, and API token. The app stores that connection on this computer. It is not part of the repository.

**Security Warning**: The saved connection contains the API token and must **never** be committed to version control.

---

## 2. User-Supplied Setup

VibeForge assumes the user has already provisioned a NocoDB instance (either Cloud or Self-hosted), created a Workspace, and created a Base.

During development, AI agents are permitted to read `.env.local` directly using the `read_file` tool to access the actual credentials when testing connections or executing scripts.

**Rule**: Agents must **never** print, log, or expose the `NOCODB_API_TOKEN` in the chat history, output streams, or logs.

---

## 3. Initial Setup Steps

If setting up a fresh VibeForge instance, follow these steps:

1. **Create Base**: Create a new empty Base in the NocoDB workspace.
2. **Create Tables**: Manually create the tables exactly as defined in `docs/database/nocodb-schema.md`. Pay close attention to the Column Titles (Title Case) and Types.
3. **Generate Token**: Go to Workspace Settings > Tokens and generate a new API token with read/write access to the base.
4. **Save in the app**: Open Settings and save the URL, workspace ID, base ID, and API token.
5. **Test Connection**: Run the server and verify that the API routes (e.g., `GET /api/projects`) can successfully fetch data from NocoDB.
6. **Validate CRUD**: Ensure Create, Read, Update, and Delete operations work flawlessly for the `projects` and `tasks` tables before proceeding to more complex features.

---

## 4. API Client Wrapper

All interaction with NocoDB must occur through the server-side client wrapper located at `src/lib/nocodb.ts`.

- Do not use `fetch` directly in API routes to call NocoDB.
- The wrapper handles authentication headers automatically.
- The wrapper normalizes responses and error handling.
- Always use the helper functions from `src/lib/nocodb-fields.ts` to extract values by their Title Case keys.

---

## 5. Persistence Rules

This section absorbs the former `docs/agent/NOCODB_PERSISTENCE.md`.

- NocoDB is optional. Without a connection, the workspace, providers and visual tools still work; Projects, Tasks, Planner and Schedule stay empty.
- Core tables include `projects`, `tasks`, `task_plans`, `schedules`, `daily_logs`, `weekly_logs`, `agent_runs` and `providers`; [the schema](nocodb-schema.md) lists every table and column.
- All CRUD operations go through the VibeForge `/api/` routes, never directly from the client to NocoDB.
- NocoDB REST API v1 returns JSON keyed by column **Title** (often Title Case with spaces). Do not assume snake_case or camelCase keys: check both `record.field_name` and `record['Field Name']`, using `getField()` and `getFieldBool()`.
- Retry transient failures where safe, and surface clear, readable errors instead of generic crash screens.
