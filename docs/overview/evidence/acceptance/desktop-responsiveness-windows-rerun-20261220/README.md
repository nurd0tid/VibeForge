# Desktop interaction responsiveness — Windows rerun

- Date: 20 December 2026
- Platform: Windows 11 x64, AMD Ryzen 7 5700X, 32 GB RAM
- Ledger row: `P0-BASE-0004`
- Harness: `scripts/desktop-design-scene-benchmark.mjs`

## Result

The real Electron window was exercised with a reproducible 3,000-layer Design Studio scene and real pointer/wheel input. The benchmark records display frame gaps, application frame work, input delay, slow-frame ratio, memory by Electron process type, GPU feature status, scene open time, bridge traffic and the software-renderer fallback. The benchmark completed **2/2 Electron journeys** and wrote [`report.json`](report.json).

Representative p95 results:

| Mode / action | Frame gap | App work | Input delay | Slow frames |
|---|---:|---:|---:|---:|
| GPU pan | 16.8 ms | 4.1 ms | 51.2 ms | 0% |
| GPU zoom | 16.8 ms | 5.2 ms | 68.7 ms | 0.4% |
| GPU drag | 16.8 ms | 6.5 ms | 36.5 ms | 0% |
| Software pan | 16.8 ms | 4.1 ms | 53.1 ms | 0% |
| Software zoom | 16.8 ms | 7.0 ms | 66.8 ms | 1.0% |
| Software drag | 16.8 ms | 3.3 ms | 36.2 ms | 0% |

The software zoom path exposed a maximum 150.1 ms frame and 221.9 ms input delay; that is recorded as a measured limitation, not hidden as a pass. Dragging sent zero bridge requests until the final commit. GPU/software rendered images differed on only 0.016% of pixels under the harness threshold.

## Verification

- `VIBEFORGE_E2E_GUI_SLOTS=1 node scripts/desktop-design-scene-benchmark.mjs docs/overview/evidence/acceptance/desktop-responsiveness-windows-rerun-20261220 3000`: exit 0.
- The report includes machine, display/runtime feature, scene size, memory, frame, input-delay, bridge and accuracy data.
- `scene-gpu.png` and `scene-software.png` are the successful renderer captures.
- `design-scene-benchmark-failure.png` is a stale diagnostic from an earlier harness run and is not a result; the later rerun produced `report.json` and exited 0.

## Bookkeeping / blind spots

This is a Windows x64 Electron/Chromium measurement with a synthetic but realistic 3,000-layer scene. It does not claim macOS, Linux, Apple Silicon, a different refresh rate, a maximized multi-display layout, or a physical user’s device latency. It also measures renderer input delay, not OS-level end-to-end input-to-photon latency.
