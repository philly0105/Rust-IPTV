/**
 * A channel edit refreshes EDIT_INVALIDATES in its own window and the channels.changed prefixes in
 * every other, so the two lists must match. watchlist.changed must refresh every `watchlist.` query
 * (the list and lookups such as watchlist.contains), or a toggle elsewhere leaves stale buttons.
 */
import { describe, expect, it } from 'vitest';

import { EDIT_INVALIDATES } from '@/features/channeledit/edits';

import { DEFAULT_EVENT_INVALIDATION, invalidationPrefixes } from './query';

describe('change events refresh what the local writes refresh', () => {
  it('EDIT_INVALIDATES and the channels.changed prefixes are the same set', () => {
    // Order does not matter: the list is only iterated to invalidate.
    expect([...EDIT_INVALIDATES].sort()).toEqual([...(DEFAULT_EVENT_INVALIDATION['channels.changed'] ?? [])].sort());
    expect(new Set(EDIT_INVALIDATES).size).toBe(EDIT_INVALIDATES.length);
  });

  it("watchlist.changed invalidates the whole 'watchlist.' prefix, not one command", () => {
    expect(invalidationPrefixes({ type: 'watchlist.changed', payload: {} })).toContain('watchlist.');
  });
});
