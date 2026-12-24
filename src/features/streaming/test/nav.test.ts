import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ContentType, ServiceId } from '@/api/types';
import { SERVICE_IDS } from '@/api/types';

import {
  STREAMING_PATH,
  identPlayed,
  isServiceLang,
  isServiceLangKey,
  isStreamingPath,
  markIdentPlayed,
  parseStreamingPath,
  readLastService,
  readNavVisible,
  readServiceLang,
  rememberLastService,
  rememberNavVisible,
  rememberServiceLang,
  rememberStreamingEntry,
  serviceBrowsePath,
  servicePath,
  serviceTitlePath,
  streamingExitTarget,
  type ServiceSection,
} from '../nav';

const SECTIONS: readonly ServiceSection[] = ['home', 'series', 'movies', 'my-list', 'search'];
const serviceId = fc.constantFrom(...SERVICE_IDS);
/** Ids as providers write them: anything printable, slashes and percent signs included. */
const idText = fc.string({ minLength: 1, maxLength: 24 });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('paths', () => {
  it('builds the section paths', () => {
    expect(servicePath('netflix')).toBe('/streaming/netflix');
    expect(servicePath('netflix', 'home')).toBe('/streaming/netflix');
    expect(servicePath('netflix', 'series')).toBe('/streaming/netflix/series');
    expect(servicePath('hbo-max', 'my-list')).toBe('/streaming/hbo-max/my-list');
    expect(serviceBrowsePath('hulu', 'facet-kids')).toBe('/streaming/hulu/browse/facet-kids');
    expect(serviceBrowsePath('hulu', 'new', 'movie')).toBe('/streaming/hulu/browse/new?kind=movie');
  });

  it('builds title paths for movies and series only', () => {
    expect(serviceTitlePath('netflix', { sourceId: 'src1', contentType: 'movie', itemId: '42' })).toBe('/streaming/netflix/movie/src1/42');
    expect(serviceTitlePath('netflix', { sourceId: 'a b', contentType: 'series', itemId: 'x/y' })).toBe('/streaming/netflix/series/a%20b/x%2Fy');
    expect(serviceTitlePath('netflix', { sourceId: 'src1', contentType: 'live', itemId: '1' })).toBeUndefined();
    expect(serviceTitlePath('netflix', { sourceId: 'src1', contentType: 'radio', itemId: '1' })).toBeUndefined();
  });

  it('round-trips every section', () => {
    fc.assert(
      fc.property(serviceId, fc.constantFrom(...SECTIONS), (id, section) => {
        const parsed = parseStreamingPath(servicePath(id, section));
        expect(parsed).toEqual({ service: id, section, rest: section === 'home' ? '' : section });
      }),
    );
  });

  it('round-trips see-all paths, search string and all', () => {
    fc.assert(
      fc.property(serviceId, idText, fc.constantFrom(undefined, 'movie' as const, 'series' as const), (id, rowId, kind) => {
        const path = serviceBrowsePath(id, rowId, kind);
        const parsed = parseStreamingPath(path);
        expect(parsed?.service).toBe(id);
        expect(parsed?.section).toBe('browse');
        expect(decodeURIComponent(parsed?.rest.slice('browse/'.length) ?? '')).toBe(rowId);
      }),
    );
  });

  it('round-trips title paths with any ids', () => {
    fc.assert(
      fc.property(serviceId, fc.constantFrom<ContentType>('movie', 'series'), idText, idText, (id, contentType, sourceId, itemId) => {
        const path = serviceTitlePath(id, { sourceId, contentType, itemId });
        expect(path).toBeDefined();
        const parsed = parseStreamingPath(path ?? '');
        expect(parsed?.service).toBe(id);
        expect(parsed?.section).toBe('title');
        const [kind, src, item] = (parsed?.rest ?? '').split('/');
        expect(kind).toBe(contentType);
        expect(decodeURIComponent(src ?? '')).toBe(sourceId);
        expect(decodeURIComponent(item ?? '')).toBe(itemId);
      }),
    );
  });

  it('tolerates a trailing slash, a query string and a hash', () => {
    expect(parseStreamingPath('/streaming/netflix/')).toEqual({ service: 'netflix', section: 'home', rest: '' });
    expect(parseStreamingPath('/streaming/netflix/search?q=abc')).toEqual({ service: 'netflix', section: 'search', rest: 'search' });
    expect(parseStreamingPath('/streaming/netflix/movies#top')).toEqual({ service: 'netflix', section: 'movies', rest: 'movies' });
  });

  it('rejects unknown ids and shapes no route draws', () => {
    for (const path of [
      '/streaming',
      '/streaming/',
      '/streaming/preview/netflix',
      '/streaming/videoland',
      '/streaming/Netflix',
      '/streaming/netflix/unknown',
      '/streaming/netflix/series/extra',
      '/streaming/netflix/browse',
      '/streaming/netflix/browse/new/extra',
      '/streaming/netflix/movie/src1',
      '/streaming/netflix/movie/src1/42/extra',
      '/streaming/netflix/live/src1/42',
      '/streamingnetflix',
      '/s/src1/movies',
      '',
    ]) {
      expect(parseStreamingPath(path), path).toBeNull();
    }
  });

  it('never accepts an id outside the twelve', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9+-]{1,20}$/).filter((s) => !(SERVICE_IDS as readonly string[]).includes(s)),
        (id) => {
          expect(parseStreamingPath(`/streaming/${id}`)).toBeNull();
        },
      ),
    );
  });

  it('tells Streaming paths from the rest', () => {
    expect(isStreamingPath(STREAMING_PATH)).toBe(true);
    expect(isStreamingPath('/streaming/netflix/movie/a/b')).toBe(true);
    expect(isStreamingPath('/streaming/preview/netflix')).toBe(true);
    expect(isStreamingPath('/streamings')).toBe(false);
    expect(isStreamingPath('/dashboard')).toBe(false);
    expect(isStreamingPath('/')).toBe(false);
  });
});

