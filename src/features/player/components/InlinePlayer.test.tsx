import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';

vi.mock('@/api/transport', () => ({
  rpc: vi.fn(() => Promise.reject(new Error('offline'))),
  isDesktop: false,
  proxiedUrl: (s: { url: string }) => s.url,
}));
// The parental gate has its own tests (parentalHook.test.ts); here everything may play.
vi.mock('../parentalHook', () => ({ ensurePlaybackAllowed: async () => true }));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined }));
const failoverOrigin = vi.hoisted(() => ({ title: undefined as string | undefined }));
vi.mock('../failover', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../failover')>()),
  failoverOriginTitle: () => failoverOrigin.title,
}));

const { usePlayerStore, __resetPlayerForTests, SEEK_SETTLE_MS } = await import('../store');
const { useMediaStore, resetMedia } = await import('../media');
const { InlinePlayer, ENGINE_ERROR_GRACE_MS } = await import('./InlinePlayer');

/** No media URL: the overlay is under test, not an engine. */
const placeholder = { url: '', kind: 'direct' as const, title: 'Movie', isLive: false, isRadio: false };

const fail = (error: string): void => {
  act(() => usePlayerStore.setState({ source: placeholder, mode: 'inline', status: 'error', error }));
};

let online = true;

beforeEach(() => {
  __resetPlayerForTests();
  resetMedia();
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  __resetPlayerForTests();
  resetMedia();
});

