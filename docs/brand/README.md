# Brand mark

The Tsrust IPTV mark is a cinema's marquee over its post, lit from the sign down, on a green tile. The two shapes make a T. It goes with the app's look, where every title is billed over its picture, and with the green room the app starts in before a picture gives it a colour (`src/ui/room.ts`). It replaces the amber tuning dial.

The masters live here, not under `crates/iptv-tauri/icons` or `public/`, because they feed both the desktop and the web icons, and nothing in `docs/` ships in either build.

## Files

| File | What it is | Rendered to |
| --- | --- | --- |
| `mark.svg` | The mark on its rounded tile, transparent corners. 1024 px canvas, 64-unit grid. | Every file in `crates/iptv-tauri/icons` (through `tauri icon`), `public/icons/icon-192.png`, `icon-512.png`, `favicon-32.png`, and copied as `public/icons/favicon.svg` |
| `mark-maskable.svg` | Full-bleed and opaque, glyph scaled to 86 % so it stays inside the 80 % safe circle of launcher masks. | `public/icons/icon-maskable-512.png`, `apple-touch-icon.png` (180 px; iOS rounds the corners itself) |
| `mark-mono.svg` | The glyph alone in `currentColor`, cropped square around it. | Not rendered; `BrandMark variant="mono"` draws it |
| `shortcut-*.svg` | The tile with a Lucide glyph (ISC licence) for the manifest shortcuts. | `public/icons/shortcut-*.png` (96 px) |

Two inline copies of `mark.svg` exist so they paint without a request: the boot splash in `index.html` (ids prefixed `boot-`) and `src/ui/BrandMark.tsx`. Update both by hand when the master changes; `src/ui/test/brand.test.tsx` fails when either drifts from `mark.svg`.

## Construction

- The tile is 64 units with a 14-unit corner radius. Its gradient runs from the upper left to the lower right, `#2f9a72` to `#0f5a45` to `#06281f`. A 1-unit white rim fades out from the top edge.
- The sign is white, 48 by 16 units with 5-unit corners. The post is 16 by 16 with its lower corners rounded by 3, 4 units under the sign, and darkens from `#e8f7ef` to `#a6d5bf` as it leaves the light.
- Every edge sits on the 4-unit grid. At 16 px, 4 units make one pixel, so the mark stays sharp at 16 and 32 px without a separate small drawing.

## Use

- The colour mark looks the same in every theme, room and accent. Don't tint it with the colour of the room.
- Use `variant="mono"` on pictures and busy surfaces, and wherever the mark should take the text colour, as beside the name in the top bar.
- The smallest size is 16 px.

## Regenerating the icons

After editing a master, run:

```
node tools/brand-icons.mjs
```

It renders each PNG straight from the vector with Playwright's Chromium (`pnpm exec playwright install chromium`, or `PW_CHANNEL=msedge` to use Edge). It then runs `tauri icon` on a 1024 px render and copies the top-level files of its output into `crates/iptv-tauri/icons`. That set covers `icon.ico` (16 to 256 px), `icon.icns`, the PNG sizes and the Windows Store logos. The Android and iOS folders `tauri icon` also writes are dropped; the bundle targets Windows only. Commit the masters and every regenerated file together.
