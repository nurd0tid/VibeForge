# macOS Intel desktop optimization evidence

Measured on December 13, 2026, on macOS 15.8.3 (24H241), x86_64, 12 logical CPUs and 32 GiB RAM. The source baseline was `main` at `2e6ce31ec08b6f649194f212fb42a8b119161293`, VibeForge 0.1.18. The installed 0.1.17 universal bundle was inspected separately and excluded from the numerical comparison. No installed app or published artifact was replaced.

## Like-for-like measurements

| Measure | 0.1.18 baseline | Optimized candidate | Change |
|---|---:|---:|---:|
| Intel DMG, exact bytes | 177,633,268 | 149,725,677 | −15.7% |
| Extracted app regular-file bytes | 473,052,444 | 352,157,589 | −25.6% |
| Apparent duplicate bytes, files at least 4 KiB | 73,927,503 | 13,405,795 | −81.9% |
| Process-tree RSS, median | 462,472 KiB | 429,620 KiB | −7.1% |
| Process-tree RSS, p95 | 480,924 KiB | 453,260 KiB | −5.8% |
| Workspace HTTP ready, median | 1,763 ms | 1,494 ms | −15.3% |
| First renderer workspace request, median | 2,040 ms | 1,831 ms | −10.2% |
| First renderer workspace request, p95 | 5,667 ms | 5,838 ms | +3.0% |
| CPU consumed from launch through first settled sample, median | 4.47 CPU s | 3.68 CPU s | −17.7% |
| Settled CPU, median as share of all logical CPUs | 0.0663% | 0.0664% | No measurable improvement |
| Fresh profile files after idle sample, including NetLog, median | 10,667,954 B | 9,531,204 B | −10.7% |

Byte inventories and raw samples are recorded in [baseline size](desktop-baseline-intel-bytes.json), [optimized size](desktop-optimized-intel-bytes.json), [baseline runtime](desktop-baseline-intel-runtime.json), and [optimized runtime](desktop-optimized-intel-runtime.json). These numbers apply to the measured optimization build; the later native-name installer is tracked separately. The candidate removes Windows PTY prebuilds from both the root runtime package and the Turbopack alias. Darwin x64/arm64 PTY binaries, their executable helpers, PostgreSQL/MySQL, SSH, Prettier, fonts, and image optimization remain in the bundle. The materialized modules are still accounted for separately. See `pnpm-lock.yaml` and the package manifests for resolved runtime versions and upstream notices.

The baseline build included private local project state. Its byte inventory was recorded without opening private file contents, then the locally generated DMG and the private state from the test copy were removed before runtime testing. The optimized stage excludes `.env*` and `.vibeforge` project state and the package hook rejects those at the server root. The ownership check prevents a desktop launch from attaching to an unrelated HTTP service already on the desktop port. It is an application-instance check, separate from the authorization required for future privileged workbench routes.

## Reproduction and limits

1. Use a clean checkout with a frozen lockfile and no local configuration, then run `pnpm build`, `node desktop/stage-server.cjs`, and `pnpm exec electron-builder --mac dir dmg --x64 --publish never --config.directories.output=release/measurement`.
2. Run `node scripts/desktop-footprint.mjs <VibeForge.app> <installer.dmg>` for regular-file bytes, allocated blocks, largest files, and SHA-256 duplicate groups. The downloaded DMG and the extracted app are measured separately. The runtime benchmark does not install the DMG.
3. Quit the installed app, then run `node scripts/desktop-runtime-benchmark.mjs <VibeForge.app> <results.json> 3`. Each run gets a fresh Electron profile with NocoDB disabled. OS file caches are not flushed. Chromium NetLog measures the first renderer-initiated workspace status fetch, a startup proxy. After a three-second settle, seven samples at one-second intervals capture the entire child process tree. RSS includes shared pages in multiple processes. CPU uses the process-tree cumulative `ps` times divided by elapsed time and the machine's 12 logical CPUs. With three startup runs, p95 is the slowest sample. NetLog is included in the profile byte total.
4. Use `node scripts/desktop-agent-fixture.mjs` and `node scripts/desktop-packaged-smoke.mjs`. [Baseline smoke output](desktop-baseline-intel-smoke.txt) and [optimized smoke output](desktop-optimized-intel-smoke.txt) passed. The optimized copy was launched from a temporary directory outside the checkout with only system paths on PATH. Native UI observation covered workspace layout, project picker, editor, terminal, and on-demand VPS and Database navigation. The DB failure-path check proves both packaged drivers loaded and attempted a local connection. It does not establish SQL behavior against a live server in this run.

