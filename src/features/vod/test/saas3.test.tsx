/**
 * Review fixes (movies, series, search): a download plays from the title's saved position, the one
 * its Resume label shows; the title's page says how a download is doing; search
 * programmes sit under a heading per day with the clock alone; Top results counts what the tabs
 * count, puts two short poster lists in one rail, leads with the type it found most of, drops step
 * buttons where nothing scrolls, finds a result again in its own section on Back, and "See all"
 * leaves focus in the results; the landing's tools reach every category from the top.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Category, Channel, Download, GuideSearchHit, ItemRef, PlaybackPosition, SeriesDetail, SeriesItem, VodDetail, VodItem } from '@/api/types';
import { useToastStore } from '@/ui';

import { CHIPS_MAX } from '../components/browse/CategoryChips';
import { DownloadFact } from '../components/detail/TitleHero';
import { forgetSpots } from '../hooks/useScrollMemory';
import { resetRecentSearchCache } from '../lib/recentSearches';
import { MovieDetailPage } from '../pages/MovieDetailPage';
import { SearchPage } from '../pages/SearchPage';
import { SeriesDetailPage } from '../pages/SeriesDetailPage';
import { VodLandingPage } from '../pages/VodLandingPage';
import { currentLocation, findListLink, i18n, installDomStubs, makeSource, openToolsMenu, played as playedItems, renderAt, settings } from './harness';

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
const played = vi.hoisted(() => ({ sources: [] as { resumeSeconds?: number; url?: string }[] }));

vi.mock('@/api/transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/transport')>();
  return {
    ...actual,
    rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
    rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => {
  const h = await import('./harness');
  return {
    ...h.playerModule,
    playSource: async (src: { resumeSeconds?: number }) => {
      played.sources.push(src);
    },
  };
});

const vod = (sourceId: string, i: number, title: string, year = 2024): VodItem => ({ ref: { sourceId, contentType: 'movie', itemId: `m${i}` }, title, titleBase: title, year, categoryId: 'c1' });
const show = (sourceId: string, i: number, title: string): SeriesItem => ({ ref: { sourceId, contentType: 'series', itemId: `s${i}` }, title, year: 2012, categoryId: 'c1' });
const channel = (sourceId: string, i: number, name: string): Channel =>
  ({ ref: { sourceId, contentType: 'live', itemId: `c${i}` }, name, number: i, categoryId: 'news', isRadio: false }) as Channel;
const download = (patch: Partial<Download>): Download => ({
  id: 42,
  ref: { sourceId: 'src1', contentType: 'movie', itemId: 'm7' },
  title: 'Dune',
  url: 'http://provider/m7.mkv',
  status: 'completed',
  bytesDownloaded: 10,
  totalBytes: 10,
  createdAt: '2026-10-10T00:00:00Z',
  updatedAt: '2026-10-10T00:00:00Z',
  fileAvailable: true,
  positionSeconds: 0,
  ...patch,
});

beforeAll(installDomStubs);
beforeEach(() => {
  // Midday: late in the evening, today's 23:00 programmes are on now and show no start time.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date().setHours(12, 0, 0, 0) });
  forgetSpots();
  localStorage.clear();
  resetRecentSearchCache();
  played.sources.length = 0;
  playedItems.length = 0;
  rpcMock.calls.length = 0;
  useToastStore.setState({ toasts: [] });
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  const a = makeSource('src1', 'xtream', 'Northwind');
  const b = makeSource('src2', 'm3u', 'Harbor Lights');
  h['sources.get'] = (args) => ((args as { id: string }).id === 'src2' ? b : a);
  h['sources.list'] = () => [a, b];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['positions.continueWatching'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['watchlist.list'] = () => [];
  h['epg.search'] = () => [];
  h['favorites.contains'] = () => [];
  h['downloads.list'] = () => [];
  h['catalog.sameTitle'] = () => [];
  h['catalog.categories'] = () => [];
  h['catalog.movies'] = () => ({ items: [], total: 0, offset: 0, limit: 60 });
  h['positions.get'] = () => null;
  h['positions.forSeries'] = () => [];
  h['myvideos.playSource'] = () => ({ url: 'http://local/files/42', title: 'Dune', isLive: false });
});
// Noon: a programme "today at 23:00" is still to come, whatever time the tests run.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true, now: new Date().setHours(12, 0, 0, 0) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
afterAll(() => localStorage.clear());

describe('offline play resumes where the title says', () => {
  const mref: ItemRef = { sourceId: 'src1', contentType: 'movie', itemId: 'm7' };
  const detail: VodDetail = { item: { ref: mref, title: 'Dune', categoryId: 'c1', durationSeconds: 7200 }, cast: [], backdrops: [], providerDetailsUnavailable: false };
  const route = [{ path: '/s/:sourceId/movie/:itemId', element: <MovieDetailPage /> }];

  it('a movie whose download never moved resumes at its saved position, and still offers Start over', async () => {
    rpcMock.handlers['xtream.vodDetail'] = () => detail;
    // Streamed for 30 minutes; the download finished meanwhile, its own spot still 0.
    rpcMock.handlers['positions.get'] = (): PlaybackPosition => ({ ref: mref, positionSeconds: 1800, durationSeconds: 7200, updatedAt: '2026-10-12T00:00:00Z', watched: false });
    rpcMock.handlers['downloads.list'] = () => [download({ positionSeconds: 0 })];
    renderAt('/s/src1/movie/m7', route);
    expect(await screen.findByText('Plays the downloaded copy')).toBeTruthy();
    const resume = await screen.findByRole('button', { name: /^Resume/ });
    // 30 minutes of 2 hours in: the button says how long it still runs.
    expect(resume.textContent).toBe('Resume · 1h 30m left');
    fireEvent.click(resume);
    await waitFor(() => expect(played.sources).toHaveLength(1));
    expect(played.sources[0]).toMatchObject({ url: 'http://local/files/42', resumeSeconds: 1800 });
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    await waitFor(() => expect(played.sources).toHaveLength(2));
    expect(played.sources[1]).toMatchObject({ url: 'http://local/files/42', resumeSeconds: 0 });
  });

  it('a movie watched to the end plays the file from the start, whatever the download remembers', async () => {
    rpcMock.handlers['xtream.vodDetail'] = () => detail;
    rpcMock.handlers['positions.get'] = (): PlaybackPosition => ({ ref: mref, positionSeconds: 7150, durationSeconds: 7200, updatedAt: '2026-10-12T00:00:00Z', watched: true });
    rpcMock.handlers['downloads.list'] = () => [download({ positionSeconds: 900 })];
    renderAt('/s/src1/movie/m7', route);
    expect(await screen.findByText('Plays the downloaded copy')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Play' }));
    await waitFor(() => expect(played.sources).toHaveLength(1));
    expect(played.sources[0]).toMatchObject({ resumeSeconds: 0 });
  });

  it('an episode whose download never moved resumes where its Resume label says', async () => {
    const sref: ItemRef = { sourceId: 'src1', contentType: 'series', itemId: 's1' };
    const ep = (n: number) => ({ id: `e${n}`, seriesRef: sref, season: 1, episode: n, title: `Episode ${n}`, durationSeconds: 2520 });
    const series: SeriesDetail = { item: { ref: sref, title: 'Severance', categoryId: 'c1' }, seasons: [{ number: 1, episodes: [ep(1), ep(2), ep(3)] }], cast: [], backdrops: [], providerDetailsUnavailable: false };
    rpcMock.handlers['xtream.seriesDetail'] = () => series;
    rpcMock.handlers['positions.forSeries'] = (): PlaybackPosition[] => [
      { ref: sref, episodeId: 'e2', positionSeconds: 1200, durationSeconds: 2520, updatedAt: '2026-10-12T00:00:00Z', watched: false },
    ];
    rpcMock.handlers['downloads.list'] = () => [download({ id: 9, ref: sref, episodeId: 'e2', positionSeconds: 0 })];
    renderAt('/s/src1/series/s1', [{ path: '/s/:sourceId/series/:itemId', element: <SeriesDetailPage /> }]);
    // The episode's row says it is on disk once the queue has loaded.
    expect(await screen.findByTestId('episode-offline')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /^Resume S01E02 Episode 2/ }));
    await waitFor(() => expect(played.sources).toHaveLength(1));
    expect(rpcMock.calls.filter((c) => c.cmd === 'myvideos.playSource').map((c) => c.args)).toEqual([{ id: 9 }]);
    expect(played.sources[0]).toMatchObject({ resumeSeconds: 1200 });
  });
});

describe("a title's download among its facts", () => {
  const renderFact = (patch: Partial<Download>) =>
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <DownloadFact download={download(patch)} href="/my-videos/42" />
        </MemoryRouter>
      </I18nextProvider>,
    );

  it.each<[string, Partial<Download>, string]>([
    ['Queued', { status: 'queued', bytesDownloaded: 0 }, '/downloads'],
    ['Downloading 45%', { status: 'downloading', bytesDownloaded: 45, totalBytes: 100 }, '/downloads'],
    // The provider named no size.
    ['Downloading', { status: 'downloading', bytesDownloaded: 45, totalBytes: 0 }, '/downloads'],
    ['Download paused', { status: 'paused', bytesDownloaded: 30, totalBytes: 100 }, '/downloads'],
    ['The download stopped with an error', { status: 'failed' }, '/downloads'],
    ['Downloaded', { status: 'completed' }, '/my-videos/42'],
  ])('says "%s", and leads to where it is', (text, patch, href) => {
    renderFact(patch);
    const fact = screen.getByRole('link', { name: text });
    expect(fact.textContent).toBe(text);
    expect(fact.getAttribute('href')).toBe(href);
  });

  it('says nothing of one that was canceled', () => {
    renderFact({ status: 'canceled' });
    expect(screen.queryByTestId('vod-download-fact')).toBeNull();
  });
});

/** A guide hit on day `day` (0 = today) at `hour`:`minute` local time. */
function programme(i: number, day: number, hour: number, minute: number, title = 'Glass Harbor Blues'): GuideSearchHit {
  const start = new Date();
  start.setDate(start.getDate() + day);
  start.setHours(hour, minute, 0, 0);
  const end = new Date(start.getTime() + 3600_000);
  return {
    ref: { sourceId: 'src1', contentType: 'live', itemId: `c${i}` },
    channelName: `Starling ${i}`,
    program: { channelId: `c${i}`, start: start.toISOString(), end: end.toISOString(), title },
  };
}

