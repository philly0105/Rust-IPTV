// The cards of Game Day: what a match-up says in every state, what a press on it does, and its menu.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ARCHIVED, ESPN, EVENT, bearsFinal, bearsGame, bearsLive, card, data, h, hero, keysOf, menuOf, open, openReady, player, press, rpc, setDay, setStreams, strip, useMultiviewStore, usePageSetup } from './pageHarness';

const { startLabel } = await import('../lib/say');
const { TYPICAL_LENGTH_MS } = await import('../lib/espn');
const { pickDay } = await import('../paths');

const t = h.i18n.getFixedT('en', 'sports');
const verb = (g: Parameters<typeof card>[0]) => within(card(g)).getByTestId('sports-verb').textContent;
const name = (g: Parameters<typeof card>[0]) => press(g).getAttribute('aria-label');
const plain = (text: string | null | undefined) => text?.replace(/[\u2068\u2069]/g, '');

usePageSetup();

describe('what a card says', () => {
  it('draws a game on now with its mark, its clock, its score and the channel it is on', async () => {
    const g = h.liveGame('1', { broadcasts: [{ name: 'ESPN', market: 'national', kind: 'tv' }, { name: 'MSG', market: 'home', kind: 'tv' }, { name: 'ESPN', market: 'away', kind: 'tv' }] });
    setDay([g]);
    setStreams(g, [h.match(ESPN)]);
    await openReady();
    const c = card(g);
    expect(c.getAttribute('data-phase')).toBe('live');
    expect(within(c).getByTestId('sports-state').textContent).toBe('On now, Q3 5:42');
    expect(within(c).getAllByTestId('sports-score').map((s) => s.textContent)).toEqual(['78', '71']);
    expect(within(c).getByRole('heading', { level: 3 })).toBeTruthy();
    expect(c.textContent).toContain('Celtics at Knicks');
    expect(plain(within(c).getByTestId('sports-game-where').textContent)).toBe('NBA on ESPN HD');
    // One button, that says all of it in the order it is read, what a press does first.
    expect(name(g)).toBe('Watch, Boston Celtics 78, New York Knicks 71, On now, Q3 5:42, NBA on ESPN HD');
    // One mention per network, whatever markets it is listed under.
    expect(within(c).getByTestId('sports-game-where').parentElement!.getAttribute('title')).toBe('ESPN, MSG');
    // The emblems say nothing the names do not.
    expect(within(c).getAllByTestId('sports-logo').map((i) => i.getAttribute('alt'))).toEqual(['', '']);
  });

  it('draws finals, start times, TBD and postponed games', async () => {
    const final = h.finalGame('1');
    const overtime = h.finalGame('2', { shortDetail: 'Final/OT' });
    const later = h.game('3', { startMs: Date.now() + 2 * h.HOUR });
    const tbd = h.game('4', { league: 'cfb', timeValid: false, home: h.team('UGA', 'Georgia Bulldogs', { rank: 5 }), away: h.team('ALA', 'Alabama Crimson Tide') });
    const flex = h.game('5', { league: 'cfb', timeNote: 'FLEX: 3:30 - 4:30pm OR 6 - 8pm ET start' });
    const postponed = h.game('6', { league: 'mlb', state: 'post', phase: 'postponed', note: 'Rain - Makeup date April 30' });
    const canceled = h.game('7', { league: 'mlb', state: 'post', phase: 'canceled' });
    setDay([final, overtime, later, tbd, flex, postponed, canceled]);
    setStreams(postponed, [h.match(ESPN)]);
    await openReady();

    expect(within(card(final)).getByTestId('sports-state').textContent).toBe('Final');
    // The loser's score steps back.
    const [won, lost] = within(card(final)).getAllByTestId('sports-score');
    expect(lost!.className).toContain('opacity-');
    expect(won!.className).not.toContain('opacity-');
    expect(within(card(overtime)).getByTestId('sports-state').textContent).toBe('Final/OT');
    // To come: the start stands between the two, with each team's season under it, and nowhere else.
    const at = startLabel(later, 'en', t);
    expect(within(card(later)).getByTestId('sports-start').textContent).toBe(at);
    expect(within(card(later)).getAllByTestId('sports-season').map((s) => s.textContent)).toEqual(['4-2', '3-3']);
    expect(within(card(later)).queryByTestId('sports-state')).toBeNull();
    expect(name(later)).toContain(at);
    expect(within(card(tbd)).getByTestId('sports-start').textContent).toBe('TBD');
    expect(name(tbd)).toContain('Alabama Crimson Tide at Ranked 5 Georgia Bulldogs, TBD');
    expect(within(card(flex)).getByTestId('sports-start').textContent).toBe('TBD');
    expect(within(card(postponed)).getByTestId('sports-phase-badge').textContent).toBe('Postponed');
    expect(within(card(canceled)).getByTestId('sports-phase-badge').textContent).toBe('Cancelled');
    // Nothing airs for a postponed game: no word about channels, and a press only shows it.
    expect(within(card(postponed)).queryByTestId('sports-no-streams')).toBeNull();
    expect(name(postponed)).toMatch(/^Details, /);
    // Why, at the top.
    fireEvent.click(press(postponed));
    await waitFor(() => expect(hero().getAttribute('data-game')).toBe('mlb:6'));
    expect(screen.getByTestId('sports-notes').textContent).toBe('Rain - Makeup date April 30');
  });

  it('never cuts a start, not one that falls on the next day further east', async () => {
    const day = strip()[8]!;
    const [y, m, d] = day.split('-').map(Number) as [number, number, number];
    // Twenty past two at night, here, after the evening of that day in the East.
    const late = h.game('1', { startMs: new Date(y, m - 1, d + 1, 2, 20).getTime(), etDate: day });
    // Another, so that there is a line of games.
    setDay([late, bearsGame('2', { startMs: late.startMs, etDate: day })], day);
    pickDay(day);
    await openReady(`/sports?day=${day}`);
    const at = `${new Intl.DateTimeFormat('en', { weekday: 'short' }).format(late.startMs)}, 2:20 AM`;
    const starts = [...screen.getAllByTestId('sports-start'), ...screen.getAllByTestId('sports-tile').map((tile) => within(tile).getByText((text) => text.includes('2:20')))];
    expect(starts.map((el) => el.textContent!.replace(/\s/g, ' '))).toEqual([at, at, at, at]);
    for (const el of starts) expect(`${el.className} ${el.innerHTML}`).not.toMatch(/truncate|max-w-|line-clamp|overflow-hidden/);
  });

  it("gives the cards of a section the same lines, so a row's lines stand level", async () => {
    const games = [h.liveGame('1', { note: 'NBA Cup' }), h.liveGame('2'), h.game('3', { note: 'NBA Cup' }), h.game('4'), h.finalGame('5'), h.game('6', { phase: 'postponed', state: 'post' })];
    setDay(games);
    setStreams(games[0]!, [h.match(ESPN)]);
    setStreams(games[2]!, [h.match(ESPN)]);
    await openReady();
    for (const grid of screen.getAllByTestId('sports-grid')) {
      const lines = within(grid).getAllByTestId('sports-card').map((c) => c.childElementCount);
      expect(new Set(lines).size, `lines ${lines.join()}`).toBe(1);
    }
  });

  it('says when no channel was found, that a filter may be why, and that it is still looking', async () => {
    const g = h.liveGame('1');
    setDay([g]);
    await openReady();
    expect(within(card(g)).getByTestId('sports-no-streams').textContent).toBe('Not on your channels');
    // Read out as well, with the league that is drawn beside it.
    expect(name(g)).toBe('Details, Boston Celtics 78, New York Knicks 71, On now, Q3 5:42, NBA, Not on your channels');
    cleanup();

    h.resetShared();
    rpc.handlers['settings.get'] = () => ({ liveMinQuality: 'hd' });
    await openReady();
    await waitFor(() => expect(within(card(g)).getByTestId('sports-quality-note').textContent).toBe(' · The quality filter may be hiding one.'));
    cleanup();

    h.resetShared();
    data.streamsLoading = true;
    await openReady();
    await waitFor(() => expect(within(card(g)).getByTestId('sports-streams-loading').textContent).toBe('Looking for a channel…'));
    // Nothing is counted as having one until every channel was looked through.
    expect(screen.getByTestId('sports-streams-only').textContent).toBe('On my channels');
  });

  it('names the channel cleaned with the country tag kept, on screen and read out (w-a11y-03)', async () => {
    rpc.handlers['settings.get'] = () => ({ stripCountryPrefix: false });
    const g = h.liveGame('1');
    setDay([g]);
    setStreams(g, [h.match(ESPN, { reason: 'event' })]);
    await openReady();
    // Never the provider's "US| ESPN HD".
    await waitFor(() => expect(plain(within(card(g)).getByTestId('sports-game-where').textContent)).toBe('NBA on ESPN HD (US)'));
    expect(name(g)).toMatch(/, NBA on ESPN HD \(US\)$/);
    expect(document.body.textContent).not.toContain('US|');
  });

  it('marks what is recorded or reminded of', async () => {
    const tomorrow = strip()[8]!;
    const g = h.game('1', { startMs: Date.now() + 26 * h.HOUR, etDate: tomorrow });
    setDay([g], tomorrow);
    pickDay(tomorrow);
    setStreams(g, [h.match(ESPN)]);
    const span = { start: new Date(g.startMs - 10 * h.MINUTE).toISOString(), end: new Date(g.startMs + TYPICAL_LENGTH_MS.nba + h.HOUR).toISOString() };
    rpc.handlers['recordings.list'] = () => [{ id: 'r1', kind: 'programme', status: 'scheduled', ref: ESPN.ref, ...span, channelName: 'ESPN' }];
    rpc.handlers['reminders.list'] = () => [{ id: 'm1', status: 'pending', ref: ESPN.ref, ...span, title: 'Boston Celtics at New York Knicks', channelName: 'ESPN' }];
    await openReady(`/sports?day=${tomorrow}`);
    await within(card(g)).findByTestId('sports-recording');
    expect(within(card(g)).getByTestId('sports-reminded')).toBeTruthy();
    expect(name(g)).toMatch(/, Reminder set, Recording set$/);
  });
});

