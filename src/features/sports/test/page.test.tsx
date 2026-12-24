// Game Day (/sports), what it lists: the day and the league in the URL, the chips with their counts, the team
// search and the week behind it, the filters and what they remember, the sections, and what stands where there
// is nothing to list. The top of the page, the cards, the channels, hidden scores and side by side have files of
// their own next to this one.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Game } from '../lib/types';
import { ALL, ESPN, EVENT, bearsGame, bearsLive, card, data, followedReads, h, hero, keysOf, open, openReady, rpc, search, setDay, setStreams, strip, today, usePageSetup } from './pageHarness';

const { useShellStore } = await import('@/shell/store');
const { pickDay } = await import('../paths');
const { invalidate } = await import('@/api/query');
const { handleImportEvent, resetProgressForTests } = await import('@/features/sources/lib/progress');

/** The Today tab, named with its date ("Today Oct 25"). */
const TODAY = /^Today /;
const VIEWS = ['all', 'nfl', 'cfb', 'nba', 'mlb'] as const;
const chip = (view: (typeof VIEWS)[number]) => screen.getByTestId(`sports-view-${view}`);
const chips = () => VIEWS.map((v) => chip(v).textContent);
const pressed = (el: HTMLElement) => el.getAttribute('aria-pressed') === 'true';
const heading = (id: string) => within(screen.getByTestId(`sports-${id}`)).getByRole('heading', { level: 2 }).textContent;
const section = (id: string) => keysOf(screen.getByTestId(`sports-${id}`));

usePageSetup();

