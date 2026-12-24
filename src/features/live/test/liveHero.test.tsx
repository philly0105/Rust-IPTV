/**
 * The channel at the top of Live TV: which one it is, what it says, and what can be done with it. It
 * plays nothing by itself, and changes only when another channel is played.
 */
import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, EpgNowNext, ItemRef } from '@/api/types';
import { CATCHUP_RESUME_KEY } from '@/features/player/catchupResume';
import { usePlaying } from '@/shell/playing';

import { HOUR, MINUTE } from '../lib/epgTime';
import { WORDS_AT_ONCE } from '../page/LiveHero';
import { RpcError, answers, asked, group, handlers, hold, serve } from './core';
import { recorded, usePlayerStore } from './fakes';
import { installDomStubs, makeChannel, program, settings } from './harness';
import { address, channelAt, forgetLive, goTo, openLive } from './page';

vi.mock('@/api/transport', async () => (await import('./core')).transport);
vi.mock('@/api/events', async () => (await import('./core')).events);
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));

const { applyStatus } = await import('@/features/parental/status');

const CHANNELS: Channel[] = Array.from({ length: 10 }, (_, i) => makeChannel(i));
const NOW = Date.now();
/** What the guide has: a programme on now and one after it, for the channels named. */
const guide = (shows: Record<string, EpgNowNext>) => (handlers['epg.nowNext'] = ({ refs }: { refs: ItemRef[] }) => Object.fromEntries(refs.flatMap((r) => (shows[r.itemId] ? [[`${r.sourceId}|${r.contentType}|${r.itemId}`, shows[r.itemId]]] : []))));
const show = (title: string, next = `After ${title}`): EpgNowNext => ({ now: program(title, NOW - 10 * MINUTE, NOW + 50 * MINUTE), next: program(next, NOW + 50 * MINUTE, NOW + 2 * HOUR) });
const watched = (i: number) => ({ ref: makeChannel(i).ref, viewedAt: '', snapshot: { title: `Channel ${i}`, contentType: 'live' } });
const favored = (i: number, position: number) => ({ ref: makeChannel(i).ref, position, addedAt: '', snapshot: { title: `Channel ${i}`, contentType: 'live' } });

const hero = () => screen.findByTestId('live-hero');
const title = async () => within(await hero()).getByRole('heading', { level: 2 }).textContent;
const press = async (id: string) => fireEvent.click(within(await hero()).getByTestId(`live-hero-${id}`));
const playing = (channel: Channel) =>
  act(() => usePlayerStore.setState({ source: { url: '', kind: 'hls', title: channel.name, ref: channel.ref, isLive: true, isRadio: channel.isRadio } }));

vi.setConfig({ testTimeout: 15_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 5000 });
});
beforeEach(() => {
  forgetLive();
  answers(CHANNELS, [group('g1', 'News', 10)], settings());
  handlers['catalog.items'] = ({ refs }: { refs: ItemRef[] }) => refs.map((r) => ({ item: CHANNELS.find((c) => c.ref.itemId === r.itemId) ?? null }));
  usePlayerStore.setState({ source: undefined, zapContext: undefined });
  recorded.playItem.length = 0;
  recorded.playSource.length = 0;
});
afterEach(cleanup);

