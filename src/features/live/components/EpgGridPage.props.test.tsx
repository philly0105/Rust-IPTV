/**
 * A guide opened on now starts half an hour back and then scrolls to now. In the half hour after a
 * 6-hour data block line (00:00, 06:00, 12:00, 18:00 UTC) those two times fall in different blocks,
 * and the page asked for one block and then the other. It asks once, for the block it lands in.
 *
 * The header's subtitle repeated the only source's name; it names the source only when there are
 * several to tell apart, as Movies, Series and Live TV do.
 *
 * A focus link (`focus=c7`) opens the guide at a channel once: picking another group drops it, where
 * the guide looked the channel up again and jumped back to it. "Go to playing" shows only for a
 * channel of the group on screen. The Favorites view finds a favourite far down its list from the
 * entry list, where it looked only among the rows fetched near the screen.
 */
import { act, cleanup, configure, fireEvent, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, EpgProgram, Page, PageQuery } from '@/api/types';

import * as fakes from '../test/fakes';
import { createRpcMock, installDomStubs, makeChannel, program, renderGuide, router, settings } from '../guide/test/harness';
import { floorLocal, HOUR, MINUTE } from '../lib/epgTime';
import { EpgGridPage, PREVIEW_HOVER_MS } from './EpgGridPage';
import { defaultStart, GRID_DATA_STEP, guideDataLength, guideDataStart } from '../guide/layout';
import { preloadScopePickerList } from './ScopePicker';

const rpcMock = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import('../guide/test/harness')['createRpcMock']> }));
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<object>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  isDesktop: true,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell', async () => await import('../test/fakes'));
vi.mock('@/features/player', async () => await import('../test/fakes'));
vi.mock('@/features/player/remote', async () => await import('../test/fakes'));

rpcMock.current = createRpcMock();
const rpc = rpcMock.current;

const channels = Array.from({ length: 6 }, (_, i) => makeChannel(i));
const key = (r: Channel['ref']) => `${r.sourceId}|${r.contentType}|${r.itemId}`;

/** Hour-long programmes from 12 h before `at` to 18 h after it, cut to the window asked for. */
function hourlyWindow(at: number) {
  return (a: unknown) => {
    const { from, to, refs } = a as { from: string; to: string; refs: Channel['ref'][] };
    const [f, t] = [Date.parse(from), Date.parse(to)];
    return Object.fromEntries(
      refs.map((r) => {
        const list: EpgProgram[] = [];
        for (let k = -12; k < 18; k++) list.push(program(`${r.itemId} P${k}`, at + k * HOUR, at + (k + 1) * HOUR));
        return [key(r), list.filter((p) => Date.parse(p.end) > f && Date.parse(p.start) < t)];
      }),
    );
  };
}

vi.setConfig({ testTimeout: 60_000 });
beforeAll(async () => {
  installDomStubs();
  configure({ asyncUtilTimeout: 4000 });
  await preloadScopePickerList();
});
beforeEach(() => {
  rpc.reset();
  const h = rpc.handlers;
  h['sources.list'] = () => [{ id: 'src1', kind: 'm3u', name: 'Demo', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } }];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['catalog.categories'] = () => [];
  h['catalog.channels'] = (a) => {
    const { query: q } = a as { query: PageQuery };
    return { items: channels.slice(q.offset, q.offset + q.limit), total: channels.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
  for (const cmd of ['epg.sources', 'epg.search', 'reminders.list', 'recordings.list', 'recordings.rules', 'channels.edits']) h[cmd] = () => [];
  h['recordings.capabilities'] = () => ({ supported: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const GRID = [{ path: '/epg', element: <EpgGridPage /> }];

describe('guide data around a block line (property)', () => {
  it('a guide opened on now asks for its window once, around where it lands', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: -30, max: 30 }), fc.integer({ min: 0, max: 59 }), async (minutes, seconds) => {
        cleanup();
        vi.useRealTimers();
        rpc.calls.length = 0;
        vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
        // The next block line, moved on to the first local half hour at or after it (the line itself
        // unless the zone is a quarter hour off).
        const line = floorLocal(Math.ceil(Date.now() / GRID_DATA_STEP) * GRID_DATA_STEP + 30 * MINUTE - 1, 30);
        vi.setSystemTime(line + minutes * MINUTE + seconds * 1000);
        rpc.handlers['epg.grid'] = hourlyWindow(defaultStart(Date.now()));
        renderGuide({ path: '/epg?source=src1', routes: GRID });
        await screen.findByRole('button', { name: /^c1 P0,/ });
        await new Promise((r) => setTimeout(r, 200));
        const from = guideDataStart(Number(screen.getByTestId('epg-grid').dataset.viewAt));
        // The slices either side, warmed once the window has been on screen a while, are not repeats.
        const outer = guideDataLength(0) - GRID_DATA_STEP;
        const sides = [from - outer, from + outer].map((t) => new Date(t).toISOString());
        const asked = (rpc.of('epg.grid') as { from: string }[]).map((a) => a.from).filter((f) => !sides.includes(f));
        const label = `${minutes} min ${seconds} s from the line`;
        expect(asked, label).toEqual([new Date(from).toISOString()]);
      }),
      { numRuns: 8, examples: [[10, 0], [25, 30]] },
    );
  });

  it('the header names the source only when there are several', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.stringMatching(/^[A-Z][a-z]{2,8} (IPTV|TV|portal)$/), { minLength: 1, maxLength: 4 }),
        fc.nat(),
        async (names, pick) => {
          cleanup();
          rpc.calls.length = 0;
          const sources = names.map((name, i) => ({ id: `src${i + 1}`, kind: 'm3u', name, epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } }));
          const shown = sources[pick % sources.length]!;
          rpc.handlers['sources.list'] = () => sources;
          rpc.handlers['epg.grid'] = hourlyWindow(defaultStart(Date.now()));
          renderGuide({ path: `/epg?source=${shown.id}`, routes: GRID });
          await screen.findByRole('button', { name: /^c1 P0,/ });
          await new Promise((r) => setTimeout(r, 100));
          expect(fakes.lastHeader()?.title).toBe('TV guide');
          expect(fakes.lastHeader()?.subtitle, `${names.length} sources`).toBe(names.length > 1 ? shown.name : undefined);
        },
      ),
      { numRuns: 8, examples: [[['Demo portal'], 0]] },
    );
  });
});

