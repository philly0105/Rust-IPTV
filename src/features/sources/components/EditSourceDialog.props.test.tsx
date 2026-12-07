import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type { Source } from '@/api/types';

import { eagerRoutes, installDomStubs, makeSource, renderAt, rpcMock, settings } from '../test/harness';

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({
  onAppEvent: () => () => undefined,
  onAnyAppEvent: () => () => undefined,
  onConnectionState: () => () => undefined,
}));

const sourcesRoutes = await eagerRoutes((await import('../routes')).sourcesRoutes);
const { useToastStore } = await import('@/ui');

// Each run renders the Sources page and opens the dialog.
vi.setConfig({ testTimeout: 60_000 });

beforeAll(installDomStubs);

const scrim = () => document.querySelector<HTMLElement>('[data-scrim]')!;

type Kind = 'm3u' | 'xtream' | 'stalker';
type Way = 'Escape' | 'Cancel' | 'backdrop';

function sourceOf(kind: Kind, manual: string[], disabled: boolean[], shiftMinutes: number): Source {
  const epg = { detectedUrls: [], manualUrls: manual, disabledUrls: manual.filter((_, i) => disabled[i]), ...(shiftMinutes ? { shiftMinutes } : {}) };
  if (kind === 'm3u') return makeSource('a', { epg });
  if (kind === 'xtream') {
    return makeSource('a', { kind, name: 'XT a', m3u: undefined, epg, xtream: { serverUrl: 'http://xt.example.com:8080', username: 'alice', password: 'pw' } });
  }
  return makeSource('a', {
    kind,
    name: 'ST a',
    m3u: undefined,
    epg,
    stalker: { portalUrl: 'http://portal.example.com/c/', macAddress: '00:1A:79:12:34:56', isFullPortal: false, headers: {} },
  });
}

describe('EditSourceDialog props (acc9d88b: an untouched Edit dialog was dirty from its first render)', () => {
  it('for any source and guide settings, an untouched Edit dialog closes at once by Escape, Cancel or the backdrop, saving nothing', async () => {
    const run = async (kind: Kind, manual: string[], disabled: boolean[], shiftMinutes: number, way: Way) => {
      cleanup();
      rpcMock.reset();
      localStorage.clear();
      useToastStore.setState({ toasts: [] });
      rpcMock.handlers['settings.get'] = () => settings();
      rpcMock.handlers['sources.list'] = () => [sourceOf(kind, manual, disabled, shiftMinutes)];
      renderAt([...sourcesRoutes, { path: 's/:id/live', element: <div>live page</div> }], '/sources');
      fireEvent.click(await screen.findByTestId('source-edit'));
      const edit = await screen.findByTestId('edit-source-dialog');
      if (way === 'Escape') fireEvent.keyDown(edit, { key: 'Escape' });
      else if (way === 'Cancel') fireEvent.click(within(edit).getByRole('button', { name: 'Cancel' }));
      else fireEvent.mouseDown(scrim());
      await waitFor(() => expect(screen.queryByTestId('edit-source-dialog')).toBeNull());
      expect(screen.queryByTestId('discard-prompt')).toBeNull();
      expect(rpcMock.callsOf('sources.update')).toEqual([]);
    };
    // The concrete case: a plain M3U source closed with Escape.
    await run('m3u', [], [], 0, 'Escape');
    const urls = fc.uniqueArray(fc.integer({ min: 1, max: 999 }).map((n) => `http://guide${n}.example.com/epg.xml`), { maxLength: 3 });
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<Kind>('m3u', 'xtream', 'stalker'),
        urls,
        fc.array(fc.boolean(), { minLength: 3, maxLength: 3 }),
        fc.oneof(fc.constant(0), fc.integer({ min: -24, max: 24 }).map((h) => h * 30)),
        fc.constantFrom<Way>('Escape', 'Cancel', 'backdrop'),
        run,
      ),
      { numRuns: 20 },
    );
  });
});
