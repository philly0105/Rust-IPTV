/** Channels as lines: what each one says of its channel, what is cut where there is no room, and the keys. */
import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, EpgNowNext, ItemRef } from '@/api/types';

import { LONG_PRESS_MS } from '../hooks/useLongPress';
import { HOUR, MINUTE } from '../lib/epgTime';
import { writeLayout } from '../page/layout';
import { answers, group, handlers } from './core';
import { recorded, usePlayerStore } from './fakes';
import { installDomStubs, makeChannel, program, settings } from './harness';
import { channelAt, field, forgetLive, goTo, openLive } from './page';

vi.mock('@/api/transport', async () => (await import('./core')).transport);
vi.mock('@/api/events', async () => (await import('./core')).events);
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));

const NOW = Date.now();
const NOTHING: EpgNowNext = {};
const onNow = (title: string): EpgNowNext => ({ now: program(title, NOW - 10 * MINUTE, NOW + 50 * MINUTE) });
const later = (title: string): EpgNowNext => ({ next: program(title, NOW + 45 * MINUTE, NOW + 2 * HOUR) });

/** A source with `channels`, in the groups they say they are in; `guide[i]` is what is on the i-th. */
function source(channels: Channel[], guide: EpgNowNext[] = [], patch: Parameters<typeof settings>[0] = {}) {
  const groups = [...new Map(channels.map((c) => [c.categoryId!, c.categoryName!]))];
  answers(channels, groups.map(([id, name], i) => group(id, name, channels.filter((c) => c.categoryId === id).length, { position: i })), settings(patch));
  handlers['epg.nowNext'] = ({ refs }: { refs: ItemRef[] }) =>
    Object.fromEntries(refs.map((r) => [`${r.sourceId}|${r.contentType}|${r.itemId}`, guide[channels.findIndex((c) => c.ref.itemId === r.itemId)] ?? NOTHING]));
}
/** The list of the open group, once its channels are in. */
async function list(path = '/s/src1/live/g1') {
  openLive(path);
  const lines = await screen.findByTestId('channel-list');
  await screen.findByTestId('live-hero');
  await waitFor(() => expect(lines.querySelector('[data-testid="row-guide-pending"]')).toBeNull());
  return lines;
}
const line = (i: number) => channelAt(i)!;
const focused = () => (document.activeElement as HTMLElement).dataset['rowIndex'];

vi.setConfig({ testTimeout: 15_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 5000 });
});
beforeEach(() => {
  forgetLive();
  writeLayout('list');
  usePlayerStore.setState({ source: undefined, zapContext: undefined });
  recorded.playItem.length = 0;
});
afterEach(cleanup);