describe('the day and the league', () => {
  it('sets the header, keeps one h1 and asks for today in every league', async () => {
    setDay([h.game('1')]);
    open();
    await screen.findByTestId('sports-game');
    expect(useShellStore.getState().header?.title).toBe('Game Day');
    expect(screen.getAllByRole('heading', { level: 1 }).map((e) => e.textContent)).toEqual(['Game Day']);
    expect(data.dayCalls.at(-1)).toEqual({ day: today(), leagues: ALL });
    expect(data.liveCalls.at(-1)).toEqual(ALL);
  });

  it('shows two weeks of Eastern days around today and keeps the picked day in the URL', async () => {
    const tomorrow = strip()[8]!;
    setDay([h.game('1')]);
    setDay([h.game('2', { startMs: Date.now() + 26 * h.HOUR, etDate: tomorrow })], tomorrow);
    open();
    const tabs = within(screen.getByRole('tablist', { name: 'Day' })).getAllByRole('tab');
    expect(tabs).toHaveLength(15);
    expect(tabs.slice(6, 9).map((t) => t.textContent?.split(' ')[0])).toEqual(['Yesterday', 'Today', 'Tomorrow']);
    // Yesterday, Today and Tomorrow are drawn by name; their date is read with it, and in the tooltip.
    expect(tabs[7]!.textContent).toMatch(/^Today \w{3} \d{1,2}$/);
    expect(tabs[9]!.textContent).toMatch(/^\w{3} \w{3} \d{1,2}$/);
    expect(screen.getByRole('tab', { name: TODAY }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('sports-day-panel').getAttribute('aria-labelledby')).toBe(`sports-day-tab-${today()}`);
    // Only the picked day's panel exists, so only its tab points at one (w-a11y-11).
    expect(tabs.filter((t) => t.hasAttribute('aria-controls')).map((t) => t.getAttribute('aria-controls'))).toEqual([screen.getByTestId('sports-day-panel').id]);

    fireEvent.click(screen.getByRole('tab', { name: /^Tomorrow / }));
    await waitFor(() => expect(h.location.current).toBe(`/sports?day=${tomorrow}`));
    expect(data.dayCalls.at(-1)).toEqual({ day: tomorrow, leagues: ALL });
    await waitFor(() => expect(card(data.days[tomorrow]![0] as Game)).toBeTruthy());

    // Today is the default and leaves the parameter out.
    fireEvent.click(screen.getByRole('tab', { name: TODAY }));
    await waitFor(() => expect(h.location.current).toBe('/sports'));
  });

  it('reopens a day picked in this run, and today for one from an earlier run or outside the window', async () => {
    const days = strip();
    const dayTab = () => within(screen.getByRole('tablist', { name: 'Day' })).getAllByRole('tab')[1]!;
    // Startup restored lastRoute from an earlier run (picked on Monday, opened on Wednesday): today.
    open(`/sports?day=${days[1]}`);
    expect(screen.getByRole('tab', { name: TODAY }).getAttribute('aria-selected')).toBe('true');
    expect(data.dayCalls.at(-1)?.day).toBe(today());

    // Picking that day now works, even though the URL already names it.
    fireEvent.click(dayTab());
    await waitFor(() => expect(dayTab().getAttribute('aria-selected')).toBe('true'));
    expect(data.dayCalls.at(-1)?.day).toBe(days[1]);
    cleanup();

    // Later in the same run (back to the page, or Back in history) the day holds.
    open(`/sports?day=${days[1]}`);
    expect(dayTab().getAttribute('aria-selected')).toBe('true');
    expect(data.dayCalls.at(-1)?.day).toBe(days[1]);
    cleanup();

    pickDay('2020-01-01');
    open('/sports?day=2020-01-01');
    expect(screen.getByRole('tab', { name: TODAY }).getAttribute('aria-selected')).toBe('true');
    expect(data.dayCalls.at(-1)?.day).toBe(today());
  });

  it('filters by league from the chips and the URL, each chip counting its games of the day', async () => {
    const nfl = bearsGame('2');
    setDay([h.game('1'), nfl]);
    data.live = [h.liveGame('9', { league: 'mlb', etDate: today() })];
    await openReady();
    expect(keysOf()).toHaveLength(3);
    // The day's games per league (the live game is from the live list, not the day), and a dot where a game is on.
    // College football carries a short name for phones, hidden from the chip's name.
    expect(chips()).toEqual(['All sports, On now2', 'NFL1', 'NCAAFCollege Football0', 'NBA1', 'MLB, On now0']);
    expect(screen.getByRole('button', { name: /^College Football ?0$/ })).toBe(chip('cfb'));
    expect(within(chip('mlb')).getByTestId('sports-league-live')).toBeTruthy();
    expect(within(chip('nfl')).queryByTestId('sports-league-live')).toBeNull();
    // Every league is on show: each card names its own.
    expect(within(card(nfl)).getByTestId('sports-game-league').textContent).toBe('NFL');
    // A team search counts the games it finds, as On my channels does, and marks only the leagues where one
    // it finds is on; the counts come back with it cleared.
    search('bears');
    await waitFor(() => expect(chips()).toEqual(['All sports1', 'NFL1', 'NCAAFCollege Football0', 'NBA0', 'MLB0']));
    search('');
    await waitFor(() => expect(chip('nba').textContent).toBe('NBA1'));

    fireEvent.click(chip('nba'));
    await waitFor(() => expect(h.location.current).toBe('/sports?league=nba'));
    // Every league's day is still read (the chips count them); the league only filters what shows.
    expect(data.dayCalls.at(-1)).toEqual({ day: today(), leagues: ALL });
    expect(data.liveCalls.at(-1)).toEqual(ALL);
    await waitFor(() => expect(keysOf()).toEqual(['nba:1']));
    expect(screen.queryByTestId('sports-game-league')).toBeNull();
    fireEvent.click(chip('all'));
    await waitFor(() => expect(h.location.current).toBe('/sports'));
    cleanup();

    // The league picked last opens when the URL names none (the bar's link), and All sports forgets it.
    localStorage.setItem('tsrust.sportsLeague', 'nba');
    open();
    expect(pressed(chip('nba'))).toBe(true);
    fireEvent.click(chip('nfl'));
    await waitFor(() => expect(h.location.current).toBe('/sports?league=nfl'));
    expect(localStorage.getItem('tsrust.sportsLeague')).toBe('nfl');
    fireEvent.click(chip('all'));
    await waitFor(() => expect(h.location.current).toBe('/sports'));
    expect(pressed(chip('all'))).toBe(true);
    expect(localStorage.getItem('tsrust.sportsLeague')).toBeNull();
    cleanup();

    open('/sports?league=cricket');
    expect(pressed(chip('all'))).toBe(true);
    expect(data.dayCalls.at(-1)?.leagues).toEqual(ALL);
  });

  it('looks for the channels of every game at hand, whatever is picked, so a chip shows its games at once', async () => {
    setDay([h.game('1'), bearsGame('2')]);
    await openReady('/sports?league=nba');
    const day = () => data.streamCalls.filter((c) => c.enabled && c.keys.length > 0).at(-1);
    expect(day()).toEqual({ keys: ['nba:1', 'nfl:2'], enabled: true });
    // Neither the league nor the search moves what is matched.
    fireEvent.click(chip('nfl'));
    search('bears');
    await waitFor(() => expect(keysOf()).toEqual(['nfl:2']));
    expect(day()).toEqual({ keys: ['nba:1', 'nfl:2'], enabled: true });
  });

  it('leads today with the games on now, and another day with its own games, those on now after them', async () => {
    const days = strip();
    const lastWeek = days[0]!;
    const playing = h.liveGame('9');
    data.live = [playing];
    setDay([bearsGame('2')]);
    setDay([h.finalGame('5', { startMs: Date.now() - 6 * 24 * h.HOUR, etDate: lastWeek })], lastWeek);
    const first = () => screen.getByTestId('sports-live').compareDocumentPosition(screen.getByTestId('sports-day-panel')) & Node.DOCUMENT_POSITION_FOLLOWING;
    await openReady();
    expect(heading('live')).toBe('On now1');
    expect(section('live')).toEqual(['nba:9']);
    expect(first()).toBeTruthy();
    // The live game is not in the day's list, so it gets a match pass of its own.
    expect(data.streamCalls.at(-1)).toEqual({ keys: ['nba:9'], enabled: true });
    expect(data.streamCalls.at(-2)).toEqual({ keys: ['nfl:2'], enabled: true });
    cleanup();

    pickDay(lastWeek);
    await openReady(`/sports?day=${lastWeek}`);
    expect(section('live')).toEqual(['nba:9']);
    expect(first()).toBeFalsy();
    expect(data.streamCalls.at(-2)).toEqual({ keys: ['nba:5'], enabled: true });
    cleanup();

    data.live = [];
    data.cache.clear();
    await openReady(`/sports?day=${lastWeek}`);
    await screen.findByTestId('sports-game');
    expect(screen.queryByTestId('sports-live')).toBeNull();
  });

  it('goes back to where the list begins when the held tools change the day, the league or a filter', async () => {
    const days = strip();
    const g = h.game('1', { startMs: Date.now() + 2 * h.HOUR });
    setDay([g]);
    setDay([h.game('2', { startMs: Date.now() + 26 * h.HOUR, etDate: days[8]! })], days[8]);
    setStreams(g, [h.match(ESPN)]);
    localStorage.setItem('tsrust.sportsTeams', JSON.stringify(['nba:BOS']));
    await openReady();
    const main = document.getElementById('main')!;
    const bar = screen.getByTestId('sports-toolbar');
    // jsdom lays nothing out. The tools hold 60 px down; where they stand in the page has gone 540 px past that.
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({ top: 60 } as DOMRect);
    const place = vi.spyOn(bar.previousElementSibling!, 'getBoundingClientRect').mockReturnValue({ top: -480 } as DOMRect);
    const after = (el: HTMLElement) => {
      main.scrollTop = 900;
      fireEvent.click(el);
      return main.scrollTop;
    };
    expect(after(screen.getByRole('tab', { name: /^Tomorrow / }))).toBe(360);
    await waitFor(() => expect(h.location.current).toBe(`/sports?day=${days[8]}`));
    expect(after(chip('nba'))).toBe(360);
    expect(after(screen.getByTestId('sports-streams-only'))).toBe(360);
    expect(after(screen.getByTestId('sports-my-teams'))).toBe(360);

    // They stand in their place, the page scrolled only part way to them: it stays.
    place.mockReturnValue({ top: 60 } as DOMRect);
    expect(after(screen.getByRole('tab', { name: TODAY }))).toBe(900);
    await waitFor(() => expect(h.location.current).toBe('/sports'));
  });
});

describe('the sections', () => {
  it('splits the day into On now, Coming up and Finished, so no game shows twice', async () => {
    const early = h.finalGame('1');
    const playing = h.liveGame('2');
    const later = h.game('3', { startMs: Date.now() + 2 * h.HOUR });
    const kickoff = h.game('4', { league: 'nfl' });
    const rained = h.game('5', { league: 'mlb', state: 'post', phase: 'postponed', startMs: Date.now() - 8 * h.HOUR });
    setDay([early, playing, later, kickoff, rained]);
    // The live list holds the day's live game too.
    data.live = [playing];
    setStreams(playing, [h.match(ESPN)]);
    setStreams(kickoff, [h.match(ESPN)]);
    await openReady();
    expect(section('live')).toEqual(['nba:2']);
    expect(heading('live')).toBe('On now1');
    // By start, whatever the league.
    expect(section('upcoming')).toEqual(['nfl:4', 'nba:3']);
    expect(heading('upcoming')).toBe('Coming up2');
    // A postponed game is over for the page, after the finals.
    expect(section('final')).toEqual(['nba:1', 'mlb:5']);
    expect(heading('final')).toBe('Finished2');
    expect(keysOf()).toHaveLength(5);
    // "On my channels" counts the games a channel was found for.
    expect(screen.getByTestId('sports-streams-only').textContent).toBe('On my channels2');
  });

  it('puts the games of the followed teams first in every section', async () => {
    const mine = h.game('3', { startMs: Date.now() + 3 * h.HOUR });
    const other = bearsGame('4', { startMs: Date.now() + 1 * h.HOUR });
    setDay([other, mine, bearsLive('5', { home: h.team('GB', 'Green Bay Packers'), away: h.team('DET', 'Detroit Lions') }), h.liveGame('6')]);
    localStorage.setItem('tsrust.sportsTeams', JSON.stringify(['nba:BOS']));
    await openReady();
    expect(section('live')).toEqual(['nba:6', 'nfl:5']);
    expect(section('upcoming')).toEqual(['nba:3', 'nfl:4']);
  });
});

describe('the team search', () => {
  it('narrows every section to the teams or networks it names', async () => {
    const celtics = h.liveGame('1');
    const bears = bearsGame('2', { broadcasts: [{ name: 'CBS', market: 'national', kind: 'tv' }] });
    setDay([celtics, bears]);
    await openReady();
    search('new eng');
    await waitFor(() => expect(keysOf()).toEqual(['nfl:2']));
    search('cbs');
    await waitFor(() => expect(keysOf()).toEqual(['nfl:2']));
    // It only hides cards: the channels are still matched for the whole day, and the top keeps its game.
    expect(data.streamCalls.at(-2)?.keys).toEqual(['nba:1', 'nfl:2']);
    expect(hero().getAttribute('data-game')).toBe('nba:1');
    search('lakers');
    await screen.findByText('No game for “lakers” on this day');
    // Nothing is read for the week until asked.
    expect(data.weekCalls).toEqual([]);
    search('');
    await waitFor(() => expect(keysOf()).toHaveLength(2));
  });

  it('with no game in the coming week either, offers the search of everything', async () => {
    setDay([h.game('1')]);
    await openReady('/sports?league=nfl');
    search('lakers');
    fireEvent.click(await screen.findByTestId('sports-search-week'));
    await screen.findByText('No game for “lakers” in the coming week');
    expect(within(screen.getByTestId('sports-day-panel')).getByTestId('search-everything-for').getAttribute('href')).toBe('/search?q=lakers');
  });

  it('looks through the coming week for a team the picked day has no game of, and opens its day', async () => {
    const days = strip();
    const lakers = h.game('7', { startMs: Date.now() + 2 * 24 * h.HOUR, etDate: days[9]!, home: h.team('LAL', 'Los Angeles Lakers'), away: h.team('DEN', 'Denver Nuggets') });
    setDay([h.game('1')]);
    setDay([lakers], days[9]);
    await openReady('/sports?league=nfl');
    search('lakers');
    fireEvent.click(await screen.findByTestId('sports-search-week'));
    // The seven days after the picked one, every league whichever is picked.
    await waitFor(() => expect(data.weekCalls.at(-1)).toEqual(days.slice(8, 15)));
    const found = await screen.findAllByTestId('sports-week-game');
    expect(found.map((b) => b.textContent)).toEqual([expect.stringContaining('Denver Nuggets at Los Angeles Lakers')]);
    fireEvent.click(found[0]!);
    // Its day opens on that game, on every league, with the search still on.
    await waitFor(() => expect(h.location.current).toBe(`/sports?day=${days[9]}&game=nba%3A7`));
    expect(keysOf()).toEqual(['nba:7']);
    expect(hero().getAttribute('data-game')).toBe('nba:7');
  });

  it('keeps the cards a search key leaves as they were without rendering them again', async () => {
    setDay([h.liveGame('1'), h.game('2'), h.game('3'), h.game('4'), h.game('5')]);
    await openReady();
    await waitFor(() => expect(keysOf()).toHaveLength(5));
    // What a render of the page itself reads, without its cards: one with a search that leaves none.
    search('zzz');
    await waitFor(() => expect(keysOf()).toEqual([]));
    let before = followedReads.n;
    search('zzzz');
    await screen.findByText('No game for “zzzz” on this day');
    const page = followedReads.n - before;
    search('');
    await waitFor(() => expect(keysOf()).toHaveLength(5));
    before = followedReads.n;
    // A space filters nothing: the page renders again, with the same games, channels and context.
    search(' ');
    await waitFor(() => expect(followedReads.n).toBeGreaterThan(before));
    expect(keysOf()).toHaveLength(5);
    expect(followedReads.n - before).toBeLessThanOrEqual(page);
  });
});

describe('what the filters hide', () => {
  it("says the filters hide every game of the day even while On now shows another day's game", async () => {
    const tomorrow = strip()[8]!;
    const playing = h.liveGame('9', { league: 'nfl', home: h.team('GB', 'Green Bay Packers'), away: h.team('DET', 'Detroit Lions') });
    data.live = [playing];
    setStreams(playing, [h.match(ESPN)]);
    setDay([bearsGame('2', { startMs: Date.now() + 26 * h.HOUR, etDate: tomorrow })], tomorrow);
    pickDay(tomorrow);
    // "On my channels" hides the day's one game, which has none.
    localStorage.setItem('tsrust.sportsStreamsOnly', '1');
    await openReady(`/sports?day=${tomorrow}&league=nfl`);
    expect(section('live')).toHaveLength(1);
    expect(within(screen.getByTestId('sports-day-panel')).getByText('No games match')).toBeTruthy();
    fireEvent.click(screen.getByTestId('sports-clear-filters'));
    await waitFor(() => expect(keysOf()).toHaveLength(2));
  });

  it('says a picked league has no games that day, and offers every sport instead of clearing filters', async () => {
    const tomorrow = strip()[8]!;
    setDay([bearsGame('2', { startMs: Date.now() + 26 * h.HOUR, etDate: tomorrow })], tomorrow);
    pickDay(tomorrow);
    await openReady(`/sports?day=${tomorrow}&league=nba`);
    const panel = screen.getByTestId('sports-day-panel');
    expect(within(panel).getByText('No NBA games on this day')).toBeTruthy();
    expect(screen.queryByTestId('sports-clear-filters')).toBeNull();
    // The empty league reads as empty on its chip before it is picked.
    expect(chip('mlb').className).toContain('text-fg-subtle');
    expect(chip('nfl').className).not.toContain('text-fg-subtle');
    fireEvent.click(within(panel).getByTestId('sports-all-leagues'));
    await waitFor(() => expect(h.location.current).toBe(`/sports?day=${tomorrow}`));
    expect(keysOf()).toHaveLength(1);
  });

  it('shows no counts while nothing was counted, and names a league that failed', async () => {
    data.loading = true;
    setDay([]);
    await openReady();
    expect(screen.getByTestId('sports-loading')).toBeTruthy();
    expect(chips()).toEqual(['All sports', 'NFL', 'NCAAFCollege Football', 'NBA', 'MLB']);
    expect(screen.getByTestId('sports-streams-only').textContent).toBe('On my channels');
    cleanup();

    // One league failed with nothing kept: its chip and All sports have no number, and the error names it.
    data.loading = false;
    data.error = new Error('ESPN nba scoreboard answered HTTP 503');
    data.failedLeagues = ['nba'];
    data.cache.clear();
    setDay([bearsGame('2')]);
    await openReady();
    expect(chips()).toEqual(['All sports', 'NFL1', 'NCAAFCollege Football0', 'NBA', 'MLB0']);
    expect(screen.getByText("Couldn't load NBA scores")).toBeTruthy();
  });

  it('hides the games no channel was found for while "On my channels" is on, and remembers it', async () => {
    const found = h.game('1');
    setDay([found, bearsGame('2')]);
    setStreams(found, [h.match(ESPN)]);
    await openReady();
    const only = screen.getByTestId('sports-streams-only');
    expect(pressed(only)).toBe(false);
    expect(keysOf()).toHaveLength(2);
    fireEvent.click(only);
    await waitFor(() => expect(keysOf()).toEqual(['nba:1']));
    expect(pressed(only)).toBe(true);
    expect(localStorage.getItem('tsrust.sportsStreamsOnly')).toBe('1');
    cleanup();

    // Kept for the next visit; while matching runs nothing is hidden for want of a channel.
    data.streamsLoading = true;
    await openReady();
    expect(pressed(screen.getByTestId('sports-streams-only'))).toBe(true);
    expect(keysOf()).toHaveLength(2);
  });

  it("hides this page's channels below 1080p from its chip, and leaves Live TV's filter alone", async () => {
    const g = h.liveGame('1');
    const sd = bearsLive('2');
    setDay([g, sd]);
    // 720p, then 4K, an untagged event channel and SD: the chip keeps 4K and the untagged one.
    setStreams(g, [h.match(ESPN), h.match(h.channel('4', '4K: ESPN ᵁᴴᴰ')), h.match(EVENT), h.match(h.channel('5', 'NBA: BOSTON CELTICS SD'))]);
    setStreams(sd, [h.match(h.channel('6', 'CBS SD'))]);
    await openReady();
    const quality = screen.getByTestId('sports-quality');
    expect(pressed(quality)).toBe(false);
    expect(quality.textContent).toBe('1080p+');
    expect(quality.getAttribute('title')).toBe('Hide streams whose channel name marks a quality below 1080p. Only on this page: Live TV keeps its own filter.');
    const where = () => [g, sd].map((x) => within(card(x)).queryByTestId('sports-game-where')?.textContent?.replace(/[\u2068\u2069]/g, '') ?? null);
    expect(where()).toEqual(['NBA on ESPN HD', 'NFL on CBS SD']);
    fireEvent.click(quality);
    expect(pressed(quality)).toBe(true);
    expect(where()).toEqual(['NBA on ESPN ᵁᴴᴰ', null]);
    expect(localStorage.getItem('tsrust.sportsHdOnly')).toBe('1');
    expect(rpc.callsOf('settings.update')).toEqual([]);
    cleanup();

    // Kept on this device for the next visit; a press turns it off again.
    await openReady();
    const again = screen.getByTestId('sports-quality');
    expect(pressed(again)).toBe(true);
    fireEvent.click(again);
    expect(pressed(again)).toBe(false);
    expect(where()).toEqual(['NBA on ESPN HD', 'NFL on CBS SD']);
    expect(localStorage.getItem('tsrust.sportsHdOnly')).toBe('0');
    expect(rpc.callsOf('settings.update')).toEqual([]);
  });

  it("shows the quality chip on while Live TV's filter hides everything below 1080p, and says where to change it", async () => {
    // 720p and up, picked on Live TV, still shows 720p channels: the chip is off.
    rpc.handlers['settings.get'] = () => ({ liveMinQuality: 'hd' });
    const g = h.game('1');
    setDay([g]);
    await openReady();
    // The game has no channel, so its card says the filter may be why once the settings are in.
    await within(card(g)).findByTestId('sports-quality-note');
    expect(pressed(screen.getByTestId('sports-quality'))).toBe(false);
    cleanup();

    // 1080p or 4K only: on, named the same, and a press explains instead of changing the setting.
    for (const min of ['fhd', 'uhd']) {
      h.resetShared();
      rpc.calls.length = 0;
      rpc.handlers['settings.get'] = () => ({ liveMinQuality: min });
      await openReady();
      const quality = screen.getByTestId('sports-quality');
      await waitFor(() => expect(pressed(quality)).toBe(true));
      expect(quality.textContent).toBe('1080p+');
      const hint = "Live TV's quality filter hides channels below 1080p everywhere. Change it on Live TV.";
      expect(quality.getAttribute('title')).toBe(hint);
      fireEvent.click(quality);
      expect(h.lastToast()?.title).toBe(hint);
      expect(pressed(quality)).toBe(true);
      expect(rpc.callsOf('settings.update')).toEqual([]);
      expect(localStorage.getItem('tsrust.sportsHdOnly')).toBeNull();
      cleanup();
    }
  });

  it('has all of it in one sheet on a phone, and names there what hides games', async () => {
    const g = h.game('1');
    setDay([g, bearsGame('2')]);
    setStreams(g, [h.match(ESPN)]);
    await openReady();
    // jsdom applies no media queries, so this reads the classes: the chips that are off are left to the sheet,
    // and one that is on stays, by its name, so that what hides games is never only a mark on a button.
    const only = screen.getByTestId('sports-streams-only');
    const quality = screen.getByTestId('sports-quality');
    expect(only.className).toContain('max-sm:hidden');
    fireEvent.click(screen.getByTestId('sports-open-filters'));
    const sheet = await screen.findByTestId('sports-filter-sheet');
    expect(within(sheet).getByRole('searchbox', { name: 'Search teams' })).toBeTruthy();
    for (const name of ['Show scores', /^On my channels/, /^1080p\+/]) expect(within(sheet).getByRole('switch', { name })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('switch', { name: /On my channels/ }));
    await waitFor(() => expect(keysOf()).toEqual(['nba:1']));
    expect(only.className).not.toContain('max-sm:hidden');
    expect(quality.className).toContain('max-sm:hidden');
    // The leagues and the days are the same choices as on the page.
    fireEvent.click(within(sheet).getByRole('button', { name: /^NFL/ }));
    await waitFor(() => expect(h.location.current).toBe('/sports?league=nfl'));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Tomorrow' }));
    await waitFor(() => expect(data.dayCalls.at(-1)?.day).toBe(strip()[8]));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Show games' }));
    await waitFor(() => expect(screen.queryByTestId('sports-filter-sheet')).toBeNull());
  });
});

describe('what stands where there is nothing to list', () => {
  it("says the channels couldn't be checked when the channel index fails, not that none was found", async () => {
    const found = h.liveGame('1');
    const missing = h.game('2', { startMs: Date.now() + 2 * h.HOUR });
    setDay([found, missing]);
    setStreams(found, [h.match(ESPN)]);
    data.streamsError = Object.assign(new Error('database is locked'), { code: 'db' });
    localStorage.setItem('tsrust.sportsStreamsOnly', '1');
    await openReady();
    // One message for the page with a retry; the card without a channel says it couldn't check.
    const alert = screen.getAllByRole('alert').find((a) => a.textContent?.includes("Couldn't check your channels for these games"));
    expect(alert).toBeTruthy();
    expect(within(card(missing)).getByTestId('sports-streams-failed').textContent).toBe("Couldn't check your channels");
    expect(within(card(missing)).queryByTestId('sports-no-streams')).toBeNull();
    // What the parts that answered found still shows.
    expect(within(card(found)).getByTestId('sports-game-where')).toBeTruthy();
    // On my channels hides nothing and counts nothing while it can't know.
    const only = screen.getByTestId('sports-streams-only');
    expect(pressed(only)).toBe(true);
    expect(only.textContent).toBe('On my channels');
    expect(keysOf()).toHaveLength(2);
    fireEvent.click(within(alert!).getByRole('button', { name: 'Try again' }));
    expect(data.streamRetries).toBeGreaterThan(0);
  });

  it('says once, quietly, when the guide could not be read, and reads it again from there', async () => {
    const g = h.liveGame('1');
    setDay([g]);
    setStreams(g, [h.match(ESPN)]);
    data.guideError = Object.assign(new Error('database is locked'), { code: 'db' });
    await openReady();
    const note = screen.getByTestId('sports-guide-failed');
    expect(note.getAttribute('role')).toBe('status');
    expect(note.textContent).toBe("Couldn't read the TV guide for these games, so channels are found by their names only. Try again");
    // Not an alert box, and the cards still offer what was found by name.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(within(card(g)).getByTestId('sports-game-where')).toBeTruthy();
    fireEvent.click(within(note).getByRole('button', { name: 'Try again' }));
    expect(data.streamRetries).toBeGreaterThan(0);
    cleanup();

    // The channel index failing as well says that, the louder message, alone.
    data.streamsError = Object.assign(new Error('database is locked'), { code: 'db' });
    await openReady();
    expect(screen.queryByTestId('sports-guide-failed')).toBeNull();
  });

  it('shows skeletons while the day loads', () => {
    data.loading = true;
    open();
    expect(screen.getByRole('status', { name: 'Loading games' })).toBeTruthy();
    expect(screen.getByTestId('sports-hero-skeleton')).toBeTruthy();
  });

  it('says when a day has no games, once', async () => {
    open();
    const top = screen.getByTestId('sports-hero-message');
    expect(within(top).getByRole('heading', { name: 'No games today' })).toBeTruthy();
    expect(within(top).getByText('Pick another day.')).toBeTruthy();
    expect(screen.getAllByText(/^No games/)).toHaveLength(1);
    cleanup();

    const tomorrow = strip()[8]!;
    pickDay(tomorrow);
    open(`/sports?day=${tomorrow}`);
    expect(within(screen.getByTestId('sports-hero-message')).getByRole('heading', { name: 'No games on this day' })).toBeTruthy();
  });

  it('shows ESPN failures with a retry, and keeps the games it has', async () => {
    data.error = new Error('ESPN nba scoreboard answered HTTP 503');
    open();
    const top = screen.getByTestId('sports-hero-message');
    expect(within(top).getByRole('heading', { name: "Couldn't load scores" })).toBeTruthy();
    expect(within(top).getByText("ESPN's scoreboard didn't answer. Check your internet connection and try again.")).toBeTruthy();
    fireEvent.click(within(top).getByRole('button', { name: 'Try again' }));
    expect(data.refetches).toBe(1);
    cleanup();

    data.cache.clear();
    setDay([h.game('1')]);
    open();
    expect(screen.getByRole('alert').textContent).toContain("Couldn't load scores");
    expect(keysOf()).toHaveLength(1);
  });

  it('with no source, offers adding one in place and lists the games without channels', async () => {
    rpc.handlers['sources.list'] = () => [];
    const g = h.liveGame('1');
    setDay([g]);
    open();
    const add = await screen.findByTestId('sports-add-source');
    expect(add.tagName).toBe('BUTTON');
    expect(screen.getByText('No sources yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Import a backup' }).getAttribute('href')).toBe('/settings/backup');
    expect(screen.queryByTestId('sports-no-streams')).toBeNull();
    expect(screen.queryByTestId('sports-streams-loading')).toBeNull();
    expect(screen.queryByTestId('sports-streams-only')).toBeNull();
    expect(data.streamCalls.at(-1)?.enabled).toBe(false);
    expect(within(card(g)).getByTestId('sports-clock').textContent).toContain('Q3 5:42');
  });

  it('keeps the add dialog through the new source being listed mid-import, then stays and fills in', async () => {
    resetProgressForTests();
    let listed: unknown[] = [];
    rpc.handlers['sources.list'] = () => listed;
    const created = {
      id: 'new1',
      kind: 'm3u',
      name: 'Huge list',
      position: 0,
      autoRefresh: false,
      channelCount: 1200,
      movieCount: 0,
      seriesCount: 0,
      m3u: { origin: 'url', url: 'http://lists.example.com/huge.m3u' },
      epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] },
    };
    let finish: (s: unknown) => void = () => undefined;
    rpc.handlers['sources.add'] = () => new Promise((resolve) => (finish = resolve));
    setDay([h.liveGame('1')]);
    open();
    fireEvent.click(await screen.findByTestId('sports-add-source'));
    // The add dialog is a lazy chunk: its first import alone can pass the 1 s default on a loaded machine.
    const dlg = await screen.findByRole('dialog', undefined, { timeout: 10000 });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Enter the details myself' }));
    fireEvent.click(within(dlg).getByRole('tab', { name: 'M3U playlist' }));
    fireEvent.change(within(dlg).getByLabelText(/^Name/, { selector: 'input' }), { target: { value: 'Huge list' } });
    fireEvent.change(within(dlg).getByLabelText(/^Playlist URL/, { selector: 'input' }), { target: { value: 'http://lists.example.com/huge.m3u' } });
    fireEvent.click(within(dlg).getByTestId('add-source-submit'));
    await waitFor(() => expect(rpc.callsOf('sources.add')).toHaveLength(1));
    act(() => handleImportEvent({ sourceId: 'new1', phase: 'parsing', done: 1200 }));
    await within(dlg).findByTestId('import-cancel');

    // The core lists the new source before its import runs: the banner and its dialog stay.
    listed = [created];
    const listCalls = rpc.callsOf('sources.list').length;
    await act(async () => {
      await invalidate('sources.');
    });
    await waitFor(() => expect(rpc.callsOf('sources.list').length).toBeGreaterThan(listCalls));
    expect(screen.getByRole('dialog')).toBe(dlg);
    expect(within(dlg).getByTestId('import-cancel')).toBeTruthy();
    expect(screen.getByTestId('sports-no-sources')).toBeTruthy();

    // The import finishes: the page stays put, the banner goes and the games get their channels.
    await act(async () => finish(created));
    await waitFor(() => expect(screen.queryByTestId('sports-no-sources')).toBeNull());
    expect(h.location.current).toBe('/sports');
    await waitFor(() => expect(data.streamCalls.at(-1)?.enabled).toBe(true));
    resetProgressForTests();
  });
});
