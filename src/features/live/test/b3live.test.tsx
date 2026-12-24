/**
 * Live's list (B3): kept place on return, no skeleton flash while searching, a loading state in the
 * shape of what comes, error with retry, empty states, search keyboard path, cursor following the
 * playing channel, and the 10k-channel responsiveness budget (SC7).
 */
import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import type { Category, Channel, Page, PageQuery } from '@/api/types';
import { scaleRowPx, setUiScaleState } from '@/ui/scale';

import { EpgGridPage } from '../components/EpgGridPage';
import { EpgRibbon } from '../components/EpgRibbon';
import { ManageCategoriesDialog } from '../components/ManageCategoriesDialog';
import { HOUR, MINUTE } from '../lib/epgTime';
import { cardHeight, lineHeight } from '../page/layout';
import { installDomStubs, makeChannel, program, renderAt, settings } from './harness';
import { address, forgetLive, goTo, openChip, openLive, scrollPage } from './page';

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const calls: { cmd: string; args: unknown }[] = [];
  const call = async (cmd: string, args?: unknown) => {
    calls.push({ cmd, args });
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  return { handlers, calls, call };
});

vi.mock('@/api/transport', () => ({
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
  RpcError: class RpcError extends Error {},
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('@/api/events', () => ({
  onAppEvent: () => () => undefined,
  onAnyAppEvent: () => () => undefined,
}));
vi.mock('@/ui', async (orig) => ({ ...(await orig<object>()), ...(await import('./fakes')) }));
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));
vi.mock('@/features/player/remote', async () => await import('./fakes'));

const fakes = await import('./fakes');

/** Serves `all` like the core does: case-insensitive name search, offset paging. */
function serve(all: Channel[]) {
  return (a: unknown) => {
    const q = (a as { query: PageQuery }).query;
    const needle = q.search?.toLowerCase();
    const hits = needle ? all.filter((c) => c.name.toLowerCase().includes(needle)) : all;
    return { items: hits.slice(q.offset, q.offset + q.limit), total: hits.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
}

function baseHandlers(total = 500) {
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  rpcMock.calls.length = 0;
  h['sources.get'] = () => ({ id: 'src1', kind: 'xtream', name: 'Demo portal', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } });
  h['sources.list'] = () => [h['sources.get']!({})];
  h['settings.get'] = () => settings();
  h['settings.update'] = () => settings();
  h['catalog.categories'] = () => [{ id: 'g1', sourceId: 'src1', contentType: 'live', name: 'News', hidden: false, itemCount: total, position: 0 }];
  h['catalog.channels'] = serve(Array.from({ length: total }, (_, i) => makeChannel(i)));
  h['epg.nowNext'] = () => ({});
  h['epg.programs'] = () => [];
  h['epg.search'] = () => [];
  h['favorites.contains'] = () => [];
  h['favorites.list'] = () => [];
  h['recent.list'] = () => [];
  h['catalog.channelByNumber'] = () => null;
  h['remote.status'] = () => ({ running: false, port: 7310 });
  h['catalog.item'] = (a) => makeChannel(Number((a as { ref: { itemId: string } }).ref.itemId.slice(1)));
}

/** A channel's line at 100 %, in px. */
const LINE = lineHeight({ rem: 15, space: 15 });
const list = () => screen.getByTestId('channel-list');
/** Waits for a channel of the list; the top of the page may name it too. */
const inList = async (name: string) => within(await screen.findByTestId('channel-list')).findByText(name);
const rowButton = (i: number) => document.querySelector<HTMLButtonElement>(`[data-testid="channel-list"] [data-row-index="${i}"]`);
const cursorIndex = () => Number(document.querySelector('[data-testid="channel-list"] [data-row-index][tabindex="0"]')?.getAttribute('data-row-index'));
const searchBox = () => screen.getByRole('searchbox', { name: 'Search channels' }) as HTMLInputElement;

vi.setConfig({ testTimeout: 15_000 });
beforeAll(() => {
  installDomStubs();
  // Builders share the machine; findBy/waitFor get room beyond the 1 s default.
  configure({ asyncUtilTimeout: 4000 });
});
beforeEach(() => {
  baseHandlers();
  forgetLive();
  fakes.usePlayerStore.setState({ source: undefined, zapContext: undefined });
  fakes.recorded.playItem.length = 0;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Live list: place kept on return', () => {
  const down = (times: number) => {
    rowButton(0)!.focus();
    for (let i = 0; i < times; i++) fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
  };

  it('restores the keyboard cursor after leaving and coming back, and the focus with it', async () => {
    openLive();
    await inList('Channel 0');
    down(5);
    await waitFor(() => expect(cursorIndex()).toBe(5));

    goTo('/elsewhere');
    goTo(-1);
    await inList('Channel 5');
    expect(cursorIndex()).toBe(5);
    await waitFor(() => expect(document.activeElement).toBe(rowButton(5)));
  });

  it('restores the scroll offset, so the same channels are on screen', async () => {
    // What is in the outlet moves with it, as in a browser: the list reads there where it begins.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const top = -(this.parentElement?.closest('[data-shell-outlet]')?.scrollTop ?? 0);
      return { x: 0, y: top, top, bottom: top, left: 0, right: 0, width: 0, height: 0, toJSON: () => ({}) };
    });
    openLive();
    await inList('Channel 0');
    await scrollPage(LINE * 200);
    await inList('Channel 200');

    goTo('/elsewhere');
    goTo(-1);
    await inList('Channel 200');
    // The list's channels: the top of the page is about the first one.
    expect(within(list()).queryByText('Channel 0')).toBeNull();
  });

  it('Live and Radio on the same source keep separate places', async () => {
    openLive();
    await inList('Channel 0');
    down(4);
    await waitFor(() => expect(cursorIndex()).toBe(4));

    goTo('/s/src1/radio');
    await screen.findByRole('list', { name: 'All stations' });
    await inList('Channel 0');
    expect(cursorIndex()).toBe(0);
    down(1);
    await waitFor(() => expect(cursorIndex()).toBe(1));

    goTo('/s/src1/live');
    await screen.findByRole('list', { name: 'All channels' });
    await inList('Channel 4');
    expect(cursorIndex()).toBe(4);
  });

  it('a remembered cursor past the end of a shrunken list is clamped to the last channel', async () => {
    openLive();
    await inList('Channel 0');
    down(9);
    await waitFor(() => expect(cursorIndex()).toBe(9));

    goTo('/elsewhere');
    // The source was read again meanwhile.
    rpcMock.handlers['catalog.channels'] = serve(Array.from({ length: 3 }, (_, i) => makeChannel(i)));
    act(() => queryClient.clear());
    goTo(-1);
    await inList('Channel 2');
    await waitFor(() => expect(cursorIndex()).toBe(2));
    rowButton(2)!.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    await waitFor(() => expect(fakes.recorded.playItem).toHaveLength(1));
    expect(fakes.recorded.playItem[0]).toMatchObject({ title: 'Channel 2' });
  });

  it('a different group starts at the top with its own cursor', async () => {
    openLive();
    await inList('Channel 0');
    down(3);
    await waitFor(() => expect(cursorIndex()).toBe(3));

    goTo('/s/src1/live/g1');
    await screen.findByRole('list', { name: 'News' });
    expect(cursorIndex()).toBe(0);
  });
});

