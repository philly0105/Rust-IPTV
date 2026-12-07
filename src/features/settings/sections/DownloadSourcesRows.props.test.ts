/** Property tests for a source's connection test line in Settings > Downloads (probeStatus). */
import fc from 'fast-check';
import i18next from 'i18next';
import { describe, expect, it } from 'vitest';

import type { ConnectionLimitMode, SourceConnectionLimit } from '@/api/types';
import settings from '@/i18n/en/settings.json';

import { probeStatus } from './DownloadSourcesRows';

const i18n = i18next.createInstance();
void i18n.init({ lng: 'en', ns: ['settings'], defaultNS: 'settings', resources: { en: { settings } }, interpolation: { escapeValue: false }, initAsync: false });
const t = i18n.getFixedT('en', 'settings');

const MODES: ConnectionLimitMode[] = ['accept', 'refuse', 'kickOldest'];

describe('probeStatus', () => {
  it('names the count a test learned whenever it beats the account figure, whatever the mode', () => {
    const limit = fc
      .record({
        reported: fc.option(fc.integer({ min: 1, max: 50 }), { nil: undefined }),
        extra: fc.integer({ min: 1, max: 50 }),
        mode: fc.constantFrom(...MODES),
      })
      .map(({ reported, extra, mode }): SourceConnectionLimit => ({
        sourceId: 'x1',
        reported,
        learned: (reported ?? 0) + extra,
        mode,
        probing: false,
        disabled: false,
      }));
    fc.assert(
      fc.property(limit, (l) => {
        const line = probeStatus(t, { limit: l, off: false, single: false, lang: 'en' });
        expect(line).toContain(t('downloadProbeLearnedAccept', { count: l.learned }));
      }),
      // A panel that reports 1, took 3 and refused a 4th records `refuse` with 3 learned.
      { examples: [[{ sourceId: 'x1', reported: 1, learned: 3, mode: 'refuse', probing: false, disabled: false }]] },
    );
  });
});
