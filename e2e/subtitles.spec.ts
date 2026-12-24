import { join } from 'node:path';

import type { Locator, Page } from '@playwright/test';

import type { Settings } from '../src/api/types';
import { ensureSource, resetApp, rpc } from './helpers/api';
import { MOCK_FACTS } from './helpers/env';
import { expect, test } from './helpers/fixtures';
import { expectPlaying } from './helpers/media';
import { openMovieFromGrid, playMovieOnDetail } from './helpers/portal';
import { blurFocus, channelButton, fullWindow, gotoLive, openPlayerPanel, type PlayerPanel, wakeControls } from './helpers/ui';

// C6: subtitle files in the built-in player (load, pick, Off, a bad file), the subtitle look on
// the Subtitles settings page (live preview, saved settings) and in the player's own panel, and Shift+C.

const NAME = 'Subtitles Xtream';
const FIXTURES = join(import.meta.dirname, 'fixtures', 'subtitles');

const toast = (page: Page, text: string): Locator => page.locator('[data-toast-id]').filter({ hasText: text });

interface TrackInfo {
  label: string;
  mode: string;
  cues: number;
  firstText: string | null;
  line: number | string | null;
}

/** The video's subtitle tracks as the browser sees them. */
async function textTracks(page: Page): Promise<TrackInfo[]> {
  return page.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>('[data-player-host] video');
    if (!video) return [];
    return Array.from(video.textTracks).map((t) => {
      // A disabled track hides its cues.
      const cues = t.cues ? Array.from(t.cues) : [];
      const first = cues[0] as VTTCue | undefined;
      return { label: t.label, mode: t.mode, cues: cues.length, firstText: first?.text ?? null, line: first ? first.line : null };
    });
  });
}

/** A subtitle variable on the player host (the subtitle overlay reads them, player.css). */
async function hostVar(page: Page, name: string): Promise<string> {
  return page.evaluate((n) => document.querySelector<HTMLElement>('[data-player-host]')?.style.getPropertyValue(n) ?? '', name);
}

interface OverlayCue {
  text: string;
  color: string;
  background: string;
  fontSize: number;
  /** The font size player.css asks for at this overlay width and `scale`. */
  expectedFontSize: number;
  bottom: string;
}

/**
 * The first cue the player draws over the video, as rendered (computed style). The player draws
 * subtitles itself because Edge and WebView2 force their caption theme on native cues.
 */
async function overlayCue(page: Page, scale: number): Promise<OverlayCue | null> {
  return page.evaluate((k) => {
    const box = document.querySelector<HTMLElement>('[data-player-host] [data-subtitle-overlay]');
    const cue = box?.querySelector<HTMLElement>('.player-sub-cue');
    if (!box || !cue) return null;
    const css = getComputedStyle(cue);
    const base = Math.min(28, Math.max(14, box.clientWidth * 0.024));
    return {
      text: cue.innerText,
      color: css.color,
      background: css.backgroundColor,
      fontSize: Number.parseFloat(css.fontSize),
      expectedFontSize: base * k,
      bottom: box.querySelector<HTMLElement>('.player-subs-line')?.style.bottom ?? '',
    };
  }, scale);
}

/** The subtitle tracks to choose from, in the full window's Subtitles and audio panel. */
const choices = (panel: Locator): Locator => panel.getByRole('group', { name: 'Subtitles', exact: true });
const choice = (panel: Locator, name: string): Locator => choices(panel).getByRole('button', { name, exact: true });

/** Clicks "Load subtitle file…" and answers the browser's file chooser with `file`. */
async function loadFile(page: Page, file: string): Promise<Locator> {
  const panel = await openPlayerPanel(page, 'Subtitles and audio');
  const chooser = page.waitForEvent('filechooser');
  await panel.getByTestId('subtitle-load').click();
  await (await chooser).setFiles(join(FIXTURES, file));
  return panel;
}

