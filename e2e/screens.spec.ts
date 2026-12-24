import { devices, type Page } from '@playwright/test';

import type { Settings } from '../src/api/types';
import { rpc } from './helpers/api';
import { openDecoder } from './helpers/contrast';
import { expect, test } from './helpers/fixtures';
import { expectNoHorizontalScroll } from './helpers/layout';
import { expectPlaying } from './helpers/media';
import { appScreens, fillApp, panelScreens, settingsScreens, titleScreens, walk, type Filled } from './helpers/screens';
import { FINGER, POINTER, smallTargets } from './helpers/targets';
import { faintWords } from './helpers/words';

// Check 7: every page (helpers/screens.ts) at desktop 1280x800 and phone 390x844, in the dark, light and
// black themes, and in the dark one what opens over them too. Each fits its width (no sideways scroll) and
// has words that can be read against what is really behind them, pictures and running video included; every
// control is large enough for a mouse on the desktop and for a finger on the phone. Each is saved to
// test-results/screens/<screen>-<viewport>-<theme>.png for review.

const SHOTS = 'test-results/screens';

const THEMES = [
  { name: 'dark', patch: { theme: 'dark', oledBlack: false } },
  { name: 'light', patch: { theme: 'light', oledBlack: false } },
  { name: 'black', patch: { theme: 'dark', oledBlack: true } },
] as const satisfies readonly { name: string; patch: Partial<Settings> }[];

const { defaultBrowserType: _browser, ...phone } = devices['Pixel 7'];
const VIEWPORTS = [
  { name: 'desktop', reach: POINTER, use: { viewport: { width: 1280, height: 800 } } },
  // A phone has a finger and no mouse.
  { name: 'phone', reach: FINGER, use: { ...phone, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 } },
] as const;

/** Waits until the document wears the theme the settings asked for. */
async function expectTheme(page: Page, theme: (typeof THEMES)[number]['name']): Promise<void> {
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
  if (theme === 'black') await expect(html).toHaveAttribute('data-oled', '');
  else await expect(html).not.toHaveAttribute('data-oled', /.*/);
}

test.describe('every page on a desktop and on a phone, in every theme', () => {
  let filled: Filled;

  test.beforeAll(async ({ request }) => {
    test.setTimeout(120_000);
    filled = await fillApp(request, 'Screens Xtream');
  });

  test.afterAll(async ({ request }) => {
    await rpc<Settings>(request, 'settings.update', { patch: { theme: 'system', oledBlack: false } });
  });

  for (const { name: device, reach, use } of VIEWPORTS) {
    test.describe(device, () => {
      test.use(use);

      for (const theme of THEMES) {
        test(`${theme.name} theme on a ${device}`, async ({ page, request }) => {
          // A few seconds a page.
          test.setTimeout(900_000);
          await rpc<Settings>(request, 'settings.update', { patch: theme.patch });
          const decoder = await openDecoder(page);
          // How large a control is does not depend on the theme. What opens over a page is drawn in a few
          // colours, which contrast.test.ts holds in every one of them.
          const all = theme === THEMES[0];
          const found = await walk(page, [...appScreens(filled), ...titleScreens(filled), ...settingsScreens(), ...(all ? panelScreens(filled) : [])], async ({ name }) => {
            await expectTheme(page, theme.name);
            if (name.startsWith('player')) await expectPlaying(page, { advance: 1 });
            await page.screenshot({ path: `${SHOTS}/${name.replaceAll(/[^a-z0-9]+/gi, '-').toLowerCase()}-${device}-${theme.name}.png` });
            await expectNoHorizontalScroll(page, name);
            const faint = await faintWords(page, decoder);
            const small = all ? await smallTargets(page, reach) : [];
            return [...faint, ...small.map((s) => `${s}: too small to press`)];
          });
          expect(found, 'sideways scroll, words hard to read, controls hard to press').toEqual([]);
        });
      }
    });
  }
});