describe('what a line says', () => {
  it('names its channel as it is drawn, the place after the name, with what is on, and reads it so', async () => {
    source([{ ...makeChannel(0), name: 'US| ESPN HD' }], [onNow('SportsCenter')]);
    await list();
    const [name] = within(line(0)).getAllByTitle('US| ESPN HD');
    expect(within(name!).getByTestId('channel-name-tag').textContent).toBe('US');
    expect(within(line(0)).getByTestId('row-now-title').textContent).toBe('SportsCenter');
    // Ten minutes in, fifty to go.
    expect(within(line(0)).getByText('50m left')).toBeTruthy();
    expect(Math.round(parseFloat(within(line(0)).getByTestId('channel-progress').style.width))).toBe(17);
    expect(line(0).getAttribute('aria-label')).toBe('1, ESPN HD (US), now: SportsCenter');
  });

  it('leaves the place out where the settings do', async () => {
    source([{ ...makeChannel(0), name: 'US| ESPN HD' }], [], { stripCountryPrefix: true });
    await list();
    expect(screen.queryByTestId('channel-name-tag')).toBeNull();
    expect(line(0).getAttribute('aria-label')).toBe('1, ESPN HD');
  });

  it('says what comes next where nothing is on, and that the guide has nothing where that is so', async () => {
    source([makeChannel(0), makeChannel(1)], [later('NFL Football Pregame')]);
    const lines = await list();
    expect(within(line(0)).getByTestId('row-next').textContent).toMatch(/^Next at .+: NFL Football Pregame$/);
    expect(within(line(1)).getByTestId('row-no-guide').textContent).toBe('No guide data');
    // All of them are in the group over the list: none names it.
    expect(within(lines).queryByTestId('row-group')).toBeNull();
  });

  it('names its group where the list mixes several', async () => {
    source([makeChannel(0), { ...makeChannel(1), name: 'Channel One', categoryId: 'g2', categoryName: 'US| PRIME' }], [onNow('SportsCenter')]);
    openLive('/s/src1/live');
    await screen.findByTestId('live-hero');
    fireEvent.change(field(), { target: { value: 'channel' } });
    await screen.findByRole('heading', { name: 'Channels for "channel"' });
    await waitFor(() => expect(screen.getAllByTestId('row-group').map((g) => g.textContent)).toEqual(['News', 'PRIME (US)']));
    expect(line(1).getAttribute('aria-label')).toBe('2, Channel One, PRIME (US)');
  });

  it('has a heart for a favorite, but not in the list of the favorites', async () => {
    source([makeChannel(0), makeChannel(1)]);
    handlers['favorites.contains'] = () => [makeChannel(1).ref];
    handlers['favorites.list'] = () => [{ ref: makeChannel(1).ref, position: 0, addedAt: '', snapshot: { title: 'Channel 1', contentType: 'live' } }];
    handlers['catalog.items'] = ({ refs }: { refs: ItemRef[] }) => refs.map(() => ({ item: makeChannel(1) }));
    await list();
    await waitFor(() => expect(within(line(1)).getByTestId('row-favorite')).toBeTruthy());
    expect(within(line(0)).queryByTestId('row-favorite')).toBeNull();
    goTo('/s/src1/live/@favorites');
    await screen.findByRole('heading', { level: 2, name: 'Favorites' });
    await waitFor(() => expect(line(0).getAttribute('aria-label')).toBe('2, Channel 1, Favorite'));
    expect(screen.queryByTestId('row-favorite')).toBeNull();
  });

  it('cuts a title at its own end, whichever way it reads, and never what stands beside it', async () => {
    const title = 'مباراة كرة القدم بين الفريقين في نهائي الكأس';
    source([makeChannel(0), makeChannel(1)], [{ ...onNow(title), ...later('The film after the match') }, later(title)]);
    await list();
    // The box that cuts is the one that takes the title's direction, not a line around it.
    const on = within(line(0)).getByTestId('row-now-title');
    const next = within(within(line(1)).getByTestId('row-next')).getByText(title);
    for (const box of [on, next]) {
      expect(box.getAttribute('dir')).toBe('auto');
      expect(box.className.split(' ')).toContain('truncate');
      expect(box.closest('[title]')!.getAttribute('title')).toBe(title);
    }
    expect(on.parentElement!.textContent).toBe(title);
    expect(within(line(0)).getByText('50m left').className.split(' ')).toContain('tabular');
    expect(next.previousElementSibling!.textContent).toMatch(/^Next at /);
    expect(next.previousElementSibling!.className.split(' ')).toContain('shrink-0');
  });

  it('gives the numbers a column as wide as the longest the list holds', async () => {
    const width = () => screen.getByTestId('channel-list').style.getPropertyValue('--num-w');
    source([makeChannel(0), { ...makeChannel(1), number: 999 }]);
    await list();
    expect(width()).toBe('');
    cleanup();
    forgetLive();
    writeLayout('list');
    source([{ ...makeChannel(0), number: 57_012 }, makeChannel(1)]);
    await list();
    expect(width()).toBe(`${5 * 0.56}rem`);
    cleanup();
    forgetLive();
    writeLayout('list');
    // As many as the list has channels, before the high numbers are read: nothing moves on the way down.
    source(Array.from({ length: 1200 }, (_, i) => makeChannel(i)));
    await list();
    expect(width()).toBe(`${4 * 0.56}rem`);
  });
});

