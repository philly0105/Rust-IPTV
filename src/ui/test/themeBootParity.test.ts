/**
 * public/theme-boot.js paints the first frame before the app loads, so it repeats in plain script
 * what src/shell/theme.tsx and src/api/types.ts define: the storage keys, the accent list, the UI
 * scale range and the big-screen size and factor. If they drift, a cold start paints the wrong
 * theme, accent or size and the page jumps when theme.tsx takes over. Each test writes or applies
 * through theme.tsx and reads the result back through the boot script.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACCENTS, UI_SCALE_MAX, UI_SCALE_MIN } from '@/api/types';
import {
  APPEARANCE_STORAGE_KEY,
  BIG_SCREEN,
  DEFAULT_APPEARANCE,
  applyAppearanceToDocument,
  useAppearanceStore,
  useThemeStore,
  type Appearance,
} from '@/shell/theme';

const BOOT = readFileSync(join(__dirname, '..', '..', '..', 'public', 'theme-boot.js'), 'utf8');
const html = document.documentElement;

function resetDocument() {
  for (const a of ['data-theme', 'data-oled', 'data-accent', 'data-density', 'data-theme-switching']) html.removeAttribute(a);
  html.style.removeProperty('--ui-scale');
}

function boot({ prefersLight = false }: { prefersLight?: boolean } = {}) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('light') ? prefersLight : false, media: q }));
  resetDocument();
  new Function(BOOT)();
}

/** --ui-scale as the boot script leaves it; it skips the property when the scale is 1. */
const bootScale = () => html.style.getPropertyValue('--ui-scale') || '1';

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
  document.head.innerHTML = '<meta name="theme-color" content="#0c1320" />';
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
    const cases: [number, string][] = [
      [UI_SCALE_MIN - 0.5, String(UI_SCALE_MIN)],
      [UI_SCALE_MIN, String(UI_SCALE_MIN)],
      [(UI_SCALE_MIN + UI_SCALE_MAX) / 2, String((UI_SCALE_MIN + UI_SCALE_MAX) / 2)],
      [UI_SCALE_MAX, String(UI_SCALE_MAX)],
      [UI_SCALE_MAX + 1, String(UI_SCALE_MAX)],
    ];
    for (const [uiScale, expected] of cases) {
      localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({ uiScale }));
      boot();
      expect(bootScale(), `uiScale ${uiScale}`).toBe(expected);
      expect(themeScale({ uiScale }), `uiScale ${uiScale}`).toBe(expected);
    }
  });

  it('grows by the big-screen factor from the same window size as theme.tsx', () => {
    const sizes: [number, number][] = [
      [BIG_SCREEN.width, BIG_SCREEN.height],
      [BIG_SCREEN.width - 1, BIG_SCREEN.height],
      [BIG_SCREEN.width, BIG_SCREEN.height - 1],
    ];
    for (const [width, height] of sizes) {
      setWindow(width, height);
      for (const uiScale of [1, UI_SCALE_MAX]) {
        localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({ uiScale }));
        boot();
        expect(bootScale(), `${width}x${height} at ${uiScale}`).toBe(themeScale({ uiScale }));
      }
    }
    setWindow(BIG_SCREEN.width, BIG_SCREEN.height);
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({ uiScale: 1 }));
    boot();
    expect(bootScale()).toBe(String(BIG_SCREEN.factor));
  });
});
