import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PlayerSource } from '@/api/types';

type Listener = (...args: unknown[]) => void;

/** The same stand-in for mpegts.js as engines.test.ts, cut to what a restart touches. */
class FakeTsPlayer {
  static created: FakeTsPlayer[] = [];
  listeners = new Map<string, Listener[]>();
  _player_engine = { _mse_controller: { _needCleanupSourceBuffer: () => true } };
  constructor(public source: { url?: string }) {
    FakeTsPlayer.created.push(this);
  }
  on(evt: string, l: Listener): void {
    this.listeners.set(evt, [...(this.listeners.get(evt) ?? []), l]);
  }
  off(): void {}
  attachMediaElement(): void {}
  detachMediaElement(): void {}
  load(): void {}
  unload(): void {}
  destroy(): void {}
}
vi.mock('mpegts.js', () => ({
  default: {
    isSupported: () => true,
    getFeatureList: () => ({ mseLivePlayback: true }),
    createPlayer: (s: FakeTsPlayer['source']) => new FakeTsPlayer(s),
    LoggingControl: { applyConfig: () => undefined },
    Events: { ERROR: 'error', LOADING_COMPLETE: 'loading_complete', STATISTICS_INFO: 'statistics_info' },
    ErrorTypes: { NETWORK_ERROR: 'NetworkError', MEDIA_ERROR: 'MediaError', OTHER_ERROR: 'OtherError' },
    ErrorDetails: { MEDIA_CODEC_UNSUPPORTED: 'CodecUnsupported', MEDIA_FORMAT_UNSUPPORTED: 'FormatUnsupported', MEDIA_FORMAT_ERROR: 'FormatError' },
  },
}));

const { createEngine } = await import('./engines');

afterEach(() => {
  delete (window as unknown as { MediaSource?: unknown }).MediaSource;
});

type Plan = { url: string; at: number };
type Press = { kind: 'pause' } | { kind: 'play' } | { kind: 'seek'; to: number };

const press: fc.Arbitrary<Press> = fc.oneof(
  fc.constant({ kind: 'pause' as const }),
  fc.constant({ kind: 'play' as const }),
  fc.integer({ min: 100, max: 1700 }).map((to) => ({ kind: 'seek' as const, to })),
);

describe('mpegts engine props (d594b980: a pause or play pressed while an MPEG-TS restart resolved was lost)', () => {
  it('the new stream plays exactly when the last pause or play pressed during the restart (or the state before it) says play', async () => {
    const run = async (startPaused: boolean, presses: Press[]) => {
      FakeTsPlayer.created = [];
      (window as unknown as { MediaSource?: unknown }).MediaSource = function MediaSource() {};
      const el = document.createElement('video');
      const state = { t: 0, paused: startPaused };
      el.play = vi.fn(() => Promise.resolve());
      el.pause = vi.fn();
      el.load = vi.fn();
      Object.defineProperty(el, 'currentTime', { get: () => state.t, set: (v: number) => (state.t = v), configurable: true });
      Object.defineProperty(el, 'readyState', { get: () => 0, configurable: true });
      Object.defineProperty(el, 'paused', { get: () => state.paused, configurable: true });
      Object.defineProperty(el, 'buffered', { get: () => ({ length: 0, start: () => 0, end: () => 0 }), configurable: true });
      const pending: { t: number; resolve: (p: Plan) => void }[] = [];
      const seeker = { duration: () => 1800, usable: () => true, startAt: vi.fn((t: number) => new Promise<Plan>((resolve) => pending.push({ t, resolve }))) };
      const source: PlayerSource = { url: 'http://h/v.ts', kind: 'direct', title: 't', isLive: false, isRadio: false };
      const engine = await createEngine(el, source, 'http://h/v.ts', { onTracks: vi.fn(), onError: vi.fn(), onWaiting: vi.fn() }, { captions: false, seeker });
      // InlinePlayer's controller: the engine first, the element when the engine does not take it.
      const controller = (paused: boolean) => {
        if (engine.setPaused?.(paused)) return;
        if (paused) el.pause();
        else void el.play();
      };
      engine.seek?.(600);
      // The torn-down element reads as paused and fires nothing.
      state.paused = true;
      let wantPlay = !startPaused;
      for (const p of presses) {
        if (p.kind === 'seek') engine.seek?.(p.to);
        else {
          wantPlay = p.kind === 'play';
          controller(p.kind === 'pause');
        }
      }
      // Attaching the new stream runs the load algorithm: a play() made before it is undone.
      vi.mocked(el.play).mockClear();
      for (const p of pending) p.resolve({ url: `http://h/v.ts?from=${p.t}`, at: p.t });
      await vi.waitFor(() => expect(FakeTsPlayer.created.length).toBeGreaterThanOrEqual(2));
      for (let i = 0; i < 5; i++) await Promise.resolve();
      expect(vi.mocked(el.play).mock.calls.length > 0).toBe(wantPlay);
      engine.destroy();
    };
    // The concrete cases: Space during a seek's restart, and play during a paused one across a second seek.
    await run(false, [{ kind: 'pause' }]);
    await run(true, [{ kind: 'play' }, { kind: 'seek', to: 700 }]);
    await fc.assert(fc.asyncProperty(fc.boolean(), fc.array(press, { maxLength: 5 }), run), { numRuns: 60 });
  });
});
