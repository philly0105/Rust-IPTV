/**
 * The library's virtual lists reserve each row at the user's UI scale and density. The rows are
 * never measured, while the text and artwork inside them are rem-sized, so a slot fixed at its
 * 100 % height clipped them at 125 % and left gaps in compact. Each slot is checked against the row
 * it holds: the row's text lines, read from the type classes it renders at the line heights
 * globals.css gives them, follow the UI scale; the rest of its 100 % height is Tailwind spacing,
 * which follows the density as well. A change of scale or density must reach the open list.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import type { Density } from '@/api/types';
import { DENSITY_FACTOR, setUiScaleState } from '@/ui/scale';

import { DownloadsPage } from '../pages/DownloadsPage';
import { FavoritesPage } from '../pages/FavoritesPage';
import { MyVideoDetailPage } from '../pages/MyVideoDetailPage';
import { MyVideosPage } from '../pages/MyVideosPage';
import { RecentPage } from '../pages/RecentPage';
import { makeDownload, makeEpisode, makeFavorite, makePosition, makeRecent } from './fixtures';
import { favoritesAsLines, installDomStubs, renderAt } from './harness';

const rpcMock = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import('./harness')['createRpcMock']> }));

vi.mock('@/api/transport', () => {
  class RpcError extends Error {
    code = 'internal';
    static from(err: unknown) {
      return err instanceof RpcError ? err : Object.assign(new RpcError(err instanceof Error ? err.message : String(err)), {});
    }
  }
  return {
    rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
    rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
    isDesktop: true,
    RpcError,
    proxiedUrl: (s: { url: string }) => s.url,
  };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell', async () => (await import('./harness')).shellModule);
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

const harness = await import('./harness');
rpcMock.current = harness.createRpcMock();
const rpc = rpcMock.current;

beforeAll(installDomStubs);
beforeEach(() => {
  rpc.reset();
  queryClient.clear();
  localStorage.clear();
  rpc.handlers['sources.list'] = () => [{ id: 'src1', name: 'Northwind', kind: 'xtream' }];
  rpc.handlers['settings.get'] = () => ({ epgOffsetMinutes: 0, coverSize: 'medium' });
  rpc.handlers['downloads.dir'] = () => ({ path: 'D:/Videos' });
  rpc.handlers['recordings.library'] = () => [];
  rpc.handlers['positions.continueWatching'] = () => [];
});
afterEach(() => {
  cleanup();
  setUiScaleState(1, 'comfortable');
});

/** The root font size at 100 %. */
const REM = 15;
/** Each type utility's line height at 100 %, from globals.css: in rem (`1.125rem`), or as a multiple of the size (`1.2`). */
const LINE_PX: ReadonlyMap<string, number> = (() => {
  const css = readFileSync(join(__dirname, '..', '..', '..', 'styles', 'globals.css'), 'utf8');
  const sizes = new Map([...css.matchAll(/--text-([\w-]+?):\s*([\d.]+)rem/g)].map(([, name, rem]) => [name!, Number(rem) * REM]));
  return new Map(
    [...css.matchAll(/--text-([\w-]+?)--line-height:\s*([\d.]+)(rem)?;/g)].map(([, name, value, rem]) => [`text-${name}`, rem ? Number(value) * REM : Number(value) * (sizes.get(name!) ?? 0)] as const),
  );
})();

/**
 * The height of the text lines `el` holds at 100 %, as its classes lay them out. The children of a
 * flex column or a plain grid stack, so their lines add up; elsewhere they sit side by side, so the
 * tallest counts.
 * Text takes the line height of its own type class or the one it inherits, times its line-clamp
 * (a failed download's reason keeps two lines). A line height of so many spacing steps (`leading-5.5`)
 * follows the density like the rest of the spacing, so it counts with that.
 */
