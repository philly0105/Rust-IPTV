/**
 * The top of a page (PageHead.tsx) as its page sets it in the shell store: the title, the quiet
 * line beside it, its buttons and search field, and the tabs Library's pages share, as Sources and
 * Settings do. On a phone the title, the buttons and the search are in the bar instead (PhoneBar).
 * A page with a picture of its own at the top draws all of it itself.
 */

import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlaybackPosition, RecentEntry } from '@/api/types';

import { fakeResizeObservers, installDomStubs, makeSource, Page, renderRoutes, rpcMock, settings } from './harness';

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
const { useHeaderTitleAnchor, useShell, useShellHeader, useShellStore } = await import('../store');

/** A fake IntersectionObserver that reports what a test tells it to. */
const io = { callback: null as IntersectionObserverCallback | null, observed: [] as Element[], disconnected: 0 };
class FakeObserver {
  constructor(cb: IntersectionObserverCallback) {
    io.callback = cb;
  }
  observe(el: Element) {
    io.observed.push(el);
  }
  unobserve() {}
  disconnect() {
    io.disconnected += 1;
  }
  takeRecords() {
    return [];
  }
}
function report(isIntersecting: boolean, bottom: number) {
  act(() =>
    io.callback?.(
      [{ isIntersecting, boundingClientRect: { bottom } as DOMRect, rootBounds: { height: 900 } as DOMRect } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    ),
  );
}

type Header = Parameters<ReturnType<typeof useShell>['setHeader']>[0];

/** A page with this head, its own h1 and some text to wait for. */
function Headed({ header, children }: { header: Header; children: string }) {
  useShellHeader(header, [header]);
  return (
    <Page>
      <h1 className="sr-only">{header.title}</h1>
      {children}
    </Page>
  );
}

const onBack = vi.fn();
/** A title's page: a picture at the top with its own h1, and Back. */
function DetailPage() {
  const shell = useShell();
  useEffect(() => shell.setHeader({ title: 'The Copper Meridian', section: 'Movies', bare: true, back: { onClick: onBack } }), [shell]);
  const anchor = useHeaderTitleAnchor();
  return <h1 ref={anchor}>The Copper Meridian</h1>;
}

const field = { current: null as HTMLInputElement | null };
const onFocus = vi.fn();
const HEADS: Record<string, Header> = {
  plain: { title: 'Compare streams' },
  full: {
    title: 'My videos',
    subtitle: 'A very long folder name · 30,132 videos',
    subtitleEnd: '30,132 videos',
    actions: <button type="button">Open queue</button>,
    search: { value: '', onChange: () => undefined, placeholder: 'Search videos' },
  },
  guide: {
    title: 'TV guide',
    search: { value: 'news', onChange: () => undefined, placeholder: 'Search guide', label: 'Search the guide', inputRef: field, onFocus, controls: 'guide-results' },
  },
  bare: { title: 'Home', bare: true },
  watch: { title: 'Movies', documentTitle: 'The Copper Meridian' },
};

function routes() {
  const library = ['my-list', 'favorites', 'lists', 'recent', 'downloads', 'my-videos', 'scheduled', 'stats', 'sources', 'settings/playback'];
  return [
    {
      path: '/',
      element: <ShellLayout />,
      children: [
        ...Object.entries(HEADS).map(([path, header]) => ({ path, element: <Headed header={header}>{`${path} page`}</Headed> })),
        ...library.map((path) => ({ path, element: <Headed header={{ title: `the ${path} title` }}>{`${path} page`}</Headed> })),
        { path: 'lists/:id', element: <Headed header={{ title: 'Channel lists' }}>one list</Headed> },
        { path: 'my-videos/:id', element: <Headed header={{ title: 'Late night', back: { onClick: onBack } }}>one video</Headed> },
        { path: 'dashboard', element: <Page>home page</Page> },
        { path: 'detail', element: <DetailPage /> },
        { path: 's/:sourceId/*', element: <Page>source page</Page> },
      ],
    },
  ];
}

let matchMedia: typeof window.matchMedia;
const onPhone = () => {
  window.matchMedia = ((query: string) => ({ ...matchMedia(query), matches: query === '(max-width: 639px)' })) as typeof window.matchMedia;
};

beforeAll(() => {
  installDomStubs();
  matchMedia = window.matchMedia;
});
beforeEach(() => {
  rpcMock.reset();
  const h = rpcMock.handlers;
  h['settings.get'] = () => settings();
  h['settings.update'] = (a) => settings((a as { patch: object }).patch);
  h['sources.list'] = () => [makeSource('s1', { name: 'Night Portal' })];
  h['parental.status'] = () => ({ enabled: false, mode: 'hide', autoAdult: true, unlockMinutes: 15, unlocked: false, failedAttempts: 0 });
  h['recent.list'] = (): RecentEntry[] => [];
  h['positions.continueWatching'] = (): PlaybackPosition[] => [];
  h['favorites.list'] = () => [];
  h['downloads.list'] = () => [];
  h['recordings.list'] = () => [];
  localStorage.clear();
  onBack.mockClear();
  onFocus.mockClear();
  Object.assign(io, { callback: null, observed: [], disconnected: 0 });
  window.matchMedia = matchMedia;
  useShellStore.setState({ paletteOpen: false, helpOpen: false, panelOpen: false, navPeek: false, titleScrolledAway: false, header: null, headerOwner: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the title', () => {
  it("is not a heading (the page has its own h1), and follows its own script in a page of another", async () => {
    renderRoutes(routes(), '/plain');
    const title = await screen.findByTestId('page-title');
    expect(title.textContent).toBe('Compare streams');
    expect(title.tagName).toBe('P');
    expect(title.getAttribute('dir')).toBe('auto');
    // Cut off on a narrow window, it shows whole on hover.
    expect(title.getAttribute('title')).toBe('Compare streams');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    // The head is part of the page and scrolls away with it.
    expect(document.getElementById('main')!.contains(screen.getByTestId('page-head'))).toBe(true);
  });

  it('names the window, unless the page has another name for it', async () => {
    const { router } = renderRoutes(routes(), '/plain');
    await screen.findByText('plain page');
    await waitFor(() => expect(document.title).toBe('Compare streams · Tsrust IPTV'));
    await act(() => router.navigate('/watch'));
    await waitFor(() => expect(document.title).toBe('The Copper Meridian · Tsrust IPTV'));
    expect(screen.getByTestId('page-title').textContent).toBe('Movies');
  });

  it('is left to the page that draws its own top, which still names the window', async () => {
    renderRoutes(routes(), '/bare');
    await screen.findByText('bare page');
    expect(screen.queryByTestId('page-head')).toBeNull();
    expect(screen.queryByTestId('page-title')).toBeNull();
    await waitFor(() => expect(document.title).toBe('Home · Tsrust IPTV'));
  });
});

describe('the line beside it', () => {
  it('keeps the end the page names whole; only the text before it truncates (v-live-15)', async () => {
    renderRoutes(routes(), '/full');
    const sub = await screen.findByTestId('page-subtitle');
    expect(sub.getAttribute('title')).toBe('A very long folder name · 30,132 videos');
    const [head, end] = [...sub.children] as HTMLElement[];
    expect(head!.className).toContain('text-ellipsis');
    // `truncate` sets nowrap, which drops the space at the end: "folder name ·30,132 videos".
    expect(head!.className).not.toContain('truncate');
    expect(head!.textContent).toBe('A very long folder name · ');
    expect(end!.className).toContain('shrink-0');
    expect(end!.textContent).toBe('30,132 videos');
  });
});

describe('its buttons and search', () => {
  it('the buttons shrink and clip sideways only, so the search stays on screen (L2-visual-4)', async () => {
    renderRoutes(routes(), '/full');
    const actions = await screen.findByTestId('header-actions');
    expect(within(actions).getByRole('button', { name: 'Open queue' })).toBeTruthy();
    expect(actions.className).toContain('min-w-0');
    expect(actions.className).not.toContain('shrink-0');
    expect(actions.className).toContain('overflow-x-clip');
    // The head takes a second line before anything in it is lost.
    expect(screen.getByTestId('page-head').className).toContain('flex-wrap');
  });

  it("the page's field says its key, Ctrl F, in caps that fit it", async () => {
    renderRoutes(routes(), '/full');
    const input = await screen.findByRole('searchbox', { name: 'Search videos' });
    expect(input.hasAttribute('data-shell-search')).toBe(true);
    const caps = [...input.parentElement!.querySelectorAll('kbd')];
    expect(caps.map((k) => k.textContent)).toEqual(['Ctrl', 'F']);
    for (const k of caps) expect(k.className.split(' ')).toContain('h-5');
    fireEvent.keyDown(document.body, { key: 'f', code: 'KeyF', ctrlKey: true });
    expect(document.activeElement).toBe(input);
  });

  it('hands a page its field: the ref, focus, a name beyond the placeholder and the results it controls', async () => {
    renderRoutes(routes(), '/guide');
    const input = await screen.findByRole('searchbox', { name: 'Search the guide' });
    expect(input.getAttribute('placeholder')).toBe('Search guide');
    expect(field.current).toBe(input);
    expect(input.getAttribute('aria-controls')).toBe('guide-results');
    fireEvent.focus(input);
    expect(onFocus).toHaveBeenCalledTimes(1);
  });
});

describe('the tabs', () => {
  const tabs = async (name: string) => within(await screen.findByRole('navigation', { name }));
  const marked = async (name: string) => (await tabs(name)).getAllByRole('link').filter((l) => l.getAttribute('aria-current') === 'page').map((l) => l.textContent);

  it("Library's eight pages share one head, each a link of its own, the one on show marked", async () => {
    const { router } = renderRoutes(routes(), '/my-list');
    await screen.findByText('my-list page');
    expect(screen.getByTestId('page-title').textContent).toBe('Library');
    const links = (await tabs('Library')).getAllByRole('link');
    expect(links.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['My List', '/my-list'],
      ['Favorites', '/favorites'],
      ['Channel lists', '/lists'],
      ['Recently watched', '/recent'],
      ['Downloads', '/downloads'],
      ['My videos', '/my-videos'],
      ['Scheduled', '/scheduled'],
      ['Watch stats', '/stats'],
    ]);
    for (const l of links) expect(l.querySelector('svg'), l.textContent!).not.toBeNull();
    expect(await marked('Library')).toEqual(['My List']);
    // The window keeps the page's own title.
    expect(document.title).toBe('the my-list title · Tsrust IPTV');
    fireEvent.click(links[4]!);
    await waitFor(() => expect(router.state.location.pathname).toBe('/downloads'));
    expect(await marked('Library')).toEqual(['Downloads']);
  });

  it('leave the title its whole word in a narrow window: they scroll, it does not truncate', async () => {
    const { router } = renderRoutes(routes(), '/my-list');
    await screen.findByText('my-list page');
    const classes = (id: string) => screen.getByTestId(id).className.split(' ');
    expect(classes('page-title')).toContain('shrink-0');
    expect(classes('page-title')).not.toContain('truncate');
    expect(classes('head-tabs')).toContain('min-w-0');
    // A name on its own can be any length, so it gives way.
    await act(() => router.navigate('/my-videos/7'));
    await screen.findByText('one video');
    expect(classes('page-title')).toEqual(expect.arrayContaining(['min-w-0', 'truncate']));
  });

  it('bring the one on show into view in a narrow window, on arrival and on every change', async () => {
    const layout = fakeResizeObservers();
    try {
      // A row 300 wide over 900 of tabs, each 100 wide.
      let left = 0;
      const rect = (l: number, r: number) => ({ left: l, right: r, top: 0, bottom: 36, width: r - l, height: 36, x: l, y: 0, toJSON: () => ({}) }) as DOMRect;
      const tabsIn = (el: Element) => [...(el.closest('[data-testid="head-tabs"]')?.querySelectorAll('a') ?? [])];
      const isRow = (el: Element) => el.parentElement?.parentElement?.getAttribute('data-testid') === 'head-tabs' && el.querySelector('a') !== null;
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        if (isRow(this)) return rect(0, 300);
        const at = this instanceof HTMLAnchorElement ? tabsIn(this).indexOf(this) : -1;
        return at < 0 ? rect(0, 0) : rect(at * 100 - left, at * 100 + 100 - left);
      });
      vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
        return isRow(this) ? 900 : 0;
      });
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
        return isRow(this) ? 300 : 0;
      });
      vi.spyOn(Element.prototype, 'scrollLeft', 'get').mockImplementation(() => left);
      vi.spyOn(Element.prototype, 'scrollLeft', 'set').mockImplementation((v: number) => void (left = v));
      const { router } = renderRoutes(routes(), '/downloads');
      await screen.findByText('downloads page');
      act(() => layout.layOut());
      // The fifth of eight, whole and 24 px clear of the fade at the end.
      expect(left).toBe(500 - (300 - 24));
      await act(() => router.navigate('/my-list'));
      await screen.findByText('my-list page');
      act(() => layout.layOut());
      expect(left).toBeLessThanOrEqual(0);
    } finally {
      layout.restore();
      vi.restoreAllMocks();
    }
  });

  it("one source's favorites and one of the lists are those tabs too; one of the videos has its own name and a way back", async () => {
    const { router } = renderRoutes(routes(), '/s/s1/favorites');
    act(() => useShellStore.setState({ header: { title: 'Favorites' } }));
    expect(await marked('Library')).toEqual(['Favorites']);
    await act(() => router.navigate('/lists/abc'));
    await screen.findByText('one list');
    expect(await marked('Library')).toEqual(['Channel lists']);
    expect(screen.getByTestId('page-title').textContent).toBe('Library');
    await act(() => router.navigate('/my-videos/7'));
    await screen.findByText('one video');
    expect(screen.queryByRole('navigation', { name: 'Library' })).toBeNull();
    expect(screen.getByTestId('page-title').textContent).toBe('Late night');
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
  });

  it('Sources and Settings share theirs, under any section of Settings, and keep their own titles', async () => {
    const { router } = renderRoutes(routes(), '/settings/playback');
    await screen.findByText('settings/playback page');
    const links = (await tabs('Sources and settings')).getAllByRole('link');
    expect(links.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['Sources', '/sources'],
      ['Settings', '/settings'],
    ]);
    expect(await marked('Sources and settings')).toEqual(['Settings']);
    expect(screen.getByTestId('page-title').textContent).toBe('the settings/playback title');
    await act(() => router.navigate('/sources'));
    expect(await marked('Sources and settings')).toEqual(['Sources']);
    // Led there by Live, with no source yet, the page is that place's first step, not a setting.
    await act(() => router.navigate('/sources?for=live'));
    expect(screen.queryByRole('navigation', { name: 'Sources and settings' })).toBeNull();
  });

  it('mark what runs on their pages', async () => {
    rpcMock.handlers['downloads.list'] = () => [{ id: 1, status: 'downloading', createdAt: '2026-01-01', updatedAt: '2026-01-01', title: 'A' }];
    rpcMock.handlers['recordings.list'] = () => [{ id: 'r1', status: 'recording', start: '2026-01-01T00:00:00Z', end: '2026-01-01T01:00:00Z' }];
    renderRoutes(routes(), '/my-list');
    const nav = await tabs('Library');
    const downloads = await nav.findByRole('link', { name: 'Downloads, 1 downloading' });
    expect(downloads.querySelector('[data-activity-mark="downloads"]')).not.toBeNull();
    const scheduled = await nav.findByRole('link', { name: 'Scheduled, Recording now' });
    expect(scheduled.querySelector('[data-activity-mark="recording"]')).not.toBeNull();
    expect(nav.getByRole('link', { name: 'My videos' }).querySelector('[data-activity-mark]')).toBeNull();
  });
});