describe('a press on a card', () => {
  it('watches a game on now, then marks it as the one that plays and opens it the next time', async () => {
    const g = h.liveGame('1');
    setDay([g, bearsLive('2')]);
    setStreams(g, [h.match(EVENT, { reason: 'event' })]);
    await openReady();
    expect(verb(g)).toBe('Watch');
    fireEvent.click(press(g));
    await waitFor(() => expect(player.played).toHaveLength(1));
    expect(player.played[0]).toEqual({ channel: EVENT, kind: 'xtream', nowTitle: 'Boston Celtics at New York Knicks', displayName: 'NBA 05: Celtics vs Knicks' });
    await waitFor(() => expect(player.state.zapContext).toEqual({ sourceId: 'src1', categoryId: 'nba-events' }));
    await waitFor(() => expect(within(card(g)).getByTestId('sports-state').textContent).toBe('Playing, Q3 5:42'));
    expect(name(g)).toContain('Playing');
    // The page stays where it was, with that game at its top.
    expect(h.location.current).toBe('/sports');
    expect(hero().getAttribute('data-game')).toBe('nba:1');
    // The channel is open already: the window opens, and no second stream.
    fireEvent.click(press(g));
    await waitFor(() => expect(player.opened).toBe(1));
    expect(player.played).toHaveLength(1);
  });

  it('leaves what played alone when a PIN is refused', async () => {
    const g = h.liveGame('1');
    setDay([g]);
    setStreams(g, [h.match(ESPN)]);
    player.refused = true;
    await openReady();
    fireEvent.click(press(g));
    await waitFor(() => expect(press(g).getAttribute('aria-busy')).toBeNull());
    expect(player.state.zapContext).toBeUndefined();
    expect(within(card(g)).getByTestId('sports-state').textContent).toBe('On now, Q3 5:42');
  });

  it('watches from 15 minutes before the start, and says when playback fails', async () => {
    const soon = h.game('1', { startMs: Date.now() + 10 * h.MINUTE });
    const later = h.game('2', { startMs: Date.now() + 40 * h.MINUTE });
    setDay([soon, later]);
    setStreams(soon, [h.match(ESPN)]);
    setStreams(later, [h.match(ESPN)]);
    player.fail = new Error('Stream offline');
    await openReady();
    expect(verb(later)).toBe('Details');
    expect(verb(soon)).toBe('Watch');
    fireEvent.click(press(soon));
    await waitFor(() => expect(h.lastToast()?.title).toBe("Couldn't play ESPN HD"));
    expect(h.lastToast()?.variant).toBe('error');
    // A failed play leaves the zap context alone.
    expect(player.state.zapContext).toBeUndefined();
    // Not yet: the press shows the game at the top, where its reminder is.
    fireEvent.click(press(later));
    await waitFor(() => expect(hero().getAttribute('data-game')).toBe('nba:2'));
    expect(player.played).toHaveLength(0);
  });

  it('watches a finished game again from a channel archive, and only shows one without', async () => {
    const g = h.finalGame('1');
    const lost = bearsFinal('2');
    const short = h.channel('9', 'ESPN U', { archive: { enabled: true, durationHours: 2 } });
    setDay([g, lost]);
    setStreams(g, [h.match(ESPN), h.match(short), h.match(ARCHIVED)]);
    setStreams(lost, [h.match(ESPN), h.match(short)]);
    await openReady();
    expect(verb(g)).toBe('Watch again');
    // The one channel that still has it is the one it is on, for this page.
    expect(plain(within(card(g)).getByTestId('sports-game-where').textContent)).toBe('NBA on ESPN 2');
    fireEvent.click(press(g));
    await waitFor(() => expect(player.catchups).toHaveLength(1));
    expect(player.catchups[0]!.channel).toEqual(ARCHIVED);
    expect(player.catchups[0]!.displayName).toBe('ESPN 2');
    expect(verb(lost)).toBe('Details');
  });
});

