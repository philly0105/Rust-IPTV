// The top of Game Day: which game it is about, what it says of it, what can be done, and the line of the day's
// games that puts another one there.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import deSports from '@/i18n/de/sports.json';

import { ARCHIVED, ESPN, EVENT, MSG, bearsGame, bearsLive, data, h, hero, menuOf, open, openReady, player, rpc, search, setDay, setStreams, strip, usePageSetup, usePlaying } from './pageHarness';

const { TYPICAL_LENGTH_MS } = await import('../lib/espn');
const { formatClock } = await import('@/features/live/lib/epgTime');
const { startLabel } = await import('../lib/say');
const { CHANNELS_WAIT_MS } = await import('../hooks/useHeroGame');

const onTop = () => hero().getAttribute('data-game');
const tiles = () => screen.getAllByTestId('sports-tile');
const facts = () => screen.getByTestId('sports-hero-facts').textContent;
const main = () => screen.queryByTestId('sports-hero-main');
const board = () => within(screen.getByTestId('sports-board')).getAllByTestId('sports-team').map((e) => e.textContent);

usePageSetup();

describe('the game at the top', () => {
  it('is a game on now that a channel of theirs shows, and says its score, its clock and its channel', async () => {
    const seen = h.liveGame('1', { venue: 'Madison Square Garden', seriesSummary: 'BOS leads series 2-1', clock: { kind: 'running', period: 3, clock: '5:42' } });
    const unseen = bearsLive('2', { seasonType: 3 });
    setDay([unseen, seen, h.game('3')]);
    setStreams(seen, [h.match(ESPN)]);
    await openReady();
    expect(onTop()).toBe('nba:1');
    // Drawn: each team with its season and its score. Read: one line, visitors first.
    expect(board()).toEqual(['Boston CelticsCeltics4-278', 'New York KnicksKnicks3-371']);
    expect(within(hero()).getByRole('heading', { level: 2 }).textContent).toBe('Boston Celtics 78, New York Knicks 71');
    expect(facts()).toContain('Live');
    expect(facts()).toContain('3rd quarter, 5:42 left');
    expect(facts()).toContain('NBA');
    expect(facts()).toContain('ESPN HD');
    expect(facts()).toContain('720p');
    // One source: nobody needs its name.
    expect(facts()).not.toContain('Home portal');
    expect(screen.getByTestId('sports-notes').textContent).toBe('BOS leads series 2-1 · Madison Square Garden');
    expect(main()?.textContent).toBe('Watch live');
  });

  it("leads a football game's notes with the down and distance, and names the networks where nothing else is said", async () => {
    const nfl = h.liveGame('3', { league: 'nfl', situation: '2nd & 7 at NO 35', note: 'NFC Championship', home: h.team('NO', 'New Orleans Saints'), away: h.team('PIT', 'Pittsburgh Steelers') });
    setDay([nfl]);
    await openReady();
    expect(screen.getByTestId('sports-notes').textContent).toBe('2nd & 7 at NO 35 · NFC Championship');
    cleanup();

    data.cache.clear();
    // One mention per network, whatever markets it is listed under.
    const nba = h.game('4', { broadcasts: [{ name: 'ESPN', market: 'national', kind: 'tv' }, { name: 'MSG', market: 'home', kind: 'tv' }, { name: 'ESPN', market: 'away', kind: 'tv' }] });
    setDay([nba]);
    await openReady();
    expect(screen.getByTestId('sports-notes').textContent).toBe('On TV: ESPN, MSG');
  });

  it("says a clock in the user's language, from ESPN's status, and keeps ESPN's words it can't read", async () => {
    const running = h.liveGame('1', { clock: { kind: 'running', period: 3, clock: '5:42' } });
    const overtime = h.liveGame('2', { clock: { kind: 'endOfPeriod', period: 6 }, shortDetail: 'End of 2OT', league: 'nfl', home: h.team('NO', 'New Orleans Saints'), away: h.team('PIT', 'Pittsburgh Steelers') });
    const inning = h.liveGame('3', { league: 'mlb', clock: { kind: 'inning', half: 'bottom', inning: 7 }, shortDetail: 'Bot 7th', home: h.team('NYY', 'New York Yankees'), away: h.team('BOS', 'Boston Red Sox') });
    const delayed = h.liveGame('4', { league: 'mlb', shortDetail: 'Rain Delay', home: h.team('CHC', 'Chicago Cubs'), away: h.team('STL', 'St. Louis Cardinals') });
    const games = [running, overtime, inning, delayed];
    setDay(games);
    open();
    const clocks = () => games.map((g) => screen.getAllByTestId('sports-clock').find((c) => c.closest(`[data-game="${g.key}"]`))!.textContent!.replace(/^, /, ''));
    // English keeps ESPN's own line for a break and an inning.
    expect(clocks()).toEqual(['3rd quarter, 5:42 left', 'End of 2OT', 'Bot 7th', 'Rain Delay']);
    h.i18n.addResourceBundle('de', 'sports', deSports);
    await act(() => h.i18n.changeLanguage('de'));
    try {
      expect(clocks()).toEqual(['3. Viertel, noch 5:42', 'Ende 2. Verlängerung', '7. Inning unten', 'Rain Delay']);
    } finally {
      await act(() => h.i18n.changeLanguage('en'));
    }
  });

  it('stays the same while scores change, and is a tile or a card away from another', async () => {
    const close = h.liveGame('1');
    const second = bearsLive('2', { home: h.team('CHI', 'Chicago Bears', { score: 3 }), away: h.team('NE', 'New England Patriots', { score: 40 }) });
    setDay([second, close]);
    setStreams(close, [h.match(ESPN)]);
    setStreams(second, [h.match(MSG)]);
    const view = await openReady();
    const first = onTop();
    // The one that was a runaway is a thriller now, and the thriller a runaway.
    data.cache.clear();
    setDay([{ ...second, home: { ...second.home, score: 40 } }, { ...close, home: { ...close.home, score: 20 } }]);
    view.rerender(<p />);
    cleanup();
    await openReady(`/sports?game=${encodeURIComponent(first!)}`);
    expect(onTop()).toBe(first);

    const other = tiles().find((x) => x.getAttribute('data-game') !== first)!;
    fireEvent.click(other);
    await waitFor(() => expect(onTop()).toBe(other.getAttribute('data-game')));
    expect(h.location.current).toBe(`/sports?game=${encodeURIComponent(other.getAttribute('data-game')!)}`);
    // Choosing plays nothing.
    expect(player.played).toHaveLength(0);
    // Neither does a search: it is about the list below.
    search('zzz');
    expect(onTop()).toBe(other.getAttribute('data-game'));
  });

  it('is of the league, the day or the teams the page is about', async () => {
    const tomorrow = strip()[8]!;
    const nba = h.liveGame('1');
    const nfl = bearsGame('2');
    const next = h.game('5', { startMs: Date.now() + 26 * h.HOUR, etDate: tomorrow });
    setDay([nba, nfl]);
    setDay([next], tomorrow);
    setStreams(nba, [h.match(ESPN)]);
    await openReady();
    expect(onTop()).toBe('nba:1');
    fireEvent.click(screen.getByTestId('sports-view-nfl'));
    await waitFor(() => expect(onTop()).toBe('nfl:2'));
    fireEvent.click(screen.getByTestId('sports-view-all'));
    // It is one of every sport's, so nothing changes under their hands.
    await waitFor(() => expect(h.location.current).toBe('/sports'));
    expect(onTop()).toBe('nfl:2');
    fireEvent.click(screen.getByRole('tab', { name: /^Tomorrow / }));
    await waitFor(() => expect(onTop()).toBe('nba:5'));
    expect(facts()).toContain(formatClock(next.startMs, 'en'));
  });

  it('waits a moment for the channels rather than open on a game nobody can watch', async () => {
    const big = bearsLive('2', { seasonType: 3 });
    const seen = h.liveGame('1');
    setDay([big, seen]);
    data.streamsLoading = true;
    open();
    expect(screen.getByTestId('sports-hero-skeleton')).toBeTruthy();
    // Not for ever: without an answer the biggest one it is.
    await waitFor(() => expect(onTop()).toBe('nfl:2'), { timeout: CHANNELS_WAIT_MS + 2000 });
  });
});

