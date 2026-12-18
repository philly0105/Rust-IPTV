/**
 * Look loading: the plain-text brand fallback, a look that is missing, throws, is half built or
 * belongs to another service, the reference look failing too, caching and retry, and switching
 * looks in useLoadedTheme (the previous look stays until the next is ready).
 */

import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { SERVICE_IDS, SERVICE_NAMES, type ServiceId } from '@/api/types';

import {
  isReferenceTheme,
  loadServiceTheme,
  peekServiceTheme,
  ServiceThemeProvider,
  ServiceWordmark,
  serviceBrand,
  useLoadedTheme,
  useServiceTheme,
  type ServiceMotion,
  type ServiceTheme,
  type WordmarkProps,
} from '../kit';
import { hasOwnBrand } from '../kit/loader/brands';
import { normalizeLayout, normalizeMotion, setLookLoadersForTest } from '../kit/loader/load';
import { REFERENCE_LAYOUT, REFERENCE_MOTION } from '../services/_default/index';

let restore: (() => void) | null = null;
afterEach(() => {
  cleanup();
  restore?.();
  restore = null;
});

const Mark: ComponentType<WordmarkProps> = ({ title }) => <svg role="img" aria-label={title} />;

function look(id: ServiceId, over: Partial<ServiceTheme> = {}): ServiceTheme {
  return {
    id,
    brand: { id, name: SERVICE_NAMES[id], color: '#e50914', ink: '#ffffff', Wordmark: Mark },
    layout: { ...REFERENCE_LAYOUT, topBar: 'solid', card: 'landscape' },
    motion: { ...REFERENCE_MOTION, cardHover: 'expand', hoverDelayMs: 300 },
    ...over,
  };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('serviceBrand', () => {
  it('builds a plain-text brand from the service name when the look has no brand file', () => {
    for (const id of SERVICE_IDS) {
      const brand = serviceBrand(id);
      expect(brand.id).toBe(id);
      expect(brand.name).toBe(SERVICE_NAMES[id]);
      if (!hasOwnBrand(id)) {
        expect(brand.color).toMatch(/^#[0-9a-f]{6}$/i);
        expect(serviceBrand(id)).toBe(brand);
      }
    }
  });

  it('draws the wordmark with its accessible name, and the compact mark when asked', () => {
    const id = SERVICE_IDS.find((s) => !hasOwnBrand(s));
    if (!id) return;
    render(
      <>
        <ServiceWordmark id={id} title={SERVICE_NAMES[id]} />
        <ServiceWordmark id={id} compact />
      </>,
    );
    expect(screen.getByRole('img', { name: SERVICE_NAMES[id] })).toBeTruthy();
  });
});

describe('loadServiceTheme', () => {
  it('resolves a look that loads, with its own brand, layout and motion', async () => {
    const own = look('netflix');
    restore = setLookLoadersForTest({ netflix: async () => ({ theme: own }) });
    const theme = await loadServiceTheme('netflix');
    expect(theme.brand).toBe(own.brand);
    expect(theme.layout.card).toBe('landscape');
    expect(theme.motion.hoverDelayMs).toBe(300);
    expect(isReferenceTheme(theme)).toBe(false);
    expect(await loadServiceTheme('netflix')).toBe(theme);
    expect(peekServiceTheme('netflix')).toBe(theme);
  });

  it('falls back to the reference look with the service brand when the look is missing', async () => {
    restore = setLookLoadersForTest({});
    const theme = await loadServiceTheme('hulu');
    expect(isReferenceTheme(theme)).toBe(true);
    expect(theme.id).toBe('hulu');
    expect(theme.brand).toBe(serviceBrand('hulu'));
    expect(theme.layout).toEqual(REFERENCE_LAYOUT);
  });

  it('falls back when the look throws, and tries it again on the next load', async () => {
    let attempts = 0;
    const own = look('peacock');
    restore = setLookLoadersForTest({
      peacock: async () => {
        attempts++;
        if (attempts === 1) throw new Error('chunk failed');
        return { theme: own };
      },
    });
    const first = await loadServiceTheme('peacock');
    expect(isReferenceTheme(first)).toBe(true);
    const second = await loadServiceTheme('peacock');
    expect(isReferenceTheme(second)).toBe(false);
    expect(attempts).toBe(2);
  });

  it('falls back when the module exports no theme or a theme of another service', async () => {
    restore = setLookLoadersForTest({
      hulu: async () => ({}),
      showtime: async () => ({ theme: look('netflix') }),
    });
    expect(isReferenceTheme(await loadServiceTheme('hulu'))).toBe(true);
    expect(isReferenceTheme(await loadServiceTheme('showtime'))).toBe(true);
  });

  it('fills a half-built look: missing or unknown values take defaults, stray overrides drop out', async () => {
    restore = setLookLoadersForTest({
      viaplay: async () => ({
        theme: {
          id: 'viaplay',
          layout: { topBar: 'floating', card: 'landscape' },
          motion: { cardHover: 'wiggle', heroDwellMs: -5 },
          components: { TopBar: 'not a component', BottomBar: () => null },
        },
      }),
    });
    const theme = await loadServiceTheme('viaplay');
    expect(isReferenceTheme(theme)).toBe(false);
    expect(theme.brand).toBe(serviceBrand('viaplay'));
    expect(theme.layout.topBar).toBe('solid');
    expect(theme.layout.card).toBe('landscape');
    expect(theme.motion.cardHover).toBe('lift');
    expect(theme.motion.heroDwellMs).toBeUndefined();
    expect(theme.components?.TopBar).toBeUndefined();
    expect(typeof theme.components?.BottomBar).toBe('function');
  });

  it('never rejects, even when the reference look fails to load too', async () => {
    restore = setLookLoadersForTest({ crunchyroll: async () => Promise.reject(new Error('offline')) }, async () => {
      throw new Error('offline');
    });
    const theme = await loadServiceTheme('crunchyroll');
    expect(theme.id).toBe('crunchyroll');
    expect(isReferenceTheme(theme)).toBe(true);
    expect(theme.layout.topBar).toBe('solid');
  });

  it('normalizes layouts and motion field by field', () => {
    expect(normalizeLayout({ navAlign: 'center', rowOrder: ['top', 7, 'facet-'] }, REFERENCE_LAYOUT)).toEqual({
      ...REFERENCE_LAYOUT,
      navAlign: 'center',
      rowOrder: ['top', 'facet-'],
    });
    expect(normalizeMotion(null, REFERENCE_MOTION)).toEqual(REFERENCE_MOTION);
  });

  it('passes a row page slide through when it is valid and drops it when it is not', () => {
    const base = { cardHover: 'lift', heroChange: 'fade', heroDrift: false };
    expect(normalizeMotion({ ...base, pageMs: 600, pageEase: [0.2, 0, 0, 1] })).toMatchObject({ pageMs: 600, pageEase: [0.2, 0, 0, 1] });
    // y may overshoot (a spring-like curve); x may not leave 0..1.
    expect(normalizeMotion({ ...base, pageEase: [0.3, -0.4, 0.6, 1.5] }).pageEase).toEqual([0.3, -0.4, 0.6, 1.5]);
    for (const pageEase of [[0.4, 0, 1.2, 1], [-0.1, 0, 0.2, 1], [0.4, 0, 0.2], [0.4, 0, 0.2, Number.NaN], ['0.4', 0, 0.2, 1], 'ease']) {
      expect(normalizeMotion({ ...base, pageEase })).not.toHaveProperty('pageEase');
    }
    for (const pageMs of [0, -100, Number.POSITIVE_INFINITY, '450']) {
      expect(normalizeMotion({ ...base, pageMs })).not.toHaveProperty('pageMs');
    }
    // An invalid value takes the fallback's.
    const fallback: ServiceMotion = { cardHover: 'lift', heroChange: 'fade', heroDrift: false, pageMs: 500, pageEase: [0.5, 0, 0.5, 1] };
    expect(normalizeMotion({ ...base, pageMs: -1, pageEase: [9, 9, 9, 9] }, fallback)).toMatchObject({ pageMs: 500, pageEase: [0.5, 0, 0.5, 1] });
  });
});

describe('useLoadedTheme', () => {
  it('is null while the first look loads, then ready', async () => {
    const gate = deferred<{ theme: ServiceTheme }>();
    restore = setLookLoadersForTest({ netflix: () => gate.promise });
    const { result } = renderHook(() => useLoadedTheme('netflix'));
    expect(result.current).toEqual({ theme: null, ready: false });
    await act(async () => gate.resolve({ theme: look('netflix') }));
    expect(result.current.ready).toBe(true);
    expect(result.current.theme?.id).toBe('netflix');
  });

  it('keeps the previous look on screen until the next is ready, and shows a cached look at once', async () => {
    const gate = deferred<{ theme: ServiceTheme }>();
    restore = setLookLoadersForTest({ netflix: async () => ({ theme: look('netflix') }), hulu: () => gate.promise });
    const { result, rerender } = renderHook(({ id }: { id: ServiceId }) => useLoadedTheme(id), { initialProps: { id: 'netflix' } });
    await waitFor(() => expect(result.current.ready).toBe(true));

    rerender({ id: 'hulu' });
    expect(result.current.theme?.id).toBe('netflix');
    expect(result.current.ready).toBe(false);
    await act(async () => gate.resolve({ theme: look('hulu') }));
    expect(result.current.theme?.id).toBe('hulu');
    expect(result.current.ready).toBe(true);

    rerender({ id: 'netflix' });
    expect(result.current.theme?.id).toBe('netflix');
    expect(result.current.ready).toBe(true);
  });

  it('ignores a look that arrives after the tab has moved on', async () => {
    const slow = deferred<{ theme: ServiceTheme }>();
    restore = setLookLoadersForTest({ hulu: () => slow.promise, peacock: async () => ({ theme: look('peacock') }) });
    const { result, rerender } = renderHook(({ id }: { id: ServiceId }) => useLoadedTheme(id), { initialProps: { id: 'hulu' } });
    rerender({ id: 'peacock' });
    await waitFor(() => expect(result.current.theme?.id).toBe('peacock'));
    await act(async () => slow.resolve({ theme: look('hulu') }));
    expect(result.current.theme?.id).toBe('peacock');
  });
});

describe('ServiceThemeProvider', () => {
  it('hands the look to useServiceTheme, which refuses to run outside a provider', () => {
    function Probe() {
      return <p>{useServiceTheme().brand.name}</p>;
    }
    render(
      <ServiceThemeProvider theme={look('netflix')}>
        <Probe />
      </ServiceThemeProvider>,
    );
    expect(screen.getByText('Netflix')).toBeTruthy();
    expect(() => renderHook(() => useServiceTheme())).toThrow(/ServiceThemeProvider/);
  });
});
