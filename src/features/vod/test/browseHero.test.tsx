/**
 * The title at the top of Movies and Shows: which one it is, that it stays while they look round, what
 * its buttons do, that the provider is asked for nothing before a press, and where the search goes
 * while the page draws its own top.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useNavigate } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import type { Category, PlaybackPosition, SeriesDetail, SeriesItem, VodItem } from '@/api/types';

import { forgetSpots } from '../hooks/useScrollMemory';
import { bestLead, forgetLeadsForTests } from '../lib/lead';
import { VodLandingPage } from '../pages/VodLandingPage';
import { createRpcMock, currentLocation, installDomStubs, makeSource, played, renderAt, settings } from './harness';

const rpcMock = createRpcMock();
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

const film = (id: string, title: string, rating: number, patch: Partial<VodItem> = {}): VodItem => ({
  ref: { sourceId: 'src1', contentType: 'movie', itemId: id },
  title,
  year: 2026,
  rating,
  categoryId: 'c1',
  posterUrl: `https://pics.example/${id}.jpg`,
  backdropUrl: `https://pics.example/${id}-wide.jpg`,
  ...patch,
});
const half = (item: VodItem): PlaybackPosition => ({ ref: item.ref, positionSeconds: 600, durationSeconds: 5400, watched: false, updatedAt: '2026-12-01T00:00:00Z', snapshot: { title: item.title, contentType: 'movie' } });
const cat = (id: string, name: string, contentType: 'movie' | 'series' = 'movie'): Category => ({ id, sourceId: 'src1', contentType, name, hidden: false, itemCount: 40, position: 0 });
const OFF = { enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 };
const page = <T,>(items: T[]) => ({ items, total: items.length, offset: 0, limit: 60 });
const callsOf = (cmd: string) => rpcMock.calls.filter((c) => c.cmd === cmd).map((c) => c.args);
const askedForBest = () => callsOf('catalog.movies').some((a) => (a as { query: { sort: string } }).query.sort === 'rating' && !(a as { categoryId?: string }).categoryId);
/** Everything a provider is asked over the network. */
const providerCalls = () => rpcMock.calls.filter((c) => /^(xtream|stalker|m3u)\./.test(c.cmd)).map((c) => c.cmd);

function TitleStub() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => void navigate(-1)}>
      back-stub
    </button>
  );
}
const open = (kind: 'movie' | 'series' = 'movie') =>
  renderAt(kind === 'movie' ? '/s/src1/movies' : '/s/src1/series', [
    { path: '/s/:sourceId/movies', element: <VodLandingPage kind="movie" /> },
    { path: '/s/:sourceId/series', element: <VodLandingPage kind="series" /> },
    { path: '/s/:sourceId/movie/:itemId', element: <TitleStub /> },
    { path: '/s/:sourceId/series/:itemId', element: <TitleStub /> },
    { path: '/s/:sourceId/search', element: <TitleStub /> },
  ]);
const hero = () => screen.findByTestId('vod-lead');
const leadName = async () => within(await hero()).getByRole('heading', { level: 2 }).textContent;

