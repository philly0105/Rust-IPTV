/**
 * The guide's row of tools (whose channels, which day, search, genres, a menu for the rest), with
 * what a phone has in the header instead, and the channel row menu (C2): right click or the
 * context-menu key / Shift+F10 opens the Live page's channel entries, including Rename and Hide.
 */
import { cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Category, Channel, Page, PageQuery } from '@/api/types';
import { registerRenameHost, useRenameStore } from '@/features/channeledit/store';
import { useToastStore } from '@/ui';

import { EpgGridPage } from '../../components/EpgGridPage';
import { dayName, defaultStart, jumpDayName, viewLead } from '../layout';
import { preloadScopePickerList } from '../../components/ScopePicker';
import { DAY, formatClock, formatDay, HOUR } from '../../lib/epgTime';
import { HeaderSlot, lastHeader } from '../../test/fakes';
import { createRpcMock, installDomStubs, makeChannel, pickMore, renderGuide, router, settings } from './harness';

const rpcMock = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import('./harness')['createRpcMock']> }));
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<object>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  isDesktop: true,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined, getConnectionState: () => 'closed' }));
vi.mock('@/shell', async () => await import('../../test/fakes'));
vi.mock('@/features/player', async () => await import('../../test/fakes'));
vi.mock('@/features/player/remote', async () => await import('../../test/fakes'));

rpcMock.current = createRpcMock();
const rpc = rpcMock.current;

const CHANNELS = Array.from({ length: 40 }, (_, i) => makeChannel(i));
const cat = (id: string, name: string, itemCount: number): Category => ({ id, sourceId: 'src1', contentType: 'live', name, hidden: false, itemCount, position: 0 });

