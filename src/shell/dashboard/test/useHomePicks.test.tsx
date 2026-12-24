import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { itemKey, type ItemRef } from '@/api/types';

import { rpcMock } from '../../test/harness';
import { asked, favorite, film, half, live, mockHome, movie, PARENTAL_OFF, saved, seen, show, series } from './fixtures';

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
}));

const { queryClient } = await import('@/api/query');
const { CHECK_BATCH } = await import('@/features/parental/gate');
const { applyStatus } = await import('@/features/parental/status');
const { forgetHomePicks, useHomePicks } = await import('../useHomePicks');

type From = Parameters<typeof useHomePicks>[0];

const NOTHING: From = { playing: null, half: [], offerHalf: true, favorites: [], saved: [], recent: [], arrivals: [], channels: [], airing: new Map(), sources: new Set(['s1']) };
const lists: From = { ...NOTHING, half: [half(movie('h1'), 'Half')], saved: [saved(movie('s1'), 'Saved')], arrivals: [film(movie('n1'), 'New')] };
const key = (id: string) => itemKey(movie(id));

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
const visit = (from: From, on = true) => renderHook((p: { from: From; on: boolean }) => useHomePicks(p.from, p.on), { wrapper, initialProps: { from, on } });
type Visit = ReturnType<typeof visit>;
const names = (v: Visit) => v.result.current.picks.map((p) => p.name);
/** The status has answered, so what is offered is on show. */
const settled = (v: Visit) => waitFor(() => expect(v.result.current.pending).toBe(false));

beforeEach(() => {
  queryClient.clear();
  forgetHomePicks();
  mockHome();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('which one fills the window', () => {
  it('the first, until they choose another; the rows leave out the first either way', async () => {
    const v = visit(lists);
    await settled(v);
    expect(names(v)).toEqual(['Half', 'Saved', 'New']);
    expect(v.result.current).toMatchObject({ chosen: key('h1'), lead: key('h1') });
    act(() => v.result.current.choose(key('n1')));
    expect(v.result.current).toMatchObject({ chosen: key('n1'), lead: key('h1') });
  });

  it('what starts to play, until they choose another; not again while it plays on', async () => {
    const v = visit(lists);
    await settled(v);
    const playing = { ref: movie('s1'), isLive: false, title: 'Saved' };
    v.rerender({ from: { ...lists, playing }, on: true });
    expect(names(v)).toEqual(['Saved', 'Half', 'New']);
    expect(v.result.current.chosen).toBe(key('s1'));
    act(() => v.result.current.choose(key('h1')));
    v.rerender({ from: { ...lists, playing: { ...playing } }, on: true });
    expect(v.result.current.chosen).toBe(key('h1'));
    v.rerender({ from: lists, on: true });
    expect(v.result.current.chosen).toBe(key('h1'));
  });

  it('nothing while it is switched off, and nothing is asked for it', async () => {
    const v = visit({ ...lists, half: undefined }, false);
    await act(() => Promise.resolve());
    expect(v.result.current).toMatchObject({ picks: [], chosen: null, lead: null, loading: false, leadPending: false });
    expect(asked('parental.check')).toEqual([]);
  });
});

describe('coming back to Home', () => {
  it('finds the same picture and the same stills in their places', async () => {
    const first = visit(lists);
    await settled(first);
    act(() => first.result.current.choose(key('n1')));
    first.unmount();
    // Something else was left half-watched meanwhile.
    const second = visit({ ...lists, half: [half(movie('h2'), 'Another'), ...lists.half!] });
    await settled(second);
    expect(names(second)).toEqual(['Half', 'Saved', 'New', 'Another']);
    expect(second.result.current).toMatchObject({ chosen: key('n1'), lead: key('n1') });
  });

  it('chooses anew after a quarter of an hour away, however long the visit before was', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = visit(lists);
    await settled(first);
    act(() => first.result.current.choose(key('n1')));
    vi.setSystemTime(Date.now() + 60 * 60_000);
    first.unmount();
    vi.setSystemTime(Date.now() + 14 * 60_000);
    const soon = visit(lists);
    await settled(soon);
    expect(soon.result.current.chosen).toBe(key('n1'));
    soon.unmount();
    vi.setSystemTime(Date.now() + 16 * 60_000);
    const late = visit(lists);
    await settled(late);
    expect(late.result.current.chosen).toBe(key('h1'));
  });

  it('a visit that never got to show anything does not count', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = visit(lists);
    await settled(first);
    act(() => first.result.current.choose(key('n1')));
    first.unmount();
    vi.setSystemTime(Date.now() + 16 * 60_000);
    visit({ ...lists, half: undefined }).unmount();
    const next = visit(lists);
    await settled(next);
    expect(next.result.current.chosen).toBe(key('h1'));
  });

  it('shows what started to play meanwhile', async () => {
    visit(lists).unmount();
    const v = visit({ ...lists, playing: { ref: live('c1'), isLive: true, title: 'News 24' } });
    await settled(v);
    expect(v.result.current.chosen).toBe(itemKey(live('c1')));
  });

  it('remembers nothing from before Hide mode began to hide', async () => {
    const hiding = { ...PARENTAL_OFF, enabled: true, mode: 'hide' as const };
    mockHome({ parental: { ...hiding, unlocked: true } });
    const first = visit(lists);
    await settled(first);
    act(() => first.result.current.choose(key('n1')));
    first.unmount();
    act(() => applyStatus({ ...hiding, unlocked: false }));
    const second = visit({ ...lists, arrivals: [] });
    await settled(second);
    expect(names(second)).toEqual(['Half', 'Saved']);
  });
});

