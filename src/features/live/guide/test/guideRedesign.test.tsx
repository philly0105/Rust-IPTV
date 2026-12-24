/**
 * The guide page: genre buckets from XMLTV categories and their filter (CB-GUIDE-GENRE), the playing
 * channel's row marked and the guide opening at it (LG-01), the now tag in the ruler (LG-18), and no
 * guide for a source without live channels (LG-11). Channel numbers move the cursor (LG-01), slot
 * labels stick past the channel column, and the row menu is Live's. What is chosen in the grid and the top of the page have a file of their own (guideTop).
 */
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, EpgProgram, Page, PageQuery } from '@/api/types';
import { useToastStore } from '@/ui';

import { EpgGridPage } from '../../components/EpgGridPage';
import { defaultStart, slotLabels } from '../layout';
import { preloadScopePickerList } from '../../components/ScopePicker';
import { formatClock, HOUR, MINUTE } from '../../lib/epgTime';
import { genreOf } from '../genre';
import { __resetGuideSourceForTests } from '../lastSource';
import { createRpcMock, i18n, installDomStubs, makeChannel, newClient, pickMore, program, renderGuide, router, settings } from './harness';

const rpcMock = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import('./harness')['createRpcMock']> }));
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<object>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  isDesktop: true,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell', async () => await import('../../test/fakes'));
vi.mock('@/features/player', async () => await import('../../test/fakes'));
vi.mock('@/features/player/remote', async () => await import('../../test/fakes'));

const fakes = await import('../../test/fakes');
rpcMock.current = createRpcMock();
const rpc = rpcMock.current;

const CHANNELS = Array.from({ length: 30 }, (_, i) => makeChannel(i));
const key = (r: Channel['ref']) => `${r.sourceId}|${r.contentType}|${r.itemId}`;
const CATEGORIES = ['Movie / Drama', 'Sports', 'News', "Children's / Youth programs", 'Documentary'];

/** Hour-long programmes whose category follows the channel: c0 movies, c1 sports, c2 news, c3 kids, c4 none. */
function hourly(at: number) {
  return (a: unknown) =>
    Object.fromEntries(
      (a as { refs: Channel['ref'][] }).refs.map((r) => {
        const n = Number(r.itemId.slice(1));
        const list: EpgProgram[] = [];
        for (let k = -6; k < 12; k++) list.push({ ...program(`${r.itemId} P${k}`, at + k * HOUR, at + (k + 1) * HOUR), category: CATEGORIES[n % 5] });
        return [key(r), list];
      }),
    );
}

