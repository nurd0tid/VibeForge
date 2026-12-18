"""Quantitative visual comparison of exported design screens against the owner's reference image.

Usage:
  python3 scripts/visual-diff.py <reference.png> <out-dir> name=<export.png>@x,y,w,h [...]

Each screen is cropped from the reference at the given rectangle (reference pixels), and both images are
resampled to the same normalized viewport: the design's own size in points (375 x 812 for the finance screens),
taken from the export's aspect ratio. Metrics per screen, on that grid:

- mae: mean absolute error per RGB channel, 0-255.
- mismatch_pct: share of pixels whose largest channel difference exceeds 40 (a visible difference).
- ssim: mean structural similarity of luminance over non-overlapping 8 x 8 windows (1 = identical).

Outputs metrics.json, and for each screen a side-by-side (reference | design | difference heat map) PNG for review.
Only Pillow is required.
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageChops

THRESHOLD = 40


def luminance(image):
    return list(image.convert("L").getdata())


def ssim(a, b, width, height, window=8):
    c1, c2 = (0.01 * 255) ** 2, (0.03 * 255) ** 2
    scores = []
    for top in range(0, height - window + 1, window):
        for left in range(0, width - window + 1, window):
            xs, ys = [], []
            for y in range(top, top + window):
                row = y * width
                xs.extend(a[row + left: row + left + window])
                ys.extend(b[row + left: row + left + window])
            n = len(xs)
            mx, my = sum(xs) / n, sum(ys) / n
            vx = sum((v - mx) ** 2 for v in xs) / (n - 1)
            vy = sum((v - my) ** 2 for v in ys) / (n - 1)
            cov = sum((p - mx) * (q - my) for p, q in zip(xs, ys)) / (n - 1)
            scores.append(((2 * mx * my + c1) * (2 * cov + c2)) / ((mx * mx + my * my + c1) * (vx + vy + c2)))
    return sum(scores) / len(scores)


def compare(reference, design, size):
    reference = reference.convert("RGB").resize(size, Image.LANCZOS)
    design = design.convert("RGB").resize(size, Image.LANCZOS)
    difference = ImageChops.difference(reference, design)
    pixels = list(difference.getdata())
    total = len(pixels)
    mae = sum(sum(p) for p in pixels) / (total * 3)
    mismatch = sum(1 for p in pixels if max(p) > THRESHOLD) / total * 100
    score = ssim(luminance(reference), luminance(design), *size)
    # Heat map: red where pixels differ visibly, scaled by the difference.
    heat = Image.new("RGB", size, (255, 255, 255))
    heat.putdata([(255, 255 - min(255, max(p) * 2), 255 - min(255, max(p) * 2)) if max(p) > THRESHOLD else (245, 245, 245) for p in pixels])
    board = Image.new("RGB", (size[0] * 3 + 20, size[1]), (200, 200, 200))
    for index, image in enumerate([reference, design, heat]):
        board.paste(image, (index * (size[0] + 10), 0))
    return {"mae": round(mae, 2), "mismatch_pct": round(mismatch, 2), "ssim": round(score, 4)}, board


def main():
    reference_path, out_dir, *screens = sys.argv[1:]
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    reference = Image.open(reference_path)
    results = {"reference": reference_path, "threshold": THRESHOLD, "window": 8, "screens": {}}
    for spec in screens:
        name, rest = spec.split("=", 1)
        export, rect = rest.rsplit("@", 1)
        x, y, w, h = (int(value) for value in rect.split(","))
        design = Image.open(export)
        # Normalized viewport: the design's size in points (exports are made at an integer scale of it).
        scale = round(design.width / 375) or 1
        size = (design.width // scale, design.height // scale)
        metrics, board = compare(reference.crop((x, y, x + w, y + h)), design, size)
        metrics.update({"export": export, "reference_rect": [x, y, w, h], "viewport": list(size)})
        results["screens"][name] = metrics
        board.save(out / f"{name}-comparison.png")
        print(f"{name}: MAE {metrics['mae']}, mismatch {metrics['mismatch_pct']}%, SSIM {metrics['ssim']}")
    (out / "metrics.json").write_text(json.dumps(results, indent=2) + "\n")


if __name__ == "__main__":
    main()
