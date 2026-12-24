/** The top of Home by itself: the words and buttons for each kind of thing, the stills, the picture. */

import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';
import { itemKey, type EpgProgram, type ItemRef, type SeriesDetail } from '@/api/types';

import { installDomStubs, makeSource, playerMock, rpcMock } from '../../test/harness';
import type { HomePick, LivePick, TitlePick } from '../picks';
import { asked, channel, film, half, hero, heroTitle, live, mockHome, movie, radio, series, show, spoken, stills } from './fixtures';

configure({ asyncUtilTimeout: 4000 });

const playCatchup = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
}));
const toggleWindowFill = vi.hoisted(() => vi.fn());
vi.mock('@/features/player', () => ({
  playItem: (...a: unknown[]) => (playerMock.playItem as (...x: unknown[]) => Promise<void>)(...a),
  usePlayerStore: { getState: () => ({ isWindowFilled: false, toggleWindowFill }) },
}));
vi.mock('@/features/live/lib/playback', () => ({ playCatchup }));

const { queryClient } = await import('@/api/query');
const { HomeHero } = await import('../HomeHero');
const { CardMenuContext, ChannelMenuContext, PosterMenuContext } = await import('../cards');
const { usePlaying } = await import('../../playing');

const IMG = (url: string) => `/api/img?${new URLSearchParams({ url, sourceId: 's1' })}`;
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
/** On air: half an hour gone, half an hour to go. */
const programme = (title: string, over: Partial<EpgProgram> = {}): EpgProgram => ({ channelId: 'x', title, start: at(-30), end: at(30), ...over });

const onChannel = (ref: ItemRef, name: string, over: Partial<LivePick> = {}): LivePick => ({ kind: 'live', key: itemKey(ref), ref, name, channel: channel(ref, name), ...over });
const title = (ref: ItemRef, name: string, over: Partial<TitlePick> = {}): TitlePick => ({ kind: 'title', key: itemKey(ref), ref, name, ...over });

const menus = { channel: vi.fn(), card: vi.fn(), poster: vi.fn() };
const play = vi.fn();

type Props = Partial<ComponentProps<typeof HomeHero>>;
/** `HomeHero` as the page has it: a press on a still chooses it. `show` changes what the page gives it. */
function renderHero(picks: readonly HomePick[], props: Props = {}) {
  let set: (p: Props) => void = () => undefined;
  function Home() {
    const [over, setOver] = useState<Props>({ picks, ...props });
    const [chosen, setChosen] = useState<string | null>(null);
    set = (p) => setOver((was) => ({ ...was, ...p }));
    return (
      <ChannelMenuContext.Provider value={menus.channel}>
        <CardMenuContext.Provider value={menus.card}>
          <PosterMenuContext.Provider value={menus.poster}>
            <main id="main" tabIndex={-1}>
              <HomeHero
                picks={picks}
                chosen={chosen}
                onChoose={setChosen}
                loading={false}
                more={false}
                sourceById={new Map([['s1', makeSource('s1')]])}
                favorites={new Set()}
                play={play}
                menuFor={(p) => (p.position ? [{ id: 'remove', label: 'Remove', onSelect: () => undefined }] : undefined)}
                {...over}
              />
              <p>the rows</p>
            </main>
          </PosterMenuContext.Provider>
        </CardMenuContext.Provider>
      </ChannelMenuContext.Provider>
    );
  }
  const router = createMemoryRouter([{ path: '*', element: <Home /> }]);
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { show: (p: Props) => act(() => set(p)) };
}

const button = (name: string | RegExp) => within(hero()).getByRole('button', { name });
const tab = (name: string) => within(hero()).getAllByRole('tab').find((b) => spoken(b.getAttribute('aria-label')) === name)!;
const chosenTab = () => within(hero()).getByRole('tab', { selected: true });
const key = (k: string) => fireEvent.keyDown(document.activeElement!, { key: k });
/** The words of the hero, facts included, as they are read out. */
const words = () => (hero().querySelector('[data-hero-actions]')!.parentElement!.textContent ?? '').replace(/\s+/g, ' ');
const commands = () => [...new Set(rpcMock.calls.map((c) => c.cmd))].sort();

