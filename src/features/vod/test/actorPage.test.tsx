/**
 * The page of someone from a title's cast: who they are over their picture, and those of their titles
 * that the source has as one wall, which works as a category's does: a menu, S and W, the marks of what
 * was seen and what is locked, the way there and back.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useNavigate } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import type { SeriesItem, TmdbBrief, TmdbPerson, VodItem } from '@/api/types';

import { forgetSpots } from '../hooks/useScrollMemory';
import { ActorPage } from '../pages/ActorPage';
import { createRpcMock, currentLocation, installDomStubs, keyboardFocus, makeSource, renderAt, settings } from './harness';

const rpcMock = createRpcMock();
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

const film = (id: string, title: string, year: number): VodItem => ({ ref: { sourceId: 'src1', contentType: 'movie', itemId: id }, title, year, categoryId: 'c1' });
const show = (id: string, title: string, year: number): SeriesItem => ({ ref: { sourceId: 'src1', contentType: 'series', itemId: id }, title, year, categoryId: 'c2' });
const HERE = [film('f1', 'Low Water', 2019), film('f2', 'Night Ferry', 2023)];
const SHOWS = [show('s1', 'Harbor Nine', 2021)];
const brief = (tmdbId: number, mediaType: 'movie' | 'tv', title: string, year: number): TmdbBrief => ({ tmdbId, mediaType, title, year });
const LIFE = Array.from({ length: 30 }, (_, i) => `Sentence ${i} of a long life.`).join(' ');
const person = (patch: Partial<TmdbPerson> = {}): TmdbPerson => ({
  id: 9,
  name: 'Mara Lindqvist',
  biography: 'An actor from Gothenburg.',
  birthday: '1984-03-02',
  placeOfBirth: 'Gothenburg, Sweden',
  knownFor: [brief(1, 'movie', 'Low Water', 2019), brief(2, 'movie', 'Night Ferry', 2023), brief(3, 'tv', 'Harbor Nine', 2021), brief(4, 'movie', 'Not Here', 2020)],
  ...patch,
});
const OFF = { enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 };
const callsOf = (cmd: string) => rpcMock.calls.filter((c) => c.cmd === cmd).map((c) => c.args);

function TitleStub() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => void navigate(-1)}>
      back-stub
    </button>
  );
}
const open = () =>
  renderAt('/s/src1/actor/9', [
    { path: '/s/:sourceId/actor/:personId', element: <ActorPage /> },
    { path: '/s/:sourceId/movie/:itemId', element: <TitleStub /> },
    { path: '/s/:sourceId/series/:itemId', element: <TitleStub /> },
    { path: '/s/:sourceId/movies', element: <p>movies</p> },
  ]);
const wall = () => screen.findByRole('listbox', { name: 'Known for' });
const names = async () => within(await wall()).getAllByRole('group').map((g) => g.getAttribute('aria-label'));

beforeAll(installDomStubs);
beforeEach(() => {
  forgetSpots();
  localStorage.clear();
  rpcMock.calls.length = 0;
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  h['sources.get'] = () => makeSource('src1', 'xtream', 'Alpha IPTV');
  h['sources.list'] = () => [makeSource('src1', 'xtream', 'Alpha IPTV')];
  h['settings.get'] = () => settings({ tmdb: { ...settings().tmdb, enabled: true } });
  h['parental.status'] = () => OFF;
  h['parental.locks'] = () => [];
  h['tmdb.person'] = () => person();
  h['catalog.search'] = (a) => {
    const { query, contentTypes } = a as { query: string; contentTypes: string[] };
    const of = <T extends { title: string }>(list: T[]) => list.filter((t) => t.title === query);
    return { live: [], movies: contentTypes.includes('movie') ? of(HERE) : [], series: contentTypes.includes('series') ? of(SHOWS) : [] };
  };
  h['positions.continueWatching'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['positions.get'] = () => null;
  h['positions.forSeries'] = () => [];
  h['watchlist.list'] = () => [];
  h['catalog.item'] = () => null;
});
afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe('who they are', () => {
  it('when and where they were born, and their life', async () => {
    open();
    expect(await screen.findByRole('heading', { name: 'Mara Lindqvist', level: 1 })).toBeTruthy();
    expect(screen.getByText('Born March 2, 1984, in Gothenburg, Sweden')).toBeTruthy();
    expect(screen.getByText('An actor from Gothenburg.')).toBeTruthy();
    // It all shows, so there is nothing to open.
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('a long life starts with its first lines, and the rest is one press away', async () => {
    rpcMock.handlers['tmdb.person'] = () => person({ biography: LIFE });
    open();
    const more = await screen.findByRole('button', { name: 'Show more' });
    const text = screen.getByText(LIFE);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(text.className).toContain('line-clamp-4');
    fireEvent.click(more);
    expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true');
    expect(text.className).toContain('line-clamp-none');
  });

  it('Escape goes back, or to Movies where the app opened here', async () => {
    open();
    await wall();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(currentLocation).toBe('/s/src1/movies'));
  });
});

describe('their titles', () => {
  it('are one wall of films and shows, the newest first, without those the source has not', async () => {
    open();
    await waitFor(async () => expect(await names()).toEqual(['Night Ferry (2023)', 'Harbor Nine (2021)', 'Low Water (2019)']));
    const heading = screen.getByRole('heading', { name: /Known for/ });
    expect(heading.closest('section')!.textContent).toContain('3');
  });

  it('each open their own page, and Back comes to the one that was opened', async () => {
    open();
    fireEvent.click(within(await wall()).getByRole('option', { name: /Harbor Nine/ }));
    await waitFor(() => expect(currentLocation).toBe('/s/src1/series/s1'));
    fireEvent.click(screen.getByText('back-stub'));
    const grid = await wall();
    await waitFor(() => expect(within(grid).getByRole('option', { name: /Harbor Nine/ }).getAttribute('data-active')).toBe('true'));
  });

  it('say what was seen, how far and what is locked', async () => {
    rpcMock.handlers['parental.status'] = () => ({ ...OFF, enabled: true, mode: 'ask' });
    rpcMock.handlers['parental.locks'] = (a) =>
      (a as { contentType?: string } | undefined)?.contentType === 'series' ? [] : [{ sourceId: 'src1', contentType: 'movie', kind: 'item', targetId: 'f2', name: 'Night Ferry', createdAt: '2026-10-15T00:00:00Z' }];
    rpcMock.handlers['positions.watchedContains'] = () => [HERE[0]!.ref];
    rpcMock.handlers['positions.continueWatching'] = () => [{ ref: SHOWS[0]!.ref, positionSeconds: 600, durationSeconds: 1500, watched: false, updatedAt: '2026-12-01T00:00:00Z' }];
    open();
    await waitFor(async () => expect(await names()).toEqual(['Night Ferry (2023), Locked', 'Harbor Nine (2021), 40% watched', 'Low Water (2019), Watched']));
  });

  it('have the menu of the posters everywhere, and S and W act on the one under the cursor', async () => {
    rpcMock.handlers['watchlist.toggle'] = () => ({ inList: true });
    // A press saves through the app's own copy of the list, which has to be there.
    queryClient.setQueryData(['watchlist.list', {}], []);
    rpcMock.handlers['userstate.setWatched'] = () => null;
    open();
    const grid = await wall();
    fireEvent.contextMenu(within(grid).getByRole('option', { name: /Low Water/ }), { clientX: 40, clientY: 40 });
    const menu = await screen.findByRole('menu', { name: 'Low Water' });
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Play', 'Open details', 'Add to My List', 'Mark as watched']);
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    keyboardFocus(grid);
    fireEvent.keyDown(grid, { key: 'Home' });
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    fireEvent.keyDown(grid, { key: 's' });
    await waitFor(() => expect(callsOf('watchlist.toggle')).toHaveLength(1));
    expect(callsOf('watchlist.toggle')[0]).toMatchObject({ ref: SHOWS[0]!.ref });
    fireEvent.keyDown(grid, { key: 'w' });
    await waitFor(() => expect(callsOf('userstate.setWatched')).toHaveLength(1));
    expect(callsOf('userstate.setWatched')[0]).toMatchObject({ ref: SHOWS[0]!.ref, watched: true });
  });

  it('that the source has none of are said to be so, unlike someone TMDB has no titles of', async () => {
    rpcMock.handlers['tmdb.person'] = () => person({ knownFor: [brief(4, 'movie', 'Not Here', 2020)] });
    open();
    expect(await screen.findByText("None of this person's titles are in this source.")).toBeTruthy();
    cleanup();
    rpcMock.handlers['tmdb.person'] = () => person({ knownFor: [] });
    open();
    expect(await screen.findByText('TMDB lists no titles for this person.')).toBeTruthy();
    expect(screen.queryByText("None of this person's titles are in this source.")).toBeNull();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('are not looked for at a portal, whose titles the app does not keep', async () => {
    rpcMock.handlers['sources.get'] = () => makeSource('src1', 'stalker', 'Portal');
    rpcMock.handlers['sources.list'] = () => [makeSource('src1', 'stalker', 'Portal')];
    open();
    await screen.findByText("None of this person's titles are in this source.");
    expect(callsOf('catalog.search')).toEqual([]);
  });
});
