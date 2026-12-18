# API Workbench acceptance (Track C)

Standalone API Workbench (contract Sections 10, 27.5, 34; ledger rows API-0001…API-0012, API-0016), verified in the real Electron app on macOS Intel (darwin x64). Run date: 15 December 2026. Base commit 2e6ce31, with uncommitted work in the tree.

## What ran

| Command | Result |
|---|---|
| `node scripts/desktop-api-e2e.mjs docs/overview/evidence/acceptance/api-workbench` | exit 0. 15 GUI journeys passed, plus 1 more after an app restart on the same profile ([e2e-output.txt](e2e-output.txt)). |
| `node --experimental-strip-types --test src/lib/api-workbench.test.ts` | 10/10 pass: model, variables, tree, assertions, cURL, Postman v2.1 and environments. |
| `node --test desktop/api-workbench.test.cjs` | 8/8 pass: methods, decoding, validation, cancel/timeout, concurrency, auth, form, multipart, encrypted secrets, redaction, state and export file. |
| `pnpm test` | 211/211 pass. |
| `pnpm run typecheck` | clean. |
| `pnpm run lint` | 0 errors in the Track C files. The single remaining error belongs to another track's evidence file (`builder-hybrid-code/hybrid.ts`). |

The E2E script starts a deterministic local fixture HTTP server with these endpoints:

- `/auth` accepts only the bearer token and echoes the token back.
- `/echo` reflects the request.
- `/upload` parses multipart bodies.
- `/slow` delays its response.
- `/status/:code` returns the given status code.

It then drives the app with real CDP mouse and keyboard input, with no project folder open, through these steps:

1. Create a collection, then an environment with `baseUrl` and a **secret** `token`.
2. Build a request that uses `{{baseUrl}}`. The query table syncs with the URL. Bearer auth uses `{{token}}`. Three tests run: status, JSON path and header.
3. Send it. The real token reaches the server, the echoed token is redacted to `••••••`, and the tests pass 3/3.
4. Save the request and rename it from the tree.
5. Add a folder and a request with x-www-form-urlencoded data. Enabled headers are sent and disabled ones are skipped. The run also checks JSON validation, the undefined-variable warning, response search and copy.
6. Duplicate the request and send it as a multipart upload with a file chosen in the file chooser.
7. Cancel an in-flight request, trigger a per-request timeout (400 ms), and confirm a clear connection-refused error.
8. Use the collection runner: 3 requests, 5 tests passed, 0 failed, 0 errors.
9. Export the collection as Postman v2.1 (no secrets in it), copy it, and re-import it as a second collection. The folder and all 3 requests come back.
10. Export the environment. The secret value is empty.
11. Import a cURL command, send it, and export it back to cURL.
12. Reopen a request from history, then delete a collection through its confirmation dialog.
13. Send one read-only GET to `https://jsonplaceholder.typicode.com/todos/1`. It returned 200.
14. Restart the app on the same profile. The collection, folder, requests, open tabs and active environment are restored. The secret is marked as stored, never shown, and the saved request passes 3/3 again.

After the run, the script asserts that neither the profile's `workspace.json` nor `secrets.json` (encrypted with Electron `safeStorage`), nor any text evidence file, contains the plaintext secret.

## Artifacts

- `screenshots/01…11-*.png`: captured from the real app during the run.
- `example.postman_collection.json`: sanitized example collection. The fixture port is replaced by `{{baseUrl}}` and the tests are exported as `pm.test` scripts.
- `example.postman_environment.json`: example environment. The secret is exported empty, and `baseUrl` points at the run's ephemeral local fixture port.
- `example.curl.txt`: a cURL export.
- `run-notes.txt` and `e2e-output.txt`: run logs.

## Method notes and known limits

- Native `<select>` popups cannot be driven through CDP on macOS. The script sets them with the element value setter plus a `change` event. Every other control uses real mouse and keyboard input.
- Redirects are shown, not followed. TLS verification cannot be disabled.
- Postman JavaScript tests and pre-request scripts are not executed. On import, the workbench recognizes VibeForge assertions and `pm.response.to.have.status(N)`; for anything else it shows a warning.
- Auth types beyond none, bearer, basic and API key, and GraphQL and file body modes, are reported as unsupported on import.
- Multipart file contents are kept only for the app session and must be chosen again after a restart.
- Request and collection-level auth inheritance is flattened on import: the inherited auth is copied into each request.
- Not covered yet: WebSocket (API-0013), GraphQL (API-0014), drag-and-drop reordering (Move up/down exists), code snippets other than cURL, and cookies/cookie jar.
- Only macOS Intel is verified. Windows and Linux are untested.
