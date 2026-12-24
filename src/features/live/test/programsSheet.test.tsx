/**
 * The programmes of one channel, over the page: what was on this evening where it can be watched again,
 * what is on, and what comes.
 */
import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, EpgProgram } from '@/api/types';
import { useToastStore } from '@/ui';

import { MINUTE } from '../lib/epgTime';
import { ProgramsSheet } from '../page/ProgramsSheet';
import { answers, asked, group, handlers, hold, refOf } from './core';
import { recorded, usePlayerStore } from './fakes';
import { installDomStubs, makeChannel, program, renderAt, settings } from './harness';

vi.mock('@/api/transport', async () => (await import('./core')).transport);
vi.mock('@/api/events', async () => (await import('./core')).events);
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));
const gate = vi.hoisted(() => ({ asked: [] as unknown[] }));
vi.mock('@/features/parental/gate', async (orig) => ({
  ...(await orig<object>()),
  ensureUnlocked: async (items: unknown[]) => {
    gate.asked.push(...items);
    return true;
  },
}));

/** Ten past eight in the evening. */
const NOW = new Date(2026, 5, 10, 20, 10).getTime();
const at = (hours: number, minutes = 0) => new Date(2026, 5, 10, hours, minutes).getTime();
/** With an archive of two days (`makeChannel`), and without one. */
const ARCHIVED = makeChannel(1);
const PLAIN = makeChannel(5);
const EVENING = [
  program('Tea time', at(17), at(18, 30)),
  program('The quiz', at(18, 30), at(20)),
  program('Evening News', at(20), at(20, 45)),
  program('The film', at(20, 45), at(23)),
  program('Night owls', at(25), at(26)),
];

const watched: Channel[] = [];
const mapped: Channel[] = [];
let lock: (locked: boolean) => void;
function Sheet({ of }: { of: Channel }) {
  const [channel, setChannel] = useState<Channel | null>(of);
  const [locked, setLocked] = useState(false);
  lock = setLocked;
  return (
    <ProgramsSheet
      channel={channel}
      kind="xtream"
      locked={locked}
      now={NOW}
      guideHref="/epg?source=src1&focus=c1"
      from="/s/src1/live"
      onClose={() => setChannel(null)}
      onWatch={(c) => watched.push(c)}
      onMapGuide={(c) => mapped.push(c)}
    />
  );
}
async function open(channel: Channel, guide: (ask: { from: string; to: string }) => EpgProgram[] = () => EVENING) {
  handlers['epg.programs'] = guide;
  renderAt('/', [{ path: '*', element: <Sheet of={channel} /> }]);
  return screen.findByTestId('programs-sheet');
}
const rows = (sheet: HTMLElement) => [...sheet.querySelectorAll<HTMLElement>('[data-when]')];
const row = async (sheet: HTMLElement, title: string) => (await within(sheet).findByText(title)).closest<HTMLElement>('[data-when]')!;
const closed = () => waitFor(() => expect(screen.queryByTestId('programs-sheet')).toBeNull());

vi.setConfig({ testTimeout: 15_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 5000 });
});
beforeEach(() => {
  answers([ARCHIVED, PLAIN], [group('g1', 'News', 2)], settings());
  handlers['xtream.catchupUrl'] = () => ({ url: 'http://portal.test/archive.ts', kind: 'direct', title: '', isLive: false, isRadio: false });
  usePlayerStore.setState({ source: undefined, zapContext: undefined });
  useToastStore.setState({ toasts: [] });
  recorded.playSource.length = 0;
  recorded.wentOn.length = 0;
  watched.length = 0;
  mapped.length = 0;
  gate.asked.length = 0;
});
afterEach(cleanup);