function textLinesPx(el: Element, inherited = 0): number {
  const classes = (el.getAttribute('class') ?? '').split(/\s+/);
  if (classes.includes('sr-only')) return 0;
  const line = classes.some((c) => /^leading-[\d.]+$/.test(c)) ? 0 : classes.reduce((px, c) => LINE_PX.get(c) ?? px, inherited);
  const clamp = Number(/^line-clamp-(\d+)$/.exec(classes.find((c) => c.startsWith('line-clamp-')) ?? '')?.[1] ?? 1);
  // The lines are kept for all it holds, also for words in elements of their own.
  if (clamp > 1 && el.textContent!.trim() !== '') return line * clamp;
  const text = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== '') ? line : 0;
  const children = [...el.children].map((c) => textLinesPx(c, line));
  const stacks = classes.includes('flex-col') || (classes.includes('grid') && !classes.some((c) => c.startsWith('grid-cols-')));
  return stacks ? children.reduce((a, b) => a + b, text) : Math.max(text, ...children);
}

interface Slot {
  /** A heading's text or the row's test id, for the failure message. */
  name: string;
  /** The height the list reserved. */
  px: number;
  /** The text lines the row in it holds, at 100 %. */
  text: number;
}

function slotsOf(list: HTMLElement): Slot[] {
  return [...list.querySelectorAll<HTMLElement>('[data-row-index]')].map((slot) => ({
    name: slot.querySelector('h2')?.textContent ?? slot.querySelector('[data-testid]')?.getAttribute('data-testid') ?? '?',
    px: Number.parseFloat(slot.style.height),
    text: textLinesPx(slot),
  }));
}

const SCALES: ReadonlyArray<readonly [number, Density]> = [
  [1.25, 'comfortable'],
  [1, 'compact'],
  [1.25, 'compact'],
  [0.9, 'comfortable'],
];

/**
 * Takes every slot of the open list at 100 %, then sets each other scale and density and checks
 * the list reserved the row again: its text lines at the scale, the rest at the scale and density.
 * Rows of one kind share a height, which the fullest of them needs, so that one's lines count. Type
 * sizes are fractions of a pixel (18.75), slots whole ones: a pixel either way is right.
 */
async function expectSlotsFollowScale(list: () => HTMLElement): Promise<Slot[]> {
  const base = slotsOf(list());
  for (const s of base) {
    expect(s.text, `${s.name}: text lines read from its classes`).toBeGreaterThan(0);
    expect(s.px, `${s.name}: at 100 % the slot holds its text lines`).toBeGreaterThanOrEqual(s.text);
  }
  const fullest = (of: Slot) => Math.max(...base.filter((s) => s.px === of.px && s.name === of.name).map((s) => s.text));
  for (const [uiScale, density] of SCALES) {
    act(() => setUiScaleState(uiScale, density));
    const want = base.map((s) => (fullest(s) + (s.px - fullest(s)) * DENSITY_FACTOR[density]) * uiScale);
    await waitFor(() => {
      const got = slotsOf(list());
      const off = got.map((s, i) => ({ name: s.name, got: s.px, want: want[i]! })).filter((s) => Math.abs(s.got - s.want) > 1);
      expect(off, `at ${Math.round(uiScale * 100)} % ${density}`).toEqual([]);
      expect(got).toHaveLength(base.length);
    });
  }
  return base;
}

/** Stands in for a phone: no media query matches, so the rows lay out below sm. */
function asPhone(): () => void {
  const before = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return () => {
    window.matchMedia = before;
  };
}

