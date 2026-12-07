import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PlayerSource } from '@/api/types';
import { applyLanguage, i18n } from '@/i18n';

import { createEngine, type EngineTracks } from './engines';

afterEach(async () => {
  await applyLanguage('en');
});

const APP_LANGS = ['en', 'de', 'fr', 'es', 'it', 'ja', 'ru', 'pl', 'hu', 'tr', 'ko', 'el'] as const;
const MOVIE: PlayerSource = { url: 'http://h/m.mp4', kind: 'direct', title: 't', isLive: false, isRadio: false };

/** A track as the element lists it: unnamed (no label, no language) or named. */
type Track = { named: boolean };

describe('native engine track props (fccbf5c9: unnamed tracks read "Audio 2" and "Subtitle 1" in English whatever the app language)', () => {
  it('an audio or subtitle track with neither name nor language is called by its number in the app language', async () => {
    const run = async (app: string, audio: Track[], text: Track[]) => {
      await applyLanguage(app);
      const el = document.createElement('video');
      el.play = vi.fn(() => Promise.resolve());
      el.load = vi.fn();
      const listed = <T extends object>(xs: T[]) => Object.assign(xs, { addEventListener() {}, removeEventListener() {} });
      Object.defineProperty(el, 'audioTracks', { value: listed(audio.map((a, i) => ({ id: String(i), label: a.named ? `Commentary ${i}` : '', language: '', enabled: i === 0 }))) });
      Object.defineProperty(el, 'textTracks', {
        value: listed(text.map((s, i) => ({ kind: 'subtitles', label: s.named ? `Signs ${i}` : '', language: '', mode: 'disabled' as TextTrackMode }))),
      });
      const onTracks = vi.fn();
      await createEngine(el, MOVIE, MOVIE.url, { onTracks, onError: vi.fn() }, { captions: false });
      el.dispatchEvent(new Event('loadedmetadata'));
      const tracks = onTracks.mock.calls.at(-1)?.[0] as EngineTracks;
      const want = (kind: 'audioFallback' | 'subtitleFallback', named: string | null, index: number) =>
        named ?? i18n.t(kind, { ns: 'player', index, lng: app });
      // The element lists one audio track as no choice at all.
      expect(tracks.audio.map((t) => t.label)).toEqual(audio.length > 1 ? audio.map((a, i) => want('audioFallback', a.named ? `Commentary ${i}` : null, i + 1)) : []);
      expect(tracks.text.map((t) => t.label)).toEqual(text.map((s, i) => want('subtitleFallback', s.named ? `Signs ${i}` : null, i + 1)));
    };
    // The concrete case: a French UI, two unnamed audio tracks and one unnamed subtitle track.
    await run('fr', [{ named: false }, { named: false }], [{ named: false }]);
    const tracks = fc.array(fc.record({ named: fc.boolean() }), { maxLength: 4 });
    await fc.assert(fc.asyncProperty(fc.constantFrom(...APP_LANGS), tracks, tracks, run), { numRuns: 40 });
  });
});
