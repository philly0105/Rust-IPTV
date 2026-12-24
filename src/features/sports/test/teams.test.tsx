// The teams someone follows: choosing them, their own view, and letting go of one.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { bearsGame, data, h, keysOf, open, openReady, setDay, strip, usePageSetup } from './pageHarness';

const { noteTeams, setFollowed } = await import('../hooks/useFollowedTeams');
const { pickDay } = await import('../paths');

const mine = () => screen.getByTestId('sports-my-teams');
const stored = () => JSON.parse(localStorage.getItem('tsrust.sportsTeams') ?? '[]') as string[];
const picks = () => screen.getAllByTestId('sports-pick-team').map((b) => b.getAttribute('data-team'));
const pick = (key: string) => screen.getAllByTestId('sports-pick-team').find((b) => b.getAttribute('data-team') === key)!;
const lakers = (day: number) => h.game('7', { startMs: Date.now() + (day - 7) * 24 * h.HOUR, etDate: strip()[day]!, home: h.team('LAL', 'Los Angeles Lakers'), away: h.team('DEN', 'Denver Nuggets') });

usePageSetup();

describe('choosing the teams', () => {
  it('is what "My teams" asks for while there are none, and then shows their games', async () => {
    setDay([h.game('1'), bearsGame('2')]);
    // A side that is not settled yet is nobody to follow.
    setDay([lakers(9), h.game('8', { etDate: strip()[9]!, startMs: Date.now() + 2 * 24 * h.HOUR, home: h.team('-2', 'TBD'), away: h.team('-1', 'BOS/NY') })], strip()[9]);
    await openReady();
    expect(mine().getAttribute('aria-haspopup')).toBe('dialog');
    fireEvent.click(mine());
    const dialog = await screen.findByTestId('sports-team-picker');
    // Every league with a game around now, by name: today's teams and the week's.
    expect(within(dialog).getAllByRole('heading', { level: 3 }).map((e) => e.textContent)).toEqual(['NFL', 'NBA']);
    expect(picks()).toEqual(['nfl:CHI', 'nfl:NE', 'nba:BOS', 'nba:DEN', 'nba:LAL', 'nba:NY']);
    expect(data.weekCalls.at(-1)).toEqual(strip().slice(8));
    // The search reads words as the page's own does.
    fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Search teams' }), { target: { value: 'los lak' } });
    expect(picks()).toEqual(['nba:LAL']);
    fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Search teams' }), { target: { value: 'gulls' } });
    expect(screen.getByTestId('sports-no-team').textContent).toBe('No team called “gulls” plays this week');
    fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Search teams' }), { target: { value: '' } });
    fireEvent.click(pick('nba:BOS'));
    expect(pick('nba:BOS').getAttribute('aria-pressed')).toBe('true');
    expect(stored()).toEqual(['nba:BOS']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByTestId('sports-team-picker')).toBeNull());
    expect(mine().getAttribute('aria-pressed')).toBe('true');
    expect(keysOf()).toEqual(['nba:1']);
  });

  it('left without one, leaves the page as it was', async () => {
    setDay([h.game('1'), bearsGame('2')]);
    await openReady();
    fireEvent.click(mine());
    fireEvent.click(within(await screen.findByTestId('sports-team-picker')).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByTestId('sports-team-picker')).toBeNull());
    expect(mine().getAttribute('aria-pressed')).toBe('false');
    expect(keysOf()).toHaveLength(2);
  });
});

