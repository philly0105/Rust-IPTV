import { act, cleanup, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { gridLayout } from '@/ui';

import { YearPick } from '../components/browse/YearPick';
import { COVER_WIDTH, NARROW_COVER_WIDTH, useCoverWidth } from '../hooks/useCoverWidth';
import { useYearFilter, type YearFilterProps } from '../hooks/useYearFilter';
import { installDomStubs, renderAt } from './harness';

const rpcMock = vi.hoisted(() => ({ facets: undefined as undefined | (() => unknown) }));

vi.mock('@/api/transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/transport')>();
  // The facets stay pending unless a test answers them.
  const call = (cmd: string) => (cmd === 'catalog.yearFacets' && rpcMock.facets ? Promise.resolve(rpcMock.facets()) : new Promise(() => undefined));
  return { ...actual, rpc: call, rpcRaw: call };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

beforeAll(installDomStubs);
afterEach(() => {
  cleanup();
  rpcMock.facets = undefined;
  vi.restoreAllMocks();
});

/** A matchMedia that reports a phone-width screen, with a way to rotate it. */
function phoneScreen(initial: boolean) {
  const listeners = new Set<() => void>();
  const state = { matches: initial };
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        get matches() {
          return query.includes('max-width') ? state.matches : false;
        },
        media: query,
        addEventListener: (_: string, fn: () => void) => listeners.add(fn),
        removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
      }) as unknown as MediaQueryList,
  );
  return (next: boolean) => {
    state.matches = next;
    listeners.forEach((fn) => fn());
  };
}

describe('poster columns at phone width (L1-vod-4, L1-visual-19)', () => {
  it('every cover size shrinks to the narrow minimum on a phone-width screen', () => {
    phoneScreen(true);
    for (const size of ['small', 'medium', 'large'] as const) {
      expect(renderHook(() => useCoverWidth(size)).result.current).toBe(NARROW_COVER_WIDTH);
    }
  });

  it('keeps the chosen size on a wider screen and follows a resize', () => {
    const rotate = phoneScreen(false);
    const { result } = renderHook(() => useCoverWidth('large'));
    expect(result.current).toBe(COVER_WIDTH.large);
    act(() => rotate(true));
    expect(result.current).toBe(NARROW_COVER_WIDTH);
  });

  it('fits three posters a row on a phone, the narrowest ones too', () => {
    // The window less the page's gutters of 20 px: 350 px at 390, 280 px at 320.
    expect(gridLayout(350, NARROW_COVER_WIDTH, 16).columns).toBe(3);
    expect(gridLayout(280, NARROW_COVER_WIDTH, 16).columns).toBe(3);
    // The chosen sizes would leave one or two.
    expect(gridLayout(350, COVER_WIDTH.large, 16).columns).toBe(1);
    expect(gridLayout(280, COVER_WIDTH.medium, 16).columns).toBe(1);
  });
});

/** The Year pick of a page's tools. */
function Years(props: YearFilterProps) {
  return <YearPick filter={useYearFilter(props)} />;
}

describe('the Year pick while the years are being read (L1-vod-12)', () => {
  const bar = (sourceId: string, yearsLikely: boolean) => [
    {
      path: '/',
      element: (
        <Years
          sourceId={sourceId}
          kind="movie"
          categoryId="all"
          stalker={false}
          yearsLikely={yearsLikely}
          range={{}}
          onRangeChange={() => undefined}
          hideWatched={false}
        />
      ),
    },
  ];

  it('has no place on an M3U source, whose titles rarely carry years', () => {
    renderAt('/', bar('m3u-1', false));
    expect(screen.queryByTestId('vod-year-filter')).toBeNull();
  });

  it('holds its place on an Xtream source, with nothing to choose yet', () => {
    renderAt('/', bar('xt-1', true));
    const pick = screen.getByTestId<HTMLSelectElement>('vod-year-filter');
    expect(pick.disabled).toBe(true);
    expect(pick.selectedOptions[0]!.text).toBe('All years');
  });

  it('holds it for an M3U source that showed years before', async () => {
    rpcMock.facets = () => [{ year: 1999, count: 3 }];
    renderAt('/', bar('m3u-years', false));
    await screen.findByRole('option', { name: '1999 (3)' });
    cleanup();
    rpcMock.facets = undefined;
    renderAt('/', bar('m3u-years', false));
    expect(screen.getByTestId('vod-year-filter')).toBeTruthy();
  });
});