describe('a press from the keyboard on a game with nothing to watch', () => {
  it('takes the focus along to the top, once the top is that game', async () => {
    const [g, other] = [h.liveGame('1'), bearsLive('2')];
    setDay([g, other]);
    setStreams(g, [h.match(ESPN)]);
    await openReady();
    await waitFor(() => expect(hero().getAttribute('data-game')).toBe('nba:1'));
    // The router shows the game some frames after the press: a frame that comes first must not take the last game's buttons.
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => (run(0), 1));
    try {
      press(other).focus();
      fireEvent.click(press(other), { detail: 0 });
      await waitFor(() => expect(hero().getAttribute('data-game')).toBe('nfl:2'));
      await waitFor(() => expect(document.activeElement?.closest('[data-hero-actions]')).toBeTruthy());
      expect(hero().contains(document.activeElement)).toBe(true);
    } finally {
      frame.mockRestore();
    }
  });

  it('leaves the focus on the card for a pointer', async () => {
    const [g, other] = [h.liveGame('1'), bearsLive('2')];
    setDay([g, other]);
    setStreams(g, [h.match(ESPN)]);
    await openReady();
    press(other).focus();
    fireEvent.click(press(other), { detail: 1 });
    await waitFor(() => expect(hero().getAttribute('data-game')).toBe('nfl:2'));
    expect(document.activeElement).toBe(press(other));
  });
});