// The first guide a file renders pays for the module graph: slower than the default 5 s here.
vi.setConfig({ testTimeout: 20_000 });
beforeAll(async () => {
  installDomStubs();
  configure({ asyncUtilTimeout: 4000 });
  // The pickers' popover list is its own chunk (SH-10): in before the tests open one.
  await preloadScopePickerList();
});
beforeEach(() => {
  rpc.reset();
  __resetGuideSourceForTests();
  localStorage.clear();
  const h = rpc.handlers;
  h['sources.list'] = () => [{ id: 'src1', kind: 'm3u', name: 'Demo', channelCount: CHANNELS.length, epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } }];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['catalog.categories'] = () => [];
  h['catalog.channels'] = (a) => {
    const { query: q } = a as { query: PageQuery };
    return { items: CHANNELS.slice(q.offset, q.offset + q.limit), total: CHANNELS.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
  h['catalog.item'] = (a) => makeChannel(Number((a as { ref: { itemId: string } }).ref.itemId.slice(1)));
  h['catalog.items'] = (a) => (a as { refs: Channel['ref'][] }).refs.map((r) => ({ item: makeChannel(Number(r.itemId.slice(1))) }));
  h['epg.grid'] = hourly(defaultStart(Date.now()));
  h['epg.programs'] = () => [];
  h['epg.sources'] = () => [{ url: 'http://x/epg.xml', status: 'ok', programCount: 100, channelCount: 10, enabled: true, origin: 'settings' }];
  h['epg.search'] = () => [];
  h['reminders.list'] = () => [];
  h['recordings.list'] = () => [];
  h['recordings.rules'] = () => [];
  h['recordings.capabilities'] = () => ({ supported: true });
  h['channels.edits'] = () => [];
  h['lists.list'] = () => [];
  useToastStore.setState({ toasts: [] });
  fakes.usePlayerStore.setState({ source: undefined } as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const GRID = [{ path: '/epg', element: <EpgGridPage /> }];
/** Picks an option of one of the page's pickers. */
function pick(picker: string, option: RegExp) {
  fireEvent.click(screen.getByRole('combobox', { name: picker }));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

describe('genre buckets (CB-GUIDE-GENRE)', () => {
  it('reads English, DVB wording and common translations, and leaves the rest alone', () => {
    expect(genreOf('Movie / Drama')).toBe('movie');
    expect(genreOf('Spielfilm')).toBe('movie');
    expect(genreOf('Películas')).toBe('movie');
    expect(genreOf('Sports')).toBe('sports');
    expect(genreOf('Fußball')).toBe('sports');
    expect(genreOf('News / Current affairs')).toBe('news');
    expect(genreOf('Новости')).toBe('news');
    expect(genreOf("Children's / Youth programs")).toBe('kids');
    expect(genreOf("Children's movie")).toBe('kids');
    expect(genreOf('Show / Game show')).toBe('series');
    expect(genreOf('ドラマ')).toBe('series');
    expect(genreOf('Documentary')).toBeNull();
    expect(genreOf('Newsletter tips')).toBeNull();
    expect(genreOf(undefined)).toBeNull();
  });

  it('a filter steps the other genres back, says so beside the scope, and a press there ends it', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    // Not of the first row: the top is about that one, and what is chosen never steps back.
    const movie = await screen.findByRole('button', { name: /^c5 P0,/ });
    const sports = await screen.findByRole('button', { name: /^c1 P0,/ });
    const classes = (el: HTMLElement) => el.className.split(/\s+/);
    expect(movie.dataset.genre).toBe('movie');
    expect((await screen.findByRole('button', { name: /^c4 P0,/ })).dataset.genre).toBeUndefined();
    expect(classes(movie)).toContain('bg-fg/17');
    expect(screen.queryByTestId('guide-genre-active')).toBeNull();

    pick('Filter by genre', /^Sports/);
    const chip = screen.getByTestId('guide-genre-active');
    expect(chip.textContent).toBe('Sports');
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    // A cell of another genre stays a (faint) box: a guide without genre tags would otherwise
    // lose every cell edge (guide-05).
    await waitFor(() => expect(classes(movie)).toEqual(expect.arrayContaining(['bg-fg/4', 'text-fg-subtle'])));
    expect(within(movie).queryByTestId('cell-elapsed')).toBeNull();
    expect(screen.queryByTestId('guide-genre-hint')).toBeNull();
    expect(classes(sports)).toContain('bg-fg/17');
    expect(classes(screen.getByRole('button', { name: /^c0 P0,/ }))).toContain('on-pale');
    // Remembered for the next visit; pressing the chip shows everything.
    expect(localStorage.getItem('guide.genreFilter')).toBe('sports');
    fireEvent.click(chip);
    await waitFor(() => expect(classes(movie)).toContain('bg-fg/17'));
    expect(screen.queryByTestId('guide-genre-active')).toBeNull();
    expect(localStorage.getItem('guide.genreFilter')).toBeNull();
    // A genre with nothing in view says so on screen, not only to screen readers.
    pick('Filter by genre', /^Series & shows/);
    const hint = await screen.findByTestId('guide-genre-hint');
    expect(hint.textContent).toContain("Nothing in view is tagged Series & shows. Many guides don't tag genres.");
    fireEvent.click(within(hint).getByRole('button', { name: 'All genres' }));
    await waitFor(() => expect(screen.queryByTestId('guide-genre-hint')).toBeNull());
    expect(localStorage.getItem('guide.genreFilter')).toBeNull();
  });

  it('names each cell’s genre and says what a filter did, for screen readers (review round 2)', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const sports = await screen.findByRole('button', { name: /^c1 P0,/ });
    // The dimming is visual only: the names carry the genre, so a filtered guide reads as it looks.
    expect(sports.getAttribute('aria-label')).toMatch(/, Sports$/);
    expect((await screen.findByRole('button', { name: /^c0 P0,/ })).getAttribute('aria-label')).toMatch(/, Movies$/);
    expect((await screen.findByRole('button', { name: /^c4 P0,/ })).getAttribute('aria-label')).not.toMatch(/, (Movies|Sports|News|Kids|Series & shows)$/);
    const note = screen.getByTestId('guide-genre-note');
    expect(note.getAttribute('role')).toBe('status');
    expect(note.textContent).toBe('');

    pick('Filter by genre', /^Sports/);
    await waitFor(() => expect(note.textContent).toMatch(/^Filtered to Sports\. Matching programmes: \d+$/));
    // c1, c6, c11 … carry sports: one programme an hour in the 6 h window, for every row whose guide is in.
    const matching = Number(/\d+$/.exec(note.textContent!)![0]);
    expect(matching).toBeGreaterThanOrEqual(6);
    expect(matching % 6).toBe(0);
    pick('Filter by genre', /^All genres/);
    await waitFor(() => expect(note.textContent).toBe('Genre filter off'));
  });
});

describe('what is playing (LG-01)', () => {
  it("marks the playing channel's row", async () => {
    fakes.usePlayerStore.setState({ source: { url: 'x', kind: 'hls', title: 'Channel 2', ref: makeChannel(2).ref, isLive: true, isRadio: false } } as never);
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await screen.findByRole('button', { name: /^c2 P0,/ });
    const playing = document.querySelector<HTMLElement>('[data-channel-row="2"]')!;
    expect(playing.getAttribute('aria-current')).toBe('true');
    // In the place of the number, in words.
    expect(within(playing).getByTestId('guide-playing-mark').textContent).toBe('Playing');
    expect(screen.getAllByTestId('guide-playing-mark')).toHaveLength(1);
    expect(document.querySelector('[data-channel-row="1"]')!.hasAttribute('aria-current')).toBe(false);
    expect(screen.getByRole('button', { name: /^c2 P0,/ }).hasAttribute('data-playing')).toBe(true);
    expect(screen.getByRole('button', { name: /^c1 P0,/ }).hasAttribute('data-playing')).toBe(false);
  });

  it('moves the playing mark between catch-up programmes on the same channel', async () => {
    renderGuide({ path: `/epg?source=src1&at=${defaultStart(Date.now() - 2 * HOUR)}`, routes: GRID });
    // A role query over the 30-row guide on every mutation starves its hydration frames.
    const cell = (name: string) =>
      waitFor(() => {
        const el = document.querySelector<HTMLElement>(`button[aria-label^="${name},"]`);
        if (!el) throw new Error(`no cell ${name}`);
        return el;
      });
    const first = await cell('c2 P-3');
    const second = await cell('c2 P-2');
    const otherChannel = await cell('c1 P-3');
    const source = { url: 'http://archive/first', kind: 'hls', title: 'Channel 2', ref: makeChannel(2).ref, isLive: false, isRadio: false };

    act(() => fakes.usePlayerStore.setState({ source: { ...source, catchupProgramStart: first.dataset.start } } as never));
    expect(first.getAttribute('aria-current')).toBe('true');
    // Seen as well as said: the sound mark stands before its title, in the place of the catch-up one.
    expect(first.querySelector('.lucide-audio-lines')).toBeTruthy();
    expect(second.querySelector('.lucide-audio-lines')).toBeNull();
    expect(first.getAttribute('aria-label')).toContain('playing');
    expect(second.hasAttribute('data-playing')).toBe(false);
    expect(otherChannel.hasAttribute('data-playing')).toBe(false);
    expect(document.querySelectorAll('button[data-cell-row][data-playing]')).toHaveLength(1);

    act(() => fakes.usePlayerStore.setState({ source: { ...source, url: 'http://archive/second', catchupProgramStart: second.dataset.start } } as never));
    expect(first.hasAttribute('data-playing')).toBe(false);
    expect(second.hasAttribute('data-playing')).toBe(true);
    expect(document.querySelectorAll('button[data-cell-row][data-playing]')).toHaveLength(1);

    act(() => fakes.usePlayerStore.setState({ source: undefined } as never));
    expect(second.hasAttribute('data-playing')).toBe(false);
  });

  // Round 4: a coloured foot under every airing cell stacked into stripes.
  it('draws the aired part of what is on as a shade of the cell, the same on every row', async () => {
    fakes.usePlayerStore.setState({ source: { url: 'x', kind: 'hls', title: 'Channel 2', ref: makeChannel(2).ref, isLive: true, isRadio: false } } as never);
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const aired = async (name: RegExp) => within(await screen.findByRole('button', { name })).queryByTestId('cell-elapsed');
    const playing = (await aired(/^c2 P0,/))!;
    expect(playing.className.split(/\s+/)).toContain('bg-fg/8');
    expect((await aired(/^c1 P0,/))!.className).toBe(playing.className);
    expect(await aired(/^c1 P1,/)).toBeNull();
  });

  it('opens at the channel the link names, with the cursor on now', async () => {
    renderGuide({ path: '/epg?source=src1&focus=c7', routes: GRID });
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('aria-label')).toMatch(/^c7 P0,/));
    expect(rpc.of('catalog.item')).toContainEqual({ ref: makeChannel(7).ref });
  });

  // Review round 3: the link counted as handled before its lookup answered, so a lookup cut short
  // was never made again, and a second link to the same channel never opened there.
  it('opens at the linked channel under StrictMode, whose second effect run cuts the first lookup short', async () => {
    render(
      <StrictMode>
        <QueryClientProvider client={newClient()}>
          <I18nextProvider i18n={i18n}>
            <MemoryRouter initialEntries={['/epg?source=src1&focus=c7']}>
              <Routes>
                <Route path="/epg" element={<EpgGridPage />} />
              </Routes>
            </MemoryRouter>
          </I18nextProvider>
        </QueryClientProvider>
      </StrictMode>,
    );
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('aria-label')).toMatch(/^c7 P0,/));
  });

  it('a later link to the same channel opens there again', async () => {
    const cell = () => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label') ?? '';
    renderGuide({ path: '/epg?source=src1&focus=c7', routes: GRID });
    await waitFor(() => expect(cell()).toMatch(/^c7 P0,/));
    act(() => void router.navigate!('/epg?source=src1'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await waitFor(() => expect(cell()).toMatch(/^c8 P0,/));
    act(() => void router.navigate!('/epg?source=src1&focus=c7'));
    await waitFor(() => expect(cell()).toMatch(/^c7 P0,/));
    expect(rpc.of('catalog.item').filter((a) => (a as { ref: { itemId: string } }).ref.itemId === 'c7')).toHaveLength(2);
  });
});

describe('the ruler', () => {
  it('names each half hour, and the day where that changes', () => {
    const at = new Date(2026, 9, 20, 23, 0).getTime();
    expect(slotLabels([at, at + 30 * MINUTE, at + HOUR, at + 90 * MINUTE], 'en')).toEqual(['11:00 PM', '11:30 PM', 'Wed, Oct 21', '12:30 AM']);
  });

  it('puts the current time on the now line (LG-18)', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const pill = await screen.findByTestId('epg-now-pill');
    expect(pill.textContent).toBe(formatClock(Date.now(), 'en'));
    expect(pill.closest('[role="row"]')).toBeTruthy();
  });
});