describe('stream error overlay', () => {
  it('says the provider refused the stream for a 403, with Retry', () => {
    render(<InlinePlayer />);
    fail('HTTP 403');
    const alert = screen.getByRole('alert');
    expect(alert.getAttribute('data-error-class')).toBe('auth');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('The provider refused this stream');
    expect(alert.textContent).toContain('HTTP 403');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('leaves room for the title bar and scrolls from the top in a short player (390 px)', () => {
    render(<InlinePlayer />);
    fail('HTTP 403');
    const alert = screen.getByRole('alert');
    // pt-16 clears the title bar (the logo, the name and what airs with its bar); m-auto, unlike
    // justify-center, never pushes an overflowing block above the scroll top, under the title.
    expect(alert.className).toContain('pt-16');
    expect(alert.className).not.toContain('justify-center');
    expect((alert.firstElementChild as HTMLElement).className).toContain('m-auto');
  });

  it('keeps clear of the control bar, which stays up over an error (L3-player-7)', () => {
    render(<InlinePlayer />);
    fail('HTTP 403');
    // The bar: the seek row, the 48 px play button and its padding (PL-BAR-HIERARCHY).
    expect(screen.getByRole('alert').className).toContain('pb-24');
  });

  it('packs into a short player: one-line headline, two lines of hint, the details in a tooltip (L3-player-7)', () => {
    render(<InlinePlayer short />);
    fail('HTTP 403');
    const alert = screen.getByRole('alert');
    expect(alert.getAttribute('data-tight')).toBe('true');
    // Bottom room for the bar's pane, no top room: the title bar steps aside (PlayerSurface).
    expect(alert.className).toContain('pb-14');
    expect(alert.className).toContain('pt-3');
    const heading = screen.getByRole('heading', { level: 2 });
    expect(heading.textContent).toBe('The provider refused this stream');
    expect(heading.getAttribute('title')).toContain('HTTP 403');
    expect(alert.querySelector('details')).toBeNull();
    expect(alert.querySelector('p.line-clamp-2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    // With the title bar hidden, the panel names what failed.
    expect(screen.getByTestId('error-item').textContent).toBe('Movie');
  });

  it('names both channels when the copy failover switched to fails too, without blaming a source (w-walkthrough-15)', () => {
    failoverOrigin.title = 'FOX HD (US)';
    try {
      const backup = { ...placeholder, title: 'US| FOX (Backup)', isLive: true };
      const { unmount } = render(<InlinePlayer short />);
      act(() => usePlayerStore.setState({ source: backup, mode: 'inline', status: 'error', error: 'decode' }));
      expect(screen.getByTestId('error-failover').textContent).toBe('FOX HD (US) and FOX (Backup) (US) did not play here.');
      // The line names the copy that failed: no second line with its name.
      expect(screen.queryByTestId('error-item')).toBeNull();
      unmount();
      render(<InlinePlayer />);
      act(() => usePlayerStore.setState({ source: backup, mode: 'inline', status: 'error', error: 'decode' }));
      expect(screen.getByTestId('error-failover').textContent).not.toContain('source');
    } finally {
      failoverOrigin.title = undefined;
    }
  });

  it('uses the RPC error code when the message says nothing useful', () => {
    render(<InlinePlayer />);
    act(() => useMediaStore.setState({ errorCode: 'timeout' }));
    fail('request failed');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('The stream timed out');
  });

  it('without a stream URL there is no link to copy or hand to another player', () => {
    render(<InlinePlayer />);
    fail('HTTP 404');
    expect(screen.queryByRole('button', { name: /copy stream link/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /open in/i })).toBeNull();
  });

  it.each([
    ['an Xtream login link', 'http://iptv.example.com:8080/demo/secret/12345.mkv', false],
    ['a link with a password parameter', 'http://h/movie.mp4?%70assword=secret', false],
    ['a plain link', 'http://cdn.example.com/movies/clip.mp4', true],
  ])('Copy stream link shows for %s only when the link is shareable', (_name, url, shown) => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    render(<InlinePlayer />);
    act(() =>
      usePlayerStore.setState({
        source: { ...placeholder, url },
        mode: 'inline',
        status: 'error',
        error: 'HTTP 404',
      }),
    );
    expect(!!screen.queryByRole('button', { name: 'Copy stream link' })).toBe(shown);
  });

  it('the mini player shows the headline and Retry only', () => {
    render(<InlinePlayer compact />);
    fail('HTTP 404');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('This stream no longer exists');
    expect(alert.textContent).not.toContain('Refresh the source');
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('offline: says so, and retries by itself when the connection is back', () => {
    online = false;
    render(<InlinePlayer />);
    fail('fragLoadError');
    expect(screen.getByRole('alert').getAttribute('data-error-class')).toBe('offline');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('You are offline');

    online = true;
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(usePlayerStore.getState().status).toBe('loading');
  });

  it('Retry after a failed stream lookup looks the stream up again', async () => {
    const { playItem } = await import('../store');
    render(<InlinePlayer />);
    await act(async () => {
      await playItem({ ref: { sourceId: 's1', contentType: 'movie', itemId: '1' }, title: 'Movie', isLive: false, sourceKind: 'xtream' }).catch(
        () => undefined,
      );
    });
    expect(usePlayerStore.getState().status).toBe('error');
    const { rpc } = await import('@/api/transport');
    const before = vi.mocked(rpc).mock.calls.filter((c) => c[0] === 'xtream.streamUrl').length;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(vi.mocked(rpc).mock.calls.filter((c) => c[0] === 'xtream.streamUrl').length).toBe(before + 1);
  });
});

describe('the poster', () => {
  const posterOf = (over: object): string | null => {
    const { container } = render(<InlinePlayer />);
    act(() => usePlayerStore.setState({ source: { ...placeholder, posterUrl: 'https://img.test/a.png', ...over }, mode: 'inline', status: 'loading', error: undefined }));
    return container.querySelector('video')!.getAttribute('poster');
  };

  it('a film opens over its own', () => {
    expect(posterOf({ ref: { sourceId: 's1', contentType: 'movie', itemId: '7' } })).toContain('a.png');
  });

  it("a channel's logo is never one: not for a past programme, not for a finished download of it", () => {
    const ref = { sourceId: 's1', contentType: 'live', itemId: '101' };
    expect(posterOf({ ref, catchupProgramStart: '2026-01-02T10:00:00Z' })).toBeNull();
    cleanup();
    expect(posterOf({ ref, episodeId: 'catchup:2026-01-02T10:00:00Z', kind: 'file' })).toBeNull();
  });
});

describe('step seeks (PL-4)', () => {
  it('seek the element at once inside what it holds, and once for a run of steps past it', async () => {
    vi.useFakeTimers();
    try {
      render(<InlinePlayer />);
      act(() => usePlayerStore.setState({ source: placeholder, mode: 'inline', status: 'playing', positionSeconds: 100, durationSeconds: 3600 }));
      const el = document.querySelector('video')!;
      const writes: number[] = [];
      Object.defineProperty(el, 'buffered', { configurable: true, get: () => ({ length: 1, start: () => 90, end: () => 130 }) });
      Object.defineProperty(el, 'currentTime', { configurable: true, get: () => writes.at(-1) ?? 100, set: (v: number) => void writes.push(v) });
      act(() => usePlayerStore.getState().seekBy(10));
      expect(writes).toEqual([110]);
      act(() => {
        for (let i = 0; i < 5; i++) usePlayerStore.getState().seekBy(30);
      });
      expect(writes).toEqual([110]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SEEK_SETTLE_MS);
      });
      expect(writes).toEqual([110, 260]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('quiet failures and slow starts', () => {
  it('keeps the engine message behind Details, under the plain headline', () => {
    render(<InlinePlayer />);
    fail('HttpStatusCodeInvalid (HTTP 503)');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('The provider is busy, try again shortly');
    const raw = screen.getByText('HttpStatusCodeInvalid (HTTP 503)');
    const details = raw.closest('details');
    expect(details).toBeTruthy();
    expect(details?.open).toBe(false);
    expect(details?.querySelector('summary')?.textContent).toBe('Details');
  });

  it('an element error the engine never reports fails with plain copy, and is not a pause (L2-player-2)', async () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<InlinePlayer />);
      // No URL yet: no engine is built, the handlers are what is under test.
      const stream = { url: '', kind: 'hls' as const, title: 'Stalled Stream', isLive: true, isRadio: false };
      act(() => usePlayerStore.setState({ source: stream, mode: 'inline', status: 'loading', error: undefined }));
      const el = container.querySelector('video')!;
      Object.defineProperty(el, 'error', { value: { code: 4, message: '' }, configurable: true });
      act(() => {
        el.dispatchEvent(new Event('error'));
        el.dispatchEvent(new Event('pause'));
      });
      expect(usePlayerStore.getState().status).toBe('loading');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ENGINE_ERROR_GRACE_MS);
      });
      expect(usePlayerStore.getState().status).toBe('error');
      expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('This channel sends no video the player can show');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a slow live start says so and offers another copy when there is one', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const { useReconnectStore } = await import('../reconnect');
    const { useAlternatesStore } = await import('../failover');
    const ref = { sourceId: 's1', contentType: 'live' as const, itemId: '101' };
    render(<InlinePlayer />);
    act(() =>
      usePlayerStore.setState({
        source: { url: 'http://h/live/101.mp4', kind: 'direct', title: 'News', isLive: true, isRadio: false, ref },
        mode: 'inline',
        status: 'loading',
      }),
    );
    expect(screen.queryByTestId('connecting-notice')).toBeNull();
    act(() => useReconnectStore.setState({ phase: 'connecting' }));
    expect(screen.getByTestId('connecting-notice').textContent).toBe('Still connecting');
    act(() =>
      useAlternatesStore.setState({
        forKey: 's1|live|101',
        status: 'ready',
        data: { key: 'news', alternates: [{ ref: { ...ref, sourceId: 's2' }, sourceName: 'Backup', name: 'News' }] } as never,
      }),
    );
    expect(screen.getByRole('button', { name: 'Try another source' })).toBeTruthy();
    act(() => useReconnectStore.setState({ phase: 'idle' }));
    expect(screen.queryByTestId('connecting-notice')).toBeNull();
    act(() => useAlternatesStore.setState({ forKey: undefined, status: 'idle', data: undefined }));
  });
});
