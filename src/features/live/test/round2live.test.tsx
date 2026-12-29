/**
 * Review round 2, Live: the channel pickers' guide requests (one per page, not one per wave of
 * catalog answers), the colour a logo lends, the menus over the strip, and a radio page without what
 * repeats itself.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { act, cleanup, configure, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Channel, FavoriteEntry, ItemRef, Page, PageQuery } from '@/api/types';

import { measureLogo } from '../components/ChannelLogo';
import { ContextMenu } from '../components/ContextMenu';
import { LivePage } from '../components/LivePage';
import { SCOPE_FAVORITES, useChannelBrowse } from '../hooks/useChannelBrowse';
import { i18n, installDomStubs, makeChannel, renderAt, settings } from './harness';

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const calls: { cmd: string; args: unknown }[] = [];
  const call = async (cmd: string, args?: unknown) => {
    calls.push({ cmd, args });
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  return { handlers, calls, call };
});

vi.mock('@/api/transport', () => ({
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
  RpcError: class RpcError extends Error {},
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/ui', async (orig) => ({ ...(await orig<object>()), ...(await import('./fakes')) }));
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));
vi.mock('@/features/player/remote', async () => await import('./fakes'));

configure({ asyncUtilTimeout: 4000 });
vi.setConfig({ testTimeout: 20_000 });
beforeAll(installDomStubs);
beforeEach(() => {
  for (const k of Object.keys(rpcMock.handlers)) delete rpcMock.handlers[k];
  rpcMock.calls.length = 0;
});
afterEach(async () => {
  cleanup();
  // React Query tells its listeners in a timer of 0 ms: let the last one run while the window is still there.
  await new Promise((r) => setTimeout(r, 0));
  vi.restoreAllMocks();
});

const callsOf = (cmd: string) => rpcMock.calls.filter((c) => c.cmd === cmd).map((c) => c.args);

describe('channel pickers in Favorites (useChannelBrowse)', () => {
  it('asks the guide once for the page of favourites, before their channels arrive, and the channels in one call', async () => {
    const favs: FavoriteEntry[] = Array.from({ length: 60 }, (_, i) => ({
      ref: makeChannel(i).ref,
      position: i,
      addedAt: new Date(2026, 0, 1, 0, i).toISOString(),
      snapshot: { title: `Channel ${i}`, contentType: 'live' },
    })) as FavoriteEntry[];
    rpcMock.handlers['favorites.list'] = () => favs;
    // The channels' answer is held back until the guide has been asked.
    const waits: (() => void)[] = [];
    rpcMock.handlers['catalog.items'] = (a) =>
      new Promise((resolve) => {
        const refs = (a as { refs: ItemRef[] }).refs;
        waits.push(() => resolve(refs.map((ref) => ({ item: makeChannel(Number(ref.itemId.slice(1))) }))));
      });
    rpcMock.handlers['epg.nowNext'] = () => ({});
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
      </QueryClientProvider>
    );
    const { result } = renderHook(() => useChannelBrowse({ enabled: true, sourceId: 'src1', scope: SCOPE_FAVORITES, query: '', limit: 60 }), { wrapper });
    await waitFor(() => expect(callsOf('epg.nowNext')).toHaveLength(1));
    // One catalog.items for the sixty rows, where each row used to send its own catalog.item.
    expect(waits).toHaveLength(1);
    expect((callsOf('catalog.items')[0] as { refs: ItemRef[] }).refs).toHaveLength(60);
    expect(callsOf('catalog.item')).toHaveLength(0);
    await act(async () => waits[0]!());
    await waitFor(() => expect(result.current.channels).toHaveLength(60));
    const asked = callsOf('epg.nowNext') as { refs: ItemRef[] }[];
    expect(asked).toHaveLength(1);
    expect(asked[0]!.refs).toHaveLength(60);
  });
});

describe('the idle glow takes the logo’s colour (review round 2)', () => {
  // measureLogo keeps the one canvas it first made: every test reads this buffer through it.
  const data = new Uint8ClampedArray(16 * 16 * 4);
  const fill = (rgba: [number, number, number, number]) => {
    for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  };
  beforeEach(() => {
    const ctx = { clearRect() {}, drawImage() {}, getImageData: () => ({ data }) };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as never);
  });
  const img = () => Object.defineProperty(document.createElement('img'), 'naturalWidth', { value: 64 }) as HTMLImageElement;

  it('reads the hue of a coloured logo, and none from a grey one', () => {
    fill([30, 80, 200, 255]); // a blue tile
    const blue = measureLogo(img());
    expect(blue.hue).toBeGreaterThan(210);
    expect(blue.hue).toBeLessThan(235);
    expect(blue.plate).toBeNull(); // opaque: it brings its own background
    fill([120, 120, 120, 255]); // grey
    expect(measureLogo(img()).hue).toBeNull();
    fill([0, 0, 0, 0]); // see-through
    expect(measureLogo(img())).toEqual({ plate: null, hue: null, solid: false });
  });

  it('tells a logo that fills its box from one that stands free, which needs a plate', () => {
    fill([30, 80, 200, 255]);
    expect(measureLogo(img())).toMatchObject({ solid: true, plate: null });
    // Rounded corners do not make it stand free: under a tenth of it is see-through.
    for (let i = 0; i < 25; i++) data[i * 4 + 3] = 0;
    expect(measureLogo(img())).toMatchObject({ solid: true, plate: null });
    data[25 * 4 + 3] = 0;
    expect(measureLogo(img())).toMatchObject({ solid: false, plate: 'light' });
    // White ink stands on the dark plate.
    fill([255, 255, 255, 255]);
    for (let i = 0; i < 128; i++) data[i * 4 + 3] = 0;
    expect(measureLogo(img())).toMatchObject({ solid: false, plate: 'dark', hue: null });
  });

  it('an image it may not read counts as unread, not as solid', () => {
    expect(measureLogo(document.createElement('img'))).toEqual({ plate: null, hue: null, solid: false });
  });
});

describe('menus over the strip (review round 2)', () => {
  it('the channel menu renders in the overlay layer, not inside the page, at the kit menu’s level', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <main data-testid="page">
          <ContextMenu pos={{ x: 10, y: 10 }} items={[{ id: 'a', label: 'Play', onSelect: () => undefined }]} label="Channel 0" onClose={() => undefined} />
        </main>
      </I18nextProvider>,
    );
    const menu = screen.getByRole('menu', { name: 'Channel 0' });
    expect(screen.getByTestId('page').contains(menu)).toBe(false);
    expect(menu.closest('[data-portal-host]')).toBeTruthy();
    expect(menu.className).toContain('z-[60]');
  });
});

describe('Radio stays to the point (review round 2)', () => {
  beforeEach(() => {
    const h = rpcMock.handlers;
    const src = { id: 'src1', kind: 'm3u', name: 'Radio playlist', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } };
    h['sources.get'] = () => src;
    h['sources.list'] = () => [src];
    h['settings.get'] = () => settings();
    h['settings.update'] = () => settings();
    // Every station in one group, as radio playlists often have it.
    h['catalog.categories'] = () => [{ id: 'g1', sourceId: 'src1', contentType: 'radio', name: 'Radio', hidden: false, itemCount: 3, position: 0 }];
    h['catalog.channels'] = (a) => {
      const q = (a as { query: PageQuery }).query;
      const items = Array.from({ length: Math.max(0, Math.min(q.limit, 3 - q.offset)) }, (_, i) => ({ ...makeChannel(q.offset + i), isRadio: true }));
      return { items, total: 3, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
    };
    h['epg.nowNext'] = () => ({});
    h['favorites.contains'] = () => [];
    h['remote.status'] = () => ({ running: false, port: 7310 });
    h['recent.list'] = () => [];
    h['lists.list'] = () => [];
  });

  const chips = () => within(screen.getByRole('group', { name: 'Groups' })).getAllByRole('link');

  it('leaves out the TV lists and a lone group that repeats All stations', async () => {
    rpcMock.handlers['lists.list'] = () => [{ id: 'L1', name: 'Game day', position: 0, onDashboard: false, itemCount: 1, createdAt: '', updatedAt: '' }];
    renderAt('/s/src1/radio', [{ path: '/s/:sourceId/radio', element: <LivePage mode="radio" /> }]);
    await within(await screen.findByTestId('channel-list')).findByText('Channel 0');
    expect(chips().map((c) => c.textContent)).toEqual(['All stations', 'Favorites', 'Recently played']);
    expect(screen.queryByText('Game day')).toBeNull();
    // Three stations need no field to find a group with.
    fireEvent.click(screen.getByTestId('live-groups-toggle'));
    expect(within(screen.getByTestId('live-groups-panel')).queryByRole('searchbox')).toBeNull();
  });

  it('keeps the lone group when it is the open one', async () => {
    renderAt('/s/src1/radio?category=g1', [{ path: '/s/:sourceId/radio', element: <LivePage mode="radio" /> }]);
    await within(await screen.findByTestId('channel-list')).findByText('Channel 0');
    await waitFor(() => expect(chips().filter((c) => c.getAttribute('aria-current') === 'page').map((c) => c.textContent)).toEqual(['Radio']));
  });
});

describe('the scope picker keeps cmdk out of the guide and multi-view first render (review round 2, SH-10)', () => {
  it('imports cmdk only in its list, which nothing imports statically', () => {
    const features = join(__dirname, '..', '..');
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? (e.name === 'test' ? [] : files(join(dir, e.name))) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
      );
    const offenders = files(features).filter((f) => {
      const text = readFileSync(f, 'utf8');
      if (f.endsWith('ScopePickerList.tsx')) return false;
      // A type-only import is erased; a value import would pull the list (and cmdk) in at once.
      return /from 'cmdk'/.test(text) || /^import (?!type )[^;]*from '[^']*ScopePickerList'/m.test(text);
    });
    expect(offenders).toEqual([]);
    expect(readFileSync(join(features, 'live', 'components', 'ScopePicker.tsx'), 'utf8')).toMatch(/import\('\.\/ScopePickerList'\)/);
  });
});