describe('what asks for the PIN', () => {
  const ask = { enabled: true, mode: 'ask' as const };

  it('is not offered before it is known to be open, nor when that cannot be told', async () => {
    mockHome({ parental: ask });
    let answer: (v: ItemRef[]) => void = () => undefined;
    rpcMock.handlers['parental.check'] = () => new Promise<ItemRef[]>((r) => (answer = r));
    const v = visit(lists);
    await waitFor(() => expect(asked('parental.check')).toHaveLength(1));
    expect(v.result.current).toMatchObject({ picks: [], loading: true, leadPending: true });
    await act(async () => answer([movie('h1')]));
    await waitFor(() => expect(names(v)).toEqual(['Saved', 'New']));
    v.unmount();

    queryClient.clear();
    forgetHomePicks();
    rpcMock.handlers['parental.check'] = () => {
      throw new Error('broken');
    };
    const failed = visit(lists);
    await settled(failed);
    expect(failed.result.current).toMatchObject({ picks: [], loading: false, leadPending: false });
  });

  it('is asked for once, in one call for all that may be offered, and within what one call may ask', async () => {
    mockHome({ parental: ask });
    const n = <T,>(make: (id: string) => T): T[] => Array.from({ length: 24 }, (_, i) => make(String(i)));
    const full: From = {
      ...NOTHING,
      playing: { ref: live('p'), isLive: true, title: 'Playing' },
      half: n((i) => half(movie(`h${i}`), i)),
      favorites: n((i) => favorite(live(`f${i}`), i)),
      saved: n((i) => saved(movie(`s${i}`), i)),
      recent: n((i) => seen(live(`r${i}`), i)),
      arrivals: [...n((i) => film(movie(`n${i}`), i)).slice(0, 12), ...n((i) => show(series(`n${i}`), i)).slice(0, 12)],
    };
    const v = visit(full);
    await settled(v);
    expect(asked('parental.check')).toHaveLength(1);
    const { items } = asked('parental.check')[0] as { items: { ref: ItemRef }[] };
    expect(items).toHaveLength(1 + 5 * 24);
    // The first channels of the source and what was on show come on top.
    expect(items.length + 24 + 6).toBeLessThan(CHECK_BATCH);
  });

  it('what is known stays known while a longer list is asked about', async () => {
    mockHome({ parental: ask });
    const v = visit({ ...lists, arrivals: undefined });
    await waitFor(() => expect(names(v)).toEqual(['Half', 'Saved']));
    rpcMock.handlers['parental.check'] = () => new Promise(() => undefined);
    v.rerender({ from: lists, on: true });
    await waitFor(() => expect(asked('parental.check')).toHaveLength(2));
    expect(names(v)).toEqual(['Half', 'Saved']);
    expect(v.result.current).toMatchObject({ pending: true, loading: false, lead: key('h1') });
  });

  it('after a lock that takes everything away for a moment the rows still leave out the same one', async () => {
    mockHome({ parental: { ...ask, unlocked: true } });
    const v = visit(lists);
    await settled(v);
    let answer: (v: ItemRef[]) => void = () => undefined;
    rpcMock.handlers['parental.check'] = () => new Promise<ItemRef[]>((r) => (answer = r));
    act(() => applyStatus({ ...PARENTAL_OFF, ...ask, unlocked: false }));
    await waitFor(() => expect(asked('parental.check')).toHaveLength(1));
    expect(v.result.current).toMatchObject({ picks: [], loading: true, lead: key('h1'), leadPending: false });
    await act(async () => answer([]));
    await waitFor(() => expect(v.result.current.loading).toBe(false));
    expect(v.result.current).toMatchObject({ chosen: key('h1'), lead: key('h1') });
    // Known to ask for it now: it is a card of its row again.
    rpcMock.handlers['parental.check'] = () => [movie('h1')];
    await act(() => queryClient.invalidateQueries({ queryKey: ['parental.check'] }));
    await waitFor(() => expect(v.result.current.lead).toBeNull());
    expect(names(v)).toEqual(['Saved', 'New']);
  });
});

describe('what the first row waits for', () => {
  it('only what may be one of its own: not My List, the channels or what is new', async () => {
    const waits = async (over: Partial<From>) => {
      const v = visit({ ...NOTHING, ...over });
      await act(() => new Promise((r) => setTimeout(r)));
      const { loading, leadPending } = v.result.current;
      v.unmount();
      forgetHomePicks();
      return { loading, leadPending };
    };
    expect(await waits({ half: undefined })).toEqual({ loading: true, leadPending: true });
    expect(await waits({ favorites: undefined })).toEqual({ loading: true, leadPending: true });
    // Which of the favorites has something on.
    expect(await waits({ favorites: [favorite(live('c1'), 'One')], airing: undefined })).toEqual({ loading: true, leadPending: true });
    expect(await waits({ saved: undefined })).toEqual({ loading: true, leadPending: false });
    expect(await waits({ arrivals: undefined })).toEqual({ loading: true, leadPending: false });
    expect(await waits({ recent: [seen(live('c1'), 'One')], airing: undefined })).toEqual({ loading: true, leadPending: false });
    expect(await waits({})).toEqual({ loading: false, leadPending: false });
  });
});