describe('programme cells', () => {
  it('set the title at the dense-row size and the times at caption size, not 11 px', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    const cell = await screen.findByRole('button', { name: /^c0 P0,/ });
    const [title, times] = Array.from(within(cell).getByText('c0 P0').closest('[data-testid="cell-text"]')!.lastElementChild!.children) as HTMLElement[];
    expect(title!.className).toContain('text-ui');
    expect(times!.className).toContain('text-caption');
  });

  // Round 4: a History badge on nearly every logo repeated the glyph on the ended cells. The
  // column now says catch-up in the channel's name and its tooltip only.
  it('say catch-up in the channel cell’s name and tooltip, with no badge on its logo', async () => {
    rpc.handlers['sources.list'] = () => [{ id: 'src1', kind: 'xtream', name: 'Demo', channelCount: CHANNELS.length, epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } }];
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await screen.findByRole('button', { name: /^c0 P0,/ });
    const withArchive = document.querySelector<HTMLElement>('[data-channel-row="0"]')!;
    const without = document.querySelector<HTMLElement>('[data-channel-row="5"]')!;
    await waitFor(() => expect(withArchive.textContent).toContain('Catch-up available'));
    expect(withArchive.title).toBe('Play Channel 0\nCatch-up available');
    expect(within(withArchive).getByTestId('guide-archive-mark').className).toContain('sr-only');
    // The one picture beside the logo is what a press does, once the pointer is there.
    expect([...withArchive.querySelectorAll('svg')].map((svg) => svg.classList.contains('lucide-play'))).toEqual([true]);
    expect(withArchive.querySelector('svg')!.parentElement!.className).toContain('opacity-0');
    expect(without.textContent).not.toContain('Catch-up available');
    expect(without.title).toBe('Play Channel 5');
  });
});

