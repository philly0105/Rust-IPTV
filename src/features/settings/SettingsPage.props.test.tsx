import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Settings } from '@/api/types';

import { eagerRoutes, installDomStubs, renderAt, rpcMock, settings } from '../sources/test/harness';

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

const settingsRoutes = await eagerRoutes((await import('./routes')).settingsRoutes);
const { PHONE_QUERY } = await import('./SettingsPage');
const { useShellStore } = await import('@/shell');

// Each run renders the settings page and walks in and out of a few sections.
vi.setConfig({ testTimeout: 60_000 });

const realMatchMedia = window.matchMedia;
beforeAll(() => {
  installDomStubs();
  window.matchMedia = ((query: string) => ({
    matches: query === PHONE_QUERY,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterAll(() => {
  window.matchMedia = realMatchMedia;
});

const SECTIONS = ['general', 'playback', 'epg', 'metadata'] as const;

/** Waits for a section's header Back (the shell draws it) and presses it. */
async function pressBack(): Promise<void> {
  await waitFor(() => expect(useShellStore.getState().header?.back).toBeTruthy());
  const back = useShellStore.getState().header!.back!;
  act(() => back.onClick());
}

describe('SettingsPage props (acc9d88b: the phone\'s "All settings" pushed a new list, so list and sections took turns in history)', () => {
  it('on a phone, any walk in and out of sections from the list keeps one list entry in history; a deep link is replaced by it', async () => {
    const run = async (deep: number | null, visits: number[]) => {
      cleanup();
      rpcMock.reset();
      useShellStore.setState({ header: null });
      let current: Settings = settings();
      rpcMock.handlers['settings.get'] = () => current;
      rpcMock.handlers['settings.update'] = (a) => (current = { ...current, ...(a as { patch: Partial<Settings> }).patch });
      rpcMock.handlers['player.capabilities'] = () => ({ embeddedMpv: false });
      rpcMock.handlers['downloads.dir'] = () => ({ path: '/data/downloads' });
      rpcMock.handlers['sources.list'] = () => [];
      const view = renderAt(settingsRoutes, deep === null ? '/settings' : `/settings/${SECTIONS[deep]}`);
      if (deep !== null) {
        await pressBack();
        await screen.findByTestId('settings-nav-list');
        expect(view.router.state.historyAction).toBe('REPLACE');
      }
      const list = await screen.findByTestId('settings-nav-list');
      const listKey = view.router.state.location.key;
      expect(list).toBeTruthy();
      for (const v of visits) {
        const row = within(screen.getByTestId('settings-nav-list'))
          .getAllByRole('link')
          .find((l) => l.getAttribute('href') === `/settings/${SECTIONS[v]}`)!;
        act(() => useShellStore.setState({ header: null }));
        fireEvent.click(row);
        await waitFor(() => expect(view.router.state.location.pathname).toBe(`/settings/${SECTIONS[v]}`));
        await pressBack();
        await screen.findByTestId('settings-nav-list');
        expect(view.router.state.location.pathname).toBe('/settings');
        // The very entry the list had: one list entry, not one per visit.
        expect(view.router.state.location.key).toBe(listKey);
      }
    };
    // The concrete case: list, General, back, Playback, back.
    await run(null, [0, 1]);
    const section = fc.integer({ min: 0, max: SECTIONS.length - 1 });
    await fc.assert(fc.asyncProperty(fc.option(section, { nil: null }), fc.array(section, { minLength: 1, maxLength: 4 }), run), { numRuns: 15 });
  });
});
