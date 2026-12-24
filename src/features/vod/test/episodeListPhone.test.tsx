// L3-visual-7: on a phone an episode row gave its title about 29 px ('Cr…'): a fixed
// 160 px thumbnail plus the watched and download buttons in the same line. The row
// narrows the picture below sm, keeps one button, the menu that holds the others, and lets
// the title take two lines with the whole of it as a tooltip. The line of facts under the
// title is one line high, so a long title still fits.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Download, Episode, PlaybackPosition } from '@/api/types';
import { scaleRowPx, setUiScaleState } from '@/ui/scale';

import { EpisodeList, type EpisodeListProps } from '../components/detail/EpisodeList';
import { i18n, installDomStubs } from './harness';

vi.mock('@/api/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/transport')>()),
  rpc: async () => undefined,
  rpcRaw: async () => undefined,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

const LONG = 'Crossing the Line of Fire at the Edge of the Northern Sea';
const episode = (n: number, title: string): Episode => ({
  id: `e${n}`,
  seriesRef: { sourceId: 's1', contentType: 'series', itemId: 'show' },
  season: 1,
  episode: n,
  title,
  plot: 'A plot that runs long enough to need clamping.',
  durationSeconds: 2520,
});

function Harness(props: Partial<EpisodeListProps>) {
  // The page's scroller is found after the first layout; one more render draws the rows, as the page's own renders do.
  const [, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <main id="main">
      <EpisodeList
        episodes={[episode(1, LONG), episode(2, 'Short')]}
        positions={new Map()}
        downloads={new Map()}
        onPlay={() => undefined}
        onMenu={() => undefined}
        canDownload
        pendingDownload={null}
        onDownload={() => undefined}
        onToggleWatched={() => undefined}
        {...props}
      />
    </main>
  );
}

function renderList(props: Partial<EpisodeListProps> = {}) {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <Harness {...props} />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

const ref = { sourceId: 's1', contentType: 'series' as const, itemId: 'show' };
const watchedAndResumed = new Map<string, PlaybackPosition>([
  ['e1', { ref, episodeId: 'e1', positionSeconds: 2520, durationSeconds: 2520, updatedAt: '2026-10-01T00:00:00Z', watched: true }],
  ['e2', { ref, episodeId: 'e2', positionSeconds: 932, durationSeconds: 2520, updatedAt: '2026-10-01T00:00:00Z', watched: false }],
]);
const done = (id: number, episodeId: string): Download => ({
  id,
  ref,
  episodeId,
  title: 'Show',
  url: 'http://x',
  status: 'completed',
  bytesDownloaded: 1,
  totalBytes: 1,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
  fileAvailable: true,
  positionSeconds: 0,
});
const bothDownloaded = new Map([
  ['e1', done(1, 'e1')],
  ['e2', done(2, 'e2')],
]);

/** Runs `body` with the window at Tailwind's sm breakpoint or wider. */
async function atSm(body: () => Promise<void>) {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({ ...original(query), matches: query === '(width >= 40rem)' })) as typeof window.matchMedia;
  try {
    await body();
  } finally {
    cleanup();
    window.matchMedia = original;
  }
}

/** Where a row starts, in px. */
const top = (item: HTMLElement) => /translateY\(([\d.]+)px\)/.exec(item.style.transform)?.[1];

beforeAll(installDomStubs);
afterEach(cleanup);

