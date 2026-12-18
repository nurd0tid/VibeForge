# Universal agent dock — acceptance evidence (Track E)

Run: 2026-12-15, macOS (darwin x64, Intel), Electron dev app against `pnpm dev` on 127.0.0.1:3456, isolated temp profile and temp project.

## What ran

`node scripts/desktop-agent-e2e.mjs docs/overview/evidence/acceptance/universal-agent` — exit 0, **12/12 journeys passed** (`e2e-run.log`).

The script starts a deterministic OpenAI-compatible fixture provider (scripted `<tool_use>` replies, the same tool protocol Code Workspace uses), registers it in the local provider file as `vibeforge-test-agent-fixture` (no API key, mode `none`) for the run and removes it afterwards. No real provider was called. All input is real CDP mouse and keyboard input; assertions read the saved `.vfdesign.json` and `app.vfapp.json` files.

| # | Journey | Screenshot |
|---|---|---|
| 1 | Collapsed launcher in immersive Design Studio | — |
| 2 | Dock opens as its own column; canvas narrows but stays whole; 9 Design tools; fixture provider/model selected through the GUI | 01 |
| 3 | Agent creates frame "Agent Card", a text layer inside it, then vertical auto layout (design commands, saved file verified) | 01 |
| 4 | User Undo/Redo in the editor toolbar, then edits the frame width in the inspector | — |
| 5 | "Undo create text" from the action history refuses because the design changed since (revision check) and changes nothing | — |
| 6 | Ask mode: `design_create_rectangle` is refused (`blocked`), file unchanged | 02 |
| 7 | Destructive `design_delete_layer` shows `Delete frame "Agent Card" and its children`; Deny → `denied`, frame kept | 03 |
| 8 | Flutter Builder: `builder_read_page` → `builder_add_widget` Button into the Column → `builder_set_property` label=Continue → `builder_analyze` (saved app verified) | 04 |
| 9 | API Workbench: `api_send_request` GET to a local fixture endpoint opens a tab and returns 200 with the fixture orders; a host the user never used (`example.invalid`) is refused | 05 |
| 10 | Docker: `docker_list_contexts` runs; `docker_remove_container` waits for approval **even with automatic approval**, shows the exact context; Deny → nothing runs | 06 |
| 11 | Stop cancels a running (slow) turn | — |
| 12 | Sessions are per workbench (Design session still has its 3 replies after visiting other workbenches); collapse and Cmd/Ctrl+Shift+J reopen | 07 |

`provider-trace.json` records every model request the fixture received: scenario, iteration, mode (AGENT/ASK), the tool catalog it was sent (name:risk) and the first 600 characters of each tool result (wrapped as `UNTRUSTED DATA`). It contains no keys.

## Unit tests

`src/lib/agent-tools.test.ts` (8 tests): permission matrix (read/write/destructive × Agent/Ask/Plan × manual/auto), zod argument validation, tool catalog JSON schema and route request validation, secret redaction, tool-output injection defusal (a hostile log cannot produce a tool call), system prompt content. `pnpm test`: 213/213 pass.

## Known limits

- No-provider empty state ("Connect a model provider" with a link to Providers) is implemented but not exercised in this run (the dev profile's NocoDB already has a provider).
- No real provider call was made (optional per brief).
- Docker `list contexts` result depends on the machine's Docker CLI; the run only requires it to finish as done or error.
