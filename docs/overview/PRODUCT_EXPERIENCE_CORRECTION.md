# Product experience correction — 14 December 2026

> **Scheduling superseded by [Revision 4](VIBEFORGE_MASTER_CONTRACT_V4.md) Section 37 (14 December 2026).** Every requirement and acceptance criterion here remains binding through Revision 4 Section 29; only the execution order is no longer active.

The owner reviewed the running application on 14 December 2026. They compared it with screenshots of the FlutterFlow editor, the FlutterFlow device selector, an empty Figma Design file, and a three-screen finance app. This correction is binding together with the [Revision 3 master contract](archive/VIBEFORGE_MASTER_CONTRACT_V3.md). It sets execution priorities and adds no exception to the contract. Each requirement is tracked as rows in the [parity ledger](FEATURE_PARITY_LEDGER.md).

Passing widget tests do not establish product parity. The editors must match the reference products in organization, workflow and interaction, not only in individual behaviors.

## Priorities

1. **Study the references directly.** Inspect the owner's signed-in Figma and FlutterFlow sessions through browser automation when a browser tool is connected. Use only isolated temporary documents. Never read or extract credentials, cookies or tokens. Never change the owner's projects. When no browser tool is available, record that limitation, use the owner's screenshots and the official documentation, and never claim an inspection that did not happen.
2. **Keep the application frame stable** (`SHELL-0001`). The window frame never moves, whichever workbench is open or runtime is running. Electron E2E runs fail when the frame scrolls.
3. **Group the navigation** (`SHELL-0002`, `SHELL-0003`):
   - Work: Dashboard, Projects, Tasks, Planner, Schedule, Workspace.
   - Design & Build: Design Studio, Flutter Builder.
   - Developer Tools: API Workbench.
   - Infrastructure: Docker, Database, VPS.
   - AI: Agents, Providers.
   - Library: Logs, Docs.
   - System: Settings.
   
   Flutter Devices and Flutter Web Preview are surfaces of Flutter Builder, and their old routes redirect there.
4. **Make Design Studio independent of projects** (`FD-SHELL-0012`):
   - Create, open, import, recent files, templates and drafts.
   - Save, Save As, and autosave with recovery.
   - Associating a design with a project is optional.
5. **Make Design Studio an immersive professional editor** (`FD-SHELL-0013`, `FD-SHELL-0014` and the FD rows). It needs the floating toolbar with every tool family and dropdown, Design, Prototype and Dev modes, and the complete professional capability set.
6. **Make Flutter Builder one studio** (`FF-SHELL-0020`). It covers the project launcher, SDK and Doctor, building, Web preview, devices, run and logs.
7. **Rework the Flutter Builder editor** (`FF-SHELL-0021` to `FF-SHELL-0028`):
   - A top editor bar and a navigation rail.
   - A categorized widget catalog in grid and list views.
   - Tabbed properties with search.
   - A device canvas with a searchable device catalog, zoom, fit, orientation, frames and safe areas.
   
   Visual device presets never require an emulator. Runtime targets use the real toolchain.
8. **Make API Workbench usable without a project** (`API-0016`), with Postman and Bruno as functional references.
9. **Make Docker cross-platform and friendly to beginners** (`DK-CTX-0007` and the DK rows). Diagnose each provider state precisely and guide setup. Get consent for installs, privileged actions and destructive actions.
10. **Continue the remaining tools, widgets, properties and actions** in the corrected editors.
11. **Run the owner acceptance designs** (`ACC-0001`, `ACC-0002`). Recreate the finance reference in Design Studio and in Flutter Builder through the UI, with visual comparison. A failed acceptance check stays failed until fixed; never replace it with an easier test.
12. **Complete editable Figma import and design-to-app.**
13. **Complete performance, security, regression, packaging and cross-platform verification.**

## Status vocabulary in reports

Report each requirement at one of these levels:
- **Implemented.**
- **Locally verified on Intel macOS:** a ledger row at `implemented` with a passing macOS x86_64 result.
- **Verified on other platforms.**
- **Accepted against the reference product.**

Only the last two may become `verified` in the ledger.

## Sequential acceptance order (owner, 14 December 2026, second correction)

The owner added FlutterFlow screenshots of a populated recipe app, showing the widget tree, a selected button and the inspector. These are editor-state references only; the finance app remains the acceptance target. The owner requires three distinct deliverables in this order. They must not be merged into one superficial result, and no stage may be skipped.

1. **Stage 1 — editor UI/UX parity.**
   - Rework Design Studio against the Figma screenshot, and Flutter Builder against all three FlutterFlow screenshots.
   - Flutter Builder covers: the top editor bar, the icon rail, a catalog grid with categories, the widget tree with icons and row actions, a device canvas with zoom, fit, a device selector and orientation, and a tabbed, searchable inspector with visual padding, alignment and opacity editors.
   - Capture and review real app screenshots of eight states:
     1. Design: a blank design.
     2. Design: a tool dropdown open.
     3. Design: a selected object with its inspector.
     4. Builder: an empty page with the catalog.
     5. Builder: the device selector open.
     6. Builder: a populated tree.
     7. Builder: a selected widget with its inspector.
     8. Builder: a running preview.
   - Then proceed; do not wait for the whole ledger.
2. **Stage 2 — Design Studio E2E (`ACC-0001`).**
   - Recreate the three finance screens through the real editor, from a blank standalone document.
   - When a capability is missing: record a ledger row, implement it, test it, verify it in the GUI, and continue.
   - Save, reopen and edit. Store the evidence and compare against the reference.
3. **Stage 3 — Flutter Builder E2E (`ACC-0002`).**
   - Build the same app from the finance screenshot and the accepted Stage 2 document, carrying the design into the Builder.
   - Use the GUI only. Generate Dart, analyze, and run in Web preview and on native targets where available.
   - Compare against both references, and confirm that manual code is preserved.
4. **Stage 4.** Resume all remaining parity, infrastructure, cross-platform and performance work.

Do not return to isolated widget-catalog work while Stages 1–3 remain actionable. Evidence goes under `docs/overview/evidence/acceptance/`.