beforeAll(installDomStubs);
beforeEach(() => {
  queryClient.clear();
  queryClient.setDefaultOptions({ queries: { retry: false, gcTime: Infinity } });
  mockHome();
  for (const spy of [menus.channel, menus.card, menus.poster, play, playCatchup, playerMock.playItem, toggleWindowFill]) spy.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.documentElement.removeAttribute('dir');
  usePlaying.setState({ item: null, movable: false, inHero: false });
});

describe('a channel', () => {
  const c1 = live('c1');
  const row = channel(c1, 'US| News 24 HD', { number: 12, logoUrl: 'https://img.test/logo.png', archive: { enabled: true, durationHours: 48 } });

  it('is billed by what is on, with the channel, its times and what is left', async () => {
    const now = programme('Morning Bulletin');
    mockHome({ items: { c1: row } });
    rpcMock.handlers['epg.programs'] = () => [{ ...now, description: 'All that matters today.' }];
    renderHero([onChannel(c1, 'US| News 24 HD', { programme: now })]);
    expect(heroTitle()).toBe('Morning Bulletin');
    expect(await within(hero()).findByText('All that matters today.')).toBeTruthy();
    expect(words()).toMatch(/Live/);
    expect(words()).toMatch(/News 24 HD/);
    expect(words()).toMatch(/30m left/);
    // Reads what the app holds, and nothing of the provider's.
    expect(commands().filter((c) => !/^(settings\.get|catalog\.item|epg\.programs)$/.test(c))).toEqual([]);
    expect(asked('catalog.item')).toEqual([{ ref: c1 }]);
    expect(asked('epg.programs')).toHaveLength(1);
  });

  it('without a guide is billed by its name, with its number and its group', async () => {
    mockHome({ items: { c1: row } });
    renderHero([onChannel(c1, 'News 24')]);
    expect(heroTitle()).toBe('News 24');
    expect(words()).toContain('No guide information');
    await waitFor(() => expect(words()).toMatch(/12.*News/));
    expect(within(hero()).queryByTestId('home-hero-restart')).toBeNull();
    expect(asked('epg.programs')).toEqual([]);
  });

  it('watches, starts over where the channel keeps an archive, and offers its menu', async () => {
    const now = programme('Morning Bulletin');
    mockHome({ items: { c1: row } });
    renderHero([onChannel(c1, 'News 24', { programme: now })]);
    fireEvent.click(button('Watch live'));
    expect(play).toHaveBeenCalledWith({ ref: c1, title: 'News 24', posterUrl: undefined });
    fireEvent.click(await within(hero()).findByRole('button', { name: 'Start over' }));
    await waitFor(() => expect(playCatchup).toHaveBeenCalledTimes(1));
    // 0: from the beginning, also when its archive plays already.
    expect(playCatchup).toHaveBeenCalledWith(row, 'xtream', now, expect.any(Number), 'News 24', 0);
    fireEvent.click(button('More actions for News 24'));
    expect(menus.channel).toHaveBeenCalledWith(expect.objectContaining({ channel: row, nowTitle: 'Morning Bulletin' }));
    (menus.channel.mock.calls[0]![0] as { onPlay(): void }).onPlay();
    expect(play).toHaveBeenCalledTimes(2);
  });

  it('while it is on air in the player its button gives it the window; an archive of it is not what it starts', () => {
    renderHero([onChannel(c1, 'News 24')]);
    act(() => usePlaying.setState({ item: { ref: c1, isLive: true, title: 'News 24' } }));
    expect(button('Full window')).toBe(within(hero()).getByTestId('home-hero-play'));
    act(() => usePlaying.setState({ item: { ref: c1, isLive: false, title: 'News 24', archive: { title: 'Last Night', start: at(-600) } }, movable: true }));
    // Nor is its picture that of what is on.
    expect(within(hero()).queryByTestId('hero-open')).toBeNull();
    expect(button('Watch live')).toBeTruthy();
    // It failed, or plays in VLC: the button starts it (again).
    act(() => usePlaying.setState({ item: { ref: c1, isLive: true, title: 'News 24', failed: true } }));
    expect(button('Watch live')).toBeTruthy();
    act(() => usePlaying.setState({ item: { ref: c1, isLive: true, title: 'News 24', elsewhere: true } }));
    expect(button('Watch live')).toBeTruthy();
  });

  it('while a past programme of it plays is billed by that one, and the way back to what is on is a press away', async () => {
    mockHome({ items: { c1: row } });
    const archive = { title: 'Last Night at Eight', start: '2026-10-11T18:00:00Z', end: '2026-10-11T19:30:00Z' };
    usePlaying.setState({ item: { ref: c1, isLive: false, title: 'News 24', archive } });
    renderHero([onChannel(c1, 'US| News 24 HD', { archive }), title(movie('m1'), 'The Long Signal')]);
    expect(heroTitle()).toBe('Last Night at Eight');
    expect(words()).toMatch(/Catch-up.*News 24 HD.*\d.*–/);
    expect(words()).not.toMatch(/\bLive\b|left|No guide information/);
    expect(stills()[0]).toBe('Last Night at Eight, Catch-up, News 24 HD (US)');
    fireEvent.click(button('Full window'));
    await waitFor(() => expect(toggleWindowFill).toHaveBeenCalledTimes(1));
    expect(play).not.toHaveBeenCalled();
    fireEvent.click(button('Back to live'));
    expect(play).toHaveBeenCalledWith({ ref: c1, title: 'US| News 24 HD', posterUrl: 'https://img.test/logo.png' });
    // In VLC it has a window of its own: nothing to give this one to, and no way back needed.
    act(() => usePlaying.setState({ item: { ref: c1, isLive: false, title: 'News 24', archive, elsewhere: true } }));
    expect(button('Watch live')).toBeTruthy();
    expect(within(hero()).queryByRole('button', { name: 'Back to live' })).toBeNull();
  });

  it('has nothing to start over without an archive', async () => {
    mockHome({ items: { c1: { ...row, archive: undefined } } });
    renderHero([onChannel(c1, 'News 24', { programme: programme('Morning Bulletin') })]);
    await waitFor(() => expect(asked('catalog.item')).toHaveLength(1));
    await act(() => Promise.resolve());
    expect(within(hero()).queryByRole('button', { name: 'Start over' })).toBeNull();
  });

  it('a favorite is a toggle, which waits until it is known whether it is one', async () => {
    mockHome({ items: { c1: row } });
    rpcMock.handlers['favorites.toggle'] = () => ({ isFavorite: true });
    const page = renderHero([onChannel(c1, 'News 24')], { favorites: undefined });
    const heart = button('Favorite');
    expect(heart.getAttribute('aria-pressed')).toBeNull();
    expect(heart.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(heart);
    page.show({ favorites: new Set() });
    expect(heart.getAttribute('aria-pressed')).toBe('false');
    expect(heart.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(heart);
    // A second press before the first is through does not undo it.
    fireEvent.click(heart);
    await waitFor(() => expect(asked('favorites.toggle')).toHaveLength(1));
    page.show({ favorites: new Set([itemKey(c1)]) });
    expect(heart.getAttribute('aria-pressed')).toBe('true');
  });

  it('a station plays, and is not said to be without a guide', () => {
    renderHero([onChannel(radio('r1'), 'Jazz FM')]);
    expect(button('Play')).toBeTruthy();
    expect(words()).not.toContain('No guide information');
  });

  it('cannot be played while its source is not known', () => {
    renderHero([onChannel(c1, 'News 24')], { sourceById: new Map() });
    expect((button('Watch live') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('a film or a show', () => {
  const m1 = movie('m1');
  const row = film(m1, 'EN - The Long Signal (2024) [4K]', { titleBase: 'The Long Signal', year: 2024, plot: 'Two operators, one tower.', rating: 7.4, genres: ['Drama', 'Mystery', 'Thriller'], durationSeconds: 6780 });

  it('half-watched: goes on where it was left, or from the start, and offers the menu of its card', async () => {
    mockHome({ items: { m1: row } });
    const position = half(m1, 'EN - The Long Signal (2024) [4K]');
    renderHero([title(m1, 'The Long Signal', { position, posterUrl: 'https://img.test/m1.jpg' })]);
    await waitFor(() => expect(words()).toContain('Two operators, one tower.'));
    // As its page has it: the base title, its year among the facts, and at most two genres.
    expect(heroTitle()).toBe('The Long Signal');
    expect(words()).toMatch(/2024.*1h 53m.*7\.4out of 10.*Drama.*Mystery/);
    expect(words()).not.toMatch(/Thriller|4K|\(2024\)/);

    fireEvent.click(button('Resume · 1h left'));
    expect(play).toHaveBeenCalledWith({ ref: m1, episodeId: undefined, title: 'The Long Signal', subtitle: undefined, posterUrl: 'https://img.test/m1.jpg' });
    fireEvent.click(button('Start over'));
    await waitFor(() => expect(playerMock.playItem).toHaveBeenCalledWith(expect.objectContaining({ ref: m1, fromStart: true, fill: true })));
    expect(within(hero()).getByRole('link', { name: 'Details' }).getAttribute('href')).toBe('/s/s1/movie/m1');
    fireEvent.click(button('More actions for The Long Signal'));
    expect(menus.card).toHaveBeenCalledWith(expect.objectContaining({ label: 'The Long Signal', items: [expect.objectContaining({ id: 'remove' })] }));
    // Its row and its place, both kept by the app.
    expect(commands().filter((c) => !/^(settings\.get|catalog\.item|positions\.get)$/.test(c))).toEqual([]);
    expect(asked('catalog.item')).toEqual([{ ref: m1 }]);
  });

  it('while it plays its button gives it the window, and nothing would start it over', async () => {
    renderHero([title(m1, 'The Long Signal', { item: row, position: half(m1, 'The Long Signal') })]);
    expect(button('Start over')).toBeTruthy();
    act(() => usePlaying.setState({ item: { ref: m1, isLive: false, title: 'The Long Signal' } }));
    expect(button('Full window')).toBe(within(hero()).getByTestId('home-hero-play'));
    expect(within(hero()).queryByRole('button', { name: 'Start over' })).toBeNull();
    fireEvent.click(button('Full window'));
    await waitFor(() => expect(toggleWindowFill).toHaveBeenCalledTimes(1));
    expect(play).not.toHaveBeenCalled();
  });

  it('a half-watched episode says which one, and plays that one', async () => {
    const x = series('x');
    mockHome({ items: { x: show(x, 'Harbor Lights', { plot: 'A port town.' }) } });
    const position = half(x, 'Harbor Lights', { episodeId: 'e4', snapshot: { title: 'Harbor Lights', subtitle: 'S2 E4 · Calm Before', contentType: 'series' } });
    renderHero([title(x, 'Harbor Lights', { position })]);
    await waitFor(() => expect(words()).toContain('S2 E4 · Calm Before A port town.'));
    fireEvent.click(button(/^Resume/));
    expect(play).toHaveBeenCalledWith(expect.objectContaining({ ref: x, episodeId: 'e4', subtitle: 'S2 E4 · Calm Before' }));
    fireEvent.click(button(/^More actions/));
    expect(menus.card).toHaveBeenCalledWith(expect.objectContaining({ header: { title: 'Harbor Lights', subtitle: 'S2 E4 · Calm Before' } }));
  });

  it('a new film plays, can be saved, and offers the menu of its poster; its row is not asked for again', async () => {
    mockHome({ items: { m1: row } });
    rpcMock.handlers['watchlist.add'] = () => null;
    renderHero([title(m1, 'The Long Signal', { item: row, posterUrl: 'https://img.test/m1.jpg', year: 2024 })]);
    expect(words()).toContain('Two operators, one tower.');
    fireEvent.click(button('Play'));
    await waitFor(() => expect(playerMock.playItem).toHaveBeenCalledWith(expect.objectContaining({ ref: m1, title: 'The Long Signal', categoryId: 'g', fill: true })));
    expect(within(hero()).queryByRole('button', { name: 'Start over' })).toBeNull();
    const save = within(hero()).getByTestId('mylist-button');
    await waitFor(() => expect(save.getAttribute('aria-pressed')).toBe('false'));
    fireEvent.click(button(/^More actions/));
    expect(menus.poster).toHaveBeenCalledWith(expect.objectContaining({ item: { ref: m1, name: 'The Long Signal', year: 2024, posterUrl: 'https://img.test/m1.jpg' }, sourceKind: 'xtream' }));
    expect(asked('catalog.item')).toEqual([]);
  });

  it('a show says which episode comes next once the app knows its seasons, and does not ask the provider for them', async () => {
    const x = series('x');
    const item = show(x, 'Harbor Lights');
    renderHero([title(x, 'Harbor Lights', { item })]);
    await waitFor(() => expect(asked('positions.forSeries')).toHaveLength(1));
    expect(button('Play')).toBeTruthy();
    expect(commands().filter((c) => /^(xtream|stalker|m3u)\./.test(c))).toEqual([]);
    const { seriesDetailQuery } = await import('@/features/vod/hooks/queries');
    const detail: SeriesDetail = { item, seasons: [{ number: 1, episodes: [{ id: 'e1', seriesRef: x, season: 1, episode: 1, title: 'Arrival' }] }], cast: [], backdrops: [], providerDetailsUnavailable: false };
    act(() => void queryClient.setQueryData(seriesDetailQuery('xtream', x).queryKey, detail));
    expect(await within(hero()).findByRole('button', { name: 'Play S01E01' })).toBeTruthy();
    expect(words()).toContain('1 season');
  });

  it('one the app has no row of (a portal lists its titles live) shows what was saved of it', async () => {
    renderHero([title(m1, 'The Long Signal', { posterUrl: 'https://img.test/m1.jpg', year: 2024 })]);
    await waitFor(() => expect(hero().querySelector('[data-hero-art] img')?.getAttribute('src')).toBe(IMG('https://img.test/m1.jpg')));
    expect(heroTitle()).toBe('The Long Signal');
    expect(words()).toContain('2024');
  });

  it("a portal's title is not looked up, on the picture or among the stills: the catalog has no row of one", async () => {
    const portal = makeSource('s1', { kind: 'stalker', name: 'Night Portal' });
    mockHome({ sources: [portal], items: { 'c 1': channel(live('c 1'), 'News 24') } });
    renderHero([title(m1, 'The Long Signal', { year: 2024 }), onChannel(live('c 1'), 'News 24'), title(movie('m2'), 'Second Wind')], { sourceById: new Map([['s1', portal]]) });
    // The portal's channels are in the catalog.
    await waitFor(() => expect(asked('catalog.item')).toEqual([{ ref: live('c 1') }]));
    fireEvent.click(tab('Second Wind'));
    await act(() => Promise.resolve());
    expect(heroTitle()).toBe('Second Wind');
    expect(asked('catalog.item')).toEqual([{ ref: live('c 1') }]);
  });
});

describe('the stills under it', () => {
  const picks = [
    title(movie('m1'), 'The Long Signal', { item: film(movie('m1'), 'The Long Signal') }),
    onChannel(live('c 1'), 'US| News 24', { programme: programme('Morning Bulletin') }),
    title(series('x'), 'Harbor Lights', { item: show(series('x'), 'Harbor Lights') }),
  ];

  it('are tabs with whole names, of which the chosen one names the words', () => {
    renderHero(picks);
    expect(within(hero()).getByRole('tablist', { name: 'More to watch now' })).toBeTruthy();
    expect(stills()).toEqual(['The Long Signal', 'Morning Bulletin, Live, News 24 (US)', 'Harbor Lights']);
    for (const name of stills()) {
      fireEvent.click(tab(name));
      expect(heroTitle()).toBe(name.split(',')[0]);
      const panel = within(hero()).getByRole('tabpanel');
      expect(chosenTab().getAttribute('aria-controls')).toBe(panel.id);
      // An id in a page has no spaces, whatever the provider's has.
      expect(panel.getAttribute('aria-labelledby')).toBe(chosenTab().id);
      expect(chosenTab().id).not.toMatch(/\s/);
    }
    expect(new Set(within(hero()).getAllByRole('tab').map((b) => b.id)).size).toBe(3);
  });

  it('the arrows, Home and End choose on the way and keep the focus, from a film to a channel too', () => {
    renderHero(picks);
    act(() => chosenTab().focus());
    key('ArrowRight');
    expect(heroTitle()).toBe('Morning Bulletin');
    expect(document.activeElement).toBe(chosenTab());
    key('End');
    expect(heroTitle()).toBe('Harbor Lights');
    key('Home');
    expect(heroTitle()).toBe('The Long Signal');
    expect(document.activeElement).toBe(chosenTab());
    // One stop for Tab.
    expect(within(hero()).getAllByRole('tab').filter((b) => b.tabIndex === 0)).toEqual([chosenTab()]);
  });

  it('let go of an arrow at their ends, and of up and down', () => {
    renderHero(picks);
    act(() => chosenTab().focus());
    // fireEvent answers false once something took the key.
    expect(key('ArrowLeft')).toBe(true);
    expect(key('ArrowDown')).toBe(true);
    expect(key('ArrowRight')).toBe(false);
    key('End');
    expect(key('ArrowRight')).toBe(true);
    expect(heroTitle()).toBe('Harbor Lights');
  });

  it('run the other way in a language written from right to left', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const style = vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({ direction: 'rtl' }) as CSSStyleDeclaration);
    renderHero(picks);
    act(() => chosenTab().focus());
    key('ArrowLeft');
    expect(heroTitle()).toBe('Morning Bulletin');
    key('ArrowRight');
    expect(heroTitle()).toBe('The Long Signal');
    style.mockRestore();
  });

  it('nothing changes by itself, however long one looks', () => {
    vi.useFakeTimers();
    renderHero(picks);
    act(() => void vi.advanceTimersByTime(60 * 60_000));
    expect(heroTitle()).toBe('The Long Signal');
  });

  it('are not there for a single thing, and their place is kept while more may come', () => {
    const page = renderHero([picks[0]!], { more: true });
    expect(within(hero()).queryByRole('tablist')).toBeNull();
    expect(within(hero()).queryByRole('tabpanel')).toBeNull();
    expect(within(hero()).getByTestId('home-picks-skeleton')).toBeTruthy();
    page.show({ picks });
    expect(within(hero()).queryByTestId('home-picks-skeleton')).toBeNull();
    expect(stills()).toHaveLength(3);
    page.show({ picks: [picks[0]!], more: false });
    expect(within(hero()).queryByTestId('home-picks-skeleton')).toBeNull();
  });

  it('ask for the row of what is only known from a snapshot, once, and for nothing of the provider', async () => {
    mockHome({ items: { m9: film(movie('m9'), 'Saved') } });
    renderHero([...picks, title(movie('m9'), 'Saved')]);
    await waitFor(() => expect(asked('catalog.item')).toHaveLength(2));
    expect(asked('catalog.item')).toEqual(expect.arrayContaining([{ ref: live('c 1') }, { ref: movie('m9') }]));
    fireEvent.click(tab('Saved'));
    await act(() => Promise.resolve());
    expect(asked('catalog.item')).toHaveLength(2);
    expect(commands().filter((c) => /^(xtream|stalker|m3u)\./.test(c))).toEqual([]);
  });
});

describe('the focus, when what holds it goes', () => {
  const picks = [title(movie('m1'), 'One', { item: film(movie('m1'), 'One') }), title(movie('m2'), 'Two', { item: film(movie('m2'), 'Two') }), title(movie('m3'), 'Three', { item: film(movie('m3'), 'Three') })];

  it('goes from its words to the main button of the one that comes', () => {
    const page = renderHero(picks);
    act(() => button('More actions for One').focus());
    page.show({ picks: picks.slice(1) });
    expect(heroTitle()).toBe('Two');
    expect(document.activeElement).toBe(within(hero()).getByTestId('home-hero-play'));
  });

  it('goes from its still to the chosen one', () => {
    const page = renderHero(picks);
    act(() => chosenTab().focus());
    page.show({ picks: picks.slice(1) });
    expect(document.activeElement).toBe(chosenTab());
    expect(spoken(chosenTab().getAttribute('aria-label'))).toBe('Two');
  });

  it('goes to the main button with the row of stills, and to the page with the last thing', () => {
    const page = renderHero(picks.slice(0, 2));
    fireEvent.click(tab('Two'));
    act(() => chosenTab().focus());
    page.show({ picks: picks.slice(0, 1) });
    expect(document.activeElement).toBe(within(hero()).getByTestId('home-hero-play'));
    page.show({ picks: [] });
    expect(screen.queryByTestId('home-hero')).toBeNull();
    expect(document.activeElement).toBe(document.getElementById('main'));
  });

  it('stays where it is otherwise', () => {
    const page = renderHero(picks);
    act(() => button('Play').focus());
    page.show({ picks: picks.slice(0, 2) });
    expect(document.activeElement).toBe(button('Play'));
    act(() => (document.activeElement as HTMLElement).blur());
    page.show({ picks: picks.slice(1, 2) });
    expect(document.activeElement).toBe(document.body);
  });
});

describe('its picture', () => {
  const wide = 'https://img.test/wide.jpg';
  const poster = 'https://img.test/poster.jpg';
  const art = () => hero().querySelector<HTMLElement>('[data-hero-art]')!;
  const src = () => art().querySelector('img')?.getAttribute('src');
  const broken = () => fireEvent.error(art().querySelector('img')!);

  it('comes first, through the image cache, and is decoration', () => {
    renderHero([title(movie('m1'), 'One', { item: film(movie('m1'), 'One', { backdropUrl: wide }) })]);
    expect(src()).toBe(IMG(wide));
    expect(art().querySelector('img')!.getAttribute('fetchpriority')).toBe('high');
    expect(art().getAttribute('aria-hidden')).toBe('true');
    expect(within(hero()).queryByRole('img')).toBeNull();
    // Nothing over it blurs what is behind: that is redrawn with every frame of a scroll.
    expect(hero().innerHTML).not.toMatch(/backdrop-blur|glass-blur/);
  });

  it('gives way to the poster when it does not load, and that to a card in the colour of the name', () => {
    renderHero([title(movie('m1'), 'One', { item: film(movie('m1'), 'One', { backdropUrl: wide, posterUrl: poster }), posterUrl: poster })]);
    broken();
    expect(src()).toBe(wide);
    broken();
    expect(src()).toBe(`${IMG(wide)}&retry=1`);
    broken();
    expect(src()).toBe(IMG(poster));
    broken();
    broken();
    broken();
    expect(art().querySelector('img')).toBeNull();
    expect(art().querySelector<HTMLElement>('[data-ident]')!.style.background).toContain('gradient');
  });

  it("is the channel's own card when the programme has none", () => {
    renderHero([onChannel(live('c1'), 'News 24', { channel: channel(live('c1'), 'News 24', { number: 12 }) })]);
    expect(art().querySelector('[data-ident]')!.textContent).toBe('12');
  });
});

describe('on a narrow phone', () => {
  it('nothing of it is cut: its one column can shrink, and the buttons wrap (L2-visual-5)', () => {
    renderHero([title(movie('m1'), 'One', { item: film(movie('m1'), 'One') })]);
    expect(hero().className).toContain('grid-cols-[minmax(0,1fr)]');
    const column = hero().querySelector('[data-hero-actions]')!;
    expect(column.className).toContain('flex-wrap');
    expect(column.parentElement!.className).toMatch(/\bmin-w-0\b.*grid-cols-\[minmax\(0,1fr\)\]/);
  });
});

describe('while nothing is known yet', () => {
  it('there is a placeholder of the same frame, and nothing in it to press or read', () => {
    renderHero([], { loading: true });
    const placeholder = screen.getByTestId('hero-skeleton');
    expect(placeholder.getAttribute('data-hero')).toBe('home');
    expect(placeholder.getAttribute('aria-hidden')).toBe('true');
    expect(placeholder.querySelector('button, a')).toBeNull();
    const min = (e: HTMLElement) => e.className.split(' ').find((c) => c.startsWith('sm:min-h-'));
    cleanup();
    renderHero([title(movie('m1'), 'One', { item: film(movie('m1'), 'One') })]);
    expect(min(hero())).toBe(min(placeholder));
  });
});
