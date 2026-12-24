/**
 * The card a poster opens into (OpenTitle.tsx) and Play from it (useStartTitle.ts): it says what the
 * title is and where Play starts from what the app holds already, never with a request of its own to
 * the provider; Play starts it there, in the whole window; and a press beside the buttons opens the
 * title's page.
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Episode, ItemRef, PlaybackPosition, Season, SeriesDetail, SeriesItem, VodDetail, VodItem } from '@/api/types';

import { createRpcMock, i18n, installDomStubs } from './harness';

const rpcMock = createRpcMock();
const asked = vi.hoisted(() => ({ played: [] as Record<string, unknown>[], fail: false, room: [] as unknown[] }));
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined, onConnectionState: () => () => undefined }));
vi.mock('@/shell/playFromShell', () => ({
  playFromShell: async (args: Record<string, unknown>) => {
    if (asked.fail) throw new Error('the panel refused');
    asked.played.push(args);
  },
}));
vi.mock('@/shell/ambient', async (orig) => ({ ...(await orig<typeof import('@/shell/ambient')>()), focusRoom: (art: unknown) => void asked.room.push(art) }));

const { OpenTitle, titleArt, titleOf, useOpenTitles } = await import('../components/OpenTitle');
const { movieDetailQuery, seriesDetailQuery } = await import('../hooks/queries');
const { useToastStore } = await import('@/ui');

const FILM: ItemRef = { sourceId: 's1', contentType: 'movie', itemId: '9' };
const SHOW: ItemRef = { sourceId: 's1', contentType: 'series', itemId: '70' };
const BOX = { index: 0, width: 180, height: 270, wide: 480, shift: 0, x: 0, y: 0 };
const film = (over: Partial<VodItem> = {}): VodItem =>
  ({ ref: FILM, title: 'Fathom (2024)', titleBase: 'Fathom', year: 2024, rating: 8.1, genres: ['Drama', 'Sea'], posterUrl: 'http://img.test/p.jpg', categoryId: '3', ...over }) as VodItem;
const episode = (season: number, n: number): Episode => ({ id: `e${season}${n}`, season, episode: n, title: `Part ${n}` }) as Episode;
const SEASONS = [
  { number: 1, name: 'Season 1', episodes: [episode(1, 1), episode(1, 2)] },
  { number: 2, name: 'Season 2', episodes: [episode(2, 1)] },
] as Season[];
const more = { cast: [], backdrops: [], providerDetailsUnavailable: false };
const showDetail = (seasons = SEASONS): SeriesDetail => ({ item: { ref: SHOW, title: 'Quiet Coast' } as SeriesItem, seasons, ...more });
const filmDetail = (over: Partial<VodItem>): VodDetail => ({ item: film(over), ...more });
const position = (ref: ItemRef, at: number, of: number, over: Partial<PlaybackPosition> = {}): PlaybackPosition =>
  ({ ref, positionSeconds: at, durationSeconds: of, updatedAt: '2026-12-20T10:00:00Z', watched: false, ...over }) as PlaybackPosition;

let client: QueryClient;
type Props = Parameters<typeof OpenTitle>[0];
function show(props: Partial<Props> = {}) {
  const all: Props = { at: { box: BOX, open: true }, item: titleOf(film()), sourceKind: 'xtream', href: '/s/s1/movie/9', ...props };
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <OpenTitle {...all} />
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}
const play = () => screen.getByTestId('open-title-play');

beforeEach(() => {
  installDomStubs();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  rpcMock.calls.length = 0;
  asked.played.length = 0;
  asked.room.length = 0;
  asked.fail = false;
  rpcMock.handlers['catalog.item'] = () => null;
  rpcMock.handlers['positions.get'] = () => null;
  rpcMock.handlers['positions.forSeries'] = () => [];
  rpcMock.handlers['watchlist.list'] = () => [];
  useToastStore.setState({ toasts: [] });
});
afterEach(cleanup);

/** Commands that a hover may ask: all of them answered from the app's own database. */
const OWN = ['catalog.item', 'positions.get', 'positions.forSeries', 'watchlist.list'];

