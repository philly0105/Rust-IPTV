/** Two details of the frame: the icons of the bar tell its pages apart, and on a phone the page's search folds away. */

import { configure, cleanup, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { LIBRARY_LINKS, PHONE_QUERY, WATCH_LINKS } from '../navigation';
import { installDomStubs, makeSource, Page, renderRoutes, rpcMock, settings } from './harness';

configure({ asyncUtilTimeout: 4000 });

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
vi.mock('@/features/player', () => ({
  playItem: async () => undefined,
  restorePlayback: async () => false,
  PlayerDock: () => null,
  ExternalPlaybackFooter: () => null,
}));

const { ShellLayout } = await import('../ShellLayout');
const { shellRoutes } = await import('../routes');
const { useShell } = await import('../store');

/** A page that puts its search in the header, as My List does. */
function SearchPage() {
  const shell = useShell();
  const [value, setValue] = useState('');
  useEffect(() => {
    shell.setHeader({ title: 'My List', search: { value, onChange: setValue, placeholder: 'Search My List' } });
  }, [shell, value]);
  return <Page>list page</Page>;
}

beforeAll(installDomStubs);
beforeEach(() => {
  rpcMock.reset();
  rpcMock.handlers['settings.get'] = () => settings();
  rpcMock.handlers['sources.list'] = () => [makeSource('s1')];
});
afterEach(cleanup);

it('no two pages of the bar, or of Library, share an icon: a narrow window shows the icons alone', () => {
  for (const links of [WATCH_LINKS, LIBRARY_LINKS]) expect(new Set(links.map((l) => l.icon)).size).toBe(links.length);
});

it("on a phone the page's search is a button until it is used, then the title gives way to it", async () => {
  const base = window.matchMedia;
  window.matchMedia = ((q: string) => ({ ...base(q), matches: q === PHONE_QUERY })) as typeof window.matchMedia;
  try {
    renderRoutes([{ path: '/', element: <ShellLayout />, children: [...shellRoutes, { path: 'header-search', element: <SearchPage /> }] }], '/header-search');
    const field = await screen.findByRole('searchbox', { name: 'Search My List' });
    // Still the real input (Tab, a press and Ctrl+F reach it); only its box folds.
    expect(field.hasAttribute('data-shell-search')).toBe(true);
    const box = field.parentElement!;
    expect(box.className).toContain('w-11');
    expect(box.className).toContain('focus-within:flex-1');
    expect(box.className).toContain('has-[input:not(:placeholder-shown)]:flex-1');
    // The title yields to it only while it has the focus or holds a query.
    const title = screen.getByTestId('page-title').parentElement!;
    expect(title.className).toContain('group-has-[[data-shell-search]:focus]/bar:hidden');
    expect(title.className).toContain('group-has-[[data-shell-search]:not(:placeholder-shown)]/bar:hidden');
    expect(title.closest('[class~="group/bar"]')?.contains(field)).toBe(true);
  } finally {
    window.matchMedia = base;
  }
});
