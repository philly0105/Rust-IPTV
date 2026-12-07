/**
 * Match guide channel opens with the channel's cleaned name as the search. The suggestion is
 * selected, so the first keystroke replaces it; the caret sat after it and typing added to it.
 *
 * One choice carries the check: an automatic match checks Match automatically, and only a match
 * made by hand checks its result row. An automatic match among the results checked both.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';

import { i18n, makeChannel } from '../test/harness';
import { EpgMappingDialog } from './EpgMappingDialog';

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
vi.mock('@/api/events', () => ({
  onAppEvent: () => () => undefined,
  onAnyAppEvent: () => () => undefined,
}));

vi.setConfig({ testTimeout: 60_000 });
afterEach(() => {
  cleanup();
  queryClient.clear();
});

function renderDialog(name: string) {
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <EpgMappingDialog channel={{ ...makeChannel(1), name }} onClose={() => undefined} />
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

/** A provider's channel name, sometimes with a place code in front ("US| ESPN2 FHD"). */
const channelName = fc
  .tuple(
    fc.option(fc.constantFrom('US| ', 'UK| ', 'CA: '), { nil: '' }),
    fc.array(fc.stringMatching(/^[A-Z][A-Za-z0-9]{1,6}$/), { minLength: 1, maxLength: 3 }).map((w) => w.join(' ')),
  )
  .map(([prefix, name]) => `${prefix}${name}`);

describe('epg mapping dialog (property)', () => {
  it('opens with the whole suggested search selected, so the first keystroke replaces it', () => {
    rpcMock.handlers['epg.channelsSearch'] = () => [];
    rpcMock.handlers['epg.resolve'] = () => ({ via: 'none' });
    fc.assert(
      fc.property(channelName, (name) => {
        cleanup();
        renderDialog(name);
        const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search guide channels' });
        expect(search.value.length, name).toBeGreaterThan(0);
        expect(document.activeElement).toBe(search);
        expect([search.selectionStart, search.selectionEnd], name).toEqual([0, search.value.length]);
      }),
      { numRuns: 40, examples: [['US| ESPNU']] },
    );
  });

  it('checks one choice, and a result row only for a match made by hand', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.stringMatching(/^[a-z]{2,6}\.(us|uk)$/), { minLength: 1, maxLength: 5 }),
        fc.nat(),
        fc.constantFrom('item', 'name', 'manual'),
        async (ids, pick, via) => {
          cleanup();
          queryClient.clear();
          const matched = ids[pick % ids.length]!;
          rpcMock.handlers['epg.channelsSearch'] = () => ids.map((id) => ({ channelId: id, displayName: `Guide ${id}`, epgUrl: 'https://guide.example/epg.xml' }));
          rpcMock.handlers['epg.resolve'] = () => ({ via, epgChannelId: matched });
          renderDialog('Channel 1');
          const row = await screen.findByRole('button', { name: new RegExp(`^Guide ${matched.replace('.', '\\.')}`) });
          // The resolution is in once its description is under the title.
          await waitFor(() => expect(document.getElementById(screen.getByRole('dialog').getAttribute('aria-describedby')!)?.textContent).toContain(matched));
          const label = `${via} match on ${matched} of ${ids.length}`;
          expect(!!within(row).queryByLabelText('Selected'), label).toBe(via === 'manual');
          expect(screen.getAllByLabelText('Selected'), label).toHaveLength(1);
        },
      ),
      { numRuns: 12, examples: [[['one.uk'], 0, 'name']] },
    );
  });
});
