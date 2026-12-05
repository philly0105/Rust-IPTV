# Appearance

## First paint

- `public/theme-boot.js` runs before the app's module script and keeps its own copies of values from `src/shell/theme.tsx` and `src/api/types.ts`: the storage keys (`tsrust.theme`, `tsrust.appearance`), the accent names (`ACCENTS`), the scale range (`UI_SCALE_MIN`, `UI_SCALE_MAX`) and `BIG_SCREEN`. A change to any of them has to be made in `theme-boot.js` too.

## Desktop title bar

- `crates/iptv-tauri/capabilities/default.json` must keep `core:window:allow-set-theme`. `syncWindowTheme` needs it for the native title bar to follow the theme, and a refusal fails silently, leaving the bar in the OS colours.

## Light theme

- Filled accent controls on a panel (the on switch, a checked checkbox, the slider thumb) take an `accent-mark` outline so they keep 3:1 contrast on white.

## UI scale

- A Lucide icon sized with `size={n}` follows the UI scale only if `src/styles/globals.css` has an `svg.lucide[width='n']` rule. Add one when you use a new size; without it the icon stays n px at every scale.
- Layouts measured in JS (virtualised rows, fixed card widths, skeleton grids) take their px from `useScaledPx` or `useRowHeight` in `@/ui`, because a raw px literal follows neither the UI scale nor compact density.

## Artwork

- A progress bar on a picture (artwork, a thumbnail, the hero) uses `tone="glass"` for the user's own progress and `tone="glass-quiet"` for a programme on air, never a theme tone: the theme accent is deep in the light theme and sinks on a picture.
