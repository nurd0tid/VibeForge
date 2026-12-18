# Real-world product acceptance mandate

> **Scheduling superseded by [Revision 4](VIBEFORGE_MASTER_CONTRACT_V4.md) Section 37 (14 December 2026).** Every requirement and acceptance criterion here remains binding through Revision 4 Section 29; only the execution order is no longer active.

The owner issued this mandate on 14 December 2026. It extends the [Revision 3 contract](archive/VIBEFORGE_MASTER_CONTRACT_V3.md) and the [product experience correction](PRODUCT_EXPERIENCE_CORRECTION.md). It does not replace the [feature parity ledger](FEATURE_PARITY_LEDGER.md), which stays mandatory. Every future session inherits this mandate.

## Authority

Agents may do the following without asking for routine approval:

- Choose public reference designs, test files with suitable licenses, safe public APIs, local test services and isolated fixtures.
- Implement whatever is missing.
- Run safe GUI acceptance tests.

When a fixture is unavailable, recover it from the repository or the conversation. Otherwise choose an equivalent fixture and record its source and license. Do not stop for a missing fixture.

The existing rules still apply. Do not publish releases, change production resources, access credentials, or make destructive system changes without the required approval.

## Mandatory acceptance workflows

1. **Editors.** Work toward professional functional, interaction, layout and rendering parity with Figma Design and FlutterFlow. Add missing tools; do not hide them permanently.
2. **Design Studio from scratch (`ACC-0001`).** Recreate the [finance reference](evidence/acceptance/reference/finance-app-reference.png), three screens supplied by the owner on 14 December 2026, starting from a blank document.
   - Use the graphical editor only. GUI automation is allowed when it uses the controls an ordinary user has.
   - Do not create the document through source code, engine commands or prebuilt JSON.
   - When a capability is missing:
     1. Implement it.
     2. Add tests.
     3. Verify it in the GUI.
     4. Continue the same document.
   - Save, reopen and edit the document again.
   - Capture screenshots throughout the work.
3. **Figma import (`FIG-IMP-*`).** Find a genuine `.fig` file whose license allows testing, and import it through the Design Studio UI.
   - Compare pages, hierarchy, geometry, typography, images, vectors, auto layout, components, styles, effects and prototype data against the original.
   - Report every unsupported item. Never flatten the design to an image, and never modify the source file.
   - Edit the import, then save and reopen it.
   - Keep the source URL, the license, the original file where its license allows, a compatibility report, and before-and-after screenshots.
4. **Flutter Builder (`ACC-0002`).** Build the same app in the Builder UI, using the Design Studio document as the primary source and the reference as the secondary one.
   - Exercise the design-to-Flutter integration.
   - Use deterministic fictional data.
   - Generate real Dart, then run `flutter analyze` and the tests.
   - Run it in Web Preview and on native targets where available.
   - Compare the runtime against both sources.
5. **API Workbench.** Run Postman-level workflows without opening a project, against several public test services (for example JSONPlaceholder, HTTPBin, DummyJSON and Open-Meteo) and controlled local endpoints. Cover:
   - Methods, parameters, headers and bodies.
   - Form data, uploads and authentication.
   - Environment and collection variables, tabs, collections and folders.
   - History, response tools, errors, timeouts and cancellation, and redirects.
   - cURL and Postman import and export, assertions and collection runs.
   - Persistence across restarts.
6. **Docker Workbench.** Work with any Docker-compatible provider; OrbStack must not be required. With a real engine, run the full container, Compose and cross-workbench workflow on isolated test resources only. Record providers that are unavailable.
7. **Evidence.** For each workflow, record:
   - The reference source.
   - Intermediate and final screenshots from the real app.
   - Editable source documents and generated source.
   - The GUI acceptance scripts and functional results.
   - Visual comparisons.
   - Exact paths and remaining discrepancies.

   Never present mockups or fabricated screenshots as evidence.
8. **Performance.** Preserve every existing feature. The installer and 300 MB idle-memory targets stay active. Measure before and after major milestones.
9. **Stopping.** Do not stop after a single widget, a unit test, a documentation update, or one workflow while authorized work remains. When a real limit stops the work, record the exact resume point in [NEXT_ACTION.md](../agent/NEXT_ACTION.md).

## Delivery requirements (owner, 14 December 2026, second instruction)

This instruction updates execution priorities. It does not reduce scope, and every later session inherits it.

- **Preserve before rerunning.**
  - Never overwrite the accepted evidence in `evidence/acceptance/design-finance/`.
  - Write reruns to a separate acceptance copy first.
  - Then promote it only after the new run passes and has been reviewed.
- **Finish `ACC-0001`.** The finance screens must be rebuilt through the GUI with all of the following:
  - Reusable components and instances, including instance overrides and propagation of main-component edits.
  - Auto layout, including nested auto layout.
  - Font family and line height.
  - Dashed strokes.
  - Pen point undo while drawing, and the remaining vector editing.
  - Better icons.
  - A quantitative visual comparison against the reference, with normalized viewports and the intentional replacements documented.
- **Recordings.** Each major workflow needs genuine recordings of the running app: a full MP4 or WebM, plus a short optimized GIF for the README. Accelerated videos are allowed if they are labelled. The workflows are:
  - Design Studio creation.
  - Figma import.
  - Flutter Builder.
  - Design to Flutter.
  - The Flutter runtime.
  - API Workbench.
  - Docker Workbench.
- **`ACC-0002`.** Build the finance app from both the reference and `Finance App.vfdesign.json`, using the Design to Flutter conversion and the Flutter Builder GUI.
  - Do not write the whole app by hand in Dart, and do not generate the finished builder project directly.
  - Keep the editable builder project and the generated Flutter source in the repository.
  - Run `flutter analyze` and the tests, Web Preview, and native devices where available.
  - Compare the runtime against both sources.
- **Figma import, API Workbench and Docker Workbench.** Meet the requirements in the workflows above, and record their evidence and media.
- **Deliverables.** Keep them in stable repository locations, never only in temporary profiles: designs, builder projects, Flutter sources, API collections, Docker and Compose examples, scripts, screenshots, media, comparisons and benchmarks.
- **Size.** Documentation media are optimized separately and are never packaged into installers. Keep binary growth in the repository small.
- **README.** Update it only from verified VibeForge capabilities and genuine media.
- **Final report.** It gives direct paths to all 20 deliverable groups the owner listed. It separates completed, locally verified, cross-platform verified, blocked and unfinished work.