test.describe.serial('subtitles', () => {
  let sourceId: string;

  test.beforeAll(async ({ request }) => {
    await resetApp(request);
    sourceId = (await ensureSource(request, 'xtream', NAME)).id;
    await rpc<Settings>(request, 'settings.update', {
      patch: { subtitleSize: 'medium', subtitleColor: 'white', subtitleBackground: 'box', subtitlePosition: 0 },
    });
  });

  test('the Subtitles settings page previews and saves the subtitle look', async ({ page, request }) => {
    // The news of each change comes in late, as it does over a network, after the next change is on screen.
    await page.routeWebSocket(/\/api\/events/, (ws) => {
      const server = ws.connectToServer();
      server.onMessage((message) => void setTimeout(() => ws.send(message), 150));
    });
    await page.goto('/settings/subtitles');
    const preview = page.getByTestId('subtitle-preview');
    await expect(preview).toBeVisible();
    const line = page.getByTestId('subtitle-preview-line');
    await expect(line).toHaveCSS('color', 'rgb(255, 255, 255)');

    await page.getByTestId('subtitle-size').getByRole('radio', { name: 'Large', exact: true }).click();
    await page.getByTestId('subtitle-color').getByRole('radio', { name: 'Yellow' }).click();
    await expect(line).toHaveCSS('color', 'rgb(255, 230, 0)');
    await page.getByTestId('subtitle-background').getByRole('radio', { name: 'Solid' }).click();
    await expect(line).toHaveCSS('background-color', 'rgb(0, 0, 0)');

    // Keyboard: arrows move along a radio group.
    const sizes = page.getByTestId('subtitle-size');
    await sizes.getByRole('radio', { name: 'Large', exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(sizes.getByRole('radio', { name: 'Extra large' })).toBeFocused();
    await expect(sizes.getByRole('radio', { name: 'Extra large' })).toHaveAttribute('aria-checked', 'true');

    // The slider previews while it moves and saves when the key is released.
    const slider = page.getByTestId('subtitle-position');
    await slider.focus();
    const value = page.getByTestId('subtitle-position-value');
    for (let i = 1; i <= 5; i++) {
      await page.keyboard.press('ArrowRight');
      await expect(value).toHaveText(`Raised ${i}%`);
      // About as fast as a person taps. No news of an earlier tap takes the thumb back.
      await page.waitForTimeout(120);
      expect(await value.textContent()).toBe(`Raised ${i}%`);
    }

    await expect
      .poll(async () => {
        const s = await rpc<Settings>(request, 'settings.get');
        return [s.subtitleSize, s.subtitleColor, s.subtitleBackground, s.subtitlePosition];
      })
      .toEqual(['xlarge', 'yellow', 'solid', 5]);
  });

  test('a loaded SRT file shows as a track, can be switched off, and is placed at the saved position', async ({ page }) => {
    await openMovieFromGrid(page, sourceId, MOCK_FACTS.firstMovie.title);
    await playMovieOnDetail(page);

    // The player takes the saved look from the settings page.
    await expect.poll(() => hostVar(page, '--sub-color')).toBe('#FFE600');
    await expect.poll(() => hostVar(page, '--sub-scale')).toBe('1.5');
    await expect.poll(() => hostVar(page, '--sub-bg')).toBe('rgb(0 0 0)');

    await expect(await openPlayerPanel(page, 'Subtitles and audio')).toContainText('This stream has no subtitles of its own.');
    const panel = await loadFile(page, 'sample.srt');
    await expect(toast(page, 'Showing subtitles from sample.srt')).toBeVisible();
    // The panel stays open for the next pick, with the file chosen; put away, it leaves the picture its size.
    await expect(choice(panel, 'sample.srt')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    // The browser keeps the cues on a hidden track; the player draws them in the saved look.
    await expect
      .poll(() => textTracks(page))
      .toEqual([{ label: 'sample.srt', mode: 'hidden', cues: 3, firstText: 'First subtitle line\nwith a second line', line: 85 }]);
    await expect.poll(async () => (await overlayCue(page, 1.5))?.text).toBe('First subtitle line\nwith a second line');
    const drawn = (await overlayCue(page, 1.5))!;
    expect(drawn.color).toBe('rgb(255, 230, 0)');
    expect(drawn.background).toBe('rgb(0, 0, 0)');
    expect(Math.abs(drawn.fontSize - drawn.expectedFontSize)).toBeLessThan(0.6);
    expect(drawn.fontSize).toBeGreaterThanOrEqual(21);
    // Raised 5%: the line's bottom edge sits at 100 - cueLine(5) = 15% of the picture.
    expect(drawn.bottom).toBe('15%');

    await openPlayerPanel(page, 'Subtitles and audio');
    await choice(panel, 'Off').click();
    await expect.poll(async () => (await textTracks(page)).map((t) => t.mode)).toEqual(['disabled']);
    await expect.poll(() => overlayCue(page, 1.5)).toBeNull();

    // Shift+C opens the same panel from the keyboard.
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await blurFocus(page);
    await page.keyboard.press('Shift+C');
    await expect(choice(panel, 'Off')).toHaveAttribute('aria-pressed', 'true');
    await choice(panel, 'sample.srt').click();
    await expect.poll(async () => (await textTracks(page)).map((t) => t.mode)).toEqual(['hidden']);
    await expect.poll(async () => (await overlayCue(page, 1.5))?.color).toBe('rgb(255, 230, 0)');

    // The Subtitles pill turns them off and on again with one press.
    await page.keyboard.press('Escape');
    await wakeControls(page);
    const pill = fullWindow(page).getByTestId('cine-actions').getByRole('button', { name: 'Subtitles', exact: true });
    await expect(pill).toHaveAttribute('aria-pressed', 'true');
    await pill.click();
    await expect.poll(() => overlayCue(page, 1.5)).toBeNull();
    await expect(pill).toHaveAttribute('aria-pressed', 'false');
    await pill.click();
    await expect.poll(async () => (await overlayCue(page, 1.5))?.color).toBe('rgb(255, 230, 0)');
  });

  test('WebVTT and ASS files load; a file without subtitles says why', async ({ page }) => {
    await openMovieFromGrid(page, sourceId, MOCK_FACTS.firstMovie.title);
    await playMovieOnDetail(page);

    await loadFile(page, 'sample.vtt');
    await expect(toast(page, 'Showing subtitles from sample.vtt')).toBeVisible();

    await loadFile(page, 'sample.ass');
    await expect(toast(page, 'Showing subtitles from sample.ass')).toBeVisible();
    await expect
      .poll(async () => (await textTracks(page)).map((t) => [t.label, t.mode, t.cues]))
      .toEqual([
        ['sample.vtt', 'disabled', 0],
        ['sample.ass', 'hidden', 2],
      ]);
    // ASS override tags are gone; \N is a line break.
    expect((await textTracks(page))[1]?.firstText).toBe('Styled line\nsecond row');

    await loadFile(page, 'broken.srt');
    const failed = toast(page, "Couldn't load broken.srt");
    await expect(failed).toBeVisible();
    await expect(failed).toContainText('The file has no subtitle lines that can be read.');
    await expect.poll(async () => (await textTracks(page)).length).toBe(2);
  });

  test("the player's panel changes the subtitle look in place", async ({ page, request }) => {
    await openMovieFromGrid(page, sourceId, MOCK_FACTS.firstMovie.title);
    await playMovieOnDetail(page);
    const style = (await openPlayerPanel(page, 'Subtitles and audio')).getByTestId('subtitle-style-menu');
    await expect(style).toBeVisible();
    await style.getByRole('radio', { name: 'Cyan' }).click();
    await expect.poll(() => hostVar(page, '--sub-color')).toBe('#00E5FF');
    await expect.poll(async () => (await rpc<Settings>(request, 'settings.get')).subtitleColor).toBe('cyan');
  });

  for (const vp of [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
    { width: 1100, height: 720 },
  ]) {
    test(`at ${vp.width} px every tab of the player's panel is within the window, down to its last control`, async ({ page }) => {
      await page.setViewportSize(vp);
      await gotoLive(page, sourceId);
      await channelButton(page, 'BBC One').click();
      await expectPlaying(page, { advance: 1 });
      const inWindow = async (what: Locator, name: string): Promise<void> => {
        const r = (await what.boundingBox())!;
        expect(r.x, `${name}: start`).toBeGreaterThanOrEqual(-0.5);
        expect(r.y, `${name}: top`).toBeGreaterThanOrEqual(-0.5);
        expect(r.x + r.width, `${name}: end`).toBeLessThanOrEqual(vp.width + 0.5);
        expect(r.y + r.height, `${name}: foot`).toBeLessThanOrEqual(vp.height + 0.5);
      };
      const tabs: PlayerPanel[] = ['Channels', 'Up next', 'Subtitles and audio', 'More'];
      for (const tab of tabs) {
        const panel = await openPlayerPanel(page, tab);
        // The sheet rises into place: measure it at rest.
        await panel.evaluate(async (m) => {
          await Promise.allSettled(m.getAnimations({ subtree: true }).map((a) => a.finished));
        });
        await inWindow(panel, tab);
        // A phone's row of tabs scrolls sideways: each comes into view whole.
        for (const name of tabs) {
          const other = panel.getByRole('tab', { name, exact: true });
          await other.scrollIntoViewIfNeeded();
          await inWindow(other, `${tab}, its tab ${name}`);
        }
        // Taller content scrolls inside the sheet: its last control can be reached and pressed.
        const last = panel.getByRole('button').or(panel.getByRole('slider')).last();
        await last.scrollIntoViewIfNeeded();
        await inWindow(last, `${tab}, its last control`);
      }
      // Off is on screen and takes a click.
      const panel = await openPlayerPanel(page, 'More');
      await panel.getByRole('group', { name: 'Sleep timer' }).getByRole('button', { name: '15 min' }).click();
      await panel.getByRole('group', { name: 'Sleep timer' }).getByRole('button', { name: 'Off' }).click();
      await expect(panel.getByRole('group', { name: 'Sleep timer' }).getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
    });
  }
});