describe('the view of their teams', () => {
  it('lists them with a way out that can be taken back, and a way to more', async () => {
    localStorage.setItem('tsrust.sportsTeams', JSON.stringify(['nba:BOS', 'nfl:CHI']));
    localStorage.setItem('tsrust.sportsMyTeamsOnly', '1');
    setDay([h.game('1'), bearsGame('2')]);
    await openReady();
    const list = screen.getByRole('list', { name: 'My teams' });
    expect(within(list).getAllByRole('listitem').map((x) => x.getAttribute('data-team'))).toEqual(['nfl:CHI', 'nba:BOS']);
    fireEvent.click(within(list).getByRole('button', { name: 'Stop following Chicago Bears' }));
    await waitFor(() => expect(keysOf()).toEqual(['nba:1']));
    expect(stored()).toEqual(['nba:BOS']);
    const said = h.lastToast();
    expect(said?.title).toBe('No longer following Chicago Bears');
    act(() => said!.action!.onClick());
    await waitFor(() => expect(keysOf()).toHaveLength(2));
    fireEvent.click(screen.getByTestId('sports-edit-teams'));
    await screen.findByTestId('sports-team-picker');
    expect(pick('nfl:CHI').getAttribute('aria-pressed')).toBe('true');
  });

  it('shows a team on a day it does not play, from the last game it was seen in', async () => {
    const yesterday = strip()[6]!;
    // Today's in the East, whatever the hour the tests run at.
    const next = h.game('1', { etDate: strip()[7]! });
    setDay([next]);
    setDay([bearsGame('2', { startMs: Date.now() - 24 * h.HOUR, etDate: yesterday })], yesterday);
    await openReady();
    act(() => setFollowed('nba:BOS', true, h.CELTICS));
    localStorage.setItem('tsrust.sportsMyTeamsOnly', '1');
    cleanup();

    pickDay(yesterday);
    await openReady(`/sports?day=${yesterday}`);
    expect(within(screen.getByRole('list', { name: 'My teams' })).getByText('Celtics')).toBeTruthy();
    expect(screen.getByText('None of your teams play on this day')).toBeTruthy();
    // When they play next is a press away, and opens that day on their game.
    data.days[strip()[7]!] = [next];
    fireEvent.click(within(screen.getByTestId('sports-day-panel')).getByTestId('sports-search-week'));
    const found = await screen.findAllByTestId('sports-week-game');
    expect(found.map((b) => b.textContent)).toEqual([expect.stringContaining('Boston Celtics at New York Knicks')]);
    fireEvent.click(found[0]!);
    await waitFor(() => expect(h.location.current).toBe('/sports?game=nba%3A1'));
    expect(keysOf()).toEqual(['nba:1']);
  });

  it('gives way to a league that is picked, and comes back with its own chip', async () => {
    localStorage.setItem('tsrust.sportsTeams', JSON.stringify(['nba:BOS']));
    setDay([h.game('1'), bearsGame('2')]);
    open();
    await screen.findAllByTestId('sports-game');
    fireEvent.click(mine());
    await waitFor(() => expect(keysOf()).toEqual(['nba:1']));
    fireEvent.click(screen.getByTestId('sports-view-nfl'));
    await waitFor(() => expect(keysOf()).toEqual(['nfl:2']));
    expect(mine().getAttribute('aria-pressed')).toBe('false');
    expect(localStorage.getItem('tsrust.sportsMyTeamsOnly')).toBe('0');
  });
});

describe('what a followed team looks like', () => {
  it('is kept for the followed ones alone, and brought up to date by the games at hand', () => {
    setFollowed('nba:BOS', true, h.CELTICS);
    const looks = () => JSON.parse(localStorage.getItem('tsrust.sportsTeamLooks') ?? '{}') as Record<string, { logo: string }>;
    expect(Object.keys(looks())).toEqual(['nba:BOS']);
    noteTeams([h.game('1', { away: { ...h.CELTICS, logo: 'https://a.espncdn.com/new.png' } }), bearsGame('2')]);
    expect(looks()['nba:BOS']!.logo).toBe('https://a.espncdn.com/new.png');
    expect(Object.keys(looks())).toEqual(['nba:BOS']);
    // Let go of, it leaves with the next one that is kept.
    setFollowed('nba:BOS', false);
    setFollowed('nfl:CHI', true, h.team('CHI', 'Chicago Bears'));
    expect(Object.keys(looks())).toEqual(['nfl:CHI']);
  });
});
