import AxeBuilder from '@axe-core/playwright';
import type { APIRequestContext, Locator, Page } from '@playwright/test';

import type { ChannelEdit, GuideSearchHit, RecordingCapabilities, RecordingRule, Source } from '../src/api/types';
import { ensureSource, resetApp, rpc } from './helpers/api';
import { expect, test } from './helpers/fixtures';
import { settle } from './helpers/layout';
import { expectPlaying, resumeRecord } from './helpers/media';
import { blurFocus, fullWindow, playerStrip } from './helpers/ui';

// The guide against the mock M3U and its XMLTV (three days of programmes whose titles repeat
// across slots and channels): the URL-backed window with back and forward, Jump to date and
// time, guide search, Record series from a search hit, and the chosen programme on top.

const NAME = 'Guide M3U';

let source: Source;

async function seriousViolations(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']).analyze();
  return result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.impact} ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')} (${v.nodes[0]?.any[0]?.message ?? v.nodes[0]?.all[0]?.message ?? ''})`);
}

const searchable = (request: APIRequestContext, from: Source) =>
  expect
    .poll(async () => (await rpc<GuideSearchHit[]>(request, 'epg.search', { sourceId: from.id, query: 'news' })).length, { timeout: 30_000 })
    .toBeGreaterThan(0);