describe('what can be done from the top', () => {
  it('watches with the best channel, then says what plays and opens it in the full window without a second start', async () => {
    const g = h.liveGame('1');
    setDay([g]);
    setStreams(g, [h.match(EVENT, { reason: 'event' })]);
    await openReady();
    fireEvent.click(main()!);
    await waitFor(() => expect(player.played).toHaveLength(1));
    expect(player.played[0]).toEqual({ channel: EVENT, kind: 'xtream', nowTitle: 'Boston Celtics at New York Knicks', displayName: 'NBA 05: Celtics vs Knicks' });
    // Channel up and down walk the channel's group.
    await waitFor(() => expect(player.state.zapContext).toEqual({ sourceId: 'src1', categoryId: 'nba-events' }));
    await waitFor(() => expect(main()?.textContent).toBe('Full window'));
    fireEvent.click(main()!);
    await waitFor(() => expect(player.opened).toBe(1));
    // The panel counts every start as a stream.
    expect(player.played).toHaveLength(1);
  });

  it('starts a game on now over from an archive, and has the other channels a press away', async () => {
    const g = h.liveGame('1');
    setDay([g]);
    setStreams(g, [h.match(ESPN), h.match(ARCHIVED)]);
    await openReady();
    expect(facts()).toContain('ESPN HD');
    fireEvent.click(screen.getByTestId('sports-hero-over'));
    await waitFor(() => expect(player.catchups).toHaveLength(1));
    expect(player.catchups[0]!.channel).toEqual(ARCHIVED);
    expect(player.catchups[0]!.program).toMatchObject({ start: new Date(g.startMs - 10 * h.MINUTE).toISOString(), title: 'Boston Celtics at New York Knicks' });
    // While it plays, the player's own line goes back to the start. One that failed can be asked for again.
    const inMenu = async () => (await menuOf(g)).map((i) => i.textContent);
    expect(await inMenu()).not.toContain('Start over');
    expect(screen.queryByTestId('sports-hero-over')).toBeNull();
    act(() => usePlaying.setState((s) => ({ item: { ...s.item!, failed: true } })));
    expect(await inMenu()).toContain('Start over');
    expect(screen.getByTestId('sports-hero-over')).toBeTruthy();
    fireEvent.click(screen.getByTestId('sports-hero-channels'));
    const list = within(await screen.findByTestId('sports-channels')).getAllByTestId('sports-stream');
    expect(list).toHaveLength(2);
  });

  it('watches a game that is over again, and says so, with its result', async () => {
    const g = h.finalGame('1', { shortDetail: 'Final/OT' });
    setDay([g]);
    setStreams(g, [h.match(ESPN), h.match(ARCHIVED)]);
    await openReady();
    expect(facts()).toMatch(/^Final\/OT/);
    expect(main()?.textContent).toBe('Watch again');
    fireEvent.click(main()!);
    await waitFor(() => expect(player.catchups).toHaveLength(1));
    // From ten minutes before the start to an hour past the league's typical length, so overtime is not cut off.
    expect(player.catchups[0]!.program).toMatchObject({
      start: new Date(g.startMs - 10 * h.MINUTE).toISOString(),
      end: new Date(g.startMs + TYPICAL_LENGTH_MS.nba + h.HOUR).toISOString(),
    });
  });

  it('reminds of a game to come and records it, and says when Watch comes with reminders off', async () => {
    const later = h.game('2', { startMs: Date.now() + 40 * h.MINUTE });
    setDay([later]);
    setStreams(later, [h.match(ESPN)]);
    const reminders: object[] = [];
    rpc.handlers['reminders.list'] = () => [...reminders];
    rpc.handlers['reminders.add'] = (args) => {
      reminders.push({ id: 'r1', status: 'pending', ...(args as object) });
      return reminders[0];
    };
    rpc.handlers['reminders.remove'] = () => {
      reminders.length = 0;
      return null;
    };
    rpc.handlers['recordings.schedule'] = (args) => ({ recording: { id: 'r1', status: 'scheduled', start: (args as { start: string }).start } });
    await openReady();
    await waitFor(() => expect(main()?.textContent).toBe('Remind me'));
    fireEvent.click(main()!);
    // The game's programme, as Record would take it: ten minutes before the start.
    await waitFor(() => expect(rpc.callsOf('reminders.add')).toHaveLength(1));
    expect(rpc.callsOf('reminders.add')[0]).toMatchObject({ ref: ESPN.ref, channelName: 'ESPN HD', title: 'Boston Celtics at New York Knicks', start: new Date(later.startMs - 10 * h.MINUTE).toISOString() });
    await waitFor(() => expect(main()?.getAttribute('aria-pressed')).toBe('true'));
    expect(main()?.textContent).toBe('Reminder set');
    fireEvent.click(main()!);
    await waitFor(() => expect(rpc.callsOf('reminders.remove')).toEqual([{ id: 'r1' }]));
    fireEvent.click(await screen.findByRole('button', { name: 'Record Boston Celtics at New York Knicks on ESPN HD' }));
    await waitFor(() => expect(rpc.callsOf('recordings.schedule')).toHaveLength(1));
    expect(player.played).toHaveLength(0);
    cleanup();

    h.resetShared();
    rpc.handlers['settings.get'] = () => ({ stripCountryPrefix: true, remindersEnabled: false });
    await openReady();
    expect((await screen.findByTestId('sports-watch-from')).textContent).toBe(`Watch from ${formatClock(later.startMs - 15 * h.MINUTE, 'en')}`);
    expect(main()).toBeNull();
  });

  it('follows either team, and says so on its button', async () => {
    setDay([h.liveGame('1')]);
    await openReady();
    fireEvent.click(within(hero()).getByRole('button', { name: 'Follow Boston Celtics' }));
    await within(hero()).findByRole('button', { name: 'Stop following Boston Celtics' });
    expect(JSON.parse(localStorage.getItem('tsrust.sportsTeams') ?? '[]')).toEqual(['nba:BOS']);
    expect(within(hero()).getByRole('button', { name: 'Follow New York Knicks' })).toBeTruthy();
  });

  it('says a game is not on their channels, and offers the search of everything', async () => {
    setDay([h.liveGame('1')]);
    await openReady();
    expect(within(hero()).getByTestId('sports-no-streams').textContent).toBe('Not on your channels');
    expect(within(hero()).getByTestId('search-everything-for').getAttribute('href')).toBe('/search?q=Knicks');
    expect(main()).toBeNull();
    cleanup();

    data.streamsLoading = true;
    open();
    await waitFor(() => expect(within(hero()).getByTestId('sports-streams-loading').textContent).toBe('Looking for a channel…'), { timeout: CHANNELS_WAIT_MS + 2000 });
  });

  it('warns that a regional channel may show another game', async () => {
    const g = h.liveGame('1', { venue: 'Madison Square Garden' });
    setDay([g]);
    setStreams(g, [h.match(MSG, { regional: true })]);
    await openReady();
    expect(screen.getByTestId('sports-notes').textContent).toBe('This channel may show a different regional game.');
  });

  it("shows the programme's own picture, but not that of a channel that asks for the PIN", async () => {
    const g = h.liveGame('1');
    const on = { channelId: '1', start: new Date(g.startMs - h.MINUTE).toISOString(), end: new Date(g.startMs + 3 * h.HOUR).toISOString(), title: 'NBA Basketball', icon: 'https://img.test/still.jpg' };
    setDay([g]);
    setStreams(g, [h.match(ESPN, { reason: 'guide', program: on })]);
    const pictures = () => [...hero().querySelectorAll('[data-hero-art] img')].filter((img) => img.getAttribute('src')?.includes('still.jpg'));
    await openReady();
    await waitFor(() => expect(pictures().length).toBeGreaterThan(0));
    expect(screen.queryByTestId('sports-locked')).toBeNull();
    cleanup();

    h.resetShared();
    rpc.handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    let answer: (refs: unknown[]) => void = () => undefined;
    rpc.handlers['parental.check'] = () => new Promise((r) => (answer = r));
    await openReady();
    await waitFor(() => expect(rpc.callsOf('parental.check')).toHaveLength(1));
    // Not before it is known either.
    expect(pictures()).toHaveLength(0);
    await act(async () => answer([ESPN.ref]));
    expect((await within(hero()).findByTestId('sports-locked')).textContent).toBe('Locked');
    expect(pictures()).toHaveLength(0);
    expect(facts()).toContain('ESPN HD');
    // Watch asks for it, as everywhere.
    expect(main()?.textContent).toBe('Watch live');
  });

  it('names the source of the channel when there are several', async () => {
    rpc.handlers['sources.list'] = () => h.TWO_SOURCES;
    const g = h.liveGame('1');
    setDay([g]);
    setStreams(g, [h.match(ESPN)]);
    await openReady();
    await waitFor(() => expect(facts()).toContain('Home portal'));
  });
});

