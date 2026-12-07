/**
 * A guide row's React keys over generated schedules, built the way GuideRow builds them: merged
 * guides (mergePrograms), laid out from the row's first programme (layoutBlocks), grouped
 * (programmeChunks). Chunks are keyed by their 30-minute group and cells by programme start, so
 * both must be unique within a row, and every laid-out cell must sit inside its group's bounds.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { EpgProgram } from '@/api/types';

import { mergePrograms } from '../lib/epgMerge';
import { layoutBlocks, MINUTE, ms } from '../lib/epgTime';
import { programmeChunks } from './programmeChunks';

const BASE = Date.UTC(2026, 9, 25);
const at = fc.integer({ min: 0, max: 288 }).map((m) => BASE + m * 5 * MINUTE);
const written = (t: number, millis: boolean) => (millis ? new Date(t).toISOString() : new Date(t).toISOString().replace('.000Z', 'Z'));
const program = fc
  .record({ s: at, e: at, sm: fc.boolean(), em: fc.boolean() })
  .map(({ s, e, sm, em }): EpgProgram => ({ channelId: 'c', title: 't', start: written(s, sm), end: written(e, em) }));
const list = fc.array(program, { maxLength: 25 });

describe('programmeChunks', () => {
  it('gives unique chunk keys, unique cell keys and cells inside their chunk for any merged guide', () => {
    fc.assert(
      fc.property(list, list, fc.double({ min: 1, max: 12, noNaN: true }), at, (primary, secondary, px, origin) => {
        const programs = mergePrograms(primary, secondary);
        const from = Math.min(origin, ...programs.map((p) => ms(p.start)));
        const chunks = programmeChunks(layoutBlocks(programs, from, Infinity, px, origin));
        for (let i = 1; i < chunks.length; i++) expect(chunks[i]!.key).toBeGreaterThan(chunks[i - 1]!.key);
        const starts = chunks.flatMap((c) => c.blocks.map((b) => b.program.start));
        expect(new Set(starts).size).toBe(starts.length);
        for (const c of chunks) {
          for (const b of c.blocks) {
            expect(b.left).toBeGreaterThanOrEqual(c.left);
            expect(b.left + b.width).toBeLessThanOrEqual(c.left + c.width + 1e-6);
          }
        }
      }),
      { numRuns: 1000 },
    );
  });
});
