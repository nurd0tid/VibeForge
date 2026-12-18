# Docker Workbench acceptance (Track D)

Real GUI end-to-end run of the Docker Workbench against a real OrbStack engine, driven through the Electron app with
real mouse and keyboard input (`scripts/electron-cdp.mjs`, isolated temporary profile).

## What ran

- Date: 2026-12-15 (WIB). Platform: macOS Intel (darwin x64). Docker CLI 29.8.2, OrbStack engine 29.8.2 (linux/amd64), Compose v5.5.0.
- Context: `orbstack`, selected inside VibeForge only. The script checks `docker context show` before and after: the global context was never changed.
- Command: `node scripts/desktop-docker-e2e.mjs <screenshot-dir> --from-stopped` (dev server at http://127.0.0.1:3456).
  `--from-stopped` runs `orb stop` first so the run starts at the engine-stopped card, and the GUI's "Start OrbStack" button starts it.
- Exit status 0. **20 of 20 journeys passed** (`e2e-run.log`). No page exceptions, console errors or shell scrolls.
- Unit tests: `node --test desktop/docker-workbench.test.cjs desktop/docker-inventory.test.cjs` — 24 of 24 pass (fake CLI output for readiness, parsers, argument building, Compose, streams).

## Journeys (screenshots in `screenshots/`)

| # | Journey | Screenshot |
|---|---|---|
| 1 | Engine-stopped card names provider, endpoint, CLI and the real start command | 01-engine-stopped |
| 2 | "Start OrbStack" brings the engine to ready | 02-ready-containers |
| 3 | Pull `nginx:alpine` with streamed progress | 03-image-pull |
| 4 | Tag as `vibeforge-test/nginx:e2e`, layer history | 04-image-tag-history |
| 5 | Create container from the form: port 127.0.0.1:18082→80, env (incl. masked `API_TOKEN`), named volume, label, restart policy; verified with `docker inspect` | 05-create-container-form |
| 6 | Inspector shows published port; Open-in-browser URL answers HTTP 200 | 06-container-overview |
| 7 | Environment tab masks secret-looking values | 07-container-env-masked |
| 8 | Logs follow new requests, search filter, bounded buffer | 08-container-logs |
| 9 | Live CPU/memory stats | 09-container-stats |
| 10 | Exec runs a command, shows output and exit code | 10-container-exec |
| 11 | Pause, resume, restart, stop, start, force-remove; each destructive step confirmed with a dialog naming context and container | 11-container-stopped |
| 12 | Volume inspect/delete, create/delete | 12-volume-inspect |
| 13 | Compose scan + `compose config` validation, profile selection | 13-compose-validated |
| 14 | Compose up (`--wait`) with `tools` profile; nginx serves the fixture page on 127.0.0.1:18081 | 14-compose-up |
| 15 | Compose logs for one service; restart one service | 15-compose-logs |
| 16 | Container list groups the stack by Compose project | 16-containers-grouped |
| 17 | Network create, connect/disconnect a stack container, remove | 17-network-connected |
| 18 | Disk usage, label-filtered cleanup candidates, live events | 18-system-usage-events |
| 19 | Compose down with volumes (confirmed) | 19-compose-down |
| 20 | Remove the test tag and the pulled image (confirmed) | 20-images-cleaned |

List filters are set to `vibeforge-test` / `nginx:alpine` before screenshots so none of the machine's own containers,
images, volumes or networks appear. Paths under the home folder are shown as `~`.

## Example Compose stack

`example-stack/compose.yaml` (nginx + postgres, optional `tools` profile) with `example-stack/site/index.html`.
The database credentials in it are fictional, for local testing only, and bound to 127.0.0.1.
Open it in VibeForge: Docker → Compose → enter `…/docker-workbench/example-stack` → Scan → Up.

## Resource safety

Everything the run creates is named `vibeforge-test-*` (or is the Compose project `vibeforge-test-stack`) and is removed
by the GUI; a `finally` cleanup removes leftovers even on failure. `nginx:alpine` is removed only when it was not present
before the run. Pre-existing containers, images, volumes and networks are never touched.
The OrbStack engine was stopped when work began; it was started for testing and stopped again at the end.

## Known limits

- Exec is one-shot `docker exec` (no TTY, 30 s limit). An interactive PTY shell is not yet wired to the terminal infrastructure.
- Remote SSH contexts are listed but disabled; only local Unix-socket / named-pipe engines are managed.
- Windows (Docker Desktop/WSL2/Rancher) and Linux (Docker Engine/Podman) providers are implemented in detection/start
  logic and unit-tested with fake output only; not verified on real hosts.
- Image build, push, registry login, volume backup/restore, container file browse/copy and Compose build are not implemented.