describe('episode rows on a phone (L3-visual-7)', () => {
  it('narrows the picture below sm and keeps the 160 px one from sm up', async () => {
    renderList();
    const thumb = (await screen.findAllByTestId('episode-thumb'))[0]!;
    expect(thumb.className.split(' ')).toEqual(expect.arrayContaining(['w-28', 'sm:w-40']));
    expect(thumb.className.split(' ')).not.toContain('w-40');
  });

  it('keeps one button at the end of the line, the menu, so the name gets the room', async () => {
    const onMenu = vi.fn();
    renderList({ onMenu });
    const row = (await screen.findAllByTestId('episode-row'))[0]!;
    const classes = row.className.split(' ');
    expect(classes).not.toContain('flex-wrap');
    expect(classes).toEqual(expect.arrayContaining(['flex', 'items-center']));
    expect(within(row).getByRole('button', { name: `Play S01E01 ${LONG}` })).toBeTruthy();
    const actions = within(row).getByTestId('episode-actions');
    // The play button and the menu share the line: the menu comes last and never shrinks.
    expect(row.lastElementChild).toBe(actions);
    expect(actions.className.split(' ')).toContain('shrink-0');
    const [more, ...others] = within(actions).getAllByRole('button');
    expect(others).toEqual([]);
    expect(more!.getAttribute('aria-label')).toBe(`More actions for S01E01 ${LONG}`);
    fireEvent.click(more!);
    expect(onMenu.mock.calls[0]![0]).toMatchObject({ id: 'e1' });
  });

  it('has the watched and download buttons in the line from sm up, before the menu', async () => {
    await atSm(async () => {
      const onToggleWatched = vi.fn();
      const onDownload = vi.fn();
      renderList({ onToggleWatched, onDownload });
      const actions = within((await screen.findAllByTestId('episode-row'))[1]!).getByTestId('episode-actions');
      const names = within(actions).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
      expect(names).toEqual(['Mark S01E02 as watched', 'Download S01E02 Short', 'More actions for S01E02 Short']);
      fireEvent.click(within(actions).getByRole('button', { name: names[0]! }));
      expect(onToggleWatched.mock.calls[0]![0]).toMatchObject({ id: 'e2' });
      fireEvent.click(within(actions).getByRole('button', { name: names[1]! }));
      expect(onDownload.mock.calls[0]![0]).toMatchObject({ id: 'e2' });
    });
  });

  it('gives a phone row 88 px instead of the 112 px it takes from sm up', async () => {
    renderList();
    const [first, second] = await screen.findAllByRole('listitem');
    expect(first!.style.height).toBe('88px');
    expect(top(second!)).toBe('88');
    cleanup();
    await atSm(async () => {
      renderList();
      const rows = await screen.findAllByRole('listitem');
      expect(rows[0]!.style.height).toBe('112px');
      expect(top(rows[1]!)).toBe('112');
    });
  });

  it('grows the row from sm up with the UI scale, as its rem-sized picture grows, and follows a density change', async () => {
    await atSm(async () => {
      setUiScaleState(1.25, 'comfortable');
      try {
        renderList();
        await screen.findAllByRole('listitem');
        const expectRows = (h: number) =>
          screen.getAllByRole('listitem').forEach((item, i) => {
            expect(item.style.height, `row ${i} height`).toBe(`${h}px`);
            expect(Number(top(item)), `row ${i} top`).toBe(i * h);
          });
        // 112 px at 100 %; compact tightens its spacing (20 px) and never the words.
        const large = scaleRowPx(112, 20, 1.25, 'comfortable');
        expect(large).toBeGreaterThan(112);
        expectRows(large);

        act(() => setUiScaleState(1, 'compact'));
        const compact = scaleRowPx(112, 20, 1, 'compact');
        expect(compact).toBeLessThan(112);
        expectRows(compact);
      } finally {
        cleanup();
        setUiScaleState(1, 'comfortable');
      }
    });
  });

  it('says how it stands on one line under the name, the downloaded mark after it', async () => {
    renderList({ positions: watchedAndResumed, downloads: bothDownloaded });
    const rows = await screen.findAllByTestId('episode-row');
    for (const row of rows) {
      const line = within(row).getByTestId('episode-title').nextElementSibling as HTMLElement;
      // One line high: an item that does not fit wraps whole onto a second line the box cuts off.
      expect(line.className.split(' ')).toEqual(expect.arrayContaining(['h-5.5', 'overflow-hidden', 'leading-5.5']));
      const mark = within(line).getByTestId('episode-offline');
      expect(mark.querySelector('svg')).toBeTruthy();
      expect(mark.textContent).toBe('Downloaded');
      expect(mark.querySelector('.sr-only')).toBeTruthy();
    }
    // The watched one: no Watched among its facts; the tick on the picture and the play button's name say it.
    expect(rows[0]!.textContent).not.toContain('Watched');
    expect(rows[0]!.textContent).toContain('42m');
    expect(within(rows[0]!).getByTestId('episode-watched-chip')).toBeTruthy();
    expect(within(rows[0]!).getByRole('button', { name: `Play S01E01 ${LONG}, Watched, Downloaded` })).toBeTruthy();
    // The one that is 37 % in says how much is left, which its length would only repeat; the button's name has the percent.
    expect(within(rows[1]!).getByTestId('episode-state').textContent).toBe('26m left');
    expect(rows[1]!.textContent).not.toMatch(/42m|37%/);
    expect(within(rows[1]!).getByRole('button', { name: 'Resume S01E02 Short, 37% watched, Downloaded' })).toBeTruthy();
  });

  it('lets the title take two lines on a phone, with the whole title as a tooltip', async () => {
    renderList();
    const title = (await screen.findAllByTestId('episode-title'))[0]!;
    expect(title.textContent).toBe(`1. ${LONG}`);
    expect(title.getAttribute('title')).toBe(`1. ${LONG}`);
    expect(title.className.split(' ')).toEqual(expect.arrayContaining(['line-clamp-2', 'sm:line-clamp-1']));
    expect(title.className.split(' ')).not.toContain('truncate');
  });

  it('offers no download where the source has none', async () => {
    await atSm(async () => {
      renderList({ canDownload: false });
      const actions = (await screen.findAllByTestId('episode-actions'))[0]!;
      expect(within(actions).getAllByRole('button')).toHaveLength(2);
      expect(within(actions).queryByRole('button', { name: /^Download/ })).toBeNull();
    });
  });

  it('keeps the download control one width in every state, so the watched ticks line up (vod-detail-02, -03)', async () => {
    const queued: Download = { ...done(1, 'e1'), status: 'queued', bytesDownloaded: 0, totalBytes: 1000 };
    const paused: Download = { ...done(2, 'e2'), status: 'paused', bytesDownloaded: 300, totalBytes: 1000 };
    await atSm(async () => {
      renderList({ downloads: new Map([['e1', queued], ['e2', paused]]) });
      const rows = await screen.findAllByTestId('episode-row');
      // Queued waits under a clock, with no "0%": it is not a stalled transfer.
      const q = within(rows[0]!).getByRole('link', { name: `Queued S01E01 ${LONG}` });
      expect(q.textContent).toBe('');
      expect(q.querySelector('.lucide-clock')).toBeTruthy();
      // Paused is a state, not a Pause button.
      const p = within(rows[1]!).getByRole('link', { name: 'Download paused S01E02 Short' });
      expect(p.querySelector('.lucide-circle-pause')).toBeTruthy();
      for (const control of [q, p]) expect(control.className.split(' ')).toContain('w-14');
    });
  });

  it('draws a finished download as the file on disk, not a second tick, and opens its page', async () => {
    await atSm(async () => {
      renderList({ downloads: bothDownloaded });
      const rows = await screen.findAllByTestId('episode-row');
      const link = within(rows[0]!).getByRole('link', { name: `Downloaded S01E01 ${LONG}` });
      expect(link.querySelector('.lucide-hard-drive-download')).toBeTruthy();
      expect(link.className).not.toContain('text-success');
      expect(link.className.split(' ')).toContain('w-14');
      expect(link.getAttribute('href')).toBe('/my-videos/1');
    });
  });
});

describe('realdata-16: an episode without a still', () => {
  it('shows its number on a neutral tile instead of initials tinted from its title', async () => {
    renderList();
    const tiles = await screen.findAllByTestId('episode-number-tile');
    expect(tiles.map((t) => t.textContent)).toEqual(['1', '2']);
    expect(document.querySelector('[data-testid="episode-thumb"] [data-poster-fallback]')).toBeNull();
  });
});
