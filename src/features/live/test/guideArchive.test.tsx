import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Link } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CatchupInfo, CatchupOverride, Channel, ItemRef } from '@/api/types';
import { buildCatchupOverride, catchupDraftFrom, emptyCatchup, type CatchupDraft, type DraftErrors } from '@/features/sources/lib/draft';

import { ArchivePage } from '../components/ArchivePage';
import { loadArchiveDay } from '../hooks/useArchiveDay';
import {
  archiveDayCount,
  archiveDays,
  archiveHourSlots,
  archivePath,
  archiveProgramState,
  canBrowseArchive,
  dayRange,
  dayStart,
  MAX_ARCHIVE_DAYS,
  programsInDay,
} from '../lib/archive';
import { type CatchupChannel, resolveM3uCatchupUrl } from '../lib/catchup';
import { HOUR, MINUTE } from '../lib/epgTime';
import { hasAiring, markFromProvider, needsFallback, shortEpgEnabled } from '../lib/shortEpg';
import { lastHeader, recorded, usePlayerStore } from './fakes';
import { installDomStubs, makeChannel, program, renderAt, settings } from './harness';

configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 30_000 });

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
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined }));
vi.mock('@/ui', async (orig) => ({ ...(await orig<object>()), ...(await import('./fakes')) }));
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));
// The archive download asks the parental gate first; nothing is locked here.
vi.mock('@/features/parental/gate', async (orig) => ({ ...(await orig<object>()), ensureUnlocked: async () => true }));

// ---------------------------------------------------------------------------
// Shared catch-up URL table (core runs the same file in catchup::m3u::tests)
// ---------------------------------------------------------------------------

interface UrlCase {
  name: string;
  url: string;
  archive: boolean;
  catchup: CatchupInfo | null;
  override?: CatchupOverride;
  effective?: { archive: boolean; catchup: CatchupInfo | null };
  start: number;
  end: number;
  now: number;
  expected: string | null;
}

const CASES: UrlCase[] = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', '..', 'fixtures', 'catchup-url-cases.json'), 'utf8'));

describe('shared catch-up URL table', () => {
  it('has plain and override cases', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(10);
    expect(CASES.some((c) => c.override)).toBe(true);
  });

  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    // Core applies overrides when channels are read; the UI gets the effective channel.
    const shape = c.effective ?? { archive: c.archive, catchup: c.catchup };
    const channel: CatchupChannel = {
      url: c.url,
      archive: shape.archive ? { enabled: true } : undefined,
      catchup: shape.catchup ?? undefined,
    };
    expect(resolveM3uCatchupUrl(channel, { start: c.start, end: c.end, now: c.now })).toBe(c.expected);
  });

  it('round-trips every override through the edit dialog draft', () => {
    for (const c of CASES) {
      if (!c.override) continue;
      const errors: DraftErrors = {};
      expect(buildCatchupOverride(catchupDraftFrom(c.override), errors)).toEqual(c.override);
      expect(errors).toEqual({});
    }
  });
});

describe('catch-up override draft', () => {
  const build = (type: CatchupDraft['type'], template = '', days = '') => {
    const errors: DraftErrors = {};
    return { value: buildCatchupOverride({ ...emptyCatchup(), type, template, days }, errors), errors };
  };

  it('keeps the playlist when no type is chosen', () => {
    expect(build('').value).toBeUndefined();
  });

  it('none carries nothing else', () => {
    expect(build('none', 'http://x/{utc}', '4').value).toEqual({ type: 'none' });
  });

  it('trims the template and parses days', () => {
    expect(build('shift', '  ?utc={utc}  ', ' 7 ').value).toEqual({ type: 'shift', template: '?utc={utc}', days: 7 });
  });

  it('rejects days outside 1..366 and control characters', () => {
    expect(build('shift', '', '0').errors).toEqual({ 'm3u.catchup.days': 'errorCatchupDays' });
    expect(build('shift', '', '367').errors).toEqual({ 'm3u.catchup.days': 'errorCatchupDays' });
    expect(build('shift', '', '2.5').errors).toEqual({ 'm3u.catchup.days': 'errorCatchupDays' });
    expect(build('shift', 'a\tb').errors).toEqual({ 'm3u.catchup.template': 'errorCatchupTemplate' });
    expect(build('shift', 'x'.repeat(2049)).errors).toEqual({ 'm3u.catchup.template': 'errorCatchupTemplate' });
  });
});

