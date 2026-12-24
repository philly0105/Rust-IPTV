// Today's games on Home. Off until someone switches them on: then Home loads none of it and asks ESPN for nothing.
// On, it asks for the same scoreboards as Game Day, at the same pace, while Home is on screen.
import { QueryClientProvider, focusManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import nba from './fixtures/nba.json';
import nfl from './fixtures/nfl.json';

vi.mock('@/api/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/transport')>()),
  rpc: async () => undefined,
  rpcRaw: async () => undefined,
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

const h = await import('./harness');
const { queryClient } = await import('@/api/query');
const { GameDayRow } = await import('../home/GameDayRow');
const { PageFoot } = await import('../components/PageFoot');
const { forgetPrefsForTests } = await import('../hooks/usePrefs');
const { forgetFollowedTeamsForTests } = await import('../hooks/useFollowedTeams');
const { LIVE_POLL_MS } = await import('../hooks/useGames');
const { scoreboardUrl } = await import('../lib/espn');

/** Thursday 2026-10-22, noon Eastern. */
const NOON = Date.parse('2026-10-22T16:00Z');
const TODAY = '2026-10-22';
const YESTERDAY = '2026-10-21';

function event(json: { events: unknown[] }, id: string, date: string, status?: 'live' | 'final') {
  const e = structuredClone(json.events.find((x) => (x as { id: string }).id === id)) as Record<string, unknown>;
  const c = (e.competitions as Record<string, unknown>[])[0]!;
  e.date = c.date = date;
  if (status === 'live') c.status = { displayClock: '5:12', period: 3, type: { name: 'STATUS_IN_PROGRESS', state: 'in', completed: false, shortDetail: '5:12 - 3rd' } };
  if (status === 'final') c.status = { displayClock: '0:00', period: 4, type: { name: 'STATUS_FINAL', state: 'post', completed: true, shortDetail: 'Final' } };
  return e;
}

// Over, on now and to come in the NBA; one to come in the NFL.
const [OVER, ON, NEXT, LATER] = ['nba:401909093', 'nba:401909091', 'nba:401909095', 'nfl:401873010'];
const BOARDS: Record<string, unknown> = {
  [scoreboardUrl('nba', TODAY)]: { events: [event(nba, '401909093', '2026-10-22T12:00Z', 'final'), event(nba, '401909091', '2026-10-22T15:20Z', 'live'), event(nba, '401909095', '2026-10-22T23:30Z')] },
  [scoreboardUrl('nfl', TODAY)]: { events: [event(nfl, '401873010', '2026-10-23T00:15Z')] },
};
let down = false;
const fetchMock = vi.fn(async (url: string) => {
  if (down) throw new TypeError('Failed to fetch');
  return { ok: true, status: 200, json: async () => structuredClone(BOARDS[url] ?? { events: [] }) } as unknown as Response;
});

const row = () => screen.queryByRole('heading', { level: 2, name: 'Game Day' });
const cards = () => screen.queryAllByTestId('sports-home-game');
const keys = () => cards().map((c) => c.getAttribute('data-game'));

