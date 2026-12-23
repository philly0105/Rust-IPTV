/**
 * The room: the app's surfaces, lines and quiet text, all worked out from one colour.
 *
 * The interface has no colour scheme of its own. A page takes the colour of the picture it shows
 * (src/shell/ambient.ts samples it), and everything on it is white on that colour. This module is
 * the pure half: from a hue and a chroma it returns every token of tokens.css that depends on them.
 * It fixes the lightness itself, so white text reads the same over a snowfield as over a night
 * street; src/ui/test/contrast.test.ts checks every pair for every hue in all three themes.
 *
 * Colours are set in OKLCH, where a lightness looks the same in every hue, and returned as sRGB
 * hex, so no browser needs oklch() support.
 */

import { oklchHex } from './tint';

/** What a picture lends the room: OKLCH chroma and hue (degrees). */
export interface RoomSeed {
  c: number;
  h: number;
}

/** `dark` and `light` are the same room with the lamps down or up; `oled` is true black. */
export type RoomTheme = 'dark' | 'light' | 'oled';

/** The tokens (without `--color-`) that follow the room. The rest of tokens.css is the same in every room. */
export const ROOM_TOKENS = [
  'bg',
  'surface',
  'surface-2',
  'surface-3',
  'pressed',
  'raised',
  'selected',
  'border',
  'fg-muted',
  'fg-subtle',
  'deep',
  'lift',
  'pale',
  'ink',
  'light',
  'accent',
  'accent-hover',
  'accent-pressed',
  'accent-fg',
  'glass',
  'glass-strong',
  'on-glass-muted',
] as const;
export type RoomToken = (typeof ROOM_TOKENS)[number];
export type RoomColors = Record<RoomToken, string>;

interface ThemeSteps {
  /** The room's own lightness. */
  room: number;
  /** Lightness of menus, dialogs and dark buttons (`deep`), and of raised things (`lift`). */
  deep: number;
  lift: number;
  /** White laid over the room for the two surface steps, the pressed one and the selected one. */
  step2: number;
  step3: number;
  pressed: number;
  selected: number;
  /** White over the room for secondary text, third-level text and the edge of a form control. */
  muted: number;
  subtle: number;
  border: number;
}

/**
 * The light room's veils are thinner and its quiet text whiter: its surfaces start lighter, and
 * the same steps would leave third-level text under 4.5:1 on the topmost one.
 */
const STEPS: Record<RoomTheme, ThemeSteps> = {
  dark: { room: 0.268, deep: 0.173, lift: 0.343, step2: 0.09, step3: 0.16, pressed: 0.22, selected: 0.2, muted: 0.82, subtle: 0.7, border: 0.57 },
  light: { room: 0.362, deep: 0.267, lift: 0.437, step2: 0.07, step3: 0.12, pressed: 0.17, selected: 0.16, muted: 0.88, subtle: 0.8, border: 0.62 },
  oled: { room: 0, deep: 0.15, lift: 0.26, step2: 0.09, step3: 0.16, pressed: 0.22, selected: 0.2, muted: 0.8, subtle: 0.68, border: 0.48 },
};

/** The room before any picture has lent it a colour: a grey with a little pine in it. */
export const DEFAULT_ROOM_SEED: RoomSeed = { c: 0.03, h: 158 };

/** The Settings accents fix the room's hue instead of taking it from the picture; amber follows the picture. */
export const ACCENT_ROOM_SEEDS = {
  teal: { c: 0.1, h: 190 },
  violet: { c: 0.1, h: 300 },
  rose: { c: 0.1, h: 10 },
  lime: { c: 0.1, h: 128 },
  sky: { c: 0.1, h: 235 },
  coral: { c: 0.1, h: 38 },
} as const satisfies Record<string, RoomSeed>;

type Rgb = [number, number, number];

const channels = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const toHex = (rgb: readonly number[]): string => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** White at `alpha` over the opaque `hex`. */
function whiteOver(hex: string, alpha: number): string {
  return toHex(channels(hex).map((v) => 255 * alpha + v * (1 - alpha)));
}

/** `top` at `alpha` over the opaque `under`. */
function mix(top: string, under: string, alpha: number): string {
  const a = channels(top);
  const b = channels(under);
  return toHex(a.map((v, i) => v * alpha + b[i]! * (1 - alpha)));
}