describe("a card's menu", () => {
  it("opens ESPN's page about the game", async () => {
    const g = h.liveGame('1', { gamecastUrl: 'https://www.espn.com/nba/game/_/gameId/1' });
    setDay([g]);
    await openReady();
    const items = await menuOf(g);
    expect(items.map((i) => i.textContent)).toEqual(['Follow Boston Celtics', 'Follow New York Knicks', 'Gamecast']);
    const opened = vi.spyOn(window, 'open').mockImplementation(() => null);
    fireEvent.click(items[2]!);
    expect(opened).toHaveBeenCalledWith('https://www.espn.com/nba/game/_/gameId/1', '_blank', 'noopener');
    opened.mockRestore();
  });

  it("puts a game's best channel on the multi-view wall, ahead of the start too, and never one that is over", async () => {
    const g = h.liveGame('1');
    const later = bearsGame('2', { startMs: Date.now() + 2 * h.HOUR });
    setDay([g, later]);
    setStreams(g, [h.match(EVENT, { reason: 'event' }), h.match(ESPN)]);
    setStreams(later, [h.match(ESPN)]);
    await openReady();
    const items = await menuOf(g);
    fireEvent.click(items.find((i) => i.textContent === 'Add to multi-view')!);
    await waitFor(() => expect(useMultiviewStore.getState().tiles.map((x) => x.title)).toEqual(['NBA 05: Celtics vs Knicks']));
    expect(useMultiviewStore.getState().tiles[0]!.ref).toEqual(EVENT.ref);
    await waitFor(() => expect(h.lastToast()?.title).toBe('Added NBA 05: Celtics vs Knicks to multi-view'));
    // Two hours before the start the wall can be set up already, with the best channel.
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect((await menuOf(later)).map((i) => i.textContent)).toContain('Add to multi-view');
    cleanup();

    // A game that is over has nothing on air to put up.
    const final = h.finalGame('3');
    setDay([final]);
    setStreams(final, [h.match(ESPN)]);
    data.cache.clear();
    await openReady();
    expect((await menuOf(final)).map((i) => i.textContent)).not.toContain('Add to multi-view');
  });

  it('records and reminds of a game to come, with the same generous end', async () => {
    const tomorrow = strip()[8]!;
    const g = h.game('1', { startMs: Date.now() + 26 * h.HOUR, etDate: tomorrow });
    const tbd = bearsGame('2', { startMs: Date.now() + 26 * h.HOUR, etDate: tomorrow, timeValid: false });
    setDay([g, tbd], tomorrow);
    pickDay(tomorrow);
    setStreams(g, [h.match(ESPN)]);
    setStreams(tbd, [h.match(ESPN)]);
    rpc.handlers['recordings.schedule'] = (args) => ({ recording: { id: 'r1', status: 'scheduled', start: (args as { start: string }).start } });
    rpc.handlers['reminders.add'] = (args) => ({ id: 'm1', status: 'pending', ...(args as object) });
    await openReady(`/sports?day=${tomorrow}`);
    await waitFor(() => expect(rpc.callsOf('recordings.capabilities').length).toBeGreaterThan(0));
    let items = await menuOf(g);
    expect(items.map((i) => i.textContent)).toEqual(expect.arrayContaining(['Where to watch', 'Remind me', 'Record', 'Add to multi-view']));
    fireEvent.click(items.find((i) => i.textContent === 'Record')!);
    await waitFor(() => expect(rpc.callsOf('recordings.schedule')).toHaveLength(1));
    expect(rpc.callsOf('recordings.schedule')[0]).toEqual({
      ref: ESPN.ref,
      channelName: 'ESPN HD',
      title: 'Boston Celtics at New York Knicks',
      start: new Date(g.startMs - 10 * h.MINUTE).toISOString(),
      end: new Date(g.startMs + TYPICAL_LENGTH_MS.nba + h.HOUR).toISOString(),
    });
    await waitFor(() => expect(h.lastToast()?.variant).toBe('success'));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    // No real start time and no guide programme: nothing to record or be reminded of yet.
    items = await menuOf(tbd);
    expect(items.map((i) => i.textContent)).not.toContain('Record');
    expect(items.map((i) => i.textContent)).not.toContain('Remind me');
  });

  it('has no Record where recording is not supported', async () => {
    rpc.handlers['recordings.capabilities'] = () => ({ supported: false });
    const g = h.game('1', { startMs: Date.now() + 2 * h.HOUR });
    setDay([g]);
    setStreams(g, [h.match(ESPN)]);
    await openReady();
    await waitFor(() => expect(rpc.callsOf('recordings.capabilities').length).toBeGreaterThan(0));
    expect((await menuOf(g)).map((i) => i.textContent)).not.toContain('Record');
    expect(screen.queryByTestId('sports-hero-record')).toBeNull();
  });
});

