// The two colours of a match-up: white reads on both whatever the feed says, and the two are told apart.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { MIN_CONTRAST, matchTones, teamTone, whiteContrast } from '../lib/colors';

const team = (color: string | null, alternateColor: string | null = null, displayName = 'Chicago Gales') => ({ color, alternateColor, displayName });
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
/** How far apart two colours are, 0 to 442. */
const apart = (a: string, b: string) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]!));

/** Anything a feed may send: a colour, a short one, none, or no colour at all. */
const fed = fc.oneof(
  { weight: 8, arbitrary: fc.stringMatching(/^[0-9a-f]{6}$/) },
  { weight: 1, arbitrary: fc.stringMatching(/^[0-9a-f]{3}$/) },
  { weight: 1, arbitrary: fc.constantFrom('ffffff', 'ffff00', '000000', 'fefefe', 'zzz', '', '12345') },
  { weight: 1, arbitrary: fc.constant(null) },
);
const anyTeam = fc.record({ color: fed, alternateColor: fed, displayName: fc.string({ minLength: 1, maxLength: 24 }) });

describe('white on a team colour', () => {
  it('measures contrast as WCAG does', () => {
    expect(whiteContrast('#ffffff')).toBeCloseTo(1, 5);
    expect(whiteContrast('#000000')).toBeCloseTo(21, 5);
    expect(whiteContrast('#767676')).toBeCloseTo(4.54, 2);
  });

  it('reads on both halves of any pair a feed can send', () => {
    fc.assert(
      fc.property(anyTeam, anyTeam, (away, home) => {
        const tones = matchTones(away, home);
        for (const half of [tones.away, tones.home]) {
          expect(half).toMatch(/^#[0-9a-f]{6}$/);
          expect(whiteContrast(half), half).toBeGreaterThanOrEqual(MIN_CONTRAST);
        }
        expect(whiteContrast(teamTone(away))).toBeGreaterThanOrEqual(MIN_CONTRAST);
      }),
      { numRuns: 2000 },
    );
  });

  it('tells the two halves apart, even in the same colour through and through', () => {
    const navy = team('0c2340', '0c2340');
    const same = matchTones(navy, { ...navy, displayName: 'Boston Harbors' });
    expect(apart(same.away, same.home)).toBeGreaterThan(40);
    // The visitors change shirts: their second colour, while the hosts keep their own.
    const alone = teamTone(team('0c2340'));
    const second = matchTones(team('0c2340', 'c8102e'), team('0b2240', 'ffffff', 'Boston Harbors'));
    expect(second.home).toBe(teamTone(team('0b2240')));
    expect(apart(second.away, alone)).toBeGreaterThan(80);
    fc.assert(
      fc.property(anyTeam, anyTeam, (away, home) => {
        const tones = matchTones(away, home);
        expect(apart(tones.away, tones.home), `${tones.away} ${tones.home}`).toBeGreaterThan(8);
      }),
      { numRuns: 1000 },
    );
  });

  it('keeps a colour that is dark enough as it is, in its own hue', () => {
    const [r, g, b] = rgb(teamTone(team('006341')));
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
    // White says nothing about a team that has another colour.
    expect(teamTone(team('ffffff', 'c8102e'))).toBe(teamTone(team('c8102e')));
    // None at all: one of its own, by its name, the same every time.
    expect(teamTone(team(null))).toBe(teamTone(team(null)));
    expect(teamTone(team(null, null, 'Boston Harbors'))).not.toBe(teamTone(team(null)));
  });
});
