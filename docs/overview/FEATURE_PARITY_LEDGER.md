# VibeForge feature parity ledger

> The counts in this text are from 15 December 2026. Current counts are in [NEXT_ACTION.md](../agent/NEXT_ACTION.md) and the JSON file.

Inventory revision **2026-12-15.87**, under the [Revision 4 contract](VIBEFORGE_MASTER_CONTRACT_V4.md). Discovery started from `main` at `2e6ce31ec08b6f649194f212fb42a8b119161293`. The [machine-readable ledger](FEATURE_PARITY_LEDGER.json) holds stable IDs, acceptance scenarios, dependencies, paths, tests, platform results, performance links, and exceptions. [NEXT_ACTION.md](../agent/NEXT_ACTION.md) and [SESSION.md](../agent/SESSION.md) remain the canonical execution pointer and session history.

## Discovery state

Discovery has recorded **602** independently testable scenarios. The current snapshot has **218** discovered, **28** awaiting reference or scope discovery, **41** in progress, and **315** implemented with verification gates open. No row is verified yet: every result so far is local evidence from one Intel Mac, and Windows, Linux, Apple Silicon and packaged-app runs are missing. Rows whose real GUI acceptance passed locally say so in their notes and platform evidence.

Linked evidence covers:
- the Intel package, desktop resource and terminal measurements;
- the [native product workbenches](evidence/native-product-workbenches.md), the [Design Studio editing core](evidence/design-editor-intel.md) and the [Flutter Builder core](evidence/flutter-builder-intel.md);
- [Stage 1 editor layout parity](evidence/editor-layout-stage1-intel.md);
- the [Stage 2 finance design acceptance](evidence/acceptance/design-finance/README.md), [Design Studio components and auto layout](evidence/design-components/README.md), and the [component-based finance rerun with frame export and a measured visual diff](evidence/acceptance/design-finance-components/README.md);
- the [Stage 3 finance app converted in Flutter Builder](evidence/acceptance/builder-finance/README.md), the [responsive semantic conversion](evidence/acceptance/builder-finance-semantic/README.md), the [page-state and tab journey](evidence/acceptance/builder-finance-state/README.md), [polygons, stars, dashed strokes and shadows converted to Flutter](evidence/design-to-flutter-shapes/README.md), and [design components becoming shared Builder components](evidence/acceptance/design-to-builder-components/README.md) (ACC-0002B, ACC-0002-RT in progress);
- [hybrid manual Dart with custom widgets and custom actions](evidence/acceptance/builder-hybrid-code/README.md) (ACC-0002C);
- 15 December multi-track results, each a real Electron GUI run on macOS Intel:
  - [standalone API Workbench](evidence/acceptance/api-workbench/README.md);
  - [Docker Workbench on OrbStack](evidence/acceptance/docker-workbench/README.md);
  - [genuine .fig import](evidence/acceptance/fig-import/README.md);
  - [Setup / Environment Center](evidence/acceptance/environment-setup/README.md);
  - [universal agent dock](evidence/acceptance/universal-agent/README.md).

The row count describes this snapshot and does not establish the full set of reference features.

Initial workstream ranges (row totals as first discovered; the JSON holds current counts):

| Workstream | Initial IDs | Discovered | Reference unknown |
|---|---|---:|---:|
| Desktop and cross-platform foundations | `P0-BASE-0001` to `P0-A11Y-0001` | 23 | 0 |
| Application shell | `SHELL-0001` to `SHELL-0003` | 3 | 0 |
| Owner acceptance designs | `ACC-0001` to `ACC-0002-RT` | 6 | 0 |
| Revision 4 tracks (agent, setup, autopilot, licensing, UI audit) | `AGENT-WB-0001` to `UI-AUD-0001` | 8 | 0 |
| Design Studio | `FD-SHELL-0001` to `FD-EXT-0004` | 144 | 18 |
| Flutter Builder | `FF-SHELL-0001` to `FF-IMPORT-0004` | 199 | 7 |
| Existing workspace | `IDE-0001` to `IDE-0020` | 20 | 0 |
| SSH and database workbenches | `SSH-0001` to `DB-0010` | 17 | 1 |
| Shared Rust core | `CORE-DOC-0001` to `CORE-GPU-0001` | 8 | 0 |
| Flutter device and runtime | `FL-DEV-0001` to `FL-RUN-0012` | 19 | 2 |
| Docker Workbench | `DK-CTX-0001` to `DK-SYS-0003` | 47 | 1 |
| Editable Figma import and design-to-code | `FIG-IMP-0001` to `D2C-0005` | 16 | 2 |
| API Workbench | `API-0001` to `API-0016` | 15 | 1 |
| Deployment and cross-workbench | `DEP-0001` to `XWB-0011` | 19 | 0 |

The owner's December 14 product-experience correction added rows from owner screenshots of the FlutterFlow editor, its device selector, an empty Figma Design file, and a finance app reference. Direct inspection of the owner's signed-in Figma and FlutterFlow sessions was not possible in that session, because no browser automation tool was connected. Those rows cite the screenshots, and their remaining interaction details stay open until the applications are observed directly.

A row's reference link identifies the documentation or owner requirement that motivates its observable result. The public documentation is evidence for discovery. Editor version, plan coverage, menu states, platform differences, and exact interactions still require independent native or lawful reference observation. A source chapter can identify a control family while adjacent details remain unresolved. Each unresolved reference scenario keeps a stable ID.

## Reference sources and closure work

