import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import i18next from 'i18next';
import { useRef, type ReactNode } from 'react';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { vi } from 'vitest';
import { create } from 'zustand';

import type { Category, ItemRef, Settings, Source } from '@/api/types';
import { DEFAULT_SETTINGS } from '@/api/types';
import common from '@/i18n/en/common.json';
// The pages borrow words from their neighbours: the bar's Back, a menu's entries, the list button.
import library from '@/i18n/en/library.json';
import lists from '@/i18n/en/lists.json';
import live from '@/i18n/en/live.json';
import mylist from '@/i18n/en/mylist.json';
import parental from '@/i18n/en/parental.json';
import player from '@/i18n/en/player.json';
import shell from '@/i18n/en/shell.json';
import vod from '@/i18n/en/vod.json';
import { PageHead } from '@/shell/PageHead';
import { useOutletScrollMemory } from '@/shell/scrollMemory';

import type { Categories } from '../hooks/useCategories';

export const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  ns: ['vod', 'common', 'library', 'lists', 'live', 'mylist', 'parental', 'player', 'shell'],
  defaultNS: 'vod',
  resources: { en: { vod, common, library, lists, live, mylist, parental, player, shell } },
  interpolation: { escapeValue: false },
});

/** Records rpc calls; tests install handlers per command. */
export function createRpcMock() {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const calls: { cmd: string; args: unknown }[] = [];
  const call = async (cmd: string, args?: unknown) => {
    calls.push({ cmd, args });
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(args);
  };
  return { handlers, calls, call };
}

/** Minimal stand-in for `@/features/player` (C8): a store, a recorder for playItem, and a stage placeholder. */
interface FakePlayer {
  source?: { ref: ItemRef; episodeId?: string };
  mode: 'inline' | 'embedded-mpv' | 'external';
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'error';
  error?: string;
  positionSeconds: number;
  durationSeconds?: number;
  queue: { ref?: ItemRef; episodeId?: string; url: string; resumeSeconds?: number }[];
  /** The picture has the whole window (Full window). */
  isWindowFilled: boolean;
  toggleWindowFill: () => void;
  stop: () => void;
}
export const usePlayerStore = create<FakePlayer>((set) => ({
  source: undefined,
  mode: 'inline',
  status: 'idle',
  positionSeconds: 0,
  queue: [],
  isWindowFilled: false,
  toggleWindowFill: () => set((s) => ({ isWindowFilled: !s.isWindowFilled })),
  stop: () => set({ source: undefined, status: 'idle', queue: [], isWindowFilled: false }),
}));
export const played: unknown[] = [];
export async function playItem(args: { ref: ItemRef; episodeId?: string }): Promise<void> {
  played.push(args);
  const source: FakePlayer['source'] = { ref: args.ref };
  if (args.episodeId) source.episodeId = args.episodeId;
  usePlayerStore.setState({ source, status: 'playing', mode: 'inline', positionSeconds: 0 });
}
export function PlayerStage({ className }: { className?: string }) {
  return <div data-testid="player-stage" className={className} />;
}
export const playerModule = { usePlayerStore, playItem, PlayerStage, playSource: async () => undefined, restorePlayback: async () => undefined };

export function installDomStubs(): void {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  // jsdom has no layout: report a desktop-sized box so virtualizers render a window of rows.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 800 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1200 });
  Element.prototype.scrollTo ??= function scrollTo() {};
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
}

/**
 * A ResizeObserver the test drives (P2-RAILS). The rails and the edge fades read their sizes in its
 * callback, after the browser's layout, and jsdom never lays out: `layOut()` stands in for that
 * layout and delivers each watched element's first callback, as an observer reports a new target
 * once and then only when its size changes.
 * Install before rendering; `restore()` puts the previous global back.
 */
export function fakeResizeObservers(): { layOut: () => void; restore: () => void } {
  const original = globalThis.ResizeObserver;
  // Each target and whether its first callback has gone out.
  type Live = { cb: ResizeObserverCallback; targets: Map<Element, boolean>; observer: ResizeObserver };
  const live = new Set<Live>();
  globalThis.ResizeObserver = class {
    private readonly live: Live;
    constructor(cb: ResizeObserverCallback) {
      this.live = { cb, targets: new Map(), observer: this as unknown as ResizeObserver };
      live.add(this.live);
    }
    observe(el: Element) {
      this.live.targets.set(el, false);
    }
    unobserve(el: Element) {
      this.live.targets.delete(el);
    }
    disconnect() {
      this.live.targets.clear();
      live.delete(this.live);
    }
  } as unknown as typeof ResizeObserver;
  return {
    layOut: () => {
      for (const o of [...live]) {
        const fresh = [...o.targets].filter(([, reported]) => !reported).map(([target]) => target);
        for (const target of fresh) o.targets.set(target, true);
        if (fresh.length > 0) o.cb(fresh.map((target) => ({ target }) as ResizeObserverEntry), o.observer);
      }
    },
    restore: () => {
      globalThis.ResizeObserver = original;
    },
  };
}

/**
 * Sets whether React treats this as a test's act() environment. Off, updates schedule as in the
 * app, so a test can tell a change flushed in an observer's callback from one rendered later.
 */
export function actEnvironment(on: boolean): void {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = on;
}

/** Spies on the layout reads a commit could force: scroll and client boxes, offsets and rects. */
export function spyLayoutReads(): { count: () => number } {
  const props = ['clientWidth', 'clientHeight', 'scrollWidth', 'scrollHeight', 'scrollLeft', 'scrollTop'] as const;
  const getters = [
    ...props.map((p) => vi.spyOn(Element.prototype, p, 'get')),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get'),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get'),
  ];
  const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect');
  return { count: () => getters.reduce((n, s) => n + s.mock.calls.length, 0) + rects.mock.calls.length };
}

