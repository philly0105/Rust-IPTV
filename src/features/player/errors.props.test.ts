import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import en from '@/i18n/en/player.json';

import { errorCopyKeys, NO_VIDEO_MESSAGE, type ExternalRoute, type StreamErrorClass } from './errors';

const CLASSES: StreamErrorClass[] = ['engineMissing', 'offline', 'auth', 'notFound', 'timeout', 'server', 'unsupported', 'network', 'media', 'crashed', 'generic', 'connectionLimit'];
const MESSAGES = [undefined, 'HTTP 503', 'HTTP 502', NO_VIDEO_MESSAGE, 'This channel is locked by parental controls', 'Unsupported codec hevc', 'boom'];
const text = (key: string): string => (en as Record<string, string>)[key] ?? '';

describe('errorCopyKeys props (9ae29e08: the hint said "try another source" on screens that offer no other source)', () => {
  it('with no other source on offer, no hint names one; the title and the hint with sources on offer are unchanged', () => {
    const run = (cls: StreamErrorClass, message: string | undefined, live: boolean, external: ExternalRoute, connections: { active: number; max: number } | null) => {
      const without = errorCopyKeys(cls, { message, live, external, connections, others: false });
      const withOthers = errorCopyKeys(cls, { message, live, external, connections, others: true });
      expect(text(without.hint), without.hint).not.toBe('');
      expect(text(without.hint), without.hint).not.toMatch(/another source/i);
      expect(without.title).toBe(withOthers.title);
      // Unknown (no failover lookup yet) keeps the words that offer it.
      expect(errorCopyKeys(cls, { message, live, external, connections })).toEqual(withOthers);
    };
    // The concrete case: a movie the browser cannot decode, with nothing else to try.
    run('unsupported', 'Unsupported codec hevc', false, 'none', null);
    run('server', 'HTTP 503', false, 'app', null);
    fc.assert(
      fc.property(
        fc.constantFrom(...CLASSES),
        fc.constantFrom(...MESSAGES),
        fc.boolean(),
        fc.constantFrom<ExternalRoute>('app', 'link', 'none'),
        fc.option(fc.record({ active: fc.nat(5), max: fc.nat(5) }), { nil: null }),
        run,
      ),
    );
  });
});

describe('errorCopyKeys props (fccbf5c9: in the browser, with a link that carries a login, the hint still said to open MPV or VLC)', () => {
  it('with no external player to hand the stream to, no hint names MPV or VLC', () => {
    // engineMissing and crashed are embedded mpv failing to start or stopping, which only the desktop app has.
    const classes = CLASSES.filter((c) => c !== 'engineMissing' && c !== 'crashed');
    const run = (cls: StreamErrorClass, message: string | undefined, live: boolean, others: boolean | undefined) => {
      const keys = errorCopyKeys(cls, { message, live, external: 'none', others });
      expect(text(keys.hint), keys.hint).not.toBe('');
      expect(text(keys.hint), keys.hint).not.toMatch(/\bmpv\b|\bvlc\b/i);
    };
    // The concrete case: an Xtream movie in a codec the browser cannot decode.
    run('unsupported', 'Unsupported codec hevc', false, undefined);
    fc.assert(fc.property(fc.constantFrom(...classes), fc.constantFrom(...MESSAGES), fc.boolean(), fc.constantFrom(true, false, undefined), run));
  });
});
