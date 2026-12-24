/**
 * Appearance (contract C1): the html attributes and --ui-scale that theme.tsx
 * applies, the localStorage mirror, the scale state components read, the
 * Look settings section, and its previews taking their colours from the rooms.
 */

import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';
import { ACCENTS, DEFAULT_SETTINGS, type Settings } from '@/api/types';

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: async () => {
    throw new Error('no rpc in this test');
  },
  rpcRaw: async () => {
    throw new Error('no rpc in this test');
  },
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({
  onAppEvent: () => () => undefined,
  onAnyAppEvent: () => () => undefined,
  onConnectionState: () => () => undefined,
}));

const theme = await import('@/shell/theme');
const { useScaleStore, scalePx } = await import('@/ui/scale');
const { queryClient } = await import('@/api/query');
const { ACCENT_ROOM_SEEDS } = await import('@/ui/room');
const { AppearanceSection } = await import('@/features/settings/sections/AppearanceSection');

const {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE,
  ThemeSync,
  applyAppearanceToDocument,
  clampUiScale,
  effectiveAppearance,
  previewAppearance,
  sanitizeAppearance,
  useAppearanceStore,
  useThemeStore,
  viewportScaleFactor,
} = theme;

const html = document.documentElement;
const tokensCss = readFileSync(join(__dirname, '..', '..', 'styles', 'tokens.css'), 'utf8');

/** --ui-scale for a user's scale: times the window's own share (viewportScaleFactor). */
const inThisWindow = (uiScale: number) => String(Math.round(uiScale * viewportScaleFactor() * 10000) / 10000);

function setWindow(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
}

function resetDocument() {
  for (const k of ['accent', 'oled', 'density', 'theme', 'themeSwitching']) delete html.dataset[k];
  html.style.removeProperty('--ui-scale');
}

beforeEach(() => {
  localStorage.clear();
  resetDocument();
  useAppearanceStore.setState({ appearance: DEFAULT_APPEARANCE, preview: null });
  useThemeStore.setState({ theme: 'dark' });
});
afterEach(cleanup);

