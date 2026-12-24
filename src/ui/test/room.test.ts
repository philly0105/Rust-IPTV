/**
 * The room (src/ui/room.ts): what a picture's pixels lend it, which colours are talked out of being
 * mud, and that the first paint (tokens.css, globals.css, theme-boot.js, index.html) is the same
 * function's answer for its default seed. contrast.test.ts holds every room to WCAG.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ACCENTS } from '@/api/types';

import { ACCENT_ROOM_SEEDS, DEFAULT_ROOM_SEED, ROOM_TOKENS, flatterSeed, identTones, rgbToOklch, roomColors, seedOfPixels, type RoomTheme } from '../room';
import { oklchFit, oklchHex } from '../tint';

const root = join(__dirname, '..', '..', '..');
const read = (...path: string[]) => readFileSync(join(root, ...path), 'utf8');
const tokensCss = read('src', 'styles', 'tokens.css');

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const lch = (hex: string) => rgbToOklch(...rgb(hex));
/** Degrees between two hues. */
const apart = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/** RGBA pixels: each colour as many times as its count. */
function pixels(...parts: [hex: string, count: number, alpha?: number][]): number[] {
  return parts.flatMap(([hex, count, alpha = 255]) => Array.from({ length: count }, () => [...rgb(hex), alpha]).flat());
}

