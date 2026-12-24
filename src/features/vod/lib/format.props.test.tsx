/**
 * Property tests for where a downloaded movie or episode starts when its detail page plays the file
 * (`offlineResumeSeconds`): at the title's saved position, the one its Resume label shows, whatever
 * spot the download itself remembers.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Download, ItemRef, PlaybackPosition, SeriesDetail, VodDetail } from '@/api/types';
import { useToastStore } from '@/ui';

import { forgetSpots } from '../hooks/useScrollMemory';
import { MovieDetailPage } from '../pages/MovieDetailPage';
import { SeriesDetailPage } from '../pages/SeriesDetailPage';
import { installDomStubs, makeSource, renderAt, settings } from '../test/harness';

vi.setConfig({ testTimeout: 120_000 });

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const calls: { cmd: string; args: unknown }[] = [];
  const call = async (cmd: string, args?: unknown) => {
    calls.push({ cmd, args });
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  return { handlers, calls, call };
});
const played = vi.hoisted(() => ({ sources: [] as { resumeSeconds?: number; url?: string }[] }));

vi.mock('@/api/transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/transport')>();
  return { ...actual, rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args), rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args) };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => {
  const h = await import('../test/harness');
  return {
    ...h.playerModule,
    playSource: async (src: { resumeSeconds?: number }) => {
      played.sources.push(src);
    },
  };
});

const DURATION = 7200;
const EPISODE_DURATION = 2520;
const mref: ItemRef = { sourceId: 'src1', contentType: 'movie', itemId: 'm7' };
const sref: ItemRef = { sourceId: 'src1', contentType: 'series', itemId: 's1' };

const download = (patch: Partial<Download>): Download => ({
  id: 42,
  ref: mref,
  title: 'Dune',
  url: 'http://provider/m7.mkv',
  status: 'completed',
  bytesDownloaded: 10,
  totalBytes: 10,
  createdAt: '2026-10-10T00:00:00Z',
  updatedAt: '2026-10-10T00:00:00Z',
  fileAvailable: true,
  positionSeconds: 0,
  ...patch,
});

function reset() {
  cleanup();
  forgetSpots();
  localStorage.clear();
  played.sources.length = 0;
  rpcMock.calls.length = 0;
  useToastStore.setState({ toasts: [] });
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  const a = makeSource('src1', 'xtream', 'Northwind');
  h['sources.get'] = () => a;
  h['sources.list'] = () => [a];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['positions.continueWatching'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['watchlist.list'] = () => [];
  h['favorites.contains'] = () => [];
  h['catalog.sameTitle'] = () => [];
  h['catalog.categories'] = () => [];
  h['positions.get'] = () => null;
  h['positions.forSeries'] = () => [];
  h['myvideos.playSource'] = () => ({ url: 'http://local/files/42', title: 'Dune', isLive: false });
}

beforeAll(installDomStubs);
beforeEach(reset);
afterEach(cleanup);

/** A saved position worth resuming (past 5 s, before 95 %) and any spot the download itself holds. */
const spots = (duration: number) =>
  fc.record({ saved: fc.integer({ min: 6, max: Math.floor(duration * 0.95) - 1 }), own: fc.integer({ min: 0, max: duration }) });

describe('offline play from a detail page', () => {
  it('a movie resumes the file at the title saved position, not the download own spot', async () => {
    await fc.assert(
      fc.asyncProperty(spots(DURATION), async ({ saved, own }) => {
        reset();
        const detail: VodDetail = { item: { ref: mref, title: 'Dune', categoryId: 'c1', durationSeconds: DURATION }, cast: [], backdrops: [], providerDetailsUnavailable: false };
        rpcMock.handlers['xtream.vodDetail'] = () => detail;
        rpcMock.handlers['positions.get'] = (): PlaybackPosition => ({ ref: mref, positionSeconds: saved, durationSeconds: DURATION, updatedAt: '2026-10-12T00:00:00Z', watched: false });
        rpcMock.handlers['downloads.list'] = () => [download({ positionSeconds: own })];
        renderAt('/s/src1/movie/m7', [{ path: '/s/:sourceId/movie/:itemId', element: <MovieDetailPage /> }]);
        await screen.findByText('Plays the downloaded copy');
        fireEvent.click(await screen.findByRole('button', { name: /^Resume/ }));
        await waitFor(() => expect(played.sources).toHaveLength(1));
        expect(played.sources[0]).toMatchObject({ url: 'http://local/files/42', resumeSeconds: saved });
      }),
      // Streamed for 30 minutes; the download finished meanwhile, its own spot still 0.
      { numRuns: 8, examples: [[{ saved: 1800, own: 0 }]] },
    );
  });

  it('an episode resumes the file where its Resume label says', async () => {
    await fc.assert(
      fc.asyncProperty(spots(EPISODE_DURATION), fc.integer({ min: 1, max: 3 }), async ({ saved, own }, n) => {
        reset();
        const ep = (k: number) => ({ id: `e${k}`, seriesRef: sref, season: 1, episode: k, title: `Episode ${k}`, durationSeconds: EPISODE_DURATION });
        const series: SeriesDetail = { item: { ref: sref, title: 'Severance', categoryId: 'c1' }, seasons: [{ number: 1, episodes: [ep(1), ep(2), ep(3)] }], cast: [], backdrops: [], providerDetailsUnavailable: false };
        rpcMock.handlers['xtream.seriesDetail'] = () => series;
        rpcMock.handlers['positions.forSeries'] = (): PlaybackPosition[] => [
          { ref: sref, episodeId: `e${n}`, positionSeconds: saved, durationSeconds: EPISODE_DURATION, updatedAt: '2026-10-12T00:00:00Z', watched: false },
        ];
        rpcMock.handlers['downloads.list'] = () => [download({ id: 9, ref: sref, episodeId: `e${n}`, positionSeconds: own })];
        renderAt('/s/src1/series/s1', [{ path: '/s/:sourceId/series/:itemId', element: <SeriesDetailPage /> }]);
        await screen.findByTestId('episode-offline');
        fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^Resume S01E0${n} Episode ${n}`) }));
        await waitFor(() => expect(played.sources).toHaveLength(1));
        expect(rpcMock.calls.filter((c) => c.cmd === 'myvideos.playSource').map((c) => c.args)).toEqual([{ id: 9 }]);
        expect(played.sources[0]).toMatchObject({ resumeSeconds: saved });
      }),
      { numRuns: 8, examples: [[{ saved: 1200, own: 0 }, 2]] },
    );
  });
});