function BackStub() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => void navigate(-1)}>
      Back
    </button>
  );
}

/** The app frame: a link that stays mounted, the shell's scroller and the routes. */
function renderSearch(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={['/start']}>
          <Link to={path}>Open search</Link>
          <main id="main" data-shell-outlet="">
            <Routes>
              <Route path="/start" element={<p>start</p>} />
              <Route path="/search" element={<SearchPage />} />
              <Route path="/s/:sourceId/movie/:itemId" element={<BackStub />} />
              <Route path="/s/:sourceId/series/:itemId" element={<BackStub />} />
              <Route path="/epg" element={<BackStub />} />
            </Routes>
          </main>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

describe('search programmes', () => {
  it('sit under a heading per day, with the clock alone in the time column', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [], series: [] });
    rpcMock.handlers['epg.search'] = (a) =>
      (a as { sourceId?: string }).sourceId === 'src2' ? [] : [programme(1, 0, 23, 30), programme(2, 1, 4, 50), programme(3, 1, 16, 10)];
    renderAt('/search?q=harbor&type=programmes', [{ path: '/search', element: <SearchPage /> }]);
    const list = await screen.findByTestId('search-programmes');
    await waitFor(() => expect(within(list).getAllByTestId('search-programme-time')).toHaveLength(3));
    const days = within(list).getAllByTestId('search-programme-day').map((d) => d.textContent);
    expect(days).toHaveLength(2);
    expect(days[0]).toMatch(/^today/i);
    expect(days[1]).toMatch(/^tomorrow/i);
    // 12-hour English drops the leading zero, as the Scheduled list does; the day is in the heading.
    expect(within(list).getAllByTestId('search-programme-time').map((t) => t.textContent?.replace(/\s/g, ' '))).toEqual(['11:30 PM', '4:50 AM', '4:10 PM']);
    // Each day's rows are a list named by its heading.
    const tomorrow = within(list).getAllByRole('list')[1]!;
    expect(tomorrow.getAttribute('aria-labelledby')).toBe(within(list).getAllByTestId('search-programme-day')[1]!.id);
    expect(within(tomorrow).getAllByTestId('search-programme')).toHaveLength(2);
  });

  it('one that is on can be watched, a later one remembered or recorded, each named with its programme', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [], series: [] });
    const on = programme(1, 0, 0, 0, 'Harbor Watch');
    on.program = { ...on.program, start: new Date(Date.now() - 600_000).toISOString(), end: new Date(Date.now() + 1_800_000).toISOString() };
    rpcMock.handlers['epg.search'] = (a) => ((a as { sourceId?: string }).sourceId === 'src2' ? [] : [on, programme(2, 1, 9, 0, 'Harbor Patrol')]);
    rpcMock.handlers['recordings.capabilities'] = () => ({ supported: true, mpv: true });
    rpcMock.handlers['recordings.list'] = () => [];
    rpcMock.handlers['recordings.rules'] = () => [];
    rpcMock.handlers['reminders.list'] = () => [];
    renderAt('/search?q=harbor&type=programmes', [{ path: '/search', element: <SearchPage /> }]);
    const list = await screen.findByTestId('search-programmes');
    const [now, later] = within(list).getAllByTestId('search-programme');
    const watch = within(now!).getByRole('button', { name: /^Watch: \W?Harbor Watch\W+Starling 1/ });
    expect(within(now!).queryByTestId('programme-remind')).toBeNull();
    expect(within(later!).queryByTestId('programme-watch')).toBeNull();
    expect(await within(later!).findByTestId('programme-record')).toBeTruthy();
    expect(within(later!).getByTestId('programme-remind').getAttribute('aria-label')).toMatch(/^Remind me: \W?Harbor Patrol\W+Starling 2/);
    fireEvent.click(watch);
    await waitFor(() => expect(playedItems).toHaveLength(1));
    expect(playedItems[0]).toMatchObject({ ref: { sourceId: 'src1', contentType: 'live', itemId: 'c1' }, title: 'Starling 1', isLive: true, sourceKind: 'xtream', fill: true });
  });
});