describe('the programmes of a channel', () => {
  it('are read once, from this evening to tomorrow, and open on what is on', async () => {
    const sheet = await open(ARCHIVED);
    expect(await within(sheet).findByRole('heading', { name: 'Programmes on Channel 1' })).toBeTruthy();
    await row(sheet, 'Evening News');
    expect(rows(sheet).map((r) => [r.dataset['when'], within(r).getByTitle(/./).textContent])).toEqual([
      ['past', 'Tea time'],
      ['past', 'The quiz'],
      ['now', 'Evening News'],
      ['future', 'The film'],
      ['future', 'Night owls'],
    ]);
    // Enter watches what is on.
    await waitFor(() => expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Watch live' })));
    const [ask, ...more] = asked<{ ref: unknown; from: string; to: string }>('epg.programs');
    expect(more).toEqual([]);
    expect(ask).toEqual({ ref: refOf('c1'), from: new Date(at(14)).toISOString(), to: new Date(at(44)).toISOString() });
    // What starts after midnight stands under its day.
    const days = within(sheet).getAllByRole('heading', { level: 3 });
    expect(days).toHaveLength(1);
    expect(days[0]!.textContent).toMatch(/^tomorrow/i);
    expect(days[0]!.compareDocumentPosition(await row(sheet, 'Night owls')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(days[0]!.compareDocumentPosition(await row(sheet, 'The film')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it('begin with what is on where nothing can be watched again', async () => {
    const sheet = await open(PLAIN);
    await row(sheet, 'Evening News');
    expect(rows(sheet).map((r) => r.dataset['when'])).toEqual(['now', 'future', 'future']);
    expect(asked<{ from: string }>('epg.programs')[0]!.from).toBe(new Date(at(20)).toISOString());
    expect(within(sheet).queryByRole('button', { name: 'Start over' })).toBeNull();
    expect(within(sheet).queryByRole('link', { name: 'Browse catch-up' })).toBeNull();
    expect(within(sheet).getByRole('link', { name: 'TV guide' }).getAttribute('href')).toBe('/epg?source=src1&focus=c1');
  });

  it('leave out what the archive no longer has', async () => {
    const short = { ...ARCHIVED, archive: { enabled: true, durationHours: 2 } };
    const sheet = await open(short);
    await row(sheet, 'Evening News');
    expect(within(sheet).queryByText('Tea time')).toBeNull();
    expect(rows(sheet).map((r) => r.dataset['when'])).toEqual(['past', 'now', 'future', 'future']);
  });
});

describe('under an offset of the guide', () => {
  /** A guide that only answers for the window it is asked about, like the core, at its own times. */
  const windowed = (all: EpgProgram[]) => ({ from, to }: { from: string; to: string }) => all.filter((p) => p.end > from && p.start < to);

  it.each([
    ['later', 300],
    ['earlier', -720],
  ])('the programmes stand at the times the app shows, %s than the guide has them', async (_, offset) => {
    handlers['settings.get'] = () => settings({ epgOffsetMinutes: offset });
    const own = EVENING.map((p) => program(p.title, Date.parse(p.start) - offset * MINUTE, Date.parse(p.end) - offset * MINUTE));
    const sheet = await open(PLAIN, windowed(own));
    expect((await row(sheet, 'Evening News')).dataset['when']).toBe('now');
    expect(rows(sheet).map((r) => within(r).getByTitle(/./).textContent)).toEqual(['Evening News', 'The film', 'Night owls']);
    expect(asked<{ from: string }>('epg.programs').at(-1)!.from).toBe(new Date(at(20) - offset * MINUTE).toISOString());
  });
});

describe('from the sheet', () => {
  it('what was on plays from the archive, once for a double click, and the sheet goes', async () => {
    const sheet = await open(ARCHIVED);
    const again = within(await row(sheet, 'The quiz')).getByRole('button', { name: 'Watch: The quiz' });
    fireEvent.click(again, { detail: 1 });
    fireEvent.click(again, { detail: 2 });
    fireEvent.dblClick(again, { detail: 2 });
    await waitFor(() => expect(recorded.playSource).toHaveLength(1));
    expect(asked('xtream.catchupUrl')).toEqual([{ ref: refOf('c1'), start: new Date(at(18, 30)).toISOString(), durationMinutes: 90 }]);
    expect(recorded.playSource[0]).toMatchObject({ title: 'Channel 1', subtitle: 'The quiz', catchupProgramStart: new Date(at(18, 30)).toISOString(), isLive: false });
    await closed();
    expect(watched).toEqual([]);
  });

  it('what is on starts over from its beginning, or is watched live', async () => {
    let sheet = await open(ARCHIVED);
    fireEvent.click(within(await row(sheet, 'Evening News')).getByRole('button', { name: 'Start over' }));
    await waitFor(() => expect(recorded.playSource).toHaveLength(1));
    expect(recorded.playSource[0]).toMatchObject({ subtitle: 'Evening News', catchupProgramStart: new Date(at(20)).toISOString() });
    await closed();
    cleanup();

    sheet = await open(ARCHIVED);
    fireEvent.click(within(await row(sheet, 'Evening News')).getByRole('button', { name: 'Watch live' }));
    expect(watched.map((c) => c.name)).toEqual(['Channel 1']);
    await closed();
  });

  it('what plays from the archive goes on, without another link; Start over asks for one', async () => {
    const plays = (hour: number, minute = 0) => {
      const start = new Date(at(hour, minute)).toISOString();
      usePlayerStore.setState({ source: { url: 'x', kind: 'direct', title: 'Channel 1', ref: refOf('c1'), isLive: false, isRadio: false, catchupProgramStart: start } });
    };
    plays(18, 30);
    let sheet = await open(ARCHIVED);
    fireEvent.click(within(await row(sheet, 'The quiz')).getByRole('button', { name: 'Watch: The quiz' }));
    await waitFor(() => expect(recorded.wentOn).toEqual([expect.objectContaining({ subtitle: 'The quiz' })]));
    await closed();
    cleanup();
    expect(asked('xtream.catchupUrl')).toEqual([]);

    plays(20);
    sheet = await open(ARCHIVED);
    fireEvent.click(within(await row(sheet, 'Evening News')).getByRole('button', { name: 'Start over' }));
    await waitFor(() => expect(recorded.playSource).toEqual([expect.objectContaining({ subtitle: 'Evening News' })]));
    expect(asked('xtream.catchupUrl')).toHaveLength(1);
  });

  it('a programme that cannot be played says so', async () => {
    handlers['xtream.catchupUrl'] = () => {
      throw new Error('no archive');
    };
    const sheet = await open(ARCHIVED);
    fireEvent.click(within(await row(sheet, 'The quiz')).getByRole('button', { name: 'Watch: The quiz' }));
    await waitFor(() => expect(useToastStore.getState().toasts.map((t) => t.title)).toEqual([expect.stringMatching(/^Couldn't open this catch-up programme/)]));
    expect(recorded.playSource).toEqual([]);
  });

  it('what is to come can be recorded or be reminded of', async () => {
    handlers['reminders.add'] = (args) => ({ ...(args as object), id: 'r1' });
    const sheet = await open(PLAIN);
    fireEvent.click(within(await row(sheet, 'The film')).getByRole('button', { name: /remind/i }));
    await waitFor(() => expect(asked('reminders.add')).toEqual([expect.objectContaining({ ref: refOf('c5'), channelName: 'Channel 5', title: 'The film' })]));
  });

  it('the channel that plays has no button to watch it, and its programme is marked', async () => {
    usePlayerStore.setState({ source: { url: 'x', kind: 'hls', title: 'Channel 1', ref: refOf('c1'), isLive: true, isRadio: false } });
    const sheet = await open(ARCHIVED);
    const on = await row(sheet, 'Evening News');
    expect(on.getAttribute('aria-current')).toBe('true');
    expect(within(on).queryByRole('button', { name: 'Watch live' })).toBeNull();
    expect(within(on).getByRole('button', { name: 'Start over' })).toBeTruthy();
    // From the archive, the mark is on what plays.
    act(() => usePlayerStore.setState({ source: { url: 'x', kind: 'direct', title: 'Channel 1', ref: refOf('c1'), isLive: false, isRadio: false, catchupProgramStart: new Date(at(18, 30)).toISOString() } }));
    expect((await row(sheet, 'The quiz')).getAttribute('aria-current')).toBe('true');
    expect(on.getAttribute('aria-current')).toBeNull();
    expect(within(on).getByRole('button', { name: 'Watch live' })).toBeTruthy();
  });
});

describe('without programmes to show', () => {
  it('a locked channel asks for the PIN and says nothing of what is on', async () => {
    const sheet = await open(ARCHIVED);
    await row(sheet, 'Evening News');
    act(() => lock(true));
    expect(within(sheet).getByText('Locked. Enter the PIN to see what is on.')).toBeTruthy();
    expect(within(sheet).queryByText('Evening News')).toBeNull();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Unlock' }));
    expect(gate.asked).toEqual([{ ref: refOf('c1'), categoryId: 'g1', title: 'Channel 1' }]);
    act(() => lock(false));
    expect(await row(sheet, 'Evening News')).toBeTruthy();
  });

  it('a channel without a guide offers to match one', async () => {
    const sheet = await open(PLAIN, () => []);
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Match guide channel' }));
    expect(mapped.map((c) => c.name)).toEqual(['Channel 5']);
    expect(within(sheet).getByRole('link', { name: 'Guide settings' }).getAttribute('href')).toBe('/settings/epg');
  });

  it('a guide on its way keeps their places', async () => {
    handlers['epg.programs'] = () => EVENING;
    const answer = hold('epg.programs');
    renderAt('/', [{ path: '*', element: <Sheet of={PLAIN} /> }]);
    const sheet = await screen.findByTestId('programs-sheet');
    expect(within(sheet).getByRole('status', { name: 'Loading guide' }).getAttribute('aria-busy')).toBe('true');
    expect(within(sheet).queryByText('No guide data')).toBeNull();
    answer();
    expect(await row(sheet, 'Evening News')).toBeTruthy();
    expect(within(sheet).queryByRole('status', { name: 'Loading guide' })).toBeNull();
  });

  it('a guide that cannot be read says so, and is read again on request', async () => {
    let broken = true;
    const sheet = await open(PLAIN, () => {
      if (broken) throw new Error('disk');
      return EVENING;
    });
    expect(await within(sheet).findByText("Couldn't load this channel's guide")).toBeTruthy();
    broken = false;
    fireEvent.click(within(sheet).getByRole('button', { name: 'Try again' }));
    expect(await row(sheet, 'Evening News')).toBeTruthy();
  });
});
