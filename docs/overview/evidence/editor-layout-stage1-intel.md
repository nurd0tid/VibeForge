# Stage 1 editor layout parity — Intel evidence

Recorded 14 December 2026 on macOS 15.8.3 x86_64 (Intel), Electron development build, working tree on `2e6ce31` with uncommitted changes. Apple Silicon, Windows and Linux were not run. The reference is the owner's screenshots of Figma Design and FlutterFlow Studio. The live reference applications were not inspected.

## Screenshots

All eight states were captured from the real app, driven through its UI by Chrome DevTools Protocol input, and reviewed visually.

| State | File | Script |
|---|---|---|
| 01 Design Studio, blank document | [stage1-01-design-blank-intel.png](screenshots/stage1-01-design-blank-intel.png) | `scripts/desktop-design-e2e.mjs` |
| 02 Design Studio, shape tool menu open | [stage1-02-design-tool-dropdown-intel.png](screenshots/stage1-02-design-tool-dropdown-intel.png) | same |
| 03 Design Studio, selected star with inspector | [stage1-03-design-selected-inspector-intel.png](screenshots/stage1-03-design-selected-inspector-intel.png) | same |
| Design Studio, section, page background, zoom | [stage1-design-sections-zoom-intel.png](screenshots/stage1-design-sections-zoom-intel.png) | same |
| 04 Builder, empty page with catalog | [stage1-04-builder-empty-catalog-intel.png](screenshots/stage1-04-builder-empty-catalog-intel.png) | `scripts/desktop-builder-states.mjs` |
| 05 Builder, device selector | [stage1-05-builder-device-selector-intel.png](screenshots/stage1-05-builder-device-selector-intel.png) | same |
| 06 Builder, populated widget tree | [stage1-06-builder-widget-tree-intel.png](screenshots/stage1-06-builder-widget-tree-intel.png) | same |
| 07 Builder, selected widget with properties | [stage1-07-builder-selected-properties-intel.png](screenshots/stage1-07-builder-selected-properties-intel.png) | same |
| 08 Builder, running Flutter Web preview | [stage1-08-builder-web-preview-intel.png](screenshots/stage1-08-builder-web-preview-intel.png) | same |

## Checks run

| Check | Result |
|---|---|
| `cargo test --release --locked` (visual core) | 17 passed; `cargo clippy --all-targets` clean |
| `pnpm test` | 124 passed, 0 failed |
| `pnpm typecheck` | clean |
| `pnpm lint` | 0 errors, 74 warnings (unchanged) |
| `scripts/desktop-design-e2e.mjs` | 26 journeys passed |
| `scripts/desktop-builder-e2e.mjs` | 34 journeys passed on two consecutive runs; it ends in real `flutter analyze` and `flutter test`. One earlier run timed out waiting for the Mouse region row to be selected, and the next two runs did not reproduce it. The wait now prints the tree state when it times out. |
| `scripts/desktop-builder-states.mjs` | 5 journeys passed |
| `scripts/desktop-shell-e2e.mjs` | 6 journeys passed |

The shell test now measures the Builder's own frame. With a project open, the Builder is immersive like Design Studio, and the status bar gives its row to the editor. The test still asserts that the title bar and main area keep their positions when content is scrolled or focused.

## Design Studio changes

- **Shared Rust document.**
  - New layer kinds: `line` (zero height, stroke only, optional `endArrow`), `polygon` and `star` (`pointCount` from 3 to 60; star `innerRadius` from 0.01 to 1), and `section`.
  - A section sits on a page or inside another section. It can contain frames.
  - Pages have an optional `background`.
  - Validation and hit testing cover each new kind.
- **Toolbar.**
  - Region family: Frame (F), Section (Shift+S).
  - Shape family: Rectangle (R), Line (L), Arrow (Shift+L), Ellipse (O), Polygon, Star.
  - Shift draws squares, and lines in 45° steps.
  - Tools the editor does not implement yet are not shown.
- **Right panel.**
  - Header: the Design tab and a zoom menu. The menu covers zoom in and out, fit or zoom to selection, 100% and reset.
  - Zoom shortcuts: Cmd/Ctrl+= and -, Shift+0 and Shift+1.
  - With nothing selected, the panel shows Page properties with the page background.
  - The inspector is in compact sections: Position, Layout, Appearance, Fill, Stroke and Typography.
- **Outside this slice.**
  - Pen, Pencil, Image, Slice, Scale and Comment.
  - The Assets and Variables rail.
  - Prototype and Dev Mode.
  - These stay as open ledger rows.

## Flutter Builder changes

- **Editor bar.** Undo, redo, page and route, ⌘K command search, Generate Dart, app entry, and Run.
- **Panels.** The icon rail, the widget catalog, the widget tree and the tabbed inspector, which covers widget names and opacity.
- **Device canvas.**
  - 28 presets, each with its metadata source.
  - Custom sizes and orientation.
  - Zoom and Fit, and full screen.
  - Device frame, status bar and cutouts, safe areas and keyboard preview.
  - PNG save and clipboard screenshots through a desktop bridge that checks where the request came from.
- **Canvas fidelity.** A size-less Container around a full-width Row now stretches, as it does in Flutter.
- **Open.** Dark-theme preview waits for a dark theme in the document model.
