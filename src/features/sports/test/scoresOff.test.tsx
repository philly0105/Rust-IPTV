// Scores off: no score, and nothing that hints at the winner, anywhere on Game Day, drawn or read out.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { Game } from '../lib/types';
import { ARCHIVED, ESPN, bearsFinal, bearsLive, card, data, h, hero, keysOf, menuOf, openReady, player, press, setDay, setStreams, strip, usePageSetup } from './pageHarness';

const { withoutScores } = await import('../lib/spoilers');
const { pickDay } = await import('../paths');

const HIDDEN = 'tsrust.sportsHideScores';

/** Everything the page says: its text, and every name, title and description an element gives. */
function said(): string {
  const parts = [document.body.textContent ?? ''];
  for (const el of document.body.querySelectorAll('*')) {
    for (const a of ['aria-label', 'title', 'alt', 'aria-description', 'aria-valuetext']) {
      const v = el.getAttribute(a);
      if (v) parts.push(v);
    }
  }
  return parts.join('\n');
}

// Numbers and words that stand nowhere else on the page: no time of day reads "5:87".
const LIVE: Partial<Game> = {
  home: h.team('NY', 'New York Knicks', { score: 971, record: '83-29' }),
  away: h.team('BOS', 'Boston Celtics', { score: 978, record: '84-28' }),
  clock: { kind: 'running', period: 5, clock: '5:87' },
  period: 5,
  shortDetail: 'OT 5:87',
  situation: '2nd & 7 at NO 35',
  seriesSummary: 'BOS leads series 93-92',
};
const live = () => h.liveGame('1', LIVE);
const final = () =>
  bearsFinal('2', {
    shortDetail: 'Final/3OT',
    home: h.team('CHI', 'Chicago Bears', { score: 941, winner: false, record: '81-30' }),
    away: h.team('NE', 'New England Patriots', { score: 944, winner: true, record: '82-31' }),
    note: 'New England wins series 4-3',
  });
const TELLS = /971|978|941|944|8[1-4]-\d\d|93-92|4-3|5:87|\bOT\b|3OT|Overtime|2nd & 7|leads|wins/;

usePageSetup();

