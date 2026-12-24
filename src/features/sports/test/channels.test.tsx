// "Where to watch": every channel that shows a game, with its quality, why it is there and what it can do, and
// the programme a replay or a recording covers.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { StreamMatch } from '../lib/match';
import type { Game } from '../lib/types';
import { ARCHIVED, ESPN, EVENT, MSG, bearsGame, channelsOf, drawnName, h, openReady, player, rpc, setDay, setStreams, strip, usePageSetup } from './pageHarness';

const { TYPICAL_LENGTH_MS } = await import('../lib/espn');
const { formatClock } = await import('@/features/live/lib/epgTime');
const { gameProgram, startOverProgram, streamAction } = await import('../lib/actions');
const { pickDay } = await import('../paths');

const iso = (t: number) => new Date(t).toISOString();
const rows = () => screen.getAllByTestId('sports-stream');
const names = () => rows().map((r) => drawnName(within(r).getByTestId('sports-stream-name')));
const row = (at: number) => within(rows()[at]!);

/** Opens the page on one game with these channels, and the list of them. */
async function list(game: Game, streams: StreamMatch[]) {
  setDay([game]);
  setStreams(game, streams);
  await openReady();
  return channelsOf(game);
}

usePageSetup();

describe('the channels of a game', () => {
  it('are listed best first, each with its reason', async () => {
    const g = h.liveGame('1');
    const dialog = await list(g, [
      h.match(EVENT, { reason: 'guide', program: { channelId: '2', start: iso(g.startMs - 10 * h.MINUTE), end: iso(g.startMs + 2 * h.HOUR), title: 'NBA Basketball' } }),
      h.match(ESPN, { reason: 'event' }),
      h.match(MSG, { regional: true }),
      h.match(h.channel('4', 'NBA League Pass 1')),
      h.match(h.channel('5', 'NBA League Pass 2'), { reason: 'team' }),
    ]);
    expect(within(dialog).getByRole('list', { name: 'Channels for Boston Celtics at New York Knicks' })).toBeTruthy();
    expect(dialog.textContent).toContain('Boston Celtics at New York Knicks');
    expect(rows().map((r) => r.getAttribute('data-reason'))).toEqual(['guide', 'event', 'network', 'network', 'team']);
    expect(rows().map((r) => within(r).getByTestId('sports-reason').textContent)).toEqual(['In guide', 'Event channel', 'Network', 'Network', 'Team channel']);
    // When the broadcast runs is the guide's own word.
    expect(row(0).getByTestId('sports-stream-slot').textContent).toMatch(/\d.*–.*\d/);
    // A channel that may show another game says so in the warning tone, and why in its tooltip.
    const regional = row(2).getByTestId('sports-regional');
    expect(regional.className).toContain('text-warning');
    expect([regional.textContent, regional.getAttribute('title')]).toEqual(['Regional', 'This channel may show a different regional game.']);
    expect(row(0).queryByTestId('sports-regional')).toBeNull();
    // The strip setting is on: "US| ESPN HD" shows as "ESPN HD". One source: no source names.
    expect(names()[1]).toBe('ESPN HD');
    expect(within(dialog).queryByTestId('sports-stream-source')).toBeNull();
  });

  it('carry the quality their name gives, and a name a source repeats is there once', async () => {
    await list(h.liveGame('1'), [
      h.match(h.channel('4', '4K: ESPN ᵁᴴᴰ ³⁸⁴⁰ᴾ')),
      h.match(ESPN),
      h.match(h.channel('5', 'CA: TSN 1 ⁽ᴮᴷ⁾ ᴿᴬᵂ')),
      h.match(h.channel('6', 'CA: TSN 1 ⁽ᴮᴷ⁾ ᴿᴬᵂ')),
      h.match(h.channel('7', 'NBA: BOSTON CELTICS SD'), { reason: 'team', regional: true }),
    ]);
    expect(names()).toEqual(['ESPN ᵁᴴᴰ ³⁸⁴⁰ᴾ', 'ESPN HD', 'TSN 1 ⁽ᴮᴷ⁾ ᴿᴬᵂ', 'BOSTON CELTICS SD']);
    expect(rows().map((r) => within(r).queryByTestId('sports-stream-quality')?.textContent ?? null)).toEqual(['4K', '720p', null, 'SD']);
    // The first of several says it is the best, in words after its quality.
    expect(rows().map((r) => within(r).queryByTestId('sports-best')?.textContent ?? null)).toEqual(['Best', null, null, null]);
    expect(row(0).getByTestId('sports-stream-quality').compareDocumentPosition(row(0).getByTestId('sports-best')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A team's own feed may be blacked out: another reason, another warning.
    expect(row(3).getByTestId('sports-regional').getAttribute('title')).toBe("The team's own feed may be blacked out for a national broadcast.");
  });

  it('has no best of one', async () => {
    await list(h.liveGame('1'), [h.match(ESPN)]);
    expect(rows()).toHaveLength(1);
    expect(screen.queryByTestId('sports-best')).toBeNull();
  });

  it('leaves out a guide slot that starts with an upcoming game, and keeps one that starts before it', async () => {
    const at = Date.now() + 2 * h.HOUR;
    const slot = (start: number) => ({ channelId: '2', start: iso(start), end: iso(at + 3 * h.HOUR), title: 'NBA Basketball' });
    await list(h.game('1', { startMs: at }), [h.match(EVENT, { reason: 'guide', program: slot(at) }), h.match(MSG, { reason: 'guide', program: slot(at - 30 * h.MINUTE) })]);
    // When the game starts is known: the slot would only say it again. Coverage from half an hour before is news.
    expect(row(0).getByText('In guide')).toBeTruthy();
    expect(row(0).queryByTestId('sports-stream-slot')).toBeNull();
    expect(row(1).getByTestId('sports-stream-slot').textContent).toMatch(/\d.*–.*\d/);
  });

  it('names the source of each when there are several', async () => {
    rpc.handlers['sources.list'] = () => h.TWO_SOURCES;
    await list(h.liveGame('1'), [
      h.match(ESPN),
      h.match(h.channel('7', 'ESPN', { ref: { sourceId: 'src2', contentType: 'live', itemId: '7' } }), { sourceId: 'src2', sourceKind: 'm3u', sourceName: 'Backup list', regional: true }),
    ]);
    await waitFor(() => expect(screen.getAllByTestId('sports-stream-source').map((s) => s.textContent)).toEqual(['Home portal', 'Backup list']));
  });

  it('are named as Live TV names them: the country tag after the name, quiet', async () => {
    rpc.handlers['settings.get'] = () => ({ stripCountryPrefix: false });
    await list(h.liveGame('1'), [h.match(ESPN, { reason: 'event' })]);
    const tag = await row(0).findByTestId('channel-name-tag');
    expect([tag.previousElementSibling!.textContent, tag.textContent]).toEqual(['ESPN HD', 'US']);
    expect(tag.className).toContain('text-fg-subtle');
    // Screen readers get the name as plain text says it, and Watch names it the same way (w-a11y-03).
    expect(row(0).getByTestId('sports-stream-name').querySelector('.sr-only')!.textContent).toBe('ESPN HD (US)');
    expect(row(0).getByTestId('sports-watch').getAttribute('aria-label')).toBe('Watch Boston Celtics at New York Knicks on ESPN HD (US)');
  });
});

describe('what a channel can do', () => {
  it('watch the game, and the list has then done its work', async () => {
    const g = h.liveGame('1');
    await list(g, [h.match(ESPN), h.match(EVENT, { reason: 'event' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Watch Boston Celtics at New York Knicks on NBA 05: Celtics vs Knicks' }));
    await waitFor(() => expect(player.played).toHaveLength(1));
    expect(player.played[0]!.channel).toEqual(EVENT);
    await waitFor(() => expect(player.state.zapContext).toEqual({ sourceId: 'src1', categoryId: 'nba-events' }));
    await waitFor(() => expect(screen.queryByTestId('sports-channels')).toBeNull());
    // Opened again, the row says it is the one playing, in place of its Watch.
    await channelsOf(g);
    const on = await screen.findByTestId('sports-playing');
    expect(on.textContent).toBe('Playing');
    expect(on.closest('li')?.getAttribute('aria-current')).toBe('true');
    expect(rows().filter((r) => within(r).queryByTestId('sports-watch'))).toHaveLength(1);
  });

  it('watch another one after one that does not play, or whose PIN they do not enter: the list stays', async () => {
    await list(h.liveGame('1'), [h.match(ESPN), h.match(EVENT, { reason: 'event' })]);
    player.fail = new Error('offline');
    fireEvent.click(row(0).getByTestId('sports-watch'));
    await waitFor(() => expect(h.lastToast()?.title).toBe("Couldn't play ESPN HD"));
    // The player holds it and says that it failed: nothing here plays, and the row can be pressed again.
    expect(screen.queryByTestId('sports-playing')).toBeNull();
    player.fail = null;
    player.refused = true;
    fireEvent.click(row(0).getByTestId('sports-watch'));
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(rows()).toHaveLength(2);
    player.refused = false;
    fireEvent.click(row(1).getByTestId('sports-watch'));
    await waitFor(() => expect(player.played.map((p) => p.channel)).toEqual([EVENT]));
    await waitFor(() => expect(screen.queryByTestId('sports-channels')).toBeNull());
  });

  it('say that they ask for the PIN', async () => {
    rpc.handlers['parental.status'] = () => ({ enabled: true, mode: 'ask', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
    rpc.handlers['parental.check'] = () => [EVENT.ref];
    await list(h.liveGame('1'), [h.match(ESPN), h.match(EVENT, { reason: 'event' })]);
    expect((await row(1).findByTestId('sports-locked')).textContent).toBe('Locked');
    expect(row(0).queryByTestId('sports-locked')).toBeNull();
  });

  it('nothing yet: from 15 minutes before the start it is Watch', async () => {
    rpc.handlers['recordings.capabilities'] = () => ({ supported: false });
    await list(h.game('1', { startMs: Date.now() + 10 * h.MINUTE }), [h.match(ESPN)]);
    expect(row(0).getByTestId('sports-watch')).toBeTruthy();
    expect(row(0).queryByTestId('sports-watch-from')).toBeNull();
    expect(row(0).queryByTestId('sports-remind')).toBeNull();
  });

  it('remind of a game to come, or say when Watch comes with reminders off', async () => {
    const later = h.game('2', { startMs: Date.now() + 40 * h.MINUTE });
    rpc.handlers['recordings.capabilities'] = () => ({ supported: false });
    const reminders: object[] = [];
    rpc.handlers['reminders.list'] = () => [...reminders];
    rpc.handlers['reminders.add'] = (args) => {
      reminders.push({ id: 'r1', status: 'pending', ...(args as object) });
      return reminders[0];
    };
    rpc.handlers['reminders.remove'] = () => {
      reminders.length = 0;
      return null;
    };
    await list(later, [h.match(ESPN)]);
    const remind = await row(0).findByRole('button', { name: 'Remind me about Boston Celtics at New York Knicks on ESPN HD' });
    expect(remind.textContent).toBe('Remind me');
    expect(remind.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(remind);
    await waitFor(() => expect(rpc.callsOf('reminders.add')).toHaveLength(1));
    expect(rpc.callsOf('reminders.add')[0]).toMatchObject({ ref: ESPN.ref, channelName: 'ESPN HD', title: 'Boston Celtics at New York Knicks', start: iso(later.startMs - 10 * h.MINUTE) });
    const set = await row(0).findByRole('button', { name: 'Reminder set' });
    expect(set.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(set);
    await waitFor(() => expect(rpc.callsOf('reminders.remove')).toEqual([{ id: 'r1' }]));
  });

  it('say when Watch comes, in words, with reminders off', async () => {
    const later = h.game('2', { startMs: Date.now() + 40 * h.MINUTE });
    rpc.handlers['settings.get'] = () => ({ stripCountryPrefix: true, remindersEnabled: false });
    await list(later, [h.match(ESPN)]);
    const at = formatClock(later.startMs - 15 * h.MINUTE, 'en');
    const from = await row(0).findByTestId('sports-watch-from');
    await waitFor(() => expect(row(0).queryByTestId('sports-remind')).toBeNull());
    expect(from.textContent).toBe(`Watch from ${at}`);
    // A clock, not a play mark: nothing here can be pressed yet.
    expect(from.querySelector('svg')?.getAttribute('class')).toContain('lucide-clock');
    fireEvent.click(row(0).getByTestId('sports-stream-name'));
    await waitFor(() => expect(h.lastToast()?.title).toBe(`Watch from ${at}`));
    expect(rpc.callsOf('recordings.schedule')).toHaveLength(0);
  });

  it('a press on the row does its main action, and never records (w-walkthrough-02)', async () => {
    const later = h.game('2', { startMs: Date.now() + 40 * h.MINUTE });
    rpc.handlers['reminders.add'] = (args) => ({ id: 'r1', status: 'pending', ...(args as object) });
    await list(later, [h.match(ESPN)]);
    // Recording works here, and the game still offers Remind me beside it.
    await row(0).findByRole('button', { name: 'Record Boston Celtics at New York Knicks on ESPN HD' });
    expect(row(0).getByRole('button', { name: 'Remind me about Boston Celtics at New York Knicks on ESPN HD' })).toBeTruthy();
    fireEvent.click(row(0).getByTestId('sports-stream-name'));
    await waitFor(() => expect(rpc.callsOf('reminders.add')).toHaveLength(1));
    expect(rpc.callsOf('recordings.schedule')).toHaveLength(0);
  });

  it('watches a live game from a press anywhere on its row', async () => {
    await list(h.liveGame('1'), [h.match(ESPN), h.match(EVENT, { reason: 'event' })]);
    fireEvent.click(row(1).getByTestId('sports-stream-name'));
    await waitFor(() => expect(player.played.map((p) => p.channel)).toEqual([EVENT]));
  });

  it('watches a finished game again from an archive, and offers nothing without one', async () => {
    const g = h.finalGame('1');
    const short = h.channel('9', 'ESPN U', { archive: { enabled: true, durationHours: 2 } });
    await list(g, [h.match(ARCHIVED), h.match(short), h.match(ESPN)]);
    expect(screen.getAllByTestId('sports-replay')).toHaveLength(1);
    expect(screen.queryByTestId('sports-watch')).toBeNull();
    expect(screen.queryByTestId('sports-record')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Watch again: Boston Celtics at New York Knicks on ESPN 2' }));
    await waitFor(() => expect(player.catchups).toHaveLength(1));
    // No guide programme: ten minutes before the start to an hour past the league's typical length,
    // so overtime is not cut off.
    expect(player.catchups[0]!.program).toMatchObject({
      start: iso(g.startMs - 10 * h.MINUTE),
      end: iso(g.startMs + TYPICAL_LENGTH_MS.nba + h.HOUR),
      title: 'Boston Celtics at New York Knicks',
    });
    expect(player.catchups[0]!.displayName).toBe('ESPN 2');
  });

  it('replays a game that ended minutes ago only up to now', async () => {
    // Started three hours ago: an hour past the typical length is still ahead.
    const g = h.finalGame('1', { startMs: Date.now() - 3 * h.HOUR });
    const before = Date.now();
    await list(g, [h.match(ARCHIVED)]);
    fireEvent.click(screen.getByTestId('sports-replay'));
    await waitFor(() => expect(player.catchups).toHaveLength(1));
    const end = Date.parse(player.catchups[0]!.program.end);
    expect(player.catchups[0]!.program.start).toBe(iso(g.startMs - 10 * h.MINUTE));
    expect(end).toBeGreaterThanOrEqual(before);
    expect(end).toBeLessThanOrEqual(Date.now());
  });

  it("puts the channels that can act first: a finished game's one archived copy leads", async () => {
    const g = h.finalGame('1');
    const guide = { start: iso(g.startMs - 10 * h.MINUTE), end: iso(g.startMs + 3 * h.HOUR), title: 'NBA Basketball' };
    const copies = ['1', '2', '3'].map((id) => h.channel(`a${id}`, `ESPN ${id}`));
    const archived = h.channel('b1', 'ESPN', { ref: { sourceId: 'src2', contentType: 'live', itemId: 'b1' }, archive: { enabled: true, durationHours: 72 } });
    await list(g, [...copies.map((c) => h.match(c, { reason: 'guide', program: { ...guide, channelId: c.ref.itemId } })), h.match(archived, { sourceId: 'src2', sourceName: 'Backup list' })]);
    // The rest keep matchGame's order.
    expect(names()).toEqual(['ESPN', 'ESPN 1', 'ESPN 2', 'ESPN 3']);
    expect(row(0).getByTestId('sports-replay')).toBeTruthy();
    expect(screen.getAllByTestId('sports-replay')).toHaveLength(1);
  });

  it('replays the matched guide programme when there is one, and says when the provider no longer has it', async () => {
    const g = h.finalGame('1');
    const archived = h.channel('8', 'ESPN 2', { archive: { enabled: true } });
    const program = { channelId: '8', start: iso(g.startMs - 30 * h.MINUTE), end: iso(g.startMs + 3 * h.HOUR), title: 'NBA Basketball' };
    player.fail = new Error('gone');
    await list(g, [h.match(archived, { reason: 'guide', program })]);
    fireEvent.click(screen.getByTestId('sports-replay'));
    await waitFor(() => expect(h.lastToast()?.title).toBe("Couldn't open this game. The provider may not keep it any more."));
    player.fail = null;
    fireEvent.click(screen.getByTestId('sports-replay'));
    await waitFor(() => expect(player.catchups).toHaveLength(1));
    // The guide slot ends at the typical length; the replay runs an hour past it, as without a guide.
    expect(player.catchups[0]!.program).toMatchObject({ start: program.start, end: iso(g.startMs + TYPICAL_LENGTH_MS.nba + h.HOUR), title: 'Boston Celtics at New York Knicks' });
  });

  it('marks the channel a game is set to record on', async () => {
    const tomorrow = strip()[8]!;
    const g = h.game('1', { startMs: Date.now() + 26 * h.HOUR, etDate: tomorrow });
    setDay([g], tomorrow);
    pickDay(tomorrow);
    setStreams(g, [h.match(ESPN), h.match(MSG)]);
    rpc.handlers['recordings.list'] = () => [
      { id: 'r1', kind: 'programme', status: 'scheduled', ref: ESPN.ref, start: iso(g.startMs - 10 * h.MINUTE), end: iso(g.startMs + 3 * h.HOUR), channelName: 'ESPN' },
    ];
    await openReady(`/sports?day=${tomorrow}`);
    await channelsOf(g);
    await waitFor(() => expect(screen.getAllByTestId('sports-recording-set')).toHaveLength(1));
    expect(screen.getAllByTestId('sports-record')).toHaveLength(1);
  });

  it('has no Record where recording is not supported', async () => {
    rpc.handlers['recordings.capabilities'] = () => ({ supported: false });
    await list(bearsGame('1', { startMs: Date.now() + 5 * h.HOUR }), [h.match(ESPN)]);
    // Give the capabilities answer time to land; Record never appears.
    await waitFor(() => expect(rpc.callsOf('recordings.capabilities').length).toBeGreaterThan(0));
    expect(screen.queryByTestId('sports-record')).toBeNull();
  });
});

describe('the programme a replay or recording covers', () => {
  const title = 'Boston Celtics at New York Knicks';

  it('keeps a guide slot that ends after the game window: the longer of the two wins', () => {
    const g = h.finalGame('1', { startMs: Date.now() - 6 * h.HOUR });
    // The window ends at start + 3 h 30 (NBA); this slot runs to start + 4 h.
    const slot = { channelId: '8', start: iso(g.startMs - 30 * h.MINUTE), end: iso(g.startMs + 4 * h.HOUR), title: 'NBA Basketball' };
    expect(gameProgram(g, h.match(ARCHIVED, { reason: 'guide', program: slot }), title)).toEqual({ ...slot, title });
  });

  it('leaves the guide slot alone for a game with no real start, and has nothing without a guide', () => {
    const slot = { channelId: '1', start: iso(Date.now() + h.HOUR), end: iso(Date.now() + 4 * h.HOUR), title: 'College Football' };
    const tbd = h.game('2', { league: 'cfb', timeValid: false });
    const flex = h.game('3', { league: 'cfb', timeNote: 'FLEX: 3:30 - 4:30pm OR 6 - 8pm ET start' });
    for (const g of [tbd, flex]) {
      // The window of a TBD game runs to 4 AM the next day; stretching the slot to it would balloon the recording.
      expect(gameProgram(g, h.match(ESPN, { reason: 'guide', program: slot }), title)).toEqual({ ...slot, title });
      expect(gameProgram(g, h.match(ESPN), title)).toBeNull();
    }
  });

  it('replays a guide slot that is still running only up to now, and offers nothing without an archive', () => {
    const now = Date.now();
    const g = h.finalGame('4', { startMs: now - 2 * h.HOUR });
    const slot = { channelId: '8', start: iso(g.startMs - 30 * h.MINUTE), end: iso(now + 2 * h.HOUR), title: 'NBA Basketball' };
    expect(streamAction(g, h.match(ARCHIVED, { reason: 'guide', program: slot }), now, true, title)).toEqual({ kind: 'replay', program: { ...slot, title, end: iso(now) } });
    expect(streamAction(g, h.match(ESPN), now, true, title)).toBeNull();
  });

  it('starts a game on now over where its channel keeps one, and only while it is on', () => {
    const now = Date.now();
    const g = h.liveGame('5');
    expect(startOverProgram(g, h.match(ARCHIVED), now, title)).toMatchObject({ start: iso(g.startMs - 10 * h.MINUTE), title });
    expect(startOverProgram(g, h.match(ESPN), now, title)).toBeNull();
    expect(startOverProgram(h.finalGame('5'), h.match(ARCHIVED), now, title)).toBeNull();
    expect(startOverProgram(h.game('5'), h.match(ARCHIVED), now, title)).toBeNull();
  });
});