describe('Live list: states', () => {
  it.each([
    { layout: 'list', channels: 500, height: LINE },
    // Few enough channels to stand as cards without a picture in the guide: 4 columns, 15 px apart.
    { layout: 'cards', channels: 12, height: cardHeight(Math.floor((1024 - 2 * 1024 * 0.045 - 3 * 15) / 4), { rem: 15, space: 15 }) },
  ])('loading shows what comes as $layout: skeletons as high as the channels', async ({ layout, channels, height }) => {
    localStorage.setItem('live.layout', layout);
    rpcMock.handlers['catalog.categories'] = () => [{ id: 'g1', sourceId: 'src1', contentType: 'live', name: 'News', hidden: false, itemCount: channels, position: 0 }];
    const ok = serve(Array.from({ length: channels }, (_, i) => makeChannel(i)));
    let release!: () => void;
    const answer = new Promise<void>((done) => (release = done));
    rpcMock.handlers['catalog.channels'] = async (a) => {
      await answer;
      return ok(a);
    };
    openLive();
    const loading = await screen.findByRole('status', { name: 'All channels' });
    expect(loading.getAttribute('aria-busy')).toBe('true');
    const places = [...loading.firstElementChild!.children] as HTMLElement[];
    expect(places.length).toBeGreaterThan(5);
    for (const place of places) expect(place.style.height).toBe(`${height}px`);
    release();
    await inList('Channel 0');
    expect(rowButton(0)!.closest<HTMLElement>('[role="presentation"]')!.style.height).toBe(`${height}px`);
  });

  it('a failed list shows the error and Retry loads it', async () => {
    let fail = true;
    const ok = serve(Array.from({ length: 20 }, (_, i) => makeChannel(i)));
    rpcMock.handlers['catalog.channels'] = (a) => {
      if (fail) throw new Error('Portal timed out');
      return ok(a);
    };
    openLive();
    expect(await screen.findByText('Portal timed out')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await inList('Channel 0')).toBeTruthy();
  });

  it('a source with no channels says so and links to Sources', async () => {
    rpcMock.handlers['catalog.categories'] = () => [];
    rpcMock.handlers['catalog.channels'] = serve([]);
    openLive();
    expect(await screen.findByText('No channels in this source')).toBeTruthy();
    expect(screen.getByRole('link', { name: /sources/i }).getAttribute('href')).toBe('/sources');
  });

  it('a search with no hits offers Clear search, which brings the list back', async () => {
    openLive();
    await inList('Channel 0');
    fireEvent.change(searchBox(), { target: { value: 'zzz' } });
    expect(await screen.findByText('No channels match "zzz"', undefined, { timeout: 4000 })).toBeTruthy();
    // Or the search of everything, which looks in the other sources and the guide too.
    expect(screen.getByTestId('search-everything-for').getAttribute('href')).toBe('/search?q=zzz');
    // The empty state's button (the input's own X is the first one).
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear search' }).at(-1)!);
    await waitFor(() => expect(within(list()).getByText('Channel 0')).toBeTruthy(), { timeout: 4000 });
    expect(searchBox().value).toBe('');
  });

  it('a new search keeps the old channels up (dimmed, busy) instead of flashing a skeleton', async () => {
    openLive();
    await inList('Channel 0');
    let release: () => void = () => undefined;
    const ok = rpcMock.handlers['catalog.channels']!;
    rpcMock.handlers['catalog.channels'] = (a) =>
      (a as { query: PageQuery }).query.search ? new Promise((res) => (release = () => res(ok(a)))) : ok(a);

    const busy = () => list().closest('[aria-busy="true"]');
    fireEvent.change(searchBox(), { target: { value: 'Channel 4' } });
    await waitFor(() => expect(busy()).toBeTruthy());
    expect(busy()!.className).toContain('opacity-60');
    expect(screen.queryByRole('status', { busy: true })).toBeNull();
    expect(within(list()).getByText('Channel 0')).toBeTruthy();

    act(() => release());
    await screen.findByRole('list', { name: 'Channels for "Channel 4"' });
    await inList('Channel 4');
    await waitFor(() => expect(busy()).toBeNull());
    expect(within(list()).queryByText('Channel 0')).toBeNull();

    // The same from one search to the next.
    fireEvent.change(searchBox(), { target: { value: 'Channel 42' } });
    await waitFor(() => expect(busy()).toBeTruthy());
    expect(within(list()).getByText('Channel 4')).toBeTruthy();
    act(() => release());
    await waitFor(() => expect(within(list()).queryByText('Channel 4')).toBeNull());
    expect(within(list()).getByText('Channel 42')).toBeTruthy();
    expect(busy()).toBeNull();
  });
});

