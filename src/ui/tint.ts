import type { CSSProperties } from 'react';

/**
 * One tint per name, for every tile that has no artwork: posters, channel monograms, source
 * monograms, Home's channel glow and hero, a detail page's wash. Every one of them calls this, so a
 * title or a channel has the same colour on every page.
 *
 * The stops are set in OKLCH, where lightness is the same for every hue, and converted here to sRGB
 * hex, so no browser needs oklch() support. HSL with a fixed lightness made greens and olives glow
 * and blues and purples sink, and a grid of fallbacks read as blotches.
 */

/** Deterministic hash of a string to 0..359, so fallback tiles differ per title. */
export function hueOf(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h % 360;
}

/** How many hues the tints use, evenly round the wheel: fewer would make neighbours match too often. */
const HUES = 12;

/** The OKLCH hue of a name's tint: one of {@link HUES}, 30 degrees apart. */
export function nameHue(name: string): number {
  return (hueOf(name) % HUES) * (360 / HUES) + 15;
}

const srgb = (v: number) => {
  const c = Math.min(1, Math.max(0, v));
  return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
};

/** OKLCH (lightness 0..1, chroma, hue in degrees) as linear light, red to blue: under 0 or over 1 where a screen cannot show it. */
function oklchLight(l: number, c: number, h: number): [number, number, number] {
  const rad = (h * Math.PI) / 180;
  const a = c * Math.cos(rad);
  const b = c * Math.sin(rad);
  const l3 = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m3 = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s3 = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  ];
}

const hexOf = (light: readonly number[]) => `#${light.map((v) => Math.round(srgb(v) * 255).toString(16).padStart(2, '0')).join('')}`;

/** OKLCH (lightness 0..1, chroma, hue in degrees) as `#rrggbb`, clipped into sRGB. */
export function oklchHex(l: number, c: number, h: number): string {
  return hexOf(oklchLight(l, c, h));
}

/**
 * The same, giving up chroma, never lightness or hue, when a screen cannot show the colour. Clipped,
 * it would turn: the dark brown under a sunset came out blood red.
 */
export function oklchFit(l: number, c: number, h: number): string {
  let chroma = c;
  let light = oklchLight(l, chroma, h);
  while (chroma > 0 && light.some((v) => v < -0.0005 || v > 1.0005)) {
    chroma = Math.max(0, chroma - 0.004);
    light = oklchLight(l, chroma, h);
  }
  return hexOf(light);
}

/** `#rrggbb` at an opacity, as `#rrggbbaa`. */
export function withAlpha(hex: string, alpha: number): string {
  return hex + Math.round(alpha * 255).toString(16).padStart(2, '0');
}

/** The HSL hue of a `#rrggbb` colour, for the few glows still written in hsl() (the Live stage's). */
function hslHueOf(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  const max = Math.max(r, g, b);
  const c = max - Math.min(r, g, b);
  if (c === 0) return 0;
  const h = max === r ? ((g - b) / c) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
  return Math.round((h * 60 + 360) % 360);
}

export interface Tint {
  /** OKLCH hue. */
  hue: number;
  /** The HSL hue of the top stop, for a glow written in hsl(). */
  hslHue: number;
  /**
   * For white initials: a top stop at L 0.43 and a bottom one at L 0.28, a little further round, as a
   * room's own card is lit (identTones in room.ts). Moderate in chroma: with artwork missing, a row of
   * fuller slabs out-shouted the titles and the real artwork beside them.
   */
  dark: readonly [string, string];
  /** Under the two stops, for a large field: L 0.18. */
  deep: string;
}

const tints = new Map<number, Tint>();

/** The tint a name takes. Twelve of them exist, each worked out once. */
export function tintOf(name: string): Tint {
  const hue = nameHue(name);
  let tint = tints.get(hue);
  if (!tint) {
    const second = hue + 25;
    const dark = [oklchHex(0.43, 0.07, hue), oklchHex(0.28, 0.05, second)] as const;
    tint = { hue, hslHue: hslHueOf(dark[0]), dark, deep: oklchHex(0.18, 0.035, second) };
    tints.set(hue, tint);
  }
  return tint;
}

/** A name's tint as a two-stop gradient. */
export function tintFill(name: string): string {
  const [a, b] = tintOf(name).dark;
  return `linear-gradient(160deg, ${a}, ${b})`;
}

/** The custom property {@link TINT} reads: the name's gradient. */
export function tintVars(name: string): CSSProperties {
  return { '--tint-dark': tintFill(name) } as CSSProperties;
}

/**
 * A tile in the name's tint ({@link tintVars} on the same element) with its initials in white at
 * 80 %, bright enough to read and quiet enough for a fallback. The same in every theme: the light
 * one is a brighter room with white text, not a pale page.
 */
export const TINT = '[background-image:var(--tint-dark)] text-white/80';
