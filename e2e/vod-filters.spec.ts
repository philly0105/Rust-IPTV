import type { Locator, Page } from '@playwright/test';

import type { ItemRef } from '../src/api/types';
import { ensureSource, resetApp, rpc } from './helpers/api';
import { MOCK_FACTS } from './helpers/env';
import { expect, test } from './helpers/fixtures';
import { expectNoHorizontalScroll, settle } from './helpers/layout';

// The picks over a grid of titles: a year, a decade or two years of one's own (yf/yt in the URL), the
// watched tick on posters, Hide watched in the "…" menu and the W / Shift+W keys.
// The mock Xtream movies are all from 2024..2026: one decade that holds everything is no choice, so the
// Year pick has those three years.

const NAME = 'Filters Xtream';
let sourceId = '';
let blackHarbor: ItemRef;

function grid(page: Page): Locator {
  return page.getByTestId('vod-grid-movie');
}

function options(page: Page, name?: string | RegExp): Locator {
  return grid(page).getByRole('listbox').getByRole('option', name === undefined ? {} : { name });
}

/** The names of the posters on show: "Black Harbor (2026), Rated 8.2". */
function names(page: Page): Promise<string[]> {
  return options(page)
    .locator('[data-poster-card]')
    .evaluateAll((cards) => cards.map((c) => c.getAttribute('aria-label') ?? ''));
}

function pick(page: Page, name: 'Year' | 'Rating' | 'Sort by'): Locator {
  return page.getByTestId('vod-tools').getByRole('combobox', { name, exact: true });
}

/** The words of the option a pick stands on. */
function chosen(select: Locator): Promise<string> {
  return select.evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.text ?? '');
}

async function openAllMovies(page: Page, search = ''): Promise<void> {
  await page.goto(`/s/${sourceId}/movies/c/all${search}`);
  await expect(grid(page)).toBeVisible();
}

