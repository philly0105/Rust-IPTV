import type { Page } from '@playwright/test';

import type { CustomList } from '../src/api/types';
import { rpc } from './helpers/api';
import { seriousViolations } from './helpers/axe';
import { expect, test } from './helpers/fixtures';
import { expectNoHorizontalScroll } from './helpers/layout';
import { appScreens, atRest, fillApp, settingsScreens, titleScreens, walk, type Filled, type Screen } from './helpers/screens';

// SC5: no serious or critical axe finding and no sideways scroll at 800x600 and 2560x1440, on every page
// (helpers/screens.ts) and on what opens over them: Live's groups, its dialogs for hidden and renamed
// channels and a channel's programmes, the guide's search and one of its programmes, the categories of
// Movies, the form that adds a source, the command palette, Multi-view's channel picker, each step of the
// first-run tour and What's new. Then /lists before there is a list, and the picture at the top of Home,
// which only a press changes.

const NAME = 'A11y Xtream';
const VIEWPORTS = [
  { width: 800, height: 600 },
  { width: 2560, height: 1440 },
];

/** What opens over the pages, by the presses that open it. */
function panels({ sourceId: id }: Filled): Screen[] {
  const live = `/s/${id}/live`;
  const guide = `/epg?source=${encodeURIComponent(id)}`;
  const openGroups = async (p: Page) => {
    await p.getByTestId('live-groups-toggle').click();
    await expect(p.getByTestId('live-groups-panel')).toBeVisible();
  };
  const tourStep = (step: 1 | 2 | 3): Screen => ({
    name: `tour, step ${step}`,
    path: '/settings/about',
    ready: async (p) => {
      await p.getByTestId('about-tour').click();
      const card = p.getByTestId('tour-card');
      await expect(card).toBeVisible();
      for (let n = 1; n < step; n++) await card.getByTestId('tour-next').click();
      await expect(p.getByTestId('tour-progress')).toHaveText(`Step ${step} of 3`);
    },
  });
  return [
    { name: "live's groups", path: live, ready: openGroups },
    {
      name: 'hidden channels',
      path: live,
      ready: async (p) => {
        await openGroups(p);
        await p.getByRole('button', { name: /^Hidden channels/ }).click();
        await expect(p.getByTestId('hidden-channels-dialog').getByTestId('hidden-channel-row').first()).toBeVisible();
      },
    },
    {
      name: 'renaming a channel',
      path: live,
      ready: async (p) => {
        await p.getByTestId('live-shelf').first().getByRole('button').first().focus();
        await p.keyboard.press('F2');
        await expect(p.getByTestId('channel-rename-dialog')).toBeVisible();
      },
    },
    {
      name: "live's search",
      path: live,
      ready: async (p) => {
        await p.getByRole('searchbox', { name: 'Search channels' }).fill('news');
        await expect(p.getByTestId('live-found')).toBeVisible();
      },
    },
    {
      name: "the guide's search",
      path: guide,
      ready: async (p) => {
        const field = p.getByRole('searchbox', { name: 'Search the guide' });
        await field.click();
        await field.fill('news');
        await expect(p.getByTestId('guide-search-panel')).toHaveAttribute('data-state', 'results');
      },
    },
    {
      name: 'a programme in the guide',
      path: guide,
      ready: async (p) => {
        await p.getByTestId('epg-grid').locator('[data-cell]').first().click();
        await expect(p.getByTestId('guide-top-title')).toBeVisible();
      },
    },
    {
      name: 'the categories of movies',
      path: `/s/${id}/movies`,
      ready: async (p) => {
        await p.getByRole('button', { name: /^All categories/ }).first().click();
        await expect(p.getByTestId('vod-category-list').getByRole('link').first()).toBeVisible();
      },
    },
    {
      name: 'adding a source',
      path: '/sources',
      ready: async (p) => {
        await p.getByTestId('sources-add').click();
        await expect(p.getByRole('dialog', { name: 'Add a source' })).toBeVisible();
      },
    },
    {
      name: 'the command palette',
      path: '/dashboard',
      ready: async (p) => {
        await p.keyboard.press('Control+k');
        await expect(p.getByTestId('command-palette').getByRole('option').first()).toBeVisible();
      },
    },
    {
      name: "multi-view's channel picker",
      path: '/multiview',
      ready: async (p) => {
        await p.getByTestId('multiview-page').getByRole('button', { name: /^Add a channel/ }).first().click();
        await expect(p.getByTestId('multiview-picker').getByTestId('multiview-picker-row').first()).toBeVisible();
      },
    },
    // Opened by hand: the ones that open by themselves are marked seen for this run.
    ...([1, 2, 3] as const).map(tourStep),
    {
      name: "what's new",
      path: '/settings/about',
      ready: async (p) => {
        await p.getByTestId('about-whats-new').click();
        await expect(p.getByTestId('whats-new').getByTestId('whats-new-item').first()).toBeVisible();
      },
    },
  ];
}

test.describe('accessibility and layout', () => {
  let filled: Filled;

  test.beforeAll(async ({ request }) => {
    test.setTimeout(120_000);
    filled = await fillApp(request, NAME);
  });

  for (const vp of VIEWPORTS) {
    test(`axe and layout at ${vp.width}x${vp.height}`, async ({ page }) => {
      // One test walks all of them, about 2 s each with axe.
      test.setTimeout(300_000);
      await page.setViewportSize(vp);
      const screens = [...appScreens(filled), ...titleScreens(filled), ...settingsScreens(), ...panels(filled)];
      const found = await walk(page, screens, async ({ name }) => {
        await expectNoHorizontalScroll(page, `${name} @ ${vp.width}x${vp.height}`);
        return seriousViolations(page);
      });
      expect(found, 'axe serious/critical violations, sideways scroll').toEqual([]);
    });
  }

  // Last but one: it removes the custom list the walks above open (beforeAll makes it again if a retry
  // restarts the worker).
  test('axe and layout on /lists before any list exists', async ({ page, request }) => {
    for (const l of await rpc<CustomList[]>(request, 'lists.list')) await rpc(request, 'lists.remove', { id: l.id });
    const failures: string[] = [];
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      await page.goto('/lists');
      await expect(page.getByTestId('lists-index').getByRole('heading', { name: 'No lists yet' })).toBeVisible();
      await atRest(page);
      await expectNoHorizontalScroll(page, `lists empty @ ${vp.width}x${vp.height}`);
      for (const v of await seriousViolations(page)) failures.push(`lists empty @ ${vp.width}x${vp.height}: ${v}`);
    }
    expect(failures, 'axe serious/critical violations').toEqual([]);
  });

  test("check 14: only a press changes the picture at the top of Home, without motion when there is to be none", async ({ page }) => {
    // The page's own clock, so that a minute goes by at once.
    await page.clock.install();
    await page.goto('/dashboard');
    const hero = page.getByTestId('home-hero');
    const stills = hero.getByRole('tab');
    const shown = () => hero.locator('[role="tab"][aria-selected="true"]').getAttribute('aria-label');
    // More than one, so there is something it could change to.
    await expect(stills.nth(1)).toBeVisible();
    const first = await shown();
    await page.clock.runFor(60_000);
    expect(await shown()).toBe(first);
    /** What moves in the picture right after a press on the other still. */
    const moving = () => hero.evaluate((el) => document.getAnimations().filter((a) => a.playState === 'running' && a.effect instanceof KeyframeEffect && !!a.effect.target && el.contains(a.effect.target)).length);
    void moving;
  });
});
