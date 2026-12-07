/**
 * Catch-up URL building over generated channel URLs and programme windows. The account's user
 * name and password sit in the path of an Xtream-style URL as the playlist wrote them (already
 * percent-encoded where needed): the archive URL must carry them byte for byte, and the player's
 * later seek (archiveRequest) must only move the start minute.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { PlayerSource } from '@/api/types';
import { archiveRequest } from '@/features/player/archiveRequest';

import { fillCatchupTemplate, resolveM3uCatchupUrl } from './catchup';
import { MINUTE } from './epgTime';

/** A path segment as playlists write credentials: unreserved and sub-delims, '@', ':', and percent escapes. */
const segment = fc
  .array(fc.oneof(fc.constantFrom('live', ...'abcXYZ019-_~!$&\'()*+,;=:@'.split('')), fc.constantFrom('%20', '%2F', '%3F', '%23', '%25', '%C3%A9')), { minLength: 1, maxLength: 10 })
  .map((parts) => parts.join(''));
const host = fc.constantFrom('http://h.example', 'https://h.example:8080', 'http://10.0.0.1:25461', 'http://h.example/sub');
const query = fc.constantFrom('', '?token=a%26b', '?a=1&b=2');
const minute = fc.integer({ min: Date.UTC(2020, 0, 1) / MINUTE, max: Date.UTC(2030, 0, 1) / MINUTE }).map((m) => m * MINUTE);
const window = fc.tuple(minute, fc.integer({ min: 1, max: 600 }), fc.integer({ min: 0, max: 7 * 24 * 60 })).map(([start, mins, after]) => ({
  start,
  end: start + mins * MINUTE,
  now: start + after * MINUTE,
}));
const stamp = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ':').replace(/:(\d\d)$/, '-$1');

describe('Xtream-style (xc) catch-up', () => {
  it('keeps the credentials and query byte for byte and names the programme start and length', () => {
    fc.assert(
      fc.property(host, fc.boolean(), segment, segment, fc.integer({ min: 1, max: 999_999 }), fc.constantFrom('', '.ts', '.m3u8'), query, window, (base, live, user, pass, id, ext, q, w) => {
        const url = `${base}/${live ? 'live/' : ''}${user}/${pass}/${id}${ext}${q}`;
        const channel = { url, archive: { enabled: true }, catchup: { type: 'xc' } };
        const out = resolveM3uCatchupUrl(channel, w);
        const minutes = Math.max(1, Math.ceil(Math.max(60, Math.floor((w.end - w.start) / 1000)) / 60));
        expect(out).toBe(`${base}/timeshift/${user}/${pass}/${minutes}/${stamp(w.start)}/${id}${ext === '.m3u8' ? '.m3u8' : '.ts'}${q}`);
      }),
      { numRuns: 2000 },
    );
  });

  it('a seek inside the archive moves only the start minute, keeping credentials, length and query', () => {
    fc.assert(
      fc.property(host, segment, segment, fc.integer({ min: 1, max: 999_999 }), query, window, fc.double({ min: 0, max: 1, noNaN: true }), (base, user, pass, id, q, w, at) => {
        const url = resolveM3uCatchupUrl({ url: `${base}/live/${user}/${pass}/${id}.ts${q}`, archive: { enabled: true }, catchup: { type: 'xc' } }, w)!;
        const durationSeconds = (w.end - w.start) / 1000;
        const source: PlayerSource = { url, kind: 'direct', title: 't', isLive: false, isRadio: false, catchupProgramStart: new Date(w.start).toISOString(), durationSeconds };
        const seconds = at * durationSeconds;
        const req = archiveRequest(source, seconds);
        const offset = Math.floor(seconds / 60) * 60;
        if (offset >= durationSeconds) {
          expect(req).toBeNull();
          return;
        }
        // URL parsing may percent-encode what the playlist left bare; the credentials themselves stay.
        const expected = new URL(url);
        expected.pathname = expected.pathname.replace(stamp(w.start), stamp(w.start + offset * 1000));
        expect(req).toEqual({ url: expected.href, offset, duration: durationSeconds - offset });
      }),
      { numRuns: 1000 },
    );
  });
});

describe('fillCatchupTemplate', () => {
  it('fills every known token with whole numbers or digits, never NaN or a negative length', () => {
    const template = '{utc}|${start}|{utcend}|${end}|{lutc}|${now}|${timestamp}|{duration}|{duration:60}|{offset:60}|{Y}-{m}-{d} {H}:{M}:{S}|{utc:Y-m-d:H-M}|{unknown}';
    fc.assert(
      fc.property(window, (w) => {
        const parts = fillCatchupTemplate(template, w).split('|');
        expect(parts.slice(0, 10).every((p) => /^\d+$/.test(p))).toBe(true);
        expect(parts[0]).toBe(String(w.start / 1000));
        expect(parts[2]).toBe(String(w.end / 1000));
        expect(parts[7]).toBe(String((w.end - w.start) / 1000));
        expect(parts[10]).toBe(new Date(w.start).toISOString().slice(0, 19).replace('T', ' '));
        expect(parts[11]).toBe(stamp(w.start));
        expect(parts[12]).toBe('{unknown}');
      }),
      { numRuns: 1000 },
    );
  });
});

describe('shift catch-up', () => {
  it('adds utc and lutc as one more query parameter of the live URL', () => {
    fc.assert(
      fc.property(host, segment, query, window, (base, path, q, w) => {
        const url = `${base}/${path}/stream.m3u8${q}`;
        const out = resolveM3uCatchupUrl({ url, archive: { enabled: true } }, w)!;
        expect(out.startsWith(url)).toBe(true);
        expect(out.split('?')).toHaveLength(2);
        const params = new URL(out).searchParams;
        expect(params.get('utc')).toBe(String(w.start / 1000));
        expect(params.get('lutc')).toBe(String(w.now / 1000));
      }),
      { numRuns: 1000 },
    );
  });
});