describe('Top results poster menu', () => {
  it('opens the Movies rails’ menu on a right click, and Open details opens the title', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [channel('src1', 7, 'Dune TV')], movies: [vod('src2', 1, 'Dune'), vod('src2', 2, 'Dune: Part Two')], series: [] });
    renderAt('/search?q=dune', [
      { path: '/search', element: <SearchPage /> },
      { path: '/s/:sourceId/movie/:itemId', element: <p>movie page</p> },
    ]);
    const top = await screen.findByTestId('search-top');
    const card = await waitFor(() => {
      const c = top.querySelector<HTMLElement>('[data-search-section="movies"] [data-grid-index="0"]');
      expect(c).toBeTruthy();
      return c!;
    });
    fireEvent.contextMenu(card, { clientX: 30, clientY: 30 });
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Play' })).toBeTruthy();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Open details' }));
    await screen.findByText('movie page');
    expect(currentLocation).toBe('/s/src2/movie/m2');
  });

  it('is on the best answer as well', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [channel('src1', 7, 'Dune TV')], movies: [vod('src2', 1, 'Dune')], series: [] });
    renderAt('/search?q=dune', [
      { path: '/search', element: <SearchPage /> },
      { path: '/s/:sourceId/movie/:itemId', element: <p>movie page</p> },
    ]);
    fireEvent.contextMenu(await screen.findByTestId('search-best'), { clientX: 30, clientY: 30 });
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Open details' }));
    await screen.findByText('movie page');
    expect(currentLocation).toBe('/s/src2/movie/m1');
  });
});

