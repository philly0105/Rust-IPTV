import type { APIRequestContext, Locator, Page } from '@playwright/test';

import type { ItemRef, Page as RpcPage, ServiceGroup, ServiceId, ServiceTitle, Settings, StreamingSettings } from '../src/api/types';
import { SERVICE_IDS, SERVICE_NAMES, serviceGroupKey } from '../src/api/types';
import { ensureServiceSources, resetApp, rpc } from './helpers/api';
import { SERVICE_FACTS, STREAMER_LOOK_ALIKES } from './helpers/env';
import { expect, test } from './helpers/fixtures';
import { expectNoHorizontalScroll } from './helpers/layout';
import { expectPlaying, mediaState } from './helpers/media';
import { blurFocus, escapeRe, fullWindow, playerStrip } from './helpers/ui';

// The Streaming page walked the way a person uses it, against the mock's two streaming accounts:
// the place in the top bar, the tab strip, the takeover, Home and its rows, the sections, a title page
// and its player, the way out, a reload, the language menu and the groups sheet, Settings > Streaming,
// the palette and the keys, a tab that loses its groups, and the phone layout. Also what the first
// review round changed on purpose: the banner's looping carousel, slide names and Episodes button,
// Continue watching and My List first in every look, the way back from the strip to its tab, a
// title under a tab that does not hold it, rows that hold one Tab stop before they load, and the
// page with every tab hidden.

const DEFAULT_STREAMING: StreamingSettings = {
  enabled: true,
  hidden: [],
  order: [],
  ident: true,
  heroMotion: true,
  trailerBanners: false,
  excludedGroups: [],
};

const IDENT_KEY = 'tsrust.streaming.ident';
const MOD = 'ControlOrMeta';
const PHONE = { width: 390, height: 844 };

/** Titles a tab holds in every language with both accounts (English only is off by default). */
function titles(id: ServiceId): number {
  const f = SERVICE_FACTS[id];
  return f.movies.all + f.series.all;
}

/** The tab strip's order: most titles first, ties in the services' own order. */
const TAB_ORDER: ServiceId[] = SERVICE_IDS.filter((id) => titles(id) > 0).sort((a, b) => titles(b) - titles(a) || SERVICE_IDS.indexOf(a) - SERVICE_IDS.indexOf(b));

