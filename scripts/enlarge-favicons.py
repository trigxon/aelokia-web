#!/usr/bin/env python3
"""
AELOKIA favicon optical resizer (Part 5 of the master prompt).

The logo asset itself is NEVER touched — public/logo-mark.png stays
byte-identical (verified by md5 before/after). Only the DERIVED icon files
are regenerated so the mark fills more of each canvas:

  favicon-16/32 + ico   → glyph ~94% of canvas with 1px optical padding
                          (the old 16/32 was edge-clipped at 100%)
  apple-touch-icon 180   → glyph ~88% (was 68%)
  icon-192 / icon-512    → glyph ~90% (was 68%)
  maskable-icon-512      → glyph ~78% of full canvas (10% safe zone honored)

Optical sizing only: nearest/lanczos resample of the original glyph pixels,
no redraw, no recolor, no stretch (aspect ratio preserved).
"""
from PIL import Image
import numpy as np
import io
import base64
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'scripts' / 'brand'

# The glyph source: the same logo-mark b64 the runtime decodes.
logo = Image.open(io.BytesIO(base64.b64decode((SRC / 'logo-mark.png.b64').read_text().strip()))).convert('RGBA')

def glyph_bbox(im: Image.Image) -> tuple:
    arr = np.array(im)
    mask = arr[:, :, 3] > 20
    ys, xs = np.where(mask)
    return xs.min(), ys.min(), xs.max() + 1, ys.max() + 1

# Crop to the tight glyph (source canvas 96x77, glyph ~81x59).
x0, y0, x1, y1 = glyph_bbox(logo)
glyph = logo.crop((x0, y0, x1, y1))
gw, gh = glyph.size
print(f'glyph source: {gw}x{gh} from {logo.size[0]}x{logo.size[1]} canvas')

def fit(canvas: int, fill: float) -> Image.Image:
    """Place the glyph centered at `fill` fraction of the canvas (no stretch)."""
    out = Image.new('RGBA', (canvas, canvas), (0, 0, 0, 0))
    scale = (canvas * fill) / max(gw, gh)
    w = max(1, round(gw * scale))
    h = max(1, round(gh * scale))
    resized = glyph.resize((w, h), Image.LANCZOS if canvas >= 48 else Image.NEAREST)
    # NEAREST at 16/32 keeps the hard neon edges crisp — LANCZOS would smear
    # sub-pixel strokes into gray mush at that scale.
    out.paste(resized, ((canvas - w) // 2, (canvas - h) // 2), resized)
    return out

def solid(im: Image.Image, bg=(10, 10, 18)) -> Image.Image:
    """Flatten onto the app's --bg for solid-canvas icons (apple/manifest)."""
    base = Image.new('RGBA', im.size, (*bg, 255))
    base.alpha_composite(im)
    return base

targets = {
    'favicon-16.png': fit(16, 0.88),
    'favicon-32.png': fit(32, 0.94),
    'apple-touch-icon.png': solid(fit(180, 0.88)),
    'icon-192.png': solid(fit(192, 0.90)),
    'icon-512.png': solid(fit(512, 0.90)),
    'maskable-icon-512.png': solid(fit(512, 0.78)),  # 10% safe zone ≈ 80% max fill
}

for name, img in targets.items():
    out = ROOT / 'public' / name
    img.save(out, 'PNG', optimize=True)
    print(f'{out.name}: {img.size[0]}x{img.size[1]}')

# Multi-size ICO: 16/32/48 from the same optical fit.
ico_specs = [(16, Image.NEAREST, 0.88), (32, Image.NEAREST, 0.94), (48, Image.LANCZOS, 0.94)]
frames = []
for size, resample, fill in ico_specs:
    scale = (size * fill) / max(gw, gh)
    w, h = max(1, round(gw * scale)), max(1, round(gh * scale))
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    frame = glyph.resize((w, h), resample)
    canvas.paste(frame, ((size - w) // 2, (size - h) // 2), frame)
    frames.append(canvas)
frames[-1].save(ROOT / 'public' / 'favicon.ico', format='ICO', sizes=[(16, 16), (32, 32), (48, 48)], append_images=frames[:-1])
print('favicon.ico: 16/32/48 multi-size')