describe('applyAppearanceToDocument (C1)', () => {
  it('sets data-accent, data-oled, data-density and --ui-scale, and hands the scale to components', () => {
    applyAppearanceToDocument({ accent: 'teal', oledBlack: true, density: 'compact', uiScale: 1.1 }, 'dark');
    expect(html.dataset['accent']).toBe('teal');
    expect(html.dataset['oled']).toBe('');
    expect(html.dataset['density']).toBe('compact');
    expect(html.style.getPropertyValue('--ui-scale')).toBe(inThisWindow(1.1));
    expect(useScaleStore.getState()).toMatchObject({ uiScale: Number(inThisWindow(1.1)), density: 'compact' });
  });

  it('OLED black applies only while the dark theme is in effect', () => {
    applyAppearanceToDocument({ accent: 'amber', oledBlack: true, density: 'comfortable', uiScale: 1 }, 'light');
    expect('oled' in html.dataset).toBe(false);
    applyAppearanceToDocument({ accent: 'amber', oledBlack: true, density: 'comfortable', uiScale: 1 }, 'dark');
    expect('oled' in html.dataset).toBe(true);
    applyAppearanceToDocument({ accent: 'amber', oledBlack: false, density: 'comfortable', uiScale: 1 }, 'dark');
    expect('oled' in html.dataset).toBe(false);
  });

  it('cleans up unusable values instead of writing them', () => {
    applyAppearanceToDocument({ accent: 'neon', oledBlack: false, density: 'tiny', uiScale: 3 } as never, 'dark');
    expect(html.dataset['accent']).toBe('amber');
    expect(html.dataset['density']).toBe('comfortable');
    expect(html.style.getPropertyValue('--ui-scale')).toBe(inThisWindow(1.25));
  });

  it('one rem grows with the window: 16 px up to 1440 wide, 21 at 2560, 24 on a 4K screen at 100 %', () => {
    const [w, h] = [window.innerWidth, window.innerHeight];
    // globals.css: the root is 15 px times --ui-scale.
    const rem = () => Number(html.style.getPropertyValue('--ui-scale')) * 15;
    try {
      for (const [width, height, px] of [
        [390, 844, 16],
        [1280, 800, 16],
        [1440, 900, 16],
        [1920, 1080, 18.25],
        [2560, 1440, 21],
        // An ultrawide sits as close as any desk monitor.
        [3440, 1440, 21],
        [3840, 2160, 24],
      ] as const) {
        setWindow(width, height);
        applyAppearanceToDocument(DEFAULT_APPEARANCE, 'dark');
        expect(rem(), `${width}x${height}`).toBeCloseTo(px, 2);
      }
      applyAppearanceToDocument({ ...DEFAULT_APPEARANCE, uiScale: 1.1 }, 'dark');
      expect(rem()).toBeCloseTo(24 * 1.1, 2);
      expect(useScaleStore.getState().uiScale).toBe(1.76);
      // The saved setting is the user's own scale, not the enlarged one.
      expect(useAppearanceStore.getState().appearance.uiScale).toBe(1);
    } finally {
      setWindow(w, h);
    }
  });

  it("a streaming service's look keeps the size it is drawn for on a phone, and the user's own scale", () => {
    const [w, h] = [window.innerWidth, window.innerHeight];
    const rem = () => Number(html.style.getPropertyValue('--ui-scale')) * 15;
    html.dataset['service'] = 'disney-plus';
    try {
      for (const [width, height, px] of [
        [360, 740, 15],
        [430, 932, 15],
        // The same phone turned sideways, and a desktop window, have the width.
        [844, 390, 16],
        [1280, 800, 16],
      ] as const) {
        setWindow(width, height);
        applyAppearanceToDocument(DEFAULT_APPEARANCE, 'dark');
        expect(rem(), `${width}x${height}`).toBeCloseTo(px, 2);
      }
      setWindow(390, 844);
      applyAppearanceToDocument({ ...DEFAULT_APPEARANCE, uiScale: 1.2 }, 'dark');
      expect(rem()).toBeCloseTo(18, 2);
    } finally {
      delete html.dataset['service'];
      setWindow(w, h);
    }
  });

  it('a window dragged wider grows in quarter-pixel steps, not on every pixel', () => {
    const [w, h] = [window.innerWidth, window.innerHeight];
    try {
      const sizes = new Set<number>();
      for (let width = 1440; width <= 2560; width++) {
        setWindow(width, 900);
        sizes.add(viewportScaleFactor() * 15);
      }
      expect([...sizes]).toEqual(Array.from({ length: 21 }, (_, i) => 16 + i / 4));
    } finally {
      setWindow(w, h);
    }
  });

  it('an accent change swaps every colour in one frame', async () => {
    applyAppearanceToDocument({ ...DEFAULT_APPEARANCE, accent: 'amber' }, 'dark');
    await waitFor(() => expect(html.dataset['themeSwitching']).toBeUndefined());
    applyAppearanceToDocument({ ...DEFAULT_APPEARANCE, accent: 'violet' }, 'dark');
    expect(html.dataset['themeSwitching']).toBe('true');
    await waitFor(() => expect(html.dataset['themeSwitching']).toBeUndefined());
  });
});

describe('appearance values', () => {
  it('clampUiScale keeps 90 to 125 % and rounds to the core precision', () => {
    expect(clampUiScale(0.5)).toBe(0.9);
    expect(clampUiScale(2)).toBe(1.25);
    expect(clampUiScale(1.123456)).toBe(1.1235);
    expect(clampUiScale(Number.NaN)).toBe(1);
    expect(clampUiScale('1.1')).toBe(1);
  });

  it('sanitizeAppearance keeps known values and defaults the rest', () => {
    expect(sanitizeAppearance({ accent: 'lime', oledBlack: true, density: 'compact', uiScale: 0.95 })).toEqual({
      accent: 'lime',
      oledBlack: true,
      density: 'compact',
      uiScale: 0.95,
    });
    expect(sanitizeAppearance({ accent: 'LIME', oledBlack: 'yes', density: null })).toEqual(DEFAULT_APPEARANCE);
    expect(sanitizeAppearance('garbage')).toEqual(DEFAULT_APPEARANCE);
  });

  it('the saved appearance is mirrored to localStorage for the next cold start', () => {
    useAppearanceStore.getState().set({ accent: 'sky', oledBlack: true, density: 'compact', uiScale: 1.2 });
    expect(JSON.parse(localStorage.getItem(APPEARANCE_STORAGE_KEY)!)).toEqual({ accent: 'sky', oledBlack: true, density: 'compact', uiScale: 1.2 });
  });

  it('a preview lies over the saved appearance without saving it', () => {
    useAppearanceStore.getState().set({ ...DEFAULT_APPEARANCE, accent: 'rose' });
    previewAppearance({ uiScale: 1.15 });
    expect(effectiveAppearance(useAppearanceStore.getState())).toEqual({ ...DEFAULT_APPEARANCE, accent: 'rose', uiScale: 1.15 });
    expect(JSON.parse(localStorage.getItem(APPEARANCE_STORAGE_KEY)!).uiScale).toBe(1);
    previewAppearance(null);
    expect(effectiveAppearance(useAppearanceStore.getState()).uiScale).toBe(1);
  });

  it('scalePx follows the UI scale, and the density only for spacing lengths', () => {
    expect(scalePx(200, 1.1, 'comfortable')).toBe(220);
    expect(scalePx(200, 1, 'compact')).toBe(200);
    expect(scalePx(200, 1, 'compact', true)).toBe(175);
    expect(scalePx(200, 1.25, 'compact', true)).toBe(219);
  });
});

