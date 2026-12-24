import { describe, expect, it } from 'vitest';

import type { Channel, EpgNowNext, ItemRef } from '@/api/types';

import { airingNow, firstProgrammeEnd, liveCandidates, NOW_NEXT_LIMIT, ON_NOW_LIMIT, onNowColumns, onNowItems, programmeMinutesLeft, programmeProgress, type LiveEntry } from '../onAir';

const NOW = Date.parse('2026-10-12T12:00:00Z');
const at = (iso: string) => Date.parse(`2026-10-12T${iso}:00Z`);
const live = (id: string): ItemRef => ({ sourceId: 's1', contentType: 'live', itemId: id });
const programme = (title: string, start: string, end: string, over: object = {}) => ({ channelId: title, title, start: `2026-10-12T${start}:00Z`, end: `2026-10-12T${end}:00Z`, ...over });
const channel = (id: string, over: Partial<Channel> = {}): Channel => ({ ref: live(id), name: `Channel ${id}`, categoryId: 'g', categoryName: 'News', isRadio: false, ...over });
const favorite = (id: string, over: Partial<LiveEntry['snapshot']> = {}): LiveEntry => ({ ref: live(id), snapshot: { title: `Favorite ${id}`, contentType: 'live', ...over } });

describe('how far a programme has run', () => {
  it('gives its share, kept between start and end, and nothing without usable times', () => {
    expect(programmeProgress('2026-10-12T11:30:00Z', '2026-10-12T12:30:00Z', 0, NOW)).toBeCloseTo(0.5);
    expect(programmeProgress('2026-10-12T13:00:00Z', '2026-10-12T14:00:00Z', 0, NOW)).toBe(0);
    expect(programmeProgress('2026-10-12T10:00:00Z', '2026-10-12T11:00:00Z', 0, NOW)).toBe(1);
    expect(programmeProgress(undefined, '2026-10-12T11:00:00Z', 0, NOW)).toBeUndefined();
    expect(programmeProgress('not a time', '2026-10-12T11:00:00Z', 0, NOW)).toBeUndefined();
    // No length: a bar at either end would say something that is not known.
    expect(programmeProgress('2026-10-12T11:00:00Z', '2026-10-12T11:00:00Z', 0, NOW)).toBeUndefined();
  });

  it('moves the programme by the guide offset, not the clock', () => {
    // Listed 11:00 to 12:00, shown an hour later: it has only just begun.
    expect(programmeProgress('2026-10-12T11:00:00Z', '2026-10-12T12:00:00Z', 60, NOW)).toBeCloseTo(0);
    expect(programmeMinutesLeft('2026-10-12T12:00:00Z', 60, NOW)).toBe(60);
    expect(programmeMinutesLeft('2026-10-12T12:30:00Z', -15, NOW)).toBe(15);
  });

  it('counts whole minutes, at least one while it runs, and none without an end', () => {
    expect(programmeMinutesLeft('2026-10-12T12:20:00Z', 0, NOW)).toBe(20);
    expect(programmeMinutesLeft('2026-10-12T12:00:05Z', 0, NOW)).toBe(1);
    expect(programmeMinutesLeft(undefined, 0, NOW)).toBeUndefined();
    expect(programmeMinutesLeft('soon', 0, NOW)).toBeUndefined();
  });
});

describe('when the guide answer goes out of date', () => {
  const answer: Record<string, EpgNowNext> = {
    a: { now: programme('Long', '11:00', '13:00'), next: programme('After', '13:00', '14:00') },
    b: { now: programme('Short', '11:00', '12:10') },
    c: { next: programme('Later', '12:05', '13:00') },
  };

  it('is the first programme to end, or to start where nothing is on, with the guide offset', () => {
    expect(firstProgrammeEnd(answer)).toBe(at('12:05'));
    expect(firstProgrammeEnd({ a: answer['a']!, b: answer['b']! })).toBe(at('12:10'));
    expect(firstProgrammeEnd(answer, 30)).toBe(at('12:35'));
  });

  it('is unknown for an answer that lists nothing, or no readable time', () => {
    expect(firstProgrammeEnd(undefined)).toBeUndefined();
    expect(firstProgrammeEnd({})).toBeUndefined();
    expect(firstProgrammeEnd({ a: {}, b: { now: { channelId: 'b', title: 'B', start: 'x', end: 'y' } } })).toBeUndefined();
  });
});

