/**
 * Compact clock formats, the coloured monogram (LG-14), the guide link that names the group and the
 * playing channel (LG-01), and catch-up downloads only for archive links that end
 * (FW-ARCHIVE-DOWNLOAD-UNBOUNDED). What a channel's line and the top of the page say is in
 * liveLines.test.tsx and liveHero.test.tsx.
 */
import { cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, Page, PageQuery } from '@/api/types';
import { tintFill } from '@/ui/tint';

import { ChannelLogo } from '../components/ChannelLogo';
import { guideLink, LivePage } from '../components/LivePage';
import { m3uCatchupEnds } from '../lib/catchup';
import { formatClock, formatClockBare, formatTimeRange, HOUR } from '../lib/epgTime';
import { canDownloadCatchup, catchupDownloadArgs } from '../lib/playback';
import { resetChannelGridMemory } from '../page/ChannelGrid';
import { installDomStubs, makeChannel, program, renderAt, settings } from './harness';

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

vi.mock('@/api/transport', () => ({
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
  RpcError: class RpcError extends Error {},
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/ui', async (orig) => ({ ...(await orig<object>()), ...(await import('./fakes')) }));
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));
vi.mock('@/features/player/remote', async () => await import('./fakes'));

const fakes = await import('./fakes');

function serve(all: Channel[]) {
  return (a: unknown) => {
    const q = (a as { query: PageQuery }).query;
    return { items: all.slice(q.offset, q.offset + q.limit), total: all.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
}

beforeAll(() => {
  configure({ asyncUtilTimeout: 3000 });
  installDomStubs();
});
beforeEach(() => {
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  rpcMock.calls.length = 0;
  h['sources.get'] = () => ({ id: 'src1', kind: 'xtream', name: 'Demo portal', channelCount: 20, movieCount: 0, seriesCount: 0, epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } });
  h['sources.list'] = () => [h['sources.get']!({})];
  h['settings.get'] = () => settings();
  h['settings.update'] = () => settings();
  h['catalog.categories'] = () => [{ id: 'g1', sourceId: 'src1', contentType: 'live', name: 'News', hidden: false, itemCount: 20, position: 0 }];
  h['catalog.channels'] = serve(Array.from({ length: 20 }, (_, i) => makeChannel(i)));
  h['epg.nowNext'] = () => ({});
  h['epg.programs'] = () => [];
  h['favorites.contains'] = () => [];
  h['recent.list'] = () => [];
  h['remote.status'] = () => ({ running: false, port: 7310 });
  h['catalog.item'] = (a) => makeChannel(Number((a as { ref: { itemId: string } }).ref.itemId.slice(1)));
  resetChannelGridMemory();
  fakes.usePlayerStore.setState({ source: undefined } as never);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('clock formats (compact times)', () => {
  const at = (h: number, m: number) => new Date(2026, 9, 20, h, m).getTime();

  it('drops the leading zero and names a shared AM/PM once', () => {
    expect(formatClock(at(8, 5), 'en')).toBe('8:05 AM');
    expect(formatTimeRange(at(8, 0), at(8, 30), 'en')).toBe('8:00 – 8:30 AM');
    expect(formatTimeRange(at(11, 30), at(13, 0), 'en')).toBe('11:30 AM – 1:00 PM');
    expect(formatClockBare(at(20, 30), 'en')).toBe('8:30');
  });

  it("follows the locale: 24-hour clocks stay whole, a leading period stays on the range's start", () => {
    expect(formatTimeRange(at(8, 0), at(20, 30), 'de')).toBe(`${formatClock(at(8, 0), 'de')} – ${formatClock(at(20, 30), 'de')}`);
    expect(formatClockBare(at(20, 30), 'de')).toBe(formatClock(at(20, 30), 'de'));
    const ko = formatTimeRange(at(20, 0), at(20, 30), 'ko');
    expect(ko.startsWith(formatClock(at(20, 0), 'ko'))).toBe(true);
    expect(ko.split(' – ')[1]).toBe('8:30');
  });

  it('keeps two-digit hours on a 24-hour clock and drops the zero only on a 12-hour one', () => {
    for (const lang of ['de', 'fr', 'ru', 'ja', 'zh']) expect(formatClock(at(8, 5), lang)).toBe('08:05');
    expect(formatTimeRange(at(8, 0), at(9, 30), 'de')).toBe('08:00 – 09:30');
    expect(formatClockBare(at(8, 0), 'de')).toBe('08:00');
    expect(formatClock(at(20, 5), 'en')).toBe('8:05 PM');
    // Korean leads with its own AM/PM word. The word is the runtime's locale data, not the app's:
    // ICU 78.1 and 78.2 ship a literal "AM"/"PM" for it and 78.3 went back to 오전/오후, so it is read from Intl.
    const koPeriod = (h: number) =>
      new Intl.DateTimeFormat('ko', { hour: 'numeric', hour12: true }).formatToParts(at(h, 0)).find((p) => p.type === 'dayPeriod')?.value;
    expect(formatClock(at(8, 5), 'ko')).toBe(`${koPeriod(8)} 8:05`);
    expect(formatClock(at(20, 5), 'ko')).toBe(`${koPeriod(20)} 8:05`);
  });
});

describe('channel logos (LG-14)', () => {
  it('a channel without a logo gets a coloured monogram sized to the tile, the same for the same name', () => {
    const { container } = render(<ChannelLogo name="Ringside Fight" size={64} />);
    const tile = container.querySelector<HTMLElement>('[data-monogram]')!;
    expect(tile.textContent).toBe('RF');
    // The shared tint (src/ui/tint.ts).
    expect(tile.style.getPropertyValue('--tint-dark')).toBe(tintFill('Ringside Fight'));
    expect(tile.style.fontSize).toBe('23px');
    const again = render(<ChannelLogo name="Ringside Fight" size={20} />).container.querySelector<HTMLElement>('[data-monogram]')!;
    expect(again.style.getPropertyValue('--tint-dark')).toBe(tile.style.getPropertyValue('--tint-dark'));
    const other = render(<ChannelLogo name="Meridian News HD" />).container.querySelector<HTMLElement>('[data-monogram]')!;
    expect(other.textContent).toBe('MN');
    expect(other.style.getPropertyValue('--tint-dark')).not.toBe(tile.style.getPropertyValue('--tint-dark'));
  });

  it('a logo sits on a plate that does not follow the theme', () => {
    const { container } = render(<ChannelLogo src="https://x/logo.png" name="Alpha" />);
    const plate = container.firstElementChild as HTMLElement;
    expect(plate.dataset.plate).toBe('dark');
    expect(plate.className).not.toMatch(/bg-surface/);
  });
});

describe('the Live page header and guide link', () => {
  const heading = () => screen.getByTestId('live-group').querySelector('h2')!;

  it('names the section, and over the list what it holds: the count with its noun', async () => {
    renderAt('/s/src1/live', [{ path: '/s/:sourceId/live', element: <LivePage /> }]);
    await within(await screen.findByTestId('channel-list')).findByText('Channel 0');
    // The title is the section the bar lights, not the source; the page draws it over its own picture.
    await waitFor(() => expect(fakes.lastHeader()).toMatchObject({ title: 'Live TV', bare: true }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Live TV');
    expect(heading().textContent).toBe('All channels');
    expect(heading().parentElement!.textContent).toBe('All channels20 channels');
    // With one source there is none to name.
    expect(screen.queryByTestId('live-source')).toBeNull();
  });

  it('names a group before its count, and the source only when there are others', async () => {
    rpcMock.handlers['sources.list'] = () => [rpcMock.handlers['sources.get']!({}), { ...(rpcMock.handlers['sources.get']!({}) as object), id: 'src2', name: 'Other' }];
    renderAt('/s/src1/live/g1', [{ path: '/s/:sourceId/live/:categoryId', element: <LivePage /> }]);
    await within(await screen.findByTestId('channel-list')).findByText('Channel 0');
    expect(heading().parentElement!.textContent).toBe('News20 channels');
    expect(screen.getByTestId('live-source').textContent).toBe('Demo portal');
  });

  it('shows the section title while the source is still loading', async () => {
    rpcMock.handlers['sources.get'] = () => new Promise(() => undefined);
    renderAt('/s/src1/live', [{ path: '/s/:sourceId/live', element: <LivePage /> }]);
    await waitFor(() => expect(fakes.lastHeader()?.title).toBe('Live TV'));
  });

  it('Radio with no stations: the empty state says so, with no "0 stations" over it', async () => {
    rpcMock.handlers['catalog.categories'] = () => [];
    rpcMock.handlers['catalog.channels'] = serve([]);
    renderAt('/s/src1/radio', [{ path: '/s/:sourceId/radio', element: <LivePage mode="radio" /> }]);
    await screen.findByText('No radio stations in this source');
    await waitFor(() => expect(fakes.lastHeader()?.title).toBe('Radio'));
    expect(fakes.lastHeader()?.subtitle).toBeUndefined();
  });

  it('the guide link carries the group and the channel to open at (LG-01)', () => {
    expect(guideLink('src 1', 'g/1', 'c7')).toBe('/epg?source=src+1&category=g%2F1&focus=c7');
    expect(guideLink('src1')).toBe('/epg?source=src1');
  });
});

describe('catch-up downloads (FW-ARCHIVE-DOWNLOAD-UNBOUNDED)', () => {
  const m3u = (catchup: Channel['catchup'], url = 'http://host/live/ch1.ts'): Channel => ({ ...makeChannel(1), url, archive: { enabled: true, durationHours: 24 }, catchup });

  it('offers a download only for archive links that end by themselves', () => {
    expect(m3uCatchupEnds(m3u(undefined))).toBe(false); // shift: ?utc=&lutc= runs on into live
    expect(m3uCatchupEnds(m3u({ type: 'shift' }))).toBe(false);
    expect(m3uCatchupEnds(m3u({ type: 'default', source: 'http://arc/x?start={utc}&end={utcend}' }))).toBe(true);
    expect(m3uCatchupEnds(m3u({ type: 'default', source: 'http://arc/x?start={utc}' }))).toBe(false);
    expect(m3uCatchupEnds(m3u({ type: 'append', source: '?utc={utc}&duration={duration:60}' }))).toBe(true);
    expect(m3uCatchupEnds(m3u({ type: 'xc' }, 'http://host:8080/live/user/pass/101.ts'))).toBe(true);
    expect(m3uCatchupEnds(m3u({ type: 'flussonic' }, 'http://fl.example/ch1/mpegts'))).toBe(false);
    expect(m3uCatchupEnds(m3u({ type: 'flussonic' }, 'http://fl.example/ch1/index.m3u8'))).toBe(true);
    expect(canDownloadCatchup(makeChannel(1), 'xtream')).toBe(true);
    expect(canDownloadCatchup(m3u(undefined), 'm3u')).toBe(false);
  });

  it('never queues a link that would stream on, whatever the caller offered', async () => {
    rpcMock.handlers['parental.status'] = () => ({ enabled: false, mode: 'hide', unlocked: false, hasPin: false });
    const now = Date.now();
    await expect(
      catchupDownloadArgs(m3u(undefined), 'm3u', program('Old', now - 2 * HOUR, now - HOUR), { now, subtitle: 'Old', notFileMessage: 'not a file' }),
    ).rejects.toThrow('not a file');
  });
});