describe('a failed guide search (states-feedback-06)', () => {
  const fail = () => {
    throw new Error('simulated failure');
  };

  it('keeps the Programmes tab and says the guide was not searched, with Try again', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [channel('src1', 7, 'Harbor News')], movies: [], series: [] });
    rpcMock.handlers['epg.search'] = fail;
    renderAt('/search?q=harbor', [{ path: '/search', element: <SearchPage /> }]);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("Couldn't search the TV guide");
    // Top results holds the channel, and the error where the guide's programmes would be.
    expect(screen.getByRole('tab', { name: /^Programmes/ }).textContent).toBe('Programmes');
    const tv = screen.getByTestId('search-top').querySelector<HTMLElement>('[data-search-section="programmes"]')!;
    expect(within(tv).getByRole('heading', { name: 'On TV' })).toBeTruthy();
    expect(tv.contains(alert)).toBe(true);
    rpcMock.handlers['epg.search'] = (a) => ((a as { sourceId?: string }).sourceId === 'src2' ? [] : [programme(1, 0, 23, 30)]);
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await screen.findByTestId('search-programme');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('with nothing else found, says so under "No results" instead of only "No results"', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [], series: [] });
    rpcMock.handlers['epg.search'] = fail;
    renderAt('/search?q=harbor', [{ path: '/search', element: <SearchPage /> }]);
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't search the TV guide");
    expect(screen.getByText('No results for "harbor"')).toBeTruthy();
  });
});

