/**
 * A programme the pointer previews in the ribbon stays in its header while the pointer is on the
 * header, so Record, Remind and Watch there act on the programme just shown, and a press in the
 * header picks it. It went back to the airing programme 300 ms after the pointer left the timeline,
 * on the way up to those buttons.
 */
import { act, cleanup, configure, fireEvent, screen } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { EpgProgram } from '@/api/types';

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
  RpcError: class RpcError extends Error {},
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/ui', async (orig) => ({ ...(await orig<object>()), ...(await import('../test/fakes')) }));
vi.mock('@/shell', async () => await import('../test/fakes'));
vi.mock('@/features/player', async () => await import('../test/fakes'));
vi.mock('@/features/player/remote', async () => await import('../test/fakes'));

const { installDomStubs, makeChannel, program, renderAt, settings } = await import('../test/harness');
const { EpgRibbon, RIBBON_PREVIEW_LINGER_MS } = await import('./EpgRibbon');
const { MINUTE } = await import('../lib/epgTime');

vi.setConfig({ testTimeout: 120_000 });
beforeAll(() => {
  configure({ asyncUtilTimeout: 3000 });
  installDomStubs();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const NAMES = ['Morning Report', 'Afternoon Film', 'Evening News', 'Late Show', 'Night Quiz', 'Small Hours'];
const title = () => screen.getByTestId('ribbon-header').querySelector('p.text-sm.font-semibold')?.textContent;

function serve(list: EpgProgram[]) {
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  h['settings.get'] = () => settings();
  h['settings.update'] = () => settings();
  h['epg.programs'] = () => list;
  h['catalog.item'] = (a) => makeChannel(Number((a as { ref: { itemId: string } }).ref.itemId.slice(1)));
}

describe('ribbon header and the pointer (property)', () => {
  it('keeps a previewed programme while the pointer is on the header, and a press there picks it', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 2, max: 8 }).map((q) => q * 15), { minLength: 3, maxLength: 6 }).chain((lengths) => {
          // Only blocks near the viewport are in the DOM (jsdom's 1200 px fallback width, about seven
          // hours from now), so the previewed programme starts within six hours of now.
          let last = 1;
          let start = lengths[0]! - 10;
          for (let i = 1; i < lengths.length - 1 && start + lengths[i]! <= 6 * 60; i++) {
            start += lengths[i]!;
            last = i + 1;
          }
          return fc.tuple(fc.constant(lengths), fc.integer({ min: 1, max: last }));
        }),
        fc.integer({ min: 2, max: 10 }),
        fc.boolean(),
        async ([lengths, target], wait, press) => {
          cleanup();
          vi.useRealTimers();
          // The first programme is on now; the rest follow it.
          const now = Date.now();
          let at = now - 10 * MINUTE;
          const list = lengths.map((len, i) => {
            const p = program(NAMES[i]!, at, at + len * MINUTE);
            at += len * MINUTE;
            return p;
          });
          serve(list);
          renderAt('/', [
            {
              path: '/',
              element: <EpgRibbon channel={makeChannel(1)} sourceKind="xtream" watchingLive onPlayLive={() => undefined} onMapEpg={() => undefined} details />,
            },
          ]);
          const block = await screen.findByRole('button', { name: new RegExp(`^${NAMES[target]}`) });
          expect(title()).toBe(NAMES[0]);
          fireEvent.mouseEnter(block);
          expect(title()).toBe(NAMES[target]);
          vi.useFakeTimers();
          const header = screen.getByTestId('ribbon-header');
          const label = `${NAMES[target]}, ${wait} lingers on the header, ${press ? 'pressed' : 'not pressed'}`;
          fireEvent.pointerLeave(screen.getByTestId('ribbon-timeline'));
          fireEvent.pointerEnter(header);
          act(() => vi.advanceTimersByTime(RIBBON_PREVIEW_LINGER_MS * wait));
          expect(title(), label).toBe(NAMES[target]);
          if (press) fireEvent.pointerDown(header);
          fireEvent.pointerLeave(header);
          act(() => vi.advanceTimersByTime(RIBBON_PREVIEW_LINGER_MS * wait));
          // Picked, it stays; only previewed, the header goes back to what is on now.
          expect(title(), label).toBe(press ? NAMES[target] : NAMES[0]);
          vi.useRealTimers();
        },
      ),
      { numRuns: 12, examples: [[[[60, 90, 60], 1], 3, true]] },
    );
  });
});
