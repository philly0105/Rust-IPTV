import type { CustomList } from '../src/api/types';
import { rpc } from './helpers/api';
import { seriousViolations } from './helpers/axe';
import { expect, test } from './helpers/fixtures';
import { lostFocus } from './helpers/focus';
import { expectNoHorizontalScroll } from './helpers/layout';
import { motionNoted, noteMotion } from './helpers/motion';
import { appScreens, atRest, fillApp, panelScreens, settingsScreens, titleScreens, walk, type Filled } from './helpers/screens';

// SC5: no serious or critical axe finding and no sideways scroll at 800x600 and 2560x1440, on every page
// and on what opens over them (helpers/screens.ts), and under reduced motion nothing on any of them moves.
// Then /lists before there is a list, the way of the keyboard through every page, and the picture at the
// top of Home, which only a press changes (check 14).

const NAME = 'A11y Xtream';
const VIEWPORTS = [
  { width: 800, height: 600, motion: 'no-preference' },
  { width: 2560, height: 1440, motion: 'reduce' },
] as const;

test.describe('accessibility and layout', () => {
  let filled: Filled;

  test.beforeAll(async ({ request }) => {
    test.setTimeout(120_000);
    filled = await fillApp(request, NAME);
  });

  for (const { width, height, motion } of VIEWPORTS) {
    const still = motion === 'reduce';
    test(`axe and layout at ${width}x${height}${still ? ', and nothing moves under reduced motion' : ''}`, async ({ page }) => {
      // One test walks all of them, a few seconds each with axe.
      test.setTimeout(600_000);
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: motion });
      if (still) await noteMotion(page);
      const screens = [...appScreens(filled), ...titleScreens(filled), ...settingsScreens(), ...panelScreens(filled)];
      const found = await walk(page, screens, async ({ name }) => {
        await expectNoHorizontalScroll(page, `${name} @ ${width}x${height}`);
        const moved = still ? await motionNoted(page) : [];
        return [...(await seriousViolations(page)), ...moved.map((m) => `moves under reduced motion: ${m}`)];
      });
      expect(found, 'axe serious/critical violations, sideways scroll, motion').toEqual([]);
    });
  }

  test('Tab: every stop is in the window, under nothing, and looks different with the focus', async ({ page }) => {
    test.setTimeout(300_000);
    const found = await walk(page, [...appScreens(filled), ...titleScreens(filled)], () => lostFocus(page, 40));
    expect(found, 'where the keyboard gets lost').toEqual([]);
  });

  test('check 14: only a press changes the picture at the top of Home, and without motion where none is wanted', async ({ page }) => {
    await noteMotion(page);
    const hero = page.getByTestId('home-hero');
    const stills = hero.getByRole('tab');
    const chosen = hero.locator('[role="tab"][aria-selected="true"]');
    const open = async () => {
      await page.goto('/dashboard');
      // More than one, so there is something it could change to.
      await expect(stills.nth(1)).toBeVisible();
      await atRest(page);
      await motionNoted(page);
    };
    const pressAnother = async () => {
      await stills.nth(1).click();
      await expect(stills.nth(1)).toHaveAttribute('aria-selected', 'true');
      await expect(hero.getByRole('heading').first()).toBeVisible();
      await atRest(page);
      return (await motionNoted(page)).filter((m) => /dissolve|fade-in/.test(m));
    };

    // The page's own clock, so that a minute goes by at once.
    await page.clock.install();
    await open();
    const first = await chosen.getAttribute('aria-label');
    await page.clock.runFor(60_000);
    await expect(chosen).toHaveAttribute('aria-label', first!);
    await page.clock.resume();

    await open();
    expect(await pressAnother(), 'the next picture dissolves over the last').not.toEqual([]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open();
    expect(await pressAnother(), 'or is there at once').toEqual([]);
  });

  // Last: it removes the list the walks open (beforeAll makes it again if a retry restarts the worker).
  test('axe and layout on /lists before any list exists', async ({ page, request }) => {
    for (const l of await rpc<CustomList[]>(request, 'lists.list')) await rpc(request, 'lists.remove', { id: l.id });
    const failures: string[] = [];
    for (const { width, height } of VIEWPORTS) {
      await page.setViewportSize({ width, height });
      await page.goto('/lists');
      await expect(page.getByTestId('lists-index').getByRole('heading', { name: 'No lists yet' })).toBeVisible();
      await atRest(page);
      await expectNoHorizontalScroll(page, `lists empty @ ${width}x${height}`);
      for (const v of await seriousViolations(page)) failures.push(`lists empty @ ${width}x${height}: ${v}`);
    }
    expect(failures, 'axe serious/critical violations').toEqual([]);
  });
});