function declared(css: string, selector: RegExp): Record<string, string> {
  const body = selector.exec(css)?.[1];
  expect(body, String(selector)).toBeDefined();
  return Object.fromEntries([...body!.matchAll(/--color-([\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

const BLOCK: Record<RoomTheme, RegExp> = {
  dark: /:root,\s*:root\[data-theme='dark'\]\s*\{([^}]*)\}/,
  light: /:root\[data-theme='light'\]\s*\{([^}]*)\}/,
  oled: /:root\[data-oled\]:not\(\[data-theme='light'\]\)\s*\{([^}]*)\}/,
};

describe('the first paint is the default room', () => {
  it.each(Object.keys(BLOCK) as RoomTheme[])('tokens.css, %s: every room token has roomColors’ value', (theme) => {
    const css = declared(tokensCss, BLOCK[theme]);
    const room = roomColors(DEFAULT_ROOM_SEED, theme);
    for (const token of ROOM_TOKENS) expect(css[token], `--color-${token}`).toBe(room[token]);
  });

  it('the Tailwind defaults, the boot script and the theme-color metas say the same', () => {
    const [dark, light, oled] = (['dark', 'light', 'oled'] as const).map((t) => roomColors(DEFAULT_ROOM_SEED, t));
    const theme = declared(read('src', 'styles', 'globals.css'), /@theme \{([\s\S]*?)--font-sans/);
    for (const token of ROOM_TOKENS) expect(theme[token], `@theme --color-${token}`).toBe(dark![token]);
    expect(read('public', 'theme-boot.js')).toContain(`{ dark: '${dark!.bg}', light: '${light!.bg}', oled: '${oled!.bg}' }`);
    const metas = [...read('index.html').matchAll(/<meta name="theme-color"[^>]*content="(#[0-9a-f]{6})"/g)].map((m) => m[1]);
    expect(metas.length).toBeGreaterThan(0);
    for (const color of metas) expect([dark!.bg, light!.bg]).toContain(color);
  });
});

describe('roomColors', () => {
  it('fixes the lightness itself: every hue gives a page as light as the next', () => {
    for (const theme of ['dark', 'light'] as const) {
      const pages = Array.from({ length: 36 }, (_, i) => lch(roomColors({ c: 0.12, h: i * 10 }, theme).bg)[0]);
      expect(Math.max(...pages) - Math.min(...pages), theme).toBeLessThan(0.02);
    }
  });

  it('keeps the picture’s hue, on the page and in what lies on it', () => {
    for (const h of [15, 44, 160, 200, 250, 300, 345]) {
      const room = roomColors({ c: 0.14, h }, 'dark');
      for (const token of ['bg', 'deep', 'lift', 'pale'] as const) expect(apart(lch(room[token])[2], h), `${token} at ${h}`).toBeLessThan(6);
    }
  });

  it('calms a neon picture, and gives a grey one a breath of colour', () => {
    expect(lch(roomColors({ c: 0.3, h: 300 }, 'dark').bg)[1]).toBeLessThan(0.105);
    expect(lch(roomColors({ c: 0, h: 250 }, 'dark').bg)[1]).toBeGreaterThan(0.015);
  });

  it('the light theme is the same room, brighter; OLED black has a black page and keeps the hue in its buttons', () => {
    const seed = { c: 0.1, h: 250 };
    const [dark, light, oled] = (['dark', 'light', 'oled'] as const).map((t) => roomColors(seed, t));
    expect(lch(light!.bg)[0]).toBeGreaterThan(lch(dark!.bg)[0] + 0.06);
    expect(apart(lch(light!.bg)[2], lch(dark!.bg)[2])).toBeLessThan(8);
    expect(oled!.bg).toBe('#000000');
    expect(oled!.pale).toBe(dark!.pale);
  });

  it('answers the same object for the same room, so a repaint costs nothing', () => {
    expect(roomColors({ c: 0.1, h: 100 }, 'dark')).toBe(roomColors({ c: 0.1, h: 100 }, 'dark'));
  });

  it('every accent but amber has a room of its own', () => {
    expect(Object.keys(ACCENT_ROOM_SEEDS).sort()).toEqual(ACCENTS.filter((a) => a !== 'amber').sort());
    expect(new Set(Object.values(ACCENT_ROOM_SEEDS).map((s) => roomColors(s, 'dark').bg)).size).toBe(ACCENTS.length - 1);
  });
});

describe('oklchFit', () => {
  it('gives up colour, never lightness or hue, for what a screen cannot show', () => {
    // The dark brown under a sunset: clipped, its hue turned to blood red.
    const [l, c, h] = lch(oklchFit(0.268, 0.098, 44));
    expect(l).toBeCloseTo(0.268, 2);
    expect(apart(h, 44)).toBeLessThan(3);
    expect(c).toBeLessThan(0.098);
    expect(apart(lch(oklchHex(0.268, 0.098, 44))[2], 44)).toBeGreaterThan(apart(h, 44));
  });

  it('leaves a colour a screen can show alone', () => {
    expect(oklchFit(0.6, 0.05, 200)).toBe(oklchHex(0.6, 0.05, 200));
  });
});

describe('flatterSeed', () => {
  it('leans yellow to bronze, grass to pine, and leaves the rest alone', () => {
    expect(flatterSeed({ c: 0.15, h: 90 })).toMatchObject({ c: 0.074 });
    expect(flatterSeed({ c: 0.15, h: 90 }).h).toBeLessThan(70);
    expect(flatterSeed({ c: 0.15, h: 130 }).h).toBeGreaterThan(156);
    for (const h of [0, 40, 180, 260, 330]) expect(flatterSeed({ c: 0.15, h })).toEqual({ c: 0.15, h });
  });

  it('changes smoothly round the wheel, but between yellow and grass, where the neighbour changes', () => {
    let last = flatterSeed({ c: 0.1, h: 0 }).h;
    for (let h = 1; h < 360; h++) {
      const next = flatterSeed({ c: 0.1, h }).h;
      if (h !== 104) expect(apart(next, last), `at ${h}`).toBeLessThan(10);
      last = next;
    }
  });
});

describe('seedOfPixels', () => {
  it('finds the hue a picture is about', () => {
    const blue = seedOfPixels(pixels(['#1a4f9c', 300], ['#2b6cc4', 200]))!;
    expect(apart(blue.h, lch('#1a4f9c')[2])).toBeLessThan(8);
    expect(blue.c).toBeGreaterThan(0.08);
  });

  it('a small bright subject wins over a large grey wall, but not one stray pixel', () => {
    const wall: [string, number] = ['#8a8d90', 500];
    expect(apart(seedOfPixels(pixels(wall, ['#d62828', 60]))!.h, lch('#d62828')[2])).toBeLessThan(10);
    const sky = seedOfPixels(pixels(['#3f7fd0', 570], ['#d62828', 6]))!;
    expect(apart(sky.h, lch('#3f7fd0')[2])).toBeLessThan(10);
  });

  it('two blues on either side of a bin are one colour', () => {
    const both = seedOfPixels(pixels(['#2f6fd0', 100], ['#3a86c8', 100], ['#c06030', 110]))!;
    expect(apart(both.h, 255)).toBeLessThan(25);
  });

  it('ignores what is see-through, and has nothing to say about an empty picture', () => {
    expect(seedOfPixels([])).toBeNull();
    expect(seedOfPixels(pixels(['#ff0000', 50, 0]))).toBeNull();
    expect(apart(seedOfPixels(pixels(['#ff0000', 400, 20], ['#1a4f9c', 40]))!.h, lch('#1a4f9c')[2])).toBeLessThan(8);
  });

  it('answers for black, white and grey pictures too', () => {
    for (const hex of ['#000000', '#ffffff', '#777777']) {
      const seed = seedOfPixels(pixels([hex, 100]))!;
      expect(Number.isFinite(seed.h) && Number.isFinite(seed.c), hex).toBe(true);
      expect(seed.c, hex).toBeLessThan(0.02);
    }
  });
});

describe('identTones', () => {
  it('lights a channel’s card from the top, in the logo’s hue', () => {
    const [top, foot] = identTones({ c: 0.15, h: 25 });
    expect(lch(top)[0]).toBeGreaterThan(lch(foot)[0] + 0.1);
    expect(apart(lch(top)[2], 25)).toBeLessThan(6);
  });
});
