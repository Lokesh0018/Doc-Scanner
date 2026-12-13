"""Generate Android launcher icons from logo.png (a rounded app-tile on a light backdrop).

Usage: python make_icons.py <logo.png> <android res dir> <preview out dir>
"""
import os
import sys
from PIL import Image, ImageDraw

src, res, preview_dir = sys.argv[1], sys.argv[2], sys.argv[3]

# Tile bounds measured from the artwork (outside = backdrop + drop shadow).
BOX = (44, 38, 1210, 1186)
RADIUS = 175  # tile corner radius in source px (slightly generous to remove shadow halo)
SS = 4  # supersampling for smooth mask edges

logo = Image.open(src).convert("RGBA")
tile = logo.crop(BOX)
w, h = tile.size

mask = Image.new("L", (w * SS, h * SS), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, w * SS - 1, h * SS - 1), RADIUS * SS, fill=255)
tile.putalpha(mask.resize((w, h), Image.LANCZOS))

# Square canvas (tile is ~1166x1148): center it.
side = max(w, h)
square = Image.new("RGBA", (side, side), (0, 0, 0, 0))
square.paste(tile, ((side - w) // 2, (side - h) // 2), tile)

DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}


def place(canvas_px, content_px, background=None, circle=False):
    img = Image.new("RGBA", (canvas_px, canvas_px), (0, 0, 0, 0))
    if background:
        bg = Image.new("RGBA", (canvas_px * SS, canvas_px * SS), (0, 0, 0, 0))
        d = ImageDraw.Draw(bg)
        if circle:
            d.ellipse((0, 0, canvas_px * SS - 1, canvas_px * SS - 1), fill=background)
        else:
            d.rectangle((0, 0, canvas_px * SS, canvas_px * SS), fill=background)
        img = bg.resize((canvas_px, canvas_px), Image.LANCZOS)
    content = square.resize((content_px, content_px), Image.LANCZOS)
    off = (canvas_px - content_px) // 2
    img.alpha_composite(content, (off, off))
    return img


for name, f in DENSITIES.items():
    out = os.path.join(res, f"mipmap-{name}")
    os.makedirs(out, exist_ok=True)
    # Legacy square icon (API 24–25): the tile itself, 48dp with ~1dp margin.
    place(round(48 * f), round(46 * f)).save(os.path.join(out, "ic_launcher.png"), optimize=True)
    # Legacy round icon: white disc with the tile inside (content stays within the circle).
    place(round(48 * f), round(33 * f), background=(255, 255, 255, 255), circle=True).save(
        os.path.join(out, "ic_launcher_round.png"), optimize=True
    )
    # Adaptive foreground (API 26+): 108dp layer, tile at 64dp so circle masks never clip content.
    place(round(108 * f), round(64 * f)).save(
        os.path.join(out, "ic_launcher_foreground.png"), optimize=True
    )

# Previews of how launchers will mask the adaptive icon (circle and squircle) for visual QA.
os.makedirs(preview_dir, exist_ok=True)
fg = place(432, 256)
bg = Image.new("RGBA", (432, 432), (255, 255, 255, 255))
layer = Image.alpha_composite(bg, fg)
# Visible area = inner 72/108 of the layer.
crop = layer.crop((72, 72, 360, 360))
sheet = Image.new("RGBA", (288 * 3 + 80, 288 + 40), (40, 40, 48, 255))
for i, shape in enumerate(["circle", "squircle", "square"]):
    m = Image.new("L", (288 * SS, 288 * SS), 0)
    d = ImageDraw.Draw(m)
    if shape == "circle":
        d.ellipse((0, 0, 288 * SS - 1, 288 * SS - 1), fill=255)
    elif shape == "squircle":
        d.rounded_rectangle((0, 0, 288 * SS - 1, 288 * SS - 1), 100 * SS, fill=255)
    else:
        d.rectangle((0, 0, 288 * SS, 288 * SS), fill=255)
    m = m.resize((288, 288), Image.LANCZOS)
    sheet.paste(crop, (20 + i * 308, 20), m)
sheet.save(os.path.join(preview_dir, "icon_mask_preview.png"))
print("ok", square.size)
