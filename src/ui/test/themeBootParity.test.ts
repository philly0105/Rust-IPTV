/**
 * public/theme-boot.js paints the first frame before the app loads, so it repeats the storage keys,
 * accent list, UI scale range and window sizes of src/shell/theme.tsx and src/api/types.ts, and
 * reads the room src/shell/ambient.ts leaves behind. If they drift, a cold start paints the wrong
 * theme, accent, room or size and the page jumps when theme.tsx takes over.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACCENTS, UI_SCALE_MAX, UI_SCALE_MIN } from '@/api/types';
import { ROOM_STORAGE_KEY, resetRoomForTests } from '@/shell/ambient';
import {
  APPEARANCE_STORAGE_KEY,
  BIG_SCREEN,
  DEFAULT_APPEARANCE,
  applyAppearanceToDocument,
  useAppearanceStore,
  useThemeStore,
  viewportScaleFactor,
  type Appearance,
} from '@/shell/theme';
import { ROOM_TOKENS, roomColors } from '@/ui/room';

const BOOT = readFileSync(join(__dirname, '..', '..', '..', 'public', 'theme-boot.js'), 'utf8');
const html = document.documentElement;

function resetDocument() {
  for (const a of ['data-theme', 'data-oled', 'data-accent', 'data-density', 'data-theme-switching', 'style']) html.removeAttribute(a);
}

function boot({ prefersLight = false }: { prefersLight?: boolean } = {}) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('light') ? prefersLight : false, media: q }));
  resetDocument();
  new Function(BOOT)();
}

/** --ui-scale as the boot script leaves it. */
const bootScale = () => html.style.getPropertyValue('--ui-scale');

/** --ui-scale as theme.tsx applies it for a raw (possibly out-of-range) mirror. */
function themeScale(raw: Record<string, unknown>): string {
  resetDocument();
  applyAppearanceToDocument(raw as unknown as Appearance, 'dark');
  return html.style.getPropertyValue('--ui-scale');
}

function setWindow(width: number, height: number) {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width);
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(height);
}

beforeEach(() => {
  localStorage.clear();
  document.head.innerHTML = '<meta name="theme-color" content="#1b2a21" />';
  setWindow(1280, 800);
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetDocument();
});

describe('theme-boot.js matches theme.tsx', () => {
  it('reads the theme from the key theme.tsx saves it under', () => {
    for (const theme of ['light', 'dark'] as const) {
      localStorage.clear();
      useThemeStore.getState().set(theme);
      // The OS asks for the other one, so only the saved choice can produce `theme`.
      boot({ prefersLight: theme === 'dark' });
      expect(html.dataset['theme']).toBe(theme);
    }
  });

  it('reads the appearance mirror theme.tsx writes, and accepts exactly the accents in api/types', () => {
    // The accent list the boot script tests against, read from its source: no extra accent either.
    const list = /\/\^\(([a-z|]+)\)\$\/\.test\(a\.accent\)/.exec(BOOT)?.[1];
    expect(list, 'the accent test in theme-boot.js').toBeDefined();
    expect(list!.split('|').sort()).toEqual([...ACCENTS].sort());

    for (const accent of ACCENTS) {
      localStorage.clear();
      const next: Appearance = { ...DEFAULT_APPEARANCE, accent };
      // The store skips a write that changes nothing; start it from something else.
      useAppearanceStore.setState({ appearance: { ...next, oledBlack: !next.oledBlack } });
      useAppearanceStore.getState().set(next);
      expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).not.toBeNull();
      boot();
      expect(html.dataset['accent']).toBe(accent);
    }
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({ accent: 'magenta' }));
    boot();
    expect(html.dataset['accent']).toBeUndefined();
  });

  it('clamps the UI scale to the api/types range, as theme.tsx does', () => {
    const inThisWindow = (scale: number) => String(Math.round(scale * viewportScaleFactor() * 10000) / 10000);
    const cases: [number, string][] = [
      [UI_SCALE_MIN - 0.5, inThisWindow(UI_SCALE_MIN)],
      [UI_SCALE_MAX + 1, inThisWindow(UI_SCALE_MAX)],
    ];
    for (const [uiScale, expected] of cases) {
      localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({ uiScale }));
      boot();
      expect(bootScale(), `uiScale ${uiScale}`).toBe(expected);
      expect(themeScale({ uiScale }), `uiScale ${uiScale}`).toBe(expected);
    }
  });

  it('sizes one rem as theme.tsx does, in every window', () => {
    const sizes: [number, number][] = [
      [390, 844],
      [BIG_SCREEN.width, BIG_SCREEN.height],
      [BIG_SCREEN.width - 1, BIG_SCREEN.height],
      [BIG_SCREEN.width, BIG_SCREEN.height - 1],
    ];
    for (let width = 1400; width <= 2700; width += 13) sizes.push([width, 1000]);
    for (const [width, height] of sizes) {
      setWindow(width, height);
      for (const uiScale of [1, 1.1, UI_SCALE_MAX]) {
        localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({ uiScale }));
        boot();
        expect(bootScale(), `${width}x${height} at ${uiScale}`).toBe(themeScale({ uiScale }));
      }
    }
  });

  it('paints the room ambient.ts left behind, and only in the theme it was worked out for', () => {
    const seed = { c: 0.1, h: 44 };
    for (const theme of ['dark', 'light', 'oled'] as const) {
      const tokens = roomColors(seed, theme);
      localStorage.setItem(ROOM_STORAGE_KEY, JSON.stringify({ theme, seed, tokens }));
      for (const now of ['dark', 'light', 'oled'] as const) {
        localStorage.setItem('tsrust.theme', now === 'light' ? 'light' : 'dark');
        localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({ oledBlack: now === 'oled' }));
        boot();
        for (const token of ROOM_TOKENS) expect(html.style.getPropertyValue(`--color-${token}`), `${theme} room, ${now} theme: ${token}`).toBe(now === theme ? tokens[token] : '');
      }
    }
    resetRoomForTests();
  });
});