function show(children = <GameDayRow />) {
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={h.i18n}>
        <MemoryRouter>{children}</MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

beforeAll(h.installDomStubs);
beforeEach(() => {
  h.resetShared();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOON);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  down = false;
  for (const key of Object.keys(localStorage)) if (key.startsWith('tsrust.sports')) localStorage.removeItem(key);
  forgetPrefsForTests();
  forgetFollowedTeamsForTests();
});
afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("today's games on Home", () => {
  it('are off until they are switched on, and off asks ESPN for nothing', async () => {
    const { container } = show();
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(container.textContent).toBe('');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('come with the switch at the foot of Game Day, which says what the app then does, and go with it', async () => {
    show(
      <>
        <GameDayRow />
        <PageFoot />
      </>,
    );
    const toggle = screen.getByRole('switch', { name: /^Show today's games on Home/ });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('Adds a Game Day row to Home. The app then also asks ESPN for scores while Home is open.')).toBeTruthy();
    expect(screen.getByText(/The app only asks while Game Day is open\.$/)).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => expect(cards()).toHaveLength(4));
    expect(localStorage.getItem('tsrust.sportsOnHome')).toBe('1');
    expect(screen.getByText(/The app only asks while Game Day or Home is open\.$/)).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => expect(cards()).toHaveLength(0));
    expect(row()).toBeNull();
    // Nobody is asked any more: every scoreboard has lost its reader.
    expect(queryClient.getQueryCache().getAll().filter((q) => q.queryKey[0] === 'sports.espn' && q.getObserversCount() > 0)).toEqual([]);
  });

  it('are the match-ups of today, what is on first, each leading to its game on Game Day', async () => {
    localStorage.setItem('tsrust.sportsOnHome', '1');
    show();
    await waitFor(() => expect(cards()).toHaveLength(4));
    expect(row()).toBeTruthy();
    expect(keys()).toEqual([ON, NEXT, LATER, OVER]);
    expect(cards()[0]!.getAttribute('href')).toBe(`/sports?game=${encodeURIComponent(ON!)}`);
    expect(cards()[0]!.getAttribute('aria-label')).toMatch(/^Minnesota Timberwolves \d+, Miami Heat \d+, On now, 3rd quarter, 5:12 left, NBA$/);
    expect(within(cards()[3]!).getByTestId('sports-state').textContent).toBe('Final');
    expect(screen.getByRole('link', { name: /See all/ }).getAttribute('href')).toBe('/sports');
    // The scoreboards Game Day asks for: today's and yesterday's, whose late games run past midnight.
    const leagues = ['nfl', 'cfb', 'nba', 'mlb'] as const;
    expect(fetchMock.mock.calls.map(([u]) => u).sort()).toEqual(leagues.flatMap((l) => [scoreboardUrl(l, TODAY), scoreboardUrl(l, YESTERDAY)]).sort());
  });

  it('put the followed teams first, and follow the scores switch', async () => {
    localStorage.setItem('tsrust.sportsOnHome', '1');
    localStorage.setItem('tsrust.sportsHideScores', '1');
    // The game that is over is theirs.
    const over = (nba.events.find((e) => e.id === '401909093') as unknown as { competitions: { competitors: { team: { id: string } }[] }[] }).competitions[0]!.competitors[0]!.team.id;
    localStorage.setItem('tsrust.sportsTeams', JSON.stringify([`nba:${over}`]));
    show();
    await waitFor(() => expect(cards()).toHaveLength(4));
    expect(keys()).toEqual([OVER, ON, NEXT, LATER]);
    expect(screen.queryAllByTestId('sports-score')).toHaveLength(0);
    expect(cards()[1]!.getAttribute('aria-label')).toBe('Minnesota Timberwolves at Miami Heat, On now, NBA');
    expect(cards()[1]!.textContent).not.toMatch(/5:12|quarter/);
  });

  it('are asked for again only while Home is on screen', async () => {
    localStorage.setItem('tsrust.sportsOnHome', '1');
    const view = show();
    await waitFor(() => expect(cards()).toHaveLength(4));
    const board = queryClient.getQueryCache().find({ queryKey: ['sports.espn', 'nba', TODAY] })!;
    const options = board.observers[0]!.options;
    // A game is on, so as often as on Game Day, and never behind a hidden window.
    expect((options.refetchInterval as (q: typeof board) => number)(board)).toBe(LIVE_POLL_MS);
    expect(options.refetchIntervalInBackground ?? false).toBe(false);
    view.unmount();
    expect(board.getObserversCount()).toBe(0);
  });

  it('say why there are none only when ESPN gave nothing at all, with a way to ask again', async () => {
    localStorage.setItem('tsrust.sportsOnHome', '1');
    down = true;
    show();
    // Two more tries, 1 s and 2 s apart, before it says so.
    expect(await screen.findByRole('alert', undefined, { timeout: 8000 })).toBeTruthy();
    expect(cards()).toHaveLength(0);
    down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(cards()).toHaveLength(4));
  }, 15_000);

  it('leave no row on a day without games', async () => {
    localStorage.setItem('tsrust.sportsOnHome', '1');
    vi.setSystemTime(Date.parse('2026-07-15T16:00Z'));
    show();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(8));
    await waitFor(() => expect(row()).toBeNull());
  });
});