describe('the teams they follow', () => {
  it('follows from a card, stars it everywhere, and "My teams" keeps only its games', async () => {
    const celtics = h.game('1');
    const bears = bearsGame('2');
    setDay([celtics, bears]);
    await openReady();
    const mine = () => screen.getByTestId('sports-my-teams');
    expect(mine().textContent).toBe('My teams');
    fireEvent.click((await menuOf(celtics)).find((i) => i.textContent === 'Follow Boston Celtics')!);
    await waitFor(() => expect(within(card(celtics)).getAllByTestId('sports-team-followed')).toHaveLength(1));
    expect(JSON.parse(localStorage.getItem('tsrust.sportsTeams') ?? '[]')).toEqual(['nba:BOS']);
    expect(mine().textContent).toBe('My teams1');
    // The star in the corner of the picture says the same, and takes it back.
    const corner = within(card(celtics)).getByRole('button', { name: 'Stop following Boston Celtics' });
    expect(within(card(celtics)).getByRole('button', { name: 'Follow New York Knicks' })).toBeTruthy();
    fireEvent.click(mine());
    await waitFor(() => expect(keysOf()).toEqual(['nba:1']));
    expect(localStorage.getItem('tsrust.sportsMyTeamsOnly')).toBe('1');

    // Letting go of the last team takes the view away with it.
    fireEvent.click(corner);
    await waitFor(() => expect(keysOf()).toHaveLength(2));
    expect(localStorage.getItem('tsrust.sportsMyTeamsOnly')).toBe('0');
    // So the next team followed hides nothing until it is asked for.
    fireEvent.click(within(card(bears)).getByRole('button', { name: 'Follow Chicago Bears' }));
    await waitFor(() => expect(mine().textContent).toBe('My teams1'));
    expect(mine().getAttribute('aria-pressed')).toBe('false');
    expect(keysOf()).toHaveLength(2);
  });

  it('is on a card in its name', async () => {
    localStorage.setItem('tsrust.sportsTeams', JSON.stringify(['nba:BOS']));
    setDay([h.game('1'), bearsGame('2')]);
    open();
    await screen.findAllByTestId('sports-game');
    expect(name(h.game('1'))).toContain('My teams');
    expect(name(bearsGame('2'))).not.toContain('My teams');
  });
});
