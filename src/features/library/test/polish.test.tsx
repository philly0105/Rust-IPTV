import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Source } from '@/api/types';
import { useToastStore } from '@/ui';

import { LINE_HEIGHT } from '../components/SavedLine';
import { FavoritesPage } from '../pages/FavoritesPage';
import { MyVideosPage } from '../pages/MyVideosPage';
import { RecentPage } from '../pages/RecentPage';
import { makeFavorite, makePosition, makeRecent } from './fixtures';
import { fakePlayer, favoritesAsLines, installDomStubs, renderAt } from './harness';

const rpcMock = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import('./harness')['createRpcMock']> }));

vi.mock('@/api/transport', () => {
  class RpcError extends Error {
    code = 'internal';
    static from(err: unknown) {
      return err instanceof RpcError ? err : new RpcError(err instanceof Error ? err.message : String(err));
    }
  }
  return {
    rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
    rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
    isDesktop: false,
    RpcError,
    proxiedUrl: (s: { url: string }) => s.url,
  };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell', async () => (await import('./harness')).shellModule);
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

const harness = await import('./harness');
const { invalidate } = await import('@/api/query');
const { handleImportEvent, resetProgressForTests } = await import('@/features/sources/lib/progress');
rpcMock.current = harness.createRpcMock();
const rpc = rpcMock.current;

const sources: Partial<Source>[] = [{ id: 'src1', kind: 'xtream', name: 'Home portal' }];
const never = () => new Promise<never>(() => undefined);
const fail = () => {
  throw new Error('portal timed out');
};

const favoritesRoute = [{ path: '/favorites', element: <FavoritesPage /> }];
const recentRoute = [{ path: '/recent', element: <RecentPage /> }];

function lastToast() {
  const toasts = useToastStore.getState().toasts;
  return toasts[toasts.length - 1];
}

beforeAll(installDomStubs);
beforeEach(() => {
  rpc.reset();
  useToastStore.setState({ toasts: [] });
  rpc.handlers['sources.list'] = () => sources;
  localStorage.clear();
});
afterEach(cleanup);

/** The page's stand-in while it loads. */
const loading = () => screen.getAllByRole('status').find((el) => el.getAttribute('aria-busy') === 'true')!;

describe('library loading and error states', () => {
  it('Favorites: skeleton while loading, error with a working retry', async () => {
    rpc.handlers['favorites.list'] = never;
    renderAt('/favorites', favoritesRoute);
    expect(loading().querySelectorAll('.aspect-video').length).toBeGreaterThan(0);
    cleanup();

    favoritesAsLines();
    renderAt('/favorites', favoritesRoute);
    // The stand-in has the loaded list's box and row height, so nothing moves when rows arrive.
    const skeleton = loading();
    expect(skeleton.className).toContain('max-w-5xl');
    expect(skeleton.className).toContain('-mx-2');
    const rows = [...skeleton.querySelectorAll<HTMLElement>('[style]')];
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.style.height).toBe(`${LINE_HEIGHT}px`);
    cleanup();

    rpc.handlers['favorites.list'] = fail;
    renderAt('/favorites', favoritesRoute);
    expect(await screen.findByText(/portal timed out/)).toBeTruthy();
    rpc.handlers['favorites.list'] = () => [makeFavorite('movie', 'm1', 0)];
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByTestId('favorites-list')).toBeTruthy();
  });

  it('Recent: skeleton while loading, error with retry', async () => {
    rpc.handlers['positions.continueWatching'] = () => [];
    rpc.handlers['recent.list'] = never;
    renderAt('/recent', recentRoute);
    expect(loading().querySelectorAll<HTMLElement>('[style]').length).toBeGreaterThan(0);
    cleanup();

    rpc.handlers['recent.list'] = fail;
    renderAt('/recent', recentRoute);
    expect(await screen.findByText(/portal timed out/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /try again|retry/i })).toBeTruthy();
  });

  it('My Videos: skeleton while loading, error with retry', async () => {
    rpc.handlers['myvideos.list'] = never;
    const view = renderAt('/my-videos', [{ path: '/my-videos', element: <MyVideosPage /> }]);
    expect(view.container.querySelector('[aria-busy="true"], [role="status"]')).toBeTruthy();
    cleanup();

    rpc.handlers['myvideos.list'] = fail;
    renderAt('/my-videos', [{ path: '/my-videos', element: <MyVideosPage /> }]);
    expect(await screen.findByText(/portal timed out/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /try again|retry/i })).toBeTruthy();
  });
});

