// Games next to each other in Multi-view: only as many as the accounts allow at once, saying whose limit it is.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { Game } from '../lib/types';
import { MOST_GAMES, planWall, type WallGame } from '../lib/sideBySide';
import type { StreamMatch } from '../lib/match';
import { bearsGame, data, h, openReady, rpc, setDay, setStreams, useMultiviewStore, usePageSetup } from './pageHarness';

const { MULTIVIEW_PATH } = await import('@/features/multiview/paths');

const NAMES: [string, string][] = [
  ['Boston Celtics', 'New York Knicks'],
  ['Miami Heat', 'Chicago Bulls'],
  ['Denver Nuggets', 'Utah Jazz'],
  ['Dallas Mavericks', 'Houston Rockets'],
  ['Orlando Magic', 'Atlanta Hawks'],
];

/** `n` games on now, each on a channel of its own of `source`. */
function onNow(n: number, source = 'src1'): Game[] {
  const games = NAMES.slice(0, n).map(([away, home], i) => h.liveGame(String(i + 1), { away: h.team(`A${i}`, away, { score: 1 }), home: h.team(`H${i}`, home, { score: 2 }) }));
  setDay(games);
  games.forEach((g, i) => setStreams(g, [on(`${source}-${i + 1}`, source)]));
  return games;
}

const on = (id: string, source = 'src1', sourceName = 'Home portal'): StreamMatch => h.match(h.channel(id, `Arena ${id}`, { ref: { sourceId: source, contentType: 'live', itemId: id } }), { sourceId: source, sourceName });
const limit = (sourceId: string, reported: number, recordingConnections = 0) => ({ sourceId, reported, learned: 0, recordingConnections });

const button = () => screen.queryByTestId('sports-share');
async function openPicker() {
  fireEvent.click(await screen.findByTestId('sports-share'));
  return screen.findByTestId('sports-side-by-side');
}
const picks = () => screen.getAllByRole<HTMLInputElement>('checkbox');
const checked = () => picks().filter((p) => p.checked).map((p) => p.getAttribute('data-game'));
const tiles = () => useMultiviewStore.getState().tiles.map((x) => x.title);

usePageSetup();

describe('watching games side by side', () => {
  it('opens the picked ones in Multi-view, and nothing before the press', async () => {
    onNow(5);
    await openReady();
    await waitFor(() => expect(button()?.textContent).toBe('Watch 4 side by side'));
    await openPicker();
    // The first four are picked; a fifth waits until one of them goes.
    expect(checked()).toEqual(['nba:1', 'nba:2', 'nba:3', 'nba:4']);
    expect(picks()[4]!.disabled).toBe(true);
    fireEvent.click(picks()[4]!);
    expect(checked()).toHaveLength(4);
    // The whole row is what is pressed, and says the game and its channel.
    expect(picks()[0]!.getAttribute('aria-label')).toBe('Boston Celtics 1, New York Knicks 2, Q3 5:42, Arena src1-1');
    fireEvent.click(screen.getByText('Celtics at Knicks', { selector: 'label *' }));
    fireEvent.click(picks()[4]!);
    expect(checked()).toEqual(['nba:2', 'nba:3', 'nba:4', 'nba:5']);
    expect(tiles()).toEqual([]);
    expect(h.location.current).toBe('/sports');
    fireEvent.click(screen.getByTestId('sports-side-by-side-open'));
    await waitFor(() => expect(h.location.current).toBe(MULTIVIEW_PATH));
    // In the order they were picked: the first has the sound.
    expect(tiles()).toEqual(['Arena src1-2', 'Arena src1-3', 'Arena src1-4', 'Arena src1-5']);
  });

  it('never picks more streams than the account allows, and says whose limit it is', async () => {
    rpc.handlers['downloads.connectionLimits'] = () => [limit('src1', 2)];
    onNow(4);
    await openReady();
    await waitFor(() => expect(button()?.textContent).toBe('Watch 2 side by side'));
    const dialog = await openPicker();
    expect(within(dialog).getByTestId('sports-limit').textContent).toBe('Home portal allows 2 streams at a time.');
    expect(checked()).toEqual(['nba:1', 'nba:2']);
    expect(picks().slice(2).map((p) => p.disabled)).toEqual([true, true]);
    fireEvent.click(picks()[2]!);
    expect(checked()).toEqual(['nba:1', 'nba:2']);
    fireEvent.click(screen.getByTestId('sports-side-by-side-open'));
    await waitFor(() => expect(tiles()).toHaveLength(2));
  });

  it('counts a recording against the account', async () => {
    rpc.handlers['downloads.connectionLimits'] = () => [limit('src1', 3, 1)];
    onNow(3);
    await openReady();
    const dialog = await openPicker();
    expect(within(dialog).getByTestId('sports-limit').textContent).toBe('Home portal allows 3 streams at a time. A recording is using one of them.');
    expect(checked()).toHaveLength(2);
  });

  it('takes a game from another account where the first one is full', async () => {
    rpc.handlers['sources.list'] = () => h.TWO_SOURCES;
    rpc.handlers['downloads.connectionLimits'] = () => [limit('src1', 1), limit('src2', 1)];
    const [one, two] = onNow(2) as [Game, Game];
    setStreams(one, [on('a'), on('b', 'src2', 'Backup list')]);
    setStreams(two, [on('c')]);
    await openReady();
    await openPicker();
    expect(checked()).toEqual(['nba:1', 'nba:2']);
    fireEvent.click(screen.getByTestId('sports-side-by-side-open'));
    await waitFor(() => expect(tiles()).toEqual(['Arena b', 'Arena c']));
  });

  it('is not offered for one game, for games to come, or where the account allows one stream', async () => {
    const [g] = onNow(1) as [Game];
    const later = bearsGame('9', { startMs: Date.now() + 5 * h.MINUTE });
    setDay([g, later]);
    setStreams(later, [on('x')]);
    const view = await openReady();
    expect(button()).toBeNull();
    view.unmount();

    rpc.handlers['downloads.connectionLimits'] = () => [limit('src1', 1)];
    data.cache.clear();
    onNow(3);
    await openReady();
    await waitFor(() => expect(rpc.callsOf('downloads.connectionLimits').length).toBeGreaterThan(0));
    await waitFor(() => expect(button()).toBeNull());
  });

  it('gives back the wall it replaced', async () => {
    useMultiviewStore.setState({ tiles: [{ key: 'old', ref: { sourceId: 'src1', contentType: 'live', itemId: 'old' }, title: 'News' }] as never });
    onNow(2);
    await openReady();
    await openPicker();
    fireEvent.click(screen.getByTestId('sports-side-by-side-open'));
    await waitFor(() => expect(tiles()).toEqual(['Arena src1-1', 'Arena src1-2']));
    const said = h.lastToast();
    expect(said?.title).toBe('Your earlier Multi-view was replaced');
    said!.action!.onClick();
    expect(tiles()).toEqual(['News']);
  });
});

