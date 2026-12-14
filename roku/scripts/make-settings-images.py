"""Draws the Settings screen's shapes into app/images/settings: a round dot (toggle knob, accent
swatch) and the toggle track, white on transparent and tinted with blendColor. They are plain
PNGs, not 9-patches, because they are smaller than the pill 9-patch's corners.

    python scripts/make-settings-images.py      (needs Pillow; run from anywhere)
"""

from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "app" / "images" / "settings"
S = 4  # supersampling factor
WHITE = (255, 255, 255, 255)


def shape(name, w, h):
    img = Image.new("RGBA", (w * S, h * S), (0, 0, 0, 0))
    ImageDraw.Draw(img).rounded_rectangle([0, 0, w * S - 1, h * S - 1], radius=h * S // 2, fill=WHITE)
    OUT.mkdir(parents=True, exist_ok=True)
    img.resize((w, h), Image.LANCZOS).save(OUT / f"{name}.png")


shape("dot", 64, 64)
shape("track", 76, 40)