describe('ThemeSync', () => {
  it('applies the settings appearance and follows the theme in effect', () => {
    const view = render(<ThemeSync settingsTheme="dark" appearance={{ accent: 'rose', oledBlack: true, density: 'compact', uiScale: 1.15 }} />);
    expect(html.dataset['theme']).toBe('dark');
    expect(html.dataset['accent']).toBe('rose');
    expect('oled' in html.dataset).toBe(true);
    expect(html.dataset['density']).toBe('compact');
    expect(html.style.getPropertyValue('--ui-scale')).toBe(inThisWindow(1.15));

    view.rerender(<ThemeSync settingsTheme="light" appearance={{ accent: 'rose', oledBlack: true, density: 'compact', uiScale: 1.15 }} />);
    expect(html.dataset['theme']).toBe('light');
    expect('oled' in html.dataset).toBe(false);
    expect(html.dataset['accent']).toBe('rose');
  });

  it('a live preview resizes the document and ending it puts the saved size back', () => {
    render(<ThemeSync settingsTheme="dark" appearance={{ accent: 'amber', oledBlack: false, density: 'comfortable', uiScale: 1.05 }} />);
    act(() => previewAppearance({ uiScale: 1.2 }));
    expect(html.style.getPropertyValue('--ui-scale')).toBe(inThisWindow(1.2));
    act(() => previewAppearance(null));
    expect(html.style.getPropertyValue('--ui-scale')).toBe(inThisWindow(1.05));
  });

  it('keeps the mirrored appearance while settings are still loading', () => {
    useAppearanceStore.getState().set({ accent: 'coral', oledBlack: false, density: 'compact', uiScale: 0.9 });
    render(<ThemeSync />);
    expect(html.dataset['accent']).toBe('coral');
    expect(html.dataset['density']).toBe('compact');
    expect(html.style.getPropertyValue('--ui-scale')).toBe(inThisWindow(0.9));
  });
});

describe('tokens.css carries every C1 state', () => {
  it('has a light, an OLED and a compact block; the accents are rooms (src/ui/room.ts), not blocks', () => {
    expect(tokensCss).toContain(":root[data-theme='light'] {");
    expect(tokensCss).toContain(":root[data-oled]:not([data-theme='light']) {");
    expect(tokensCss).not.toContain('[data-accent=');
    const compact = /:root\[data-density='compact'\]\s*\{([^}]*)\}/.exec(tokensCss)?.[1] ?? '';
    // 0.21875rem = 0.25rem x 0.875, the factor scale.ts uses.
    expect(compact).toMatch(/--spacing:\s*0\.21875rem/);
    expect(tokensCss).toMatch(/--ui-scale:\s*1;/);
  });
});