describe('with scores off', () => {
  it('says no score, winner, record, series, clock or overtime, on screen or read out', async () => {
    localStorage.setItem(HIDDEN, '1');
    const [on, over] = [live(), final()];
    setDay([on, over, h.game('3', { startMs: Date.now() + 2 * h.HOUR, home: h.team('LAL', 'Los Angeles Lakers', { record: '85-27' }), away: h.team('DEN', 'Denver Nuggets', { record: '86-26' }) })]);
    setStreams(on, [h.match(ESPN), h.match(ARCHIVED)]);
    setStreams(over, [h.match(ARCHIVED)]);
    await openReady();
    expect(keysOf()).toHaveLength(3);
    expect(said()).not.toMatch(TELLS);
    expect(screen.queryAllByTestId('sports-score')).toHaveLength(0);
    // The records of a game to come say how the season went, and last night's with it.
    expect(said()).not.toMatch(/8[56]-\d\d/);
    // What is left is still said: that it is on, that it is over, who plays.
    expect(within(hero()).getByRole('heading', { level: 2 }).textContent).toBe('Boston Celtics at New York Knicks');
    expect(press(on).getAttribute('aria-label')).toBe('Watch, Boston Celtics at New York Knicks, On now, NBA on ESPN HD');
    expect(press(over).getAttribute('aria-label')).toBe('Watch again, New England Patriots at Chicago Bears, Final, NFL on ESPN 2');
    // Neither the menu nor the list of channels tells, nor a finished game at the top.
    await menuOf(over);
    expect(said()).not.toMatch(TELLS);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Details' }));
    await waitFor(() => expect(hero().getAttribute('data-game')).toBe('nfl:2'));
    expect(said()).not.toMatch(TELLS);
    fireEvent.click(within(hero()).getByTestId('sports-hero-more'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Where to watch' }));
    await screen.findByTestId('sports-channels');
    expect(said()).not.toMatch(TELLS);
  });

  it('keeps the place of each score at the top, so the two teams stay on their own lines', async () => {
    localStorage.setItem(HIDDEN, '1');
    setDay([live()]);
    await openReady();
    // Emblem, name, star, score: four columns a team, whatever is in them.
    expect(within(screen.getByTestId('sports-board')).getAllByTestId('sports-team').map((x) => x.childElementCount)).toEqual([4, 4]);
    for (const cell of screen.getAllByTestId('sports-board-score')) {
      expect(cell.textContent).toBe('');
      expect(cell.className).not.toMatch(/\bempty:hidden\b/);
    }
  });

  it('dims neither team, and picks the game at the top by nothing the score says', async () => {
    localStorage.setItem(HIDDEN, '1');
    const [on, over] = [live(), final()];
    setDay([on, over]);
    await openReady();
    expect(within(screen.getByTestId('sports-board')).getAllByTestId('sports-team').some((x) => /text-white\/74/.test(x.innerHTML.replace(/aria-hidden="true" class="shrink-0[^"]*"/g, '')))).toBe(false);
    cleanup();

    // A thriller and a runaway look the same: the bigger game leads, not the closer one.
    const runaway = h.liveGame('1', { broadcasts: [{ name: 'ESPN', market: 'national', kind: 'tv' }], home: h.team('NY', 'New York Knicks', { score: 20 }), away: h.team('BOS', 'Boston Celtics', { score: 90 }) });
    const thriller = bearsLive('2', { period: 4, home: h.team('CHI', 'Chicago Bears', { score: 20 }), away: h.team('NE', 'New England Patriots', { score: 21 }) });
    setDay([thriller, runaway]);
    data.cache.clear();
    await openReady();
    expect(hero().getAttribute('data-game')).toBe('nba:1');
  });

  it('is a switch on the page that everything follows at once, and is kept', async () => {
    const on = live();
    setDay([on]);
    setStreams(on, [h.match(ESPN)]);
    await openReady();
    const toggle = screen.getByRole('switch', { name: 'Show scores' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(within(card(on)).getAllByTestId('sports-score').map((s) => s.textContent)).toEqual(['978', '971']);
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'));
    expect(localStorage.getItem(HIDDEN)).toBe('1');
    expect(said()).not.toMatch(TELLS);
    fireEvent.click(toggle);
    expect(within(card(on)).getAllByTestId('sports-score')).toHaveLength(2);
    expect(localStorage.getItem(HIDDEN)).toBe('0');
  });

  it('says nothing in the week that a search looks through', async () => {
    localStorage.setItem(HIDDEN, '1');
    // Last week, whose next days are over by now.
    const days = strip();
    const then = Date.now() - 5 * 24 * h.HOUR;
    setDay([bearsFinal('5')], days[1]);
    setDay([h.finalGame('6', { startMs: then, etDate: days[2]!, home: h.team('NY', 'New York Knicks', { score: 971, winner: false }), away: h.team('BOS', 'Boston Celtics', { score: 978, winner: true }) })], days[2]);
    pickDay(days[1]!);
    await openReady(`/sports?day=${days[1]}`);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search teams' }), { target: { value: 'celtics' } });
    fireEvent.click(await screen.findByTestId('sports-search-week'));
    await screen.findByTestId('sports-week-game');
    expect(said()).not.toMatch(TELLS);
  });

  it('still plays and matches as before: only what is shown changes', async () => {
    localStorage.setItem(HIDDEN, '1');
    const on = live();
    setDay([on]);
    setStreams(on, [h.match(ESPN)]);
    await openReady();
    await act(async () => fireEvent.click(press(on)));
    await waitFor(() => expect(player.played).toHaveLength(1));
    expect(player.played[0]!.nowTitle).toBe('Boston Celtics at New York Knicks');
    expect(data.streamCalls.at(-2)?.keys).toEqual(['nba:1']);
  });
});

describe('a game without its scores', () => {
  it('is the same object each time, so a card that did not change keeps its render', () => {
    const g = live();
    expect(withoutScores(g)).toBe(withoutScores(g));
    // What went in is untouched: the matching reads it.
    expect(g.home.score).toBe(971);
  });

  it('keeps a note that says what the game is, and drops one that says how it went', () => {
    const note = (text: string) => withoutScores(h.liveGame('1', { note: text })).note;
    for (const kept of ['NFC Championship', 'Rose Bowl presented by a sponsor', 'NBA Cup, Group A', 'World Series, Game 7', 'Rain - Makeup date April 30']) expect(note(kept)).toBe(kept);
    for (const tells of ['BOS leads series 3-1', 'Series tied 2-2', 'New York wins series 4-3', 'Boston advances', 'Knicks eliminated', 'Dodgers clinch the pennant', 'BOS sweeps NY']) expect(note(tells)).toBeNull();
  });
});
