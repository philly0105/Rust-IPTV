"""Draws the gradient scrims of the movie and series detail pages into app/images/vod (owner: vod).

    python scripts/make-vod-images.py      (standard library only; run from anywhere)

Both are the page background colour (#0C1320) with a varying alpha, drawn small and stretched by
a Poster (loadDisplayMode scaleToFill) over the backdrop:
  scrim-left.png    opaque on the left third, where the text sits, fading towards the right
  scrim-bottom.png  clear at the top, opaque at the bottom
Re-run after changing a ramp and commit the PNGs: the build only packs what is in app/images.
"""

import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "app" / "images" / "vod"
BG = (0x0C, 0x13, 0x20)


def smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def png(path, width, height, alpha_at):
    """Writes an RGBA PNG whose alpha is alpha_at(x, y) (0..255) over the background colour."""
    rows = bytearray()
    for y in range(height):
        rows.append(0)  # filter: none
        for x in range(width):
            rows.extend((*BG, alpha_at(x, y)))

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b"")
    path.write_bytes(data)


def left_alpha(x, _y, width=512):
    t = x / (width - 1)
    if t < 0.32:
        return 248
    return round(248 - (248 - 64) * smoothstep((t - 0.32) / 0.68))


def bottom_alpha(_x, y, height=512):
    t = y / (height - 1)
    return round(255 * smoothstep((t - 0.3) / 0.7))


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    png(OUT / "scrim-left.png", 512, 4, left_alpha)
    png(OUT / "scrim-bottom.png", 4, 512, bottom_alpha)


if __name__ == "__main__":
    main()
