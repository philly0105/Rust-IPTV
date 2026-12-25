import { ensureSource, resetApp } from './helpers/api';
import { MOCK_FACTS } from './helpers/env';
import { expect, test } from './helpers/fixtures';
import { expectPlaying, mediaState } from './helpers/media';
import { openMovieFromGrid, playMovieOnDetail } from './helpers/portal';
import { blurFocus, expectWatching, fullWindow, gotoLive, playerStrip } from './helpers/ui';

// Check 12 (SC10), shortcut half: every C16 shortcut is listed in the `?`
// overlay and does what it says.

const NAME = 'Shortcut Xtream';
/** The mock's one radio station (crates/iptv-mock/src/catalog.rs). */
const STATION = 'Classic FM';
const MOD = 'ControlOrMeta';

/**
 * C16's required shortcuts, by the overlay's combo names, as the browser lists them. Keys that do
 * the same thing in an area share a row ("Space or K"), whose `data-combos` lists every key and
 * whose `data-combo` names only the first, so rows are found by `data-combos`. mod+r
 * (Recently watched) is the desktop app's only: in a browser Ctrl+R reloads the page, so the app
 * leaves it alone there (desktopShell.test.tsx covers the desktop key).
 */
const C16 = ['mod+k', 'mod+f', 'mod+b', 'digit', 'space', 'k', 'f', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'm', '?', 'escape'];

