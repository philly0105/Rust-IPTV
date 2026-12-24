/** Run 3 review (wiring F4): library artwork asks the image cache with its source, so the source's network rules apply. */

import { cleanup, render } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { DownloadRow } from '../components/DownloadRow';
import { VideoLine } from '../components/VideoLine';
import { buildLibrary, type LibraryEntry } from '../lib/myvideos';
import { makeDownload, makeEpisode } from './fixtures';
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

beforeAll(installDomStubs);
afterEach(cleanup);

const POSTER = 'http://cdn.example.test/poster.jpg';

function imageParams(container: HTMLElement): URLSearchParams {
  const src = container.querySelector('img')?.getAttribute('src') ?? '';
  expect(src.startsWith('/api/img?')).toBe(true);
  return new URL(src, 'http://app.test').searchParams;
}

const line = (entry: LibraryEntry) => (
  <I18nextProvider i18n={i18n}>
    <MemoryRouter>
      <VideoLine entry={entry} busy={false} tabbable={false} to="/my-videos/1" state={undefined} onPlay={() => undefined} onRedownload={() => undefined} />
    </MemoryRouter>
  </I18nextProvider>
);

describe('library artwork goes through the image cache with its source', () => {
  it("a movie's line and a show's pass the download source", () => {
    const movie = makeDownload({ ref: { sourceId: 'portal-a', contentType: 'movie', itemId: 'm1' }, title: 'Heat', posterUrl: POSTER, status: 'completed' });
    const episode = makeEpisode('s1', 'Dark', 'S01E01', { ref: { sourceId: 'portal-b', contentType: 'series', itemId: 's1' }, posterUrl: POSTER });
    const entries = buildLibrary([movie, episode]);
    const of = (kind: string) => entries.find((e) => e.kind === kind)!;

    const m = render(line(of('movie')));
    expect(imageParams(m.container).get('sourceId')).toBe('portal-a');
    expect(imageParams(m.container).get('url')).toBe(POSTER);
    m.unmount();

    const s = render(line(of('series')));
    expect(imageParams(s.container).get('sourceId')).toBe('portal-b');
  });

  it('a download row passes its source', () => {
    const d = makeDownload({ ref: { sourceId: 'portal-c', contentType: 'movie', itemId: 'm9' }, posterUrl: POSTER, status: 'queued' });
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <DownloadRow download={d} source={undefined} actions={[]} busy={false} onAction={() => undefined} />
      </I18nextProvider>,
    );
    expect(imageParams(container).get('sourceId')).toBe('portal-c');
  });
});