/** The "…" menu beside the categories. */
async function openTools(page: Page): Promise<Locator> {
  await page.getByTestId('vod-tools').getByRole('button', { name: /^More actions/ }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}

/** Two years of one's own, in the small dialog at the end of the Year pick. */
async function chooseYears(page: Page, from: string, to: string): Promise<void> {
  await pick(page, 'Year').selectOption({ label: 'Choose years…' });
  const dialog = page.getByRole('dialog', { name: 'Year range' });
  await dialog.getByRole('combobox', { name: 'From' }).selectOption(from);
  await dialog.getByRole('combobox', { name: 'To' }).selectOption(to);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
}

test.describe('VOD year filter and watched', () => {
  test.beforeAll(async ({ request }) => {
    await resetApp(request);
    sourceId = (await ensureSource(request, 'xtream', NAME)).id;
    blackHarbor = { sourceId, contentType: 'movie', itemId: MOCK_FACTS.firstMovie.id };
  });

  test.afterEach(async ({ request }) => {
    await rpc(request, 'settings.update', { patch: { vodHideWatched: false } });
    await rpc(request, 'userstate.setWatched', { ref: blackHarbor, watched: false });
  });

  test('the years come from the catalog, and the one that is picked lands in the URL', async ({ page }) => {
    await openAllMovies(page);
    const year = pick(page, 'Year');
    await expect(year.getByRole('option')).toHaveText(['All years', /^2026 \(\d+\)$/, /^2025 \(\d+\)$/, /^2024 \(\d+\)$/, 'Choose years…']);
    expect(await chosen(year)).toBe('All years');

    await year.selectOption({ index: 1 });
    await expect(page).toHaveURL(/[?&]yf=2026&yt=2026/);
    // The grid stays mounted and keeps the old titles (dimmed) until the new years answer (L3-vod-3).
    const all = (rule: RegExp) => async () => {
      const shown = await names(page);
      return shown.length > 0 && shown.every((n) => rule.test(n));
    };
    await expect.poll(all(/\(2026\)/)).toBe(true);

    await chooseYears(page, '2024', '2025');
    await expect(page).toHaveURL(/[?&]yf=2024&yt=2025/);
    await expect.poll(all(/\((2024|2025)\)/)).toBe(true);

    // A reload keeps them, as an entry of the pick's own.
    await page.reload();
    await expect(options(page).first()).toBeVisible();
    await expect.poll(() => chosen(year)).toBe('2024 – 2025');
    await year.selectOption({ label: 'All years' });
    await expect(page).not.toHaveURL(/yf=/);
    await expect.poll(async () => (await names(page)).some((n) => n.includes('(2026)'))).toBe(true);
  });

  test('years without a title say so, and the way out is right there', async ({ page }) => {
    await openAllMovies(page, '?yf=1950&yt=1959');
    await expect(page.getByText('No titles from these years')).toBeVisible();
    await grid(page).getByRole('button', { name: 'All years' }).click();
    await expect(options(page).first()).toBeVisible();
    await expect(page).not.toHaveURL(/yf=/);
  });

  test('a watched movie carries the tick, and Hide watched drops it', async ({ page }) => {
    const { title } = MOCK_FACTS.firstMovie;
    await rpc(page.request, 'userstate.setWatched', { ref: blackHarbor, watched: true });
    await openAllMovies(page, '?sort=name');
    const watched = options(page, new RegExp(`${title}.*, Watched`)).first();
    await expect(watched).toBeVisible();
    await expect(watched.getByTestId('poster-watched')).toBeVisible();

    await (await openTools(page)).getByRole('menuitem', { name: /^Hide watched/ }).click();
    await expect(options(page, new RegExp(title))).toHaveCount(0);
    expect((await rpc<{ vodHideWatched: boolean }>(page.request, 'settings.get')).vodHideWatched).toBe(true);
    // Its button says that something is left out.
    await expect(page.getByRole('button', { name: 'More actions, Hide watched' })).toBeVisible();

    // Shift+W brings them back.
    await grid(page).getByRole('listbox').focus();
    await page.keyboard.press('Shift+W');
    await expect(page.getByRole('button', { name: 'More actions', exact: true })).toBeVisible();
    await expect(options(page, new RegExp(title)).first()).toBeVisible();
  });

  test('W marks the title under the keyboard cursor watched, then unwatched', async ({ page }) => {
    await openAllMovies(page);
    const listbox = grid(page).getByRole('listbox');
    await listbox.focus();
    await page.keyboard.press('ArrowRight');
    const activeId = await listbox.getAttribute('aria-activedescendant');
    expect(activeId).toBeTruthy();
    const cell = page.locator(`[id="${activeId}"]`);
    await expect(cell.getByTestId('poster-watched')).toHaveCount(0);
    await page.keyboard.press('w');
    // The toast itself; the sr-only live region repeats its text outside the list.
    await expect(page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'Marked as watched' })).toBeVisible();
    await expect(cell.getByTestId('poster-watched')).toBeVisible();
    await page.keyboard.press('w');
    await expect(cell.getByTestId('poster-watched')).toHaveCount(0);
  });

  test('however many decades there are, only the categories scroll sideways: every pick stays in view', async ({ page }) => {
    // Eleven decades (1920s..2020s), and more categories than one line holds.
    const facets = Array.from({ length: 11 }, (_, i) => ({ year: 2024 - i * 10, count: 2 + i }));
    await page.route('**/rpc/catalog.yearFacets', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(facets) }));
    const categories = Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, sourceId, contentType: 'movie', name: `Category number ${i + 1}`, hidden: false, itemCount: 5, position: i }));
    await page.route('**/rpc/catalog.categories', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(categories) }));
    for (const size of [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
    ]) {
      const at = `${size.width} px`;
      await page.setViewportSize(size);
      await openAllMovies(page);
      await expect(pick(page, 'Year').getByRole('option', { name: '1920s (12)' })).toBeAttached();
      await settle(page);
      for (const control of [pick(page, 'Year'), pick(page, 'Rating'), pick(page, 'Sort by'), page.getByTestId('vod-category-picker'), page.getByTestId('vod-tools').getByRole('button', { name: /^More actions/ })]) {
        await expect(control, at).toBeInViewport({ ratio: 1 });
      }
      // The categories that do not fit scroll inside their own row, and the edge hiding them fades.
      const row = await page.getByTestId('vod-category-chips').evaluate((el) => {
        const style = getComputedStyle(el);
        return { overflow: el.scrollWidth - el.clientWidth, mask: style.getPropertyValue('mask-image') || style.getPropertyValue('-webkit-mask-image') };
      });
      expect(row.overflow, at).toBeGreaterThan(1);
      expect(row.mask, at).toContain('linear-gradient');
      await expectNoHorizontalScroll(page, `vod grid with 11 decades at ${at}`);
    }
  });

  test('the picks fit a phone, two side by side, without scrolling the page sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openAllMovies(page);
    await expect(options(page).first()).toBeVisible();
    await settle(page);
    const boxes = await Promise.all([pick(page, 'Year'), pick(page, 'Rating')].map((p) => p.boundingBox()));
    expect(Math.abs(boxes[0]!.y - boxes[1]!.y), 'Year and Rating on one line').toBeLessThan(2);
    await expectNoHorizontalScroll(page, 'vod grid with its picks at 390 px');
  });
});
