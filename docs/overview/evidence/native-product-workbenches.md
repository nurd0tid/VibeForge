# Native product workbench verification

The project remains based on `2e6ce31ec08b6f649194f212fb42a8b119161293`. Verification used disposable fixtures, isolated desktop profiles and macOS 15.8.3 on Intel. December 13 development established the modules. Native tests resumed December 14, 2026 in Asia/Jakarta.

## Design Studio and shared visual core

Eight Rust integration tests exercise versioned JSON, exact opaque extension value preservation, typed transactions, stale revision rejection, snapshot restoration, nested scene geometry and hit testing. The compiled Intel engine is 968,896 bytes. The standalone desktop design smoke applies a multi-operation transaction against a real saved file and checks the results after reopening. It also checks parent offsets, stale and invalid edits, byte-preserved extension numbers, and the allowed design directory.

In the packaged Mac UI, opened a disposable project, created a design, drew a rectangle, renamed the selected layer, added a second page, left the route, and reopened the saved design with both the layer and page present. The project file reached revision 3 and held both pages. The existing packaged-provider, terminal, Git and driver smoke passed on the same candidate. [Workspace smoke](desktop-product-intel-smoke.txt)

The Rust module defines the initial neutral document, assets, and application route structure. The Canvas editor currently renders frames, rectangles, ellipses and text. Editor history, richer geometry and layout, reference rendering fidelity, widget compilation and editable Figma import retain open ledger entries.

## Docker and Flutter Devices

The real Docker CLI selected an isolated fixture configuration. Native evidence showed two Compose groups and a standalone section. Collapsing one group kept the other visible. The stopped database container displayed configured host port 15432 for TCP 5432. The protocol fixture also checks a 150-container inventory, context isolation, multiple container states, empty and denied endpoints, port classifications and inspection redaction. OrbStack was stopped and the global Docker context stayed as configured.

The native Flutter Devices page detected Flutter 3.47.4 and Dart 3.13.3, along with macOS, Chrome, a configured Android AVD and iOS simulator definitions. Flutter Doctor ran inside the workbench. Command-level tests cover SDK selection, repository-controlled FVM rejection, cancellation and selecting exact emulator IDs. Android licenses are incomplete on this Mac. Existing emulators and simulators were left untouched. Actual native app run and interaction still require a disposable device test.

## API Workbench

The packaged Intel app sent a real GET to a disposable loopback listener and displayed the returned query parameter, HTTP 200, elapsed time and JSON. It sent a JSON POST to the same fixture and displayed HTTP 201 and the echoed payload. Created a project collection and saved the request method and its endpoint. Header and query values and bodies remain session-only. The five adapter tests check verbs and state changes, exact JSON, field validation, compressed and binary results, cancellation, timeout and the reserved workspace origin.

## Flutter Web Preview

The real Flutter 3.47.4 adapter built a disposable Dart application and served its HTML, bootstrap JavaScript and compiled Dart JavaScript over an ephemeral loopback port. In the packaged Mac app, clicked Run, observed the rendered counter in the embedded guest, and clicked **Increment**. The value changed from 0 to 1. Clicked Stop and observed the stopped state. The preview listener and test app server were absent after shutdown. Adapter tests cover cancellation before SDK resolution, rejection of a nonlocal URL, project setup errors and owned process cleanup. Windows and Apple Silicon native cleanup, port-race coverage, runtime hot reload and native device app debugging remain open.

## Distribution

The integrated Intel DMG measures **146,975,633 bytes**, and the app bundle measures **343,137,671 bytes**. This includes the native Rust engine and the new workbenches. The macOS packaging hook verified that the two Prettier copies were byte-for-byte identical before redirecting its runtime alias to the shared copy. The DMG checksum and packaged formatter smoke passed. The 300 MB idle memory target remains open. [Byte inventory](desktop-workbenches-intel-bytes.json) · [Packaged regression smoke](desktop-workbenches-intel-smoke.txt)