describe('the channel column names a channel as Live TV does (round 5)', () => {
  const tagged = (i: number): Channel => ({ ...makeChannel(i), name: `US| Channel ${i}` });
  beforeEach(() => {
    rpc.handlers['catalog.channels'] = (a) => {
      const { query: q } = a as { query: PageQuery };
      return { items: CHANNELS.slice(q.offset, q.offset + q.limit).map((_, k) => tagged(q.offset + k)), total: CHANNELS.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
    };
  });

  it('draws the country tag after the name, quiet, and keeps the provider name in the tooltip', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await screen.findByRole('button', { name: /^c0 P0,/ });
    const row = document.querySelector<HTMLElement>('[data-channel-row="0"]')!;
    const tag = within(row).getByTestId('channel-name-tag');
    expect(tag.textContent).toBe('US');
    // Running text over two lines (v-guide-11): the tag follows the name after an ordinary space,
    // so a wrapped tag starts flush, and stays with the quality words in a no-wrap tail.
    const drawn = tag.closest<HTMLElement>('[aria-hidden]')!;
    expect(drawn.textContent).toBe('Channel 0 US');
    expect(drawn.className).toContain('line-clamp-2');
    expect(drawn.querySelector('[dir="auto"]')!.textContent).toBe('Channel 0');
    expect(tag.parentElement!.className).toContain('whitespace-nowrap');
    expect(tag.className).toContain('text-fg-subtle');
    expect(row.title).toBe('Play US| Channel 0');
    // Screen readers hear the cleaned name, as toasts give it (w-a11y-03); the tooltip keeps the provider's.
    expect(screen.getByRole('button', { name: /^Channel 0 \(US\)/ })).toBe(row);
  });

  it('leaves the tag out with "Hide country tags" on', async () => {
    rpc.handlers['settings.get'] = () => settings({ stripCountryPrefix: true });
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await screen.findByRole('button', { name: /^c0 P0,/ });
    const row = document.querySelector<HTMLElement>('[data-channel-row="0"]')!;
    await waitFor(() => expect(row.title).toBe('Play Channel 0'));
    expect(within(row).queryByTestId('channel-name-tag')).toBeNull();
    expect(row.textContent).not.toContain('US|');
  });
});

