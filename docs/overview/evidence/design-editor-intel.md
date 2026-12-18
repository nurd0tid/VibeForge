# Design Studio editing core — Intel verification

Working tree based on `2e6ce31ec08b6f649194f212fb42a8b119161293`, verified December 14, 2026 on macOS 15.8.3 x86_64 with an isolated Electron profile, a disposable project, and the development server. Apple Silicon, Windows and Linux runs are not yet available and stay open on each ledger row.

## What changed

- **Shared Rust document.** Layers gain optional `visible`, `locked`, `opacity`, `rotation`, `flipX`, `flipY`, `cornerRadius`, `stroke`, `strokeWidth`, `fontSize`, `fontWeight` and `textAlign`. Default values are not serialized, so existing documents keep their bytes. The scene now carries a composed world `matrix`, an effective `alpha` and an `interactive` flag. Hit testing inverts the world transform and skips hidden or locked layers. New `duplicateNode` and `reorderPage` operations; the engine validates every new field and rejects the whole transaction on any invalid value.
- **Undo and redo.** The desktop workbench keeps a per-document history of canonical snapshots and restores them through the engine's validated `restore` action. Each undo or redo is saved as a new monotonic revision. History holds at most 100 steps and 48 MiB per document, tracks 8 documents, and is discarded when the file changes outside the session.
- **Editor.** Toolbar Undo and Redo; tool shortcuts V, H, F/A, R, O, T; held Space and middle-button pan; resize handles that keep the opposite edge fixed in world space for rotated, flipped and nested layers; rotation outside corners with Shift snapping to 15°; inline text editing; hover outline; Fit. Keyboard: undo/redo, duplicate, rename, stacking, hide, lock, flip, nudge (Shift for 10 px), Enter / Shift+Enter / Escape hierarchy navigation. Context menus on the canvas, layer rows and page rows. Layer tree lists top-most first with collapsible frames and per-row hide and lock. Page rename, delete and reorder. Inspector sections for geometry, layer opacity, fill, stroke and text style.

## Multi-selection and alignment (second slice, same day)

Selection is now an ordered list whose last entry is primary. Shift-click on the canvas and Cmd/Ctrl-click in the layer list add or remove layers; Shift-click in the list selects a row range. A drag from empty canvas draws a marquee over top-level, selectable layers, and Shift-marquee adds. A plain click on a member narrows the selection; pressing on a member and dragging moves every unlocked selected layer together. Cmd/Ctrl+A selects the primary layer's siblings, or every top-level layer. With several layers selected, delete, duplicate, nudge, show/hide, lock/unlock, stacking and flip run as one transaction and one undo step; stacking moves the selection as a block, and flip mirrors the selection about its combined bounds. A new alignment bar, Option/Alt shortcuts and a context submenu align several layers to their combined bounds or one layer inside its frame, and distribute spacing across three or more layers. Planning lives in `src/lib/design-selection.ts` with 8 unit tests. Three new Electron journeys cover Shift-click with Option+A, marquee with Align top and group drag, and Cmd+A with delete and undo; the Design E2E now runs 16 journeys.

![Three layers after marquee selection, alignment and group move](screenshots/design-multi-select-intel.png)

## Groups, deep select, frame selection and clipping (third slice, same day)

The Rust document gains a `group` kind. Its bounds are recomputed after every transaction from its children's transformed boxes, so moving a child refits the group without moving anything else on the canvas, and a group left empty is removed. New `groupNodes` and `ungroupNode` operations keep paint order and canvas positions; a group has no fill, stroke, rotation or flip of its own, and the engine rejects them. Frames gain `clipsContent`; the scene reports each layer's nearest clipping frame, rendering clips descendants to every clipping ancestor, and both the engine's and the canvas's hit tests ignore clipped areas. In the editor: Cmd/Ctrl+G groups, Shift+Cmd/Ctrl+G ungroups, Option/Alt+Cmd/Ctrl+G frames the selection; a click selects the outermost group, Cmd/Ctrl-click selects the deepest layer, double-click enters a group, and Escape returns to the parent. New frames clip their content, a Clip content checkbox toggles it, and a shape drawn inside a frame becomes its child. Rust tests 15/15 (3 new), clippy clean; the Design E2E now runs 19 journeys.

![Group selected after Escape from a child](screenshots/design-group-intel.png)

![A frame clipping a child drawn across its edge](screenshots/design-clip-intel.png)

## Layer list drag and drop (fourth slice, same day)

Layer rows can be dragged after a 4 px threshold with pointer capture. The middle band of a frame or group row means inside; the upper and lower bands mean above and below. The target shows a ring or a line. The drop is planned by simulating the final order of every affected parent, so a multi-selection moves as a block. The planner emits `moveNode` operations, and an `updateNode` keeps each layer's canvas position when its parent changes. It refuses cycles and inside-drops on layers that cannot hold children. The click that ends a drag does not also change the selection. In Electron, a rectangle dragged into a frame row becomes the frame's child, and dragging it above the frame restores it at the same canvas position. Both orders are asserted from the saved document.

## Results

| Check | Command | Result |
|---|---|---|
| Rust engine | `cargo test --locked` in `crates/visual-core` | 15 passed after the third slice (12 at the first) |
| Rust lint | `cargo clippy --all-targets -- -D warnings` | no issues |
| Repository tests | `pnpm test` | 78 passed, 0 failed after the fourth slice (52 at the first) |
| Types | `pnpm run typecheck` | passed |
| Lint | `pnpm run lint` | 0 errors; 74 warnings, none in changed design files |
| Production build | `pnpm build` | exit 0; 8 Turbopack warnings, all in pre-existing API routes |
| Engine bridge smoke | `node scripts/desktop-design-smoke.cjs <release engine>` | passed, including appearance, duplicate, page reorder, undo and redo with preserved extension bytes |
| Electron E2E | `node scripts/desktop-design-e2e.mjs <screenshots>` | 20 journeys passed after the fourth slice (13 at the first) |

Electron journeys: create a document; R and drag to draw; Cmd+D, undo, redo and toolbar undo as new revisions; right-edge resize keeping the left edge; Shift rotation snapped to 90°; inspector opacity and corner radius; hide and show from the layer row; Cmd+] stacking; right-click select and Bring to front; add, rename and reorder pages; Move to page keeping absolute position; inline text editing; lock refusing Delete and nudge, Shift+Arrow nudge after unlock; leave and reopen with pages and layers intact. Every assertion reads the saved project file.

![Editor after the E2E run](screenshots/design-editor-intel.png)

![Canvas context menu](screenshots/design-context-menu-intel.png)

## Known deviations and open work

- Ancestor opacity multiplies per layer instead of compositing the group. Overlapping children inside a semi-transparent frame render differently from the reference.
- X and Y report the unrotated box origin; the reference editor's values for rotated layers need native observation.
- The shortcut map follows the reference editor's documented defaults. Exact reference behavior stays under `FD-SHELL-0011`.
- Several selected layers show a count and the alignment bar, not mixed-value property fields. Marquee does not select inside frames yet.
- Groups cannot be rotated, flipped or resized as a unit yet.
- Not yet implemented: layer drag-and-drop, Shift-constrained drawing, per-corner radii, fill-level opacity, font family selection, snapping and rulers.
- The isolated Electron profile still reads the repository `.env.local` through the development server, so the status bar showed the developer's provider and NocoDB settings. Design Studio does not use them.
