# Design Studio components, auto layout, typography and pen undo — evidence

Date: 2026-12-14. Machine: macOS 15.8.3, Intel x86_64. Run: `node scripts/desktop-design-components-e2e.mjs <dir>` against `pnpm dev`,
with the release visual core (`crates/visual-core`, `cargo build --release --locked`).

Result: 10 of 10 GUI journeys passed in Electron (darwin x64). Every edit was made with mouse and keyboard through Chrome DevTools Protocol;
assertions read the saved `.vfdesign.json`.

| Journey | Result |
|---|---|
| Draw a frame with a text and a rectangle inside it | pass |
| Shift+A infers horizontal auto layout (gap 24, padding 16/20/20/16) from the arrangement; gap, Hug width, 3×3 alignment and direction edit from the inspector and move children | pass |
| A child set to Fill container takes the remaining width of a fixed-width auto layout parent | pass |
| Font family (installed-font menu, missing-font warning), fixed line height and Auto, dashed stroke with dash and gap | pass |
| Option+Cmd+K makes the frame a main component; Assets › Insert places two linked instances that reproduce layers, auto layout, font and dashes | pass |
| Editing an instance layer records an override for that property only; main-component edits propagate and keep overrides | pass |
| Instance layers cannot be deleted alone; Reset all changes restores main values; Option+Cmd+B detaches into an ordinary frame | pass |
| Go to main component selects the main component | pass |
| Backspace while drawing with the pen removes the last anchor | pass |
| Undo and redo walk through component edits; component, instances and overrides reopen intact | pass |

Engine tests (`cargo test --locked`, 22 passed) add: nested auto layout hug/fill/space-between, removal keeping sizes, override
retention, structural protection of instances, cyclic-instance refusal, detach, and nested-instance overrides propagating into outer instances.

Screenshots: `components-01-auto-layout.png`, `components-02-overrides.png`, `components-03-reopened.png`.

Not yet implemented (tracked as discovered rows): variants and variant properties (FD-COMP-0008/0009), boolean and instance-swap
component properties (FD-COMP-0004/0005), grid auto layout and wrap (FD-LAYOUT-0004), auto layout suggestions (FD-LAYOUT-0018),
min/max sizes, and drag from Assets onto the canvas. Layout ignores child rotation.