describe('sources without live channels (LG-11)', () => {
  it('opens on a source with live channels, and says so when the address names one without', async () => {
    rpc.handlers['sources.list'] = () => [
      { id: 'vod', kind: 'xtream', name: 'Films only', channelCount: 0, epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } },
      { id: 'src1', kind: 'm3u', name: 'Demo', channelCount: CHANNELS.length, epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } },
    ];
    renderGuide({ path: '/epg', routes: GRID });
    await screen.findByRole('button', { name: /^c0 P0,/ });
    // Films only is not offered: Demo is the one source with channels, so there is nothing to
    // pick among sources at all.
    const scope = () => {
      fireEvent.click(screen.getByRole('combobox', { name: 'Channels' }));
      return within(screen.getByTestId('guide-scope-popover'));
    };
    const names = scope().getAllByRole('option').map((o) => o.textContent);
    expect(names).toContain('All channels');
    expect(names.join()).not.toMatch(/Films only|Demo/);
    cleanup();

    rpc.handlers['catalog.channels'] = () => ({ items: [], total: 0, offset: 0, limit: 120 });
    renderGuide({ path: '/epg?source=vod', routes: GRID });
    expect(await screen.findByText('This source has no live channels')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open Demo' })).toBeTruthy();
    // On a source without channels the sources are there, so Demo is one choice away there too.
    expect(scope().getByRole('option', { name: /^Demo/ })).toBeTruthy();
  });
});

