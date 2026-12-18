# ACC-0001: finance app recreated in Design Studio (Stage 2)

Run on 2026-12-14 on macOS 15.8.3 x86_64 (Intel) in Electron, using the development server and the release `vibeforge-visual-core`.

**Reference.** The reference is [`finance-app-reference.png`](../reference/finance-app-reference.png), three mobile screens the owner supplied in this session on 2026-12-14. Its original author is unknown. The reference is used only for comparison: it is never placed on the canvas or used as app UI.

**Method.** [`scripts/desktop-finance-design-e2e.mjs`](../../../../../scripts/desktop-finance-design-e2e.mjs) starts from a blank document and drives the real editor through the Chrome DevTools Protocol.

- **Input.** Every action is ordinary mouse and keyboard input:
  - Drawing: drags and clicks with the toolbar tools on the canvas (frame `F`, rectangle `R`, ellipse `O`, text `T`, line `L`, pen `P`), and hand-tool pans.
  - Styling: values typed into inspector fields, items chosen from the inspector's menus (fill type and font weight), and the "Add drop shadow" button.
  - Images: the avatar is placed through the "Image…" fill item. The page opens its own file chooser, and the test only answers the dialog.
- **Nothing written directly.** No document JSON, engine command or internal API is written. Assertions only read the saved file.
- **Positions.** Geometry was measured from the reference at 0.744 design pt per image px (a 504 px screen is 375 pt). The chart line and sparklines were traced from reference pixels and drawn by clicking each point with the pen tool.

**Result.** 6 of 6 journeys passed. All three screens, 159 editable layers, were built in 267 seconds. The test then:
1. Closed Electron.
2. Restarted VibeForge with the same profile and project.
3. Reopened "Finance App" from the design list, at the same saved revision.
4. Changed the Buy Stock button's corner radius, which was saved as a new revision.

## Files

| Path | Content |
|---|---|
| `Finance App.vfdesign.json` | The saved, editable design document: 3 top-level frames, nested card and row frames, text, vectors, an image fill, a gradient and shadows |
| `assets/<sha256>` | The placed avatar image, stored by its content digest |
| `screenshots/finance-01-blank-document.png` | Blank document with the page background typed in |
| `screenshots/finance-02-home-built.png` | Home screen finished (intermediate) |
| `screenshots/finance-03-live-chart-built.png` | Live Chart screen finished (intermediate) |
| `screenshots/finance-04-deposit-built.png` | Deposit screen finished (intermediate) |
| `screenshots/finance-05-all-screens.png` | All three screens, zoomed to fit (final) |
| `screenshots/finance-06-reopened-and-edited.png` | After restart, reopen and edit |

The avatar is an original illustration drawn by [`scripts/fixtures/make-avatar.py`](../../../../../scripts/fixtures/make-avatar.py) and stored as [`fixtures/avatar-illustration.png`](../fixtures/avatar-illustration.png). The reference photo was not used.

## Capabilities added for this workflow

All of the following were added during this workflow, tested, and then used by the acceptance run:

- **Pen tool (`P`).** Click to place an anchor, drag to make it smooth, click the first anchor to close, and press Enter, press Escape or double-click to finish.
- **Vector layers.**
  - Resizing scales the path.
  - Hit testing follows the path.
  - A "Closed path" option fills the inside.
- **Linear gradient fills.** An angle and 2 to 16 stops, each with its own opacity.
- **Drop shadows.** Up to 8 per layer, with X, Y, blur and color.
- **Image fills.**
  - PNG, JPEG, GIF or WebP up to 8 MB.
  - The type is detected from the file's bytes.
  - Images are stored by SHA-256 next to the document and verified on read.
  - They are drawn to cover the shape.
- **Colors.** The hex value is editable, and fills have an opacity percentage.
- **Menus.** The fill type and font weight pickers are now in-app menus.
- **Outlines.** An unfilled frame inside another frame no longer gets an editor outline.

## Discrepancies against the reference (open)

| Area | Reference | Design Studio result | Tracking |
|---|---|---|---|
| Brand logos | Apple, Google, Amazon, BNI and Mandiri marks | Neutral letter glyphs and colored badges (the trademarks are not reproduced) | Deliberate |
| Avatar | Photograph | Original illustration | Deliberate |
| Status bar icons | Wi-Fi arcs, battery | Simplified diamond and rounded rectangle | Pen arcs need curve editing (FD-VEC-0007) |
| Font family | Geometric sans | System UI font; there is no font family control | FD text rows |
| Line height | About 1.5 for descriptions | Fixed 1.2 times the font size; there is no line height control | FD text rows |
| Chart marker | Dashed line | Solid 1 px line; there are no dash patterns | FD stroke rows |
| Bank icons | Bank pictogram | Glyph character | Pen and icon library |
| Structure | Designers would use auto layout and components | Absolute frames; auto layout and components are not implemented yet | FD-LAYOUT and FD-COMP rows; ACC-0001 needs components |
| Pixel comparison | Not run | Only the visual review in this report; no pixel-difference metric yet | Next step |

ACC-0001 therefore stays **in progress**. All three screens are recreated, editable, saved, reopened and edited through the GUI. Its remaining acceptance criteria (reusable components, a measured visual comparison) are still open.