let recent: VodItem[];
let best: VodItem[];
beforeAll(installDomStubs);
beforeEach(() => {
  forgetSpots();
  forgetLeadsForTests();
  localStorage.clear();
  queryClient.clear();
  played.length = 0;
  rpcMock.calls.length = 0;
  recent = [film('n1', 'Quiet Harbor', 6.1), film('n2', 'Low Water', 7.8), film('n3', 'Night Ferry', 8.4)];
  best = [];
  const src = makeSource('src1', 'xtream', 'Alpha IPTV');
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  h['sources.get'] = () => src;
  h['sources.list'] = () => [src];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => OFF;
  h['parental.locks'] = () => [];
  h['catalog.categories'] = (a) => [cat('c1', 'Drama', (a as { contentType: 'movie' | 'series' }).contentType)];
  h['catalog.recentlyAdded'] = () => recent;
  h['catalog.movies'] = (a) => page((a as { query: { sort: string } }).query.sort === 'rating' ? best : recent);
  h['catalog.series'] = () => page([]);
  h['catalog.yearFacets'] = () => [];
  h['positions.continueWatching'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['positions.get'] = () => null;
  h['positions.forSeries'] = () => [];
  h['watchlist.list'] = () => [];
  h['services.list'] = () => [];
});
afterEach(cleanup);

describe('which title it is', () => {
  it('one whose picture fills the window before one with a poster, then one rated well, then the first; never one without a picture', () => {
    const name = (...rows: VodItem[]) => bestLead(rows)?.title;
    const bare = film('a', 'Bare', 9, { posterUrl: undefined, backdropUrl: undefined } as unknown as Partial<VodItem>);
    const poster = film('b', 'Poster', 9, { backdropUrl: undefined } as unknown as Partial<VodItem>);
    expect(name(bare)).toBeUndefined();
    expect(name(bare, poster)).toBe('Poster');
    expect(name(poster, film('c', 'Wide', 5))).toBe('Wide');
    expect(name(film('c', 'Wide', 5), film('d', 'Wide and good', 7.2), film('e', 'As good', 9))).toBe('Wide and good');
  });

  it('the newest that is rated well, for which the provider is asked for nothing', async () => {
    open();
    expect(await leadName()).toBe('Low Water');
    expect(providerCalls()).toEqual([]);
  });

  it('not one that was started, seen, is locked or is rated under the lowest rating from Settings', async () => {
    recent = [film('n1', 'Started', 9), film('n2', 'Seen', 9), film('n3', 'Locked', 9), film('n4', 'Too low', 7.1), film('n5', 'The one', 8.2)];
    rpcMock.handlers['settings.get'] = () => settings({ vodMinRating: 8 });
    rpcMock.handlers['positions.continueWatching'] = () => [half(recent[0]!)];
    rpcMock.handlers['positions.watchedContains'] = () => [recent[1]!.ref];
    rpcMock.handlers['parental.status'] = () => ({ ...OFF, enabled: true, mode: 'ask' });
    rpcMock.handlers['parental.locks'] = () => [{ sourceId: 'src1', contentType: 'movie', kind: 'item', targetId: 'n3', name: 'Locked', createdAt: '2026-10-15T00:00:00Z' }];
    open();
    expect(await leadName()).toBe('The one');
  });

  it('one of the best rated where nothing new is rated well', async () => {
    recent = [film('n1', 'Quiet Harbor', 5.2)];
    best = [film('b1', 'Seen', 9.4), film('b2', 'Harbor Lights', 9.1)];
    rpcMock.handlers['positions.watchedContains'] = () => [best[0]!.ref];
    open();
    expect(await leadName()).toBe('Harbor Lights');
    expect(askedForBest()).toBe(true);
  });

  it('a portal, which cannot sort by rating, gives the best of its newest', async () => {
    const src = makeSource('src1', 'stalker', 'Portal');
    rpcMock.handlers['sources.get'] = () => src;
    rpcMock.handlers['sources.list'] = () => [src];
    recent = [film('n1', 'Quiet Harbor', 5.2)];
    rpcMock.handlers['stalker.movies'] = () => page(recent);
    open();
    expect(await leadName()).toBe('Quiet Harbor');
    const asked = callsOf('stalker.movies').map((a) => (a as { query: { sort: string } }).query.sort);
    expect(asked).not.toContain('rating');
  });

  it('stays the one it was: while the page is open, and when it comes back, until it has been started', async () => {
    let saved: PlaybackPosition[] = [];
    rpcMock.handlers['positions.continueWatching'] = () => saved;
    open();
    expect(await leadName()).toBe('Low Water');
    fireEvent.click(await screen.findByTestId('vod-lead-details'));
    await waitFor(() => expect(currentLocation).toBe('/s/src1/movie/n2'));
    // Something as good came in meanwhile, newer than it.
    recent = [film('n9', 'Just In', 8.8), ...recent];
    fireEvent.click(screen.getByText('back-stub'));
    expect(await leadName()).toBe('Low Water');

    fireEvent.click(await screen.findByTestId('vod-lead-details'));
    await waitFor(() => expect(currentLocation).toBe('/s/src1/movie/n2'));
    saved = [half(recent.find((f) => f.title === 'Low Water')!)];
    fireEvent.click(screen.getByText('back-stub'));
    expect(await leadName()).toBe('Just In');
  });

  it('none where every title was started: the page starts with its name and its field', async () => {
    recent = [film('n1', 'Quiet Harbor', 6.1)];
    rpcMock.handlers['positions.watchedContains'] = () => [recent[0]!.ref];
    open();
    expect((await screen.findByTestId('page-title')).textContent).toBe('Movies');
    expect(screen.queryByTestId('vod-lead')).toBeNull();
    expect(screen.queryByTestId('vod-lead-skeleton')).toBeNull();
    // Its keys are the field's there.
    const field = await screen.findByRole('searchbox', { name: 'Search movies' });
    fireEvent.change(field, { target: { value: 'h' } });
    await waitFor(() => expect(currentLocation).toBe('/s/src1/search?type=movies&q=h'));
  });
});

describe('what it says and does', () => {
  it('says what the catalog holds of it, the service too where its category is named after one', async () => {
    recent = [film('n2', 'Low Water', 7.8, { plot: 'A ferry pilot looks for her brother.', genres: ['Drama', 'Mystery', 'Crime'], durationSeconds: 6120, categoryName: 'Movies | HBO Max' })];
    rpcMock.handlers['services.list'] = () => [
      { id: 'hbo-max', movies: 12, series: 3, liveChannels: 0, groups: 2 },
      { id: 'netflix', movies: 9, series: 3, liveChannels: 0, groups: 2 },
    ];
    open();
    const top = within(await hero());
    expect(top.getByText('A ferry pilot looks for her brother.')).toBeTruthy();
    for (const fact of ['2026', '1h 42m', 'Drama, Mystery']) expect(top.getByText(fact)).toBeTruthy();
    expect(await top.findByText('HBO Max')).toBeTruthy();
    expect(providerCalls()).toEqual([]);
  });

  it('Play starts a film in the whole window', async () => {
    open();
    await hero();
    fireEvent.click(screen.getByTestId('vod-lead-play'));
    await waitFor(() => expect(played).toHaveLength(1));
    expect(played[0]).toMatchObject({ ref: { itemId: 'n2' }, title: 'Low Water', sourceKind: 'xtream', categoryId: 'c1', isLive: false, fill: true });
    expect(screen.getByTestId('vod-lead-play').textContent).toBe('Play');
  });

  it('Play goes on with the next episode of a show, whose seasons are asked for with the press and not before', async () => {
    const show: SeriesItem = { ref: { sourceId: 'src1', contentType: 'series', itemId: 's1' }, title: 'Harbor Nine', rating: 8.8, categoryId: 'c1', backdropUrl: 'https://pics.example/s1.jpg' };
    const episode = (n: number) => ({ id: `e${n}`, season: 1, episode: n, title: `Part ${n}`, durationSeconds: 2400 });
    const detail = { item: show, seasons: [{ number: 1, episodes: [episode(1), episode(2)] }], cast: [], backdrops: [], providerDetailsUnavailable: false } as unknown as SeriesDetail;
    rpcMock.handlers['catalog.recentlyAdded'] = () => [show];
    rpcMock.handlers['xtream.seriesDetail'] = () => detail;
    rpcMock.handlers['positions.forSeries'] = () => [{ ref: show.ref, episodeId: 'e1', positionSeconds: 2400, durationSeconds: 2400, watched: true, updatedAt: '2026-12-01T00:00:00Z' }];
    open('series');
    expect(await leadName()).toBe('Harbor Nine');
    expect(providerCalls()).toEqual([]);
    fireEvent.click(screen.getByTestId('vod-lead-play'));
    await waitFor(() => expect(played).toHaveLength(1));
    expect(played[0]).toMatchObject({ ref: show.ref, episodeId: 'e2', title: 'Harbor Nine', fill: true });
  });

  it('has My List, its details and the menu of the posters beside Play', async () => {
    open();
    const top = within(await hero());
    expect(top.getByRole('button', { name: /My List/ })).toBeTruthy();
    expect(top.getByRole('link', { name: 'Details' }).getAttribute('href')).toBe('/s/src1/movie/n2');
    fireEvent.click(top.getByRole('button', { name: 'More actions for Low Water' }));
    const menu = await screen.findByRole('menu', { name: 'Low Water' });
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Play', 'Open details', 'Add to My List', 'Mark as watched']);
  });
});

describe('the search, while the page draws its own top', () => {
  it.each([
    ['Ctrl+F', { key: 'f', ctrlKey: true }],
    ['/', { key: '/' }],
  ])('%s opens it for this section', async (_name, key) => {
    open();
    await hero();
    // There is no field to type in: the page's head is empty over the picture.
    expect(screen.queryByRole('searchbox')).toBeNull();
    fireEvent.keyDown(document.body, key);
    await waitFor(() => expect(currentLocation).toBe('/s/src1/search?type=movies'));
  });
});
