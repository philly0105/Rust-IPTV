import { describe, expect, it } from 'vitest';

import { INITIAL_FOCUS, moveFocus, normalizeFocus, TV_PAGE, tvColumns, tvKeyOf, zapIndex, type TvCounts, type TvFocus } from './focus';

// The D-pad focus model behind /tv.

const counts: TvCounts = { sources: 2, groups: 5, channels: 40 };
const at = (over: Partial<TvFocus>): TvFocus => ({ ...INITIAL_FOCUS, ...over });

describe('tvColumns', () => {
  it('leaves the sources column out for a single source', () => {
    expect(tvColumns({ sources: 1, groups: 3, channels: 9 })).toEqual(['groups', 'channels']);
    expect(tvColumns(counts)).toEqual(['sources', 'groups', 'channels']);
  });
});

describe('moveFocus', () => {
  it('moves within a column and stops at its ends', () => {
    const f = at({ column: 'channels', channels: 0 });
    expect(moveFocus(f, 'up', counts)).toBe(f);
    expect(moveFocus(f, 'down', counts).channels).toBe(1);
    const end = at({ column: 'channels', channels: 39 });
    expect(moveFocus(end, 'down', counts)).toBe(end);
  });

  it('pages and jumps to the ends', () => {
    const f = at({ column: 'channels', channels: 3 });
    expect(moveFocus(f, 'pageDown', counts).channels).toBe(3 + TV_PAGE);
    expect(moveFocus(f, 'pageUp', counts).channels).toBe(0);
    expect(moveFocus(f, 'end', counts).channels).toBe(39);
    expect(moveFocus(at({ column: 'channels', channels: 20 }), 'home', counts).channels).toBe(0);
  });

  it('moves between columns with Left and Right', () => {
    const f = at({ column: 'groups' });
    expect(moveFocus(f, 'right', counts).column).toBe('channels');
    expect(moveFocus(f, 'left', counts).column).toBe('sources');
    const first = at({ column: 'sources' });
    expect(moveFocus(first, 'left', counts)).toBe(first);
  });

  it('skips an empty column', () => {
    const f = at({ column: 'groups' });
    expect(moveFocus(f, 'right', { ...counts, channels: 0 })).toBe(f);
  });

  it('resets the columns to the right when the choice changes', () => {
    const f = at({ column: 'sources', sources: 0, groups: 3, channels: 12 });
    expect(moveFocus(f, 'down', counts)).toEqual({ column: 'sources', sources: 1, groups: 0, channels: 0 });
    const g = at({ column: 'groups', groups: 1, channels: 12 });
    expect(moveFocus(g, 'down', counts)).toEqual({ ...g, groups: 2, channels: 0 });
  });

  it('opens the next column on OK, and leaves OK on a channel to the page', () => {
    expect(moveFocus(at({ column: 'groups' }), 'ok', counts).column).toBe('channels');
    const ch = at({ column: 'channels', channels: 4 });
    expect(moveFocus(ch, 'ok', counts)).toBe(ch);
  });

  it('steps back one column, and returns the same focus when there is nowhere to go', () => {
    expect(moveFocus(at({ column: 'channels' }), 'back', counts).column).toBe('groups');
    const single = { sources: 1, groups: 5, channels: 40 };
    const groups = at({ column: 'groups' });
    expect(moveFocus(groups, 'back', single)).toBe(groups);
  });
});

describe('normalizeFocus', () => {
  it('clamps indexes to shorter lists and keeps the same object when nothing changed', () => {
    const f = at({ column: 'channels', channels: 30, groups: 4 });
    expect(normalizeFocus(f, { sources: 1, groups: 2, channels: 10 })).toEqual({ column: 'channels', sources: 0, groups: 1, channels: 9 });
    const ok = at({ column: 'channels', channels: 3 });
    expect(normalizeFocus(ok, counts)).toBe(ok);
  });

  it('moves off a column that is gone or empty', () => {
    expect(normalizeFocus(at({ column: 'sources' }), { sources: 1, groups: 3, channels: 3 }).column).toBe('groups');
    expect(normalizeFocus(at({ column: 'channels' }), { sources: 1, groups: 3, channels: 0 }).column).toBe('groups');
  });
});

describe('tvKeyOf', () => {
  const key = (k: string, mods: Partial<KeyboardEvent> = {}) => tvKeyOf({ key: k, altKey: false, ctrlKey: false, metaKey: false, ...mods });

  it('maps the D-pad, Select and the Back stand-ins', () => {
    expect(key('ArrowUp')).toBe('up');
    expect(key('ArrowDown')).toBe('down');
    expect(key('ArrowLeft')).toBe('left');
    expect(key('ArrowRight')).toBe('right');
    expect(key('Enter')).toBe('ok');
    expect(key('Escape')).toBe('back');
    expect(key('Backspace')).toBe('back');
    expect(key('ChannelUp')).toBe('pageUp');
  });

  it('leaves other keys and shortcuts alone', () => {
    expect(key('a')).toBeNull();
    expect(key('ArrowUp', { altKey: true })).toBeNull();
  });
});

describe('zapIndex', () => {
  it('wraps at both ends', () => {
    expect(zapIndex(0, 1, 5)).toBe(1);
    expect(zapIndex(4, 1, 5)).toBe(0);
    expect(zapIndex(0, -1, 5)).toBe(4);
    expect(zapIndex(2, -1, 0)).toBe(0);
  });
});
