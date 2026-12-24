/**
 * P2-POSTERS-2: download rows, the lines of favorites, history and My videos and the tiles of
 * channels load their artwork at the width their boxes are given, instead of each picture reading
 * its frame as it mounts (a forced layout per row).
 */

import { cleanup, render } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ItemRef } from '@/api/types';

import { ChannelTile } from '../components/ChannelTile';
import { DownloadRow } from '../components/DownloadRow';
import { EntryLine } from '../components/EntryLine';
import { VideoLine } from '../components/VideoLine';
import { buildLibrary } from '../lib/myvideos';
import { makeDownload } from './fixtures';
import { i18n, installDomStubs } from './harness';

vi.mock('@/api/transport', () => ({
  rpc: async () => undefined,
  rpcRaw: async () => undefined,
  isDesktop: false,
  RpcError: class RpcError extends Error {},
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell', async () => (await import('./harness')).shellModule);
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

const POSTER = 'http://cdn.example.test/poster.jpg';

/** Pictures whose box was read. */
let pictureReads: Element[] = [];
/** The width jsdom reports for an element (it lays nothing out: 0 unless set here). */
let laidOut: (el: Element) => number | undefined = () => undefined;

beforeAll(installDomStubs);
beforeEach(() => {
  pictureReads = [];
  laidOut = () => undefined;
  const onPicture = (el: Element) => {
    if (el instanceof HTMLImageElement) pictureReads.push(el);
  };
  for (const prop of ['clientWidth', 'clientHeight'] as const) {
    const get = Object.getOwnPropertyDescriptor(Element.prototype, prop)!.get!;
    vi.spyOn(Element.prototype, prop, 'get').mockImplementation(function (this: Element) {
      onPicture(this);
      return (prop === 'clientWidth' ? laidOut(this) : undefined) ?? (get.call(this) as number);
    });
  }
  const rect = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    onPicture(this);
    return rect.call(this);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const widthOf = (container: HTMLElement) => new URL(container.querySelector('img')?.getAttribute('src') ?? '', 'http://app.test').searchParams.get('w');

describe('P2-POSTERS-2: library rows', () => {
  it("a download row loads its artwork at its box's width without reading it", () => {
    const d = makeDownload({ ref: { sourceId: 'portal-c', contentType: 'movie', itemId: 'm9' }, posterUrl: POSTER, status: 'queued' });
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <DownloadRow download={d} source={undefined} actions={[]} busy={false} onAction={() => undefined} />
      </I18nextProvider>,
    );
    // sm:w-12, 45 px at 100 % (no matchMedia here, so the wide layout): the 64 px copy.
    expect(widthOf(container)).toBe('64');
    expect(pictureReads).toEqual([]);
  });

  const nothing = () => undefined;

  it("a downloaded movie's line loads its poster at its box's width without reading it", () => {
    const [movie] = buildLibrary([makeDownload({ posterUrl: POSTER, status: 'completed' })]);
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <VideoLine entry={movie!} busy={false} tabbable={false} to="/my-videos/1" state={undefined} onPlay={nothing} onRedownload={nothing} />
        </MemoryRouter>
      </I18nextProvider>,
    );
    expect(widthOf(container)).toBe('64');
    expect(pictureReads).toEqual([]);
  });

  const entry = (contentType: ItemRef['contentType'], over: Partial<Parameters<typeof EntryLine>[0]> = {}) => (
    <I18nextProvider i18n={i18n}>
      <EntryLine
        entryKey="k"
        entryRef={{ sourceId: 's1', contentType, itemId: 'i1' }}
        snapshot={{ title: 'BBC One', contentType, posterUrl: POSTER }}
        strip={false}
        busy={false}
        removeLabel="Remove BBC One"
        onOpen={nothing}
        onMenu={nothing}
        onRemove={nothing}
        {...over}
      />
    </I18nextProvider>
  );

  it("a movie's line loads its poster at its box's width without reading it", () => {
    const { container } = render(entry('movie'));
    // w-12, 45 px at 100 %: the 64 px copy.
    expect(widthOf(container)).toBe('64');
    expect(pictureReads).toEqual([]);
  });

  it('a still loads at the width of the lines’ stills, as what is on a channel and as a history line of a title', () => {
    for (const el of [entry('live', { now: { title: 'News', progress: 0.5, minutesLeft: 9, icon: POSTER } }), entry('movie', { stills: true })]) {
      const { container } = render(el);
      // w-30, 112 px at 100 %: the 128 px copy.
      expect(widthOf(container)).toBe('128');
      expect(pictureReads).toEqual([]);
      cleanup();
    }
  });

  it("a channel's tile loads its picture at its box's width without reading it", () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <ChannelTile entryKey="k" channel={{ sourceId: 's1', contentType: 'live', itemId: 'i1' }} snapshot={{ title: 'BBC One', contentType: 'live' }} now={{ title: 'News', progress: 0.5, minutesLeft: 9, icon: POSTER }} strip={false} current={false} busy={false} onOpen={nothing} onMenu={nothing} />
      </I18nextProvider>,
    );
    expect(Number(widthOf(container))).toBeLessThanOrEqual(128);
    expect(pictureReads).toEqual([]);
  });
});