vi.setConfig({ testTimeout: 20_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 4000 });
});
beforeEach(() => {
  rpc.reset();
  const h = rpc.handlers;
  h['sources.list'] = () => [{ id: 'src1', kind: 'm3u', name: 'Demo', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } }];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['catalog.categories'] = () => [cat('g1', 'News', CHANNELS.length)];
  h['catalog.channels'] = (a) => {
    const { query: q } = a as { query: PageQuery };
    return { items: CHANNELS.slice(q.offset, q.offset + q.limit), total: CHANNELS.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
  h['epg.grid'] = (a) => Object.fromEntries((a as { refs: Channel['ref'][] }).refs.map((r) => [`${r.sourceId}|${r.contentType}|${r.itemId}`, []]));
  h['epg.sources'] = () => [{ url: 'http://x/epg.xml', status: 'ok', programCount: 100, channelCount: 10, enabled: true, origin: 'settings' }];
  h['epg.search'] = () => [];
  h['reminders.list'] = () => [];
  h['recordings.list'] = () => [];
  h['recordings.rules'] = () => [];
  h['recordings.capabilities'] = () => ({ supported: true });
  h['channels.edits'] = () => [];
  useToastStore.setState({ toasts: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const GRID = [
  {
    path: '/epg',
    element: (
      <>
        <HeaderSlot />
        <EpgGridPage />
      </>
    ),
  },
];

const firstRow = () => waitFor(() => expect(document.querySelector('[data-channel-row="0"]')?.textContent).toContain('Channel 0'));
async function openGuide(at = defaultStart(Date.now())) {
  renderGuide({ path: `/epg?source=src1&at=${at}`, routes: GRID });
  await firstRow();
  return at;
}

describe('the row of tools', () => {
  const tools = () => within(screen.getByTestId('guide-tools'));
  const days = () => tools().getByRole('group', { name: 'Guide time' });
  const names = (el: HTMLElement) => within(el).getAllByRole('button').map((b) => b.textContent);
  /** Mid morning, so every day of the row is there, whenever the tests run. */
  const morning = () => {
    const at = new Date();
    at.setHours(10, 20, 0, 0);
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
    vi.setSystemTime(at);
    return at.getTime();
  };

  it('has whose channels, the days, the search, the genres, a menu, the day on screen and a step either way', async () => {
    await openGuide();
    expect(tools().getByRole('combobox', { name: 'Channels' }).textContent).toBe('All channels');
    expect(days()).toBeTruthy();
    expect(tools().getByRole('searchbox', { name: 'Search the guide' })).toBeTruthy();
    expect(tools().getByRole('combobox', { name: 'Filter by genre' })).toBeTruthy();
    for (const name of ['More actions', 'Earlier', 'Later']) expect(tools().getByRole('button', { name })).toBeTruthy();
    // Nothing of it in the header as well.
    expect(lastHeader()!.search).toBeUndefined();
    expect(screen.queryByTestId('header-actions')).toBeNull();
  });

  it('names the day on screen, reads its times out after it, and opens Jump to date and time', async () => {
    const at = await openGuide();
    const label = screen.getByTestId('guide-window');
    // The visible day leads the accessible name (WCAG 2.5.3); the times are on the ruler right under it.
    const day = dayName(viewLead(at), Date.now(), 'en');
    expect(label.firstChild!.textContent).toBe(day);
    expect(label.querySelector('.sr-only')!.textContent).toMatch(/, Jump to date and time$/);
    expect(screen.getByRole('button', { name: new RegExp(`^${day}, ${formatDay(at, 'en')} ${formatClock(at, 'en').replace(/ [AP]M$/, '')}`) })).toBe(label);
    // As wide as the longest of Yesterday, Today and Tomorrow, so no tool moves at midnight.
    expect(label.style.minWidth).toBe(`calc(${'Yesterday'.length}ch + 1.5rem)`);
    fireEvent.click(label);
    expect(await screen.findByTestId('guide-jump')).toBeTruthy();
  });

  it('goes to a day, marks the one on screen, and comes back to now', async () => {
    const now = morning();
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await firstRow();
    expect(names(days())).toEqual(['Yesterday', 'Now', 'Tonight', 'Tomorrow', ...[2, 3].map((d) => jumpDayName(now + d * DAY, now, 'en'))]);
    const pressed = () => within(days()).getAllByRole('button', { pressed: true }).map((b) => b.textContent);
    await waitFor(() => expect(pressed()).toEqual(['Now']));
    const shown = () => new Date(Number(screen.getByTestId('epg-grid').dataset.viewAt));
    for (const [name, hour] of [['Tomorrow', 18], ['Tonight', 20], ['Yesterday', 18]] as const) {
      fireEvent.click(within(days()).getByRole('button', { name }));
      await waitFor(() => expect(pressed()).toEqual([name]));
      expect(shown().getHours()).toBe(hour);
    }
    fireEvent.click(within(days()).getByRole('button', { name: 'Now' }));
    await waitFor(() => expect(pressed()).toEqual(['Now']));
    expect(Math.abs(shown().getTime() - now)).toBeLessThan(HOUR);
  });

  it('a long group name takes a second line before it is cut', async () => {
    rpc.handlers['catalog.categories'] = () => [cat('g1', 'US| SPORTS', 20), cat('g2', 'US| SPORTS BACKUP', 20)];
    renderGuide({ path: `/epg?source=src1&category=g2&at=${defaultStart(Date.now())}`, routes: GRID });
    await firstRow();
    const scope = screen.getByTestId('guide-scope');
    // The group reads as the groups list draws it: the name, the place's tag after it (live4 follow-up).
    await waitFor(() => expect(within(scope).getByText('SPORTS BACKUP (US)')).toBeTruthy());
    expect(within(scope).getByTestId('channel-name-tag').textContent).toBe('US');
    const name = scope.querySelector<HTMLElement>('[aria-hidden="true"]:has([data-testid="channel-name-tag"])')!;
    expect(name.className).not.toContain('truncate');
    expect(name.className.split(' ')).toEqual(expect.arrayContaining(['line-clamp-2', 'break-words']));
  });

  it('offers the sources in the scope only when there are several', async () => {
    await preloadScopePickerList();
    const open = () => {
      fireEvent.click(tools().getByRole('combobox', { name: 'Channels' }));
      return within(screen.getByTestId('guide-scope-popover'));
    };
    await openGuide();
    expect(open().queryByRole('option', { name: /^Demo/ })).toBeNull();
    cleanup();

    const src = (id: string, name: string) => ({ id, kind: 'm3u', name, channelCount: CHANNELS.length, epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } });
    rpc.handlers['sources.list'] = () => [src('src1', 'Demo'), src('src2', 'Second')];
    await openGuide();
    // Which one this is stands in the grid's corner.
    expect(within(screen.getByTestId('epg-grid')).getByText('Demo')).toBeTruthy();
    const list = open();
    expect(list.getByRole('option', { name: /^Demo/ })).toBeTruthy();
    fireEvent.click(list.getByRole('option', { name: /^Second/ }));
    await waitFor(() => expect(router.location?.search).toContain('source=src2'));
  });

  it('with no sources the page still has its name, and no field to search', async () => {
    rpc.handlers['sources.list'] = () => [];
    renderGuide({ path: '/epg', routes: GRID });
    await screen.findByText('No sources yet');
    await waitFor(() => expect(lastHeader()).toMatchObject({ title: 'TV guide' }));
    expect(lastHeader()!.search).toBeUndefined();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  describe('on a phone', () => {
    beforeEach(() => {
      const original = window.matchMedia;
      vi.spyOn(window, 'matchMedia').mockImplementation((q) => ({ ...original(q), matches: false }));
    });
    const header = () => within(screen.getByTestId('page-head'));

    it('is the scope and the days; the search, the genres and the menu are in the header', async () => {
      await openGuide();
      expect(tools().getByRole('combobox', { name: 'Channels' })).toBeTruthy();
      expect(names(days())).toEqual(expect.arrayContaining(['Yesterday', 'Now', 'Tomorrow']));
      expect(tools().queryByRole('searchbox')).toBeNull();
      for (const name of ['More actions', 'Earlier', 'Later']) expect(tools().queryByRole('button', { name })).toBeNull();
      // The shell's `/` and Ctrl+F reach it as the page's search field (shell tests cover the keys;
      // the header's folded field unfolds as it takes focus).
      expect(header().getByRole('searchbox', { name: 'Search the guide' }).hasAttribute('data-shell-search')).toBe(true);
      // Every day is still reachable.
      fireEvent.click(header().getByRole('button', { name: 'More actions' }));
      fireEvent.click(screen.getByRole('menuitem', { name: /^Jump to date and time/ }));
      expect(await screen.findByTestId('guide-jump')).toBeTruthy();
    });

    it('the genre filter is a picker in the header, and the genre chosen a chip in the row', async () => {
      await preloadScopePickerList();
      localStorage.removeItem('guide.genreFilter');
      await openGuide();
      expect(tools().queryByRole('combobox', { name: 'Filter by genre' })).toBeNull();
      const picker = () => header().getByRole('combobox', { name: 'Filter by genre' });
      expect(picker().textContent).toBe('All genres');
      fireEvent.click(picker());
      fireEvent.click(await screen.findByRole('option', { name: 'Sports' }));
      // Chosen: the picker names the genre to screen readers and turns pale; the row shows it as a pressed chip (v-guide-15).
      await waitFor(() => expect(picker().textContent).toBe('Sports'));
      expect(picker().hasAttribute('data-on')).toBe(true);
      expect(localStorage.getItem('guide.genreFilter')).toBe('sports');
      expect(tools().getByRole('button', { name: 'Sports', pressed: true })).toBeTruthy();
      // A tap on the chip ends it.
      fireEvent.click(tools().getByRole('button', { name: 'Sports' }));
      await waitFor(() => expect(localStorage.getItem('guide.genreFilter')).toBeNull());
      expect(picker().hasAttribute('data-on')).toBe(false);
    });

    it('the time scale is in the menu, as elsewhere', async () => {
      localStorage.removeItem('tsrust.guideZoom');
      await openGuide();
      await pickMore('Zoom out');
      await waitFor(() => expect(localStorage.getItem('tsrust.guideZoom')).toBe('1'));
      await pickMore('Zoom in');
      await waitFor(() => expect(localStorage.getItem('tsrust.guideZoom')).toBe('2'));
    });
  });
});

describe('the channel row menu (C2)', () => {
  const menu = () => screen.getByRole('menu');
  const item = (name: string) => within(menu()).getByRole('menuitem', { name });

  it('right click on a row offers play, multi-view, lists, rename and hide, with no key hints the guide does not bind', async () => {
    await openGuide();
    fireEvent.contextMenu(screen.getByText('Channel 2'));
    expect(menu().getAttribute('aria-label')).toBe('Channel 2');
    for (const name of ['Play', 'Add to multi-view', 'Add to list…', 'Rename…', 'Hide channel']) expect(item(name)).toBeTruthy();
    expect(menu().textContent).not.toContain('F2');
    expect(menu().textContent).not.toMatch(/Shift/i);
  });

  it('Rename… opens the rename dialog for that row’s channel', async () => {
    const unregister = registerRenameHost();
    try {
      await openGuide();
      fireEvent.contextMenu(screen.getByText('Channel 3'));
      fireEvent.click(item('Rename…'));
      expect(useRenameStore.getState().request?.channel.ref).toEqual(CHANNELS[3]!.ref);
      expect(screen.queryByRole('menu')).toBeNull();
    } finally {
      unregister();
    }
  });

  it('Hide channel hides that row’s channel through channels.setHidden', async () => {
    rpc.handlers['channels.setHidden'] = () => null;
    await openGuide();
    fireEvent.contextMenu(screen.getByText('Channel 4'));
    fireEvent.click(item('Hide channel'));
    await waitFor(() => expect(rpc.of('channels.setHidden')).toEqual([{ refs: [CHANNELS[4]!.ref], hidden: true }]));
  });

  it('the context-menu key and Shift+F10 open the cursor row’s menu from the keyboard; Escape closes it', async () => {
    await openGuide();
    const grid = screen.getByTestId('epg-grid');
    fireEvent.keyDown(grid, { key: 'ContextMenu' });
    expect(menu().getAttribute('aria-label')).toBe('Channel 0');
    expect(item('Rename…')).toBeTruthy();
    fireEvent.keyDown(menu(), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    fireEvent.keyDown(grid, { key: 'F10', shiftKey: true });
    expect(menu().getAttribute('aria-label')).toBe('Channel 1');
  });
});
