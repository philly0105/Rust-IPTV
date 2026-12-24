import type { Locator, Page } from '@playwright/test';

import type { Settings } from '../src/api/types';
import { ensureSource, resetApp, rpc } from './helpers/api';
import { MOCK_FACTS } from './helpers/env';
import { expect, test } from './helpers/fixtures';
import { mediaState } from './helpers/media';
import { openMovieFromGrid, playFirstLiveChannel, playMovieOnDetail } from './helpers/portal';
import { blurFocus, expectControls, fullWindow, openPlayerPanel, playerStrip, wakeControls } from './helpers/ui';

// C5: what a change of channel says (in the full window, in full screen and in the strip) and the
// sleep timer (Z, its choices under More, the countdown, the one-minute prompt, the fade and the
// end). The timer tests install Playwright's clock and jump it forward; the media keeps real time.

const NAME = 'Sleep Xtream';
const MIN = 60_000;

/** The time left, on the line about what is on; pressed, it opens the timer's choices. */
const timer = (page: Page): Locator => fullWindow(page).getByRole('button', { name: /^Sleep timer, / });
const toastById = (page: Page, id: string): Locator => page.locator(`[data-toast-id="${id}"]`);
const warningToast = (page: Page): Locator => toastById(page, 'player-sleep-warning');
const doneToast = (page: Page): Locator => toastById(page, 'player-sleep-done');

/** The sleep timer's choices, in the More panel of the full window. */
const sleepChoices = async (page: Page): Promise<Locator> => (await openPlayerPanel(page, 'More')).getByRole('group', { name: 'Sleep timer' });

