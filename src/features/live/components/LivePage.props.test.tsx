/**
 * Below the groups column's width the groups are a modal drawer, and focus moves into it. The page's
 * mod+b shortcut is skipped while typing and while a modal is open, so mod+b opened the drawer but
 * could not close it. It closes from wherever focus is in the drawer.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import type { Category, Channel, Page, PageQuery } from '@/api/types';

import { i18n, installDomStubs, makeChannel, settings } from '../test/harness';
import { resetChannelListMemory } from './ChannelList';
import { LivePage } from './LivePage';

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const call = async (cmd: string, args?: unknown) => {
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  return { handlers, call };
});
vi.mock('@/api/transport', () => ({
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
  RpcError: class RpcError extends Error {
    static from(e: unknown) {
      return e instanceof Error ? e : new Error(String(e));
    }
  },
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/ui', async (orig) => ({ ...(await orig<object>()), ...(await import('../test/fakes')) }));
vi.mock('@/shell', async () => await import('../test/fakes'));
vi.mock('@/features/player', async () => await import('../test/fakes'));
vi.mock('@/features/player/remote', async () => await import('../test/fakes'));

const cat = (i: number): Category => ({ id: `g${i}`, sourceId: 'src1', contentType: 'live', name: `Group ${i}`, hidden: false, itemCount: 10, position: i });
const channels = Array.from({ length: 30 }, (_, i) => makeChannel(i));

vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 4000 });
});
beforeEach(() => {
  const h = rpcMock.handlers;
  h['sources.get'] = () => ({ id: 'src1', kind: 'xtream', name: 'Demo portal', epg: { detectedUrls: [], manualUrls: [], disabledUrls: [] } });
  h['sources.list'] = () => [h['sources.get']!({})];
  h['settings.get'] = () => settings();
  h['settings.update'] = () => settings();
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['catalog.categories'] = () => [cat(1), cat(2), cat(3)];
  h['catalog.channels'] = (a) => {
    const q = (a as { query: PageQuery }).query;
    return { items: channels.slice(q.offset, q.offset + q.limit), total: channels.length, offset: q.offset, limit: q.limit } satisfies Page<Channel>;
  };
  h['epg.nowNext'] = () => ({});
  h['epg.programs'] = () => [];
  h['favorites.contains'] = () => [];
  h['remote.status'] = () => ({ running: false, port: 7310 });
  h['catalog.item'] = (a) => makeChannel(Number((a as { ref: { itemId: string } }).ref.itemId.slice(1)));
  resetChannelListMemory();
  queryClient.clear();
  queryClient.setDefaultOptions({ queries: { retry: false, gcTime: 0 } });
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
});

/** A window `width` px wide: min-width queries up to it match. */
function windowWidth(width: number) {
  return vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: Number(/min-width:\s*(\d+)/.exec(query)?.[1] ?? Infinity) <= width,
        media: query,
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  );
}

describe('groups drawer (property)', () => {
  it('mod+b closes the drawer it opened, from its filter field', async () => {
    windowWidth(900);
    render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <MemoryRouter initialEntries={['/s/src1/live']}>
            <Routes>
              <Route path="/s/:sourceId/live" element={<LivePage />} />
            </Routes>
          </MemoryRouter>
        </I18nextProvider>
      </QueryClientProvider>,
    );
    await screen.findByText('Channel 0');
    const toggle = screen.getByRole('button', { name: 'Show groups' });
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('ctrlKey', 'metaKey'),
        fc.constantFrom('b', 'B'),
        fc.boolean(),
        async (mod, key, byKey) => {
          // A failed run leaves the drawer open: close it the other way first.
          const left = screen.queryByTestId('groups-drawer');
          if (left) fireEvent.keyDown(left.querySelector('input') ?? left, { key: 'Escape' });
          await waitFor(() => expect(screen.queryByTestId('groups-drawer')).toBeNull());
          // Opened by its button or by mod+b itself.
          if (byKey) fireEvent.keyDown(window, { key, [mod]: true });
          else fireEvent.click(toggle);
          const drawer = await screen.findByTestId('groups-drawer');
          // The filter field: the test shell's shortcut stand-in, like the app's, skips a key typed there.
          const filter = drawer.querySelector('input')!;
          filter.focus();
          fireEvent.keyDown(filter, { key, [mod]: true });
          await waitFor(() => expect(screen.queryByTestId('groups-drawer'), `${mod}+${key}`).toBeNull());
          expect(toggle.getAttribute('aria-expanded')).toBe('false');
        },
      ),
      { numRuns: 8, examples: [['ctrlKey', 'b', true]] },
    );
  });
});
