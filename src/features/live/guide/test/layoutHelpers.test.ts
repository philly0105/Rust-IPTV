/**
 * Review round 1 fixes to the guide's pure helpers: the search query counted in code points like
 * the core (an emoji is one character, a cut never splits a surrogate pair) and the search panel's
 * placement inside the guide page at any width and direction. Also the page's own measures: its
 * channel column, how far a step goes, its days, and when the grid has the room of its top.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { HOUR } from '../../lib/epgTime';
import { panelPlacement } from '../GuideSearchPanel';
import { currentJump, dayName, GUIDE_PHONE_PX, guideColumn, guideGutter, guideJumps, guideStep, jumpDayName, nearestSlot } from '../layout';
import { SEARCH_MAX_CHARS, searchQuery } from '../search';
import { takesRoom } from '../useTopFrame';

describe('searchQuery counts code points, as the core does', () => {
  it('one emoji is one character: too short, so nothing is sent (the hint shows, not an error)', () => {
    expect('📺'.length).toBe(2);
    expect(searchQuery('📺')).toBeNull();
    expect(searchQuery(' 📺 ')).toBeNull();
    expect(searchQuery('📺📺')).toBe('📺📺');
    expect(searchQuery('a📺')).toBe('a📺');
  });

  it('cuts at 100 code points without splitting a surrogate pair', () => {
    const q = searchQuery('📺'.repeat(150))!;
    expect(Array.from(q)).toHaveLength(SEARCH_MAX_CHARS);
    expect(q).toBe('📺'.repeat(SEARCH_MAX_CHARS));
    // No lone surrogate at the end.
    expect(q.charCodeAt(q.length - 1)).toBe('📺'.charCodeAt(1));
  });

  it('a cut that ends on spaces is trimmed again, and stays null when that leaves too little', () => {
    expect(searchQuery(`ab${' '.repeat(120)}cd`)).toBe('ab');
    expect(searchQuery(`a${' '.repeat(120)}cd`)).toBeNull();
    expect(searchQuery('  news  ')).toBe('news');
  });
});

describe('panelPlacement keeps the results panel inside the guide page', () => {
  const MAX = 450; // 30rem at 15px

  it('desktop: the panel hangs from the field’s inline start', () => {
    // Page from x=72 (beside the rail) to 1280; field 484..724.
    const p = panelPlacement({ left: 484, right: 724 }, { left: 72, right: 1280 }, MAX, false)!;
    expect(p.width).toBe(MAX);
    expect(484 + p.left).toBe(484);
  });

  it('phone (390 px, 72 px rail): a field at the page start no longer pushes the panel under the rail or off screen', () => {
    // The field wrapped to the start of its row: 84..360 (full width); page 72..390.
    const p = panelPlacement({ left: 84, right: 360 }, { left: 72, right: 390 }, MAX, false)!;
    expect(p.width).toBe(390 - 72 - 16);
    const left = 84 + p.left;
    expect(left).toBeGreaterThanOrEqual(72 + 8);
    expect(left + p.width).toBeLessThanOrEqual(390 - 8);
  });

  it('the narrow w-44 field the reviewers measured (l=-127 before) lands inside', () => {
    const p = panelPlacement({ left: 84, right: 260 }, { left: 72, right: 390 }, MAX, false)!;
    expect(84 + p.left).toBe(80);
    expect(84 + p.left + p.width).toBe(382);
  });

  it('RTL mirrors it: the panel ends at the field’s right edge, slid back inside the page', () => {
    // RTL rail on the right: page 0..318; field near the page's start (its right side).
    const desk = panelPlacement({ left: 556, right: 796 }, { left: 0, right: 1208 }, MAX, true)!;
    expect(556 + desk.left + desk.width).toBe(796);
    const phone = panelPlacement({ left: 140, right: 306 }, { left: 0, right: 318 }, MAX, true)!;
    expect(140 + phone.left).toBeGreaterThanOrEqual(8);
    expect(140 + phone.left + phone.width).toBeLessThanOrEqual(310);
  });

  it('a field near the page’s end edge slides the panel back from that side too', () => {
    const p = panelPlacement({ left: 900, right: 960 }, { left: 72, right: 1000 }, MAX, false)!;
    expect(900 + p.left + p.width).toBe(992);
    // And in RTL from the other side: a field near the page's left edge.
    const rtl = panelPlacement({ left: 100, right: 160 }, { left: 72, right: 1000 }, MAX, true)!;
    expect(100 + rtl.left).toBe(80);
  });

  it('null when there is nothing to measure (jsdom, a page with no width)', () => {
    expect(panelPlacement({ left: 0, right: 0 }, { left: 0, right: 0 }, MAX, false)).toBeNull();
  });
});

describe('the channel column starts on the page\'s own margin', () => {
  const tokens = readFileSync('src/styles/tokens.css', 'utf8');

  it('guideGutter is what tokens.css makes of --page-gutter', () => {
    const [phone, wide] = [...tokens.matchAll(/--page-gutter: ([^;]+);/g)].map((m) => m[1]);
    expect(phone).toBe('1.25rem');
    expect(wide).toBe('clamp(2rem, 4.5vw, 7rem)');
    expect(tokens).toMatch(new RegExp(`width >= ${GUIDE_PHONE_PX / 16}rem\\) {\\s+:root {\\s+--page-gutter`));
    expect(guideGutter(390, 15, true)).toBe(18.75);
    expect(guideGutter(660, 15, false)).toBe(30);
    expect(guideGutter(1440, 15, false)).toBeCloseTo(64.8);
    expect(guideGutter(3840, 15, false)).toBe(105);
  });

  it('beside it there is room for a logo, the name and the number; on a phone for the logo', () => {
    expect(guideColumn(1440, 15, false)).toBe(Math.round(64.8 + 187.5));
    expect(guideColumn(390, 15, true)).toBe(Math.round(18.75 + 60));
    // It grows with the interface scale.
    expect(guideColumn(1440, 18, false)).toBe(Math.round(64.8 + 225));
  });
});

describe('where the time goes', () => {
  const at = (h: number, m = 0, day = 14) => new Date(2026, 9, day, h, m).getTime();

  it('a step ends on a slot line, and leaves some of what was on screen', () => {
    expect(nearestSlot(at(9, 14))).toBe(at(9));
    expect(nearestSlot(at(9, 16))).toBe(at(9, 30));
    // An hour at least, three at most, always at least half an hour less than the view.
    expect([0, 1, 2, 2.5, 3.6, 9].map((h) => guideStep(h * HOUR) / HOUR)).toEqual([1, 1, 1.5, 2, 3, 3]);
  });

  it('names a day as people say it, with its date once it is further off', () => {
    const now = at(10, 40, 27);
    expect(dayName(at(23, 0, 26), now, 'en')).toBe('Yesterday');
    expect(dayName(now, now, 'en')).toBe('Today');
    expect(dayName(at(0, 0, 28), now, 'en')).toBe('Tomorrow');
    expect(dayName(at(12, 0, 30), now, 'en')).toBe('Fri, Oct 30');
    expect(dayName(now, now, 'de')).toBe('Heute');
    expect(jumpDayName(at(18, 0, 28), now, 'en')).toBe('Tomorrow');
    expect(jumpDayName(at(18, 0, 30), now, 'en')).toBe('Friday');
  });

  it('offers yesterday, now, this evening and the days to come, in the order of time', () => {
    const jumps = guideJumps(at(10, 20));
    expect(jumps.map((j) => j.id)).toEqual(['yesterday', 'now', 'tonight', 'tomorrow', 'day2', 'day3']);
    expect(jumps.map((j) => j.at)).toEqual([at(18, 0, 13), at(10, 20), at(20), at(18, 0, 15), at(18, 0, 16), at(18, 0, 17)]);
    expect([...jumps].sort((a, b) => a.at - b.at)).toEqual(jumps);
    // Once eight is near it is the next full hour, and late in the evening it is gone.
    const tonight = (now: number) => guideJumps(now).find((j) => j.id === 'tonight')?.at;
    expect(tonight(at(19, 30))).toBe(at(20));
    expect(tonight(at(19, 45))).toBe(at(21));
    expect(tonight(at(21, 5))).toBe(at(22));
    expect(tonight(at(23, 10))).toBeUndefined();
  });

  it('marks the jump that is on screen, or none', () => {
    const now = at(10, 20);
    const jumps = guideJumps(now);
    const on = (from: number, hours = 3) => currentJump(jumps, [from, from + hours * HOUR], now);
    expect(on(at(10, 8))).toBe('now');
    // Now far to the end of the view, or gone from it: it is the day that counts.
    expect(on(at(8))).toBeNull();
    expect(on(at(20))).toBe('tonight');
    expect(on(at(18, 0, 15))).toBe('tomorrow');
    expect(on(at(3, 0, 15))).toBe('tomorrow');
    expect(on(at(18, 0, 13))).toBe('yesterday');
    expect(on(at(18, 0, 20))).toBeNull();
    // A last half hour of the day before does not name the view.
    expect(on(at(23, 45, 14))).toBe('tomorrow');
  });
});

describe('takesRoom: when the grid has the room of the page\'s top', () => {
  const row = 60;
  it('takes it a little way down, and gives it back at the first rows only', () => {
    expect(takesRoom(false, 30, 5000, row)).toBe(false);
    expect(takesRoom(false, 40, 5000, row)).toBe(true);
    expect(takesRoom(true, 20, 5000, row)).toBe(true);
    expect(takesRoom(true, 10, 5000, row)).toBe(false);
  });

  it('a list that would nearly fit does not take it, or it would jump back at once', () => {
    expect(takesRoom(false, 40, 100, row)).toBe(false);
    // Once taken, a list that got shorter keeps it until it is back at its top.
    expect(takesRoom(true, 40, 0, row)).toBe(true);
  });
});