function linear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** An sRGB colour (0..255 each) as OKLCH: lightness 0..1, chroma, hue in degrees. */
export function rgbToOklch(red: number, green: number, blue: number): [l: number, c: number, h: number] {
  const r = linear(red / 255);
  const g = linear(green / 255);
  const b = linear(blue / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

/**
 * OKLCH as hex, giving up chroma, never lightness, when a screen cannot show the colour. Clipping
 * the channels (oklchHex on its own) would brighten or darken it, and with it every contrast here.
 */
function fitHex(l: number, c: number, h: number): string {
  const rgbOf = (chroma: number) => channels(oklchHex(l, chroma, h));
  let chroma = c;
  while (chroma > 0) {
    const [L] = rgbToOklch(...rgbOf(chroma));
    const [, C] = rgbToOklch(...rgbOf(chroma));
    if (Math.abs(L - l) < 0.006 && Math.abs(C - chroma) < 0.008) break;
    chroma = Math.max(0, chroma - 0.004);
  }
  return toHex(rgbOf(chroma));
}

/** Yellow and green go muddy when they are darkened. */
const muddy = (h: number): boolean => h >= 70 && h <= 156;

/**
 * Darkened, yellow turns to mud and grass turns to olive. Those pictures lend the room a neighbour
 * instead: yellow-browns go warmer, to bronze, and grass goes cooler, to a deep pine, both with less
 * colour. Amber, next to them, would end up mustard, so it leans to chestnut. Every other hue stays.
 */
export function flatterSeed({ c, h }: RoomSeed): RoomSeed {
  if (h >= 54 && h < 70) return { h: 48 + (h - 54) * 0.5, c: Math.min(c, 0.105) };
  if (!muddy(h)) return { c, h };
  return h < 104 ? { h: 56 + (h - 70) * 0.3, c: Math.min(c, 0.074) } : { h: 157 + (h - 104) * 0.17, c: Math.min(c, 0.066) };
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** `rgb(r g b / a)` for the two glass fills, which stay see-through. */
function glass(hex: string, alpha: number): string {
  return `rgb(${channels(hex).join(' ')} / ${alpha})`;
}

const cache = new Map<string, RoomColors>();
const CACHE_MAX = 400;

/** Every room-dependent token for a seed in a theme. Pure, and remembered per seed. */
export function roomColors(seed: RoomSeed, theme: RoomTheme): RoomColors {
  const key = `${theme}|${seed.c.toFixed(3)}|${seed.h.toFixed(1)}`;
  const known = cache.get(key);
  if (known) return known;
  const s = STEPS[theme];
  const { h } = seed;
  const oled = theme === 'oled';
  // A grey picture still gives a room with a breath of colour; a neon one is calmed.
  const c = oled ? Math.min(seed.c, 0.02) : clamp(seed.c * 0.72, 0.026, 0.098);
  const room = oled ? '#000000' : fitHex(s.room, c, h);
  const deep = fitHex(s.deep, c * 0.72, h);
  const lift = fitHex(s.lift, c * 0.96, h);
  const pale = fitHex(0.915, Math.min(0.055, 0.016 + seed.c * 0.3), h);
  const ink = fitHex(0.21, Math.min(0.05, c * 0.7), h);
  const out: RoomColors = {
    bg: room,
    surface: oled ? '#000000' : mix(deep, room, 0.62),
    'surface-2': whiteOver(room, s.step2),
    'surface-3': whiteOver(room, s.step3),
    pressed: whiteOver(room, s.pressed),
    raised: lift,
    selected: whiteOver(room, s.selected),
    border: whiteOver(room, s.border),
    'fg-muted': whiteOver(room, s.muted),
    'fg-subtle': whiteOver(room, s.subtle),
    deep,
    lift,
    pale,
    ink,
    light: fitHex(0.62, clamp(seed.c * 1.15, 0.05, 0.17), h),
    accent: pale,
    'accent-hover': '#ffffff',
    'accent-pressed': mix(pale, room, 0.86),
    'accent-fg': ink,
    glass: glass(deep, 0.74),
    'glass-strong': glass(deep, 0.9),
    'on-glass-muted': whiteOver(deep, 0.82),
  };
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, out);
  return out;
}

/**
 * The colour that carries a picture, from its pixels (RGBA, as a canvas gives them): common beats
 * rare, colourful beats grey, and very dark or very light counts for less. Pixels are gathered by
 * hue, 24 bins round the wheel, each lending its neighbours a share, so a sky in two blues is one
 * colour. Null for a picture with no opaque pixel.
 */
export function seedOfPixels(data: ArrayLike<number>): RoomSeed | null {
  const BINS = 24;
  const weight = new Float64Array(BINS);
  const chroma = new Float64Array(BINS);
  const x = new Float64Array(BINS);
  const y = new Float64Array(BINS);
  let seen = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3]! < 128) continue;
    seen++;
    const [L, C, H] = rgbToOklch(data[i]!, data[i + 1]!, data[i + 2]!);
    const shown = L < 0.2 ? 0.35 + L * 2 : L > 0.88 ? 0.5 : 1;
    // Squared: a small bright subject on a large grey wall is what the picture is about.
    const w = (Math.min(C, 0.17) + 0.006) ** 2 * shown;
    const bin = Math.floor((H / 360) * BINS) % BINS;
    const rad = (H * Math.PI) / 180;
    weight[bin]! += w;
    chroma[bin]! += w * C;
    x[bin]! += w * Math.cos(rad);
    y[bin]! += w * Math.sin(rad);
  }
  if (seen === 0) return null;
  const around = (from: Float64Array, i: number) => from[i]! + 0.6 * (from[(i + 1) % BINS]! + from[(i + BINS - 1) % BINS]!);
  let best = 0;
  let bestWeight = -1;
  for (let i = 0; i < BINS; i++) {
    // Grass and foliage fill the edges of many pictures without being what they show.
    const mid = ((i + 0.5) / BINS) * 360;
    const w = around(weight, i) * (muddy(mid) ? 0.72 : 1);
    if (w > bestWeight) {
      best = i;
      bestWeight = w;
    }
  }
  const total = around(weight, best);
  if (total <= 0) return null;
  const h = ((Math.atan2(around(y, best), around(x, best)) * 180) / Math.PI + 360) % 360;
  return flatterSeed({ c: around(chroma, best) / total, h });
}

/** The two tones of a card with no picture (a channel's logo on its own colour): lit at the top, falling off below. */
export function identTones(seed: RoomSeed): readonly [string, string] {
  const c = clamp(seed.c * 0.85, 0.018, 0.12);
  return [fitHex(0.44, c, seed.h), fitHex(0.29, c * 0.85, seed.h)];
}
