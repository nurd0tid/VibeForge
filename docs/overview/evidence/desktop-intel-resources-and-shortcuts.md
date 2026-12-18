# Intel resource, terminal, and shortcut verification

Verified December 13, 2026 on macOS 15.8.3 with the Intel packaged builds. The last installer is `release/master-contract-shortcuts/VibeForge-0.1.18-mac-x64.DMG`. The disk image checksum passed. It measures **149,745,286 bytes** compressed and **352,533,482 bytes** extracted. [Installer byte inventory and SHA-256](desktop-shortcuts-intel-bytes.json)

## Resource diagnostics and trust boundary

Settings showed the named Desktop, GPU, Network Service, Renderer, and Workspace server processes. The visible sample timestamp advanced and CPU became available on subsequent samples. A captured working-set sample was 124.6, 67.3, 33.1, 114.7 and 143.4 MiB respectively. Closing the view removed the table. This snapshot follows workbench and smoke activity. It describes that workload, while [the fresh-profile benchmarks](desktop-intel-optimization.md) cover idle startup.

Independent macOS `vmmap -summary` on the owned Next server showed 62.4 MiB current and 77.8 MiB peak physical footprint during the PTY workload. OS physical footprint and summed resident memory are different measurements. The cross-platform monitor reports the working set and marks unavailable values.

Launching the packaged app while a controlled fixture owned `127.0.0.1:38456` made it probe only `/api/system/desktop-ready`. A fixture HTTP 204 without the app's instance proof was rejected. No workspace document was requested from the fixture.

## Terminal and keyboard checks

The previously reproducible `Cmd+J` crash came from a command-palette input mounted without its command root. The fixed packaged app uses `Cmd+J` to open the terminal and `Cmd+Shift+P` for the palette. Native verification opened a shell, searched for Docker, opened Docker with Return, and returned to the workspace to reopen the terminal successfully.

Ran the packaged test app with a test-only profile and system-only PATH. After the local-provider smoke and while a separate native UI terminal stayed open, used `VIBEFORGE_SMOKE_PTY_CYCLES=20 node scripts/desktop-packaged-smoke.mjs` to create, resize, write to, stream, and close 20 independent local native sessions. Every closed stream returned HTTP 404. The 20 cycles took **42,985 ms**. Two concurrent shell sessions passed the same checks. [Packaged smoke output](desktop-shortcuts-intel-smoke.txt)

The process-tree RSS rose from 565,904 to 572,084 KiB across the full suite. The same six process IDs were present before and after, including the explicitly open UI terminal. No recorded process remained after the test app exited. The 20-session stress run covers the packaged PTY path. The 20-cycle GUI panel measurement was interrupted by the native automation limit and the broader 60-minute mixed workload remains open. [Before](desktop-terminal-intel-before.json) · [After](desktop-terminal-intel-after.json)
