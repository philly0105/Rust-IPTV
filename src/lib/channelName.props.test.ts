/**
 * ChannelName draws a provider's leading tag after the name only when the tag names a place ("US|
 * ESPN HD" reads "ESPN HD US"). It used to move any prefix the strip rules split off, so "NBA:
 * Lakers vs Celtics" read "Lakers vs Celtics NBA" and "Sky Sports | Main Event" read "Main Event"
 * with a small "Sky Sports" after it.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { CATEGORY_TAGS, channelNameParts, splitPlaceTag } from './channelName';

/** The station's name after the prefix: capitalised words, no separators of its own. */
const rest = fc
  .array(fc.stringMatching(/^[A-Z][a-z]{1,7}$/), { minLength: 1, maxLength: 4 })
  .map((words) => words.join(' '));
/** A prefix that is part of the name: lowercase letters or a space in it ("Sky Sports", "beIN SPORTS 1"). */
const namePrefix = fc.stringMatching(/^[A-Z][a-z]{2,6}( [A-Za-z0-9]{1,6})?$/);
/** A kind of content or quality in capitals ("NBA", "PPV", "24/7", "VIP"). */
const categoryPrefix = fc.constantFrom(...CATEGORY_TAGS);
const pipe = fc.constantFrom('| ', ' | ', '|');
/** A two-letter place code that is no kind of content ("US", "FR"; not "TV" or "HD"). */
const placeCode = fc.stringMatching(/^[A-Z]{2}$/).filter((c) => !CATEGORY_TAGS.has(c));

describe('splitPlaceTag (property)', () => {
  it('leaves a kind of content or a mixed-case prefix in front of the name, as written', () => {
    fc.assert(
      fc.property(fc.oneof(categoryPrefix, namePrefix), pipe, rest, (prefix, sep, name) => {
        const raw = `${prefix}${sep}${name}`;
        expect(splitPlaceTag(raw), raw).toEqual({ name: raw.trim() });
        const parts = channelNameParts(raw, false);
        expect(parts.tag, raw).toBeUndefined();
        expect(parts.full).toBe(raw);
      }),
      { examples: [['NBA', ': ', 'Lakers vs Celtics'], ['Sky Sports', ' | ', 'Main Event']] },
    );
  });

  it('moves a place code after the name', () => {
    fc.assert(
      fc.property(placeCode, pipe, rest, (code, sep, name) => {
        expect(splitPlaceTag(`${code}${sep}${name}`)).toEqual({ tag: code, name });
      }),
      { examples: [['US', '| ', 'Espn Hd']] },
    );
  });
});
