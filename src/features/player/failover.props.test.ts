import fc from 'fast-check';
import i18next from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS, type ItemRef, type LiveAlternate, type PlayerSource } from '@/api/types';

const handlers: Record<string, (args: unknown) => unknown> = {};
const rpcMock = vi.fn(async (name: string, args?: unknown) => {
  const h = handlers[name];
  if (!h) throw new Error(`unmocked rpc ${name}`);
  return h(args);
});

vi.mock('@/api/transport', () => ({
  rpc: (name: string, args?: unknown) => rpcMock(name, args),
  isDesktop: false,
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('./parentalHook', () => ({ ensurePlaybackAllowed: async () => true }));

const store = await import('./store');
const media = await import('./media');
const failover = await import('./failover');
const reconnect = await import('./reconnect');
const pins = await import('./livePins');
const { useToastStore } = await import('@/ui/Toast');
const { usePlayerStore, reportStatus } = store;

const ref = (sourceId: string, itemId: string): ItemRef => ({ sourceId, contentType: 'live', itemId });
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

let unbind: () => void = () => undefined;
afterEach(() => {
  unbind();
  store.__resetPlayerForTests();
});

/** Fails a live channel over to a copy on another source and returns the names the toast was given. */
async function failOver(originTitle: string, altName: string, strip: boolean): Promise<{ channel: unknown; detail: unknown }> {
  unbind();
  for (const k of Object.keys(handlers)) delete handlers[k];
  rpcMock.mockClear();
  localStorage.clear();
  pins.__resetLivePins();
  store.__resetPlayerForTests();
  failover.__resetFailover();
  media.resetMedia();
  useToastStore.setState({ toasts: [] });
  store.setSettingsCache({ ...DEFAULT_SETTINGS, stripCountryPrefix: strip });
  const alternate: LiveAlternate = {
    channel: { ref: ref('s2', '20'), name: altName, categoryId: 'c', categoryName: 'C', isRadio: false },
    sourceName: 'Source s2',
    sourceKind: 'xtream',
    quality: 'hd',
    matchedBy: 'name',
  };
  handlers['live.alternates'] = () => ({ key: 'k', quality: 'hd', alternates: [alternate] });
  handlers['recent.add'] = () => undefined;
  handlers['positions.get'] = () => null;
  handlers['sources.get'] = (a) => ({ id: (a as { id: string }).id, kind: 'xtream', name: 'S' });
  handlers['epg.nowNext'] = () => [];
  handlers['xtream.streamUrl'] = (a) => {
    const r = (a as { ref: ItemRef }).ref;
    return { url: `http://${r.sourceId}/live/${r.itemId}.m3u8`, kind: 'hls', title: 'x', isLive: true, isRadio: false };
  };
  unbind = reconnect.bindRecovery();
  const origin: PlayerSource = { url: 'http://s1/live/1.m3u8', kind: 'hls', title: originTitle, isLive: true, isRadio: false, ref: ref('s1', '1') };
  await usePlayerStore.getState().play(origin);
  reportStatus('playing');
  await settle();
  const t = vi.spyOn(i18next, 't');
  try {
    reportStatus('error', 'HTTP 404');
    await vi.waitFor(() => expect(usePlayerStore.getState().source?.ref?.sourceId).toBe('s2'));
    const arg = (key: string) => (t.mock.calls.find(([k]) => k === key)?.[1] as { channel?: unknown } | undefined)?.channel;
    return { channel: arg('player:liveFailoverSwitched'), detail: arg('player:liveFailoverSwitchedDetail') };
  } finally {
    t.mockRestore();
  }
}

const TAGS = ['US', 'UK', 'FR', 'DE', 'CA', 'ES', 'IT', 'LATAM'] as const;
const word = fc.stringMatching(/^[A-Z][a-z]{2,7}$/);
const name = fc.array(word, { minLength: 1, maxLength: 3 }).map((w) => w.join(' '));

describe('failoverLive props (73ffb3a8: the failover toast led with the provider tag, "US| ABC (Backup)")', () => {
  it('the toast names both channels with the place tag after the name, or no tag with the strip setting on', async () => {
    const run = async (tag: string, base: string, strip: boolean) => {
      const tagged = `${tag}| ${base}`;
      // With the strip setting on, the player already holds the stripped title.
      const r = await failOver(strip ? base : tagged, `${tag}| ${base} HD`, strip);
      expect(r.channel).toBe(strip ? `${base} HD` : `${base} HD (${tag})`);
      expect(r.detail).toBe(strip ? base : `${base} (${tag})`);
    };
    // The concrete case: "UK| Sky Sports 1" failed over to "UK| Sky Sports 1 HD".
    await run('UK', 'Sky Sports 1', false);
    await fc.assert(fc.asyncProperty(fc.constantFrom(...TAGS), name, fc.boolean(), run), { numRuns: 25 });
  });
});