const GROUPS = [
  { id: 'g1', sourceId: 'src1', contentType: 'live', name: 'News', hidden: false, itemCount: 30, position: 0 },
  { id: 'g2', sourceId: 'src1', contentType: 'live', name: 'Sports', hidden: false, itemCount: 30, position: 1 },
];

/** `count` channels, in News (g1) unless `groupOf` says otherwise; every group lists the same pages. */
function serveGroups(groupOf: (i: number) => string = () => 'g1', count = 30) {
  const all = Array.from({ length: count }, (_, i) => ({ ...makeChannel(i), categoryId: groupOf(i) }));
  const h = rpc.handlers;
  h['sources.list'] = () => [{ id: 'src1', kind: 'm3u', name: 'Demo', channelCount: all.length, epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } }];
  h['catalog.categories'] = () => GROUPS;
  h['catalog.channels'] = (a) => {
    const { query: q } = a as { query: PageQuery };
    return { items: all.slice(q.offset, q.offset + q.limit), total: all.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
  h['catalog.item'] = (a) => all[Number((a as { ref: { itemId: string } }).ref.itemId.slice(1))] ?? null;
  h['catalog.items'] = (a) => (a as { refs: Channel['ref'][] }).refs.map((r) => ({ item: all[Number(r.itemId.slice(1))] }));
  h['epg.grid'] = hourlyWindow(defaultStart(Date.now()));
  for (const cmd of ['epg.programs', 'lists.list']) h[cmd] = () => [];
  return all;
}

const focusedLabel = () => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label') ?? '';

describe('focus links, Go to playing and the Favorites view (property)', () => {
  it('a group picked after a focus link starts at its top and never looks the linked channel up again', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 12 }), fc.constantFrom('Sports', 'All channels'), async (k, next) => {
        cleanup();
        rpc.calls.length = 0;
        serveGroups();
        renderGuide({ path: `/epg?source=src1&category=g1&focus=c${k}`, routes: GRID });
        await waitFor(() => expect(focusedLabel()).toMatch(new RegExp(`^c${k} P0,`)));
        const lookups = rpc.of('catalog.item').length;
        fireEvent.click(screen.getByRole('combobox', { name: 'Group' }));
        fireEvent.click(screen.getByRole('option', { name: new RegExp(`^${next}`) }));
        await waitFor(() => expect(router.location?.search).not.toContain('category=g1'));
        await screen.findByRole('button', { name: /^c0 P0,/ });
        await new Promise((r) => setTimeout(r, 200));
        const label = `focus c${k}, then ${next}`;
        expect(router.location?.search, label).not.toContain('focus=');
        expect(rpc.of('catalog.item'), label).toHaveLength(lookups);
      }),
      { numRuns: 6, examples: [[7, 'Sports']] },
    );
  });

  it('offers Go to playing exactly when the playing channel is in the group on screen', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 22, max: 29 }), fc.constantFrom('g1', 'g2'), fc.constantFrom('g1', 'g2', ''), async (p, playingGroup, shown) => {
        cleanup();
        rpc.calls.length = 0;
        serveGroups((i) => (i === p ? playingGroup : 'g1'));
        fakes.usePlayerStore.setState({ source: { url: 'x', kind: 'hls', title: `Channel ${p}`, ref: makeChannel(p).ref, isLive: true, isRadio: false } } as never);
        try {
          renderGuide({ path: `/epg?source=src1${shown ? `&category=${shown}` : ''}`, routes: GRID });
          await screen.findByRole('button', { name: /^c0 P0,/ });
          await waitFor(() => expect(rpc.of('catalog.item')).toContainEqual({ ref: makeChannel(p).ref }));
          await new Promise((r) => setTimeout(r, 100));
          const expected = !shown || shown === playingGroup;
          expect(!!screen.queryByTestId('guide-go-to-playing'), `c${p} of ${playingGroup} on ${shown || 'All channels'}`).toBe(expected);
        } finally {
          fakes.usePlayerStore.setState({ source: undefined } as never);
        }
      }),
      { numRuns: 8, examples: [[25, 'g1', 'g2']] },
    );
  });

  it('the Favorites view opens a focus link at a favourite far down its list', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 45, max: 90 }).chain((n) => fc.tuple(fc.constant(n), fc.integer({ min: 40, max: n - 1 }))),
        async ([n, k]) => {
          cleanup();
          vi.restoreAllMocks();
          rpc.calls.length = 0;
          const all = serveGroups(undefined, n);
          rpc.handlers['favorites.list'] = () => all.map((c, i) => ({ ref: c.ref, position: i, addedAt: '', snapshot: { title: c.name, contentType: 'live' } }));
          const scrolls = vi.spyOn(Element.prototype, 'scrollTo');
          // jsdom has no layout: give the grid room to scroll, or every scroll is clamped to the top.
          vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(100_000);
          renderGuide({ path: `/epg?source=src1&view=favorites&focus=c${k}`, routes: GRID });
          await screen.findByRole('button', { name: /^c0 P0,/ });
          // Row k is centred: the grid scrolls to within a viewport (800 px) of its top.
          const row = 56;
          const reached = () => scrolls.mock.calls.some(([o]) => typeof o === 'object' && Math.abs(((o as ScrollToOptions).top ?? 0) - k * row) <= 800);
          await waitFor(() => expect(reached(), `favourite ${k} of ${n}`).toBe(true));
        },
      ),
      { numRuns: 6, examples: [[[60, 55]]] },
    );
  });
});