describe('remembered state', () => {
  it('remembers the last tab and drops an unknown one', () => {
    expect(readLastService()).toBeNull();
    rememberLastService('crunchyroll');
    expect(readLastService()).toBe('crunchyroll');
    expect(localStorage.getItem('tsrust.streaming.lastService')).toBe('crunchyroll');
    localStorage.setItem('tsrust.streaming.lastService', 'videoland');
    expect(readLastService()).toBeNull();
  });

  it('remembers a language per tab and forgets it on undefined', () => {
    expect(readServiceLang('netflix')).toBeUndefined();
    rememberServiceLang('netflix', 'fr');
    rememberServiceLang('hulu', 'all');
    expect(readServiceLang('netflix')).toBe('fr');
    expect(readServiceLang('hulu')).toBe('all');
    expect(localStorage.getItem('tsrust.streaming.lang.netflix')).toBe('fr');
    rememberServiceLang('netflix', undefined);
    expect(readServiceLang('netflix')).toBeUndefined();
    expect(localStorage.getItem('tsrust.streaming.lang.netflix')).toBeNull();
    rememberServiceLang('hulu', '');
    expect(readServiceLang('hulu')).toBeUndefined();
  });

  it('ignores a stored language that is not one, so the tab follows the English-only setting', () => {
    for (const junk of ['zz zz', '<b>x', 'en-', '-en', 'e', 'en-a', 'en_US', 'x'.repeat(40), 'ALL']) {
      localStorage.setItem('tsrust.streaming.lang.netflix', junk);
      expect(readServiceLang('netflix'), junk).toBeUndefined();
    }
    // What the language menu writes: a group id, 'all' or a tag from the core, unknown ones included.
    for (const good of ['all', 'en', 'fr', 'pt-BR', 'fr-CA', 'multisub', 'southIndian', 'exYu', 'xx']) {
      localStorage.setItem('tsrust.streaming.lang.netflix', good);
      expect(readServiceLang('netflix'), good).toBe(good);
    }
    expect(isServiceLang('zh-Hant-TW')).toBe(true);
    expect(isServiceLang('zz zz')).toBe(false);
  });

  it("tells a tab language's storage key from the others", () => {
    expect(isServiceLangKey('tsrust.streaming.lang.netflix')).toBe(true);
    expect(isServiceLangKey('tsrust.streaming.lastService')).toBe(false);
    expect(isServiceLangKey(null)).toBe(false);
  });

  it('remembers whether the sidebar row showed', () => {
    expect(readNavVisible()).toBeNull();
    rememberNavVisible(true);
    expect(readNavVisible()).toBe(true);
    rememberNavVisible(false);
    expect(readNavVisible()).toBe(false);
    localStorage.setItem('tsrust.streaming.navVisible', 'maybe');
    expect(readNavVisible()).toBeNull();
  });

  it('marks entrance animations per service for the session', () => {
    expect(identPlayed('netflix')).toBe(false);
    markIdentPlayed('netflix');
    markIdentPlayed('netflix');
    markIdentPlayed('peacock');
    expect(identPlayed('netflix')).toBe(true);
    expect(identPlayed('peacock')).toBe(true);
    expect(identPlayed('hulu')).toBe(false);
    expect(JSON.parse(sessionStorage.getItem('tsrust.streaming.ident') ?? '[]')).toEqual(['netflix', 'peacock']);
    expect(localStorage.getItem('tsrust.streaming.ident')).toBeNull();
  });

  it('reads a damaged ident record as nothing played', () => {
    sessionStorage.setItem('tsrust.streaming.ident', '{not json');
    expect(identPlayed('netflix')).toBe(false);
    markIdentPlayed('netflix');
    expect(identPlayed('netflix')).toBe(true);
    sessionStorage.setItem('tsrust.streaming.ident', '{"netflix":true}');
    expect(identPlayed('netflix')).toBe(false);
  });

  it('leads Exit back to where the user came from', () => {
    expect(streamingExitTarget()).toBe('/dashboard');
    rememberStreamingEntry('/s/src1/movies?sort=rating');
    expect(streamingExitTarget()).toBe('/s/src1/movies?sort=rating');
    // The shell only passes paths outside /streaming; one that slips through changes nothing.
    rememberStreamingEntry('/streaming/netflix');
    rememberStreamingEntry('/streaming?x=1');
    expect(streamingExitTarget()).toBe('/s/src1/movies?sort=rating');
    rememberStreamingEntry('/epg');
    expect(streamingExitTarget()).toBe('/epg');
  });

  it('ignores the root redirect and the empty path, keeping the page before them', () => {
    rememberStreamingEntry('/live?category=7');
    for (const passing of ['/', '/?from=tray', '/#top', '']) rememberStreamingEntry(passing);
    expect(streamingExitTarget()).toBe('/live?category=7');
    // A root stored by an older build is no place to go back to either.
    sessionStorage.setItem('tsrust.streaming.entry', '/');
    expect(streamingExitTarget()).toBe('/dashboard');
  });

  it('ignores an Exit target that is not an in-app path', () => {
    for (const bad of ['//elsewhere/page', 'relative', '', '/streaming/hulu', `/${'x'.repeat(3000)}`]) {
      sessionStorage.setItem('tsrust.streaming.entry', bad);
      expect(streamingExitTarget(), bad).toBe('/dashboard');
    }
  });
});