// ---------------------------------------------------------------------------
// Day and programme logic
// ---------------------------------------------------------------------------

const ch = (patch: Partial<Channel> = {}): Channel => ({ ...makeChannel(0), ...patch });

describe('archive days', () => {
  const now = new Date(2026, 9, 12, 15, 30).getTime();

  it('counts whole days from the archive length, the playlist, or a default', () => {
    expect(archiveDayCount(ch({ archive: { enabled: true, durationHours: 72 } }))).toBe(3);
    expect(archiveDayCount(ch({ archive: { enabled: true, durationHours: 49 } }))).toBe(3);
    expect(archiveDayCount(ch({ archive: { enabled: true }, catchup: { type: 'shift', days: 5 } }))).toBe(5);
    expect(archiveDayCount(ch({ archive: { enabled: true } }))).toBe(1);
    expect(archiveDayCount(ch({ archive: { enabled: true, durationHours: 24 * 400 } }))).toBe(MAX_ARCHIVE_DAYS);
  });

  it('lists today first, then back to the oldest day the archive reaches', () => {
    const days = archiveDays(now, 2);
    expect(days).toEqual([new Date(2026, 9, 12).getTime(), new Date(2026, 9, 11).getTime(), new Date(2026, 9, 10).getTime()]);
    expect(dayStart(now)).toBe(days[0]);
    expect(dayRange(days[1]!)).toEqual({ start: new Date(2026, 9, 11).getTime(), end: new Date(2026, 9, 12).getTime() });
  });

  it('orders, dedupes and clips programmes to the day', () => {
    const { start, end } = dayRange(dayStart(now));
    const a = program('A', start + HOUR, start + 2 * HOUR);
    const dup = program('A again', start + HOUR, start + 2 * HOUR);
    const before = program('Yesterday', start - 2 * HOUR, start - HOUR);
    const across = program('Across midnight', start - HOUR, start + HOUR);
    const empty = program('Empty', start + 3 * HOUR, start + 3 * HOUR);
    expect(programsInDay([a, before, empty, dup, across], start, end).map((p) => p.title)).toEqual(['Across midnight', 'A']);
  });

  it('builds an encoded route and hides the archive for radio or channels without one', () => {
    expect(archivePath({ sourceId: 'a b', itemId: '1/2' })).toBe('/live/archive/a%20b/1%2F2');
    expect(canBrowseArchive(ch(), 'xtream')).toBe(true);
    expect(canBrowseArchive(ch({ isRadio: true }), 'xtream')).toBe(false);
    expect(canBrowseArchive(ch({ archive: undefined }), 'xtream')).toBe(false);
    expect(canBrowseArchive(ch(), undefined)).toBe(false);
  });
});

describe('archive hour slots', () => {
  const now = new Date(2026, 9, 12, 15, 30).getTime();
  const title = (t: number) => `slot ${new Date(t).getHours()}`;

  it('covers the day up to the airing hour, inside the archive window', () => {
    const { start, end } = dayRange(dayStart(now));
    const slots = archiveHourSlots(start, end, now, ch({ archive: { enabled: true, durationHours: 5 } }), title);
    // 10:30 is the window's start: 11:00 is the first whole hour in it; 15:00 airs now.
    expect(slots.map((s) => s.title)).toEqual(['slot 11', 'slot 12', 'slot 13', 'slot 14', 'slot 15']);
    expect(slots[0]).toMatchObject({ start: new Date(start + 11 * HOUR).toISOString(), end: new Date(start + 12 * HOUR).toISOString() });
  });

  it('uses whole archive days without a length, and offers nothing past the window', () => {
    const yesterday = dayRange(archiveDays(now, 2)[1]!);
    const older = dayRange(archiveDays(now, 2)[2]!);
    const playlist = ch({ archive: { enabled: true }, catchup: { type: 'shift', days: 1 } });
    expect(archiveHourSlots(yesterday.start, yesterday.end, now, playlist, title)).toHaveLength(8); // 16:00 to 23:00
    expect(archiveHourSlots(older.start, older.end, now, playlist, title)).toEqual([]);
  });
});