describe('settings previews are the rooms the app draws', () => {
  const source = (name: string) => readFileSync(join(__dirname, '..', '..', 'features', 'settings', 'sections', name), 'utf8');

  it('take every colour from ui/room and the tokens, none of their own', () => {
    for (const name of ['AppearanceSection.tsx', 'RoomPreview.tsx']) {
      const code = source(name).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      // `#000` is a mask's opaque end, not a colour anyone sees.
      expect(code.match(/#[0-9a-f]{3,8}\b|\brgba?\(|\boklch\(/gi)?.filter((c) => c !== '#000') ?? [], name).toEqual([]);
    }
    expect(source('AppearanceSection.tsx')).toContain("from '@/ui/room'");
  });

  it('offer a room for every accent, the picture’s own for "amber"', () => {
    for (const accent of ACCENTS) if (accent !== 'amber') expect(ACCENT_ROOM_SEEDS[accent], accent).toBeTruthy();
    expect('amber' in ACCENT_ROOM_SEEDS).toBe(false);
  });
});

describe('Look settings section', () => {
  function renderSection(over: Partial<Settings> = {}) {
    const update = vi.fn(async () => true);
    queryClient.clear();
    render(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <AppearanceSection settings={{ ...DEFAULT_SETTINGS, ...over }} update={update} />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    return update;
  }

  it('offers seven named colors as a radio group; the arrows choose the next one', () => {
    const update = renderSection({ accent: 'amber' });
    const group = screen.getByRole('radiogroup', { name: 'Color' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.textContent)).toEqual(['From the picture', 'Teal', 'Violet', 'Rose', 'Lime', 'Sky', 'Coral']);
    expect(within(group).getByRole('radio', { checked: true }).textContent).toBe('From the picture');
    // Down goes on to the next row, and changes nothing on the way.
    expect(fireEvent.keyDown(radios[0]!, { key: 'ArrowDown' })).toBe(true);
    expect(update).not.toHaveBeenCalled();
    fireEvent.keyDown(radios[0]!, { key: 'ArrowRight' });
    expect(update).toHaveBeenLastCalledWith({ accent: 'teal' });
    expect(document.activeElement).toBe(radios[1]);
    fireEvent.keyDown(radios[1]!, { key: 'End' });
    expect(update).toHaveBeenLastCalledWith({ accent: 'coral' });
    fireEvent.click(radios[3]!);
    expect(update).toHaveBeenLastCalledWith({ accent: 'rose' });
  });

  it('the True black switch saves, and its hint says when it applies', () => {
    const update = renderSection();
    const oled = screen.getByRole('switch', { name: 'True black' });
    expect(screen.getByText(/Pure black backgrounds in the dark theme/)).toBeTruthy();
    fireEvent.click(oled);
    expect(update).toHaveBeenLastCalledWith({ oledBlack: true });
    cleanup();
    useThemeStore.setState({ theme: 'light' });
    renderSection();
    expect(screen.getByText('Applies when the dark theme is on.')).toBeTruthy();
  });

  it('spacing is a two-way choice', () => {
    const update = renderSection();
    const group = screen.getByRole('radiogroup', { name: 'Spacing' });
    fireEvent.click(within(group).getByRole('radio', { name: 'Compact' }));
    expect(update).toHaveBeenLastCalledWith({ density: 'compact' });
  });

  it('dragging the text and button size previews it live and saves on release', async () => {
    const update = renderSection({ uiScale: 1 });
    const slider = screen.getByTestId('ui-scale') as HTMLInputElement;
    expect(slider.min).toBe('90');
    expect(slider.max).toBe('125');
    fireEvent.change(slider, { target: { value: '110' } });
    expect(useAppearanceStore.getState().preview).toEqual({ uiScale: 1.1 });
    expect(screen.getByTestId('ui-scale-value').textContent).toBe('110%');
    expect(update).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider);
    expect(update).toHaveBeenLastCalledWith({ uiScale: 1.1 });
    await waitFor(() => expect(useAppearanceStore.getState().preview).toBeNull());
  });

  it('Reset puts the size back to 100 %', () => {
    const update = renderSection({ uiScale: 1.2 });
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(update).toHaveBeenLastCalledWith({ uiScale: 1 });
  });
});

describe('cold start', () => {
  it('paints the mirrored appearance as soon as the module loads, before settings arrive', async () => {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({ accent: 'violet', oledBlack: false, density: 'compact', uiScale: 1.1 }));
    localStorage.setItem('tsrust.theme', 'dark');
    resetDocument();
    vi.resetModules();
    await import('@/shell/theme');
    expect(html.dataset['accent']).toBe('violet');
    expect(html.dataset['density']).toBe('compact');
    expect(html.style.getPropertyValue('--ui-scale')).toBe(inThisWindow(1.1));
  });
});
