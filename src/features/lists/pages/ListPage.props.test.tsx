/**
 * The list page keeps its lists as a column only while the page itself is wide enough (66rem when
 * this was fixed, 79rem since a later layout change), as Live TV does with its groups. It went by
 * the window alone, so at 1024 px beside the expanded rail it kept three columns and the stage ran
 * off the page's end.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Channel, SourceKind } from '@/api/types';

const rpcMock = vi.hoisted(() => ({ current: null as null | { call: (cmd: string, args?: unknown) => Promise<unknown> } }));
vi.mock('@/api/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('../deps', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../deps')>()),
  PlayerStage: ({ children }: { children?: React.ReactNode }) => <div data-testid="player-stage">{children}</div>,
  playChannel: async (_channel: Channel, _kind: SourceKind | undefined) => undefined,
  sourceKindOf: async () => 'xtream',
}));

const h = await import('../test/harness');
const rpc = h.createRpcMock();
rpcMock.current = rpc;
const { ListPage } = await import('./ListPage');

// The page's width reaches it through its ResizeObserver. These observers record what they watch,
// so the test can report a width for the list page alone.
const original = globalThis.ResizeObserver;
let observed: { cb: ResizeObserverCallback; ro: ResizeObserver; el: Element }[] = [];
const reportPageWidth = (width: number) =>
  act(() => {
    for (const o of observed.filter((x) => (x.el as HTMLElement).dataset.testid === 'list-page')) {
      o.cb([{ target: o.el, contentRect: { width } } as unknown as ResizeObserverEntry], o.ro);
    }
  });

vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => {
  h.installDomStubs();
  globalThis.ResizeObserver = class {
    constructor(private cb: ResizeObserverCallback) {}
    observe(el: Element) {
      observed.push({ cb: this.cb, ro: this as unknown as ResizeObserver, el });
    }
    unobserve() {}
    disconnect() {
      observed = observed.filter((o) => o.ro !== (this as unknown as ResizeObserver));
    }
  } as unknown as typeof ResizeObserver;
});
afterAll(() => {
  globalThis.ResizeObserver = original;
});
afterEach(cleanup);

/** ListPage's LISTS_COLUMN_MIN_REM (79) at jsdom's 16 px root. */
const COLUMN_MIN_PX = 79 * 16;

describe('lists column (property)', () => {
  it('is a column exactly while the page is wide enough, whatever widths it passes through', async () => {
    rpc.reset();
    h.resetShared();
    localStorage.clear();
    h.installCore(rpc, [h.coreList('L1', 'Sports', [h.channel('1', 'BBC One')]), h.coreList('L2', 'Kids', [h.channel('2', 'CNN')])]);
    rpc.handlers['epg.programs'] = () => [];
    rpc.handlers['epg.mapping'] = () => null;
    rpc.handlers['catalog.item'] = () => null;
    rpc.handlers['settings.update'] = (a) => a;
    h.renderAt('/lists/L1', [{ path: '/lists/:listId', element: <ListPage /> }]);
    await waitFor(() => expect(within(screen.getByTestId('channel-list')).getAllByRole('button').filter((b) => b.hasAttribute('data-row-index'))).toHaveLength(1));
    await fc.assert(
      fc.asyncProperty(fc.array(fc.integer({ min: 320, max: 2400 }), { minLength: 1, maxLength: 5 }), async (widths) => {
        for (const w of widths) {
          await reportPageWidth(w);
          expect(!!screen.queryByTestId('lists-section'), `${w} px`).toBe(w >= COLUMN_MIN_PX);
        }
      }),
      { examples: [[[776]], [[1300, 1263, 1264]]] },
    );
  });
});