describe('which channel it is', () => {
  it('is the one watched last on this source, billed by what is on it; nothing starts by itself', async () => {
    guide({ c7: show('Midday Report') });
    handlers['recent.list'] = () => [{ ...watched(1), ref: { sourceId: 'src1', contentType: 'movie', itemId: 'm1' } }, watched(7)];
    openLive();
    expect(await title()).toBe('Midday Report');
    expect(asked<{ sourceId: string }>('recent.list')[0]!.sourceId).toBe('src1');
    const top = await hero();
    expect(top.textContent).toContain('Channel 7');
    expect(top.textContent).toContain('50m left');
    expect(within(top).getByTestId('live-hero-next').textContent).toContain('After Midday Report');
    expect(recorded.playItem).toEqual([]);
    await press('watch');
    await waitFor(() => expect(recorded.playItem).toEqual([expect.objectContaining({ ref: makeChannel(7).ref, title: 'Channel 7', subtitle: 'Midday Report', isLive: true })]));
  });

  it('without one is the first favorite, and without favorites the first channel with something on', async () => {
    guide({ c2: show('Early Film'), c5: show('Quiz') });
    handlers['favorites.list'] = () => [favored(9, 1), favored(5, 0)];
    openLive();
    expect(await title()).toBe('Quiz');
    cleanup();
    forgetLive();
    handlers['favorites.list'] = () => [];
    openLive();
    expect(await title()).toBe('Early Film');
    cleanup();
    forgetLive();
    // Nothing on anywhere: the first channel, under its own name.
    guide({});
    openLive();
    expect(await title()).toBe('Channel 0');
  });

  it('is not one the provider uses as a heading, and does without when there is no channel', async () => {
    handlers['catalog.channels'] = () => ({ items: [{ ...makeChannel(0), name: '#### SPORT ####' }, makeChannel(1)], total: 2, offset: 0, limit: 24 });
    openLive();
    expect(await title()).toBe('Channel 1');
    cleanup();
    forgetLive();
    handlers['catalog.categories'] = () => [];
    openLive();
    await screen.findByText('No channels in this source');
    await waitFor(() => expect(screen.queryByTestId('live-hero-skeleton')).toBeNull());
    expect(screen.queryByTestId('live-hero')).toBeNull();
  });

  it('stays while the list is used, and changes to the channel that is played', async () => {
    guide({ c7: show('Midday Report'), c3: show('Quiz') });
    handlers['recent.list'] = () => [watched(7)];
    openLive();
    expect(await title()).toBe('Midday Report');
    const row = await waitFor(() => channelAt(3)!);
    fireEvent.pointerEnter(row, { pointerType: 'mouse' });
    row.focus();
    fireEvent.keyDown(row, { key: 'ArrowRight' });
    expect(await title()).toBe('Midday Report');
    // What was watched last is another channel now; the top is still about the one it chose.
    fireEvent.click(row);
    await waitFor(async () => expect(await title()).toBe('Quiz'));
    act(() => usePlayerStore.getState().stop());
    expect(await title()).toBe('Quiz');
  });

  it('goes once Hide mode closes over it, watched last or on until then, and its list of programmes with it', async () => {
    const hide = { enabled: true, mode: 'hide' as const, autoAdult: true, unlockMinutes: 15, failedAttempts: 0 };
    const row = handlers['catalog.item']!;
    const status = (unlocked: boolean) => {
      handlers['parental.status'] = () => ({ ...hide, unlocked });
      handlers['recent.list'] = () => (unlocked ? [watched(7), watched(3)] : [watched(3)]);
      handlers['catalog.channels'] = serve(unlocked ? CHANNELS : CHANNELS.filter((c) => c.ref.itemId !== 'c7'));
      handlers['catalog.item'] = (args: { ref: ItemRef }) => {
        if (!unlocked && args.ref.itemId === 'c7') throw new RpcError('locked', { parentalLocked: true });
        return row(args as never);
      };
    };
    guide({ c7: show('Midnight Show'), c3: show('Quiz') });
    status(true);
    openLive();
    expect(await title()).toBe('Midnight Show');
    fireEvent.click(within(await hero()).getByTestId('live-hero-next'));
    await screen.findByRole('dialog', { name: 'Programmes on Channel 7' });
    status(false);
    act(() => applyStatus({ ...hide, unlocked: false }));
    await waitFor(async () => expect(await title()).toBe('Quiz'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.textContent).not.toMatch(/Midnight Show|Channel 7/);

    // It played: the lock stops it, and the top does not keep it either.
    status(true);
    act(() => applyStatus({ ...hide, unlocked: true }));
    playing(makeChannel(7));
    await waitFor(async () => expect(await title()).toBe('Midnight Show'));
    status(false);
    act(() => {
      usePlayerStore.getState().stop();
      applyStatus({ ...hide, unlocked: false });
    });
    await waitFor(async () => expect(await title()).toBe('Quiz'));
    expect(document.body.textContent).not.toMatch(/Midnight Show|Channel 7/);
  });
});

describe('what it says and does', () => {
  it('keeps the shapes of its words until what is on is known, and puts the words in their place at once', async () => {
    guide({ c7: show('Midday Report'), c3: show('Quiz') });
    handlers['recent.list'] = () => [watched(7)];
    const answer = hold('epg.nowNext');
    openLive();
    expect(await screen.findByTestId('live-hero-skeleton')).toBeTruthy();
    // The list under it does not wait: its channels are there, and do not say that the guide has nothing.
    await waitFor(() => expect(channelAt(0)).toBeTruthy());
    expect(screen.queryByTestId('live-hero')).toBeNull();
    expect(screen.queryByTestId('row-no-guide')).toBeNull();
    expect(screen.getAllByTestId('row-guide-pending').length).toBeGreaterThan(0);
    answer();
    expect(await title()).toBe('Midday Report');
    expect((await hero()).className).toContain(WORDS_AT_ONCE);
    await waitFor(() => expect(screen.queryByTestId('row-guide-pending')).toBeNull());
    // Another channel's words come in as they do on every page.
    fireEvent.click(channelAt(3)!);
    await waitFor(async () => expect(await title()).toBe('Quiz'));
    expect((await hero()).className).not.toContain(WORDS_AT_ONCE);
  });

  it('between two programmes names the channel, and says what comes next; the line opens its programmes', async () => {
    guide({ c7: { next: program('Pregame', NOW + 45 * MINUTE, NOW + 2 * HOUR) } });
    handlers['recent.list'] = () => [watched(7)];
    // Named as the lists do it, the place after the name.
    const named = { ...makeChannel(7), name: 'US| ESPN HD' };
    handlers['catalog.items'] = () => [{ item: named }];
    handlers['catalog.item'] = () => named;
    openLive();
    expect(await title()).toBe('ESPN HD (US)');
    const next = within(await hero()).getByTestId('live-hero-next');
    expect(next.textContent).toMatch(/^Next at .+: Pregame$/);
    // Too long for its line, the title loses its own end, whichever way it reads; the time stays whole.
    expect(within(next).getByText('Pregame').getAttribute('dir')).toBe('auto');
    expect(within(next).getByText('Pregame').className.split(' ')).toContain('truncate');
    expect((await hero()).textContent).not.toMatch(/ left/);
    handlers['epg.programs'] = () => [program('Pregame', NOW + 45 * MINUTE, NOW + 2 * HOUR)];
    fireEvent.click(next);
    expect(await within(await screen.findByRole('dialog', { name: 'Programmes on ESPN HD (US)' })).findByText('Pregame')).toBeTruthy();
  });

  it('starts the programme over from the archive, where the channel has one', async () => {
    guide({ c1: show('Quiz'), c7: show('Midday Report') });
    handlers['xtream.catchupUrl'] = () => ({ url: 'http://arc/x.ts', kind: 'direct' });
    handlers['recent.list'] = () => [watched(1)];
    openLive();
    await title();
    await press('restart');
    await waitFor(() => expect(recorded.playSource).toEqual([expect.objectContaining({ subtitle: 'Quiz', isLive: false })]));
    // The catch-up that plays is what it is about now, with the way back to the channel.
    await waitFor(async () => expect((await hero()).textContent).toContain('Catch-up'));
    expect(await title()).toBe('Quiz');
    expect(screen.getByTestId('live-hero-watch').textContent).toBe('Back to live');
    cleanup();
    forgetLive();
    usePlayerStore.setState({ source: undefined });
    handlers['recent.list'] = () => [watched(7)];
    openLive();
    await title();
    expect(screen.queryByTestId('live-hero-restart')).toBeNull();
  });

  it('starts over the programme it plays from an archive that has no end of its own, not what is on now', async () => {
    guide({ c1: show('Quiz') });
    handlers['xtream.catchupUrl'] = () => ({ url: 'http://arc/x.ts', kind: 'direct' });
    const start = new Date(NOW - 5 * HOUR).toISOString();
    const channel = makeChannel(1);
    act(() => usePlayerStore.setState({ source: { url: '', kind: 'hls', title: channel.name, subtitle: 'Morning Show', ref: channel.ref, isLive: false, isRadio: false, catchupProgramStart: start, catchupProgramSeconds: 3600 } }));
    openLive();
    await waitFor(async () => expect(await title()).toBe('Morning Show'));
    await press('restart');
    await waitFor(() => expect(recorded.playSource).toEqual([expect.objectContaining({ subtitle: 'Morning Show', catchupProgramStart: start })]));
  });

  it('offers a catch-up left half-way, at its place, after a restart of the app', async () => {
    const channel = makeChannel(1);
    const left = program('Yesterday News', NOW - 24 * HOUR, NOW - 23 * HOUR);
    localStorage.setItem(CATCHUP_RESUME_KEY, JSON.stringify({ ref: channel.ref, program: left, positionSeconds: 1800 }));
    handlers['recent.list'] = () => [watched(1)];
    handlers['xtream.catchupUrl'] = () => ({ url: 'http://fresh.example/archive', kind: 'direct' });
    openLive();
    expect(within(await hero()).getByTestId('live-hero-resume').textContent).toBe('Yesterday News · 30 min in');
    await press('resume');
    await waitFor(() =>
      expect(recorded.playSource.at(-1)).toMatchObject({ url: 'http://fresh.example/archive', isLive: false, catchupProgramStart: left.start, resumeSeconds: 1800 }),
    );
    expect(asked('xtream.catchupUrl')).toHaveLength(1);
  });

  it('is a favorite with one press, says so, and has the channel\'s menu', async () => {
    let favorites: ItemRef[] = [];
    handlers['favorites.contains'] = () => favorites;
    handlers['favorites.toggle'] = ({ ref }: { ref: ItemRef }) => {
      favorites = [ref];
      return { isFavorite: true };
    };
    handlers['recent.list'] = () => [watched(7)];
    openLive();
    await title();
    const heart = screen.getByTestId('live-hero-favorite');
    expect(heart.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(heart);
    expect(heart.getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(asked<{ ref: ItemRef }>('favorites.toggle').map((a) => a.ref)).toEqual([makeChannel(7).ref]));
    fireEvent.click(within(await hero()).getByRole('button', { name: 'More actions for Channel 7' }));
    expect(await screen.findByRole('menu', { name: 'Channel 7' })).toBeTruthy();
  });

  it('leads to the scores and the multi-view', async () => {
    openLive();
    await title();
    expect(screen.getByRole('link', { name: 'Games and scores' }).getAttribute('href')).toBe('/sports');
    fireEvent.click(screen.getByRole('link', { name: 'Multi-view' }));
    expect(address()).toBe('/multiview');
  });

  it('says what the list says about a channel under an offset of the guide', async () => {
    // As the core answers: the programme that is on at `now - offset`, at the guide's own times.
    const shows = [program('Earlier show', NOW - 3 * HOUR, NOW - HOUR), program('Current show', NOW - HOUR, NOW + HOUR)];
    handlers['settings.get'] = () => settings({ epgOffsetMinutes: 120 });
    handlers['epg.nowNext'] = ({ refs, offsetMinutes = 0 }: { refs: ItemRef[]; offsetMinutes?: number }) => {
      const at = NOW - offsetMinutes * MINUTE;
      const on = shows.find((p) => Date.parse(p.start) <= at && at < Date.parse(p.end));
      return Object.fromEntries(refs.map((r) => [`${r.sourceId}|${r.contentType}|${r.itemId}`, { now: on }]));
    };
    openLive();
    expect(await title()).toBe('Earlier show');
    expect((await hero()).textContent).toContain('1h left');
    const row = await waitFor(() => channelAt(0)!);
    await waitFor(() => expect(row.getAttribute('aria-label')).toContain('now: Earlier show'));
    expect(row.textContent).toContain('1h left');
  });
});

describe('a locked channel', () => {
  it('says that it is locked instead of what is on it', async () => {
    guide({ c7: show('Late Show') });
    handlers['recent.list'] = () => [watched(7)];
    handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    handlers['parental.locks'] = () => [{ sourceId: 'src1', contentType: 'live', kind: 'item', targetId: 'c7' }];
    openLive();
    expect(await title()).toBe('Channel 7');
    expect((await hero()).textContent).toContain('Locked. Enter the PIN to see what is on.');
    expect(screen.queryByText('Late Show')).toBeNull();
  });
});

describe('while a channel plays', () => {
  it('is that one, wherever it was started from', async () => {
    guide({ c2: show('Early Film'), c4: show('Quiz') });
    openLive();
    expect(await title()).toBe('Early Film');
    playing(makeChannel(4));
    await waitFor(async () => expect(await title()).toBe('Quiz'));
  });

  it('its button gives it the whole window and starts no second stream', async () => {
    guide({ c4: show('Quiz') });
    openLive();
    playing(makeChannel(4));
    await waitFor(async () => expect(await title()).toBe('Quiz'));
    expect(within(await hero()).getByTestId('live-hero-watch').textContent).toBe('Watch live');
    // The player says so (features/player/playing.ts).
    act(() => usePlaying.setState({ item: { ref: makeChannel(4).ref, isLive: true, title: 'Channel 4' } }));
    expect(within(await hero()).getByTestId('live-hero-watch').textContent).toBe('Full window');
    const toggleWindowFill = vi.fn();
    usePlayerStore.setState({ isWindowFilled: false, toggleWindowFill } as never);
    await press('watch');
    await waitFor(() => expect(toggleWindowFill).toHaveBeenCalledTimes(1));
    expect(recorded.playItem).toEqual([]);
    act(() => usePlaying.setState({ item: null }));
  });

  it('the page of another source has its own channel at the top at once, which plays as that source does', async () => {
    guide({ c2: show('Early Film') });
    handlers['sources.get'] = ({ id }: { id: string }) => ({ id, kind: id === 'src2' ? 'm3u' : 'xtream', name: id, channelCount: 10, movieCount: 0, seriesCount: 0, epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } });
    const second = Array.from({ length: 10 }, (_, i) => ({ ...makeChannel(i, 'src2'), name: `Second ${i}`, url: `https://cdn.example.com/${i}.m3u8` }));
    const [first, other] = [serve(CHANNELS), serve(second)] as ((args: never) => unknown)[];
    handlers['catalog.channels'] = (a: { sourceId: string }) => (a.sourceId === 'src2' ? other! : first!)(a as never);
    handlers['catalog.item'] = ({ ref }: { ref: ItemRef }) => [...CHANNELS, ...second].find((c) => c.ref.sourceId === ref.sourceId && c.ref.itemId === ref.itemId) ?? null;
    openLive();
    expect(await title()).toBe('Early Film');
    guide({});
    goTo('/s/src2/live');
    // In the same drawing: no channel of the source before is left for Watch live to play as this one's.
    expect(screen.queryByText('Early Film')).toBeNull();
    expect(await title()).toBe('Second 0');
    await press('watch');
    await waitFor(() => expect(recorded.playItem).toEqual([expect.objectContaining({ ref: second[0]!.ref, sourceKind: 'm3u' })]));
  });

  it('of another source, or a film, leaves the top as it is', async () => {
    guide({ c2: show('Early Film') });
    openLive();
    expect(await title()).toBe('Early Film');
    playing({ ...makeChannel(4), ref: { sourceId: 'src2', contentType: 'live', itemId: 'c4' } });
    expect(await title()).toBe('Early Film');
    act(() => usePlayerStore.setState({ source: { url: '', kind: 'direct', title: 'Film', ref: { sourceId: 'src1', contentType: 'movie', itemId: 'm1' }, isLive: false, isRadio: false } }));
    expect(await title()).toBe('Early Film');
  });
});

describe('on the page of the stations', () => {
  it('names the station, and plays it', async () => {
    const station = { ...makeChannel(3), name: 'Classic FM', isRadio: true, ref: { sourceId: 'src1', contentType: 'radio' as const, itemId: 'c3' } };
    handlers['catalog.channels'] = () => ({ items: [station], total: 1, offset: 0, limit: 24 });
    handlers['catalog.item'] = () => station;
    openLive('/s/src1/radio');
    expect(await title()).toBe('Classic FM');
    expect(screen.getByTestId('live-hero-watch').textContent).toBe('Play');
    // Games and the multi-view are television.
    expect(screen.queryByRole('link', { name: 'Multi-view' })).toBeNull();
    await press('watch');
    await waitFor(() => expect(recorded.playItem).toEqual([expect.objectContaining({ title: 'Classic FM', isRadio: true })]));
  });
});
