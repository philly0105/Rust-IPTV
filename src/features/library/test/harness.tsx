import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';
import { create } from 'zustand';

import { queryClient } from '@/api/query';
import type { PlayerSource } from '@/api/types';
import common from '@/i18n/en/common.json';
import library from '@/i18n/en/library.json';
// A channel's menu is Live TV's, with the list and multi-view entries.
import lists from '@/i18n/en/lists.json';
import live from '@/i18n/en/live.json';
import multiview from '@/i18n/en/multiview.json';
import mylist from '@/i18n/en/mylist.json';
// A title's main button gives its picture the window while it plays.
import player from '@/i18n/en/player.json';
import shell from '@/i18n/en/shell.json';
// The shared no-source state's actions come from the sources feature, in its namespace.
import sources from '@/i18n/en/sources.json';
import vod from '@/i18n/en/vod.json';
import { useShortcut } from '@/shell/shortcuts';
import { useShell, useShellStore } from '@/shell/store';

export const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  ns: ['library', 'common', 'shell', 'sources', 'live', 'lists', 'multiview', 'mylist', 'player', 'vod'],
  defaultNS: 'library',
  resources: { en: { library, common, shell, sources, live, lists, multiview, mylist, player, vod } },
  interpolation: { escapeValue: false },
  initAsync: false,
});

/** Records every rpc call; handlers are set per test. */
export function createRpcMock() {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const calls: { cmd: string; args: unknown }[] = [];
  const call = async (cmd: string, args?: unknown) => {
    calls.push({ cmd, args });
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  const reset = () => {
    for (const key of Object.keys(handlers)) delete handlers[key];
    calls.length = 0;
  };
  const callsOf = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);
  return { handlers, calls, call, reset, callsOf };
}

/** Stand-in for the player feature: a tiny store plus recorded calls. */
interface FakePlayerState {
  source?: PlayerSource;
  mode: 'inline' | 'external';
  status: 'idle' | 'playing';
  positionSeconds: number;
  durationSeconds?: number;
  stop: () => void;
}
export const fakePlayer = {
  usePlayerStore: create<FakePlayerState>((set) => ({ mode: 'inline', status: 'idle', positionSeconds: 0, stop: () => set({ source: undefined, status: 'idle' }) })),
  played: [] as PlayerSource[],
  items: [] as unknown[],
};
export const playerModule = {
  usePlayerStore: fakePlayer.usePlayerStore,
  playSource: async (s: PlayerSource) => {
    fakePlayer.played.push(s);
    fakePlayer.usePlayerStore.setState({ source: s, status: 'playing' });
  },
  playItem: async (args: unknown) => {
    fakePlayer.items.push(args);
  },
};

/** What the pages use of the shell, without its layout. */
export const shellModule = { useShell, useShortcut };

/** The head a page asks for (its name, its back button, its actions and, on a phone, its search), drawn plainly. */
function FakeHeader() {
  const header = useShellStore((s) => s.header);
  return (
    <header data-testid="fake-header">
      {/* The detail pages' Back (HeaderState.back), as the real header draws it. */}
      {header?.back ? (
        <button type="button" data-testid="header-back" onClick={header.back.onClick}>
          {header.back.label ?? 'Back'}
        </button>
      ) : null}
      {/* Like the real shell header (C16): the title is a paragraph, never a heading; pages own their h1. */}
      <p data-testid="page-title">{header?.title}</p>
      {header?.subtitle ? <p data-testid="page-subtitle">{header.subtitle}</p> : null}
      {header?.actions}
      {/* The page's own search, when it puts one in the header (else the shell shows Search everything). */}
      {header?.search ? <p data-testid="page-search">{header.search.placeholder}</p> : null}
    </header>
  );
}

/** jsdom has no layout: give virtualizers a desktop-sized box. */
export function installDomStubs(): void {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 800 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1200 });
  Element.prototype.scrollTo ??= function scrollTo() {};
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
}

/** Answers media queries about the width as a window that wide (1rem is 16 px in them); undoes itself with what it returns. */
export function atWidth(px: number): () => void {
  const before = window.matchMedia;
  const width = (value: string, unit: string) => Number(value) * (unit === 'rem' ? 16 : 1);
  const answer = (query: string) => {
    const m = /(min-width:|max-width:|width <|width >=)\s*([\d.]+)(px|rem)/.exec(query);
    if (!m) return false;
    const at = width(m[2]!, m[3]!);
    return m[1] === 'max-width:' ? px <= at : m[1] === 'width <' ? px < at : px >= at;
  };
  window.matchMedia = ((query: string) => ({
    matches: answer(query),
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return () => {
    window.matchMedia = before;
  };
}

export function renderAt(path: string, routes: { path: string; element: React.ReactNode }[]) {
  queryClient.clear();
  queryClient.setDefaultOptions({ queries: { retry: false, gcTime: 0 } });
  useShellStore.setState({ header: null, headerOwner: null });
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[path]}>
          <FakeHeader />
          <main id="main" tabIndex={-1}>
            <Routes>
              {routes.map((r) => (
                <Route key={r.path} path={r.path} element={r.element} />
              ))}
            </Routes>
          </main>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

/** Favorites as lines, one entry on each with its own buttons, where it would show tiles and posters. */
export function favoritesAsLines(): void {
  localStorage.setItem('favorites.view', 'list');
}

/** Opens the menu of the line of that title. */
export async function openLineMenu(title: string): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for ${title}` }));
  await screen.findAllByRole('menuitem');
}

/** What the open menu offers, without the keys and values shown beside the words. */
export function menuWords(): string[] {
  return screen.getAllByRole('menuitem').map((item) => {
    const words = item.cloneNode(true) as HTMLElement;
    for (const aside of words.querySelectorAll('[aria-hidden="true"]')) aside.remove();
    return words.textContent ?? '';
  });
}

/** i18n only, for rendering a single component outside a page. */
export function I18nWrap({ children }: { children: React.ReactNode }) {
  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
}
