import type { Page } from '@playwright/test';

import type { Settings } from '../src/api/types';
import { rpc } from './helpers/api';
import { seriousViolations } from './helpers/axe';
import { expect, test } from './helpers/fixtures';
import { expectNoHorizontalScroll } from './helpers/layout';
import { appScreens, fillApp, panelScreens, settingsScreens, titleScreens, walk, type Filled, type Screen } from './helpers/screens';

// SC5: no serious or critical axe finding and no sideways scroll on every page, in English (left to right)
// and in Arabic (right to left), at the default 1280x800; what opens over the pages too in Arabic, which
// a11y.spec.ts has in English. Some pages lay out differently at other widths (a violation on
// /settings/shortcuts showed only at 1440 px), so every settings section and the pages about one title are
// looked at again at 1440x900, and those about one title at 800x600.

const LANGUAGES = [
  { code: 'en', dir: 'ltr' },
  { code: 'ar', dir: 'rtl' },
] as const;

test.describe.serial('axe on every page, left to right and right to left', () => {
  let filled: Filled;

  test.beforeAll(async ({ request }) => {
    test.setTimeout(120_000);
    filled = await fillApp(request, 'Axe Xtream');
  });

  test.afterAll(async ({ request }) => {
    await rpc<Settings>(request, 'settings.update', { patch: { language: 'en' } });
  });

  for (const { code, dir } of LANGUAGES) {
    const check = async (page: Page, screens: readonly Screen[]) => {
      await rpc<Settings>(page.request, 'settings.update', { patch: { language: code } });
      const found = await walk(page, screens, async ({ name }) => {
        await expect(page.locator('html')).toHaveAttribute('dir', dir);
        await expect(page.locator('html')).toHaveAttribute('lang', code);
        await expectNoHorizontalScroll(page, name);
        return seriousViolations(page);
      });
      expect(found, `axe serious/critical violations, sideways scroll in ${code}`).toEqual([]);
    };

    test(`every page in ${code} (${dir})`, async ({ page }) => {
      // A few seconds a page.
      test.setTimeout(600_000);
      await check(page, [...appScreens(filled), ...titleScreens(filled), ...settingsScreens(), ...(dir === 'rtl' ? panelScreens(filled) : [])]);
    });

    test(`every settings section and the title pages at 1440x900 in ${code} (${dir})`, async ({ page }) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      await check(page, [...settingsScreens(), ...titleScreens(filled)]);
    });

    test(`the title pages at 800x600 in ${code} (${dir})`, async ({ page }) => {
      await page.setViewportSize({ width: 800, height: 600 });
      await check(page, titleScreens(filled));
    });
  }
});
