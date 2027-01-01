#!/usr/bin/env python3
"""Generate Google Play graphics from Sophia's existing purple brand icon.
Requires Pillow. Run from the repository root: python3 scripts/make-play-graphics.py"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageChops
import math

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs/play/listing"
OUT.mkdir(parents=True, exist_ok=True)
FONTS = Path("/usr/share/fonts/truetype/sand-box/google")

def font(path, size, variation=None):
    import subprocess
    try:
        f = ImageFont.truetype(str(FONTS / path), size)
    except OSError:
        family = "serif"
        if "Arabic" in path:
            family = "Noto Naskh Arabic"
        elif "Inter" in path:
            family = "Inter"
        elif "Playfair" in path:
            family = "Playfair Display"
        found = subprocess.check_output(["fc-match", "-f", "%{file}", family], text=True)
        f = ImageFont.truetype(found, size)
    if variation:
        try:
            f.set_variation_by_name(variation)
        except Exception:
            pass
    return f

def gradient(w, h, top, bottom):
    small = Image.new("RGB", (128, 128))
    px = small.load()
    for y in range(128):
        for x in range(128):
            t = (0.35 * x + 0.65 * y) / 127
            px[x, y] = tuple(round(a + (b-a)*t) for a, b in zip(top, bottom))
    return small.resize((w, h), Image.Resampling.BICUBIC)

SOURCE = ROOT / "mobile/assets/app-icons/icon-default.png"

def source_mask():
    """Extract the bright ring and star from the existing brand icon."""
    im = Image.open(SOURCE).convert("RGB")
    w, h = im.size
    # Reconstruct the smooth background by blending the four corners.
    c00, c10 = im.getpixel((2, 2)), im.getpixel((w-3, 2))
    c01, c11 = im.getpixel((2, h-3)), im.getpixel((w-3, h-3))
    out = Image.new("L", (w, h), 0)
    px, src = out.load(), im.load()
    for y in range(h):
        for x in range(w):
            u, v = x/(w-1), y/(h-1)
            bg = [ (c00[k]*(1-u)+c10[k]*u)*(1-v) + (c01[k]*(1-u)+c11[k]*u)*v for k in range(3)]
            vals = [(src[x, y][k]-bg[k]) / max(1, (246, 240, 255)[k]-bg[k]) for k in range(3)]
            t = sum(vals)/3
            # Fade out small background noise near the edges to avoid a visible square.
            dist = math.hypot(x-w/2, y-h/2)/(w/2)
            fade = max(0.0, min(1.0, (0.98-dist)/0.25))
            px[x, y] = max(0, min(255, round(t*255*fade)))
    return out

BASE_MASK = source_mask()

def emblem(size):
    return BASE_MASK.resize((size, size), Image.Resampling.LANCZOS)

def glow(base, mask, xy=(0, 0), color=(246, 240, 255), scale=1.0):
    layer = base.convert("RGBA")
    full = Image.new("L", layer.size, 0)
    full.paste(mask, xy)
    size = mask.size[0]
    for radius, opacity in ((size*0.020, 0.10),):
        g = full.filter(ImageFilter.GaussianBlur(radius)).point(lambda v: int(v*opacity))
        col = Image.new("RGBA", layer.size, color + (0,))
        col.putalpha(g)
        layer = Image.alpha_composite(layer, col)
    col = Image.new("RGBA", layer.size, color + (0,))
    col.putalpha(full.filter(ImageFilter.GaussianBlur(max(0.4, size/1000))))
    return Image.alpha_composite(layer, col)

# 512 x 512 Play icon: 32-bit PNG, full square (Google applies the rounded corners).
icon = Image.open(SOURCE).convert("RGBA").resize((512, 512), Image.Resampling.LANCZOS)
icon.putalpha(255)
icon.save(OUT / "icon-512.png", optimize=True)

# Launcher icons for the installed app, so the phone shows the same brand.
app_icon = Image.open(SOURCE).convert("RGB").resize((1024, 1024), Image.Resampling.LANCZOS)
app_icon.save(ROOT / "mobile/assets/app-icons/launcher.png", optimize=True)
fg = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
m = emblem(820)
alpha_layer = Image.new("RGBA", (820, 820), (246, 240, 255, 0))
halo = Image.new("L", m.size, 0)
alpha_layer.putalpha(ImageChops.lighter(halo, m.filter(ImageFilter.GaussianBlur(1))))
fg.alpha_composite(alpha_layer, (102, 102))
fg.save(ROOT / "mobile/assets/app-icons/launcher-foreground.png", optimize=True)

# 1024 x 500 feature graphic: 24-bit PNG, no transparency.
W, H = 1024, 500
feat = gradient(W, H, (34, 22, 73), (5, 6, 15)).convert("RGBA")
rad = Image.new("L", (W//4, H//4), 0)
rp = rad.load()
for y in range(rad.size[1]):
    for x in range(rad.size[0]):
        dx, dy = (x*4-790)/330, (y*4-250)/300
        rp[x, y] = round(130*math.exp(-(dx*dx+dy*dy)*1.6))
rad = rad.resize((W, H), Image.Resampling.BICUBIC)
light = Image.new("RGBA", (W, H), (109, 85, 165, 0))
light.putalpha(rad)
feat = Image.alpha_composite(feat, light)

rings = Image.new("RGBA", (W, H), (0, 0, 0, 0))
rd = ImageDraw.Draw(rings)
for radius, a in ((178, 65), (218, 40), (262, 25)):
    rd.ellipse((790-radius, 250-radius, 790+radius, 250+radius), outline=(210, 192, 250, a), width=1)
feat = Image.alpha_composite(feat, rings)
feat = glow(feat, emblem(570), (505, -35))

d = ImageDraw.Draw(feat)
serif = font("Playfair Display/PlayfairDisplay-VariableFont_wght.ttf", 112, "Regular")
sans = font("Inter/Inter-VariableFont_opsz,wght.ttf", 30, "Regular")
small = font("Inter/Inter-VariableFont_opsz,wght.ttf", 18, "Medium")
arabic = font("Noto Naskh Arabic/NotoNaskhArabic-VariableFont_wght.ttf", 29)

d.text((72, 83), "PRIVATE MESSAGING  ·  AI ASSISTANT", font=small, fill=(199, 181, 238))
d.text((66, 110), "Sophia", font=serif, fill=(255, 252, 255))
d.line((73, 280, 139, 280), fill=(190, 165, 232), width=2)
d.text((72, 294), "Talk, organise and learn,", font=sans, fill=(241, 235, 252))
d.text((72, 335), "every day.", font=sans, fill=(241, 235, 252))
d.text((72, 399), "تحدّث، نظّم يومك، وتعلّم", font=arabic, fill=(199, 181, 238), direction="rtl", language="ar")
feat.convert("RGB").save(OUT / "feature-graphic-1024x500.png", optimize=True)

for p in [OUT/"icon-512.png", OUT/"feature-graphic-1024x500.png"]:
    im = Image.open(p)
    print(p.relative_to(ROOT), im.size, im.mode, p.stat().st_size)