test.describe.serial('keyboard shortcuts', () => {
  let sourceId: string;

  test.beforeAll(async ({ request }) => {
    await resetApp(request);
    sourceId = (await ensureSource(request, 'xtream', NAME)).id;
  });

  test('? opens the overlay listing every C16 shortcut; Escape closes it', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page.getByTestId('dashboard')).toBeVisible();
    await blurFocus(page);
    await page.keyboard.press('?');
    const overlay = page.getByTestId('shortcut-overlay');
    await expect(overlay).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    for (const combo of C16) {
      const row = overlay.locator(`[data-combos~="${combo}"]`).first();
      await expect(row, `overlay lists ${combo}`).toBeVisible();
      await expect(row.locator('dt')).not.toBeEmpty();
    }
    await page.keyboard.press('Escape');
    await expect(overlay).toBeHidden();
  });

  test("in the browser the overlay leaves out mod+r, which stays the browser's reload", async ({ page }) => {
    // Not pressed here: in a browser Ctrl+R reloads the page, which is what the app now lets it do.
    await page.goto('/dashboard');
    await expect(page.getByTestId('dashboard')).toBeVisible();
    await blurFocus(page);
    await page.keyboard.press('?');
    const overlay = page.getByTestId('shortcut-overlay');
    await expect(overlay).toBeVisible();
    await expect(overlay.locator('[data-combos~="mod+k"]').first()).toBeVisible();
    await expect(overlay.locator('[data-combos~="mod+r"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(overlay).toBeHidden();
  });

  test('mod+k opens the command palette; Escape closes it', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page.getByTestId('dashboard')).toBeVisible();
    // The window has its title once the page's first effects ran, the shell's keys among them.
    await expect(page).toHaveTitle(/^Home/);
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await page.keyboard.press(`${MOD}+k`);
    await expect(palette).toBeVisible();
    // The palette runs commands: typing filters, Enter runs the match.
    await page.keyboard.type('settings');
    await expect(palette.getByRole('option').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
    // It reopens after closing. (mod+k inside the open palette closes it too; shell.test.tsx covers that.)
    await page.keyboard.press(`${MOD}+k`);
    await expect(palette).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
  });

  test('mod+f opens global search with the field focused', async ({ page }) => {
    await page.goto('/sources');
    await expect(page.getByTestId('sources-page')).toBeVisible();
    await blurFocus(page);
    await page.keyboard.press(`${MOD}+f`);
    const focused = page.locator('[data-shell-search]:focus, [data-page-search]:focus');
    await expect(focused).toHaveCount(1);
    await page.keyboard.type('harbor');
    await expect(focused).toHaveValue('harbor');
  });

  test("mod+b opens and closes Live's Groups panel", async ({ page }) => {
    await gotoLive(page, sourceId);
    const panel = page.getByTestId('live-groups-panel');
    await expect(panel).toBeHidden();
    await blurFocus(page);
    await page.keyboard.press(`${MOD}+b`);
    await expect(panel).toBeVisible();
    // Pressed again it closes, also from inside, where the focus is by then.
    await page.keyboard.press(`${MOD}+b`);
    await expect(panel).toBeHidden();
  });

  test('digits zap to a channel number', async ({ page }) => {
    await gotoLive(page, sourceId);
    await blurFocus(page);
    await page.keyboard.press('3');
    await expect(page.getByTestId('digit-osd')).toContainText('3');
    // Channel 3 on the mock Xtream portal.
    await expectWatching(page, 'CNN International');
    await expectPlaying(page, { advance: 1 });
  });

  test('full screen from the page lasts through a change of channel, and gives the page back', async ({ page }) => {
    const fullScreen = () => page.evaluate(() => document.fullscreenElement !== null);
    await gotoLive(page, sourceId);
    await blurFocus(page);
    await page.keyboard.press('3');
    await expectWatching(page, 'CNN International');
    await expectPlaying(page, { advance: 0.5 });
    // The channel goes on at the top of the page, and f shows it full screen from there.
    await page.keyboard.press('Escape');
    await expect(fullWindow(page).locator('video')).toHaveCount(0);
    await page.keyboard.press('f');
    await expect.poll(fullScreen).toBe(true);
    // The next channel: another one on the page's top now, under a picture that stays full screen.
    await page.keyboard.press('PageDown');
    await expectWatching(page, 'Sky News');
    await expectPlaying(page, { advance: 1 });
    expect(await fullScreen()).toBe(true);
    await page.keyboard.press('f');
    await expect.poll(fullScreen).toBe(false);
    await expect(fullWindow(page).locator('video')).toHaveCount(0);
    await expect(playerStrip(page)).toContainText('Sky News');
  });

  test('the first Escape closes the player that a press opened with a control under the pointer', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await page.goto(`/s/${sourceId}/live`);
    const watch = page.getByTestId('live-hero-watch');
    await expect(watch).toBeVisible();
    // Where the player has Favorite in this window. How far down Watch is depends on the programme's title.
    await page.addStyleTag({ content: '[data-testid="live-hero-watch"] { position: fixed !important; left: 60px !important; top: 330px !important; z-index: 99 }' });
    const pressed = (await watch.boundingBox())!;
    await watch.click();
    const favorite = fullWindow(page).locator('[data-ctl="favorite"]');
    await expect(favorite).toBeVisible();
    const under = (await favorite.boundingBox())!;
    const [x, y] = [pressed.x + pressed.width / 2, pressed.y + pressed.height / 2];
    expect(x > under.x && x < under.x + under.width && y > under.y && y < under.y + under.height, 'Favorite is under the pointer').toBe(true);
    // Longer than a tooltip takes to show.
    await page.waitForTimeout(1000);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(fullWindow(page)).toBeHidden();
    await expect(playerStrip(page)).toBeVisible();
    await playerStrip(page).getByRole('button', { name: 'Close player' }).click();
    await expect(playerStrip(page)).toBeHidden();
  });

  test('a radio station plays in the strip: the page pauses it, and shift+f gives it no window', async ({ page }) => {
    await page.goto(`/s/${sourceId}/radio`);
    const watch = page.getByTestId('live-hero').getByTestId('live-hero-watch');
    await expect(watch).toHaveText('Play');
    await watch.click();
    await expect(playerStrip(page)).toContainText(STATION);
    await expectPlaying(page, { advance: 0.5 });
    await expect(fullWindow(page)).toBeHidden();
    // It plays, so the button at the top of the page is its Pause, not a way into the window.
    await expect(watch).toHaveText('Pause');
    await watch.click();
    await expect.poll(async () => (await mediaState(page))?.paused).toBe(true);
    await expect(watch).toHaveText('Play');
    await watch.click();
    await expectPlaying(page, { advance: 0.5 });
    await blurFocus(page);
    await page.keyboard.press('Shift+F');
    await expect(watch).toHaveText('Pause');
    await expect(fullWindow(page)).toBeHidden();
  });

  test('playback keys: space/k, arrows, m, f', async ({ page }) => {
    await openMovieFromGrid(page, sourceId, MOCK_FACTS.firstMovie.title);
    await playMovieOnDetail(page);
    await blurFocus(page);
    const media = async () => (await mediaState(page))!;
    // Space and k toggle by the player's play state, which follows the media's events and so trails
    // `paused` by an event. The play control's label shows that state: a key pressed before it
    // changes would toggle the same way again.
    const playControl = fullWindow(page).locator('[data-ctl="play"]');

    // space and k toggle play/pause.
    await page.keyboard.press('Space');
    await expect.poll(async () => (await media()).paused).toBe(true);
    await expect(playControl).toHaveAttribute('aria-label', 'Play');
    await page.keyboard.press('k');
    await expect.poll(async () => (await media()).paused).toBe(false);
    // The player counts as playing from the media's 'playing' event, which can trail play();
    // a k before it would ask to play again. Wait for the clock to move.
    await expectPlaying(page, { advance: 0.2 });
    await page.keyboard.press('k');
    await expect.poll(async () => (await media()).paused).toBe(true);

    // Arrow left/right seek 10 s (while paused, so the clock does not move). The clip is
    // shorter than 10 s past t0, so the right arrow stops at the end and the left arrow,
    // from there, must land at least 10 s back (or at the start).
    const { currentTime: t0, duration } = await media();
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await media()).currentTime).toBeGreaterThanOrEqual(Math.min(t0 + 9.5, (duration ?? Infinity) - 0.5));
    const t1 = (await media()).currentTime;
    await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => (await media()).currentTime).toBeLessThanOrEqual(Math.max(0, t1 - 10) + 0.5);

    // Arrow up/down change volume by 5 %.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    const v0 = (await media()).volume;
    await page.keyboard.press('ArrowUp');
    await expect.poll(async () => Math.round(((await media()).volume - v0) * 100)).toBe(5);
    await page.keyboard.press('ArrowDown');
    await expect.poll(async () => Math.round(((await media()).volume - v0) * 100)).toBe(0);

    // m toggles mute.
    const muted0 = (await media()).muted;
    await page.keyboard.press('m');
    await expect.poll(async () => (await media()).muted).toBe(!muted0);
    await page.keyboard.press('m');
    await expect.poll(async () => (await media()).muted).toBe(muted0);

    // space resumes.
    await page.keyboard.press('Space');
    await expect.poll(async () => (await media()).paused).toBe(false);

    // f enters and leaves fullscreen, for the full window it was in.
    await page.keyboard.press('f');
    await expect(page.getByRole('button', { name: 'Exit fullscreen' }).first()).toBeAttached();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
    await page.keyboard.press('f');
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(false);
    await expect(fullWindow(page).locator('video')).toBeVisible();

    // Escape goes back to the page underneath, and the film goes on in the strip; Shift+f fills the window again.
    await page.keyboard.press('Escape');
    await expect(fullWindow(page).locator('video')).toHaveCount(0);
    await expect(page.getByTestId('vod-movie-detail')).toBeVisible();
    await expect(playerStrip(page)).toContainText(MOCK_FACTS.firstMovie.title);
    await expectPlaying(page, { advance: 0.5 });
    await page.keyboard.press('Shift+F');
    await expect(fullWindow(page).locator('video')).toBeVisible();
  });
});