test.describe.serial('guide: window, jump, search, series', () => {
  test.beforeAll(async ({ request }) => {
    await resetApp(request);
    source = await ensureSource(request, 'm3u', NAME);
    // The playlist's url-tvg guide is fetched in the background; wait until search sees it.
    await searchable(request, source);
  });

  const gotoGuide = async (page: Page, from = source) => {
    await page.goto(`/epg?source=${encodeURIComponent(from.id)}`);
    await expect(page.getByTestId('epg-grid')).toBeVisible();
  };
  /** The day on screen, with its time range for a screen reader; a press opens Jump to date and time. */
  const windowLabel = (page: Page) => page.getByTestId('guide-window');
  /** The search is as narrow as its icon until it is pressed. */
  const openSearch = async (page: Page) => {
    const field = page.getByRole('searchbox', { name: 'Search the guide' });
    await field.click();
    await expect(field).toBeFocused();
    return field;
  };
  const atOf = (url: string) => new URL(url).searchParams.get('at');
  // textContent, as toHaveText reads it: innerText breaks the line before the sr-only ", Jump to date and time".
  const labelOf = async (page: Page) => ((await windowLabel(page).textContent()) ?? '').trim();

  test('the window lives in the URL: Later, Jump, back and forward', async ({ page }) => {
    // The live window's label moves on at every :00 and :30; a test that crossed one would
    // compare two different "now" windows. Timers keep running.
    await page.clock.setFixedTime(Date.now());
    await gotoGuide(page);
    const label0 = await labelOf(page);
    expect(atOf(page.url())).toBeNull();

    await page.getByRole('button', { name: 'Later', exact: true }).click();
    await expect(windowLabel(page)).not.toHaveText(label0);
    const label1 = await labelOf(page);
    const at1 = atOf(page.url());
    expect(at1).toMatch(/^\d+$/);

    // `t` opens Jump to date and time; tomorrow at the last slot of the day (always after `at1`).
    await blurFocus(page);
    await page.keyboard.press('t');
    const dialog = page.getByTestId('guide-jump');
    await expect(dialog).toBeVisible();
    const days = dialog.getByTestId('guide-jump-day');
    await expect(days).toHaveCount(16);
    await expect(days.nth(2)).toContainText(/today/i);
    await days.nth(3).click();
    await expect(days.nth(3)).toHaveAttribute('aria-checked', 'true');
    const time = dialog.getByRole('combobox', { name: 'Time' });
    await time.selectOption({ index: (await time.locator('option').count()) - 1 });
    await dialog.getByTestId('guide-jump-go').click();
    await expect(dialog).toBeHidden();
    // The window label names the day as a date ("Thu, Oct 15"), the way formatDay writes it.
    const tomorrow = await page.evaluate(() => {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      return new Intl.DateTimeFormat('en', { weekday: 'short', day: 'numeric', month: 'short' }).format(d);
    });
    await expect(windowLabel(page)).toContainText(tomorrow);
    const at2 = atOf(page.url());
    expect(Number(at2)).toBeGreaterThan(Number(at1));
    const label2 = await labelOf(page);

    await page.goBack();
    await expect(windowLabel(page)).toHaveText(label1);
    expect(atOf(page.url())).toBe(at1);
    await page.goBack();
    await expect(windowLabel(page)).toHaveText(label0);
    expect(atOf(page.url())).toBeNull();
    await page.goForward();
    await page.goForward();
    await expect(windowLabel(page)).toHaveText(label2);
    expect(atOf(page.url())).toBe(at2);

    // A shared link opens the same window.
    await page.goto(`/epg?source=${encodeURIComponent(source.id)}&at=${at2}`);
    await expect(windowLabel(page)).toHaveText(label2);

    // The window label opens the dialog too; Now returns to the live window.
    await windowLabel(page).click();
    await expect(dialog).toBeVisible();
    await dialog.getByTestId('guide-jump-now').click();
    await expect(dialog).toBeHidden();
    await expect(windowLabel(page)).toHaveText(label0);
    expect(atOf(page.url())).toBeNull();
  });

  test('search finds programmes by day; picking one moves the grid and marks the channel', async ({ page }) => {
    await gotoGuide(page);
    await blurFocus(page);
    await page.keyboard.press('/');
    const field = page.getByRole('searchbox', { name: 'Search the guide' });
    await expect(field).toBeFocused();

    await field.fill('n');
    const panel = page.getByTestId('guide-search-panel');
    await expect(panel).toHaveAttribute('data-state', 'hint');
    await field.fill('news');
    await expect(panel).toHaveAttribute('data-state', 'results');
    await expect(panel.getByTestId('guide-search-day').first()).toBeVisible();
    const hits = panel.getByTestId('guide-search-hit');
    expect(await hits.count()).toBeGreaterThan(0);

    await field.fill('zzzz no such programme');
    await expect(panel).toHaveAttribute('data-state', 'empty');
    await expect(panel).toContainText('Nothing matches “zzzz no such programme”');

    // Pick a hit that has not started: the grid moves to it.
    await field.fill('news');
    await expect(panel).toHaveAttribute('data-state', 'results');
    // One element, read and pressed: the list is drawn in batches, so its last hit is another one a moment later.
    const later = (await hits.filter({ hasNot: page.getByTestId('guide-search-watch') }).last().locator('[data-hit]').elementHandle())!;
    const channel = (await later.getAttribute('aria-label'))!.split(', ').at(-2)!;
    await later.click();
    await expect(panel).toBeHidden();
    await expect.poll(() => atOf(page.url())).toMatch(/^\d+$/);
    const marked = page.locator('[data-highlighted]');
    await expect(marked).toHaveCount(1);
    await expect(marked).toContainText(channel);

    // Escape closes the panel first, then clears the field.
    await field.focus();
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(field).toHaveValue('news');
    await page.keyboard.press('Escape');
    await expect(field).toHaveValue('');
  });

  test('Record series from a search hit adds a rule once', async ({ page, request }) => {
    const caps = await rpc<RecordingCapabilities>(request, 'recordings.capabilities');
    test.skip(!caps.supported, 'recording is not available on this machine');

    // The playlist's channels are HLS, which the server does not record; the Xtream ones are MPEG-TS.
    const xtream = await ensureSource(request, 'xtream', 'Guide Xtream');
    await searchable(request, xtream);
    await gotoGuide(page, xtream);
    const field = await openSearch(page);
    await field.fill('news');
    const panel = page.getByTestId('guide-search-panel');
    await expect(panel).toHaveAttribute('data-state', 'results');
    const hit = panel.getByTestId('guide-search-hit').first();
    const title = (await hit.locator('[data-hit]').getAttribute('aria-label'))!.split(', ')[0]!;

    await hit.getByTestId('program-record-series').click();
    const confirm = page.getByTestId('series-confirm');
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText(title);
    await confirm.getByTestId('series-confirm-ok').click();
    await expect(confirm).toBeHidden();
    // The toast itself; the sr-only live region repeats its text.
    await expect(page.locator('[data-toast-id]').filter({ hasText: `Recording every “${title}”` })).toBeVisible();

    const rules = await rpc<RecordingRule[]>(request, 'recordings.rules');
    expect(rules.filter((r) => r.title === title)).toHaveLength(1);
    // The same hit now shows the series as on.
    await expect(hit.getByTestId('program-record-series')).toHaveAttribute('aria-pressed', 'true');

    for (const r of rules) await rpc(request, 'recordings.removeRule', { id: r.id, keepScheduled: false });
    await rpc(request, 'sources.remove', { id: xtream.id });
  });

  // At 390 px nothing may run off the screen: the scope and Now stand in the row of tools, the other
  // days are a swipe along it, and the header holds the search and the rarer tools.
  test('on a phone the tools, the day and the search panel stay on screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoGuide(page);
    const inside = async (loc: Locator) => {
      const box = (await loc.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(-0.5);
      expect(box.x + box.width).toBeLessThanOrEqual(390.5);
    };
    const time = page.getByTestId('guide-time');
    await inside(page.getByTestId('guide-scope'));
    await inside(time);
    await inside(time.getByRole('button', { name: 'Now', exact: true }));
    // Every day can be brought into view, and none of them widens the page.
    const days = time.getByRole('button');
    for (let i = 0; i < (await days.count()); i++) {
      await days.nth(i).scrollIntoViewIfNeeded();
      await inside(days.nth(i));
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    // The day on screen, and a jump to any other, from the header's menu.
    await page.getByRole('button', { name: 'More actions', exact: true }).click();
    const menu = page.getByRole('menu');
    await inside(menu);
    await menu.getByRole('menuitem', { name: /^Jump to date and time/ }).click();
    const dialog = page.getByTestId('guide-jump');
    await expect(dialog).toBeVisible();
    await inside(dialog);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    const field = await openSearch(page);
    await field.fill('news');
    const panel = page.getByTestId('guide-search-panel');
    await expect(panel).toHaveAttribute('data-state', 'results');
    await inside(field);
    await inside(panel);
  });

  // Review round 1 (C2): the guide's channel rows had no menu, so rename and hide were missing there.
  test('a channel row’s menu renames the channel, by right click and from the keyboard', async ({ page, request }) => {
    await rpc(request, 'channels.reset', { sourceId: source.id });
    await gotoGuide(page);
    const cell = page.locator('[data-channel-row="0"]');
    // The cell also holds the number and the logo's initials; the name is its two-line span
    // (line-clamp-2 since a900090e gave guide channel names two lines; it was a truncating span).
    const nameSpan = cell.locator('span.line-clamp-2');
    const name = ((await nameSpan.textContent()) ?? '').trim();
    expect(name).not.toBe('');

    await cell.click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu).toHaveAttribute('aria-label', name);
    for (const item of ['Play', 'Add to list…', 'Rename…', 'Hide channel']) await expect(menu.getByRole('menuitem', { name: item, exact: true })).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Rename…', exact: true }).click();
    const dialog = page.getByTestId('channel-rename-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('channel-rename-input')).toHaveValue(name);
    await dialog.getByTestId('channel-rename-input').fill('Guide Desk');
    await page.getByTestId('channel-rename-save').click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(async () => (await rpc<ChannelEdit[]>(request, 'channels.edits', { sourceId: source.id })).find((e) => e.originalName === name)?.name)
      .toBe('Guide Desk');
    await expect(nameSpan).toHaveText('Guide Desk');

    // The keyboard's way in: the context-menu key in the grid opens the cursor row's menu.
    await cell.focus();
    await page.keyboard.press('Shift+F10');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Rename…', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();

    await rpc(request, 'channels.reset', { sourceId: source.id });
  });

  // The top of the page is about one programme: the one chosen with a press or the keyboard, never
  // the one the pointer happens to be over.
  test('the top shows the chosen programme, plays its channel and gives the rows its room', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoGuide(page);
    const grid = page.getByTestId('epg-grid');
    const top = page.getByTestId('guide-top');
    const title = top.getByTestId('guide-top-title');
    const onNow = (row: number) => page.locator(`button[data-cell-row="${row}"][data-when="now"]`);
    const titleOf = async (cell: Locator) => (await cell.getAttribute('title')) ?? '';

    // Nothing chosen yet: what is on now on the first channel.
    await expect(onNow(0)).toHaveCount(1);
    const first = await titleOf(onNow(0));
    await expect(title).toHaveText(first);

    // The pointer brings a cell's quick action, and leaves the top alone. At the widest scale a
    // half hour has room for that button.
    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: 'More actions', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Zoom in', exact: true }).click();
    }
    await page.locator('button[data-cell-row="2"][data-when="future"]').first().hover();
    await expect(page.getByTestId('guide-quick-action')).toBeVisible();
    await expect(title).toHaveText(first);

    // So does another day on screen: the top stays with what is on now.
    const days = page.getByTestId('guide-time');
    await days.getByRole('button', { name: 'Tomorrow', exact: true }).click();
    await expect(windowLabel(page)).toContainText('Tomorrow');
    await expect(onNow(0)).toHaveCount(0);
    await expect(grid.locator('button[data-start]').first()).toBeVisible();
    await expect(title).toHaveText(first);
    await days.getByRole('button', { name: 'Now', exact: true }).click();
    await expect(onNow(0)).toHaveCount(1);

    // The keyboard cursor on the second channel's current programme.
    await page.mouse.move(1, 1);
    const channel = ((await page.locator('[data-channel-row="1"] span.line-clamp-2').textContent()) ?? '').trim();
    expect(channel).not.toBe('');
    await onNow(1).focus();
    await expect(title).toHaveText(await titleOf(onNow(1)));
    await expect(top.getByTestId('guide-top-facts')).toContainText(channel);
    // The XMLTV description of that programme.
    await expect(top.getByTestId('guide-top-description')).not.toBeEmpty();

    // Watch live plays that channel in the full window, and Escape leads back to the page.
    await top.getByRole('button', { name: 'Watch live', exact: true }).click();
    await expect(fullWindow(page)).toBeVisible();
    await expectPlaying(page, { advance: 1 });
    const rec = await resumeRecord(page);
    expect(rec?.source.isLive).toBe(true);
    expect(rec?.source.title).toBe(channel);
    await page.keyboard.press('Escape');
    await expect(playerStrip(page)).toBeVisible();
    await expect(page.locator('[data-channel-row="1"]').getByTestId('guide-playing-mark')).toBeVisible();

    // Another programme chosen: what plays stays in sight, small, and a press gives it the window again.
    const corner = top.getByTestId('guide-corner');
    await expect(corner).toHaveCount(0);
    await onNow(0).focus();
    await expect(title).toHaveText(await titleOf(onNow(0)));
    await expect(corner).toBeVisible();
    await expectPlaying(page, { advance: 1 });
    await corner.getByRole('button').click();
    await expect(fullWindow(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(playerStrip(page)).toBeVisible();

    // Scrolled down, the rows take most of the top's room; back at the first row it has it again.
    const height = async () => (await grid.boundingBox())!.height;
    const before = await height();
    await grid.evaluate((el) => { el.scrollTop = 400; });
    await expect.poll(height).toBeGreaterThan(before + 100);
    await expect(title).toHaveText(await titleOf(onNow(0)));
    await grid.evaluate((el) => { el.scrollTop = 0; });
    await expect.poll(height).toBe(before);

    // A narrow or short window keeps whole rows in view under the top.
    for (const size of [
      { width: 760, height: 800 },
      { width: 1280, height: 690 },
    ]) {
      await page.setViewportSize(size);
      await expect(title, `${size.width}x${size.height}`).toBeVisible();
      await expect
        .poll(
          () => grid.evaluate((el) => {
            const foot = Math.min(el.getBoundingClientRect().bottom, document.querySelector('[role=region][aria-label="Now playing"]')?.getBoundingClientRect().top ?? innerHeight);
            return [...el.querySelectorAll('[data-channel-row]')].filter((row) => row.getBoundingClientRect().bottom <= foot).length;
          }),
          { message: `whole rows at ${size.width}x${size.height}` },
        )
        .toBeGreaterThanOrEqual(3);
    }
  });

  // What the app-wide sweeps do not open: they have the page and its search panel (a11y.spec.ts, a11y-rtl.spec.ts).
  test('the pickers, the menus, the details and the cells under the pointer pass the accessibility checker', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoGuide(page);
    const cell = (row: number, when: 'past' | 'now' | 'future') => page.locator(`button[data-cell-row="${row}"][data-when="${when}"]`).first();
    const failures: string[] = [];
    const check = async (state: string) => {
      // Fills and panels fade in: a colour on its way there is not the one a person reads.
      await settle(page);
      for (const v of await seriousViolations(page)) failures.push(`${state}: ${v}`);
    };
    const checkAndClose = async (state: string, box: Locator) => {
      await expect(box).toBeVisible();
      await check(state);
      await page.keyboard.press('Escape');
      await expect(box).toBeHidden();
    };

    await cell(1, 'now').hover();
    await check('the pointer on what is on now');
    await page.getByTestId('guide-scope').click();
    await checkAndClose('the channel picker', page.getByTestId('guide-scope-popover'));
    await page.getByRole('button', { name: 'More actions', exact: true }).click();
    await checkAndClose('the tools menu', page.getByRole('menu'));
    await cell(1, 'now').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Details', exact: true }).click();
    await checkAndClose('the details', page.getByTestId('program-details'));
    await blurFocus(page);
    await page.keyboard.press('t');
    await checkAndClose('Jump to date and time', page.getByTestId('guide-jump'));

    // With a genre chosen the cells of the others step back, and come forward under the pointer.
    const genre = page.getByRole('combobox', { name: 'Filter by genre' });
    await genre.click();
    await expect(page.getByRole('listbox')).toBeVisible();
    await check('the genre picker');
    await page.getByRole('option', { name: 'Movies', exact: true }).click();
    const chip = page.getByTestId('guide-genre-active');
    await expect(chip).toBeVisible();
    await cell(1, 'now').hover();
    await check('the pointer on a programme of another genre');
    await chip.click();
    await expect(chip).toBeHidden();

    await page.getByRole('button', { name: 'Earlier', exact: true }).click();
    await cell(1, 'past').hover();
    await check('the pointer on what is over');

    // On a phone the first press opens the details, as a sheet.
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoGuide(page);
    await cell(1, 'now').click();
    await checkAndClose('the details on a phone', page.getByTestId('program-details'));
    await page.getByRole('button', { name: 'More actions', exact: true }).click();
    await checkAndClose('the header menu on a phone', page.getByRole('menu'));

    expect(failures, 'axe serious/critical violations').toEqual([]);
  });
});