describe('touch (LG-04)', () => {
  it("a long press on a channel cell opens the channel's menu", async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const cell = document.querySelector<HTMLElement>('[data-channel-row="1"]')!.closest<HTMLElement>('[role="rowheader"]')!;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.pointerDown(cell, { pointerType: 'touch', isPrimary: true, clientX: 30, clientY: 200 });
    act(() => vi.advanceTimersByTime(500));
    vi.useRealTimers();
    expect(await screen.findByRole('menu', { name: 'Channel 1' })).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Stage 2

describe('channel numbers in the guide (LG-01)', () => {
  it('a typed number moves the cursor to that channel, at the cursor’s time', async () => {
    rpc.handlers['catalog.channelByNumber'] = (a) => {
      const n = (a as { number: number }).number;
      return n >= 1 && n <= CHANNELS.length ? CHANNELS[n - 1]! : null;
    };
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await screen.findByRole('button', { name: /^c0 P0,/ });
    fireEvent.keyDown(window, { key: '1' });
    fireEvent.keyDown(window, { key: '3' });
    expect((await screen.findByTestId('digit-osd')).textContent).toContain('13');
    // c12 holds number 13.
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('aria-label')).toMatch(/^c12 P0,/), { timeout: 6000 });
    expect(rpc.of('catalog.channelByNumber')).toContainEqual({ sourceId: 'src1', number: 13, contentType: 'live' });
  });

  it('a number no channel has says so', async () => {
    rpc.handlers['catalog.channelByNumber'] = () => null;
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await screen.findByRole('button', { name: /^c0 P0,/ });
    fireEvent.keyDown(window, { key: '9' });
    fireEvent.keyDown(window, { key: '9' });
    await waitFor(() => expect(screen.getByTestId('digit-osd').textContent).toContain('No channel 99'), { timeout: 6000 });
  });
});

describe('the ruler and the row menu (stage 2)', () => {
  it('the slot label at the window’s start sticks past the channel column, so it keeps its time', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await screen.findByRole('button', { name: /^c0 P0,/ });
    const labels = screen.getAllByTestId('ruler-label');
    expect(labels.length).toBeGreaterThan(2);
    for (const l of labels) expect(Number.parseFloat(l.style.insetInlineStart)).toBeGreaterThan(0);
    // Only the label the visible edge cuts is sticky at rest: each sticky label is a composited
    // layer, and the others never reach the edge without a scroll that primes them first.
    const viewAt = Number(screen.getByTestId('epg-grid').dataset.viewAt);
    const sticky = labels.filter((l) => l.classList.contains('sticky'));
    expect(sticky).toHaveLength(1);
    const slot = Number(sticky[0]!.parentElement!.dataset.slot);
    expect(slot <= viewAt && viewAt < slot + 30 * 60_000).toBe(true);
  });

  it('the channel menu is headed by the channel and what is on, with Live’s entries', async () => {
    renderGuide({ path: '/epg?source=src1', routes: GRID });
    await screen.findByRole('button', { name: /^c1 P0,/ });
    const cell = document.querySelector<HTMLElement>('[data-channel-row="1"]')!.closest<HTMLElement>('[role="rowheader"]')!;
    fireEvent.contextMenu(cell, { clientX: 30, clientY: 200 });
    const menu = await screen.findByRole('menu', { name: 'Channel 1' });
    const header = within(menu).getByTestId('context-menu-header');
    expect(header.textContent).toContain('Channel 1');
    expect(header.textContent).toContain('c1 P0');
    expect(within(menu).getByRole('menuitem', { name: 'Play' })).toBeTruthy();
    expect(within(menu).getByRole('menuitem', { name: 'Match guide channel' })).toBeTruthy();
    // The desktop app offers the external players here too, as on Live.
    expect(within(menu).getByRole('menuitem', { name: 'Play in mpv' })).toBeTruthy();
    expect(within(menu).getAllByRole('separator').length).toBeGreaterThanOrEqual(2);
  });

  it.each(['mpv', 'VLC'] as const)('opens a past programme’s timeshift URL in %s', async (player) => {
    const start = Date.now() - 2 * HOUR;
    const past = program('Yesterday news', start, start + HOUR);
    rpc.handlers['sources.list'] = () => [{ id: 'src1', kind: 'xtream', name: 'Demo', channelCount: CHANNELS.length }];
    rpc.handlers['epg.grid'] = (a) => Object.fromEntries((a as { refs: Channel['ref'][] }).refs.map((r) => [key(r), r.itemId === 'c0' ? [past] : []]));
    rpc.handlers['xtream.catchupUrl'] = () => ({ url: 'http://provider.test/timeshift/news.ts', kind: 'direct' });
    rpc.handlers['player.openExternal'] = () => ({ pid: 42 });
    renderGuide({ path: `/epg?source=src1&at=${defaultStart(start)}`, routes: GRID });

    const cell = await screen.findByRole('button', { name: /^Yesterday news,/ });
    fireEvent.contextMenu(cell, { clientX: 500, clientY: 200 });
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: `Play in ${player}` }));

    await waitFor(() => expect(rpc.of('player.openExternal')).toHaveLength(1));
    expect(rpc.of('xtream.catchupUrl')).toEqual([{ ref: CHANNELS[0]!.ref, start: past.start, durationMinutes: 60 }]);
    expect(rpc.of('xtream.streamUrl')).toEqual([]);
    expect(rpc.of('player.openExternal')[0]).toMatchObject({
      player: player.toLowerCase(),
      source: { url: 'http://provider.test/timeshift/news.ts', title: 'Channel 0', subtitle: past.title, isLive: false, catchupProgramStart: past.start },
    });
  });
});