/** Gives a sideways scroller the box the browser would report after layout. */
export function layOutBox(el: Element, box: { clientWidth: number; scrollWidth: number; scrollLeft?: number }): void {
  for (const [k, v] of Object.entries({ scrollLeft: 0, ...box })) Object.defineProperty(el, k, { configurable: true, value: v });
}

/**
 * Focuses `el` the way Tab does. VirtualGrid starts its cursor on the first title only for
 * keyboard focus (`:focus-visible`), which jsdom guesses from what came before it: pinned here.
 */
export function keyboardFocus(el: HTMLElement): void {
  const real = el.matches.bind(el);
  vi.spyOn(el, 'matches').mockImplementation((selector: string) => (selector === ':focus-visible' ? document.activeElement === el : real(selector)));
  act(() => el.focus());
}

export let currentLocation = '';
function LocationProbe() {
  const loc = useLocation();
  currentLocation = `${loc.pathname}${loc.search}`;
  return null;
}

/** What the shell puts round a page: its one scroller, which Back brings to its place, and the head with the page's title and field. */
function Outlet({ children }: { children: ReactNode }) {
  const main = useRef<HTMLElement>(null);
  useOutletScrollMemory(() => main.current);
  return (
    <main ref={main} id="main" tabIndex={-1} data-shell-outlet="">
      <PageHead phone={false} />
      {children}
    </main>
  );
}

/** The scroller a page scrolls with. */
export const pageScroller = (): HTMLElement => document.getElementById('main')!;

/** Scrolls the page. jsdom lays nothing out, so the scroller is first given the height to scroll in, which Back waits for. */
export function scrollPageTo(top: number): void {
  const main = pageScroller();
  Object.defineProperty(main, 'scrollHeight', { configurable: true, value: 100_000 });
  main.scrollTop = top;
  fireEvent.scroll(main);
}

/**
 * Renders `routes` at `path`, as the shell shows a page. `gcTime` 0 drops a query once no page reads
 * it, so Back fetches again; a test about what the app's cache keeps across a round trip passes a
 * longer one. A test about what an action asks for anew passes the app's own `client`.
 */
export function renderAt(
  path: string,
  routes: { path: string; element: ReactNode }[],
  { gcTime = 0, client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime } } }) }: { gcTime?: number; client?: QueryClient } = {},
) {
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[path]}>
          <LocationProbe />
          <Outlet>
            <Routes>
              {routes.map((r) => (
                <Route key={r.path} path={r.path} element={r.element} />
              ))}
              <Route path="*" element={<div data-testid="elsewhere" />} />
            </Routes>
          </Outlet>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

export const settings = (patch: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...patch });

export function makeSource(id: string, kind: Source['kind'], name: string): Source {
  return {
    id,
    kind,
    name,
    position: 0,
    autoRefresh: false,
    createdAt: '2026-10-01T00:00:00Z',
    channelCount: 10,
    movieCount: 5000,
    seriesCount: 40,
  } as Source;
}

/** What a page knows about its categories (useCategories), for the parts of it that are rendered alone. */
export function categoriesOf(list: readonly Category[] | undefined, patch: Partial<Categories> = {}): Categories {
  const shown = list?.filter((c) => !c.hidden);
  return {
    query: { isPending: list === undefined, isError: false, error: null, refetch: async () => undefined } as unknown as Categories['query'],
    shown,
    hiddenCount: (list?.length ?? 0) - (shown?.length ?? 0),
    titles: shown?.reduce((n, c) => n + c.itemCount, 0),
    regions: [],
    region: null,
    pickRegion: () => undefined,
    picked: shown,
    ...patch,
  };
}

/** Opens the "…" menu of a title's page (favorite, watched, download, other sources, the lock) and returns it. */
export async function openHeroMenu(): Promise<HTMLElement> {
  fireEvent.click(await within(await screen.findByTestId('vod-hero-actions')).findByRole('button', { name: /^More actions/ }));
  return screen.findByRole('menu');
}

/** Presses an entry of that menu. */
export async function pickHeroAction(name: string | RegExp): Promise<void> {
  fireEvent.click(within(await openHeroMenu()).getByRole('menuitem', { name }));
}

/** Opens the "…" menu beside the categories (search, Hide watched, Manage categories) and returns it. */
export async function openToolsMenu(): Promise<HTMLElement> {
  fireEvent.click(within(await screen.findByTestId('vod-tools')).getByRole('button', { name: /^More actions/ }));
  return screen.findByRole('menu');
}

/** Presses an entry of that menu. Its name goes on with the keys that do the same. */
export async function pickTool(name: string): Promise<void> {
  fireEvent.click(within(await openToolsMenu()).getByRole('menuitem', { name: new RegExp(`^${name}`) }));
}

/** Opens an episode's menu from its own button and returns it. `episode` is its code, and its title where the code is not enough: "S01E02". */
export async function openEpisodeMenu(episode: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^More actions for ${episode}`) }));
  return screen.findByRole('menu');
}

/** Opens the list of all categories, from the button beside the chips, and returns its dialog. */
export async function openCategoryList(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByTestId('vod-category-picker'));
  return screen.findByTestId('vod-category-list');
}

/** A category's link in that list, which it opens if need be. The chips link the first categories too, so a name alone matches two links. */
export async function findListLink(name: RegExp): Promise<HTMLElement> {
  const list = screen.queryByTestId('vod-category-list') ?? (await openCategoryList());
  return within(list).findByRole('link', { name });
}

/** A test wrapper with a fresh query client, for components rendered alone that read a query (a rail reads the cover size). */
export function QueryWrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
