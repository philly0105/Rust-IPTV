// @vitest-environment node
/** Property tests for the Downloads speed details' sentences (transferText.ts). */
import fc from 'fast-check';
import i18next from 'i18next';
import { describe, expect, it } from 'vitest';

import type { OneConnectionReason } from '@/api/types';
import library from '@/i18n/en/library.json';

import { formatSpeedLimit } from './format';
import { limitingText, noteText } from './transferText';

const i18n = i18next.createInstance();
void i18n.init({ lng: 'en', ns: ['library'], defaultNS: 'library', resources: { en: { library } }, interpolation: { escapeValue: false }, initAsync: false });
const t = i18n.getFixedT('en', 'library');
const nameOf = (id: string) => `Source ${id}`;

const REASONS: OneConnectionReason[] = ['changed', 'refused', 'noHoles', 'unreachable'];
const perConnection = (bytesPerSecond: number) => limitingText(t, { kind: 'perConnection', bytesPerSecond }, nameOf, 'en');

describe('limitingText: perConnection', () => {
  it('says nothing for a zero or unknown figure, rather than a sentence with no number', () => {
    fc.assert(
      fc.property(fc.oneof(fc.constant(0), fc.double({ max: 0, noNaN: true }), fc.constant(Number.NaN), fc.constant(Number.POSITIVE_INFINITY)), (bps) => {
        expect(perConnection(bps)).toBe('');
      }),
      { examples: [[0]] },
    );
  });

  it('names a positive figure, never an empty one', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 2 ** 40 }), (bps) => {
        const text = perConnection(bps);
        expect(text).toContain(formatSpeedLimit(bps, 'en'));
        expect(text).not.toMatch(/about\s*$/);
      }),
    );
  });

  it('writes a round figure in the speed-limit units, with no trailing .0 ("6 MB/s")', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 99 }), fc.constantFrom(['KB', 1024], ['MB', 1024 ** 2], ['GB', 1024 ** 3]), (n, [unit, size]) => {
        expect(perConnection(n * (size as number))).toContain(`about ${n} ${unit as string}/s`);
      }),
      { examples: [[6, ['MB', 1024 ** 2]]] },
    );
  });
});

describe('noteText: oneConnection', () => {
  it('gives each fall-back reason its own sentence, so none is blamed on a refusal it was not', () => {
    fc.assert(
      fc.property(fc.constantFrom(...REASONS), fc.constantFrom(...REASONS), (a, b) => {
        const ta = noteText(t, { kind: 'oneConnection', reason: a }, nameOf);
        const tb = noteText(t, { kind: 'oneConnection', reason: b }, nameOf);
        expect(ta).not.toBe('');
        expect(ta === tb).toBe(a === b);
      }),
      { examples: [['unreachable', 'refused']] },
    );
  });
});