describe('library rows at the UI scale and density', () => {
  it('Favorites: headings and rows', async () => {
    favoritesAsLines();
    rpc.handlers['favorites.list'] = () => [makeFavorite('live', 'ch1', 0), makeFavorite('movie', 'm1', 1), makeFavorite('movie', 'm2', 2)];
    // The fullest line: what is on, and how long that still runs.
    rpc.handlers['epg.nowNext'] = () => ({ 'src1|live|ch1': { now: { channelId: 'ch1', title: 'News', start: new Date(Date.now() - 600_000).toISOString(), end: new Date(Date.now() + 600_000).toISOString() } } });
    renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
    const list = () => screen.getByTestId('favorites-list');
    await waitFor(() => expect(within(list()).getByText(/left$/)).toBeTruthy());
    const base = await expectSlotsFollowScale(list);
    // The first group's heading row and a later one, which differ in height.
    expect(base.map((s) => s.name === 'entry-row')).toEqual([false, true, false, true, true]);
  });

  it('Favorites: the loading rows are as tall as the rows that replace them', async () => {
    favoritesAsLines();
    setUiScaleState(1.25, 'compact');
    let load!: (rows: unknown) => void;
    rpc.handlers['favorites.list'] = () => new Promise((resolve) => (load = resolve));
    renderAt('/favorites', [{ path: '/favorites', element: <FavoritesPage /> }]);
    const skeleton = screen.getAllByRole('status').find((el) => el.getAttribute('aria-busy') === 'true')!;
    const loading = new Set([...skeleton.querySelectorAll<HTMLElement>(':scope > div[style]')].map((el) => el.style.height));
    act(() => load([makeFavorite('movie', 'm1', 0)]));
    const row = await screen.findByTestId('entry-row');
    expect(loading).toEqual(new Set([row.closest<HTMLElement>('[data-row-index]')!.style.height]));
  });

  it('Recent: day headings and rows', async () => {
    const now = new Date();
    const lastWeek = new Date(now.getTime() - 8 * 86_400_000);
    rpc.handlers['recent.list'] = () => [makeRecent('a', now.toISOString()), makeRecent('b', lastWeek.toISOString()), makeRecent('c', lastWeek.toISOString())];
    // The fullest line: a title left half-watched.
    rpc.handlers['positions.continueWatching'] = () => [makePosition('b', 600, 2400)];
    renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);
    const list = () => screen.getByTestId('recent-list');
    await waitFor(() => expect(within(list()).getByText(/left$/)).toBeTruthy());
    expect(within(list()).getAllByTestId('entry-row')).toHaveLength(3);
    const base = await expectSlotsFollowScale(list);
    // The first day's heading row and a later one, which differ in height.
    expect(base.filter((s) => s.name !== 'entry-row')).toHaveLength(2);
  });

  const queue = () => [
    makeDownload({ id: 1, status: 'queued', title: 'Waiting' }),
    makeEpisode('s1', 'Severance', 'S01E03 In Perpetuity', { id: 2, status: 'paused', totalBytes: 4096, bytesDownloaded: 1024, fileAvailable: undefined }),
    makeDownload({ id: 3, status: 'failed', title: 'Blocked', errorMessage: 'HTTP 403', totalBytes: 4096, bytesDownloaded: 1024 }),
    makeDownload({ id: 4, status: 'completed', title: 'Heat', totalBytes: 2048, bytesDownloaded: 2048, fileAvailable: true }),
    makeDownload({ id: 5, status: 'completed', title: 'Ronin', totalBytes: 2048, bytesDownloaded: 2048, fileAvailable: true, fileName: 'Ronin.mkv' }),
    makeEpisode('s1', 'Severance', 'S01E01 Good News', { id: 6, fileName: 'Severance S01E01.mkv' }),
    makeEpisode('s2', 'Dark', 'S01E01 Secrets', { id: 7 }),
  ];
  const downloadsList = () => screen.getByTestId('downloads-list');
  /** How many lines of small text each row of that kind holds, the title apart. */
  const lines = (slots: Slot[], name: string) => slots.filter((s) => s.name === name).map((s) => Math.round(s.text / LINE_PX.get('text-caption')!));

  it('Downloads: section headings, transfers and finished rows', async () => {
    rpc.handlers['downloads.list'] = queue;
    renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
    await waitFor(() => expect(within(downloadsList()).getAllByTestId('finished-row')).toHaveLength(4));
    const base = await expectSlotsFollowScale(downloadsList);
    // jsdom has no matchMedia, so the page takes the wide layout; a failure's reason takes two lines.
    expect(lines(base, 'download-row')).toEqual([1, 2, 3]);
  });

  it('Downloads on a phone: a line per name, file name and detail', async () => {
    const restore = asPhone();
    try {
      rpc.handlers['downloads.list'] = queue;
      renderAt('/downloads', [{ path: '/downloads', element: <DownloadsPage /> }]);
      await waitFor(() => expect(within(downloadsList()).getAllByTestId('finished-row')).toHaveLength(4));
      const base = await expectSlotsFollowScale(downloadsList);
      // A transfer's detail keeps two lines, under its facts when it has any; a finished row has its
      // subtitle and the file name on lines of their own.
      expect(lines(base, 'download-row')).toEqual([2, 3, 3]);
      expect(lines(base, 'finished-row').sort()).toEqual([1, 2, 2, 3]);
    } finally {
      restore();
    }
  });

  it("an offline series' page: season headings and episode rows", async () => {
    rpc.handlers['myvideos.list'] = () => [
      makeEpisode('s1', 'Severance', 'S01E02 Half Loop', { id: 2, completedAt: '2026-10-03T00:00:00Z' }),
      makeEpisode('s1', 'Severance', 'S01E01 Good News', { id: 3, completedAt: '2026-10-02T00:00:00Z' }),
      makeEpisode('s1', 'Severance', 'S02E01 Hello, Ms. Cobel', { id: 4, completedAt: '2026-10-04T00:00:00Z' }),
    ];
    renderAt('/my-videos/2', [{ path: '/my-videos/:id', element: <MyVideoDetailPage /> }]);
    const list = () => screen.getByTestId('episode-list');
    await waitFor(() => expect(within(list()).getAllByTestId('episode-row')).toHaveLength(3));
    const base = await expectSlotsFollowScale(list);
    expect(base.filter((s) => s.name !== 'episode-row')).toHaveLength(2);
  });

  it("My Videos' grid: the poster gap follows the scale and density, the caption the scale", async () => {
    // jsdom has no layout: a 600 px wide grid.
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 600 });
    try {
      rpc.handlers['myvideos.list'] = () => [
        makeDownload({ id: 1, status: 'completed', title: 'Heat', totalBytes: 2048, fileAvailable: true }),
        makeDownload({ id: 4, status: 'completed', title: 'Ronin', totalBytes: 2048, fileAvailable: true }),
      ];
      renderAt('/my-videos', [{ path: '/my-videos', element: <MyVideosPage /> }]);
      const grid = await screen.findByTestId('my-videos-grid');
      await waitFor(() => expect(within(grid).getAllByTestId('library-card')).toHaveLength(2));
      /** The row's gap, and what it reserves under the 2:3 poster for the caption. */
      const layout = () => {
        const row = within(grid).getAllByRole('listitem')[0]!.parentElement!;
        const gap = Number.parseFloat(row.style.columnGap);
        const columns = Number(/repeat\((\d+),/.exec(row.style.gridTemplateColumns)![1]);
        const cardWidth = (600 - gap * (columns - 1)) / columns;
        return { gap, caption: Number.parseFloat(row.style.height) - cardWidth * 1.5 };
      };
      const base = layout();

      act(() => setUiScaleState(1.25, 'compact'));
      await waitFor(() => expect(layout().gap, 'the gap at 125 % compact').toBe(Math.round(base.gap * 1.25 * DENSITY_FACTOR.compact)));
      // Each row height is rounded with its poster, so the caption is within a pixel.
      const caption = layout().caption;
      expect(Math.abs(caption - base.caption * 1.25), `the caption is ${caption} px at 125 %, from ${base.caption} px at 100 %`).toBeLessThanOrEqual(1);
      // The card fits what was reserved: its caption box, which CSS scales, under its gap-2 (two
      // spacing steps of 3.75 px at 100 %, which compact tightens).
      const card = within(grid).getAllByTestId('library-card')[0]!;
      expect(card.className.split(' ')).toContain('gap-2');
      const box = (card.lastElementChild as HTMLElement).style.height;
      const scaled = /^calc\(([\d.]+)px \* var\(--ui-scale, 1\)\)$/.exec(box);
      expect(scaled, `the caption box follows the UI scale, not ${box}`).not.toBeNull();
      expect(layout().caption).toBeGreaterThanOrEqual(Number(scaled![1]) * 1.25 + 2 * 3.75 * DENSITY_FACTOR.compact * 1.25);
    } finally {
      if (width) Object.defineProperty(HTMLElement.prototype, 'clientWidth', width);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    }
  });
});