describe('library empty states point to where items come from', () => {
  it('Favorites with a source: browse that source', async () => {
    rpc.handlers['favorites.list'] = () => [];
    renderAt('/favorites', favoritesRoute);
    const link = await screen.findByTestId('library-empty-browse');
    expect(link.getAttribute('href')).toBe('/s/src1/live');
    expect(link.textContent).toBe('Browse channels');
  });

  it('encodes a source id that contains a slash', async () => {
    rpc.handlers['sources.list'] = () => [{ id: 'portal/1 x', kind: 'm3u', name: 'Odd id' }];
    rpc.handlers['favorites.list'] = () => [];
    renderAt('/favorites', favoritesRoute);
    const link = await screen.findByTestId('library-empty-browse');
    expect(link.getAttribute('href')).toBe('/s/portal%2F1%20x/live');
  });

  it('Favorites with no sources: the shared add-a-source state, which adds in place', async () => {
    rpc.handlers['sources.list'] = () => [];
    rpc.handlers['favorites.list'] = () => [];
    renderAt('/favorites', favoritesRoute);
    const add = await screen.findByTestId('library-empty-add-source');
    expect(add.tagName).toBe('BUTTON');
    expect(add.textContent).toBe('Add a source');
    expect(screen.getByRole('link', { name: 'Import a backup' }).getAttribute('href')).toBe('/settings/backup');
    expect(screen.getByText(/add to your favorites then show up here/)).toBeTruthy();
    fireEvent.click(add);
    expect(await screen.findByTestId('add-source-dialog')).toBeTruthy();
  });

  it('Favorites keeps the add dialog through the new source being listed mid-import, then opens the source', async () => {
    resetProgressForTests();
    let listed: Partial<Source>[] = [];
    rpc.handlers['sources.list'] = () => listed;
    rpc.handlers['favorites.list'] = () => [];
    const created = {
      id: 'new1',
      kind: 'm3u',
      name: 'Huge list',
      position: 0,
      autoRefresh: false,
      channelCount: 1200,
      movieCount: 0,
      seriesCount: 0,
      m3u: { origin: 'url', url: 'http://lists.example.com/huge.m3u' },
      epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] },
    } as unknown as Source;
    let finish: (s: Source) => void = () => undefined;
    rpc.handlers['sources.add'] = () => new Promise<Source>((resolve) => (finish = resolve));
    renderAt('/favorites', [...favoritesRoute, { path: '/s/:id/live', element: <p>the new source's channels</p> }]);
    fireEvent.click(await screen.findByTestId('library-empty-add-source'));
    const dlg = await screen.findByTestId('add-source-dialog');
    // It opens on the box to paste into; by hand there is a form for each kind.
    fireEvent.click(within(dlg).getByTestId('add-source-by-hand'));
    fireEvent.click(within(dlg).getByRole('tab', { name: 'M3U playlist' }));
    fireEvent.change(within(dlg).getByLabelText(/^Name/, { selector: 'input' }), { target: { value: 'Huge list' } });
    fireEvent.change(within(dlg).getByLabelText(/^Playlist URL/, { selector: 'input' }), { target: { value: 'http://lists.example.com/huge.m3u' } });
    fireEvent.click(within(dlg).getByTestId('add-source-submit'));
    await waitFor(() => expect(rpc.callsOf('sources.add')).toHaveLength(1));
    act(() => handleImportEvent({ sourceId: 'new1', phase: 'parsing', done: 1200 }));
    await within(dlg).findByTestId('import-cancel');

    // The core lists the new source before its import runs, and the list refetches then. The page
    // stays on Add a source, so the dialog keeps its run, its progress and Cancel.
    listed = [created];
    const listCalls = rpc.callsOf('sources.list').length;
    await act(async () => {
      await invalidate('sources.');
    });
    await waitFor(() => expect(rpc.callsOf('sources.list').length).toBeGreaterThan(listCalls));
    expect(screen.getByTestId('add-source-dialog')).toBe(dlg);
    expect(within(dlg).getByTestId('import-cancel')).toBeTruthy();
    expect(within(dlg).getByTestId('import-progress').textContent).toContain('1,200');
    expect(screen.getByTestId('library-empty-add-source')).toBeTruthy();
    expect(screen.queryByTestId('library-empty-browse')).toBeNull();

    // The import finishes: the first source opens on its channels.
    await act(async () => finish(created));
    expect(await screen.findByText("the new source's channels")).toBeTruthy();
    resetProgressForTests();
  });

  it('Recently watched with no sources: its own line, not the favorites one', async () => {
    rpc.handlers['sources.list'] = () => [];
    rpc.handlers['recent.list'] = () => [];
    rpc.handlers['positions.continueWatching'] = () => [];
    renderAt('/recent', [{ path: '/recent', element: <RecentPage /> }]);
    expect(await screen.findByTestId('library-empty-add-source')).toBeTruthy();
    expect(screen.getByText(/episodes you open then show up here/)).toBeTruthy();
    expect(screen.queryByText(/favorites/)).toBeNull();
  });

  it('Recent per source: browse that source', async () => {
    rpc.handlers['recent.list'] = () => [];
    rpc.handlers['positions.continueWatching'] = () => [];
    renderAt('/s/src9/recent', [{ path: '/s/:sourceId/recent', element: <RecentPage /> }]);
    expect(await screen.findByText('Nothing watched yet')).toBeTruthy();
    expect((await screen.findByTestId('library-empty-browse')).getAttribute('href')).toBe('/s/src9/live');
  });
});

describe('no-match search states offer a way back', () => {
  const field = () => screen.getByRole('searchbox') as HTMLInputElement;

  it('Favorites: Clear search empties the search and brings the list back', async () => {
    rpc.handlers['favorites.list'] = () => [makeFavorite('movie', 'm1', 0)];
    renderAt('/favorites', favoritesRoute);
    await screen.findByTestId('favorites-movies');
    fireEvent.change(field(), { target: { value: 'zzz-nothing' } });
    fireEvent.click(await screen.findByTestId('library-clear-search'));
    expect(await screen.findByTestId('favorites-movies')).toBeTruthy();
    expect(field().value).toBe('');
  });

  it('Recent: Clear search is offered when nothing matches', async () => {
    rpc.handlers['recent.list'] = () => [makeRecent('a', new Date().toISOString())];
    rpc.handlers['positions.continueWatching'] = () => [];
    renderAt('/recent', recentRoute);
    await screen.findByTestId('recent-list');
    fireEvent.change(field(), { target: { value: 'zzz-nothing' } });
    expect((await screen.findByTestId('library-clear-search')).textContent).toBe('Clear search');
  });
});

describe('library removals can be undone', () => {
  it('removing a history entry offers Undo that re-adds it', async () => {
    const entry = makeRecent('a', new Date().toISOString());
    rpc.handlers['recent.list'] = () => [entry];
    rpc.handlers['positions.continueWatching'] = () => [];
    rpc.handlers['recent.remove'] = () => undefined;
    rpc.handlers['recent.add'] = () => undefined;
    renderAt('/recent', recentRoute);

    fireEvent.click(await screen.findByRole('button', { name: 'Remove Watched a from history' }));
    await waitFor(() => expect(lastToast()?.title).toBe('Removed Watched a from history'));
    lastToast()!.action!.onClick();
    await waitFor(() => expect(rpc.callsOf('recent.add')).toEqual([{ ref: entry.ref, snapshot: entry.snapshot, viewedAt: entry.viewedAt }]));
  });

  it('removing a continue-watching item offers Undo that restores the position', async () => {
    const pos = makePosition('p1', 600, 2400);
    rpc.handlers['recent.list'] = () => [makeRecent('a', new Date().toISOString()), { ref: pos.ref, viewedAt: new Date().toISOString(), snapshot: pos.snapshot! }];
    rpc.handlers['positions.continueWatching'] = () => [pos];
    rpc.handlers['positions.remove'] = () => undefined;
    rpc.handlers['positions.set'] = () => undefined;
    renderAt('/recent', recentRoute);

    await screen.findByRole('button', { name: 'Continue Continue p1 at 10:00' });
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Continue p1' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear progress' }));
    await waitFor(() => expect(lastToast()?.title).toMatch(/^Cleared progress on /));
    lastToast()!.action!.onClick();
    await waitFor(() =>
      expect(rpc.callsOf('positions.set')).toEqual([{ ref: pos.ref, positionSeconds: 600, durationSeconds: 2400, snapshot: pos.snapshot, updatedAt: pos.updatedAt }]),
    );
  });

  it('a keyboard user resumes with Enter and reaches Clear progress through the row menu', async () => {
    const [p1, p2] = [makePosition('p1', 600, 2400), makePosition('p2', 300, 2400)];
    // One moment for both: the history is newest first, and a later one would lead.
    const viewedAt = new Date().toISOString();
    rpc.handlers['recent.list'] = () => [p1, p2].map((p) => ({ ref: p.ref, viewedAt, snapshot: p.snapshot! }));
    // The saved spots as the core keeps them, so the removed one is gone from the refetch.
    let spots = [p1, p2];
    rpc.handlers['positions.continueWatching'] = () => spots;
    rpc.handlers['positions.remove'] = (a) => {
      spots = spots.filter((p) => p.ref.itemId !== (a as { ref: { itemId: string } }).ref.itemId);
    };
    fakePlayer.items.length = 0;
    renderAt('/recent', recentRoute);

    expect(await screen.findAllByRole('button', { name: /^Continue Continue p\d at / })).toHaveLength(2);
    // The row is the keyboard stop and Enter resumes it, as the Continue watching card did.
    const row = screen.getAllByTestId('entry-row')[0]!.closest<HTMLElement>('[tabindex]')!;
    row.focus();
    fireEvent.keyDown(row, { key: 'Enter' });
    await waitFor(() => expect(fakePlayer.items).toHaveLength(1));
    expect(fakePlayer.items[0]).toMatchObject({ ref: p1.ref, isLive: false });
    // The menu's button stays out of the Tab order like its siblings (w-a11y-10); Shift+F10 on the
    // row opens the same menu.
    expect(screen.getByRole('button', { name: 'Actions for Continue p1' }).tabIndex).toBe(-1);
    fireEvent.keyDown(row, { key: 'F10', shiftKey: true });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear progress' }));
    await waitFor(() => expect(rpc.callsOf('positions.remove')).toHaveLength(1));
    expect((rpc.callsOf('positions.remove')[0] as { ref: { itemId: string } }).ref.itemId).toBe('p1');
    // The history entry stays; only its saved spot went.
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Continue Continue p1 at / })).toBeNull());
    expect(screen.getAllByTestId('entry-row')).toHaveLength(2);
    // Focus stays on the row rather than dropping to the page with the menu's trigger.
    expect(document.activeElement).toBe(row);
  });

  it('a failed undo says so instead of failing silently', async () => {
    const entry = makeRecent('a', new Date().toISOString());
    rpc.handlers['recent.list'] = () => [entry];
    rpc.handlers['positions.continueWatching'] = () => [];
    rpc.handlers['recent.remove'] = () => undefined;
    rpc.handlers['recent.add'] = fail;
    renderAt('/recent', recentRoute);

    fireEvent.click(await screen.findByRole('button', { name: 'Remove Watched a from history' }));
    await waitFor(() => expect(lastToast()?.action).toBeTruthy());
    lastToast()!.action!.onClick();
    await waitFor(() => expect(lastToast()?.title).toBe('Couldn\'t undo that'));
  });
});
