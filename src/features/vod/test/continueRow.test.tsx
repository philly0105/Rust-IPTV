/**
 * Continue watching on Movies and Shows: what of this source and section was left halfway, in the cards
 * Home has for it. A press goes on, the menu has the title's page, the locked ones say so, and S saves.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import type { ContentType, PlaybackPosition } from '@/api/types';

import { forgetSpots } from '../hooks/useScrollMemory';
import { forgetLeadsForTests } from '../lib/lead';
import { VodLandingPage } from '../pages/VodLandingPage';
import { createRpcMock, currentLocation, installDomStubs, makeSource, pageScroller, played, renderAt, settings } from './harness';

const rpcMock = createRpcMock();
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

const OFF = { enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 };
const half = (id: string, title: string, patch: Partial<PlaybackPosition> = {}, contentType: ContentType = 'movie', sourceId = 'src1'): PlaybackPosition => ({
  ref: { sourceId, contentType, itemId: id },
  positionSeconds: 1800,
  durationSeconds: 5400,
  watched: false,
  updatedAt: '2026-12-01T00:00:00Z',
  snapshot: { title, contentType },
  ...patch,
});
const callsOf = (cmd: string) => rpcMock.calls.filter((c) => c.cmd === cmd).map((c) => c.args);

const open = (kind: 'movie' | 'series' = 'movie') =>
  renderAt(kind === 'movie' ? '/s/src1/movies' : '/s/src1/series', [
    { path: '/s/:sourceId/movies', element: <VodLandingPage kind="movie" /> },
    { path: '/s/:sourceId/series', element: <VodLandingPage kind="series" /> },
  ]);
const row = async () => (await screen.findByRole('heading', { name: 'Continue watching' })).closest('section')!;
/** The names of its cards, without the marks that keep a title of another script in its place. */
const cards = async () => within(await row()).getAllByRole('button', { name: /Resume/ }).map((b) => b.getAttribute('aria-label')!.replace(/[\u2068\u2069]/g, ''));
const card = async (title: string) => within(await row()).getByRole('button', { name: new RegExp(`Resume ${title}`) });

beforeAll(installDomStubs);
beforeEach(() => {
  forgetSpots();
  forgetLeadsForTests();
  localStorage.clear();
  queryClient.clear();
  played.length = 0;
  rpcMock.calls.length = 0;
  const src = makeSource('src1', 'xtream', 'Alpha IPTV');
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  h['sources.get'] = () => src;
  h['sources.list'] = () => [src];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => OFF;
  h['parental.locks'] = () => [];
  h['catalog.categories'] = () => [];
  h['catalog.recentlyAdded'] = () => [];
  h['catalog.movies'] = () => ({ items: [], total: 0, offset: 0, limit: 60 });
  h['catalog.series'] = h['catalog.movies'];
  h['catalog.yearFacets'] = () => [];
  h['catalog.item'] = () => null;
  h['positions.watchedContains'] = () => [];
  h['watchlist.list'] = () => [];
  h['services.list'] = () => [];
  h['positions.continueWatching'] = () => [
    half('m1', 'EN - Low Water (2026)'),
    half('m2', 'Night Ferry'),
    half('m3', 'Seen', { watched: true }),
    half('m4', 'Elsewhere', {}, 'movie', 'src2'),
    half('s1', 'Harbor Nine', { episodeId: 'e3', snapshot: { title: 'Harbor Nine', contentType: 'series', subtitle: 'S1 E3 · The Lock' } }, 'series'),
  ];
});
afterEach(cleanup);

