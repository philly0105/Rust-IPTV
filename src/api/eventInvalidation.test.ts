/**
 * Query prefixes that change events refresh, held against the copies other code keeps.
 *
 * A channel edit (rename, hide, renumber) refreshes `EDIT_INVALIDATES` at once in the window
 * that made it, and every window refreshes what `channels.changed` names when the event comes
 * back. The two lists are written out separately; if they drift, the editing window shows one set
 * of readers changed and every other window another.
 *
 * My List is one shared query (`watchlist.list {}`) plus lookups such as `watchlist.contains`:
 * `watchlist.changed` must refresh all of them, or a toggle in another window or from the remote
 * leaves stale buttons behind.
 */
import { describe, expect, it } from 'vitest';

import { EDIT_INVALIDATES } from '@/features/channeledit/edits';

import { DEFAULT_EVENT_INVALIDATION, invalidationPrefixes } from './query';

const sorted = (list: readonly string[] | undefined) => [...(list ?? [])].sort();

describe('a channel edit refreshes the same queries as channels.changed', () => {
  it('EDIT_INVALIDATES and the channels.changed prefixes are the same set', () => {
    expect(sorted(EDIT_INVALIDATES)).toEqual(sorted(DEFAULT_EVENT_INVALIDATION['channels.changed']));
    expect(new Set(EDIT_INVALIDATES).size).toBe(EDIT_INVALIDATES.length);
  });

  it('the event refreshes exactly what a local edit refreshes', () => {
    expect(sorted(invalidationPrefixes({ type: 'channels.changed', payload: {} }))).toEqual(sorted(EDIT_INVALIDATES));
  });
});

describe('watchlist.changed refreshes every My List query', () => {
  it("invalidates the whole 'watchlist.' prefix, not one command", () => {
    expect(invalidationPrefixes({ type: 'watchlist.changed', payload: {} })).toContain('watchlist.');
  });
});
