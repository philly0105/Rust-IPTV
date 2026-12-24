// A season's episodes on a series' page: as cards or as a list, found by number or by name, and what
// the menu of one of them holds.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Episode, PlaybackPosition, Season } from '@/api/types';

import { EPISODE_VIEW_KEY, Episodes, findEpisodes, type EpisodesSectionProps } from '../components/detail/Episodes';
import { i18n, installDomStubs, openEpisodeMenu, QueryWrapper } from './harness';

vi.mock('@/api/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/transport')>()),
  rpc: async () => undefined,
  rpcRaw: async () => undefined,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

const ref = { sourceId: 's1', contentType: 'series' as const, itemId: 'show' };
const NAMES = ['Low Water', 'The Long Rope', 'Ébb', 'Harbor Lights', 'Salt'];
const episode = (season: number, n: number): Episode => ({
  id: `e${season}-${n}`,
  seriesRef: ref,
  season,
  episode: n,
  title: NAMES[(n - 1) % NAMES.length]! + (n > NAMES.length ? ` ${n}` : ''),
  plot: `What happens in episode ${n}.`,
  durationSeconds: 2520,
});
const season = (number: number, count: number, name?: string): Season => ({ number, ...(name ? { name } : {}), episodes: Array.from({ length: count }, (_, i) => episode(number, i + 1)) });

const onPlay = vi.fn();
const onSeason = vi.fn();
const onToggleWatched = vi.fn();
const onDownload = vi.fn();
const onDownloadSeason = vi.fn();

type Patch = Partial<Omit<EpisodesSectionProps, 'episodes' | 'season' | 'onSeason' | 'seasons'>>;

function Section({ seasons, ...patch }: Patch & { seasons: Season[] }) {
  const [at, setAt] = useState(seasons[0]?.number);
  return (
    <main id="main">
      <Episodes
        seasons={seasons}
        season={at}
        onSeason={(n) => (onSeason(n), setAt(n))}
        episodes={seasons.find((s) => s.number === at)?.episodes ?? []}
        loading={false}
        positions={new Map()}
        downloads={new Map()}
        onPlay={onPlay}
        onToggleWatched={onToggleWatched}
        canDownload
        pendingDownload={null}
        onDownload={onDownload}
        onDownloadSeason={onDownloadSeason}
        pendingSeason={false}
        seasonWatched={{ itemRef: ref, episodeIds: [], watched: false, labels: { mark: 'Mark season watched', unmark: 'Mark season unwatched' } }}
        {...patch}
      />
    </main>
  );
}

function show(seasons: Season[], patch: Patch = {}) {
  return render(
    <QueryWrapper>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <Section seasons={seasons} {...patch} />
        </MemoryRouter>
      </I18nextProvider>
    </QueryWrapper>,
  );
}

let original: typeof window.matchMedia;
/** A window on a phone, or one as wide as a desktop's. */
const screenIs = (kind: 'phone' | 'wide') => {
  const now = kind === 'phone' ? '(width < 40rem)' : '(width >= 40rem)';
  window.matchMedia = ((query: string) => ({ ...original(query), matches: query === now })) as typeof window.matchMedia;
};

const titles = () => screen.getAllByTestId('episode-title').map((e) => e.textContent);
const pickSeasonAction = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Season actions' }));
  fireEvent.click(await screen.findByRole('menuitem', { name }));
};

beforeAll(() => {
  installDomStubs();
  original = window.matchMedia;
});
beforeEach(() => {
  localStorage.clear();
  for (const f of [onPlay, onSeason, onToggleWatched, onDownload, onDownloadSeason]) f.mockClear();
  screenIs('wide');
});
afterEach(() => {
  cleanup();
  window.matchMedia = original;
});