describe('on a phone', () => {
  it('the title, the buttons and the search are in the bar, once', async () => {
    onPhone();
    renderRoutes(routes(), '/full');
    await screen.findByText('full page');
    const bar = screen.getByTestId('top-bar');
    expect(screen.getAllByRole('banner')).toEqual([bar]);
    expect(within(bar).getByTestId('page-title').textContent).toBe('My videos');
    expect(within(bar).getByRole('button', { name: 'Open queue' })).toBeTruthy();
    expect(within(bar).getByRole('searchbox', { name: 'Search videos' })).toBeTruthy();
    expect(screen.queryByTestId('page-head')).toBeNull();
    expect(screen.getAllByRole('searchbox')).toHaveLength(1);
  });

  it("a page's field folds to a magnifier until it is used (v-shell-home-10)", async () => {
    onPhone();
    renderRoutes(routes(), '/guide');
    const own = (await screen.findByRole('searchbox', { name: 'Search the guide' })).parentElement!;
    expect(own.className).toContain('w-11');
    expect(own.className).toContain('focus-within:flex-1');
  });

  it("Library's tabs stand over the page, where its thumb can swipe them", async () => {
    onPhone();
    renderRoutes(routes(), '/favorites');
    await screen.findByText('favorites page');
    const tabs = screen.getByRole('navigation', { name: 'Library' });
    expect(document.getElementById('main')!.contains(tabs)).toBe(true);
    expect(within(screen.getByTestId('top-bar')).getByTestId('page-title').textContent).toBe('the favorites title');
  });

  it("a title's page shows Back alone while its own large title is on screen, then Back and the title", async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    onPhone();
    renderRoutes(routes(), '/detail');
    await screen.findByRole('heading', { level: 1, name: 'The Copper Meridian' });
    const bar = screen.getByTestId('top-bar');
    expect(io.observed.map((el) => el.textContent)).toEqual(['The Copper Meridian']);
    // Back goes back in history, so it is named Back, not after the section it may not return to.
    const back = within(bar).getByRole('button', { name: 'Back' });
    expect(back.textContent).toBe('Back');
    expect(screen.queryByTestId('page-title')).toBeNull();
    expect(bar.textContent).not.toContain('Movies');
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(document.title).toBe('The Copper Meridian · Tsrust IPTV');

    // Still below the fold (not scrolled to): nothing changes. Scrolled away above: the title comes in.
    report(false, 1200);
    expect(screen.queryByTestId('page-title')).toBeNull();
    report(false, -20);
    expect(screen.getByTestId('page-title').textContent).toBe('The Copper Meridian');
    expect(screen.getByTestId('page-title').className).toContain('motion-safe:animate-fade-in');
    report(true, 300);
    expect(screen.queryByTestId('page-title')).toBeNull();
  });

  it('leaving a title\'s page resets that, and without IntersectionObserver the bar keeps just Back', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    onPhone();
    const { router } = renderRoutes(routes(), '/detail');
    await screen.findByRole('heading', { level: 1, name: 'The Copper Meridian' });
    report(false, -20);
    expect(useShellStore.getState().titleScrolledAway).toBe(true);
    await act(() => router.navigate('/plain'));
    await screen.findByText('plain page');
    expect(io.disconnected).toBeGreaterThan(0);
    expect(useShellStore.getState().titleScrolledAway).toBe(false);
    expect(screen.queryByTestId('header-back')).toBeNull();
    expect(screen.getByRole('link', { name: 'Tsrust IPTV' })).toBeTruthy();
    cleanup();
    vi.stubGlobal('IntersectionObserver', undefined);
    renderRoutes(routes(), '/detail');
    await screen.findByRole('heading', { level: 1, name: 'The Copper Meridian' });
    expect(screen.getByTestId('header-back')).toBeTruthy();
    expect(screen.queryByTestId('page-title')).toBeNull();
  });
});
