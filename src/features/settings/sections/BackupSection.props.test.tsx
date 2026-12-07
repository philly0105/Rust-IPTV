import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { eagerRoutes, installDomStubs, renderAt, rpcMock, settings } from '../../sources/test/harness';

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

const settingsRoutes = await eagerRoutes((await import('../routes')).settingsRoutes);

// Each run renders the Backup section and picks a few files.
vi.setConfig({ testTimeout: 60_000 });

beforeAll(installDomStubs);

const BODY = JSON.stringify({ kind: 'iptvnator-playlist-backup', version: 1, includeSecrets: false, playlists: [{ portalType: 'm3u' }] });
const fileOf = (text: string, name: string) => new File([text], name, { type: 'application/json' });
/** The choose button on show: the drop zone's, or "Choose another file" beside Import. */
const chooseButton = (): HTMLElement =>
  screen.queryByTestId('backup-choose-another') ?? within(screen.getByTestId('backup-dropzone')).getByRole('button', { name: 'Choose backup file' });
/**
 * Waits for the pick to show: a readable file's card names it; one that can't be read shows the
 * drop zone and an alert. The section reads the file with a FileReader (a timer in jsdom), and an
 * alert may still be up from the pick before, so it also lets that read finish.
 */
const shown = async (readable: boolean, name: string) => {
  await new Promise((r) => setTimeout(r, 30));
  await waitFor(() => {
    if (readable) expect(screen.getByTestId('backup-summary').textContent).toContain(name);
    else {
      expect(screen.queryByTestId('backup-summary')).toBeNull();
      expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    }
  });
};

type Pick = { readable: boolean; dropped: boolean };

describe('BackupSection props (acc9d88b: after a pick swapped the drop zone and the file card, focus fell to <body>)', () => {
  it('a pick from a choose button leaves focus on the choose button now showing; a drop leaves focus where it was', async () => {
    const run = async (picks: Pick[]) => {
      cleanup();
      rpcMock.reset();
      rpcMock.handlers['settings.get'] = () => settings();
      rpcMock.handlers['sources.list'] = () => [];
      renderAt(settingsRoutes, '/settings/backup');
      await screen.findByTestId('backup-dropzone');
      for (const [i, p] of picks.entries()) {
        const file = fileOf(p.readable ? BODY : 'not json', `backup-${i}.json`);
        if (p.dropped) {
          const export_ = screen.getByTestId('backup-export');
          act(() => export_.focus());
          const zone = screen.queryByTestId('backup-dropzone');
          if (!zone) continue;
          fireEvent.drop(zone, { dataTransfer: { files: [file], types: ['Files'] } });
          await shown(p.readable, file.name);
          expect(document.activeElement).toBe(export_);
        } else {
          const button = chooseButton();
          act(() => button.focus());
          fireEvent.click(button);
          fireEvent.change(screen.getByTestId('backup-file-input'), { target: { files: [file] } });
          await shown(p.readable, file.name);
          expect(document.activeElement).toBe(chooseButton());
        }
      }
    };
    // The concrete case: a good file from the drop zone's button, then one that cannot be read.
    await run([
      { readable: true, dropped: false },
      { readable: false, dropped: false },
    ]);
    await fc.assert(fc.asyncProperty(fc.array(fc.record({ readable: fc.boolean(), dropped: fc.boolean() }), { minLength: 1, maxLength: 5 }), run), { numRuns: 25 });
  });
});