describe('Live list: a number typed (v-live-10)', () => {
  const found = () => [...document.querySelectorAll('[data-testid="live-found"] [data-testid="channel-list"] [data-row-index]')].map((el) => el.getAttribute('aria-label'));

  it('the channel with that number comes first, once', async () => {
    rpcMock.handlers['catalog.channelByNumber'] = () => makeChannel(4);
    openLive();
    await inList('Channel 0');
    fireEvent.change(searchBox(), { target: { value: '5' } });
    await waitFor(() => expect(found().slice(0, 3)).toEqual(['5, Channel 4, News', '6, Channel 5, News', '16, Channel 15, News']));
  });

  it('is not named twice when it leads the matches anyway', async () => {
    rpcMock.handlers['catalog.channelByNumber'] = () => makeChannel(5);
    openLive();
    await inList('Channel 0');
    fireEvent.change(searchBox(), { target: { value: '5' } });
    await waitFor(() => expect(found().slice(0, 2)).toEqual(['6, Channel 5, News', '16, Channel 15, News']));
  });
});

describe('Live list: keyboard', () => {
  it('the search field is the page search ("/" and Ctrl+F); Escape clears it, a second Escape returns to the list cursor', async () => {
    openLive();
    await inList('Channel 0');
    rowButton(0)!.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await waitFor(() => expect(cursorIndex()).toBe(1));

    // The shell's "/" and Ctrl+F focus the page's data-page-search field (shell tests cover the keys).
    expect(searchBox().hasAttribute('data-page-search')).toBe(true);
    searchBox().focus();
    expect(document.activeElement).toBe(searchBox());
    fireEvent.change(searchBox(), { target: { value: 'abc' } });
    fireEvent.keyDown(searchBox(), { key: 'Escape' });
    expect(searchBox().value).toBe('');
    expect(document.activeElement).toBe(searchBox());
    fireEvent.keyDown(searchBox(), { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(rowButton(1)));
  });

  it('Enter in the search box moves to the first result', async () => {
    openLive();
    await inList('Channel 0');
    searchBox().focus();
    fireEvent.keyDown(searchBox(), { key: 'Enter' });
    expect(document.activeElement).toBe(rowButton(0));
  });

  it('Enter plays the row and focus stays on it', async () => {
    openLive();
    await inList('Channel 0');
    rowButton(0)!.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement).toBe(rowButton(2)));
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    await waitFor(() => expect(fakes.recorded.playItem).toHaveLength(1));
    expect(fakes.recorded.playItem[0]).toMatchObject({ title: 'Channel 2' });
    await waitFor(() => expect(rowButton(2)?.getAttribute('aria-current')).toBe('true'));
    expect(document.activeElement).toBe(rowButton(2));
  });

  it('the cursor follows the playing channel after a zap', async () => {
    openLive();
    await inList('Channel 0');
    rowButton(0)!.focus();
    act(() => {
      fakes.usePlayerStore.setState({
        source: { url: '', kind: 'hls', title: 'Channel 7', ref: makeChannel(7).ref, isLive: true, isRadio: false },
      });
    });
    await waitFor(() => expect(cursorIndex()).toBe(7));
    await waitFor(() => expect(document.activeElement).toBe(rowButton(7)));
  });
});

