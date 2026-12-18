# Track D — Docker Workbench report (2026-12-15)

## Files

Added:
- `desktop/docker-workbench.cjs` — context-scoped operations (readiness, start engine, container lifecycle/env/exec/create, images, volumes, networks, disk usage, cleanup candidates, Compose discover/config/ps/up/down/restart/logs) and bounded output streams (logs, stats, events, pull, compose up/logs).
- `desktop/docker-workbench.test.cjs` — 18 unit tests with fake CLI output.
- `src/features/docker/{client.ts,ui.tsx,Readiness.tsx,ContainersPanel.tsx,CreateContainerDialog.tsx,ImagesPanel.tsx,VolumesNetworksPanels.tsx,ComposePanel.tsx,SystemPanel.tsx}`.
- `scripts/desktop-docker-e2e.mjs` — 20-journey GUI E2E against the real engine.
- `docs/overview/evidence/acceptance/docker-workbench/` — README, `e2e-run.log`, 20 screenshots, `example-stack/` (compose.yaml + site).

Changed:
- `src/app/(app)/docker/page.tsx` — rewritten as a tabbed workbench (Containers, Compose, Images, Volumes, Networks, System) with readiness card.
- `desktop/docker-inventory.cjs` — now also exports `dockerExecutable` (no behavior change).
- `desktop/main.cjs` — anchored "Track D" block: `vibeforge:docker-workbench` and `vibeforge:docker-stream` IPC handlers (workspace-origin check, streams stopped on reload/destroy/quit).
- `desktop/preload.cjs` — "Track D" bridge: `dockerWorkbench`, `dockerStream`, `onDockerStream`.

No dependency or nav change needed (Docker route already in the sidebar).

## Ledger rows (proposed status)

verified (GUI E2E on macOS Intel + OrbStack, plus unit tests):
- DK-CTX-0001 List contexts without changing global selection (global context asserted unchanged).
- DK-CTX-0002 Recognize real OrbStack engine (provider detection, incl. `/var/run/docker.sock` symlink).
- DK-CTX-0007 Precise provider state diagnosis: cli-missing / engine-stopped / permission-denied / context-unavailable / timeout / engine-error; engine-stopped + real `orb start` verified in GUI; other states unit-tested.
- DK-CTR-0001 list grouped by Compose; 0002 create from form; 0003 start; 0004 stop; 0005 restart; 0006 pause; 0007 resume; 0008 remove with confirmation; 0009 ports/mounts; 0010 env with secret masking; 0011 CPU/memory counters (on demand, paused when hidden); 0012 bounded follow logs + search.
- DK-IMG-0001 pull; DK-IMG-0003 tag; DK-IMG-0005 remove tag; DK-IMG-0006 history.
- DK-VOL-0001 create; DK-VOL-0002 metadata (inspect + users; file browse NOT done → keep partial); DK-VOL-0005 delete.
- DK-NET-0001 create/inspect; 0002 connect; 0003 disconnect; 0004 remove.
- DK-CMP-0001 discovery with precedence (ignored/override files reported); 0002 validate via `compose config`; 0003 up with selected profile; 0004 down (with optional volumes); 0006 restart one service; 0007 follow one service log.
- DK-SYS-0001 events (bounded 500, opt-in, paused when hidden); 0002 disk usage; 0003 selective cleanup (implemented; GUI run listed label-filtered candidates but removed nothing through it — propose "implemented", removal path is the same `remove` action verified elsewhere).

implemented, partially: DK-CTR-0013 interactive shell — one-shot `docker exec` with output and exit code works; full TTY shell not wired (open).

Still open (not implemented): DK-CTR-0014 copy from container, DK-CTR-0015 container file browse, DK-IMG-0002 build, DK-IMG-0004 push, DK-REG-0001 registry auth, DK-VOL-0003/0004 backup/restore, DK-CMP-0005 compose build, DK-CTX-0005 SSH contexts (listed, disabled), DK-CTX-0006 VM/Kubernetes boundary assessment.
Platform rows DK-CTX-0003 (Windows Docker Desktop/WSL2/Rancher) and DK-CTX-0004 (Linux Engine/Podman): detection and start commands implemented and unit-tested with fake output only; real-host verification open.

## Tests

- `node --test desktop/docker-workbench.test.cjs desktop/docker-inventory.test.cjs` → 24/24 pass.
- `node scripts/desktop-docker-e2e.mjs <dir> --from-stopped` → exit 0, 20/20 journeys (evidence README).
- `pnpm run typecheck` → clean. ESLint on all Track D files → 0 problems.
- Full `pnpm test` → 221/222; the one failure is `fig import: synthetic file maps …` (another track). Full `pnpm run lint` → 1 error in `docs/overview/evidence/acceptance/builder-hybrid-code/hybrid.ts` (prefer-const, another track).

## Engine handling

OrbStack was stopped at start. Started at 00:09 WIB 2026-12-15 (`orb start`) for development, stopped and restarted by the E2E's `--from-stopped` path, and stopped again at the end (`orb stop`). All vibeforge-test resources removed; pre-existing resources untouched; `nginx:alpine` (pulled by the test) removed.

## Next steps

1. Interactive exec TTY: spawn `docker --host <endpoint> exec -it <id> sh` through the existing terminal PTY route (`src/app/api/workspace/terminal`, not owned by Track D) → close DK-CTR-0013.
2. Image build from Dockerfile (streamed) and Compose build (DK-IMG-0002, DK-CMP-0005) — same stream mechanism.
3. Volume backup/restore via a throwaway `alpine tar` container to a user-chosen file (DK-VOL-0003/4).
4. SSH contexts with host verification reusing the VPS workbench (DK-CTX-0005).
5. Cross-workbench actions: "Open in Database" for postgres/mysql services, AI log analysis with redaction.
6. Verify on Windows and Linux hosts.