The Intel DMG is below 150 MB in the measured build. The 300 MB idle memory and three-second worst-sample startup goals remain open. These samples do not establish 8 GiB workload performance, private physical footprint, interaction frame rates, warm-profile startup, repeated open/close retention, or hour-long behavior. Native Apple Silicon and Windows measurements, real update/rollback, and the remaining packaged workflow matrix are pending. Keep these gates visible in the parity ledger.

## Follow-up with on-demand workspace panels

The next Intel installer enables the Docker inventory and defers the chat pane, bottom panel, Markdown renderer, and provider/model loading until needed. Its extracted app measured **352,501,133 bytes** and the verified DMG measured **149,709,812 bytes**. The app was copied from the mounted disk image into a temporary installation directory and launched with an isolated profile. [Follow-up byte inventory](desktop-final-intel-bytes.json)

Three new fresh-profile runs measured a median of **1,671 ms** to the renderer's first workspace request, with samples spanning **1,529–1,845 ms**. Median process-tree RSS was **422,728 KiB**, and median launch plus first-settle CPU was **3.25 CPU seconds**. The median settled share of total machine CPU was **0.0531%**. Later sampling conditions and OS cache state can differ, so this follow-up does not isolate the effect of any one change. The worst observed proxy sample in the follow-up meets three seconds. Cold time to interactive on a representative loaded project remains open, and idle RSS remains above the budget. [Raw follow-up samples](desktop-final-intel-runtime.json)

The [follow-up packaged smoke](desktop-final-intel-smoke.txt) passed on this extracted artifact. The native UI opened a fixture project, loaded chat and terminal on demand, reopened the terminal with its session still listed, streamed an Ask response with edit attempts blocked, and rendered a local preview without Node or the desktop bridge in the guest. The UI test observed a transient page error when invoking the native terminal shortcut after a relaunch. Workspace reload restored the UI. The exact trigger remains unverified.

## Follow-up after excluding sharp — 15 December 2026

The Next image optimizer is off (`images.unoptimized`), so `sharp` and its `@img/*` libvips binaries are excluded from output tracing. The app's images are local files that need no resizing. The build includes the Docker, Setup and `.fig` modules added since the 13 December follow-up. It was built with `pnpm build`, `node desktop/stage-server.cjs` and `electron-builder --mac dir --x64 --publish never` into `release/track-g-sharp`. No DMG was made and nothing was published. The visual core was built with a Rust toolchain already cached on this Mac.

| Measure | 13 Dec follow-up | 15 Dec | Change |
|---|---:|---:|---:|
| Extracted app regular-file bytes | 352,501,133 | 335,330,243 | −17,170,890 (−4.9%) |
| `Resources/server` apparent bytes | 77.2 MiB* | 60.0 MiB | −17.2 MiB |
| `sharp` and `@img` in the app | present (≈18 MiB staged) | absent | removed |

\* Measured on the 13 December `master-contract-optimized` app with `du -A`.

[Byte inventory](desktop-track-g-intel-bytes.json) · [Runtime samples](desktop-track-g-intel-runtime.json)

**Runtime.** Three fresh-profile runs gave these medians:
- first workspace request: 1,689 ms (worst 4,509 ms, the first run, with a cold OS cache);
- process-tree RSS: 474,912 KiB;
- settled machine CPU: 0.052%.

Measured back to back on the same machine, five samples per process:

| App | Process-tree RSS | Renderer | Next server |
|---|---:|---:|---:|
| 13 Dec optimized (`master-contract-optimized`) | 454,596 / 454,524 KiB | 100,904 / 100,704 KiB | 125,548 / 125,680 KiB |
| 15 Dec (`track-g-sharp`) | 474,152 / 474,572 KiB | 113,352 / 112,640 KiB | 124,360 / 125,400 KiB |

- Idle memory is **+4.4%** (≈20 MiB), mostly in the renderer (+12 MiB) and the GPU helper (+7 MiB). The Next server did not grow.
- On the start page (`/workspace`) the loaded JavaScript went from 1,564,877 to 1,631,405 bytes. The used JS heap after GC went from 7.25 MB to 7.64 MB.
- So the growth is not script memory. It is most likely rendering and compositing of the changed shell: the grouped sidebar, the agent launcher strip, and 13% more CSS. This is unconfirmed.
- The change is under the 10% investigation gate. The 300 MB idle goal remains open.
- The 422,728 KiB figure above came from a different build, in a different session, so it is not a like-for-like baseline for this comparison.

**Not checked in this follow-up.**
- The packaged smoke was rerun twice on this build and [passed](desktop-track-g-intel-smoke.txt). It covers docs, Prettier, the sidebar image (now `/icon.png`, since the optimizer endpoint is no longer used), NocoDB off, the local provider modes and approvals, Git, PTYs, and the two database drivers.
- Images were checked through the debugging port only, not with a screenshot. The packaged start page loads both logo images unoptimized from `/icon.png`, with a natural width of 1254.
