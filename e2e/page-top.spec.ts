import type { Page } from '@playwright/test';

import { openDecoder } from './helpers/contrast';
import { expect, test } from './helpers/fixtures';
import { appScreens, fillApp, titleScreens, walk, type Filled, type Screen } from './helpers/screens';
import { fullWindow, playerStrip } from './helpers/ui';
import { faintWords } from './helpers/words';

// The top of the pages. Its words stand on a picture nobody here chose: a film's still, the channel that plays,
// the advert on it. So they, and the line of chips after them, are read over the brightest picture there can be,
// in the smallest window as in a large one. And the bar over it writes out as much as fits and no more, the same
// with motion as without.

/** The picture at the top as bright as one can be, still or moving. What is on the page besides stays as it is. */
const WHITE = '[data-hero-art] .melt > *, [data-hero-art] [data-hero-framed], [data-hero-stage] video { filter: brightness(0) invert(1) !important; }';

const TOPS = ['home', 'live', 'guide', 'movies', 'shows', 'game day', 'movie', 'show', 'actor', 'player in the strip'];

/** Game Day while the game it is about plays, at the page's top. */
const GAME: Screen = {
  name: 'a game that plays',
  path: '/sports',
  ready: async (page) => {
    await page.getByTestId('sports-hero-main').click();
    await expect(fullWindow(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(playerStrip(page)).toBeVisible();
    await expect(page.locator('[data-hero-stage] video')).toBeVisible();
  },
};

test.describe('the top of the pages', () => {
  let filled: Filled;

  test.beforeAll(async ({ request }) => {
    test.setTimeout(120_000);
    filled = await fillApp(request, 'Page Top Xtream');
  });

  for (const viewport of [{ width: 800, height: 600 }, { width: 1280, height: 800 }, { width: 1920, height: 1080 }]) {
    test(`has words that are read over a white picture, in a window of ${viewport.width} by ${viewport.height}`, async ({ page }) => {
      test.setTimeout(240_000);
      await page.setViewportSize(viewport);
      const decoder = await openDecoder(page);
      const screens = [...appScreens(filled), ...titleScreens(filled)].filter((s) => TOPS.includes(s.name));
      expect(screens).toHaveLength(TOPS.length);
      const found = await walk(page, [...screens, GAME], async () => {
        await page.addStyleTag({ content: WHITE });
        return faintWords(page, decoder);
      });
      expect(found).toEqual([]);
    });
  }

  /** What the bar needs against what it has, in pixels, and how much of itself it writes out. */
  const bar = (page: Page) =>
    page.getByTestId('top-bar').evaluate((el) => {
      const style = getComputedStyle(el);
      const parts = [...el.querySelectorAll<HTMLElement>(':scope > [data-bar]')];
      const needs = parts.reduce((sum, part) => sum + part.offsetWidth, 0) + (parts.length - 1) * parseFloat(style.columnGap);
      return { spare: el.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd) - needs, step: el.dataset['fit'] };
    });

  test('has a bar that fits every window, and is the same with motion and without', async ({ page }) => {
    const seen: Record<string, (string | undefined)[]> = {};
    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
      await page.emulateMedia({ reducedMotion });
      await page.setViewportSize({ width: 1440, height: 800 });
      await page.goto('/dashboard');
      await expect(page.getByTestId('home-hero')).toBeVisible();
      const steps: (string | undefined)[] = [];
      // Narrower and wider again: each window has its own step, whatever the one before was.
      for (const width of [1440, 1280, 1240, 1100, 960, 820, 1100, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await expect.poll(async () => (await bar(page)).spare, { message: `the bar at ${width}, ${reducedMotion}` }).toBeGreaterThanOrEqual(0);
        steps.push((await bar(page)).step);
      }
      expect(steps.slice(-2), reducedMotion).toEqual([steps[3], steps[1]]);
      seen[reducedMotion] = steps;
    }
    expect(seen['reduce']).toEqual(seen['no-preference']);
  });
});
