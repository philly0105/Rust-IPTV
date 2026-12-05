/**
 * The development-only timeshift trace posts its entries to the dev server, which appends them to
 * a local file that tends to end up attached to bug reports. Stream URLs carry the provider login
 * (Xtream puts the username and password in the path, other providers use `?password=` or
 * `?token=` queries, some put `user:pass@` before the host), so the trace must never record them,
 * whether the URL comes in an event name, a field, or an mpegts.js `[IPTV-TS]` console line.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import type { PlayerSource } from '@/api/types';

import { captureMpegtsArchiveTrace, traceTimeshift } from './timeshiftDiagnostics';

const SECRETS = ['alice', 's3cr3tPass', 'bobuser', 'hunter2', 'tok-123456'];

const URLS = [
  'http://provider.example:8080/live/alice/s3cr3tPass/1234.ts',
  'http://provider.example:8080/timeshift/alice/s3cr3tPass/120/2026-12-05:20-00/1234.ts',
  'http://provider.example:8080/alice/s3cr3tPass/1234.ts',
  'https://cdn.example/stream.m3u8?username=bobuser&password=hunter2',
  'https://cdn.example/play/1234.ts?token=tok-123456',
  'http://bobuser:hunter2@provider.example/stream.ts',
];

const catchup: PlayerSource = {
  url: URLS[1]!,
  kind: 'direct',
  title: 'News',
  isLive: false,
  isRadio: false,
  catchupProgramStart: '2026-12-05T20:00:00Z',
};

let fetchMock: Mock;
const realInfo = console.info;

function posted(): string[] {
  return fetchMock.mock.calls.map(([, init]) => String((init as RequestInit).body));
}

function leaks(bodies: string[]): string[] {
  return SECRETS.filter((secret) => bodies.some((body) => body.includes(secret)));
}

beforeEach(() => {
  vi.stubEnv('DEV', true);
  vi.stubEnv('MODE', 'development');
  fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  console.info = realInfo;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('timeshift trace never records stream credentials', () => {
  it('redacts credentials in event names and string fields', () => {
    for (const url of URLS) {
      traceTimeshift(catchup, `mpegts load ${url}`, { url, reason: `request to ${url} failed`, currentTime: 12.5 });
    }
    const bodies = posted();
    expect(bodies).toHaveLength(URLS.length);
    expect(leaks(bodies)).toEqual([]);
    // Redacted, not dropped: the entry still says which server was involved.
    expect(bodies.join('\n')).toContain('provider.example');
  });

  it('redacts credentials in mpegts.js [IPTV-TS] console lines', () => {
    console.info = vi.fn();
    captureMpegtsArchiveTrace();
    for (const url of URLS) console.info(`[IPTV-TS] open loader=fetch url=${url} from=0`);
    console.info(`unrelated line ${URLS[0]!}`);
    const bodies = posted();
    expect(bodies).toHaveLength(URLS.length);
    expect(leaks(bodies)).toEqual([]);
    expect(bodies.join('\n')).toContain('provider.example');
  });
});