describe('archive programme states', () => {
  const now = new Date(2026, 9, 12, 15, 30).getTime();
  const arch = ch({ archive: { enabled: true, durationHours: 48 } });

  it('past in the window plays, airing starts over, future and expired are disabled', () => {
    expect(archiveProgramState(program('past', now - 2 * HOUR, now - HOUR), arch, 'xtream', now)).toBe('playable');
    expect(archiveProgramState(program('now', now - 10 * MINUTE, now + 20 * MINUTE), arch, 'xtream', now)).toBe('airing');
    expect(archiveProgramState(program('later', now + HOUR, now + 2 * HOUR), arch, 'xtream', now)).toBe('future');
    expect(archiveProgramState(program('old', now - 50 * HOUR, now - 49 * HOUR), arch, 'xtream', now)).toBe('expired');
  });

  it('an airing programme the archive cannot replay is watched live', () => {
    expect(archiveProgramState(program('now', now - 10 * MINUTE, now + 20 * MINUTE), ch({ archive: undefined }), 'xtream', now)).toBe('live');
  });
});

describe('short EPG helpers', () => {
  const now = Date.UTC(2026, 9, 12, 12);
  const p = program('News', now - HOUR, now + HOUR);

  it('runs only for Xtream while the setting is on', () => {
    expect(shortEpgEnabled('xtream', undefined)).toBe(true);
    expect(shortEpgEnabled('xtream', settings())).toBe(true);
    expect(shortEpgEnabled('xtream', settings({ epgShortFallback: false }))).toBe(false);
    expect(shortEpgEnabled('stalker', settings())).toBe(false);
    expect(shortEpgEnabled('m3u', settings())).toBe(false);
  });

  it('tags provider programmes and spots the gaps', () => {
    expect(markFromProvider([p])[0]).toEqual({ ...p, fromProvider: true });
    expect(hasAiring([p], now)).toBe(true);
    expect(hasAiring([p], now + 2 * HOUR)).toBe(false);
    expect(hasAiring(undefined, now)).toBe(false);
    expect(needsFallback(undefined)).toBe(true);
    expect(needsFallback({ next: p })).toBe(true);
    expect(needsFallback({ now: p })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Where a day's programmes come from
// ---------------------------------------------------------------------------

const REF: ItemRef = { sourceId: 'src1', contentType: 'live', itemId: 'c0' };

describe('loadArchiveDay', () => {
  const day = new Date(2026, 9, 11).getTime();
  const { start, end } = dayRange(day);
  const inDay = program('Evening news', start + 18 * HOUR, start + 19 * HOUR);
  const base = { ref: REF, start, end, offsetMinutes: 0, isToday: false, shortEpg: true } as const;

  beforeEach(() => {
    for (const k of Object.keys(rpcMock.handlers)) delete rpcMock.handlers[k];
    rpcMock.calls.length = 0;
  });
  const cmds = () => rpcMock.calls.map((c) => c.cmd);

  it('uses XMLTV when it has the day', async () => {
    rpcMock.handlers['epg.programs'] = () => [inDay];
    const list = await loadArchiveDay({ ...base, kind: 'xtream' });
    expect(list).toEqual([inDay]);
    expect(cmds()).toEqual(['epg.programs']);
  });

  it('falls back to the Xtream archive table, tagged as the provider', async () => {
    rpcMock.handlers['epg.programs'] = () => [];
    rpcMock.handlers['catchup.programs'] = () => [inDay];
    const list = await loadArchiveDay({ ...base, kind: 'xtream' });
    expect(list).toEqual([{ ...inDay, fromProvider: true }]);
    expect(cmds()).toEqual(['epg.programs', 'catchup.programs']);
  });

  it("asks the short EPG only for today and only while it is on", async () => {
    rpcMock.handlers['epg.programs'] = () => [];
    rpcMock.handlers['catchup.programs'] = () => [];
    rpcMock.handlers['epg.shortEpg'] = () => [inDay];
    expect(await loadArchiveDay({ ...base, kind: 'xtream' })).toEqual([]);
    expect(await loadArchiveDay({ ...base, kind: 'xtream', isToday: true, shortEpg: false })).toEqual([]);
    expect(cmds()).not.toContain('epg.shortEpg');
    expect(await loadArchiveDay({ ...base, kind: 'xtream', isToday: true })).toEqual([{ ...inDay, fromProvider: true }]);
  });

  it('reads the Stalker portal from the start of the day', async () => {
    rpcMock.handlers['epg.programs'] = () => [];
    rpcMock.handlers['stalker.epg'] = () => [inDay];
    expect(await loadArchiveDay({ ...base, kind: 'stalker' })).toEqual([{ ...inDay, fromProvider: true }]);
    expect(rpcMock.calls[1]).toEqual({ cmd: 'stalker.epg', args: { ref: REF, limit: 50, from: new Date(start).toISOString() } });
  });

  it('M3U has only XMLTV', async () => {
    rpcMock.handlers['epg.programs'] = () => [];
    expect(await loadArchiveDay({ ...base, kind: 'm3u' })).toEqual([]);
    expect(cmds()).toEqual(['epg.programs']);
  });

  it('applies the guide offset to the request and the answer', async () => {
    rpcMock.handlers['epg.programs'] = () => [];
    rpcMock.handlers['catchup.programs'] = () => [program('Late', start + 17 * HOUR, start + 18 * HOUR)];
    const list = await loadArchiveDay({ ...base, kind: 'xtream', offsetMinutes: 60 });
    expect(rpcMock.calls[0]?.args).toEqual({ ref: REF, from: new Date(start - HOUR).toISOString(), to: new Date(end - HOUR).toISOString() });
    expect(list[0]?.start).toBe(new Date(start + 18 * HOUR).toISOString());
  });
});

// ---------------------------------------------------------------------------
// Archive page
// ---------------------------------------------------------------------------

describe('ArchivePage', () => {
  const NOW = new Date(2026, 9, 12, 15, 30).getTime();
  const today = dayStart(NOW);
  const yesterday = archiveDays(NOW, 1)[1]!;
  const ROUTE = [
    { path: '/live/archive/:sourceId/:channelId', element: <ArchivePage /> },
    { path: '/s/:sourceId/live', element: <p>Live TV itself</p> },
  ];

  beforeAll(() => installDomStubs());
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
    for (const k of Object.keys(rpcMock.handlers)) delete rpcMock.handlers[k];
    rpcMock.calls.length = 0;
    recorded.playSource.length = 0;
    recorded.playItem.length = 0;
    usePlayerStore.setState({ source: undefined });
    rpcMock.handlers['settings.get'] = () => settings();
    rpcMock.handlers['sources.get'] = () => ({ id: 'src1', kind: 'xtream', name: 'Panel' });
    rpcMock.handlers['catalog.item'] = () => ch({ archive: { enabled: true, durationHours: 30 } });
    rpcMock.handlers['epg.programs'] = (a) => {
      const from = new Date((a as { from: string }).from).getTime();
      if (from !== today) return [];
      return [
        { ...program('Morning show', NOW - 3 * HOUR, NOW - 2 * HOUR), description: 'An expedition to the most remote corners of the planet.' },
        { ...program('Matinee', NOW - 30 * MINUTE, NOW + 30 * MINUTE), description: 'A film in the afternoon.' },
        { ...program('Late film', NOW + 2 * HOUR, NOW + 4 * HOUR), description: 'Later tonight.' },
      ];
    };
    rpcMock.handlers['catchup.programs'] = () => [program('Old match', yesterday + 20 * HOUR, yesterday + 22 * HOUR)];
    rpcMock.handlers['epg.shortEpg'] = () => [];
    rpcMock.handlers['xtream.catchupUrl'] = () => ({ url: 'http://arc/x.ts', kind: 'mpegts', title: 'x', isLive: false, isRadio: false });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  // The programme rows (a finished programme also has its Download button).
  const rows = async () =>
    within(await screen.findByTestId('archive-programs'))
      .getAllByRole('button')
      .filter((b) => b.hasAttribute('data-state'));
  const rowOf = async (title: string) => (await rows()).find((r) => r.textContent.includes(title))!;
  const tabs = async () => within(await screen.findByTestId('archive-days')).getAllByRole('tab');
  const playing = (title: string, start: number, seconds = 3600) =>
    usePlayerStore.setState({
      source: {
        url: 'http://arc/x.ts', kind: 'direct', title: 'Channel 0', subtitle: title, ref: REF,
        catchupProgramStart: new Date(start).toISOString(), durationSeconds: seconds, isLive: false, isRadio: false,
      },
    });

  it('lists the days, and of today what is on, then what was on with the latest first, then what is still to come', async () => {
    renderAt('/live/archive/src1/c0', ROUTE);
    // 30 h of archive: today plus two days back.
    expect((await tabs()).map((t) => t.textContent)).toEqual(['Today', 'Yesterday', expect.any(String)]);
    expect((await tabs())[0]?.getAttribute('aria-selected')).toBe('true');
    const list = await rows();
    expect(list.map((r) => r.getAttribute('data-state'))).toEqual(['airing', 'playable', 'future']);
    expect(within(list[0]!).getByText('Start over')).toBeTruthy();
    expect(within(list[1]!).getByText('Watch')).toBeTruthy();
    expect(list[2]?.getAttribute('aria-disabled')).toBe('true');
    expect(within(screen.getByRole('list', { name: 'Up next' })).getByText('Late film')).toBeTruthy();
    // What is on holds the list's one Tab stop.
    expect(list.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  });

  it('opens at its top: what is on needs no scrolling to (L1-live-11, L1-visual-5)', async () => {
    const intoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      renderAt('/live/archive/src1/c0', ROUTE);
      expect((await rows())[0]!.textContent).toContain('Matinee');
      expect(intoView).not.toHaveBeenCalled();
    } finally {
      intoView.mockRestore();
    }
  });

  it('plays a past programme from the archive and ignores future ones', async () => {
    renderAt('/live/archive/src1/c0', ROUTE);
    fireEvent.click(await rowOf('Late film'));
    fireEvent.click(await rowOf('Morning show'));
    await waitFor(() => expect(recorded.playSource).toHaveLength(1));
    expect(recorded.playSource[0]).toMatchObject({ url: 'http://arc/x.ts', subtitle: 'Morning show', catchupProgramStart: new Date(NOW - 3 * HOUR).toISOString(), isLive: false });
    const call = rpcMock.calls.find((c) => c.cmd === 'xtream.catchupUrl');
    expect(call?.args).toMatchObject({ ref: REF, start: new Date(NOW - 3 * HOUR).toISOString(), durationMinutes: 60 });
  });

  it('downloads a finished programme from its archive URL, under the channel', async () => {
    rpcMock.handlers['downloads.start'] = () => ({ id: 1 });
    renderAt('/live/archive/src1/c0', ROUTE);
    await rows();
    // Only the finished programme offers it: the airing one is still growing.
    const buttons = within(screen.getByTestId('archive-programs')).getAllByTestId('archive-download');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.getAttribute('aria-label')).toBe('Download Morning show');
    fireEvent.click(buttons[0]!);
    await waitFor(() => expect(rpcMock.calls.some((c) => c.cmd === 'downloads.start')).toBe(true));
    const args = rpcMock.calls.find((c) => c.cmd === 'downloads.start')!.args as Record<string, unknown>;
    expect(args).toMatchObject({
      ref: REF,
      episodeId: `catchup:${new Date(NOW - 3 * HOUR).toISOString()}`,
      url: 'http://arc/x.ts',
    });
    expect(String(args.subtitle)).toMatch(/^Morning show · /);
    expect(String(args.fileNameHint)).toMatch(/ - Morning show - .*\.ts$/);
    expect(recorded.playSource).toHaveLength(0);
  });

  it('moves through programmes with the arrows and days with the tab keys', async () => {
    renderAt('/live/archive/src1/c0', ROUTE);
    const list = await rows();
    list[0]!.focus();
    fireEvent.keyDown(list[0]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(list[1]);
    fireEvent.keyDown(list[1]!, { key: 'End' });
    expect(document.activeElement).toBe(list[2]);
    // Past the last one the key is the page's.
    expect(fireEvent.keyDown(list[2]!, { key: 'ArrowDown' })).toBe(true);
    expect(document.activeElement).toBe(list[2]);

    const days = await tabs();
    days[0]!.focus();
    fireEvent.keyDown(days[0]!, { key: 'ArrowRight' });
    expect(days[1]?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(days[1]);
    // Yesterday has no XMLTV: the panel's archive table fills it, marked as the provider's.
    await waitFor(() => expect(within(screen.getByTestId('archive-programs')).getByText('Old match')).toBeTruthy());
    expect(screen.getByText("These programmes come from the provider's own guide.")).toBeTruthy();
  });

  it('offers hourly slots on a day without any guide, played from their start (F-ARCHIVE-SLOTS)', async () => {
    rpcMock.handlers['catchup.programs'] = () => [];
    renderAt('/live/archive/src1/c0', ROUTE);
    await rows();
    fireEvent.click((await tabs())[1]!);
    expect(await screen.findByTestId('archive-slots-note')).toBeTruthy();
    const list = await rows();
    // 30 h of archive from 15:30: yesterday from 23:00 back to 10:00 (09:00 starts before the window).
    expect(list).toHaveLength(14);
    expect(list.every((r) => r.getAttribute('data-state') === 'playable')).toBe(true);
    fireEvent.click(list.at(-1)!);
    await waitFor(() => expect(rpcMock.calls.some((c) => c.cmd === 'xtream.catchupUrl')).toBe(true));
    expect(rpcMock.calls.find((c) => c.cmd === 'xtream.catchupUrl')!.args).toEqual({
      ref: REF,
      start: new Date(yesterday + 10 * HOUR).toISOString(),
      durationMinutes: 60,
    });
  });

  it('says when a day has nothing, not even archive hours', async () => {
    rpcMock.handlers['catchup.programs'] = () => [];
    renderAt('/live/archive/src1/c0', ROUTE);
    await rows();
    // Two days back is past the 30 h window: no slot can play there.
    fireEvent.click((await tabs())[2]!);
    expect(await screen.findByText('Nothing listed for this day')).toBeTruthy();
  });

  it('marks the programme it plays, and offers the way back to the live channel (LG-09)', async () => {
    renderAt('/live/archive/src1/c0', ROUTE);
    expect((await screen.findByTestId('archive-live')).textContent).toBe('Watch live');
    fireEvent.click(await rowOf('Morning show'));
    await waitFor(() => expect(recorded.playSource).toHaveLength(1));
    // The fake player now holds the catch-up: its row says so.
    await waitFor(async () => expect((await rowOf('Morning show')).getAttribute('aria-current')).toBe('true'));
    expect(within(await rowOf('Morning show')).getByTestId('archive-playing')).toBeTruthy();
    expect(screen.getByTestId('archive-airing').textContent).toBe('Watching: Morning show');
    expect(screen.getByTestId('archive-live').textContent).toBe('Back to live');
    fireEvent.click(screen.getByTestId('archive-live'));
    await waitFor(() => expect(recorded.playItem).toEqual([expect.objectContaining({ ref: REF, isLive: true })]));
  });

  it('marks a catch-up programme started from another guide view', async () => {
    playing('Morning show', NOW - 3 * HOUR);
    renderAt('/live/archive/src1/c0', ROUTE);
    expect((await rowOf('Morning show')).getAttribute('aria-current')).toBe('true');
    expect((await rowOf('Matinee')).hasAttribute('data-playing')).toBe(false);
    // It holds the list's Tab stop, so the keyboard starts from it.
    expect((await rowOf('Morning show')).tabIndex).toBe(0);
    expect(screen.queryByRole('button', { name: 'Watch live' })).toBeNull();
  });

  it('opens on the playing catch-up day and programme instead of the live day', async () => {
    playing('Old match', yesterday + 20 * HOUR, 2 * 3600);
    renderAt('/live/archive/src1/c0', ROUTE);
    const days = await tabs();
    await waitFor(() => expect(days[1]?.getAttribute('aria-selected')).toBe('true'));
    const list = await rows();
    expect(list[0]?.getAttribute('aria-current')).toBe('true');
    expect(list[0]?.textContent).toContain('Old match');
    expect(screen.getByTestId('archive-airing').textContent).toBe('Watching: Old match');
  });

  it('adds the playing date beyond the listed archive days and shows its programme without guide data', async () => {
    rpcMock.handlers['catchup.programs'] = () => [];
    playing('Five days ago', NOW - 5 * 24 * HOUR);
    renderAt('/live/archive/src1/c0', ROUTE);
    const days = await tabs();
    expect(days).toHaveLength(4);
    expect(days[3]?.getAttribute('aria-selected')).toBe('true');
    const list = await rows();
    expect(list).toHaveLength(1);
    expect(list[0]?.textContent).toContain('Five days ago');
    expect(list[0]?.getAttribute('aria-current')).toBe('true');
    expect(within(list[0]!).getByTestId('archive-playing')).toBeTruthy();
    expect(list[0]?.textContent).not.toContain('No longer in catch-up');
    expect(screen.getByTestId('archive-airing').textContent).toBe('Watching: Five days ago');
    // Browsing Today remains possible without changing the programme playing in the player.
    fireEvent.click(days[0]!);
    await waitFor(() => expect(days[0]?.getAttribute('aria-selected')).toBe('true'));
    expect(screen.getByTestId('archive-airing').textContent).toBe('Watching: Five days ago');
  });

  it('offers no download for an M3U archive that would stream on into live (FW-ARCHIVE-DOWNLOAD-UNBOUNDED)', async () => {
    rpcMock.handlers['sources.get'] = () => ({ id: 'src1', kind: 'm3u', name: 'Playlist' });
    // No catch-up type: the `shift` form, ?utc=<start>&lutc=<now>, which has no end.
    rpcMock.handlers['catalog.item'] = () => ch({ url: 'http://host/live/c0.ts', archive: { enabled: true, durationHours: 30 } });
    renderAt('/live/archive/src1/c0', ROUTE);
    expect((await rowOf('Morning show')).getAttribute('data-state')).toBe('playable');
    expect(screen.queryByTestId('archive-download')).toBeNull();
  });

  it('explains a channel without an archive and a missing channel, with the way back', async () => {
    rpcMock.handlers['catalog.item'] = () => ch({ archive: undefined });
    renderAt('/live/archive/src1/c0', ROUTE);
    expect(await screen.findByText('No catch-up for this channel')).toBeTruthy();
    // No channel on top, so the page's title is the bar's to show.
    expect(lastHeader()).toMatchObject({ title: 'Channel 0', bare: false, back: { label: 'Live TV' } });
    cleanup();

    rpcMock.handlers['catalog.item'] = () => {
      throw Object.assign(new Error('gone'), { code: 'not_found' });
    };
    renderAt('/live/archive/src1/c0', ROUTE);
    expect(await screen.findByText('Channel not found')).toBeTruthy();
    expect(lastHeader()).toMatchObject({ bare: false, back: { label: 'Live TV' } });
  });

  it("a row says what the programme is about and what a press does; its Download is a button of its own", async () => {
    renderAt('/live/archive/src1/c0', ROUTE);
    const past = await rowOf('Morning show');
    const about = within(past).getByTestId('archive-description');
    expect(about.textContent).toBe('An expedition to the most remote corners of the planet.');
    expect(about.className).toContain('line-clamp-2');
    const download = within(past.closest('li')!).getByTestId('archive-download');
    expect(past.contains(download)).toBe(false);
    // They are one stop for Tab, with the row.
    expect([past.tabIndex, download.tabIndex]).toEqual([-1, -1]);
    fireEvent.click(within(past).getByText('Watch'));
    await waitFor(() => expect(recorded.playSource).toHaveLength(1));
  });

  it('a programme that cannot play steps back as a whole: its description is no brighter than its title', async () => {
    renderAt('/live/archive/src1/c0', ROUTE);
    const future = await rowOf('Late film');
    expect(future.className).toContain('text-fg-subtle');
    const about = within(future).getByTestId('archive-description');
    expect(about.className).toContain('text-fg-subtle');
    expect(about.className).not.toContain('text-fg-muted');
    // A playable row keeps the muted tone under its brighter title.
    expect(within(await rowOf('Morning show')).getByTestId('archive-description').className).toContain('text-fg-muted');
  });

  it('names the channel once, on top, with how far back it goes, its source, what is on and Start over', async () => {
    renderAt('/live/archive/src1/c0', ROUTE);
    await screen.findByTestId('archive-programs');
    // The bar has the way back; the name is the page's own.
    expect(lastHeader()).toMatchObject({ title: 'Channel 0', subtitle: 'Catch-up: 2 days · Panel', bare: true });
    expect(screen.getAllByText('Channel 0', { selector: 'p' })).toHaveLength(1);
    expect(screen.getByText('Catch-up: 2 days')).toBeTruthy();
    expect(screen.getByText('Panel')).toBeTruthy();
    expect(screen.getByTestId('archive-airing').textContent).toBe('Now: Matinee · 30m left');
    expect(screen.getByRole('button', { name: 'Watch live' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    await waitFor(() => expect(recorded.playSource).toEqual([expect.objectContaining({ subtitle: 'Matinee', isLive: false })]));
  });

  it('leads back to Live TV when it was opened by its address', async () => {
    renderAt('/live/archive/src1/c0', ROUTE);
    await screen.findByTestId('archive-programs');
    expect(lastHeader()?.back?.label).toBe('Live TV');
    act(() => lastHeader()!.back!.onClick());
    expect(await screen.findByText('Live TV itself')).toBeTruthy();
  });

  it('leads back to the page it was opened from, and names it', async () => {
    const opener = (path: string) => ({ path, element: <Link to="/live/archive/src1/c0" state={{ from: `${path}?source=src1` }}>{`From ${path}`}</Link> });
    renderAt('/epg?source=src1', [...ROUTE, opener('/epg')]);
    fireEvent.click(screen.getByRole('link', { name: 'From /epg' }));
    await screen.findByTestId('archive-programs');
    expect(lastHeader()?.back?.label).toBe('TV guide');
    act(() => lastHeader()!.back!.onClick());
    expect(await screen.findByRole('link', { name: 'From /epg' })).toBeTruthy();
  });
});