describe('search programmes on several channels', () => {
  it('fold a show airing on several channels at once into one row, with a link to each other channel', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [], series: [] });
    /** Hit `i`, starting `minutes` from now. */
    const at = (i: number, minutes: number): GuideSearchHit => {
      const hit = programme(i, 0, 0, 0);
      const start = Date.now() + minutes * 60_000;
      return { ...hit, program: { ...hit.program, start: new Date(start).toISOString(), end: new Date(start + 3_600_000).toISOString() } };
    };
    // On the air now on three channels (one start), one of them another source's, and later on a fourth.
    const now = at(1, -10);
    const airing = [now, { ...at(2, 0), program: { ...now.program, channelId: 'c2' } }];
    const third = { ...at(3, 0), ref: { ...at(3, 0).ref, sourceId: 'src2' }, program: { ...now.program, channelId: 'c3' } };
    rpcMock.handlers['epg.search'] = (a) => ((a as { sourceId?: string }).sourceId === 'src2' ? [third] : [...airing, at(4, 120)]);
    renderAt('/search?q=harbor&type=programmes', [
      { path: '/search', element: <SearchPage /> },
      { path: '/epg', element: <p>guide page</p> },
    ]);
    const list = await screen.findByTestId('search-programmes');
    await waitFor(() => expect(within(list).getAllByTestId('search-programme')).toHaveLength(2));
    const [first, second] = within(list).getAllByTestId('search-programme');
    // The first channel names the row, with its source, as there are two; the others are links under
    // it, which name their source where it is another.
    expect(within(first!).getByTestId('search-programme-channel').textContent).toBe('Starling 1 · Northwind');
    const also = within(first!).getByTestId('search-programme-also');
    const others = within(also).getAllByRole('button').map((b) => b.textContent!);
    expect(others[0]).toBe('Starling 2');
    expect(others.slice(1)).toEqual([expect.stringMatching(/^Starling 3 · (?!Northwind)./)]);
    // On the air now, said where a later airing has its time.
    expect(first!.querySelector('[data-live-pill]')).toBeTruthy();
    expect(within(first!).queryByTestId('search-programme-time')).toBeNull();
    expect(within(second!).getByTestId('search-programme-time')).toBeTruthy();
    expect(second!.querySelector('[data-live-pill]')).toBeNull();
    // Under a finger each channel link is a full touch target, not a line of small text.
    for (const link of within(also).getAllByRole('button')) expect(link.className).toContain('pointer-coarse:min-h-');
    // Each link is named as it reads, and all of them by the programme.
    expect(within(also).getByRole('button', { name: 'Starling 2' })).toBeTruthy();
    expect(also.getAttribute('aria-label')).toBe('Glass Harbor Blues');
    // Past a few other channels the rest wait behind Show all (covered below).
    expect(within(also).queryByRole('button', { name: /Show all/ })).toBeNull();
    fireEvent.click(within(also).getByRole('button', { name: /^Starling 3/ }));
    await screen.findByText('guide page');
    expect(currentLocation).toBe(`/epg?source=src2&at=${Date.parse(now.program.start)}`);
  });
});

