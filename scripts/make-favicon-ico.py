#!/usr/bin/env python3
"""AELOKIA favicon.ico generation (Part D).

Derives the multi-size ICO (16/32/48) from the EXISTING logo-mark.png —
the logo asset itself stays byte-for-byte unchanged. The other PNG sizes
already exist and are not regenerated.

Rules honored:
- No redesign: same mark, same colors, same proportions.
- 16x16 legibility: optical padding so the mark reads at tiny size.
- Transparent background (the mark carries its own tile bg).
"""
from PIL import Image

SRC = 'public/logo-mark.png'
OUT = 'public/favicon.ico'
SIZES = [(16, 16), (32, 32), (48, 48)]


def render(size: int) -> Image.Image:
    src = Image.open(SRC).convert('RGBA')
    # Optical scale: 88% of the box, centered — keeps the mark's silhouette
    # from touching pixel edges (crisper at 16px, no truncation artifacts).
    box = round(size * 0.88)
    im = src.resize((box, box), Image.LANCZOS)
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    off = (size - box) // 2
    canvas.paste(im, (off, off), im)
    return canvas


# PIL's ICO writer (BMP frames with alpha) is the well-tested path.
base = render(48)
base.save(OUT, format='ICO',
          append_images=[render(16), render(32)],
          sizes=[(16, 16), (32, 32), (48, 48)])
print('wrote', OUT)

ico = Image.open(OUT)
sizes = ico.info.get('sizes') or []
print('ico frames:', sizes)
for s in SIZES:
    assert s in sizes, f'missing {s}'
print('OK: 16/32/48 present')
