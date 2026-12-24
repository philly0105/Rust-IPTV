/**
 * The set-up the tests of the page share: what its game and channel hooks, the player and the core answer.
 * Nothing here reaches ESPN or the core. Import it before anything of the page: its mocks hold for every
 * module loaded after it.
 */

import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';

import type { StreamMatch } from '../lib/match';
import type { Game, League } from '../lib/types';

const rpcMock = vi.hoisted(() => ({ current: null as null | { call: (cmd: string, args?: unknown) => Promise<unknown> } }));
vi.mock('@/api/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
// Multi-view's parental gate lets every channel up here; the gate has tests of its own.
vi.mock('@/features/multiview/parentalGate', () => ({ ensureUnlocked: async () => true, requestPin: async () => true }));

/** What the mocked hooks answer, and what the page asked them for. */
const data = vi.hoisted(() => ({
  days: {} as Record<string, unknown[]>,
  loading: false,
  error: null as unknown,
  failedLeagues: [] as string[],
  refetches: 0,
  live: [] as unknown[],
  streams: new Map<string, unknown[]>(),
  streamsLoading: false,
  streamsError: null as unknown,
  guideError: null as unknown,
  streamRetries: 0,
  dayCalls: [] as { day: string; leagues: string[] }[],
  liveCalls: [] as string[][],
  weekCalls: [] as string[][],
  streamCalls: [] as { keys: string[]; enabled: boolean }[],
  /** One stable answer per (day, leagues), as React Query's combine gives. */
  cache: new Map<string, unknown>(),
}));
vi.mock('../hooks/useGames', async () => {
  const { etDate } = await import('../lib/espn');
  return {
  useEtToday: () => etDate(Date.now()),
  useSportsDay: (day: string, leagues: readonly string[]) => {
    data.dayCalls.push({ day, leagues: [...leagues] });
    const id = `day|${day}|${leagues.join()}`;
    if (!data.cache.has(id)) {
      const games = ((data.days[day] ?? []) as { league: string }[]).filter((g) => leagues.includes(g.league));
      data.cache.set(id, { games, loading: data.loading, error: data.error, failedLeagues: data.failedLeagues, refetch: () => void data.refetches++ });
    }
    return data.cache.get(id);
  },
  useSportsDays: (days: readonly string[], leagues: readonly string[]) => {
    if (days.length > 0) data.weekCalls.push([...days]);
    const id = `days|${days.join()}|${leagues.join()}`;
    if (!data.cache.has(id)) {
      data.cache.set(id, { games: days.flatMap((d) => ((data.days[d] ?? []) as { league: string }[]).filter((g) => leagues.includes(g.league))), loading: false });
    }
    return data.cache.get(id);
  },
  useLiveGames: (leagues: readonly string[]) => {
    data.liveCalls.push([...leagues]);
    const id = `live|${leagues.join()}`;
    if (!data.cache.has(id)) data.cache.set(id, { games: (data.live as { league: string }[]).filter((g) => leagues.includes(g.league)), loading: false });
    return data.cache.get(id);
  },
  };
});
vi.mock('../hooks/useGameStreams', () => ({
  useGameStreams: (games: readonly { key: string }[], enabled = true) => {
    data.streamCalls.push({ keys: games.map((g) => g.key), enabled });
    const retry = () => void data.streamRetries++;
    return enabled
      ? { streams: data.streams, loading: data.streamsLoading, error: data.streamsError, guideError: data.guideError, retry }
      : { streams: new Map(), loading: false, error: null, guideError: null, retry };
  },
}));

/** Calls of useFollowedTeams: the page reads it a few times per render, and so does every game card. */
const followedReads = vi.hoisted(() => ({ n: 0 }));
vi.mock('../hooks/useFollowedTeams', async (importOriginal) => {
  const real = await importOriginal<typeof import('../hooks/useFollowedTeams')>();
  return {
    ...real,
    useFollowedTeams: () => {
      followedReads.n++;
      return real.useFollowedTeams();
    },
  };
});

/** The player: what it was asked to play, and its store. Like the real one, it says what plays (shell/playing.ts). */
const player = vi.hoisted(() => ({
  played: [] as { channel: unknown; kind: string; nowTitle?: string; displayName?: string }[],
  catchups: [] as { channel: unknown; kind: string; program: { start: string; end: string; title: string }; displayName?: string }[],
  fail: null as Error | null,
  /** A refused PIN: the call comes back and what played before still does. */
  refused: false,
  state: {} as { source?: { ref: unknown; isLive?: boolean; catchupProgramStart?: string }; zapContext?: unknown; isWindowFilled?: boolean },
  opened: 0,
}));
vi.mock('@/features/live/lib/playback', async () => {
  const { usePlaying } = await import('@/shell/playing');
  const start = (channel: { ref: unknown; name: string }, program?: { start: string; end: string; title: string }) => {
    player.state = { ...player.state, source: { ref: channel.ref, isLive: !program, ...(program ? { catchupProgramStart: program.start } : {}) } };
    const archive = program && { title: program.title, start: program.start, end: program.end };
    usePlaying.setState({ item: { ref: channel.ref as never, isLive: !program, title: channel.name, ...(archive ? { archive } : {}) } });
  };
  /** What could not be played is in the player all the same, which says so. */
  const fails = (channel: { ref: unknown; name: string }, live: boolean) => {
    usePlaying.setState({ item: { ref: channel.ref as never, isLive: live, title: channel.name, failed: true } });
    throw player.fail!;
  };
  return {
    playChannel: async (channel: { ref: unknown; name: string }, kind: string, nowTitle?: string, displayName?: string) => {
      if (player.fail) fails(channel, true);
      if (player.refused) return;
      player.played.push({ channel, kind, nowTitle, displayName });
      start(channel);
    },
    playCatchup: async (channel: { ref: unknown; name: string }, kind: string, program: { start: string; end: string; title: string }, _now?: number, displayName?: string) => {
      if (player.fail) fails(channel, false);
      if (player.refused) return;
      player.catchups.push({ channel, kind, program, displayName });
      start(channel, program);
    },
  };
});
const store = vi.hoisted(() => ({
  getState: () => ({ isWindowFilled: false, ...player.state, toggleWindowFill: () => void player.opened++ }),
  setState: (patch: object) => {
    player.state = { ...player.state, ...patch };
  },
}));
vi.mock('@/features/player/store', () => ({ usePlayerStore: store }));
vi.mock('@/features/player', () => ({ usePlayerStore: store }));

export const h = await import('./harness');
export const rpc = h.createRpcMock();
rpcMock.current = rpc;
const { SportsPage } = await import('../pages/SportsPage');
const { etDate, etDays } = await import('../lib/espn');
const { forgetFollowedTeamsForTests } = await import('../hooks/useFollowedTeams');
const { forgetPrefsForTests } = await import('../hooks/usePrefs');
const { forgetStartedForTests } = await import('../hooks/useStreamContext');
const { useMultiviewStore } = await import('@/features/multiview/store');
const { usePlaying } = await import('@/shell/playing');

export { data, followedReads, player, useMultiviewStore, usePlaying };

export const ALL: League[] = ['nfl', 'cfb', 'nba', 'mlb'];
export const today = () => etDate(Date.now());
/** The strip's days, a week either side of today: `days[7]` is today. */
export const strip = () => etDays(Date.now(), 7, 7);

export const ESPN = h.channel('1', 'US| ESPN HD');
export const EVENT = h.channel('2', 'NBA 05: Celtics vs Knicks', { categoryId: 'nba-events' });
export const MSG = h.channel('3', 'MSG');
export const ARCHIVED = h.channel('8', 'ESPN 2', { archive: { enabled: true, durationHours: 72 } });

const BEARS = h.team('CHI', 'Chicago Bears');
const PATRIOTS = h.team('NE', 'New England Patriots');
/** A second game, of other teams and another league: Patriots at Bears, to come, on now or over. */
export const bearsGame = (id: string, over: Partial<Game> = {}) => h.game(id, { league: 'nfl', home: BEARS, away: PATRIOTS, ...over });
export const bearsLive = (id: string, over: Partial<Game> = {}) => h.liveGame(id, { league: 'nfl', home: { ...BEARS, score: 10 }, away: { ...PATRIOTS, score: 17 }, ...over });
export const bearsFinal = (id: string, over: Partial<Game> = {}) => h.finalGame(id, { league: 'nfl', home: { ...BEARS, score: 20, winner: false }, away: { ...PATRIOTS, score: 27, winner: true }, ...over });

export function open(path = '/sports') {
  return h.renderAt(path, [
    {
      path: '/sports',
      // The shell's scroller, which the page takes back to its top.
      element: (
        <main id="main">
          <SportsPage />
        </main>
      ),
    },
  ]);
}

/** Renders and waits for the sources, so the channels are looked for. */
export async function openReady(path?: string) {
  const view = open(path);
  await waitFor(() => expect(data.streamCalls.at(-1)?.enabled).toBe(true));
  return view;
}

export function setDay(games: Game[], day = today()) {
  data.days[day] = games;
}

export function setStreams(game: Game, list: StreamMatch[]) {
  data.streams.set(game.key, list);
}

export function card(game: Game): HTMLElement {
  const el = screen.getAllByTestId('sports-game').find((c) => c.getAttribute('data-game') === game.key);
  if (!el) throw new Error(`no card for ${game.key}`);
  return el;
}

/** The card's one big button. */
export const press = (game: Game) => within(card(game)).getByTestId('sports-card');

/** The keys of the games `el` lists, in order. */
export const keysOf = (el: HTMLElement = document.body) => within(el).queryAllByTestId('sports-game').map((c) => c.getAttribute('data-game'));

export const hero = () => screen.getByTestId('sports-hero');

/** Opens the menu of a game's card and gives its entries' words. */
export async function menuOf(game: Game): Promise<HTMLElement[]> {
  fireEvent.click(within(card(game)).getByRole('button', { name: /^More for / }));
  return screen.findAllByRole('menuitem');
}

/** Opens "Where to watch" for a game, through its card's menu. */
export async function channelsOf(game: Game): Promise<HTMLElement> {
  const items = await menuOf(game);
  fireEvent.click(items.find((i) => i.textContent === 'Where to watch')!);
  return screen.findByTestId('sports-channels');
}

/**
 * A channel's name as drawn. ChannelName may draw a feed's quality words apart from the station
 * ("ESPN" + " HD") in a part screen readers skip, beside one copy of the name they read instead;
 * that copy has to say the same, once.
 */
export function drawnName(n: HTMLElement): string | null {
  const drawn = n.querySelector('[aria-hidden]');
  if (!drawn) return n.textContent;
  expect(n.querySelector('.sr-only')?.textContent).toBe(drawn.textContent);
  return drawn.textContent;
}

/** Types into the page's own search field. */
export function search(text: string) {
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search teams' }), { target: { value: text } });
}

/** Registers the clean start of every test in the file that calls it. */
export function usePageSetup(): void {
  beforeAll(h.installDomStubs);
  beforeEach(() => {
    rpc.reset();
    h.resetShared();
    data.days = {};
    data.loading = false;
    data.error = null;
    data.failedLeagues = [];
    data.refetches = 0;
    data.live = [];
    data.streams = new Map();
    data.streamsLoading = false;
    data.streamsError = null;
    data.guideError = null;
    data.streamRetries = 0;
    data.dayCalls.length = 0;
    data.liveCalls.length = 0;
    data.weekCalls.length = 0;
    data.streamCalls.length = 0;
    data.cache.clear();
    player.played.length = 0;
    player.catchups.length = 0;
    player.fail = null;
    player.refused = false;
    player.state = {};
    player.opened = 0;
    for (const key of Object.keys(localStorage)) if (key.startsWith('tsrust.sports')) localStorage.removeItem(key);
    forgetFollowedTeamsForTests();
    forgetPrefsForTests();
    forgetStartedForTests();
    usePlaying.setState({ item: null, movable: false, inHero: false });
    useMultiviewStore.setState({ tiles: [] });
    rpc.handlers['sources.list'] = () => h.SOURCES;
    rpc.handlers['settings.get'] = () => ({ stripCountryPrefix: true });
    rpc.handlers['recordings.capabilities'] = () => ({ supported: true });
    rpc.handlers['reminders.list'] = () => [];
    rpc.handlers['recordings.list'] = () => [];
    rpc.handlers['recordings.rules'] = () => [];
    rpc.handlers['downloads.connectionLimits'] = () => [];
  });
  afterEach(() => {
    cleanup();
  });
}