describe('a show on many channels', () => {
  it('lists four other channels, and the rest behind Show all', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [], movies: [], series: [] });
    const first = programme(1, 1, 9, 0);
    const hits = Array.from({ length: 12 }, (_, i) => ({ ...programme(i + 1, 1, 9, 0), program: { ...first.program, channelId: `c${i + 1}` } }));
    rpcMock.handlers['epg.search'] = (a) => ((a as { sourceId?: string }).sourceId === 'src2' ? [] : hits);
    renderAt('/search?q=harbor&type=programmes', [{ path: '/search', element: <SearchPage /> }]);
    const also = await screen.findByTestId('search-programme-also');
    const links = () => within(also).getAllByRole('button').filter((b) => b.textContent?.startsWith('Starling'));
    expect(links()).toHaveLength(4);
    // The count takes in the channel the row's title opens, as the palette's "12 channels" does.
    const more = within(also).getByRole('button', { name: 'Show all (12)' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(more.className).toContain('pointer-coarse:min-h-');
    fireEvent.click(more);
    expect(links()).toHaveLength(11);
    fireEvent.click(within(also).getByRole('button', { name: 'Show less' }));
    expect(links()).toHaveLength(4);
  });

  it('Back from the guide to a channel behind Show all puts focus on its link again', async () => {
    // A channel too, so the page has results to restore its place in.
    rpcMock.handlers['catalog.search'] = () => ({ live: [channel('src1', 1, 'Harbor TV')], movies: [], series: [] });
    const first = programme(1, 1, 9, 0);
    const hits = Array.from({ length: 12 }, (_, i) => ({ ...programme(i + 1, 1, 9, 0), program: { ...first.program, channelId: `c${i + 1}` } }));
    rpcMock.handlers['epg.search'] = (a) => ((a as { sourceId?: string }).sourceId === 'src2' ? [] : hits);
    renderSearch('/search?q=harbor&type=programmes');
    fireEvent.click(screen.getByRole('link', { name: 'Open search' }));
    const also = await screen.findByTestId('search-programme-also');
    fireEvent.click(within(also).getByRole('button', { name: 'Show all (12)' }));
    const hidden = within(also).getByRole('button', { name: 'Starling 11' });
    fireEvent.click(hidden);
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
    await screen.findByTestId('search-programme-also');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Starling 11'));
    expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true');
  });
});

