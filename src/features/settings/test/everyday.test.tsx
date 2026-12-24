/**
 * The Everyday section: the same rows as their own sections, on the same settings, with nothing on
 * the page twice; and links to a setting that has moved to another section since.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Settings } from '@/api/types';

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

let current: Settings;
const lastPatch = () => rpcMock.callsOf('settings.update').at(-1);

beforeAll(installDomStubs);
beforeEach(() => {
  rpcMock.reset();
  current = settings();
  rpcMock.handlers['settings.get'] = () => current;
  rpcMock.handlers['settings.update'] = (a) => {
    current = { ...current, ...(a as { patch: Partial<Settings> }).patch };
    return current;
  };
  rpcMock.handlers['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  rpcMock.handlers['parental.locks'] = () => [];
});
afterEach(cleanup);

/** A row's name and the kind of control it holds. */
const rowsOf = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('[data-settings-row]')].map((row) => ({
    name: row.querySelector('label')!.textContent,
    help: row.querySelector('p')?.textContent,
  }));

describe('Everyday', () => {
  it('holds the settings people change most, each as its own section shows it', async () => {
    renderAt(settingsRoutes, '/settings/everyday');
    const everyday = await screen.findByTestId('settings-everyday');
    await screen.findByTestId('everyday-pin');
    const rows = rowsOf(everyday);
    expect(rows.map((r) => r.name)).toEqual([
      'Language',
      'When the app opens',
      'Tidy up channel names',
      'English only',
      'Theme',
      'Text and button size',
      'Play the next episode automatically',
      'Turn on subtitles when there are any',
      'PIN',
    ]);
    cleanup();
    const own: { name: string | null; help?: string | null }[] = [];
    for (const section of ['general', 'appearance', 'playback', 'subtitles']) {
      renderAt(settingsRoutes, `/settings/${section}`);
      own.push(...rowsOf(await screen.findByTestId(`settings-${section}`)));
      cleanup();
    }
    // Same name, same help: one setting never reads as two.
    for (const row of rows.filter((r) => r.name !== 'PIN')) expect(own, row.name ?? '').toContainEqual(row);
  });

  it('has no id twice, and saves through the same settings', async () => {
    renderAt(settingsRoutes, '/settings/everyday');
    const everyday = await screen.findByTestId('settings-everyday');
    await screen.findByTestId('everyday-pin');
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    for (const label of everyday.querySelectorAll('label')) {
      if (label.textContent === 'PIN') continue;
      expect(document.getElementById(label.htmlFor), label.textContent ?? '').not.toBeNull();
    }
    fireEvent.click(within(everyday).getByRole('radio', { name: 'Light' }));
    await waitFor(() => expect(lastPatch()).toEqual({ patch: { theme: 'light' } }));
    fireEvent.click(within(everyday).getByRole('switch', { name: 'Tidy up channel names' }));
    await waitFor(() => expect(lastPatch()).toEqual({ patch: { stripCountryPrefix: !settings().stripCountryPrefix } }));
  });

  it('leads to the PIN by what there is to do, and leaves the row out while there is no answer', async () => {
    renderAt(settingsRoutes, '/settings/everyday');
    const link = await screen.findByTestId('everyday-pin');
    expect(link.textContent).toBe('Set PIN');
    expect(link.getAttribute('href')).toBe('/settings/parental');
    cleanup();
    rpcMock.handlers['parental.status'] = () => {
      throw new Error('unsupported');
    };
    renderAt(settingsRoutes, '/settings/everyday');
    await screen.findByTestId('settings-everyday');
    await waitFor(() => expect(rpcMock.callsOf('parental.status').length).toBeGreaterThan(1));
    expect(screen.queryByTestId('everyday-pin')).toBeNull();
  });
});

describe('A link to a setting that lives in another section now', () => {
  it.each([
    ['/settings/playback#captions', '/settings/subtitles', '#captions'],
    ['/settings/general#downloads-folder', '/settings/downloads', '#downloads-folder'],
  ])('%s opens it there', async (from, pathname, hash) => {
    rpcMock.handlers['downloads.dir'] = () => ({ path: '/data/downloads' });
    const view = renderAt(settingsRoutes, from);
    await waitFor(() => expect(view.router.state.location.pathname).toBe(pathname));
    expect(view.router.state.location.hash).toBe(hash);
    // Back does not lead to the old address, which would send the user here again.
    expect(view.router.state.historyAction).toBe('REPLACE');
  });
});

describe("Home's rows", () => {
  it('are named and ordered as Home shows them', async () => {
    current = settings({ tmdb: { enabled: true } });
    renderAt(settingsRoutes, '/settings/appearance');
    await screen.findByTestId('settings-appearance');
    const names = [...document.querySelectorAll<HTMLElement>('[data-testid^="toggle-rail-"]')].map((sw) => document.querySelector(`label[for="${sw.id}"]`)!.textContent);
    expect(names).toEqual([
      'Big picture at the top',
      'Up next',
      'On now',
      'New movies and shows',
      'My List',
      'Recently watched channels',
      'Favorite movies and series',
      'Trending this week',
      'Your sources',
    ]);
  });

  it('says what the trending row needs while TMDB is off, and shows it off', async () => {
    current = settings({ tmdb: { enabled: false } });
    renderAt(settingsRoutes, '/settings/appearance');
    const trending = (await screen.findByTestId('toggle-rail-tmdbTrending')) as HTMLButtonElement;
    expect(trending.disabled).toBe(true);
    expect(trending.getAttribute('aria-checked')).toBe('false');
    const row = trending.closest<HTMLElement>('[data-settings-row]')!;
    expect(within(row).getByRole('link').getAttribute('href')).toBe('/settings/metadata');
  });
});

describe('The guide’s time shift', () => {
  it('moves by half an hour with the buttons, and stops at the ends', async () => {
    rpcMock.handlers['epg.sources'] = () => [];
    rpcMock.handlers['sources.list'] = () => [];
    current = settings({ epgOffsetMinutes: 690 });
    renderAt(settingsRoutes, '/settings/epg');
    fireEvent.click(await screen.findByTestId('epg-offset-later'));
    await waitFor(() => expect(lastPatch()).toEqual({ patch: { epgOffsetMinutes: 720 } }));
    await waitFor(() => expect((screen.getByTestId('epg-offset-later') as HTMLButtonElement).disabled).toBe(true));
    fireEvent.click(screen.getByTestId('epg-offset-earlier'));
    await waitFor(() => expect(lastPatch()).toEqual({ patch: { epgOffsetMinutes: 690 } }));
  });
});