describe('under a finger', () => {
  const rest = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
  const touch = { pointerType: 'touch', isPrimary: true, clientX: 40, clientY: 50 };

  it('a line held opens its menu and plays nothing', async () => {
    source([makeChannel(0), makeChannel(1)]);
    await list();
    fireEvent.pointerDown(line(1), touch);
    await rest(LONG_PRESS_MS + 50);
    expect(screen.getByRole('menu', { name: 'Channel 1' })).toBeTruthy();
    // The finger that lets go is no press.
    fireEvent.pointerUp(line(1), touch);
    fireEvent.click(line(1));
    await rest(50);
    expect(recorded.playItem).toEqual([]);
  });

  it('a finger that scrolls, or a mouse button held, opens no menu', async () => {
    source([makeChannel(0)]);
    await list();
    fireEvent.pointerDown(line(0), touch);
    fireEvent.pointerMove(line(0), { ...touch, clientY: 80 });
    await rest(LONG_PRESS_MS + 50);
    fireEvent.pointerDown(line(0), { ...touch, pointerType: 'mouse' });
    await rest(LONG_PRESS_MS + 50);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('there is a button for the menu, which nothing has to be over', async () => {
    source([makeChannel(0)]);
    await list();
    const more = within(screen.getByTestId('channel-list')).getByRole('button', { name: 'More actions for Channel 0' });
    expect(more.className).toContain('[@media(hover:none)]:opacity-100');
    fireEvent.click(more);
    expect(await screen.findByRole('menu', { name: 'Channel 0' })).toBeTruthy();
  });
});

describe('a heading of the provider', () => {
  const HEADING = { ...makeChannel(1), name: '#### PRIME ᴿᴬᵂ ⁶⁰ᶠᵖˢ #####' };

  it('is no channel: a press does nothing, and the arrows pass over it', async () => {
    source([makeChannel(0), HEADING, makeChannel(2), makeChannel(3)]);
    await list();
    const heading = screen.getByTestId('row-separator');
    expect(heading.textContent).toBe('PRIME ᴿᴬᵂ ⁶⁰ᶠᵖˢ');
    expect(channelAt(1)).toBeNull();
    fireEvent.click(heading);
    expect(recorded.playItem).toEqual([]);
    line(0).focus();
    fireEvent.keyDown(line(0), { key: 'ArrowDown' });
    expect(focused()).toBe('2');
    fireEvent.keyDown(line(2), { key: 'ArrowUp' });
    expect(focused()).toBe('0');
  });

  it('is not where Tab comes into the list', async () => {
    source([{ ...HEADING, ref: makeChannel(0).ref }, makeChannel(1)]);
    await list();
    await waitFor(() => expect(line(1).tabIndex).toBe(0));
  });

  it('has nothing in its menu but to hide it', async () => {
    source([makeChannel(0), HEADING]);
    await list();
    fireEvent.contextMenu(screen.getByTestId('row-separator'), { clientX: 40, clientY: 40 });
    const [hide, ...more] = within(await screen.findByRole('menu')).getAllByRole('menuitem');
    expect(hide!.textContent).toMatch(/^Hide channel/);
    expect(more).toEqual([]);
  });
});

describe('the keys', () => {
  it('act on the line that has the focus, however it got there', async () => {
    source([makeChannel(0), makeChannel(1), makeChannel(2)]);
    await list();
    // A screen reader puts it there without a press the list hears of.
    line(2).focus();
    fireEvent.keyDown(line(2), { key: 'Enter' });
    await waitFor(() => expect(recorded.playItem.map((p) => (p as { title: string }).title)).toEqual(['Channel 2']));
  });
});