describe('Top results', () => {
  beforeEach(() => {
    rpcMock.handlers['catalog.search'] = () => ({
      live: [channel('src1', 1, 'Harbor News')],
      movies: [vod('src1', 1, 'Glass Harbor Blues'), vod('src2', 2, 'Glass Harbor Blues')],
      series: [show('src1', 1, 'Harbor Nine'), show('src1', 2, 'Harbor Ten')],
    });
  });

  it('puts two short poster lists in one rail, counts what the tabs count, and has no step buttons where nothing scrolls', async () => {
    renderAt('/search?q=harbor', [{ path: '/search', element: <SearchPage /> }]);
    const top = await screen.findByTestId('search-top');
    // Movies and series, three titles or fewer each, share one rail instead of two half-width
    // columns of one poster each; no "See all", since no single tab holds both.
    // The series that begins with what was typed is the best answer, over them and not again in them.
    const headings = within(top).getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Harbor Nine', 'Movies and shows4', 'Channels1']);
    const rail = within(top).getByRole('heading', { name: /^Movies and shows/ }).closest('section')!;
    const names = within(rail).getAllByRole('link').filter((a) => a.getAttribute('data-grid-index') !== null).map((a) => a.getAttribute('aria-label'));
    expect(names).toEqual([expect.stringMatching(/^Glass Harbor Blues/), expect.stringMatching(/^Harbor Ten/)]);
    expect(within(rail).queryByRole('link', { name: /See all/ })).toBeNull();
    // The heading counts copies, as the tabs do: the film from two sources is one card that says so.
    expect(screen.getByRole('tab', { name: /Movies/ }).textContent).toContain('2');
    expect(screen.getByRole('tab', { name: /Shows/ }).textContent).toContain('2');
    expect(within(rail).getByRole('link', { name: /^Glass Harbor Blues/ }).getAttribute('aria-label')).toContain('2 sources');
    // jsdom lays nothing out, so no rail scrolls: no disabled arrows beside See all.
    expect(within(top).queryByRole('button', { name: 'Scroll forward' })).toBeNull();
    expect(within(top).queryByRole('button', { name: 'Scroll back' })).toBeNull();
  });

  it('keeps a long list in a rail of its own, and leads with the type it found most of', async () => {
    rpcMock.handlers['catalog.search'] = () => ({
      live: [1, 2, 3, 4, 5, 6].map((i) => channel('src1', i, `Harbor ${i} TV`)),
      movies: [1, 2, 3, 4, 5].map((i) => vod('src1', i, `Harbor ${i}`)),
      series: [show('src1', 1, 'Harbor Nine')],
    });
    renderAt('/search?q=harbor', [{ path: '/search', element: <SearchPage /> }]);
    const top = await screen.findByTestId('search-top');
    // Six channels, five movies, one series: the channels come first, on a phone too.
    expect(within(top).getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Harbor 1', 'Channels6', 'Movies5', 'Shows1']);
    // A rail of one type keeps its "See all" to that type's tab.
    expect(within(within(top).getByRole('heading', { name: /^Movies/ }).closest('section')!).getByRole('link', { name: /See all/ })).toBeTruthy();
  });

  it('Back from a series puts focus on that series, not on the movie with the same place', async () => {
    // Four movies beside the best answer keep the two rails apart, so the first series and the first movie share index 0.
    rpcMock.handlers['catalog.search'] = () => ({
      live: [],
      movies: [1, 2, 3, 4, 5].map((i) => vod('src1', i, `Harbor ${i}`)),
      series: [show('src1', 1, 'Harbor Nine'), show('src1', 2, 'Harbor Ten')],
    });
    renderSearch('/search?q=harbor');
    fireEvent.click(screen.getByRole('link', { name: 'Open search' }));
    const top = await screen.findByTestId('search-top');
    const series = await within(top).findByRole('link', { name: /^Harbor Nine/ });
    expect(series.getAttribute('data-grid-index')).toBe('0');
    fireEvent.click(series);
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
    await screen.findByTestId('search-top');
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Harbor Nine/));
  });

  it('See all opens the tab with focus on its first result, not in the search field', async () => {
    rpcMock.handlers['catalog.search'] = () => ({
      live: [],
      movies: [1, 2, 3, 4, 5].map((i) => vod('src1', i, `Harbor ${i}`)),
      series: [show('src1', 1, 'Harbor Nine'), show('src1', 2, 'Harbor Ten')],
    });
    renderSearch('/search?q=harbor');
    fireEvent.click(screen.getByRole('link', { name: 'Open search' }));
    const field = screen.getByRole('searchbox');
    await waitFor(() => expect(document.activeElement).toBe(field));
    const top = await screen.findByTestId('search-top');
    const seeAll = within(within(top).getByRole('heading', { name: /^Shows/ }).closest('section')!).getByRole('link', { name: /See all/ });
    seeAll.focus();
    fireEvent.click(seeAll);
    // The grid takes focus as one, with its cursor on the first title.
    const grid = await screen.findByTestId('vod-search-series');
    await waitFor(() => expect(grid.contains(document.activeElement)).toBe(true));
    await new Promise((r) => setTimeout(r, 120));
    expect(document.activeElement).not.toBe(field);
  });
});