/** A tall desktop window: the guide then shows its preview band. */
const tallWindow = (q: string) => ({
  matches: q.includes('min-width') || q.includes('min-height'),
  media: q,
  onchange: null,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  dispatchEvent: () => false,
});

describe('the preview band and the pointer (property)', () => {
  it('keeps the hovered programme while the pointer is on the band, however long it stays', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 5 }), fc.integer({ min: 1, max: 4 }), fc.integer({ min: 2, max: 20 }), async (c, k, wait) => {
        cleanup();
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.spyOn(window, 'matchMedia').mockImplementation(tallWindow as never);
        serveGroups();
        rpc.handlers['epg.sources'] = () => [{ url: 'http://x/epg.xml', status: 'ok', programCount: 100, channelCount: 10, enabled: true, origin: 'settings' }];
        renderGuide({ path: '/epg?source=src1', routes: GRID });
        const band = await screen.findByTestId('guide-preview');
        const title = () => band.querySelector('[data-testid="guide-preview-title"]')?.textContent;
        await waitFor(() => expect(title()).toBe('c0 P0'));
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const cell = screen.getByRole('button', { name: new RegExp(`^c${c} P${k},`) });
        fireEvent.mouseEnter(cell);
        act(() => vi.advanceTimersByTime(PREVIEW_HOVER_MS + 10));
        expect(title()).toBe(`c${c} P${k}`);
        // On its way up to Record the pointer leaves the grid, then rests on the band.
        fireEvent.mouseLeave(cell);
        fireEvent.pointerEnter(band);
        act(() => vi.advanceTimersByTime(PREVIEW_HOVER_MS * wait));
        expect(title(), `c${c} P${k}, ${wait} hover delays on the band`).toBe(`c${c} P${k}`);
        // Off the band, it goes back to the cursor's programme.
        fireEvent.pointerLeave(band);
        act(() => vi.advanceTimersByTime(PREVIEW_HOVER_MS + 10));
        expect(title()).toBe('c0 P0');
        vi.useRealTimers();
      }),
      { numRuns: 8, examples: [[3, 1, 3]] },
    );
  });
});
