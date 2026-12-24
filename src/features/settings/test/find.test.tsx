/**
 * "Search settings": the rows that match from every section, each with its own control, links to
 * what is not a row, and the way back to the page the search was typed on.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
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
const { PHONE_QUERY } = await import('../SettingsPage');
const { useShellStore } = await import('@/shell');

let current: Settings;
const realMatchMedia = window.matchMedia;

function phoneWindow(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query === PHONE_QUERY,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

beforeAll(installDomStubs);
beforeEach(() => {
  rpcMock.reset();
  phoneWindow(false);
  useShellStore.setState({ header: null });
  current = settings();
  rpcMock.handlers['settings.get'] = () => current;
  rpcMock.handlers['settings.update'] = (a) => {
    current = { ...current, ...(a as { patch: Partial<Settings> }).patch };
    return current;
  };
  rpcMock.handlers['player.capabilities'] = () => ({ embeddedMpv: false });
  rpcMock.handlers['downloads.dir'] = () => ({ path: '/data/downloads' });
  rpcMock.handlers['sources.list'] = () => [];
  rpcMock.handlers['epg.sources'] = () => [];
});
afterEach(() => {
  // What was typed is kept per history entry, and every test's first entry has the same key.
  act(() => useShellStore.getState().header?.search?.onChange(''));
  cleanup();
  window.matchMedia = realMatchMedia;
});

/** Types in the field the page puts in the header. */
function type(text: string) {
  act(() => useShellStore.getState().header!.search!.onChange(text));
}
const names = (root: HTMLElement) => [...root.querySelectorAll('[data-settings-row] label')].map((l) => l.textContent);

async function openAndType(text: string, path = '/settings/everyday') {
  const view = renderAt(settingsRoutes, path);
  await screen.findByTestId('settings-page');
  await waitFor(() => expect(useShellStore.getState().header?.search).toBeTruthy());
  type(text);
  return { view, found: await screen.findByTestId('settings-found') };
}

describe('Search settings', () => {
  it('finds a setting by its name, its help or the words the palette knows it by, once each', async () => {
    const { found } = await openAndType('episode');
    expect(names(found)).toContain('Play the next episode automatically');
    type('zoom');
    await waitFor(() => expect(names(found)).toEqual(['Text and button size']));
    // Everyday shows the same rows as their own sections, so it adds none of its own.
    type('language');
    await waitFor(() => expect(names(found).filter((n) => n === 'Language')).toHaveLength(1));
  });

  it('says which section a row is from, and its control works there', async () => {
    const { found } = await openAndType('double-click');
    const row = found.querySelector<HTMLElement>('[data-settings-row]')!;
    expect(within(row).getByText('Playback')).toBeTruthy();
    fireEvent.click(within(row).getByRole('switch'));
    await waitFor(() => expect(rpcMock.callsOf('settings.update')).toEqual([{ patch: { openStreamOnDoubleClick: !settings().openStreamOnDoubleClick } }]));
    expect(screen.getByTestId('settings-found')).toBeTruthy();
  });

  it('leads to what is a list or a panel instead of drawing it', async () => {
    const { found } = await openAndType('passwords');
    expect((await within(found).findByTestId('settings-found-backup-secrets')).getAttribute('href')).toBe('/settings/backup#backup-secrets');
    type('xmltv');
    expect((await within(found).findByTestId('settings-found-guide-urls')).getAttribute('href')).toBe('/settings/epg#guide-urls');
    type('about');
    expect((await within(found).findByTestId('settings-found-about')).getAttribute('href')).toBe('/settings/about');
  });

  it('never shows the name of a text in place of the text', async () => {
    const { found } = await openAndType('e');
    for (const el of found.querySelectorAll('label, p, a, h2, h3')) expect(el.textContent, el.outerHTML.slice(0, 160)).not.toMatch(/^[a-z]+[A-Z]\w*$|\w+:\w+[A-Z]\w*/);
  });

  it('tells how many there are, and says so when there are none', async () => {
    const { found } = await openAndType('episode');
    const count = found.querySelectorAll('[data-settings-row], a[data-testid^="settings-found-"]').length;
    expect(within(found).getByRole('status').textContent).toContain(String(count));
    type('zzzz');
    expect(await within(found).findByText(/zzzz/)).toBeTruthy();
    expect(found.querySelectorAll('[data-settings-row]')).toHaveLength(0);
  });

  it('Enter goes on to the first setting found, and the list of sections marks none', async () => {
    const { found } = await openAndType('zoom');
    const nav = screen.getByTestId('settings-nav');
    expect(nav.querySelector('[aria-current]')).toBeNull();
    act(() => useShellStore.getState().header!.search!.onSubmit?.('zoom'));
    expect(found.contains(document.activeElement)).toBe(true);
  });

  it('keeps what was typed for the way back, and a section opened from the list starts without it', async () => {
    const { view } = await openAndType('xmltv');
    fireEvent.click(await screen.findByTestId('settings-found-guide-urls'));
    await screen.findByTestId('settings-epg');
    expect(useShellStore.getState().header!.search!.value).toBe('');
    await act(async () => {
      await view.router.navigate(-1);
    });
    expect(await screen.findByTestId('settings-found')).toBeTruthy();
    expect(useShellStore.getState().header!.search!.value).toBe('xmltv');
  });

  it('on a phone stands above the list of sections', async () => {
    phoneWindow(true);
    renderAt(settingsRoutes, '/settings');
    const list = await screen.findByTestId('settings-nav-list');
    const field = screen.getByPlaceholderText('Search settings');
    expect(field.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(field, { target: { value: 'zoom' } });
    expect(names(await screen.findByTestId('settings-found'))).toEqual(['Text and button size']);
    expect(screen.queryByTestId('settings-nav-list')).toBeNull();
    fireEvent.change(field, { target: { value: '' } });
    expect(await screen.findByTestId('settings-nav-list')).toBeTruthy();
  });
});