/** "160 titles", as the row headers and grids write a count. */
function countText(n: number): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'title' : 'titles'}`;
}

/** Marks every entrance as played this session, so a test about something else never waits on one. */
async function skipEntrances(page: Page): Promise<void> {
  await page.addInitScript(
    ([key, value]) => {
      try {
        sessionStorage.setItem(key, value);
      } catch {
        // A page without storage plays the entrance; the test then waits it out.
      }
    },
    [IDENT_KEY, JSON.stringify(SERVICE_IDS)] as const,
  );
}

/** Records every entrance layer that ever attaches, so a test can say none did. */
async function watchEntrances(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __entrances: string[] }).__entrances = seen;
    new MutationObserver(() => {
      for (const el of document.querySelectorAll('[data-streaming-ident]')) {
        const id = el.getAttribute('data-streaming-ident') ?? '';
        if (!seen.includes(id)) seen.push(id);
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

function entrancesSeen(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __entrances?: string[] }).__entrances ?? []);
}

/** The top bar's row of places, on every page of the app's own. */
function places(page: Page): Locator {
  return page.getByTestId('top-nav');
}

function streamingPlace(page: Page): Locator {
  return places(page).getByRole('link', { name: 'Streaming', exact: true });
}

function strip(page: Page): Locator {
  return page.getByRole('tablist', { name: 'Streaming services' });
}

/** The service ids on the tab strip, in order. */
function stripOrder(page: Page): Promise<string[]> {
  return strip(page)
    .locator('[data-service-tab]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-service-tab') ?? ''));
}

function row(page: Page, id: string): Locator {
  return page.locator(`[data-svc="row"][data-row="${id}"]`);
}

function rowCards(page: Page, id: string): Locator {
  return row(page, id).locator('[data-svc="card"] a[href]');
}

function hero(page: Page): Locator {
  return page.locator('[data-svc="hero"]:not([data-skeleton])');
}

function topBar(page: Page): Locator {
  return page.locator('[data-svc="top-bar"]');
}

/** The banner's slide on show: in a carousel, the real card, never one of its inert copies. */
function activeSlide(page: Page): Locator {
  return hero(page).locator('[data-svc="hero-slide"][data-state="active"]:not([data-clone])');
}

/** The banner's spoken place, "2 of 6", from the group that holds the slide on show. */
function slidePosition(page: Page): Locator {
  return hero(page).locator('[data-svc="hero-frame"][role="group"]');
}

/** Waits until the tab of `id` has taken over: its look on the document, its own chrome on show. */
async function expectTakeover(page: Page, id: ServiceId): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('data-service', id);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByTestId('shell')).toHaveAttribute('data-takeover', id);
  await expect(page.locator(`[data-service-chrome="${id}"]`)).toBeVisible();
  await expect(strip(page).getByRole('tab', { name: SERVICE_NAMES[id], selected: true })).toBeVisible();
}

/** Home of a tab with its banner and its first row of titles drawn. */
async function expectHomeReady(page: Page, id: ServiceId): Promise<void> {
  await expectTakeover(page, id);
  await expect(hero(page)).toBeVisible();
  await expect(rowCards(page, 'new').first()).toBeVisible();
  // A press while an entrance is up only ends it, so the next click must wait for it to go.
  await expect(page.locator('[data-streaming-ident]')).toHaveCount(0);
}

async function patchStreaming(request: APIRequestContext, patch: Partial<StreamingSettings>): Promise<void> {
  const current = await rpc<Settings>(request, 'settings.get');
  await rpc<Settings>(request, 'settings.update', { patch: { streaming: { ...current.streaming, ...patch } } });
}

test.describe.serial('Streaming page', () => {
  test.beforeAll(async ({ request }) => {
    test.setTimeout(240_000);
    await resetApp(request);
    await ensureServiceSources(request);
  });

  test.afterEach(async ({ request }) => {
    // Each test leaves the shared settings as it found them, whatever it changed and wherever it stopped.
    await rpc<Settings>(request, 'settings.update', { patch: { streaming: DEFAULT_STREAMING, englishOnly: false } });
  });

  test('the core finds every service the mock names and no look-alike', async ({ request }) => {
    const list = await rpc<{ id: ServiceId; movies: number; series: number; liveChannels: number; groups: number }[]>(request, 'services.list');
    expect(list.map((s) => s.id)).toEqual(TAB_ORDER);
    for (const s of list) {
      const f = SERVICE_FACTS[s.id];
      expect({ id: s.id, movies: s.movies, series: s.series, live: s.liveChannels, groups: s.groups }).toEqual({
        id: s.id,
        movies: f.movies.all,
        series: f.series.all,
        live: f.liveChannels,
        groups: f.groups,
      });
    }
    const names = new Set<string>();
    for (const id of SERVICE_IDS) {
      for (const g of await rpc<ServiceGroup[]>(request, 'services.groups', { service: id })) names.add(g.name);
    }
    for (const lookAlike of STREAMER_LOOK_ALIKES) expect(names.has(lookAlike), `${lookAlike} feeds no tab`).toBe(false);
  });

  test('its place in the top bar opens the first tab, which takes over the window', async ({ page }) => {
    await skipEntrances(page);
    await page.goto('/dashboard');
    await expect(streamingPlace(page)).toBeVisible();
    await streamingPlace(page).click();

    await expect(page).toHaveURL(/\/streaming\/netflix$/);
    await expectTakeover(page, 'netflix');
    // The app's top bar is gone; the service's own stands in.
    await expect(places(page)).toHaveCount(0);
    await expect(page.getByTestId('top-bar')).toHaveCount(0);
    await expect(topBar(page)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Netflix' }).first()).toBeVisible();

    // One tab per service the mock feeds, most titles first.
    await expect(strip(page).getByRole('tab')).toHaveCount(TAB_ORDER.length);
    expect(await stripOrder(page)).toEqual(TAB_ORDER);

    // Another tab brings its own look.
    await strip(page).getByRole('tab', { name: 'Disney+' }).click();
    await expect(page).toHaveURL(/\/streaming\/disney-plus$/);
    await expectHomeReady(page, 'disney-plus');
    await expect(page).toHaveTitle(/Disney\+/);
  });

  test('the entrance plays once a session and any key skips it', async ({ page }) => {
    await watchEntrances(page);
    await page.goto('/dashboard');
    await expect(streamingPlace(page)).toBeVisible();
    await page.goto('/streaming/hbo-max');
    const layer = page.locator('[data-streaming-ident="hbo-max"]');
    await expect(layer).toHaveAttribute('data-stage', 'playing');
    const pressed = Date.now();
    await page.keyboard.press('Shift');
    await expect(layer).toHaveCount(0);
    // Gone well before the host's own 1.2 s limit, so the key ended it.
    expect(Date.now() - pressed).toBeLessThan(900);
    // The press was spent on the entrance: the tab is still open.
    await expectHomeReady(page, 'hbo-max');
    await expect.poll(() => page.evaluate((key) => sessionStorage.getItem(key) ?? '', IDENT_KEY)).toContain('hbo-max');

    // Once a session: a reload and a second visit show no entrance.
    await page.reload();
    await expectHomeReady(page, 'hbo-max');
    await page.evaluate(() => ((window as unknown as { __entrances: string[] }).__entrances.length = 0));
    await strip(page).getByRole('tab', { name: 'Netflix' }).click();
    await expectHomeReady(page, 'netflix');
    await strip(page).getByRole('tab', { name: 'HBO Max' }).click();
    await expectHomeReady(page, 'hbo-max');
    expect(await entrancesSeen(page)).not.toContain('hbo-max');
  });

  test("Home shows the banner and the rows the mock's counts promise", async ({ page }) => {
    await skipEntrances(page);
    await page.goto('/streaming/netflix');
    await expectHomeReady(page, 'netflix');

    await expect(hero(page).locator('[data-svc="hero-title"]').first()).not.toBeEmpty();
    await expect(hero(page).locator('[data-svc="hero-actions"] [data-svc="action"][data-variant="primary"]').first()).toBeVisible();

    const f = SERVICE_FACTS.netflix;
    await expect(row(page, 'new').locator('[data-svc="row-title"]')).toHaveText('New on Netflix');
    await expect(row(page, 'new').locator('[data-svc="row-count"]')).toHaveText(countText(titles('netflix')));
    await expect(row(page, 'new-series').locator('[data-svc="row-count"]')).toHaveText(countText(f.series.all));
    await expect(row(page, 'new-movies').locator('[data-svc="row-count"]')).toHaveText(countText(f.movies.all));
    await expect(row(page, 'top')).toBeAttached();
    await expect(row(page, 'facet-kids')).toBeAttached();
    expect(await rowCards(page, 'new').count()).toBeGreaterThanOrEqual(6);

    // Disney+ turns its brand groups into tiles.
    await strip(page).getByRole('tab', { name: 'Disney+' }).click();
    await expectHomeReady(page, 'disney-plus');
    const brands = row(page, 'brands');
    await brands.scrollIntoViewIfNeeded();
    await expect(brands.getByRole('link', { name: /^Marvel/ })).toBeVisible();
  });

  test('the banner names its slides from 1, its Episodes button by the title, and Disney+ loops its cards', async ({ page }) => {
    await skipEntrances(page);
    // The Series page's banner features series only, so its first slide offers Episodes.
    await page.goto('/streaming/netflix/series');
    await expectHomeReady(page, 'netflix');
    await hero(page).locator('[data-control="pause"]').click();
    const slides = await hero(page).locator('[data-svc="hero-slide"]:not([data-clone])').count();
    expect(slides).toBeGreaterThan(1);
    await expect(slidePosition(page)).toHaveAttribute('aria-label', `1 of ${slides}`);
    const title = (await activeSlide(page).locator('[data-svc="hero-title"]').getAttribute('aria-label')) ?? '';
    expect(title.length).toBeGreaterThan(1);
    const episodes = activeSlide(page).locator('[data-svc="hero-actions"] [data-svc="action"][data-variant="primary"]');
    await expect(episodes).toHaveText('Episodes');
    await expect(episodes).toHaveAccessibleName(`Episodes: ${title}`);
    // Back from the first slide is the last, named as such.
    await hero(page).locator('[data-control="previous"]').click();
    await expect(slidePosition(page)).toHaveAttribute('aria-label', `${slides} of ${slides}`);

    // Disney+: a carousel with inert copies of its cards on both sides, so a neighbour peeks in at
    // either edge, and a turn back from the first card lands on the last real one.
    await page.goto('/streaming/disney-plus');
    await expectHomeReady(page, 'disney-plus');
    await hero(page).locator('[data-control="pause"]').click();
    const track = hero(page).locator('[data-svc="hero-track"]');
    const real = track.locator('[data-svc="hero-slide"]:not([data-clone])');
    const cards = await real.count();
    expect(cards).toBeGreaterThan(2);
    for (const side of ['start', 'end']) {
      const copies = track.locator(`[data-svc="hero-slide"][data-clone="${side}"]`);
      await expect(copies).toHaveCount(2);
      for (const copy of await copies.all()) {
        await expect(copy).toHaveAttribute('inert');
        await expect(copy).toHaveAttribute('aria-hidden', 'true');
        await expect(copy.locator('[id]')).toHaveCount(0);
      }
    }
    const neighbours = () =>
      track.evaluate((el) => {
        const active = el.querySelector('[data-state="active"]:not([data-clone])')!.getBoundingClientRect();
        const others = [...el.children].filter((c) => c.getAttribute('data-state') !== 'active' || c.hasAttribute('data-clone')).map((c) => c.getBoundingClientRect());
        return {
          before: others.some((r) => r.right <= active.left + 1 && r.right > 0),
          after: others.some((r) => r.left >= active.right - 1 && r.left < window.innerWidth),
        };
      });
    await expect(slidePosition(page)).toHaveAttribute('aria-label', `1 of ${cards}`);
    await expect.poll(neighbours).toEqual({ before: true, after: true });
    const lastTitle = await real.nth(cards - 1).locator('[data-svc="hero-title"]').first().textContent();
    await hero(page).locator('[data-control="previous"]').click();
    await expect(slidePosition(page)).toHaveAttribute('aria-label', `${cards} of ${cards}`);
    await expect(activeSlide(page)).toHaveCount(1);
    await expect(activeSlide(page).locator('[data-svc="hero-title"]')).toHaveAttribute('aria-label', (lastTitle ?? '').trim());
    await expect.poll(neighbours).toEqual({ before: true, after: true });
    // And forward from the last lands on the first again.
    await hero(page).locator('[data-control="next"]').click();
    await expect(slidePosition(page)).toHaveAttribute('aria-label', `1 of ${cards}`);
    await expect.poll(neighbours).toEqual({ before: true, after: true });
  });

  test('Continue watching and My List come first on Home in every look', async ({ page, request }) => {
    test.setTimeout(240_000);
    await skipEntrances(page);
    // One title of each tab half watched and saved.
    const saved: ItemRef[] = [];
    try {
      for (const id of TAB_ORDER) {
        const first = await rpc<RpcPage<ServiceTitle>>(request, 'services.titles', { service: id, sort: 'name', limit: 1 });
        const item = first.items[0]?.item;
        expect(item, `${id} has a title`).toBeTruthy();
        const ref = item!.ref;
        const snapshot = { title: item!.titleBase ?? item!.title, contentType: ref.contentType };
        saved.push(ref);
        await rpc(request, 'positions.set', { ref, positionSeconds: 600, durationSeconds: 3000, snapshot });
        const { inList } = await rpc<{ inList: boolean }>(request, 'watchlist.toggle', { ref, snapshot });
        expect(inList).toBe(true);
      }
      // A look's own order may place them (Netflix, Disney+); every other look puts them first.
      const lead: Partial<Record<ServiceId, string[]>> = {
        netflix: ['continue', 'new', 'top', 'my-list'],
        'disney-plus': ['brands', 'continue', 'my-list'],
      };
      const wrong: string[] = [];
      for (const id of TAB_ORDER) {
        await page.goto(`/streaming/${id}`);
        await expectHomeReady(page, id);
        await expect(row(page, 'continue')).toBeAttached();
        await expect(row(page, 'my-list')).toBeAttached();
        const want = lead[id] ?? ['continue', 'my-list'];
        const order = await page.locator('[data-svc="row"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-row') ?? ''));
        if (order.slice(0, want.length).join() !== want.join()) wrong.push(`${id}: ${order.slice(0, want.length + 1).join(' | ')}`);
      }
      expect(wrong).toEqual([]);
    } finally {
      for (const ref of saved) {
        await rpc(request, 'positions.remove', { ref });
        await rpc(request, 'watchlist.remove', { ref });
      }
    }
  });

  test("a press on the strip reopens the tab the title started in; another tab's address leads to the app's page", async ({ page }) => {
    await skipEntrances(page);
    await page.goto('/streaming/netflix/movies');
    await expectHomeReady(page, 'netflix');
    await rowCards(page, 'new').first().click();
    await expect(page).toHaveURL(/\/streaming\/netflix\/movie\/[^/]+\/[^/]+$/);
    const titlePath = new URL(page.url()).pathname;
    const [, , , , source, item] = titlePath.split('/');
    await expect(page.getByTestId('vod-movie-detail')).toBeVisible();
    await page.locator('[data-testid="vod-hero-actions"] [data-svc="action"][data-variant="primary"]').first().click();
    await expect(fullWindow(page)).toBeVisible();
    await expectPlaying(page, { advance: 1 });

    // Out of the full window it goes on in the strip, here and in every other tab.
    await page.keyboard.press('Escape');
    await expect(fullWindow(page)).toBeHidden();
    await expect(playerStrip(page)).toBeVisible();
    await strip(page).getByRole('tab', { name: 'Disney+' }).click();
    await expectHomeReady(page, 'disney-plus');
    await expect(playerStrip(page)).toBeVisible();
    await expectPlaying(page);
    // A press on the strip leads to the title's page, in the tab it was started in.
    await playerStrip(page).getByRole('button', { name: 'Expand player' }).click();
    await expect(page).toHaveURL(new RegExp(`${escapeRe(titlePath)}$`));
    await expectTakeover(page, 'netflix');
    await expect(page.getByTestId('vod-movie-detail')).toBeVisible();
    await expectPlaying(page);
    await playerStrip(page).getByRole('button', { name: 'Close' }).click();
    await expect(playerStrip(page)).toBeHidden();
    await expect.poll(async () => (await mediaState(page))?.paused ?? true).toBe(true);

    // The same title under a tab that does not hold it is the app's own page, in the app's look.
    await page.goto(titlePath.replace('/streaming/netflix/', '/streaming/hbo-max/'));
    await expect(page).toHaveURL(new RegExp(`/s/${escapeRe(source ?? '')}/movie/${escapeRe(item ?? '')}$`));
    await expect(page.getByTestId('vod-movie-detail')).toBeVisible();
    await expect(page.getByTestId('shell')).not.toHaveAttribute('data-takeover', /.+/);
    await expect(page.locator('html')).not.toHaveAttribute('data-service', /.+/);
  });

  test('a row that has not loaded holds one Tab stop and hands focus to its cards', async ({ page }) => {
    await skipEntrances(page);
    await page.goto('/streaming/netflix');
    await expectHomeReady(page, 'netflix');
    const pending = page.locator('[data-svc-nav][data-pending]');
    await expect.poll(() => pending.count(), { message: 'rows below the fold wait to load' }).toBeGreaterThan(0);
    const stops = await pending.evaluateAll((tracks) =>
      tracks.map((t) => ({
        row: t.closest('[data-svc="row"]')?.getAttribute('data-row') ?? '',
        stops: [...t.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')].filter((el) => el.tabIndex >= 0 && !el.closest('[inert]') && !(el as HTMLButtonElement).disabled).length,
      })),
    );
    expect(stops.filter((s) => s.stops !== 1), 'Tab stops in each row not drawn yet').toEqual([]);

    // The stand-in draws its row and gives focus to the row's first card.
    const target = stops[0]!.row;
    const standIn = row(page, target).locator('[data-svc="row-pending"]');
    await expect(standIn).toHaveAttribute('role', 'group');
    await expect(standIn).toHaveAttribute('aria-busy', 'true');
    await standIn.focus();
    await expect
      .poll(() => page.evaluate(() => {
        const el = document.activeElement;
        return el?.closest('[data-svc="card"]') ? (el.closest('[data-svc="row"]')?.getAttribute('data-row') ?? '') : null;
      }))
      .toBe(target);
    await expect(row(page, target).locator('[data-svc-nav][data-pending]')).toHaveCount(0);
  });

  test('with every tab hidden the Streaming page says so and leads to Settings', async ({ page, request }) => {
    await skipEntrances(page);
    await patchStreaming(request, { hidden: [...TAB_ORDER] });
    await page.goto('/streaming');
    await expect(page.getByText('Every streaming tab is hidden')).toBeVisible();
    await expect(page.getByTestId('shell')).not.toHaveAttribute('data-takeover', /.+/);
    await expect(page.getByText('No streaming services in your playlists yet')).toHaveCount(0);
    await page.getByRole('link', { name: 'Open Streaming settings' }).click();
    await expect(page).toHaveURL(/\/settings\/streaming$/);
    await expect(page.getByTestId('settings-streaming')).toBeVisible();
  });

  test("a row's See all lists every title and keeps its sort in the address", async ({ page, request }) => {
    await skipEntrances(page);
    await page.goto('/streaming/netflix');
    await expectHomeReady(page, 'netflix');
    await row(page, 'new').locator('[data-svc="row-see-all"]').click();

    await expect(page).toHaveURL(/\/streaming\/netflix\/browse\/new$/);
    const grid = page.getByTestId('streaming-see-all');
    const cards = page.getByTestId('streaming-see-all-grid').getByRole('option');
    await expect(grid.getByRole('heading', { level: 1, name: 'New on Netflix' })).toBeVisible();
    await expect(page.getByTestId('streaming-grid-count')).toHaveText(countText(titles('netflix')));
    await expect(cards.first()).toBeVisible();

    await grid.getByRole('combobox', { name: 'Sort by' }).selectOption('name');
    await expect(page).toHaveURL(/\/streaming\/netflix\/browse\/new\?sort=name$/);
    const byName = await rpc<RpcPage<ServiceTitle>>(request, 'services.titles', { service: 'netflix', sort: 'name', limit: 3 });
    const first = byName.items.map((t) => t.item.titleBase ?? t.item.title);
    for (const [i, title] of first.entries()) {
      await expect(cards.nth(i)).toHaveAccessibleName(new RegExp(`^${escapeRe(title)}(,|$)`));
    }

    // The sort survives a reload; Escape goes back to Home inside the tab.
    await page.reload();
    await expect(grid.getByRole('combobox', { name: 'Sort by' })).toHaveValue('name');
    await expect(cards.first()).toHaveAccessibleName(new RegExp(`^${escapeRe(first[0] ?? '')}(,|$)`));
    await blurFocus(page);
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/streaming\/netflix$/);
    await expectTakeover(page, 'netflix');
  });

  test('Series, Movies, My List and Search stay inside the tab', async ({ page, request }) => {
    await skipEntrances(page);
    await page.goto('/streaming/netflix');
    await expectHomeReady(page, 'netflix');
    const nav = page.locator('[data-svc="nav"]');
    const f = SERVICE_FACTS.netflix;

    await nav.getByRole('link', { name: 'Series' }).click();
    await expect(page).toHaveURL(/\/streaming\/netflix\/series$/);
    await expect(nav.getByRole('link', { name: 'Series' })).toHaveAttribute('aria-current', 'page');
    await expect(row(page, 'new').locator('[data-svc="row-count"]')).toHaveText(countText(f.series.all));
    await expect(page).toHaveTitle(/Series · Netflix/);

    await nav.getByRole('link', { name: 'Movies' }).click();
    await expect(page).toHaveURL(/\/streaming\/netflix\/movies$/);
    await expect(row(page, 'new').locator('[data-svc="row-count"]')).toHaveText(countText(f.movies.all));

    await nav.getByRole('link', { name: 'My List' }).click();
    await expect(page).toHaveURL(/\/streaming\/netflix\/my-list$/);
    await expect(page.getByText('Nothing saved from Netflix yet')).toBeVisible();

    // A tab switch keeps the section.
    await strip(page).getByRole('tab', { name: 'Prime Video' }).click();
    await expect(page).toHaveURL(/\/streaming\/prime-video\/my-list$/);
    await expectTakeover(page, 'prime-video');
    await page.goto('/streaming/netflix');
    await expectHomeReady(page, 'netflix');

    // Search: typing from Home opens the search page and keeps the words in the address.
    const pick = await rpc<RpcPage<ServiceTitle>>(request, 'services.titles', { service: 'netflix', kind: 'movie', sort: 'name', limit: 1 });
    const wanted = pick.items[0]?.item.titleBase ?? pick.items[0]?.item.title ?? '';
    expect(wanted.length).toBeGreaterThan(1);
    const field = page.getByRole('searchbox', { name: 'Search Netflix' });
    await expect(field).toHaveAttribute('placeholder', 'Search titles');
    await field.fill(wanted);
    await expect(page).toHaveURL(new RegExp(`/streaming/netflix/search\\?q=${escapeRe(encodeURIComponent(wanted))}$`));
    const results = page.getByTestId('streaming-search-grid');
    await expect(results.getByRole('option', { name: new RegExp(`^${escapeRe(wanted)}(,|$)`) }).first()).toBeVisible();
    await expectTakeover(page, 'netflix');

    // Escape empties the field, then leaves it, then goes back to the page search started from.
    await field.focus();
    await page.keyboard.press('Escape');
    await expect(field).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(field).not.toBeFocused();
    await expect(page).toHaveURL(/\/streaming\/netflix\/search$/);
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/streaming\/netflix$/);
  });

  test('a title page stays in the tab, plays, and Escape walks back to where the person came from', async ({ page }) => {
    await skipEntrances(page);
    await page.goto('/sources');
    await expect(streamingPlace(page)).toBeVisible();
    await streamingPlace(page).click();
    await expectHomeReady(page, 'netflix');
    await page.locator('[data-svc="nav"]').getByRole('link', { name: 'Movies' }).click();
    await expect(page).toHaveURL(/\/streaming\/netflix\/movies$/);
    await expect(rowCards(page, 'new').first()).toBeVisible();
    await rowCards(page, 'new').first().click();

    await expect(page).toHaveURL(/\/streaming\/netflix\/movie\/[^/]+\/[^/]+$/);
    const detail = page.getByTestId('vod-movie-detail');
    await expect(detail).toBeVisible();
    await expectTakeover(page, 'netflix');
    await expect(detail.getByRole('heading', { level: 1 })).toBeVisible();

    // The detail page's Play wears the tab's action hooks, so the look draws it like its banner's.
    const play = page.locator('[data-testid="vod-hero-actions"] [data-svc="action"][data-variant="primary"]').first();
    // Resume when an earlier test has started this film.
    await expect(play).toHaveAccessibleName(/^(Play|Resume)\b/);
    await expect(page.getByTestId('vod-hero-actions')).toHaveAttribute('data-svc', 'title-actions');
    await expect(page.locator('[data-testid="vod-hero-actions"] [data-svc="action"][data-variant="secondary"]').first()).toBeVisible();

    await play.click();
    await expect(fullWindow(page)).toBeVisible();
    await expectPlaying(page, { advance: 1 });

    // Escape shows the title's page again, the film going on in the strip under it, then goes back to
    // Movies, then leaves the tab for Sources, where it still plays.
    await page.keyboard.press('Escape');
    await expect(fullWindow(page)).toBeHidden();
    await expect(playerStrip(page)).toBeVisible();
    await expectTakeover(page, 'netflix');
    await expectPlaying(page);
    await expect(page).toHaveURL(/\/streaming\/netflix\/movie\//);
    await blurFocus(page);
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/streaming\/netflix\/movies$/);
    // The key is Movies' own once the title's page has gone.
    await expect(detail).toBeHidden();
    await expect(rowCards(page, 'new').first()).toBeVisible();
    await blurFocus(page);
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/sources$/);
    await expect(page.getByTestId('shell')).not.toHaveAttribute('data-takeover', /.+/);
    await expect(page.locator('html')).not.toHaveAttribute('data-service', /.+/);
    await expect(places(page)).toBeVisible();
    await expect(playerStrip(page)).toBeVisible();
    await expectPlaying(page);
    await playerStrip(page).getByRole('button', { name: 'Close' }).click();
    await expect(playerStrip(page)).toBeHidden();
  });

  test('the exit button leaves for the page the person came from', async ({ page }) => {
    await skipEntrances(page);
    await page.goto('/settings');
    await expect(streamingPlace(page)).toBeVisible();
    await streamingPlace(page).click();
    await expectHomeReady(page, 'netflix');
    await topBar(page).getByRole('button', { name: 'Exit' }).click();
    await expect(page).toHaveURL(/\/settings/);
    await expect(places(page)).toBeVisible();
  });

  test('a reload brings back the tab, the page, the language and the scroll position', async ({ page }) => {
    await skipEntrances(page);
    await page.goto('/streaming/netflix/series');
    await expectHomeReady(page, 'netflix');
    const all = countText(SERVICE_FACTS.netflix.series.all);
    const count = row(page, 'new').locator('[data-svc="row-count"]');
    await expect(count).toHaveText(all);

    // The scroll position: the landing owns its scroller and puts it back after a reload.
    const scroller = page.locator('[data-svc-page="landing"]');
    await scroller.evaluate((el) => el.scrollTo({ top: Math.min(600, el.scrollHeight - el.clientHeight) }));
    const before = await scroller.evaluate((el) => el.scrollTop);
    expect(before).toBeGreaterThan(200);
    await page.waitForTimeout(400);
    await page.reload();
    await expect(page).toHaveURL(/\/streaming\/netflix\/series$/);
    await expectTakeover(page, 'netflix');
    await expect(count).toHaveText(all);
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(before - 40);

    // The language: French only, from the menu of the languages the tab's groups carry.
    await page.getByTestId('streaming-language-trigger').click();
    await page.getByRole('menuitem', { name: /^French/ }).click();
    await expect(page.getByTestId('streaming-language-trigger')).toHaveAttribute('data-differs', 'true');
    await expect(count).not.toHaveText(all);
    const french = (await count.textContent()) ?? '';
    expect(french).toMatch(/^\d+ titles?$/);
    await page.reload();
    await expect(page).toHaveURL(/\/streaming\/netflix\/series$/);
    await expectTakeover(page, 'netflix');
    await expect(page.getByRole('button', { name: 'Language: French' })).toBeVisible();
    await expect(count).toHaveText(french);

    // Its place in the top bar opens the tab that was open last.
    await page.goto('/streaming/prime-video');
    await expectTakeover(page, 'prime-video');
    await page.goto('/dashboard');
    await page.goto('/streaming');
    await expect(page).toHaveURL(/\/streaming\/prime-video$/);
    await page.goto('/streaming/netflix');
    await page.getByTestId('streaming-language-trigger').click();
    await page.getByRole('menuitem', { name: /^Follows the English only setting/ }).click();
    await expect(page.getByTestId('streaming-language-trigger')).not.toHaveAttribute('data-differs', /.*/);
  });

  test('French titles follow the language menu and the English-only setting', async ({ page, request }) => {
    await skipEntrances(page);
    const f = SERVICE_FACTS.netflix;
    await page.goto('/streaming/netflix');
    await expectHomeReady(page, 'netflix');
    const count = row(page, 'new').locator('[data-svc="row-count"]');
    await expect(count).toHaveText(countText(f.movies.all + f.series.all));

    await rpc<Settings>(request, 'settings.update', { patch: { englishOnly: true } });
    await expect(count).toHaveText(countText(f.movies.englishOnly + f.series.englishOnly));
    await rpc<Settings>(request, 'settings.update', { patch: { englishOnly: false } });
    await expect(count).toHaveText(countText(f.movies.all + f.series.all));

    // The tab's own choice: English for this tab (the English-only rule, multi-subtitle groups
    // included), then back to the setting.
    await page.getByTestId('streaming-language-trigger').click();
    await page.getByRole('menuitem', { name: /^English/ }).click();
    await expect(count).toHaveText(countText(f.movies.englishOnly + f.series.englishOnly));
    await page.getByTestId('streaming-language-trigger').click();
    await page.getByRole('menuitem', { name: /^Follows the English only setting/ }).click();
    await expect(count).toHaveText(countText(f.movies.all + f.series.all));
  });

  test('the groups sheet leaves a group out and puts it back', async ({ page, request }) => {
    await skipEntrances(page);
    await page.goto('/streaming/netflix');
    await expectHomeReady(page, 'netflix');
    const total = titles('netflix');
    const count = row(page, 'new').locator('[data-svc="row-count"]');
    await expect(count).toHaveText(countText(total));
    await expect(row(page, 'facet-kids')).toBeAttached();

    await page.getByTestId('streaming-groups-button').click();
    const sheet = page.getByRole('dialog', { name: 'Groups in this tab' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId('streaming-group-row')).toHaveCount(SERVICE_FACTS.netflix.groups);
    const kids = sheet.getByRole('switch', { name: 'Show NETFLIX KIDS in this tab' });
    await expect(kids).toBeChecked();
    await kids.click();
    await expect(kids).not.toBeChecked();
    await expect.poll(async () => (await rpc<Settings>(request, 'settings.get')).streaming.excludedGroups.length).toBe(1);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    // The sheet's Escape closed only the sheet.
    await expectTakeover(page, 'netflix');

    await expect(row(page, 'facet-kids')).toHaveCount(0);
    await expect(count).not.toHaveText(countText(total));

    await page.getByTestId('streaming-groups-button').click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole('switch', { name: 'Show NETFLIX KIDS in this tab' }).click();
    await expect.poll(async () => (await rpc<Settings>(request, 'settings.get')).streaming.excludedGroups).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(row(page, 'facet-kids')).toBeAttached();
    await expect(count).toHaveText(countText(total));
  });

  test('Settings > Streaming changes what the Streaming page shows', async ({ page, request }) => {
    await watchEntrances(page);
    await page.goto('/settings/streaming');
    const section = page.getByTestId('settings-streaming');
    await expect(section).toBeVisible();

    // Each tab's badge is the key that opens it: 1 to 9, then 0 for the tenth, and nothing after.
    expect(TAB_ORDER.length).toBeGreaterThan(10);
    const tabRows = section.getByTestId('streaming-tab-row');
    await expect(tabRows).toHaveCount(TAB_ORDER.length);
    expect(await tabRows.evaluateAll((els) => els.map((el) => el.getAttribute('data-service')))).toEqual(TAB_ORDER);
    await expect(section.getByTestId('streaming-tab-place')).toHaveText(TAB_ORDER.map((_, i) => (i < 9 ? String(i + 1) : i === 9 ? '0' : '')));

    // Hide a tab.
    await section.getByRole('switch', { name: 'Show Disney+' }).click();
    await expect.poll(async () => (await rpc<Settings>(request, 'settings.get')).streaming.hidden).toEqual(['disney-plus']);
    // Move one up: Apple TV+ goes ahead of Prime Video.
    await section.getByRole('button', { name: 'Move Apple TV+ up' }).click();
    await expect.poll(async () => (await rpc<Settings>(request, 'settings.get')).streaming.order.slice(0, 4)).toContain('apple-tv-plus');
    // Entrance off.
    await section.getByRole('switch', { name: 'Entrance animation' }).click();
    await expect.poll(async () => (await rpc<Settings>(request, 'settings.get')).streaming.ident).toBe(false);

    await streamingPlace(page).click();
    await expectHomeReady(page, 'netflix');
    const order = await stripOrder(page);
    expect(order).not.toContain('disney-plus');
    expect(order.indexOf('apple-tv-plus')).toBeLessThan(order.indexOf('prime-video'));
    const expected = TAB_ORDER.filter((id) => id !== 'disney-plus');
    const apple = expected.indexOf('apple-tv-plus');
    expected.splice(apple - 1, 2, 'apple-tv-plus', expected[apple - 1]!);
    expect(order).toEqual(expected);
    expect(await entrancesSeen(page)).toEqual([]);

    // Turn the page off: its place goes, and the page says where to turn it back on.
    await page.goto('/settings/streaming');
    await section.getByRole('switch', { name: 'Show the Streaming page' }).click();
    await expect.poll(async () => (await rpc<Settings>(request, 'settings.get')).streaming.enabled).toBe(false);
    await expect(streamingPlace(page)).toHaveCount(0);
    await page.goto('/streaming/netflix');
    await expect(page).toHaveURL(/\/streaming$/);
    await expect(page.getByText('The Streaming page is turned off')).toBeVisible();
    await expect(page.getByTestId('shell')).not.toHaveAttribute('data-takeover', /.+/);
    await page.getByRole('link', { name: 'Open Streaming settings' }).click();
    await expect(page).toHaveURL(/\/settings\/streaming$/);
    await section.getByRole('switch', { name: 'Show the Streaming page' }).click();
    await expect(streamingPlace(page)).toBeVisible();
  });

  test('the palette and the keys open Streaming, switch tabs and leave', async ({ page }) => {
    await skipEntrances(page);
    await page.goto('/dashboard');
    await expect(page.getByTestId('dashboard')).toBeVisible();
    await expect(streamingPlace(page)).toBeVisible();

    // The shortcut overlay lists the new keys.
    await blurFocus(page);
    await page.keyboard.press('?');
    const overlay = page.getByTestId('shortcut-overlay');
    await expect(overlay).toBeVisible();
    for (const combo of ['alt+shift+s', 'digit']) await expect(overlay.locator(`[data-combos~="${combo}"]`).first()).toBeVisible();
    await expect(overlay.getByText('Open Streaming')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(overlay).toBeHidden();

    // The palette: one entry per tab, under its own group.
    await page.keyboard.press(`${MOD}+k`);
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(palette).toBeVisible();
    await page.keyboard.type('Viaplay');
    await expect(palette.getByRole('option', { name: /Viaplay/ }).first()).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/streaming\/viaplay$/);
    await expectHomeReady(page, 'viaplay');

    // A digit opens the tab with that number.
    await blurFocus(page);
    await page.keyboard.press('3');
    await expect(page).toHaveURL(new RegExp(`/streaming/${TAB_ORDER[2]}$`));
    await expectTakeover(page, TAB_ORDER[2]!);
    await blurFocus(page);
    await page.keyboard.press('1');
    await expect(page).toHaveURL(new RegExp(`/streaming/${TAB_ORDER[0]}$`));

    // Escape leaves for the dashboard; Alt+Shift+S comes back to the last tab.
    await blurFocus(page);
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByTestId('dashboard')).toBeVisible();
    await blurFocus(page);
    await page.keyboard.press('Alt+Shift+S');
    await expect(page).toHaveURL(new RegExp(`/streaming/${TAB_ORDER[0]}$`));
    await expectTakeover(page, TAB_ORDER[0]!);

    // The palette's own Streaming row.
    await page.goto('/dashboard');
    await expect(page.getByTestId('dashboard')).toBeVisible();
    await expect(streamingPlace(page)).toBeVisible();
    await blurFocus(page);
    await page.keyboard.press(`${MOD}+k`);
    await expect(palette).toBeVisible();
    await page.keyboard.type('Streaming');
    await expect(palette.getByRole('option', { name: /^Streaming/ }).first()).toBeVisible();
  });

  test('a tab that loses its groups leaves the strip; an open one shows the way out', async ({ page, request }) => {
    await skipEntrances(page);
    await page.goto('/dashboard');
    await expect(streamingPlace(page)).toBeVisible();
    await streamingPlace(page).click();
    await expectHomeReady(page, 'netflix');
    await strip(page).getByRole('tab', { name: 'Hulu' }).click();
    await expectHomeReady(page, 'hulu');

    const groups = await rpc<ServiceGroup[]>(request, 'services.groups', { service: 'hulu' });
    expect(groups.length).toBe(SERVICE_FACTS.hulu.groups);
    await patchStreaming(request, { excludedGroups: groups.map(serviceGroupKey) });

    await expect(page.getByText('No titles from Hulu any more')).toBeVisible();
    await expect(hero(page)).toHaveCount(0);
    // The open tab stays on the strip so the person knows where they are.
    await expect(strip(page).getByRole('tab', { name: 'Hulu', selected: true })).toBeVisible();
    await page.getByRole('button', { name: 'Leave Hulu' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.goto('/streaming/netflix');
    await expectHomeReady(page, 'netflix');
    expect(await stripOrder(page)).toEqual(TAB_ORDER.filter((id) => id !== 'hulu'));
  });

  test('on a phone the service brings its own bottom bar', async ({ page }) => {
    await skipEntrances(page);
    await page.setViewportSize(PHONE);
    await page.goto('/dashboard');
    await expect(page.getByTestId('tab-bar')).toBeVisible();
    await page.goto('/streaming/netflix');
    await expectHomeReady(page, 'netflix');

    await expect(page.getByTestId('tab-bar')).toHaveCount(0);
    const bar = page.locator('[data-svc="bottom-bar"]');
    await expect(bar).toBeVisible();
    for (const name of ['Home', 'Series', 'Movies', 'My List', 'Search']) await expect(bar.getByRole('link', { name, exact: true })).toBeVisible();
    await expect(bar.getByRole('link', { name: 'Home', exact: true })).toHaveAttribute('aria-current', 'page');
    await expectNoHorizontalScroll(page, 'Netflix Home @ 390x844');

    await bar.getByRole('link', { name: 'Series', exact: true }).click();
    await expect(page).toHaveURL(/\/streaming\/netflix\/series$/);
    await expect(row(page, 'new').locator('[data-svc="row-count"]')).toHaveText(countText(SERVICE_FACTS.netflix.series.all));
    await bar.getByRole('link', { name: 'Search', exact: true }).click();
    await expect(page).toHaveURL(/\/streaming\/netflix\/search$/);
    await expect(page.getByRole('searchbox', { name: 'Search Netflix' })).toBeVisible();
    await expectNoHorizontalScroll(page, 'Netflix Search @ 390x844');

    // The exit stays in reach on a phone.
    await topBar(page).getByRole('button', { name: 'Exit' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByTestId('tab-bar')).toBeVisible();
  });
});
