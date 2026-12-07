// @vitest-environment node
/** Property tests for My Videos' recording entries (myvideos.ts). */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { RecordingFile } from '@/api/types';

import { recordingEntry } from './myvideos';

const pad = (n: number) => String(n).padStart(2, '0');

/** A programme-like name: words of letters, so it never ends in a stamp or an extension. */
const name = fc.array(fc.stringMatching(/^[A-Za-z][a-z]{0,9}$/), { minLength: 1, maxLength: 4 }).map((w) => w.join(' '));
/** The date or date-and-time stamps recorders put at the end of a file name. */
const stamp = fc
  .record({ y: fc.integer({ min: 2000, max: 2099 }), mo: fc.integer({ min: 1, max: 12 }), d: fc.integer({ min: 1, max: 28 }), h: fc.integer({ min: 0, max: 23 }), mi: fc.integer({ min: 0, max: 59 }), style: fc.integer({ min: 0, max: 3 }) })
  .map(({ y, mo, d, h, mi, style }) =>
    [`${y}-${pad(mo)}-${pad(d)}`, `${y}${pad(mo)}${pad(d)}_${pad(h)}${pad(mi)}`, `(${y}-${pad(mo)}-${pad(d)} ${pad(h)}.${pad(mi)})`, `${y}-${pad(mo)}-${pad(d)}T${pad(h)}-${pad(mi)}`][style]!,
  );
const sep = fc.constantFrom(' ', '_', ' - ', '.');
const ext = fc.constantFrom('ts', 'mkv', 'mp4', 'TS');

const file = (fileName: string): RecordingFile => ({ id: 'rf1', fileName, sizeBytes: 1, date: '2026-10-19T20:00:00Z', fileAvailable: true, status: 'completed' });

describe('recordingEntry', () => {
  it('titles a file with no programme or channel by its name, without the extension or the date stamp', () => {
    fc.assert(
      fc.property(name, fc.option(fc.tuple(sep, stamp), { nil: undefined }), ext, (n, stamped, e) => {
        const fileName = `${n}${stamped ? stamped[0] + stamped[1] : ''}.${e}`;
        expect(recordingEntry(file(fileName)).title).toBe(n);
      }),
      { examples: [['Matchday Live', [' ', '2026-09-28'], 'ts']] },
    );
  });
});