describe('storage failures', () => {
  function breakStorage() {
    const fail = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(fail);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(fail);
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(fail);
  }

  it('swallows errors from every read and write', () => {
    breakStorage();
    const id: ServiceId = 'netflix';
    expect(() => rememberLastService(id)).not.toThrow();
    expect(readLastService()).toBeNull();
    expect(() => rememberServiceLang(id, 'fr')).not.toThrow();
    expect(() => rememberServiceLang(id, undefined)).not.toThrow();
    expect(readServiceLang(id)).toBeUndefined();
    expect(() => rememberNavVisible(true)).not.toThrow();
    expect(readNavVisible()).toBeNull();
    expect(() => markIdentPlayed(id)).not.toThrow();
    expect(identPlayed(id)).toBe(false);
    expect(() => rememberStreamingEntry('/epg')).not.toThrow();
    expect(streamingExitTarget()).toBe('/dashboard');
  });

  it('swallows a storage object that cannot even be reached', () => {
    const denied = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(denied);
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(denied);
    expect(() => rememberLastService('hulu')).not.toThrow();
    expect(readLastService()).toBeNull();
    expect(() => markIdentPlayed('hulu')).not.toThrow();
    expect(identPlayed('hulu')).toBe(false);
    expect(streamingExitTarget()).toBe('/dashboard');
  });
});
