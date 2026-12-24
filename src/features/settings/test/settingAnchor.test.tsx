import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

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
const { SETTING_TARGETS } = await import('@/shell/settingTargets');

beforeAll(installDomStubs);
beforeEach(() => {
  rpcMock.reset();
  rpcMock.handlers['settings.get'] = () => settings();
  rpcMock.handlers['player.capabilities'] = () => ({ embeddedMpv: false });
  rpcMock.handlers['remote.status'] = () => ({ running: false, port: 7280 });
  rpcMock.handlers['app.info'] = () => ({ version: '0.2.0', dataDir: '/data', platform: 'linux', isDesktop: false, logFile: '/data/log' });
});
afterEach(cleanup);

/** What the page scrolls to in the section. The list beside it keeps its own current item in view. */
function recordScrolls(): Element[] {
  const scrolled: Element[] = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    if (!this.closest('nav')) scrolled.push(this);
  };
  return scrolled;
}

describe("a setting's link (the palette's single settings)", () => {
  it('scrolls to the setting and marks its row for a moment', async () => {
    const scrolled = recordScrolls();
    renderAt(settingsRoutes, '/settings/appearance#interface-size');
    await screen.findByTestId('settings-appearance');
    await waitFor(() => expect(scrolled.length).toBeGreaterThan(0));
    const row = scrolled[0] as HTMLElement;
    expect(row.hasAttribute('data-settings-row')).toBe(true);
    expect(row.textContent).toContain('Text and button size');
    expect(row.className).toContain('bg-selected');
    // The row alone: its neighbours in the group stay as they are.
    expect(document.querySelectorAll('.bg-selected')).toHaveLength(1);
  });

  it("moves keyboard focus to the setting's control, or a group's first control (v-setup-04)", async () => {
    Element.prototype.scrollIntoView = () => undefined;
    renderAt(settingsRoutes, '/settings/subtitles#captions');
    await screen.findByTestId('settings-subtitles');
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('switch'));
    const label = document.querySelector(`label[for="${document.activeElement!.id}"]`);
    expect(label?.textContent).toContain('Turn on subtitles when there are any');
    cleanup();
    renderAt(settingsRoutes, '/settings/playback#episodes');
    await screen.findByTestId('settings-playback');
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(document.activeElement!.closest('[data-settings-group]')?.id).toBe('episodes');
  });

  it("finds every listed setting's label in its section", async () => {
    for (const target of SETTING_TARGETS) {
      const scrolled = recordScrolls();
      renderAt(settingsRoutes, `/settings/${target.section}#${target.id}`);
      await waitFor(() => expect(scrolled.length, target.id).toBeGreaterThan(0), { timeout: 3000 });
      cleanup();
    }
    // One render of a settings section per listed setting.
  }, 60_000);
});
