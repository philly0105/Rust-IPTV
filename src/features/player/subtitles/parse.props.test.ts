/**
 * The subtitle parser over generated files: any mix of timing lines, text, markup, entities and
 * junk gives cues with finite times, start before end, and non-empty, well-formed text; ASS cues
 * come out in start order. The players hand these straight to the renderer, which assumes all of it.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { parseSubtitles, SubtitleParseError, type SubtitleCue, type SubtitleFormat } from './parse';

const stamp = fc
  .record({ h: fc.integer({ min: 0, max: 120 }), m: fc.integer({ min: 0, max: 70 }), s: fc.integer({ min: 0, max: 70 }), f: fc.integer({ min: 0, max: 999 }), sep: fc.constantFrom(',', '.') })
  .map(({ h, m, s, f, sep }) => `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${f}`);
const textLine = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 12 }),
  fc.constantFrom('<i>x</i>', '{\an8}y', '&amp;', '&#xD800;', '&#56320;', '&#x1F600;', '&#0;', '&#x110000;', '\N', '{\p1}m 0 0{\p0}z', '', '  ', '12'),
);
const srtCue = fc.record({ a: stamp, b: stamp, body: fc.array(textLine, { maxLength: 3 }) }).map(({ a, b, body }) => [`${a} --> ${b}`, ...body, ''].join('\n'));
const srtFile = fc.array(fc.oneof(srtCue, textLine), { maxLength: 12 }).map((parts) => parts.join('\n'));
const assFile = fc
  .array(fc.record({ a: stamp, b: stamp, text: fc.array(textLine, { maxLength: 3 }).map((t) => t.join('')) }), { maxLength: 12 })
  .map((rows) => ['[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text', ...rows.map((r) => `Dialogue: 0,${r.a},${r.b},Default,,0,0,0,,${r.text}`)].join('\n'));

const cuesOf = (text: string, format: SubtitleFormat): SubtitleCue[] => {
  try {
    return parseSubtitles(text, format);
  } catch (e) {
    expect(e).toBeInstanceOf(SubtitleParseError);
    return [];
  }
};

function checkCues(cues: SubtitleCue[]) {
  for (const c of cues) {
    expect(Number.isFinite(c.start) && Number.isFinite(c.end)).toBe(true);
    expect(c.start).toBeGreaterThanOrEqual(0);
    expect(c.end).toBeGreaterThan(c.start);
    expect(c.text).not.toBe('');
    expect(/\p{Cs}/u.test(c.text)).toBe(false);
  }
}

describe('parseSubtitles', () => {
  it('leaves a numeric reference to half a surrogate pair as written (the shrunk counterexample)', () => {
    expect(parseSubtitles('0:00:00,0 --> 0:00:00,1\n&#xD800; &#56320; &#x1F600;\n', 'srt')[0]?.text).toBe('&#xD800; &#56320; \u{1F600}');
  });

  it('gives SRT and WebVTT cues with finite times, start before end, and non-empty well-formed text', () => {
    fc.assert(
      fc.property(srtFile, fc.constantFrom<SubtitleFormat>('srt', 'vtt'), (file, format) => checkCues(cuesOf(file, format))),
      { numRuns: 2000 },
    );
  });

  it('gives ASS cues with the same guarantees, in start order', () => {
    fc.assert(
      fc.property(assFile, (file) => {
        const cues = cuesOf(file, 'ass');
        checkCues(cues);
        for (let i = 1; i < cues.length; i++) expect(cues[i]!.start).toBeGreaterThanOrEqual(cues[i - 1]!.start);
      }),
      { numRuns: 2000 },
    );
  });
});