describe("the line of the day's games", () => {
  it('lists every game of the day whatever is filtered below, and names each in words', async () => {
    const live = h.liveGame('1');
    const next = bearsGame('2', { startMs: Date.now() + 2 * h.HOUR });
    const over = h.finalGame('3', { league: 'mlb', home: h.team('NYY', 'New York Yankees', { score: 2, winner: false }), away: h.team('BOS', 'Boston Red Sox', { score: 5, winner: true }) });
    setDay([over, next, live]);
    setStreams(live, [h.match(ESPN)]);
    await openReady('/sports?league=nba');
    const row = screen.getByRole('tablist', { name: "The day's games" });
    expect(within(row).getAllByRole('tab').map((x) => x.getAttribute('data-game'))).toEqual(['nba:1', 'nfl:2', 'mlb:3']);
    expect(within(row).getAllByRole('tab').map((x) => x.getAttribute('aria-label'))).toEqual([
      'Boston Celtics 78, New York Knicks 71, Live, Q3 5:42, ESPN HD',
      `New England Patriots at Chicago Bears, ${startLabel(next, 'en', h.i18n.getFixedT('en', 'sports'))}`,
      'Boston Red Sox 5, New York Yankees 2, Final',
    ]);
    // The one at the top is the picked one, and what the row's tabs show is the top.
    expect(within(row).getAllByRole('tab', { selected: true }).map((x) => x.getAttribute('data-game'))).toEqual(['nba:1']);
    const panel = screen.getByRole('tabpanel', { name: /^Boston Celtics 78/ });
    expect(hero().contains(panel)).toBe(true);
  });

  it('is walked with the arrow keys, Home and End, one stop for Tab', async () => {
    setDay([h.liveGame('1'), bearsGame('2'), h.game('3', { league: 'mlb', startMs: Date.now() + 3 * h.HOUR })]);
    open();
    await waitFor(() => expect(onTop()).toBe('nba:1'));
    expect(tiles().map((x) => x.tabIndex)).toEqual([0, -1, -1]);
    const row = screen.getByTestId('sports-strip');
    fireEvent.keyDown(row, { key: 'ArrowRight' });
    await waitFor(() => expect(onTop()).toBe('nfl:2'));
    expect(document.activeElement?.getAttribute('data-game')).toBe('nfl:2');
    // Keys faster than the top follows go on from the tile with the focus: back and forth is where it was.
    act(() => {
      fireEvent.keyDown(row, { key: 'ArrowLeft' });
      fireEvent.keyDown(row, { key: 'ArrowRight' });
    });
    await waitFor(() => expect(onTop()).toBe('nfl:2'));
    expect(document.activeElement?.getAttribute('data-game')).toBe('nfl:2');
    fireEvent.keyDown(row, { key: 'Home' });
    await waitFor(() => expect(onTop()).toBe('nba:1'));
    fireEvent.keyDown(row, { key: 'End' });
    await waitFor(() => expect(onTop()).toBe('mlb:3'));
    fireEvent.keyDown(row, { key: 'ArrowRight' });
    expect(onTop()).toBe('mlb:3');
    fireEvent.keyDown(row, { key: 'Home' });
    await waitFor(() => expect(onTop()).toBe('nba:1'));
    expect(tiles().map((x) => x.tabIndex)).toEqual([0, -1, -1]);
  });

  it('puts the game that plays first, and at the top', async () => {
    const one = h.liveGame('1');
    const two = bearsLive('2');
    setDay([two, one]);
    setStreams(one, [h.match(ESPN)]);
    setStreams(two, [h.match(MSG)]);
    await openReady('/sports?game=nfl%3A2');
    expect(onTop()).toBe('nfl:2');
    act(() => usePlaying.setState({ item: { ref: ESPN.ref, isLive: true, title: 'ESPN' } }));
    await waitFor(() => expect(onTop()).toBe('nba:1'));
    expect(tiles().map((x) => x.getAttribute('data-game'))).toEqual(['nba:1', 'nfl:2']);
    expect(tiles()[0]!.getAttribute('aria-label')).toContain('Playing');
    // The game asked for before gave way: the URL no longer names it.
    expect(h.location.current).toBe('/sports');
  });

  it('keeps the game they opened although a channel was on another one before', async () => {
    const asked = h.liveGame('1');
    const watched = bearsLive('2');
    const third = bearsLive('3', { league: 'cfb' });
    setDay([asked, watched, third]);
    setStreams(asked, [h.match(ESPN)]);
    setStreams(watched, [h.match(MSG)]);
    setStreams(third, [h.match(EVENT)]);
    usePlaying.setState({ item: { ref: MSG.ref, isLive: true, title: 'MSG' } });
    // Which game that is comes out once the channels are looked through.
    const streams = data.streams;
    data.streams = new Map();
    const view = await openReady('/sports?game=nba%3A1');
    expect(tiles()[0]!.getAttribute('aria-label')).not.toContain('Playing');
    data.streams = streams;
    act(() => usePlaying.setState({ item: { ref: MSG.ref, isLive: true, title: 'MSG HD' } }));
    await waitFor(() => expect(tiles()[0]!.getAttribute('aria-label')).toContain('Playing'));
    expect(tiles()[0]!.getAttribute('data-game')).toBe('nfl:2');
    expect(onTop()).toBe('nba:1');
    expect(h.location.current).toBe('/sports?game=nba%3A1');
    // What they start now takes the top.
    act(() => usePlaying.setState({ item: { ref: EVENT.ref, isLive: true, title: 'NBA 05' } }));
    await waitFor(() => expect(onTop()).toBe('cfb:3'));
    expect(h.location.current).toBe('/sports');
    view.unmount();
  });

  it('knows a game watched again from every other programme of the same archive', async () => {
    const over = h.finalGame('1');
    const live = bearsLive('2');
    setDay([over, live]);
    setStreams(over, [h.match(ARCHIVED)]);
    setStreams(live, [h.match(MSG)]);
    await openReady('/sports?game=nba%3A1');
    fireEvent.click(main()!);
    await waitFor(() => expect(main()?.textContent).toBe('Full window'));
    expect(player.catchups).toHaveLength(1);
    // The guide plays another programme of that channel.
    const item = usePlaying.getState().item!;
    act(() => usePlaying.setState({ item: { ...item, archive: { title: 'Morning Sports', start: new Date(over.startMs - 20 * h.HOUR).toISOString() } } }));
    await waitFor(() => expect(main()?.textContent).toBe('Watch again'));
    expect(tiles().every((x) => !x.getAttribute('aria-label')!.includes('Playing'))).toBe(true);
    fireEvent.click(main()!);
    await waitFor(() => expect(player.catchups).toHaveLength(2));
    expect(player.opened).toBe(0);
    // Its own programme started from the guide is this game: the window, and no second link.
    act(() => usePlaying.setState({ item: null }));
    act(() => usePlaying.setState({ item: { ...item, archive: { title: 'NBA Basketball', start: player.catchups[1]!.program.start } } }));
    await waitFor(() => expect(main()?.textContent).toBe('Full window'));
    fireEvent.click(main()!);
    await waitFor(() => expect(player.opened).toBe(1));
    expect(player.catchups).toHaveLength(2);
  });

  it('takes the game on a channel now for what plays, not the one it was started for on another day', async () => {
    const yesterday = strip()[6]!;
    const old = h.finalGame('9', { etDate: yesterday });
    const first = h.liveGame('9');
    setDay([first]);
    setStreams(first, [h.match(ESPN)]);
    await openReady();
    fireEvent.click(main()!);
    await waitFor(() => expect(main()?.textContent).toBe('Full window'));
    cleanup();

    // The next day the same channel has another game on.
    data.cache.clear();
    const next = bearsLive('2');
    setDay([h.game('5', { league: 'mlb' }), next]);
    setDay([old], yesterday);
    setStreams(next, [h.match(ESPN)]);
    await openReady();
    await waitFor(() => expect(tiles()[0]!.getAttribute('aria-label')).toContain('Playing'));
    expect(onTop()).toBe('nfl:2');
    expect(main()?.textContent).toBe('Full window');
  });
});
