/** Moving a channel on a list's page, whose places count only the channels it shows. */
import { describe, expect, it } from 'vitest';

import type { CustomListEntry } from '@/api/types';

import { moveAvailable } from '../lib/cache';
import { channel } from './harness';

const entry = (name: string, available = true): CustomListEntry => {
  const c = channel(name, name);
  return { ref: c.ref, snapshot: { title: name, contentType: 'live' }, available, position: 0, addedAt: '', ...(available ? { channel: c } : {}) };
};
const names = (entries: readonly CustomListEntry[]) => entries.map((e) => e.snapshot.title).join(' ');

describe('moveAvailable', () => {
  const list = [entry('a'), entry('gone', false), entry('b'), entry('c'), entry('lost', false), entry('d')];

  it('puts the channel at its new place among the ones shown; the dropped ones stay where they are', () => {
    expect(names(moveAvailable(list, 0, 2))).toBe('b gone c a lost d');
    expect(names(moveAvailable(list, 3, 0))).toBe('d gone a b lost c');
  });

  it('keeps every entry once, and the order as it is when nothing moves', () => {
    expect(names(moveAvailable(list, 1, 1))).toBe(names(list));
    expect(new Set(moveAvailable(list, 0, 3))).toEqual(new Set(list));
  });
});