- **Figma Design.** Official help and developer docs establish the editor, layout, selection, vectors, property panels, prototyping, tokens, components, versioning, handoff, and data model. Close the interaction inventory against actual Design and integrated Dev Mode seats. Record editing and viewing permissions separately. Reconcile toolbar/context menus, keyboard and trackpad behavior, defaults, mixed selections, variables and libraries across editions. Test every supported property in isolation and in nested cases. Record the observed file/renderer version and reference screenshots with fonts and viewport settings. Propose exact boundaries for adjacent standalone products. [Figma Design Help](https://help.figma.com/hc/en-us/categories/360002042553-Figma-Design) · [Auto layout](https://help.figma.com/hc/en-us/articles/360040451373-Guide-to-auto-layout-in-Figma) · [Dev Mode inspection](https://help.figma.com/hc/en-us/articles/22012921621015-Guide-to-inspecting) · [Figma REST file nodes](https://developers.figma.com/docs/rest-api/file-node-types/)
- **FlutterFlow Studio.** The official Studio documentation index identifies the visual App Builder and links the widget/action/runtime/integration catalog. The machine ledger retains its fetched-content SHA-256. Close the registry against the editor, then split each discovered widget property, action, event, platform-only behavior, and plan-gated integration into independent rows. Record defaults, allowable values, nesting, responsive and binding states, invalid states, scope, generated Dart, and true runtime output. [Studio documentation index](https://docs.flutterflow.io/llms.txt) · [Widget documentation](https://docs.flutterflow.io/resources/ui/widgets/) · [Action Flow Editor](https://docs.flutterflow.io/resources/functions/action-flow-editor) · [Run and Test Projects](https://docs.flutterflow.io/resources/projects/how-to-run-test-projects/)
- **Containers and devices.** Validate engine and device discovery against actual platform fixtures. Record the separate responsibilities of Docker contexts, provider VM/daemon support, Compose, the Dart and Flutter toolchain, native and external device windows, and supported workbench preview surfaces. Report sufficient platform evidence before any provider/runtime compatibility claim. [Docker contexts](https://docs.docker.com/engine/manage-resources/contexts) · [Docker Compose CLI](https://docs.docker.com/reference/cli/docker/compose/) · [OrbStack Docker](https://docs.orbstack.dev/docker/) · [Portainer containers](https://docs.portainer.io/user/docker/containers) · [Flutter CLI](https://docs.flutter.dev/reference/flutter-cli)
- **API and shipping.** Continue discovery for project collections, auth, supported protocols, local automation, imports, hosted-only facilities, and deploy target approvals before locking the API/deployment boundaries. Reconcile provider-specific behavior with the existing release and deployment controls. [Postman Collection Runner](https://learning.postman.com/docs/collections/running-collections/running-collections-overview) · [Bruno Docs](https://docs.usebruno.com/) · [FlutterFlow deployment](https://docs.flutterflow.io/deployment/pre-checks-before-publishing)
- **Editable .fig.** Record the versioned format boundary and acquire a lawful fixture corpus with available fonts. Cross-check editable structure, calibrated fixed-viewport rendering, preserved source payload, failure cases and source-map integrity. Record any undocumented or blocked importer property. [Figma local file copies](https://help.figma.com/hc/en-us/articles/8403626871063-Save-a-local-copy-of-files) · [Figma file API](https://developers.figma.com/docs/rest-api/file-endpoints/)

## First desktop evidence slots

The December 13 owner correction authorizes product implementation in parallel with desktop work. The existing 150 MB installer, 300 MB idle memory, startup, CPU, retention, security, and regression requirements stay active. The Intel package and local fixtures support product work today. Missing Apple Silicon, Windows, or live environment evidence remains attached to the specific acceptance check.

| ID | Evidence required |
|---|---|
| `P0-BASE-0001` | Clean, reproducible installed and compressed byte baseline with architecture, byte attribution, and content hash manifest. |
| `P0-BASE-0002` | Cold/warm startup and owned-process CPU and memory samples with fixture, timing and attribution. |
| `P0-PKG-0001` | Like-for-like size reduction and attribution to specific measured files. |
| `P0-PKG-0002` | Separate native macOS x64/arm64 packages, correct asset names, and per-target runtime validation. |
| `P0-PKG-0003` | Packaged native PTY helper, independent database drivers with transitive resolution, SSH, formatter and icons tested in isolation. |
| `P0-PKG-0004` | Legacy v0.1.18 update keeps working with native asset selection, data preservation, and rollback. |
| `P0-RUN-0001` | Measured runtime improvements against an equivalent artifact and archived data; budget misses and unmatched targets remain explicit. |
| `P0-RUN-0002` | Repeated open/close, long workload, and process ownership evidence. |
| `P0-REG-0001` | Linked packaged regression outcomes by scenario and platform, including failures or missing fixture access. |

## Recording evidence

1. Keep IDs and scenario cross-references stable. Append discovered behavior and explicit unknowns. Extend the existing owner traceability entries when scope details emerge.
2. Record what changed, actual command/artifact, relevant Git revision and native environment for each result. Link prerequisite rows, verification, rollback and performance evidence. Keep discovery links in the reference metadata and put VibeForge outcome artifacts in the evidence fields.
3. Keep status at `implemented` while an applicable test or platform result is missing, and record the missing gate. Use `blocked` for a concrete unsatisfied dependency. A failed or unavailable run remains visible.
4. Keep exceptions explicit and link the owner decision. Reconcile counts from the JSON when refreshing this report. Open next executable work through [NEXT_ACTION.md](../agent/NEXT_ACTION.md).

Rows can be found by ID without reading the complete inventory.

```sh
rg -F '"id":"FD-LAYOUT-0017"' docs/overview/FEATURE_PARITY_LEDGER.json
node -e 'const l=require("./docs/overview/FEATURE_PARITY_LEDGER.json"); console.table(l.rows.reduce((counts,row)=>(counts[row.status]=(counts[row.status]||0)+1,counts), {}));'
```