describe('what the card says', () => {
  it('a film: its name without the year, and the facts the catalog has', async () => {
    show();
    await waitFor(() => expect(play().textContent).toBe('Play'));
    const card = document.querySelector('[data-open-card]')!;
    expect(card.textContent).toContain('Fathom');
    expect(card.textContent).not.toContain('Fathom (2024)');
    expect(card.textContent).toMatch(/2024.*8\.1.*Drama/);
    expect(play().getAttribute('aria-label')).toBe('Play: Fathom');
  });

  it("the provider's own name of it on a tooltip, where that tells two copies apart", () => {
    const tooltip = () => screen.getByTestId('open-title-link').getAttribute('title');
    show();
    expect(tooltip()).toBeNull();
    cleanup();
    show({ item: titleOf(film({ title: 'EN | Fathom 4K (2024)' })) });
    expect(tooltip()).toBe('EN | Fathom 4K (2024)');
  });

  it('one that was left half way: Resume, and how long it still runs', async () => {
    rpcMock.handlers['positions.get'] = () => position(FILM, 3600, 3600 + 26 * 60);
    show();
    await waitFor(() => expect(play().textContent).toMatch(/^Resume · 26m left$/));
  });

  it('a show: the episode that is next, once its seasons are at hand', async () => {
    client.setQueryData(seriesDetailQuery('xtream', SHOW).queryKey, showDetail());
    rpcMock.handlers['positions.forSeries'] = () => [position(SHOW, 2700, 2700, { episodeId: 'e11', watched: true })];
    show({ item: { ref: SHOW, title: 'Quiet Coast' }, href: '/s/s1/series/70' });
    await waitFor(() => expect(play().textContent).toMatch(/^Play S0?1\s?E0?2$/));
    expect(document.querySelector('[data-open-card]')!.textContent).toContain('2 seasons');
  });

  it('asks the provider for nothing: a pointer that rests on a poster is not a visit', async () => {
    show();
    show({ item: { ref: SHOW, title: 'Quiet Coast' }, href: '/s/s1/series/70' });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect([...new Set(rpcMock.calls.map((c) => c.cmd))].filter((cmd) => !OWN.includes(cmd))).toEqual([]);
  });

  it("does not look a portal's title up in the catalog, which has no row of one", async () => {
    show({ sourceKind: 'stalker' });
    await waitFor(() => expect(rpcMock.calls.map((c) => c.cmd)).toContain('positions.get'));
    expect(rpcMock.calls.map((c) => c.cmd)).not.toContain('catalog.item');
    expect(document.querySelector('[data-open-card]')!.textContent).toMatch(/Fathom.*2024/);
  });

  it('takes the wide picture and the length from what an earlier visit brought', async () => {
    client.setQueryData(movieDetailQuery('xtream', FILM).queryKey, filmDetail({ backdropUrl: 'http://img.test/wide.jpg', durationSeconds: 6480 }));
    show();
    const pictures = () => [...document.querySelectorAll('img')].map((i) => new URL(i.src, window.location.href).searchParams.get('url'));
    await waitFor(() => expect(pictures()).toEqual(['http://img.test/wide.jpg']));
    expect(document.querySelector('[data-open-card]')!.textContent).toContain('1h 48m');
  });
});

describe('Play', () => {
  it('starts a film as its own page would, in the whole window, with the group the lock checks', async () => {
    show();
    fireEvent.click(play());
    await waitFor(() => expect(asked.played).toHaveLength(1));
    expect(asked.played[0]).toMatchObject({ ref: FILM, title: 'Fathom (2024)', isLive: false, sourceKind: 'xtream', fill: true, categoryId: '3', posterUrl: 'http://img.test/p.jpg' });
  });

  it('starts a show at the episode that is next, and asks for its seasons only then', async () => {
    rpcMock.handlers['xtream.seriesDetail'] = () => showDetail();
    rpcMock.handlers['positions.forSeries'] = () => [position(SHOW, 900, 2700, { episodeId: 'e12' })];
    show({ item: { ref: SHOW, title: 'Quiet Coast' }, href: '/s/s1/series/70' });
    await waitFor(() => expect(play().textContent).toContain('Resume'));
    const detail = () => rpcMock.calls.filter((c) => !OWN.includes(c.cmd));
    expect(detail()).toEqual([]);
    fireEvent.click(play());
    await waitFor(() => expect(asked.played).toHaveLength(1));
    expect(asked.played[0]).toMatchObject({ ref: SHOW, episodeId: 'e12', title: 'Quiet Coast', fill: true });
    expect(detail().length).toBe(1);
  });

  it('says so when it cannot start, and when a show has no episodes', async () => {
    asked.fail = true;
    show();
    fireEvent.click(play());
    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1));
    cleanup();
    useToastStore.setState({ toasts: [] });
    asked.fail = false;
    rpcMock.handlers['xtream.seriesDetail'] = () => showDetail([]);
    show({ item: { ref: SHOW, title: 'Quiet Coast' }, href: '/s/s1/series/70' });
    fireEvent.click(play());
    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1));
    expect(asked.played).toEqual([]);
  });

  it('is off for a title whose source is gone', () => {
    show({ sourceKind: undefined });
    expect((play() as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('the rest of the card', () => {
  it('is a link to the title\'s page for the pointer; the keyboard and a screen reader have the poster under it', () => {
    const onOpen = vi.fn();
    const onMenu = vi.fn();
    show({ onOpen, onMenu });
    const link = screen.getByTestId('open-title-link');
    expect(link.getAttribute('href')).toBe('/s/s1/movie/9');
    expect(link.getAttribute('tabindex')).toBe('-1');
    expect(link.getAttribute('aria-hidden')).toBe('true');
    fireEvent.click(link);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(fireEvent.contextMenu(link, { clientX: 40, clientY: 60 })).toBe(false);
    expect(onMenu).toHaveBeenCalledWith({ x: 40, y: 60 });
  });

  it('on its way shut it can no longer be pressed', () => {
    show({ at: { box: BOX, open: false } });
    expect(document.querySelector('[data-open-card]')!.hasAttribute('inert')).toBe(true);
  });
});

describe('a row of titles', () => {
  it('lends the room the colour of the one that is open, and gives it back', () => {
    let open: ReturnType<typeof useOpenTitles<VodItem>> | undefined;
    function Row() {
      open = useOpenTitles<VodItem>({ title: titleOf, sourceKind: () => 'xtream' });
      return null;
    }
    render(<Row />);
    act(() => open!.onOpen!(film({ backdropUrl: 'http://img.test/wide.jpg' })));
    act(() => open!.onOpen!(null));
    expect(asked.room).toEqual([{ url: 'http://img.test/wide.jpg', sourceId: 's1', name: 'Fathom' }, null]);
    expect(titleArt({ ref: FILM, title: 'Fathom' })).toEqual({ url: null, sourceId: 's1', name: 'Fathom' });
  });
});
