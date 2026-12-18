"""Draw the original illustrated avatar used by the finance acceptance fixture (no third-party artwork)."""
import sys
from PIL import Image, ImageDraw, ImageFilter

S = 256
img = Image.new('RGB', (S, S))
d = ImageDraw.Draw(img)
for y in range(S):
    t = y / S
    d.line([(0, y), (S, y)], fill=(int(250 - 40 * t), int(196 - 30 * t), int(120 - 20 * t)))
d.ellipse([40, 170, 216, 330], fill=(36, 52, 94))
d.rectangle([110, 140, 146, 190], fill=(196, 140, 104))
d.ellipse([78, 52, 178, 164], fill=(212, 156, 118))
d.chord([72, 36, 184, 120], 180, 360, fill=(48, 32, 26))
d.rectangle([72, 76, 86, 110], fill=(48, 32, 26))
d.rectangle([170, 76, 184, 110], fill=(48, 32, 26))
for x in (108, 148):
    d.ellipse([x - 5, 100, x + 5, 110], fill=(40, 30, 26))
d.arc([110, 118, 146, 142], 20, 160, fill=(120, 60, 50), width=3)
img.filter(ImageFilter.SMOOTH).save(sys.argv[1], optimize=True)
