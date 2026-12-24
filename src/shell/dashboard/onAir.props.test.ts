import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { itemKey, type Channel, type ItemRef } from '@/api/types';

import { liveCandidates, onNowColumns, type LiveEntry } from './onAir';

const ref = (id: number, contentType: ItemRef['contentType'] = 'live'): ItemRef => ({ sourceId: 's1', contentType, itemId: `c${id}` });
const entry = (r: ItemRef): LiveEntry => ({ ref: r, snapshot: { title: `Ch ${r.itemId}`, contentType: r.contentType } });
const channel = (r: ItemRef): Channel => ({ ref: r, name: `Ch ${r.itemId}`, categoryId: 'c', categoryName: 'C', isRadio: false, number: 7 });

const refs = fc.array(fc.record({ id: fc.integer({ min: 1, max: 30 }), radio: fc.boolean() }), { maxLength: 20 }).map((xs) => xs.map((x) => ref(x.id, x.radio ? 'radio' : 'live')));

describe('liveCandidates props', () => {
  it('asks about each channel once, live only, the user’s own before the source fill, up to the limit', () => {
    const run = (own: ItemRef[], fill: ItemRef[], limit: number) => {
      const out = liveCandidates(own.map(entry), fill.map(channel), limit);
      const keys = out.map((c) => itemKey(c.ref));
      expect(new Set(keys).size).toBe(keys.length);
      expect(out.every((c) => c.ref.contentType === 'live')).toBe(true);
      // Marked as fill exactly when it is not one of the user's own.
      const mine = new Set(own.map(itemKey));
      for (const c of out) expect(!!c.fill, itemKey(c.ref)).toBe(!mine.has(itemKey(c.ref)));
      const firstFill = out.findIndex((c) => c.fill);
      if (firstFill >= 0) expect(out.slice(firstFill).every((c) => c.fill)).toBe(true);
      // Nothing left out that could have come: every live channel is there, in order, up to the limit.
      const want = [...new Set([...own, ...fill].filter((r) => r.contentType === 'live').map(itemKey))];
      expect(keys).toEqual(want.slice(0, limit));
      // One of the user's own that the source also lists brings the source's row (its number, its archive).
      const rows = new Set(fill.map(itemKey));
      for (const c of out) if (rows.has(itemKey(c.ref))) expect(c.channel.number).toBe(7);
    };
    // The concrete case: News is a favorite, Weather was watched, the source lists all three.
    run([ref(1), ref(3)], [ref(1), ref(2), ref(3)], 48);
    fc.assert(fc.property(refs, refs, fc.integer({ min: 1, max: 48 }), run));
  });
});

describe('onNowColumns props', () => {
  it('fits as many tiles as leave each its least width, and never fewer than two', () => {
    const run = (width: number, share: number, rem: number) => {
      const gutter = width * share;
      const n = onNowColumns(width, gutter, rem);
      expect(n).toBeGreaterThanOrEqual(2);
      const room = width - 2 * gutter;
      // A tile is 21 rem wide at least, with 1.75 rem between two.
      const needs = (k: number) => k * 21 * rem + (k - 1) * 1.75 * rem;
      if (n > 2) expect(needs(n)).toBeLessThanOrEqual(room + 0.001);
      expect(needs(n + 1)).toBeGreaterThan(room - 0.001);
    };
    fc.assert(fc.property(fc.integer({ min: 640, max: 5120 }), fc.double({ min: 0, max: 0.05, noNaN: true }), fc.constantFrom(13.5, 15, 18.75, 22.5), run));
  });
});