describe('Continue watching on Movies and Shows', () => {
  it('has what was left halfway in this source and section, and a press goes on in the whole window', async () => {
    open();
    expect(await cards()).toEqual(['Resume Low Water, 1h left', 'Resume Night Ferry, 1h left']);
    fireEvent.click(await card('Night Ferry'));
    await waitFor(() => expect(played).toHaveLength(1));
    expect(played[0]).toMatchObject({ ref: { itemId: 'm2' }, title: 'Night Ferry', sourceKind: 'xtream', isLive: false, fill: true });
    // It stays where it is: the title's own page is in the menu.
    expect(currentLocation).toBe('/s/src1/movies');
  });

  it('a show goes on with the episode it was left in', async () => {
    rpcMock.handlers['xtream.seriesDetail'] = () => ({ item: { ref: half('s1', '', {}, 'series').ref, title: 'Harbor Nine', categoryId: 'c' }, seasons: [], cast: [], backdrops: [], providerDetailsUnavailable: false });
    rpcMock.handlers['positions.forSeries'] = () => [];
    open('series');
    expect(await cards()).toEqual(['Resume Harbor Nine, S1 E3 · The Lock, 1h left']);
    fireEvent.click(await card('Harbor Nine'));
    await waitFor(() => expect(played).toHaveLength(1));
    expect(played[0]).toMatchObject({ ref: { itemId: 's1' }, episodeId: 'e3' });
  });

  it("takes a title's wide picture from the catalog, which has no row of a portal's", async () => {
    rpcMock.handlers['catalog.item'] = () => ({ ref: half('m1', '').ref, title: 'Low Water', backdropUrl: 'http://img.test/wide.jpg' });
    open();
    await card('Low Water');
    await waitFor(() => expect(callsOf('catalog.item')).toContainEqual({ ref: half('m1', '').ref }));
    cleanup();
    queryClient.clear();
    rpcMock.calls.length = 0;
    const portal = makeSource('src1', 'stalker', 'Portal');
    rpcMock.handlers['sources.get'] = () => portal;
    rpcMock.handlers['sources.list'] = () => [portal];
    rpcMock.handlers['stalker.vodList'] = () => ({ items: [], total: 0, offset: 0, limit: 14 });
    open();
    expect(await cards()).toEqual(['Resume Low Water, 1h left', 'Resume Night Ferry, 1h left']);
    await waitFor(() => expect(callsOf('sources.list').length).toBeGreaterThan(0));
    expect(callsOf('catalog.item')).toEqual([]);
  });

  it('its menu has the title\'s page, Mark watched and the way out of the row', async () => {
    open();
    fireEvent.contextMenu(await card('Low Water'), { clientX: 40, clientY: 40 });
    const menu = await screen.findByRole('menu', { name: 'Low Water' });
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Go to details', 'Mark as watched', 'Remove from continue watching']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Go to details' }));
    await waitFor(() => expect(currentLocation).toBe('/s/src1/movie/m1'));
  });

  it('the card that leaves hands the focus on: to the one that moves up, to the one before it, at last to the page', async () => {
    let left = ['Low Water', 'Night Ferry', 'Red Winter'].map((title, i) => half(`m${i + 1}`, title));
    rpcMock.handlers['positions.continueWatching'] = () => left;
    rpcMock.handlers['positions.remove'] = (args) => {
      left = left.filter((p) => p.ref.itemId !== (args as { ref: { itemId: string } }).ref.itemId);
    };
    renderAt('/s/src1/movies', [{ path: '/s/:sourceId/movies', element: <VodLandingPage kind="movie" /> }], { client: queryClient });
    const remove = async (title: string) => {
      const it = await card(title);
      act(() => it.focus());
      fireEvent.contextMenu(it, { clientX: 40, clientY: 40 });
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove from continue watching' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: new RegExp(`Resume ${title}`) })).toBeNull());
      return document.activeElement;
    };
    expect(await remove('Night Ferry')).toBe(await card('Red Winter'));
    expect(await remove('Red Winter')).toBe(await card('Low Water'));
    expect(await remove('Low Water')).toBe(pageScroller());
  });

  it('a title behind the PIN is marked as every poster is, and says so', async () => {
    rpcMock.handlers['parental.status'] = () => ({ ...OFF, enabled: true, mode: 'ask' });
    rpcMock.handlers['parental.locks'] = () => [{ sourceId: 'src1', contentType: 'movie', kind: 'item', targetId: 'm2', name: 'Night Ferry', createdAt: '2026-10-15T00:00:00Z' }];
    open();
    const marks = await within(await row()).findAllByTestId('card-locked');
    expect(marks.map((m) => m.closest('button')!.getAttribute('aria-label'))).toEqual([expect.stringMatching(/Night Ferry.*Locked/)]);
  });

  it('S saves the one with the focus to My List, under its plain name', async () => {
    rpcMock.handlers['watchlist.toggle'] = () => ({ inList: true });
    queryClient.setQueryData(['watchlist.list', {}], []);
    open();
    const first = await card('Low Water');
    act(() => first.focus());
    fireEvent.keyDown(first, { key: 's' });
    await waitFor(() => expect(callsOf('watchlist.toggle')).toHaveLength(1));
    expect(callsOf('watchlist.toggle')[0]).toMatchObject({ ref: { itemId: 'm1' }, snapshot: { title: 'Low Water', contentType: 'movie' } });
  });
});
