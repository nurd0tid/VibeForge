"""Make an accelerated, labelled GIF from a CDP screencast recording (frames/ + frames.json).

Usage: python3 scripts/recording-gif.py <recording-dir> <out.gif> [speed=12] [fps=6] [width=720]

Frames are sampled on an accelerated clock (capture time / speed) at `fps`, so the GIF plays `speed` times faster
than real time; every frame carries a "<speed>x speed" label. Only Pillow is required.
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def main():
    directory, out, *rest = sys.argv[1:]
    speed, fps, width = (float(rest[0]) if rest else 12.0), (float(rest[1]) if len(rest) > 1 else 6.0), (int(rest[2]) if len(rest) > 2 else 720)
    directory = Path(directory)
    frames = json.loads((directory / "frames.json").read_text())
    start, end = frames[0]["time"], frames[-1]["time"]
    step = speed / fps  # captured seconds per GIF frame
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 18)
    except OSError:
        font = ImageFont.load_default()
    images, index, t = [], 0, start
    while t <= end:
        while index + 1 < len(frames) and frames[index + 1]["time"] <= t:
            index += 1
        image = Image.open(directory / "frames" / frames[index]["file"]).convert("RGB")
        image = image.resize((width, round(image.height * width / image.width)), Image.LANCZOS)
        draw = ImageDraw.Draw(image)
        label = f"{speed:g}x speed  {int(t - start) // 60}:{int(t - start) % 60:02d}"
        box = draw.textbbox((0, 0), label, font=font)
        draw.rectangle((8, 8, 20 + box[2], 16 + box[3]), fill=(0, 0, 0))
        draw.text((14, 10), label, font=font, fill=(255, 255, 255))
        images.append(image.quantize(colors=128, method=Image.MEDIANCUT))
        t += step
    images[0].save(out, save_all=True, append_images=images[1:], duration=round(1000 / fps), loop=0, optimize=True)
    print(f"Wrote {out}: {len(images)} frames, {len(images) / fps:.1f} s at {speed:g}x speed, {Path(out).stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