describe('Live list: 10k channels (SC7)', () => {
  // No wall-clock budgets: jsdom on a busy machine is too noisy for them. O(n) work shows up as an
  // unbounded DOM, oversized pages or extra queries, which are asserted instead.
  const N = 10_000;
  const all = Array.from({ length: N }, (_, i) => ({ ...makeChannel(i), name: `${['BBC', 'Sky', 'CNN', 'ESPN'][i % 4]} ${i}` }));

  it('renders, scrolls to the end and searches a 10k list, virtualized', async () => {
    rpcMock.handlers['catalog.channels'] = serve(all);
    rpcMock.handlers['catalog.categories'] = () => [{ id: 'g1', sourceId: 'src1', contentType: 'live', name: 'All', hidden: false, itemCount: N, position: 0 }];

    openLive();
    await inList('BBC 0');
    expect(screen.getByText('10,000 channels')).toBeTruthy();
    expect(list().querySelectorAll('[role="listitem"]').length).toBeLessThan(60);
    // First paint asks for the first page only, for the list and for the channel over it.
    await screen.findByTestId('live-hero');
    expect(new Set(rpcMock.calls.filter((c) => c.cmd === 'catalog.channels').map((c) => (c.args as { query: PageQuery }).query.offset))).toEqual(new Set([0]));

    // End: the last channel, fetched as one page, not 10k nodes. jsdom cannot scroll, so the
    // browser's scroll to the cursor is replayed by hand.
    rowButton(0)!.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    await scrollPage(N * LINE - 800);
    await waitFor(() => expect(rowButton(N - 1)?.textContent ?? '').toContain('ESPN 9999'));
    expect(cursorIndex()).toBe(N - 1);
    expect(list().querySelectorAll('[role="listitem"]').length).toBeLessThan(60);
    const offsets = rpcMock.calls.filter((c) => c.cmd === 'catalog.channels').map((c) => (c.args as { query: PageQuery }).query);
    for (const q of offsets) expect(q.limit).toBeLessThanOrEqual(120);
    // Jumping to the end fetched the pages at the two ends, not the 80 in between.
    expect(new Set(offsets.map((q) => q.offset)).size).toBeLessThanOrEqual(4);

    // Typing a burst of characters sends one debounced search, not one per key.
    const searches = () => rpcMock.calls.filter((c) => c.cmd === 'catalog.channels').map((c) => (c.args as { query: PageQuery }).query.search).filter(Boolean);
    const before = searches().length;
    for (const v of ['e', 'es', 'esp', 'espn', 'espn 99']) fireEvent.change(searchBox(), { target: { value: v } });
    const expected = all.filter((c) => c.name.toLowerCase().includes('espn 99')).length;
    await screen.findByText(`${expected} channels`, undefined, { timeout: 10_000 });
    expect(list().querySelectorAll('[role="listitem"]').length).toBeLessThan(60);
    expect(new Set(searches().slice(before))).toEqual(new Set(['espn 99']));
    // What is found starts at its first channel, wherever the list before it was.
    await scrollPage(0);
    expect(await inList('ESPN 99')).toBeTruthy();
  });
});

