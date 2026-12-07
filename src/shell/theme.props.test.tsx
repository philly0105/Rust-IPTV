import { cleanup, render, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

const win = vi.hoisted(() => ({ setTheme: vi.fn(async (_theme: 'light' | 'dark' | null) => undefined) }));
vi.mock('@/api/transport', async (orig) => ({ ...(await orig<typeof import('@/api/transport')>()), isDesktop: true }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ setTheme: win.setTheme }) }));

const { ThemeSync, resetWindowThemeForTests, useThemeStore } = await import('./theme');

// Each change waits for the window module's dynamic import.
vi.setConfig({ testTimeout: 60_000 });

type Theme = 'system' | 'light' | 'dark';

const realMatchMedia = window.matchMedia;
afterEach(() => {
  cleanup();
  window.matchMedia = realMatchMedia;
});

describe('ThemeSync props (01fef3a5: in the desktop app System pinned the window to the theme it resolved to)', () => {
  it('for any run of theme choices, the window is last asked for null under System and for the theme itself under Light or Dark', async () => {
    const run = async (osDark: boolean, themes: Theme[]) => {
      cleanup();
      resetWindowThemeForTests();
      win.setTheme.mockClear();
      window.matchMedia = ((query: string) => ({
        matches: query === '(prefers-color-scheme: dark)' ? osDark : query === '(prefers-color-scheme: light)' ? !osDark : false,
        media: query,
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        dispatchEvent: () => false,
      })) as unknown as typeof window.matchMedia;
      // The store starts on the first choice: two window calls in one tick (the store's default,
      // then settings) lose the second one under vitest, which is not what this test is about.
      useThemeStore.setState({ theme: themes[0]! });
      const view = render(<ThemeSync settingsTheme={themes[0]} />);
      for (const theme of themes) {
        view.rerender(<ThemeSync settingsTheme={theme} />);
        expect(useThemeStore.getState().theme).toBe(theme);
        await waitFor(() => expect(win.setTheme).toHaveBeenLastCalledWith(theme === 'system' ? null : theme));
      }
    };
    // The concrete case: Light, then back to System on a dark OS; the window stayed light.
    await run(true, ['light', 'system']);
    await fc.assert(fc.asyncProperty(fc.boolean(), fc.array(fc.constantFrom<Theme>('system', 'light', 'dark'), { minLength: 1, maxLength: 5 }), run), { numRuns: 25 });
  });
});