describe('which channel each game takes', () => {
  const game = (key: string, ...streams: StreamMatch[]): WallGame => ({ key, streams });
  const plan = (games: WallGame[], room: Record<string, number> = {}) => {
    const p = planWall(games, new Map(Object.entries(room)));
    return { taken: Object.fromEntries([...p.channels].map(([k, m]) => [k, m.channel.ref.itemId])), left: p.left, limits: p.limits };
  };

  it('is the best one, unless that leaves another game without', () => {
    const shared = on('s');
    expect(plan([game('a', on('1'), on('2')), game('b', on('3'))])).toEqual({ taken: { a: '1', b: '3' }, left: [], limits: [] });
    // Both would be on one channel: the one with a second choice takes it.
    expect(plan([game('a', shared, on('2')), game('b', shared)])).toEqual({ taken: { a: '2', b: 's' }, left: [], limits: [] });
    // Neither has another: the one picked first has it, and no account is to blame.
    expect(plan([game('a', shared), game('b', shared)])).toEqual({ taken: { a: 's' }, left: ['b'], limits: [] });
  });

  it('never goes past what an account allows', () => {
    const three = [game('a', on('1')), game('b', on('2')), game('c', on('3'))];
    expect(plan(three, { src1: 2 })).toEqual({ taken: { a: '1', b: '2' }, left: ['c'], limits: ['src1'] });
    expect(plan(three, { src1: 0 })).toEqual({ taken: {}, left: ['a', 'b', 'c'], limits: ['src1'] });
    // An account nobody knows a limit of has none.
    expect(plan(three, { other: 1 }).left).toEqual([]);
  });

  it('holds for any games, channels and limits', async () => {
    const fc = (await import('fast-check')).default;
    const source = fc.constantFrom('s1', 's2', 's3');
    const stream = fc.tuple(source, fc.integer({ min: 0, max: 6 })).map(([s, i]) => on(`${s}-${i}`, s));
    const games = fc.array(fc.array(stream, { maxLength: 6 }), { maxLength: MOST_GAMES }).map((lists) => lists.map((streams, i) => ({ key: `g${i}`, streams })));
    const room = fc.dictionary(source, fc.integer({ min: 0, max: 4 }));
    fc.assert(
      fc.property(games, room, (gs, r) => {
        const p = planWall(gs, new Map(Object.entries(r)));
        const taken = [...p.channels.values()];
        for (const [id, max] of Object.entries(r)) expect(taken.filter((m) => m.sourceId === id).length).toBeLessThanOrEqual(max);
        expect(new Set(taken.map((m) => m.channel.ref.itemId)).size).toBe(taken.length);
        for (const [key, m] of p.channels) expect(gs.find((g) => g.key === key)!.streams).toContain(m);
        expect(p.left).toEqual(gs.map((g) => g.key).filter((k) => !p.channels.has(k)));
      }),
      { numRuns: 200 },
    );
  });
});