test.describe.serial('changes of channel and the sleep timer', () => {
  let sourceId: string;

  test.beforeAll(async ({ request }) => {
    await resetApp(request);
    sourceId = (await ensureSource(request, 'xtream', NAME)).id;
    // A clock jump of minutes looks like a frozen stream to the stall detector, which would
    // reload the stream under the test. Nothing here tests reconnects.
    await rpc<Settings>(request, 'settings.update', { patch: { streamReconnect: false } });
  });

  test.afterAll(async ({ request }) => {
    await rpc<Settings>(request, 'settings.update', { patch: { streamReconnect: true } });
  });

  test('a change of channel says which one, in the full window, in full screen and in the strip', async ({ page }) => {
    await playFirstLiveChannel(page, sourceId);
    const words = fullWindow(page).getByTestId('now-playing');
    await blurFocus(page);
    // Nothing moves: the controls leave the picture alone.
    await expectControls(page, 'hidden');

    // Channel 3 by number: they come up with its logo, number and name, and leave again.
    await page.keyboard.press('3');
    await expect(words).toContainText('CNN International', { timeout: 8_000 });
    await expect(words).toContainText('Channel 3');
    await expect(words.getByTestId('zap-logo').or(words.getByTestId('zap-logo-fallback'))).toBeVisible();
    await expectControls(page, 'shown');
    await expectControls(page, 'hidden');

    // A move of the pointer brings them back; at rest over the picture it lets them go.
    await wakeControls(page);
    await expect(words).toContainText('CNN International');
    await expectControls(page, 'hidden');

    // Full screen: a zap says it inside the full-screen element.
    await blurFocus(page);
    await page.keyboard.press('f');
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
    await page.keyboard.press('2');
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement?.querySelector('[data-testid="now-playing"]')?.textContent ?? ''), { timeout: 8_000 })
      .toMatch(/BBC News.*Channel 2/);
    await page.keyboard.press('f');
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(false);

    // Back on the page, the strip names the channel, and its number while a change is new. On Live
    // Page Down goes to the next channel wherever the focus is.
    await page.keyboard.press('Escape');
    const strip = playerStrip(page);
    await expect(strip).toContainText('BBC News');
    await blurFocus(page);
    await page.keyboard.press('PageDown');
    await expect(strip.getByTestId('zap-number')).toHaveText('3', { timeout: 8_000 });
    await expect(strip).toContainText('CNN International');
    await expect(strip.getByTestId('zap-number')).toHaveCount(0, { timeout: 8_000 });
  });

  test('Z cycles the presets; the choices under More set the timer, and the time left counts down', async ({ page }) => {
    await playFirstLiveChannel(page, sourceId);
    await blurFocus(page);

    await page.keyboard.press('z');
    await wakeControls(page);
    await expect(timer(page)).toHaveText(/^Sleep timer, 1[45]:\d\d left$/);
    // 30, 45, 60, 90 min, then off.
    for (let i = 0; i < 4; i++) await page.keyboard.press('z');
    await wakeControls(page);
    await expect(timer(page)).toHaveText(/^Sleep timer, 1:(30:00|29:\d\d) left$/);
    await page.keyboard.press('z');
    await expect(timer(page)).toHaveCount(0);

    // More: off, the presets, and the end of the programme on live TV.
    const choices = await sleepChoices(page);
    const choice = (name: string): Locator => choices.getByRole('button', { name, exact: true });
    await expect(choice('Off')).toHaveAttribute('aria-pressed', 'true');
    for (const m of [15, 30, 45, 60, 90]) await expect(choice(`${m} min`)).toBeVisible();
    await expect(choice('End of programme')).toBeVisible();
    await choice('30 min').click();
    await expect(choice('30 min')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await wakeControls(page);
    await expect(timer(page)).toHaveText(/^Sleep timer, (30:00|29:\d\d) left$/);

    // The time left opens the same choices; Off clears the timer.
    await timer(page).click();
    await expect(choice('30 min')).toHaveAttribute('aria-pressed', 'true');
    await choice('Off').click();
    await page.keyboard.press('Escape');
    await wakeControls(page);
    await expect(timer(page)).toHaveCount(0);
  });

  test('one minute before the end: a toast with Keep watching and Cancel', async ({ page }) => {
    await page.clock.install();
    await playFirstLiveChannel(page, sourceId);
    await blurFocus(page);

    await page.keyboard.press('z');
    await expect(timer(page)).toBeVisible();
    await page.clock.fastForward(14 * MIN + 5_000);
    const warning = warningToast(page);
    await expect(warning).toBeVisible();
    await expect(warning).toContainText('Sleep timer ending');
    await expect(warning).toContainText(/Playback stops in 0:\d\d/);

    // Keep watching: 15 more minutes, and the toast goes.
    await warning.getByRole('button', { name: 'Keep watching (+15 min)' }).click();
    await expect(warning).toBeHidden();
    await wakeControls(page);
    await expect(timer(page)).toHaveText(/^Sleep timer, 15:[45]\d left$/);

    // Into the last minute again; Cancel turns the timer off.
    await page.clock.fastForward(15 * MIN);
    await expect(warning).toBeVisible();
    await warning.getByRole('button', { name: 'Cancel timer' }).click();
    await expect(warning).toBeHidden();
    await wakeControls(page);
    await expect(timer(page)).toHaveCount(0);
  });

  test('a movie fades out over the last 30 s, pauses, and gets its volume back', async ({ page }) => {
    await page.clock.install();
    await openMovieFromGrid(page, sourceId, MOCK_FACTS.firstMovie.title);
    await playMovieOnDetail(page);
    await blurFocus(page);
    // A level of the viewer's own, so the restore is not just "back to full".
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    await expect.poll(async () => Math.round(((await mediaState(page))?.volume ?? 0) * 100)).toBe(80);
    const v0 = (await mediaState(page))!.volume;

    await page.keyboard.press('z');
    await expect(timer(page)).toBeVisible();
    // Into the fade (29 s left), then halfway down it.
    await page.clock.fastForward(14 * MIN + 31_000);
    await expect(warningToast(page)).toContainText(/Playback stops in 0:[12]\d/);
    await page.clock.fastForward(15_000);
    await expect.poll(async () => (await mediaState(page))!.volume).toBeLessThan(v0 * 0.75);
    expect((await mediaState(page))!.volume).toBeGreaterThan(v0 * 0.2);

    // The end: paused (VOD), the volume back where it was, and a toast that says why.
    await page.clock.fastForward(16_000);
    await expect.poll(async () => (await mediaState(page))!.paused).toBe(true);
    await expect.poll(async () => (await mediaState(page))!.volume).toBeCloseTo(v0, 2);
    await expect(doneToast(page)).toContainText('Sleep timer stopped playback');
    await expect(timer(page)).toHaveCount(0);
  });

  test('live TV stops at the end of the timer', async ({ page }) => {
    await page.clock.install();
    await playFirstLiveChannel(page, sourceId);
    await blurFocus(page);

    await page.keyboard.press('z');
    await expect(timer(page)).toBeVisible();
    await page.clock.fastForward(15 * MIN + 1_000);
    await expect(doneToast(page)).toContainText('Sleep timer stopped playback');
    // Stopped, not paused: the player let go of the stream.
    await expect.poll(async () => (await mediaState(page))?.src ?? null).toBeNull();
    await expect(warningToast(page)).toBeHidden();
  });
});
