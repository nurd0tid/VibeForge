# Track C: standalone API Workbench

## Files

Changed (owned by Track C):

- `src/app/(app)/api-workbench/page.tsx`: rewritten. The workbench now runs standalone, with no project needed.
- `src/features/api-workbench/client.ts`: the bridge types are extended. The old `RequestDraft` stays, because the Flutter Builder API panel still uses it.
- `desktop/api-workbench.cjs`:
  - Up to 8 concurrent requests by id.
  - Auth: bearer, basic, API key in a header or the query.
  - Form and multipart bodies.
  - Per-request timeout.
  - Secret `{{var}}` resolution only in the main process, with redaction of secrets the server echoes back.
  - Profile state load and save with atomic writes.
  - Secret store encrypted with `safeStorage`; without OS encryption it falls back to the app session only.
  - Export through the native save dialog.
- `desktop/api-workbench.test.cjs`: updated for concurrency, and adds tests for auth, form, multipart, secrets, state, export and timeout.

Added:

- `src/lib/api-workbench-model.ts`: model, tree operations, URL/params sync, variables, assertions and JSONPath subset.
- `src/lib/api-workbench-formats.ts`: cURL import/export, Postman Collection v2.1 import/export, Postman environment import/export.
- `src/lib/api-workbench.test.ts`
- `src/features/api-workbench/{fields,RequestEditor,ResponseViewer,CollectionTree,dialogs}.tsx`
- `scripts/desktop-api-e2e.mjs`
- `docs/overview/evidence/acceptance/api-workbench/`: README, 11 screenshots, example collection, environment and cURL, logs.

Shared file, with a small anchored edit:

- `desktop/main.cjs`: the `makeApiWorkbench` construction now passes `getUserData`, `safeStorage` and `chooseSaveFile`. The block is commented "Track C".
- `desktop/preload.cjs` is unchanged; the existing `apiWorkbench` bridge is reused.

Kept: `src/features/api-workbench/collections.ts` still provides the legacy key. Old per-project templates are migrated once into the standalone store.

## Ledger rows (proposed status)

| Row | Proposed | Evidence |
|---|---|---|
| API-0001 Create and reopen a request in a named collection | verified | E2E steps 1–6 and the restart |
| API-0002 Switch scoped environments | verified | Environment selector and radio, secret variables, restart |
| API-0003 Send with configured method | verified | GET, POST, PUT in the GUI; all 7 methods in unit tests |
| API-0004 Headers and query arguments | verified | Params table synced with the URL, enabled/disabled headers |
| API-0005 JSON body | verified | JSON validation in the GUI; JSON sent through cURL import |
| API-0006 Multipart with an approved local file | verified | User-chosen file uploaded to the fixture |
| API-0007 Scoped auth option | verified | GUI bearer from a secret variable; unit tests for basic and API key (header and query) |
| API-0008 Inspect body, headers and timing | verified | Status, time, size, headers, pretty/raw, search, copy |
| API-0009 Run a sequence of saved requests with tests | verified | Collection runner: 3 requests, 5 passed |
| API-0010 Bounded response assertions | implemented and verified | Declarative assertions only: status, JSONPath equals/exists, header contains, body contains, time below. No script engine. |
| API-0011 Import a supported collection format | verified | Postman v2.0/v2.1, Postman environment, cURL |
| API-0012 Export requests and safe variables | verified | Postman v2.1 without secrets and with literal credentials blanked; environment export; cURL |
| API-0016 Use without a project | verified | All E2E steps run with `openedFolder: null` |
| API-0013 WebSocket, API-0014 GraphQL, API-0015 product boundaries | still open | Not started |

## Tests

- `pnpm test`: 211/211 pass.
- `pnpm run typecheck`: clean.
- `pnpm run lint`: 0 errors and no new warnings in Track C files. The one repository error is in another track's evidence file, `docs/overview/evidence/acceptance/builder-hybrid-code/hybrid.ts` (`prefer-const`).
- `node scripts/desktop-api-e2e.mjs docs/overview/evidence/acceptance/api-workbench`: exit 0, 15+1 journeys. The public JSONPlaceholder GET returned 200.

## Open items and next steps

1. WebSocket client (API-0013): add a main-process `ws` adapter with a bounded message log, plus a fixture WebSocket server in the E2E.
2. GraphQL body mode (API-0014): query and variables editor, sent as JSON POST; map Postman `graphql` bodies on import.
3. Not supported yet:
   - Redirect following as a per-request option.
   - Cookie jar.
   - Digest, OAuth2 and AWS auth.
   - Folder- and collection-level auth inheritance (imports currently flatten it).
   - Drag-and-drop tree reordering (Move up/down exists).
   - Code snippets other than cURL.
   - Bruno `.bru` import.
4. Windows and Linux runs of the E2E script (native-verification CI).
5. Integrator:
   - No new dependency is needed.
   - A nav entry already exists.
   - The `FEATURE_PARITY_LEDGER` statuses above still need applying.
6. The Flutter Builder API panel keeps using the old send shape, which is still supported. It could later reuse collections and environments from this store.
