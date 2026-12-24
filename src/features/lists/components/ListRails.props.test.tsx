/**
 * A custom list's dashboard rail names a channel to screen readers and in its toasts the cleaned way
 * the list page does ("BBC Two (UK)"). It used the provider's raw name, "UK| BBC Two".
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { CATEGORY_TAGS, plainChannelName } from '@/lib/channelName';

const rpcMock = vi.hoisted(() => ({ current: null as null | { call: (cmd: string, args?: unknown) => Promise<unknown> } }));
vi.mock('@/api/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

const h = await import('../test/harness');
const rpc = h.createRpcMock();
rpcMock.current = rpc;
const { CustomListRails } = await import('../rails');
// Load the lazy rail chunk up front so a busy run doesn't outlast findBy's timeout.
await import('./ListRails');
const { ChannelMenuHost } = await import('@/shell/dashboard/ChannelCardMenu');
const { resetPendingRemovalsForTests } = await import('@/features/sources/lib/pendingRemoval');

vi.setConfig({ testTimeout: 120_000 });
beforeAll(h.installDomStubs);
beforeEach(() => {
  localStorage.clear();
});
afterEach(cleanup);

/** A provider's name: a two-letter place code, a pipe, and the station ("UK| BBC Two"). */
const providerName = fc
  .tuple(
    fc.stringMatching(/^[A-Z]{2}$/).filter((c) => !CATEGORY_TAGS.has(c)),
    fc.constantFrom('| ', '|', ' | '),
    fc.array(fc.stringMatching(/^[A-Z][a-z]{1,6}$/), { minLength: 1, maxLength: 3 }).map((w) => w.join(' ')),
  )
  .map(([code, sep, name]) => `${code}${sep}${name}`);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('list rails (property)', () => {
  it('name a provider-prefixed channel the cleaned way to screen readers and in the removal toast', async () => {
    await fc.assert(
      fc.asyncProperty(providerName, async (raw) => {
        cleanup();
        rpc.reset();
        h.resetShared();
        resetPendingRemovalsForTests();
        h.installCore(rpc, [h.coreList('L1', 'Sports', [h.channel('4', raw)], { onDashboard: true })]);
        rpc.handlers['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
        rpc.handlers['channels.edits'] = () => [];
        h.renderAt('/dashboard', [
          {
            path: '/dashboard',
            element: (
              <ChannelMenuHost>
                <CustomListRails />
              </ChannelMenuHost>
            ),
          },
        ]);
        const plain = plainChannelName(raw, false);
        const rail = await screen.findByTestId('dashboard-rail-list-L1', {}, { timeout: 5000 });
        const card = await within(rail).findByRole('button', { name: /Play / });
        // As it is heard: each part of the name stands between two marks that keep its writing direction.
        expect(card.getAttribute('aria-label')!.replace(/[\u2066-\u2069]/g, ''), raw).toMatch(new RegExp(`^Play ${escape(plain)}(,|$)`));
        fireEvent.contextMenu(card, { clientX: 40, clientY: 40 });
        fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Remove from this list' }));
        await waitFor(() => expect(h.lastToast()?.title, raw).toBe(`Removed ${plain} from Sports`));
      }),
      { numRuns: 8, examples: [['UK| BBC Two']] },
    );
  });
});