// ---------------------------------------------------------------------------
// Review fixes

describe('focus links, Go to playing and views (LG-01)', () => {
  const groups = [
    { id: 'g1', sourceId: 'src1', contentType: 'live', name: 'News', hidden: false, itemCount: 30, position: 0 },
    { id: 'g2', sourceId: 'src1', contentType: 'live', name: 'Sports', hidden: false, itemCount: 30, position: 1 },
  ];

  it('a group picked after a focus link starts at its top and does not go back to the linked channel', async () => {
    rpc.handlers['catalog.categories'] = () => groups;
    renderGuide({ path: '/epg?source=src1&category=g1&focus=c7', routes: GRID });
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('aria-label')).toMatch(/^c7 P0,/));
    expect(rpc.of('catalog.item')).toHaveLength(1);
    pick('Channels', /^Sports/);
    await waitFor(() => expect(router.location?.search).toContain('category=g2'));
    expect(router.location?.search).not.toContain('focus=');
    await screen.findByRole('button', { name: /^c0 P0,/ });
    await new Promise((r) => setTimeout(r, 200));
    // No second lookup of c7 (nor a scan of Sports for it).
    expect(rpc.of('catalog.item')).toHaveLength(1);
  });

  it('offers Go to playing only for a channel of the group on screen', async () => {
    rpc.handlers['catalog.categories'] = () => groups;
    fakes.usePlayerStore.setState({ source: { url: 'x', kind: 'hls', title: 'Channel 25', ref: makeChannel(25).ref, isLive: true, isRadio: false } } as never);
    // Channel 25 is in News (g1); the rows below come from the same pages whatever the group.
    renderGuide({ path: '/epg?source=src1&category=g2', routes: GRID });
    await screen.findByRole('button', { name: /^c0 P0,/ });
    await waitFor(() => expect(rpc.of('catalog.item')).toContainEqual({ ref: makeChannel(25).ref }));
    await new Promise((r) => setTimeout(r, 50));
    const more = () => {
      fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
      return within(screen.getByRole('menu'));
    };
    expect(more().queryByRole('menuitem', { name: 'Go to playing' })).toBeNull();

    cleanup();
    rpc.calls.length = 0;
    renderGuide({ path: '/epg?source=src1&category=g1', routes: GRID });
    await screen.findByRole('button', { name: /^c0 P0,/ });
    await waitFor(() => expect(rpc.of('catalog.item')).toContainEqual({ ref: makeChannel(25).ref }));
    await new Promise((r) => setTimeout(r, 50));
    expect(more().getByRole('menuitem', { name: 'Go to playing' })).toBeTruthy();
  });

  it("a phone has the genre filter and the menu, with Go to playing, among the header's actions", async () => {
    rpc.handlers['catalog.categories'] = () => groups;
    fakes.usePlayerStore.setState({ source: { url: 'x', kind: 'hls', title: 'Channel 25', ref: makeChannel(25).ref, isLive: true, isRadio: false } } as never);
    const original = window.matchMedia;
    vi.spyOn(window, 'matchMedia').mockImplementation((q) => ({ ...original(q), matches: false }));
    renderGuide({
      path: '/epg?source=src1&category=g1',
      routes: [
        {
          path: '/epg',
          element: (
            <>
              <fakes.HeaderSlot />
              <EpgGridPage />
            </>
          ),
        },
      ],
    });
    const actions = await screen.findByTestId('header-actions');
    expect(within(actions).getByRole('combobox', { name: 'Filter by genre' })).toBeTruthy();
    // Not in the row of tools as well.
    expect(screen.getAllByRole('button', { name: 'More actions' })).toHaveLength(1);
    expect(within(actions).getByRole('button', { name: 'More actions' })).toBeTruthy();
    await screen.findByRole('button', { name: /^c0 P0,/ });
    await waitFor(() => expect(rpc.of('catalog.item')).toContainEqual({ ref: makeChannel(25).ref }));
    await new Promise((r) => setTimeout(r, 50));
    // A press scrolls the grid to the playing row (jsdom needs room to scroll, or it is clamped to the top).
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(100_000);
    const scrolls = vi.spyOn(Element.prototype, 'scrollTo');
    await pickMore('Go to playing');
    await waitFor(() => expect(scrolls.mock.calls.some(([o]) => typeof o === 'object' && ((o as ScrollToOptions).top ?? 0) > 0)).toBe(true));
  });

  it('the Favorites view finds a favorite far down its list: a focus link opens there, a typed number stays in the view', async () => {
    const many = Array.from({ length: 60 }, (_, i) => makeChannel(i));
    rpc.handlers['favorites.list'] = () => many.map((c, i) => ({ ref: c.ref, position: i, addedAt: '', snapshot: { title: c.name, contentType: 'live' } }));
    rpc.handlers['catalog.channelByNumber'] = (a) => many[(a as { number: number }).number - 1] ?? null;
    const scrolls = vi.spyOn(Element.prototype, 'scrollTo');
    // jsdom has no layout: give the grid room to scroll, or every scroll is clamped to the top.
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(100_000);
    renderGuide({ path: '/epg?source=src1&view=favorites&focus=c55', routes: GRID });
    await screen.findByRole('button', { name: /^c0 P0,/ });
    // Only the favorites near the top are fetched, yet row 55 is scrolled to.
    const scrolledFar = () => scrolls.mock.calls.some(([o]) => typeof o === 'object' && ((o as ScrollToOptions).top ?? 0) > 40 * 56);
    await waitFor(() => expect(scrolledFar()).toBe(true));
    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: '1' });
    await waitFor(() => expect(rpc.of('catalog.channelByNumber')).toContainEqual({ sourceId: 'src1', number: 51, contentType: 'live' }), { timeout: 6000 });
    await new Promise((r) => setTimeout(r, 100));
    // Favorite #51 is in the view: it does not open All channels.
    expect(router.location?.search).toContain('view=favorites');
  });
});
