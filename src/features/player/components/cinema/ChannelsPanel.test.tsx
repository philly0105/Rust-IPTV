import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';
import { DEFAULT_SETTINGS, itemKey, type Channel, type ItemRef } from '@/api/types';
import { scaleRowPx, setUiScaleState } from '@/ui/scale';

// The channels under the picture: they open on the one that plays, are walked by keyboard, and a pick keeps the list.

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const calls: { cmd: string; args: unknown }[] = [];
  return { handlers, calls };
});

vi.mock('@/api/transport', () => {
  const call = async (cmd: string, args?: unknown) => {
    rpcMock.calls.push({ cmd, args });
    // Playing a channel asks for more than the panel does: those answers are empty.
    return rpcMock.handlers[cmd]?.(args);
  };
  class RpcError extends Error {}
  return { rpc: call, rpcRaw: call, RpcError, isDesktop: false, proxiedUrl: (s: { url: string }) => s.url };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined }));

const { queryClient } = await import('@/api/query');
const { usePlayerStore, __resetPlayerForTests, setSettingsCache } = await import('../../store');
const { useMediaStore, resetMedia } = await import('../../media');
const { useHistoryStore } = await import('../../history');
const { __resetZapBannerForTests } = await import('../../zapBanner');
const { __resetInputModality } = await import('../../format');
const { PanelSheet } = await import('./PanelSheet');

const COUNT = 300;
const ROW = 66;
const HEIGHT = 520;
const channel = (i: number): Channel => ({
  ref: { sourceId: 's1', contentType: 'live', itemId: `c${i}` },
  name: `Channel ${i}`,
  number: i + 1,
  categoryId: i < 150 ? 'news' : 'sport',
  categoryName: i < 150 ? 'News' : 'Sport',
  url: `http://h/c${i}.m3u8`,
  isRadio: false,
});
const page = (items: Channel[], q: { offset: number; limit: number }) => ({ items: items.slice(q.offset, q.offset + q.limit), total: items.length, offset: q.offset, limit: q.limit });
const all = Array.from({ length: COUNT }, (_, i) => channel(i));

function play(i: number, more: object = {}) {
  act(() =>
    usePlayerStore.setState({
      source: { url: 'http://h/live.m3u8', kind: 'hls', title: `Channel ${i}`, isLive: true, isRadio: false, ref: channel(i).ref },
      mode: 'inline',
      status: 'playing',
      isWindowFilled: true,
      ...more,
    }),
  );
}

function mount() {
  act(() => useMediaStore.setState({ panel: 'channels' }));
  return render(
    <MemoryRouter initialEntries={['/watch']}>
      <Routes>
        <Route
          path="/watch"
          element={
            <div data-player-host="">
              <PanelSheet channelList />
            </div>
          }
        />
        <Route path="/live/archive/:sourceId/:channelId" element={<p>archive route</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

/** A tile's words: what is on, then its number and channel, then the time left. */
const words = (o: Element | null) =>
  Array.from(o?.querySelectorAll('[dir="auto"], .tabular') ?? [])
    .filter((e) => !e.closest('[data-ident]'))
    .map((e) => e.textContent)
    .filter(Boolean)
    .join('|');
const focusedName = () => (document.activeElement?.getAttribute('role') === 'option' ? words(document.activeElement) : document.activeElement?.tagName);
const list = () => screen.getByRole('listbox');
const search = () => screen.getByRole('searchbox');
const options = () => screen.getAllByRole('option').map(words);
const chips = () => within(screen.getByTestId('panel-scopes')).getAllByRole('button');
const chosen = () => chips().find((c) => c.getAttribute('aria-pressed') === 'true')?.textContent;
const asked = (cmd: string) => rpcMock.calls.filter((c) => c.cmd === cmd).map((c) => c.args);
const pagesAsked = () => (asked('catalog.channels') as { query: { offset: number } }[]).map((a) => a.query.offset / 100);
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

// jsdom has no layout: a list about eight rows high that really scrolls, one tile across unless a test says more.
let width = 0;
const restore: (() => void)[] = [];
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const box = (prop: 'offsetHeight' | 'offsetWidth' | 'clientHeight' | 'clientWidth' | 'scrollHeight', value: () => number) => {
    const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop);
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: value });
    restore.push(() => (before ? Object.defineProperty(HTMLElement.prototype, prop, before) : delete (HTMLElement.prototype as never)[prop]));
  };
  box('offsetHeight', () => HEIGHT);
  box('offsetWidth', () => 360);
  box('clientHeight', () => HEIGHT);
  box('clientWidth', () => width);
  box('scrollHeight', () => COUNT * ROW);
  const tops = new WeakMap<Element, number>();
  const top = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) {
      return tops.get(this) ?? 0;
    },
    set(this: Element, v: number) {
      tops.set(this, v);
    },
  });
  restore.push(() => top && Object.defineProperty(Element.prototype, 'scrollTop', top));
  const scrollTo = Element.prototype.scrollTo;
  Element.prototype.scrollTo = function (this: Element, opts?: ScrollToOptions | number) {
    // As a browser: a scroll to where it already is fires nothing.
    if (typeof opts !== 'object' || opts.top === undefined || opts.top === this.scrollTop) return;
    this.scrollTop = opts.top;
    this.dispatchEvent(new Event('scroll'));
  } as typeof Element.prototype.scrollTo;
  restore.push(() => (Element.prototype.scrollTo = scrollTo));
});
afterAll(() => restore.forEach((r) => r()));

