# ACC-0001 rerun — finance design built from components (macOS Intel, 14 Dec 2026; refreshed 15 Dec 2026)

Separate rerun; the original evidence in `../design-finance/` is unchanged.

**How it was made:** `node scripts/desktop-finance-design-e2e.mjs docs/overview/evidence/acceptance/design-finance-components`
drives the real Electron app through GUI controls only (canvas clicks and drags, toolbar, layers panel, inspector, menus, shortcuts).

Results: 6/6 build journeys and 1/1 restart-reopen-edit journey passed (darwin x64). The 227-layer document took 212 s to build on 14 Dec. The 15 Dec refresh took 837 s because other E2E suites were running on the same machine.

- A "Components" page holds seven main components: Status bar, Header, Stock row, Index card, Bottom navigation, Method card and Tab.
  - Stock row, Bottom navigation and Method card use nested auto layout: hug, fill, space-between, and an absolute chevron.
- The Home, Live Chart and Deposit screens use instances of those components. Per-instance overrides set text, widths, fills, strokes and shadows, and the active navigation item.
- Font: Avenir Next, picked through the font menu.

## Quantitative visual diff

1. Each screen was exported at 2× through the inspector's Export section:
   `node scripts/desktop-design-export.mjs "<design>" <dir> Home "Live Chart" Deposit` (3/3 passed; PNG size asserted = 750 × 1624).
2. The exports were compared with crops of `../reference/finance-app-reference.png` at a normalized 375 × 812 viewport:
   `python3 scripts/visual-diff.py`.

| Screen | Reference crop (x, y, w, h) | MAE (0–255) | Pixels differing (max channel > 40) | SSIM (8×8 luminance) |
|---|---|---|---|---|
| Home | 140, 235, 506, 1097 | 10.55 (was 11.35) | 8.82 % (was 9.17 %) | 0.821 (was 0.809) |
| Live Chart | 745, 166, 506, 1097 | 7.59 (was 8.56) | 4.97 % (was 7.21 %) | 0.877 (was 0.872) |
| Deposit | 1350, 235, 506, 1097 | 7.50 | 6.21 % | 0.831 |

The 15 Dec refresh changed three things through the same GUI flow:

- The Top Trending Stocks heading moved down 11 pt and the Statistics heading 6 pt, measured against the reference.
- The chart area got a three-stop gradient (85 % → 28 % at 45 % → 0 %), made with Add gradient stop.
- The tooltip connector is dashed (6/3) through the Dashed stroke option.

The 14 Dec values are shown in brackets.

The raw numbers are in `visual-diff/metrics.json`. Each `*-comparison.png` shows reference | design | heat map.

The reference crops include the screen's rounded corners and the device background; the exports are square-cornered.

### Remaining differences, from human review of the heat maps

- **Brand marks and avatar:** the reference uses real brand logos and a photo avatar. Third-party logos are not copied (licensing). The design uses letter marks and an independently drawn avatar.
- **Status bar:** the reference has Wi-Fi and signal glyphs; the design uses simplified shapes.
- **Text:** anti-aliasing and glyph-edge differences account for most red pixels. The fonts are close but not identical; Avenir Next is not the reference typeface.
- **Home:** the "Top Trending Stocks" heading now matches the reference within about 1 pt. The stock rows below it still differ by 1 to 2 pt.
- **Sparklines:** these are pen-drawn approximations; the reference also has gradient fills under them.
- **Live Chart:** the gradient and the dashed connector now follow the reference. The traced line still drifts by a few points along its length.

No threshold is claimed as "pixel-perfect". These numbers are a baseline for future runs.