describe('Guide ribbon and guide page states', () => {
  const ribbon = (channel?: Channel) => (
    <EpgRibbon channel={channel} sourceKind="xtream" watchingLive={false} onPlayLive={() => undefined} onMapEpg={() => undefined} />
  );

  it('ribbon: no channel asks you to pick one', () => {
    renderAt('/', [{ path: '/', element: ribbon(undefined) }]);
    expect(screen.getByText('Pick a channel to see what is on')).toBeTruthy();
  });

  it('ribbon: loading shows a busy skeleton', async () => {
    rpcMock.handlers['epg.programs'] = () => new Promise(() => undefined);
    renderAt('/', [{ path: '/', element: ribbon(makeChannel(4)) }]);
    expect((await screen.findByLabelText('Loading guide')).getAttribute('aria-busy')).toBe('true');
  });

  it('ribbon: a failed guide shows the error and Retry asks again', async () => {
    let fail = true;
    rpcMock.handlers['epg.programs'] = () => {
      if (fail) throw new Error('Guide timed out');
      return [];
    };
    renderAt('/', [{ path: '/', element: ribbon(makeChannel(4)) }]);
    expect(await screen.findByText('Guide timed out')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    // L1-live-3: one line that does not repeat the channel name already shown above it.
    const note = await screen.findByTestId('ribbon-no-guide');
    expect(note.textContent).toContain('No guide data');
    expect(note.textContent).not.toContain('Channel 4');
    expect(screen.getByRole('button', { name: 'Match guide channel' })).toBeTruthy();
  });

  it('holding an arrow key asks the guide for nothing: what is on is known for the channels on screen', async () => {
    // A playlist has no short guide of its own to ask for the channels on screen meanwhile.
    rpcMock.handlers['sources.get'] = () => ({ id: 'src1', kind: 'm3u', name: 'Demo', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } });
    openLive();
    await inList('Channel 0');
    await screen.findByTestId('live-hero');
    rpcMock.calls.length = 0;
    rowButton(0)!.focus();
    for (let i = 0; i < 6; i++) fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await waitFor(() => expect(cursorIndex()).toBe(6));
    await new Promise((done) => setTimeout(done, 300));
    expect(rpcMock.calls.filter((c) => c.cmd.startsWith('epg.'))).toEqual([]);
  });

  it('guide page: no sources offers adding one; a failed channel list offers Retry', async () => {
    rpcMock.handlers['sources.list'] = () => [];
    renderAt('/epg', [{ path: '/epg', element: <EpgGridPage /> }]);
    expect(await screen.findByText('No sources yet')).toBeTruthy();
    expect(screen.getByText('Add a source first. Its TV guide shows up here.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add a source' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Import a backup' }).getAttribute('href')).toBe('/settings/backup');
    cleanup();

    baseHandlers();
    rpcMock.handlers['epg.grid'] = () => ({});
    rpcMock.handlers['catalog.channels'] = () => {
      throw new Error('Playlist not found (404)');
    };
    renderAt('/epg?source=src1', [{ path: '/epg', element: <EpgGridPage /> }]);
    expect(await screen.findByText('Playlist not found (404)', undefined, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
});

describe('Empty groups and group filter', () => {
  it('an empty group links back to all channels', async () => {
    rpcMock.handlers['catalog.channels'] = serve([]);
    openLive('/s/src1/live/g1');
    const title = await screen.findByText('This group has no channels');
    const link = within(title.parentElement!).getByRole('link', { name: 'All channels' });
    expect(link.getAttribute('href')).toBe('/s/src1/live');
  });

  it('a link to a group that no longer exists says the group is gone (v-live-13)', async () => {
    rpcMock.handlers['catalog.channels'] = serve([]);
    openLive('/s/src1/live/doesnotexist');
    const title = await screen.findByText('That group is gone');
    expect(screen.getByText('It may have been hidden or removed by the provider.')).toBeTruthy();
    expect(screen.queryByText('This group has no channels')).toBeNull();
    const state = title.parentElement!;
    expect(within(state).getByRole('link', { name: 'All channels' }).getAttribute('href')).toBe('/s/src1/live');
    expect(within(state).getByRole('button', { name: 'Manage visible groups…' })).toBeTruthy();
  });

  it('from an open group, the words typed over it look through all channels', async () => {
    rpcMock.handlers['catalog.channels'] = serve(Array.from({ length: 30 }, (_, i) => makeChannel(i)));
    openLive('/s/src1/live/g1');
    await inList('Channel 0');
    rpcMock.calls.length = 0;
    fireEvent.change(searchBox(), { target: { value: 'Channel 17' } });
    await screen.findByRole('list', { name: 'Channels for "Channel 17"' });
    expect(within(list()).getByText('Channel 17')).toBeTruthy();
    expect(within(list()).queryByText('Channel 0')).toBeNull();
    const asked = rpcMock.calls.filter((c) => c.cmd === 'catalog.channels').map((c) => c.args as { categoryId?: string });
    expect(asked.map((a) => a.categoryId)).toEqual([undefined]);
    // The group is where it was once the words are gone.
    expect(openChip()).toBeUndefined();
    fireEvent.change(searchBox(), { target: { value: '' } });
    await screen.findByRole('list', { name: 'News' });
    expect(openChip()).toBe('News');
    expect(address()).toBe('/s/src1/live/g1');
  });
});

describe('Live list: density and UI scale', () => {
  afterEach(() => setUiScaleState(1, 'comfortable'));
  const slot = (i: number) => rowButton(i)?.closest<HTMLElement>('[role="presentation"]');
  const compact = lineHeight({ rem: 15, space: 15 * 0.875 });

  it('compact density tightens the lines of the loading state', async () => {
    setUiScaleState(1, 'compact');
    localStorage.setItem('live.layout', 'list');
    rpcMock.handlers['catalog.channels'] = () => new Promise(() => undefined);
    openLive();
    const loading = await screen.findByRole('status', { name: 'All channels' });
    expect(compact).toBeLessThan(LINE);
    for (const place of [...loading.firstElementChild!.children] as HTMLElement[]) expect(place.style.height).toBe(`${compact}px`);
  });

  it('the lines follow a density or scale change without a remount', async () => {
    openLive();
    await inList('Channel 0');
    const first = rowButton(0);
    expect(slot(0)?.style.height).toBe(`${LINE}px`);

    act(() => setUiScaleState(1, 'compact'));
    await waitFor(() => expect(slot(0)?.style.height).toBe(`${compact}px`));
    // The next line starts where the tightened one ends.
    expect(slot(1)?.style.transform).toBe(`translateY(${compact}px)`);

    act(() => setUiScaleState(1.25, 'comfortable'));
    const large = lineHeight({ rem: 15 * 1.25, space: 15 * 1.25 });
    await waitFor(() => expect(slot(0)?.style.height).toBe(`${large}px`));
    expect(slot(1)?.style.transform).toBe(`translateY(${large}px)`);
    expect(rowButton(0)).toBe(first);
  });
});

describe('Ribbon list and group manager: density and UI scale', () => {
  afterEach(() => {
    cleanup();
    setUiScaleState(1, 'comfortable');
  });

  /** Each slot has the height `h` and starts h below the one before it, so the rem-sized text in it never overlaps the next. */
  function expectSlots(slots: HTMLElement[], h: number) {
    expect(slots.length).toBeGreaterThan(1);
    slots.forEach((slot, i) => {
      expect(slot.style.height, `row ${i} height`).toBe(`${h}px`);
      expect(slot.style.transform, `row ${i} offset`).toBe(`translateY(${i * h}px)`);
    });
  }

  it("the ribbon's list rows follow a density or scale change without a remount", async () => {
    const now = Date.now();
    rpcMock.handlers['settings.get'] = () => settings({ epgViewMode: 'list' });
    rpcMock.handlers['epg.programs'] = () => [
      program('Morning News', now - 30 * MINUTE, now + 30 * MINUTE),
      program('Midday Report', now + 30 * MINUTE, now + 90 * MINUTE),
      program('Evening Film', now + 90 * MINUTE, now + 3 * HOUR),
    ];
    renderAt('/', [{ path: '/', element: <EpgRibbon channel={makeChannel(1)} sourceKind="xtream" watchingLive onPlayLive={() => undefined} onMapEpg={() => undefined} /> }]);
    const list = await screen.findByRole('list', { name: 'List' }, { timeout: 10_000 });
    await within(list).findByText('Evening Film');
    const slots = () => within(list).getAllByRole('listitem');
    // 52 px at 100 %: a text-sm title over a text-xs line, with 16 px of room around them.
    expectSlots(slots(), 52);

    act(() => setUiScaleState(1.25, 'comfortable'));
    const large = scaleRowPx(52, 16, 1.25, 'comfortable');
    expect(large).toBeGreaterThan(52);
    expectSlots(slots(), large);

    act(() => setUiScaleState(1, 'compact'));
    const compact = scaleRowPx(52, 16, 1, 'compact');
    expect(compact).toBeLessThan(52);
    expectSlots(slots(), compact);
  });

  it("the group manager's rows follow the UI scale, and a density change while it is open", async () => {
    rpcMock.handlers['catalog.categories'] = () =>
      [1, 2, 3].map((i): Category => ({ id: `g${i}`, sourceId: 'src1', contentType: 'live', name: `Group ${i}`, hidden: false, itemCount: 10, position: i }));
    setUiScaleState(1.25, 'comfortable');
    renderAt('/', [{ path: '/', element: <ManageCategoriesDialog open onClose={() => undefined} sourceId="src1" contentType="live" /> }]);
    await screen.findByText('Group 3');
    const slots = () => ['Group 1', 'Group 2', 'Group 3'].map((name) => screen.getByText(name).closest('label')!);
    // 42 px at 100 %: a line of text and the switch, with 20 px of room around them.
    const large = scaleRowPx(42, 20, 1.25, 'comfortable');
    expect(large).toBeGreaterThan(42);
    expectSlots(slots(), large);

    act(() => setUiScaleState(1, 'compact'));
    const compact = scaleRowPx(42, 20, 1, 'compact');
    expect(compact).toBeLessThan(42);
    expectSlots(slots(), compact);
  });
});

describe('Up next in a gap in the guide (live3 follow-up)', () => {
  it('does not list again the programme the Now card already shows as up next', async () => {
    const now = Date.now();
    // A gap past the timeline's end: the card rests on "Off Air", the list starts after it.
    rpcMock.handlers['epg.programs'] = () => [program('Off Air', now + 6 * HOUR, now + 6 * HOUR + 10 * MINUTE), program('Classic Sitcom Marathon', now + 7 * HOUR, now + 8 * HOUR)];
    renderAt('/', [
      { path: '/', element: <EpgRibbon channel={makeChannel(1)} sourceKind="xtream" watchingLive onPlayLive={() => undefined} onMapEpg={() => undefined} details /> },
    ]);
    const list = await screen.findByTestId('up-next', {}, { timeout: 10_000 });
    expect(screen.getByTestId('ribbon-header').textContent).toContain('Off Air');
    expect(within(list).getByText('Classic Sitcom Marathon')).toBeTruthy();
    expect(within(list).queryByText('Off Air')).toBeNull();
  });
});