beforeEach(() => {
  width = 0;
  setUiScaleState(1, 'comfortable');
  __resetPlayerForTests();
  __resetZapBannerForTests();
  __resetInputModality();
  resetMedia();
  queryClient.clear();
  useHistoryStore.setState({ entries: [], open: false });
  for (const k of Object.keys(rpcMock.handlers)) delete rpcMock.handlers[k];
  rpcMock.calls.length = 0;
  rpcMock.handlers['catalog.channels'] = (a) => {
    const { categoryId, query } = a as { categoryId?: string; query: { offset: number; limit: number; search?: string } };
    const rows = all.filter((c) => (!categoryId || c.categoryId === categoryId) && (!query.search || c.name.includes(query.search)));
    return page(rows, query);
  };
  rpcMock.handlers['catalog.categories'] = () => [
    { id: 'news', name: 'News' },
    { id: 'sport', name: 'Sport' },
  ];
  rpcMock.handlers['catalog.item'] = (a) => channel(Number((a as { ref: ItemRef }).ref.itemId.slice(1)));
  rpcMock.handlers['catalog.items'] = (a) => (a as { refs: ItemRef[] }).refs.map((r) => ({ item: channel(Number(r.itemId.slice(1))) }));
  rpcMock.handlers['settings.get'] = () => DEFAULT_SETTINGS;
  rpcMock.handlers['sources.get'] = () => ({ id: 's1', kind: 'm3u', name: 'Panel' });
  rpcMock.handlers['epg.nowNext'] = () => ({});
  rpcMock.handlers['parental.status'] = () => ({ enabled: false, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
});
afterEach(() => {
  cleanup();
  setSettingsCache(null);
});

describe('the channels panel by keyboard (L3-player-6)', () => {
  it('opens on the playing channel: its tile is in view, says so and has focus', async () => {
    play(250);
    mount();
    await waitFor(() => expect(focusedName()).toContain('Channel 250'));
    expect(document.activeElement?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement?.getAttribute('aria-current')).toBe('true');
    expect(document.activeElement?.getAttribute('tabindex')).toBe('0');
    // Centred in the list, not at the top.
    expect(list().scrollTop).toBeGreaterThan(200 * ROW);
    // Its number put it on page 2 at once: no walk through the pages before it.
    expect(pagesAsked()).not.toContain(1);
  });

  it('arrows, Page Up/Down, Home and End walk the tiles; Up from the top goes to the search field and Down comes back', async () => {
    play(5);
    mount();
    await waitFor(() => expect(focusedName()).toContain('Channel 5'));
    press('ArrowDown');
    await waitFor(() => expect(focusedName()).toContain('Channel 6'));
    // A page is what shows, less one row to keep one's place.
    press('PageDown');
    await waitFor(() => expect(focusedName()).toContain('Channel 12'));
    press('PageUp');
    await waitFor(() => expect(focusedName()).toContain('Channel 6'));
    press('End');
    await waitFor(() => expect(focusedName()).toContain('Channel 299'));
    press('Home');
    await waitFor(() => expect(focusedName()).toBe('Channel 0|1'));
    // One roving tab stop.
    expect(screen.getAllByRole('option').filter((o) => o.tabIndex === 0)).toHaveLength(1);

    expect(press('ArrowUp')).toBe(false);
    expect(document.activeElement).toBe(search());
    expect(press('ArrowDown')).toBe(false);
    await waitFor(() => expect(focusedName()).toBe('Channel 0|1'));
  });

  it('several tiles across: up and down keep the column, left and right step one', async () => {
    width = 1200;
    play(5);
    mount();
    await waitFor(() => expect(focusedName()).toContain('Channel 5'));
    press('ArrowDown');
    await waitFor(() => expect(focusedName()).toContain('Channel 9'));
    press('ArrowRight');
    await waitFor(() => expect(focusedName()).toContain('Channel 10'));
    press('ArrowLeft');
    press('ArrowUp');
    await waitFor(() => expect(focusedName()).toContain('Channel 5'));
    press('ArrowUp');
    await waitFor(() => expect(focusedName()).toContain('Channel 1'));
    press('ArrowUp');
    expect(document.activeElement).toBe(search());
  });

  it('right to left, left is the next tile', async () => {
    width = 1200;
    play(5);
    const { container } = mount();
    container.dir = 'rtl';
    list().style.direction = 'rtl';
    await waitFor(() => expect(focusedName()).toContain('Channel 5'));
    press('ArrowLeft');
    await waitFor(() => expect(focusedName()).toContain('Channel 6'));
  });

  it('typing on a tile goes to the search field', async () => {
    play(5);
    mount();
    await waitFor(() => expect(focusedName()).toContain('Channel 5'));
    press('n');
    expect(document.activeElement).toBe(search());
  });

  it('a channel not in the list leaves focus on the search field', async () => {
    const other: ItemRef = { sourceId: 's1', contentType: 'live', itemId: 'other' };
    rpcMock.handlers['catalog.item'] = () => ({ ...channel(0), ref: other, number: 1000 });
    play(0, { source: { url: 'http://h/x.m3u8', kind: 'hls', title: 'Other', isLive: true, isRadio: false, ref: other } });
    mount();
    await waitFor(() => expect(document.activeElement).toBe(search()));
    // Down from the search field enters the list at the first tile in view.
    press('ArrowDown');
    await waitFor(() => expect(focusedName()).toBe('Channel 0|1'));
  });

  it('never takes the focus out of the page around the player', async () => {
    play(5);
    const outside = document.createElement('input');
    document.body.append(outside);
    outside.focus();
    try {
      mount();
      await waitFor(() => expect(options().some((o) => o.startsWith('Channel 5'))).toBe(true));
      await act(() => new Promise((r) => setTimeout(r, 30)));
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });
});

describe('the channels panel: what a pick does', () => {
  it('plays the channel, keeps the panel open for the next, and channel up and down walk the list it was picked from', async () => {
    play(5);
    mount();
    await waitFor(() => expect(focusedName()).toContain('Channel 5'));
    fireEvent.click(chips().find((c) => c.textContent === 'Sport')!);
    await waitFor(() => expect(options()[0]).toMatch(/^Channel 150/));
    fireEvent.click(screen.getAllByRole('option')[2]!);
    await waitFor(() => expect(usePlayerStore.getState().source?.ref?.itemId).toBe('c152'));
    await waitFor(() => expect(usePlayerStore.getState().zapContext).toMatchObject({ sourceId: 's1', categoryId: 'sport' }));
    expect(useMediaStore.getState().panel).toBe('channels');
  });

  it('the playing one closes the panel and starts nothing again', async () => {
    play(5);
    mount();
    await waitFor(() => expect(focusedName()).toContain('Channel 5'));
    rpcMock.calls.length = 0;
    fireEvent.click(document.activeElement!);
    expect(useMediaStore.getState().panel).toBeNull();
    expect(rpcMock.calls.map((c) => c.cmd).filter((c) => /streamUrl|resolve/i.test(c))).toEqual([]);
  });

  it('lists the channel list being walked (not the whole source) in its order, and plays without leaving it', async () => {
    const entry = (c: Channel, position: number, available = true) => ({ ref: c.ref, snapshot: { title: c.name }, channel: available ? c : undefined, available, position, addedAt: '' });
    const zulu: Channel = { ...channel(9), ref: { sourceId: 's2', contentType: 'live', itemId: 'c9' }, name: 'Zulu News' };
    rpcMock.handlers['lists.items'] = () => [entry(zulu, 0), entry(channel(5), 1), entry(channel(7), 2, false)];
    rpcMock.handlers['lists.list'] = () => [{ id: 'list-7', name: 'Mornings' }];
    play(5, { zapContext: { sourceId: 's1', listId: 'list-7' } });
    mount();
    // List order, across sources; the dropped channel is left out.
    await waitFor(() => expect(options()).toEqual([expect.stringMatching(/^Zulu News/), expect.stringMatching(/^Channel 5/)]));
    await waitFor(() => expect(chosen()).toBe('Mornings'));
    expect(asked('catalog.channels')).toEqual([]);
    fireEvent.click(screen.getByRole('option', { name: /Zulu News/ }));
    await waitFor(() => expect(usePlayerStore.getState().source?.ref?.itemId).toBe('c9'));
    expect(usePlayerStore.getState().zapContext?.listId).toBe('list-7');
  });

  it('the channels watched before are a list of their own, in the order they were watched', async () => {
    const entries = [5, 40, 12].map((i) => ({ key: itemKey(channel(i).ref), ref: channel(i).ref, title: `Channel ${i}`, isRadio: false }));
    act(() => useHistoryStore.setState({ entries, open: true }));
    play(5);
    mount();
    await waitFor(() => expect(options()).toEqual([expect.stringMatching(/^Channel 5/), expect.stringMatching(/^Channel 40/), expect.stringMatching(/^Channel 12/)]));
    expect(chosen()).toBe('Recently watched');
    // Another list is one press away, and says goodbye to the history.
    fireEvent.click(chips().find((c) => c.textContent === 'All channels')!);
    expect(useHistoryStore.getState().open).toBe(false);
    expect(chosen()).toBe('All channels');
  });

  it('asked for with only the playing channel in it, that list still has its name over it', async () => {
    act(() => useHistoryStore.setState({ entries: [{ key: itemKey(channel(5).ref), ref: channel(5).ref, title: 'Channel 5', isRadio: false }], open: true }));
    play(5);
    mount();
    await waitFor(() => expect(options()).toEqual([expect.stringMatching(/^Channel 5/)]));
    expect(chosen()).toBe('Recently watched');
  });
});

describe('the channels panel: search', () => {
  it('Enter in a search plays its first result', async () => {
    play(5);
    mount();
    await waitFor(() => expect(focusedName()).toContain('Channel 5'));
    fireEvent.change(search(), { target: { value: 'Channel 42' } });
    await waitFor(() => expect(options()).toEqual([expect.stringContaining('Channel 42')]));
    fireEvent.keyDown(search(), { key: 'Enter' });
    await waitFor(() => expect(usePlayerStore.getState().source?.ref?.itemId).toBe('c42'));
  });

  it('one that finds nothing names what it looked for, and one press looks in every channel', async () => {
    play(5, { zapContext: { sourceId: 's1', categoryId: 'sport' } });
    mount();
    await waitFor(() => expect(options().length).toBeGreaterThan(0));
    expect(chosen()).toBe('Sport');
    fireEvent.change(search(), { target: { value: 'Channel 42' } });
    expect(await screen.findByText('No channels match “Channel 42”')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Search all channels' }));
    await waitFor(() => expect(options()).toEqual([expect.stringContaining('Channel 42')]));
  });

  it('an empty group says so plainly, and a list that cannot be read says that', async () => {
    rpcMock.handlers['catalog.channels'] = (a) => page([], (a as { query: { offset: number; limit: number } }).query);
    play(5);
    mount();
    expect(await screen.findByText('No channels to show')).toBeTruthy();
    cleanup();
    rpcMock.handlers['catalog.channels'] = () => {
      throw new Error('locked database');
    };
    mount();
    expect(await screen.findByText('Channels could not be loaded')).toBeTruthy();
  });

  it('a provider with more groups than chips still offers the one being watched', async () => {
    rpcMock.handlers['catalog.categories'] = () => Array.from({ length: 900 }, (_, i) => ({ id: `g${i}`, name: `Group ${i}` }));
    play(5, { zapContext: { sourceId: 's1', categoryId: 'g777' } });
    mount();
    await waitFor(() => expect(chosen()).toBe('Group 777'));
    expect(chips().length).toBeLessThan(80);
  });
});

describe('the channels panel: names and guide', () => {
  it('names channels as plain text does, the country tag after the name, or without it', async () => {
    rpcMock.handlers['catalog.channels'] = (a) => page(all.slice(0, 3).map((c) => ({ ...c, name: `US| ${c.name}` })), (a as { query: { offset: number; limit: number } }).query);
    play(1);
    mount();
    await waitFor(() => expect(options()[0]).toBe('Channel 0 (US)|1'));
    cleanup();
    setSettingsCache({ ...DEFAULT_SETTINGS, stripCountryPrefix: true });
    mount();
    await waitFor(() => expect(options()[0]).toBe('Channel 0|1'));
  });

  it('shows what is on now: XMLTV first, the provider short guide where XMLTV has nothing', async () => {
    const now = Date.now();
    const p = (title: string) => ({ channelId: 'x', title, start: new Date(now - 600_000).toISOString(), end: new Date(now + 600_000).toISOString() });
    rpcMock.handlers['sources.get'] = () => ({ id: 's1', kind: 'xtream', name: 'Panel' });
    rpcMock.handlers['catalog.channels'] = (a) => page(all.slice(0, 3), (a as { query: { offset: number; limit: number } }).query);
    rpcMock.handlers['epg.nowNext'] = () => ({ [itemKey(channel(0).ref)]: { now: p('Xml news') } });
    rpcMock.handlers['epg.shortEpg'] = (a) => ((a as { ref: ItemRef }).ref.itemId === 'c1' ? [p('Provider film')] : []);
    play(0);
    mount();
    await waitFor(() => expect(options().slice(0, 2)).toEqual(['Xml news|1  Channel 0|10m left', 'Provider film|2  Channel 1|10m left']));
    // Only the tiles XMLTV left empty went to the provider.
    expect((asked('epg.shortEpg') as { ref: ItemRef }[]).map((a) => a.ref.itemId).sort()).toEqual(['c1', 'c2']);
    // Titles only (L3-serve-ui-9): no programme descriptions over the wire.
    const guide = asked('epg.nowNext').filter((a) => (a as { refs: ItemRef[] }).refs.length === 3);
    expect(guide.length).toBeGreaterThan(0);
    for (const a of guide) expect(a).toMatchObject({ withDescription: false });
  });

  it('opens the archive of the playing channel, which closes the full window; a channel without one offers none', async () => {
    rpcMock.handlers['sources.get'] = () => ({ id: 's1', kind: 'xtream', name: 'Panel' });
    rpcMock.handlers['catalog.item'] = () => ({ ...channel(0), archive: { enabled: true, durationHours: 24 } });
    play(0);
    mount();
    // The live pages' name for it, not "Browse archive".
    const button = within(await screen.findByTestId('panel-browse-archive')).getByRole('button', { name: 'Browse catch-up' });
    fireEvent.click(button);
    expect(await screen.findByText('archive route')).toBeTruthy();
    expect(usePlayerStore.getState().isWindowFilled).toBe(false);

    cleanup();
    queryClient.clear();
    rpcMock.handlers['catalog.item'] = () => channel(1);
    play(1);
    mount();
    await waitFor(() => expect(options().length).toBeGreaterThan(0));
    expect(screen.queryByTestId('panel-browse-archive')).toBeNull();
  });
});

describe('the channels panel: tiles and the UI scale', () => {
  /** The rows in order: each has the height `h` and starts h below the one before it. */
  function expectSlots(h: number) {
    const slots = [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((o) => o.parentElement!);
    expect(slots.length).toBeGreaterThan(1);
    for (const slot of slots) {
      const i = Number(slot.querySelector<HTMLElement>('[data-index]')!.dataset.index);
      expect(slot.style.height, `row ${i} height`).toBe(`${h}px`);
      expect(slot.style.top, `row ${i} top`).toBe(`${i * h}px`);
    }
  }

  it('follow a new scale or density while the panel stays open, so the rem-sized tiles never overlap', async () => {
    play(5);
    mount();
    await waitFor(() => expect(focusedName()).toContain('Channel 5'));
    expectSlots(ROW);

    act(() => setUiScaleState(1.25, 'comfortable'));
    const large = scaleRowPx(ROW, 14, 1.25, 'comfortable');
    expect(large).toBeGreaterThan(ROW);
    expectSlots(large);

    act(() => setUiScaleState(1, 'compact'));
    const compact = scaleRowPx(ROW, 14, 1, 'compact');
    expect(compact).toBeLessThan(ROW);
    expectSlots(compact);
  });
});
