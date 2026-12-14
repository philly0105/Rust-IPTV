"""Draws the channel's UI images into app/images: nav and action glyphs (48 px, white on
transparent, tinted with blendColor), the focus 9-patches and the spinner ring.

    python scripts/make-images.py      (needs Pillow; run from anywhere)

Shapes are drawn 4x larger and scaled down for clean edges. Re-run after changing a glyph and
commit the PNGs: the build only packs what is in app/images.
"""

import math
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "app" / "images"
ICONS = OUT / "icons"
S = 4  # supersampling factor
SIZE = 48
W = SIZE * S  # drawing canvas
WHITE = (255, 255, 255, 255)
STROKE = 4 * S  # 4 px lines at 48 px


def canvas(size=W):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    return img, ImageDraw.Draw(img)


def save_icon(img, name):
    ICONS.mkdir(parents=True, exist_ok=True)
    img.resize((SIZE, SIZE), Image.LANCZOS).save(ICONS / f"{name}.png")


def p(v):
    """A coordinate on the 48 px grid, scaled to the canvas."""
    return v * S


def rect(d, x0, y0, x1, y1, r, fill=None, width=0):
    d.rounded_rectangle([p(x0), p(y0), p(x1), p(y1)], radius=p(r), fill=fill, outline=None if fill else WHITE, width=width)


def line(d, pts, width=STROKE):
    d.line([(p(x), p(y)) for x, y in pts], fill=WHITE, width=width, joint="curve")
    for x, y in (pts[0], pts[-1]):
        r = width / 2
        d.ellipse([p(x) - r, p(y) - r, p(x) + r, p(y) + r], fill=WHITE)


def home(d):
    line(d, [(6, 23), (24, 8), (42, 23)])
    rect(d, 11, 22, 37, 41, 3, width=STROKE)
    rect(d, 20, 29, 28, 41, 1, fill=WHITE)


def live(d):
    rect(d, 5, 12, 43, 37, 4, width=STROKE)
    line(d, [(16, 4), (24, 12), (32, 4)])
    line(d, [(17, 43), (31, 43)])


def guide(d):
    rect(d, 5, 7, 43, 41, 4, width=STROKE)
    line(d, [(5, 17), (43, 17)])
    line(d, [(18, 17), (18, 41)])
    line(d, [(18, 29), (43, 29)])


def movies(d):
    rect(d, 6, 8, 42, 40, 3, width=STROKE)
    for y in (13, 21, 27, 35):
        rect(d, 9, y - 2, 13, y + 2, 1, fill=WHITE)
        rect(d, 35, y - 2, 39, y + 2, 1, fill=WHITE)
    d.polygon([(p(20), p(17)), (p(20), p(31)), (p(31), p(24))], fill=WHITE)


def series(d):
    rect(d, 6, 14, 36, 40, 3, width=STROKE)
    line(d, [(12, 8), (42, 8), (42, 32)])
    d.polygon([(p(17), p(21)), (p(17), p(33)), (p(26), p(27))], fill=WHITE)


def search(d):
    r = 12
    cx, cy = 20, 20
    d.ellipse([p(cx - r), p(cy - r), p(cx + r), p(cy + r)], outline=WHITE, width=STROKE)
    line(d, [(29, 29), (41, 41)], width=STROKE + S)


def library(d):
    d.polygon([(p(12), p(6)), (p(36), p(6)), (p(36), p(42)), (p(24), p(33)), (p(12), p(42))], outline=WHITE, width=STROKE)
    line(d, [(12, 6), (36, 6)])


def sources(d):
    for i, y in enumerate((10, 24, 38)):
        d.ellipse([p(6) , p(y - 4), p(14), p(y + 4)], fill=WHITE)
        line(d, [(20, y), (42, y)])


def settings(d):
    cx, cy = 24, 24
    teeth = 8
    pts = []
    for i in range(teeth * 2):
        a = math.pi * 2 * i / (teeth * 2)
        r = 19 if i % 2 == 0 else 15
        for da in (-0.17, 0.17):
            pts.append((p(cx + r * math.cos(a + da)), p(cy + r * math.sin(a + da))))
    d.polygon(pts, fill=WHITE)
    r = 6
    d.ellipse([p(cx - r), p(cy - r), p(cx + r), p(cy + r)], fill=(0, 0, 0, 0))


def star(d):
    cx, cy = 24, 25
    pts = []
    for i in range(10):
        a = -math.pi / 2 + math.pi * i / 5
        r = 19 if i % 2 == 0 else 8
        pts.append((p(cx + r * math.cos(a)), p(cy + r * math.sin(a))))
    d.polygon(pts, fill=WHITE)