describe('the landing reaches every category from the top', () => {
  const cat = (i: number): Category => ({ id: `k${i}`, sourceId: 'src1', contentType: 'movie', name: `Group ${i}`, hidden: false, itemCount: 5, position: i });

  it('has the first categories as chips above the rows, and the button beside them has them all', async () => {
    rpcMock.handlers['catalog.categories'] = () => [...Array.from({ length: 30 }, (_, i) => cat(i)), { ...cat(99), name: 'Hidden one', hidden: true }];
    rpcMock.handlers['catalog.recentlyAdded'] = () => [];
    renderAt('/s/src1/movies', [{ path: '/s/:sourceId/movies', element: <VodLandingPage kind="movie" /> }]);
    const chips = await screen.findByRole('group', { name: 'Categories' });
    await waitFor(() => expect(within(chips).getAllByTestId('vod-category-chip')).toHaveLength(CHIPS_MAX));
    expect(within(chips).getByRole('link', { name: 'Group 0' }).getAttribute('href')).toBe('/s/src1/movies/c/k0');
    // Before the rows in the page (Recently added is empty here and draws nothing).
    const row = await screen.findByRole('heading', { name: /^Group 0/ });
    expect(chips.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Hiding and showing them is up here as well.
    expect(within(await openToolsMenu()).getByRole('menuitem', { name: 'Manage categories (1 hidden)' })).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'All categories, 30 categories' }));
    const list = await screen.findByRole('list', { name: 'Categories' });
    expect(within(list).getAllByRole('link').length).toBeGreaterThan(8);
    expect(within(list).queryByRole('link', { name: /Hidden one/ })).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Filter categories'), { target: { value: 'Group 29' } });
    expect((await findListLink(/^Group 29/)).getAttribute('href')).toBe('/s/src1/movies/c/k29');
  });
});

describe('Search names a channel as Live TV does (round 5)', () => {
  /** The name part and the quiet tag ChannelName draws inside `el`. */
  const drawn = (el: HTMLElement) => {
    const tag = within(el).getByTestId('channel-name-tag');
    return [tag.previousElementSibling!.textContent, tag.textContent];
  };

  it('a channel result and a programme row put the country tag after the name, quiet', async () => {
    rpcMock.handlers['catalog.search'] = () => ({ live: [channel('src1', 1, 'US| Harbor News HD'), channel('src1', 2, 'UK| Harbor')], movies: [], series: [] });
    rpcMock.handlers['epg.search'] = (a) => ((a as { sourceId?: string }).sourceId === 'src2' ? [] : [{ ...programme(1, 0, 23, 0), channelName: 'US| Harbor News HD' }]);
    renderAt('/search?q=harbor', [{ path: '/search', element: <SearchPage /> }]);
    const top = await screen.findByTestId('search-top');
    // The best answer says it in full, as one name.
    expect(within(screen.getByTestId('search-best')).getByRole('heading', { name: 'Harbor (UK)' })).toBeTruthy();
    // Screen readers hear the name as the tile shows it, the tag after it (w-a11y-03). The tile's
    // name starts with it (after a bidi isolate).
    const result = await within(top).findByRole('button', { name: /^\W?Harbor News HD \(US\)/ });
    expect(drawn(result)).toEqual(['Harbor News HD', 'US']);
    expect(within(result).getByTestId('channel-name-tag').className).toContain('text-fg-subtle');
    // In a line of text the tag stands in brackets.
    expect((await screen.findByTestId('search-programme-line')).textContent).toMatch(/^\W?Harbor News HD \(US\)/);
  });

  it('with "Hide country tags" on, a channel result leaves the tag out', async () => {
    rpcMock.handlers['settings.get'] = () => settings({ stripCountryPrefix: true });
    rpcMock.handlers['catalog.search'] = () => ({ live: [channel('src1', 1, 'US| Harbor News HD'), channel('src1', 2, 'US| Harbor Sport')], movies: [], series: [] });
    renderAt('/search?q=harbor', [{ path: '/search', element: <SearchPage /> }]);
    const best = await screen.findByTestId('search-best');
    expect(within(best).getByRole('heading', { name: 'Harbor News HD' })).toBeTruthy();
    const tile = within(await screen.findByTestId('vod-search-channels')).getByRole('button', { name: /Harbor Sport/ });
    expect(tile.getAttribute('aria-label')).not.toContain('US');
    expect(tile.textContent).not.toContain('US');
    expect(within(tile).queryByTestId('channel-name-tag')).toBeNull();
  });
});