describe('the seasons', () => {
  it('are chips up to eight, and one pick from nine on (vod-detail-12)', () => {
    const seasons = (n: number) => Array.from({ length: n }, (_, i) => season(i + 1, 2));
    show(seasons(8));
    expect(within(screen.getByRole('tablist', { name: 'Seasons' })).getAllByRole('tab').map((c) => c.textContent)).toEqual(
      Array.from({ length: 8 }, (_, i) => `Season ${i + 1}`),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Season 3' }));
    expect(onSeason).toHaveBeenCalledWith(3);
    cleanup();
    show(seasons(12));
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    const pick = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Seasons' });
    expect(pick.options[1]!.textContent).toBe('Season 2 · 2 episodes');
    fireEvent.change(pick, { target: { value: '11' } });
    expect(onSeason).toHaveBeenLastCalledWith(11);
  });

  it('are left out where there is only one, whose heading says how many episodes it has', () => {
    show([season(1, 3)]);
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('3 episodes');
  });

  it('go by the name the provider gave them, and season 0 is the specials', () => {
    show([season(0, 1), season(1, 1, 'Season 1'), season(2, 1, 'The Islands')]);
    expect(screen.getAllByRole('tab').map((c) => c.textContent)).toEqual(['Specials', 'Season 1', 'The Islands']);
  });
});

describe('cards or a list', () => {
  const kind = () => (screen.queryByTestId('vod-episode-shelf') ? 'cards' : screen.queryByTestId('vod-episode-list') ? 'list' : 'neither');

  it('shows a season as cards, one of more than 40 as a list, and holds on to a choice', async () => {
    show([season(1, 40), season(2, 41)]);
    expect(kind()).toBe('cards');
    fireEvent.click(screen.getByRole('tab', { name: 'Season 2' }));
    expect(kind()).toBe('list');
    await pickSeasonAction('Show as pictures');
    expect(kind()).toBe('cards');
    expect(localStorage.getItem(EPISODE_VIEW_KEY)).toBe('cards');
    fireEvent.click(screen.getByRole('tab', { name: 'Season 1' }));
    await pickSeasonAction('Show as a list');
    expect(kind()).toBe('list');
    cleanup();
    // Another series, another day.
    show([season(1, 3)]);
    expect(kind()).toBe('list');
  });

  it('draws only the cards near the view', () => {
    localStorage.setItem(EPISODE_VIEW_KEY, 'cards');
    show([season(1, 800)]);
    expect(screen.getAllByRole('listitem').length).toBeLessThan(30);
  });

  it('is one Tab stop as cards, which the arrow keys, Home and End walk', async () => {
    localStorage.setItem(EPISODE_VIEW_KEY, 'cards');
    show([season(1, 60)]);
    const shelf = screen.getByTestId('vod-episode-shelf');
    const card = (n: number) => shelf.querySelector<HTMLElement>(`button[data-grid-index="${n}"]`)!;
    const stops = () => [...shelf.querySelectorAll<HTMLElement>('button[data-grid-index]')].filter((b) => b.tabIndex === 0).map((b) => Number(b.dataset['gridIndex']));
    expect(stops()).toEqual([0]);
    card(0).focus();
    fireEvent.keyDown(card(0), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(card(1));
    expect(stops()).toEqual([1]);
    fireEvent.keyDown(card(1), { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(card(0));
  });

  it('starts at the episode that is next', () => {
    show([season(1, 30)], { nextEpisodeId: 'e1-9' });
    const next = document.querySelector<HTMLElement>('[data-grid-index="8"]')!;
    expect(next.getAttribute('aria-label')).toBe('Play S01E09 Harbor Lights 9, Up next');
    expect(next.tabIndex).toBe(0);
    expect(screen.getByTestId('vod-episode-shelf').scrollLeft).toBeGreaterThan(0);
  });

  it('walks the list with the arrow keys and jumps to its ends', () => {
    localStorage.setItem(EPISODE_VIEW_KEY, 'list');
    show([season(1, 6)]);
    const row = (n: number) => screen.getByTestId('vod-episode-list').querySelector<HTMLElement>(`button[data-grid-index="${n}"]`)!;
    row(0).focus();
    fireEvent.keyDown(row(0), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(row(1));
    fireEvent.keyDown(row(1), { key: 'End' });
    expect(document.activeElement).toBe(row(5));
    fireEvent.keyDown(row(5), { key: 'Home' });
    expect(document.activeElement).toBe(row(0));
  });
});

describe('finding an episode', () => {
  it('by number, the exact one first, or by words of its name, accents or not', () => {
    const all = season(1, 130).episodes;
    const found = (q: string) => findEpisodes(all, q).map((e) => e.episode);
    expect(found('12').slice(0, 4)).toEqual([12, 120, 121, 122]);
    expect(found('ebb')[0]).toBe(3);
    expect(found('  long ROPE ')[0]).toBe(2);
    expect(found('')).toHaveLength(130);
    expect(found('nothing like it')).toEqual([]);
  });

  it('has a field from 25 episodes on, and another season starts without what was typed', () => {
    show([season(1, 24), season(2, 25), season(3, 30)]);
    expect(screen.queryByTestId('vod-episode-find')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Season 2' }));
    const field = () => within(screen.getByTestId('vod-episodes')).getByPlaceholderText<HTMLInputElement>('Find an episode');
    fireEvent.change(field(), { target: { value: 'salt' } });
    expect(titles()).toEqual(['5. Salt', '10. Salt 10', '15. Salt 15', '20. Salt 20', '25. Salt 25']);
    fireEvent.change(field(), { target: { value: 'zzz' } });
    expect(screen.getByText(i18n.t('vod:noEpisodeMatch', { query: 'zzz' }))).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Season 3' }));
    expect(field().value).toBe('');
    expect(titles()[0]).toBe('1. Low Water');
  });
});

describe("an episode's menu", () => {
  const under = new Map<string, PlaybackPosition>([
    ['e1-2', { ref, episodeId: 'e1-2', positionSeconds: 1000, durationSeconds: 2520, updatedAt: '2026-10-01T00:00:00Z', watched: false }],
  ]);
  const entries = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map((i) => i.textContent);

  it('has all that can be done to it, on a phone too, where the row has room for no more', async () => {
    for (const kind of ['wide', 'phone'] as const) {
      screenIs(kind);
      show([season(1, 3)], { positions: under });
      expect(entries(await openEpisodeMenu('S01E01'))).toEqual(['Play', 'Details', 'Mark as watched', 'Download']);
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      const menu = await openEpisodeMenu('S01E02');
      expect(entries(menu)).toEqual(['Resume', 'Start over', 'Details', 'Mark as watched', 'Download']);
      fireEvent.click(within(menu).getByRole('menuitem', { name: 'Start over' }));
      expect(onPlay).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'e1-2' }), { fromStart: true });
      cleanup();
    }
  });

  it('opens with a right click on the card, marks it and downloads it', async () => {
    show([season(1, 3)]);
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Play S01E03 Ébb' }), { clientX: 40, clientY: 40 });
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Mark as watched' }));
    expect(onToggleWatched).toHaveBeenCalledWith(expect.objectContaining({ id: 'e1-3' }));
    fireEvent.click(within(await openEpisodeMenu('S01E03')).getByRole('menuitem', { name: 'Download' }));
    expect(onDownload).toHaveBeenCalledWith(expect.objectContaining({ id: 'e1-3' }));
    expect(onPlay).not.toHaveBeenCalled();
  });

  it('Details shows the whole of what it is about, and plays it', async () => {
    show([season(1, 3)], { positions: under });
    fireEvent.click(within(await openEpisodeMenu('S01E02')).getByRole('menuitem', { name: 'Details' }));
    const dialog = await screen.findByRole('dialog', { name: '2. The Long Rope' });
    expect(within(dialog).getByText('What happens in episode 2.')).toBeTruthy();
    expect(dialog.textContent).toContain('S01E02');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Resume · 25m left' }));
    expect(onPlay).toHaveBeenCalledWith(expect.objectContaining({ id: 'e1-2' }));
  });
});

describe('the whole season', () => {
  it('is downloaded from the heading, and on a phone from its menu', async () => {
    show([season(1, 3)]);
    fireEvent.click(screen.getByTestId('vod-download-season'));
    expect(onDownloadSeason).toHaveBeenCalledTimes(1);
    cleanup();
    screenIs('phone');
    show([season(1, 3)]);
    expect(screen.queryByTestId('vod-download-season')).toBeNull();
    await pickSeasonAction('Download season');
    expect(onDownloadSeason).toHaveBeenCalledTimes(2);
    cleanup();
    show([season(1, 3)], { canDownload: false });
    fireEvent.click(screen.getByRole('button', { name: 'Season actions' }));
    expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual(['Mark season watched', 'Show as a list']);
  });
});

describe('without episodes', () => {
  it('stands in while the seasons are on their way', () => {
    show([], { loading: true });
    expect(within(screen.getByRole('region', { name: 'Episodes' })).getByRole('status')).toBeTruthy();
    expect(screen.queryByText('No episodes')).toBeNull();
  });

  it('says that they could not be loaded, and tries again, where the provider did not answer', () => {
    const run = vi.fn();
    show([], { retry: { busy: false, run } });
    expect(screen.getByText("Couldn't load the episodes")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('says so where the provider lists none', () => {
    show([]);
    expect(screen.getByText(i18n.t('vod:noEpisodesTitle'))).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