def lock(d):
    rect(d, 9, 21, 39, 42, 4, fill=WHITE)
    d.arc([p(15), p(6), p(33), p(30)], 180, 360, fill=WHITE, width=STROKE)
    line(d, [(15, 18), (15, 22)])
    line(d, [(33, 18), (33, 22)])


def check(d):
    line(d, [(9, 25), (19, 35), (39, 13)], width=STROKE + S)


def play(d):
    d.polygon([(p(13), p(7)), (p(13), p(41)), (p(40), p(24))], fill=WHITE)


def plus(d):
    line(d, [(24, 8), (24, 40)], width=STROKE + S)
    line(d, [(8, 24), (40, 24)], width=STROKE + S)


def info(d):
    d.ellipse([p(5), p(5), p(43), p(43)], outline=WHITE, width=STROKE)
    line(d, [(24, 22), (24, 34)])
    d.ellipse([p(21.5), p(12.5), p(26.5), p(17.5)], fill=WHITE)


def alert(d):
    d.polygon([(p(24), p(5)), (p(44), p(41)), (p(4), p(41))], outline=WHITE, width=STROKE)
    line(d, [(24, 18), (24, 28)])
    d.ellipse([p(21.5), p(32), p(26.5), p(37)], fill=WHITE)


def refresh(d):
    d.arc([p(8), p(8), p(40), p(40)], 30, 320, fill=WHITE, width=STROKE)
    d.polygon([(p(31), p(4)), (p(43), p(13)), (p(30), p(18))], fill=WHITE)


def trash(d):
    line(d, [(8, 12), (40, 12)])
    line(d, [(19, 7), (29, 7)])
    d.polygon([(p(12), p(16)), (p(36), p(16)), (p(33), p(42)), (p(15), p(42))], outline=WHITE, width=STROKE)


def phone(d):
    rect(d, 13, 4, 35, 44, 5, width=STROKE)
    line(d, [(21, 38), (27, 38)])


def keyboard(d):
    rect(d, 4, 12, 44, 37, 4, width=STROKE)
    for y in (19, 25):
        for x in range(11, 39, 6):
            rect(d, x - 1.5, y - 1.5, x + 1.5, y + 1.5, 0.5, fill=WHITE)
    line(d, [(16, 31), (32, 31)])


def back(d):
    line(d, [(20, 10), (8, 22), (20, 34)])
    d.arc([p(8), p(10), p(42), p(42)], 270, 90, fill=WHITE, width=STROKE)
    line(d, [(8, 22), (25, 22)])


def chevron(d):
    line(d, [(17, 8), (33, 24), (17, 40)], width=STROKE + S)


GLYPHS = {
    "home": home, "live": live, "guide": guide, "movies": movies, "series": series, "search": search,
    "library": library, "sources": sources, "settings": settings, "star": star, "lock": lock,
    "check": check, "play": play, "plus": plus, "info": info, "alert": alert, "refresh": refresh,
    "trash": trash, "phone": phone, "keyboard": keyboard, "back": back, "chevron": chevron,
}


def nine_patch(name, size, radius, ring=0):
    """A white rounded rectangle 9-patch: `size` px square, stretchable across its middle."""
    big = size * S
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if ring:
        d.rounded_rectangle([0, 0, big - 1, big - 1], radius=radius * S, outline=WHITE, width=ring * S)
    else:
        d.rounded_rectangle([0, 0, big - 1, big - 1], radius=radius * S, fill=WHITE)
    small = img.resize((size, size), Image.LANCZOS)
    out = Image.new("RGBA", (size + 2, size + 2), (0, 0, 0, 0))
    out.paste(small, (1, 1))
    mid0, mid1 = radius + 1, size - radius
    if mid1 <= mid0:
        mid0 = mid1 = size // 2 + 1
    for i in range(mid0, mid1 + 1):
        out.putpixel((i, 0), (0, 0, 0, 255))
        out.putpixel((0, i), (0, 0, 0, 255))
    out.save(OUT / f"{name}.9.png")


def spinner():
    size = 64
    big = size * S
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    steps = 40
    for i in range(steps):
        a0 = -90 + i * 270 / steps
        alpha = int(40 + 215 * i / (steps - 1))
        d.arc([S * 4, S * 4, big - S * 4, big - S * 4], a0, a0 + 270 / steps + 1, fill=(255, 255, 255, alpha), width=6 * S)
    img.resize((size, size), Image.LANCZOS).save(OUT / "spinner.png")


def main():
    for name, draw in GLYPHS.items():
        img, d = canvas()
        draw(d)
        save_icon(img, name)
    nine_patch("fill", 40, 12)
    nine_patch("ring", 40, 14, ring=4)
    nine_patch("pill", 48, 23)
    spinner()
    print(f"wrote {len(GLYPHS)} icons, 3 nine-patches and the spinner to {OUT}")


if __name__ == "__main__":
    main()