describe('what each channel airs', () => {
  it('moves the times by the guide offset, once, and leaves out what has ended', () => {
    const airing = airingNow({ on: { now: programme('On', '11:30', '12:30') }, over: { now: programme('Over', '10:00', '12:00') }, off: {} }, 0, NOW);
    expect([...airing.keys()]).toEqual(['on']);
    // Shown an hour later, what the guide lists as over is still on.
    const moved = airingNow({ over: { now: programme('Over', '10:30', '11:30') } }, 60, NOW);
    expect(Date.parse(moved.get('over')!.start)).toBe(at('11:30'));
    expect(Date.parse(moved.get('over')!.end)).toBe(at('12:30'));
  });

  it('keeps a programme whose times cannot be read: the guide says it is on', () => {
    const odd = { channelId: 'x', title: 'No times', start: '', end: '' };
    expect(airingNow({ x: { now: odd } }, 60, NOW).get('x')).toBe(odd);
    expect(airingNow(undefined, 0, NOW).size).toBe(0);
  });
});

describe('the channels On now asks about', () => {
  it('puts the user’s own first, then the source’s, one entry per channel, no radio', () => {
    const radio: LiveEntry = { ref: { sourceId: 's1', contentType: 'radio', itemId: 'r1' }, snapshot: { title: 'Jazz FM', contentType: 'radio' } };
    const out = liveCandidates([favorite('2'), radio, favorite('3'), favorite('2')], [channel('1'), channel('2'), channel('3')]);
    expect(out.map((c) => [c.name, !!c.fill])).toEqual([['Favorite 2', false], ['Favorite 3', false], ['Channel 1', true]]);
  });

  it('acts on the source’s own row of a favorite when it has it, and on the snapshot else', () => {
    const row = channel('1', { number: 101, archive: { enabled: true, durationHours: 24 } });
    const [known, saved] = liveCandidates([favorite('1'), favorite('9', { posterUrl: 'https://img.test/9.png' })], [row]);
    expect(known!.channel).toBe(row);
    expect(saved!.channel).toMatchObject({ ref: live('9'), name: 'Favorite 9', logoUrl: 'https://img.test/9.png' });
  });

  it('asks about no more than one guide call takes', () => {
    const many = Array.from({ length: 80 }, (_, i) => channel(String(i)));
    expect(liveCandidates([], many)).toHaveLength(NOW_NEXT_LIMIT);
  });
});

describe('the tiles of On now', () => {
  const candidates = liveCandidates([], [channel('1'), channel('2'), channel('3')]);

  it('keeps only programmes on air, with their share and minutes left', () => {
    const items = onNowItems(candidates, { 's1|live|1': { now: programme('Noon Bulletin', '11:30', '12:30') }, 's1|live|2': { now: programme('Over', '10:00', '11:00') }, 's1|live|3': { next: programme('Next', '12:30', '13:00') } }, 0, NOW);
    expect(items.map((i) => i.programme.title)).toEqual(['Noon Bulletin']);
    expect(items[0]!.progress).toBeCloseTo(0.5);
    expect(items[0]!.left).toBe(30);
  });

  it('applies the guide offset, and keeps a programme without times, which then says neither', () => {
    const answer = { 's1|live|1': { now: programme('Moved', '10:30', '11:30') }, 's1|live|2': { now: { channelId: '2', title: 'No times', start: '', end: '' } } };
    expect(onNowItems(candidates, answer, 0, NOW).map((i) => i.programme.title)).toEqual(['No times']);
    const items = onNowItems(candidates, answer, 60, NOW);
    expect(items.map((i) => [i.programme.title, i.left])).toEqual([['Moved', 30], ['No times', undefined]]);
    expect(items[1]!.progress).toBeUndefined();
  });

  it('stops at its limit, in the candidates’ order, and has nothing before the guide answers', () => {
    const many = liveCandidates([], Array.from({ length: 40 }, (_, i) => channel(String(i))));
    const answer = Object.fromEntries(many.map((c) => [`s1|live|${c.ref.itemId}`, { now: programme(c.name, '11:00', '13:00') }]));
    expect(onNowItems(many, answer, 0, NOW)).toHaveLength(ON_NOW_LIMIT);
    expect(onNowItems(many, answer, 0, NOW, 3).map((i) => i.name)).toEqual(['Channel 0', 'Channel 1', 'Channel 2']);
    expect(onNowItems(many, undefined, 0, NOW)).toEqual([]);
  });
});

describe('how many tiles stand side by side', () => {
  it('goes from two in a small window to six in a very wide one, fewer when everything is drawn larger', () => {
    const columns = (width: number, rem = 15) => onNowColumns(width, Math.min(Math.max(2 * rem, width * 0.045), 7 * rem), rem);
    expect([700, 1100, 1440, 1920, 2560].map((w) => columns(w))).toEqual([2, 3, 3, 5, 6]);
    expect(columns(1920, 22.5)).toBe(3);
  });
});
