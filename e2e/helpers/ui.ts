import { expect, type Locator, type Page } from '@playwright/test';

import type { EpgSourceStatus, Source } from '../../src/api/types';
import { listSources, rpc } from './api';
import { M3U_URL, STALKER, XTREAM } from './env';

/** The add-source dialog with its form, opened from the Sources page ("Enter the details myself"). */
export async function openAddSourceDialog(page: Page): Promise<Locator> {
  await page.goto('/sources');
  await expect(page.getByTestId('sources-page')).toBeVisible();
  await page.getByTestId('sources-add').click();
  const dialog = page.getByRole('dialog', { name: 'Add a source' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * Submits the add-source dialog and waits for the import to finish: the dialog
 * closes on success; on failure the dialog shows `add-source-error`, which this
 * turns into a test failure with the message. Returns the new source.
 */
export async function submitAndWaitForImport(page: Page, dialog: Locator, name: string): Promise<Source> {
  await page.getByTestId('add-source-submit').click();
  const error = page.getByTestId('add-source-error');
  await expect
    .poll(
      async () => {
        if (await error.isVisible()) throw new Error(`import failed: ${await error.innerText()}`);
        return dialog.isVisible();
      },
      { timeout: 90_000, message: 'add-source dialog should close when the import is done' },
    )
    .toBe(false);
  const source = (await listSources(page.request)).find((s) => s.name === name);
  if (!source) throw new Error(`source "${name}" not in sources.list after import`);
  expect(source.lastError, `import error for ${name}`).toBeFalsy();
  expect(source.lastRefreshAt, `${name} has a refresh timestamp`).toBeTruthy();
  return source;
}

/**
 * The very first source added on the Sources page opens on its own content (SS-6; SourcesPage's
 * closeAdd, since 63b7cc53): a source with channels lands on its Live TV, one click from playing.
 * Its card is then a visit back to the Sources page away (gotoSources).
 */
export async function expectFirstSourceOpened(page: Page, source: Source): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`/s/${escapeRe(source.id)}/live$`));
  await expect(page.getByTestId('live-page')).toBeVisible();
}

/** The Sources page, with its cards. */
export async function gotoSources(page: Page): Promise<void> {
  await page.goto('/sources');
  await expect(page.getByTestId('sources-page')).toBeVisible();
}

/** Name first: the URL field suggests a name on blur only while the name is untouched. Its label also says "optional". */
async function fillName(dialog: Locator, name: string): Promise<void> {
  await dialog.getByRole('textbox', { name: /^Name/ }).fill(name);
}

export async function addM3uFromUrl(page: Page, name: string, url: string = M3U_URL): Promise<Source> {
  const dialog = await openAddSourceDialog(page);
  await dialog.getByRole('tab', { name: 'M3U playlist' }).click();
  await fillName(dialog, name);
  await dialog.getByRole('tab', { name: 'URL' }).click();
  await dialog.getByRole('textbox', { name: 'Playlist URL' }).fill(url);
  return submitAndWaitForImport(page, dialog, name);
}

export async function addM3uFromText(page: Page, name: string, text: string): Promise<Source> {
  const dialog = await openAddSourceDialog(page);
  await dialog.getByRole('tab', { name: 'M3U playlist' }).click();
  await fillName(dialog, name);
  await dialog.getByRole('tab', { name: 'Paste' }).click();
  await dialog.getByRole('textbox', { name: /playlist/i }).fill(text);
  // The preview parses the pasted text before submit.
  await expect(dialog.getByTestId('preview-channel-count')).toBeVisible();
  return submitAndWaitForImport(page, dialog, name);
}

export async function addM3uFromFile(page: Page, name: string, file: { name: string; buffer: Buffer }): Promise<Source> {
  const dialog = await openAddSourceDialog(page);
  await dialog.getByRole('tab', { name: 'M3U playlist' }).click();
  await fillName(dialog, name);
  await dialog.getByRole('tab', { name: 'File' }).click();
  await dialog.getByTestId('m3u-file-input').setInputFiles({ name: file.name, mimeType: 'audio/x-mpegurl', buffer: file.buffer });
  await expect(dialog.getByText(file.name)).toBeVisible();
  await expect(dialog.getByTestId('preview-channel-count')).toBeVisible();
  return submitAndWaitForImport(page, dialog, name);
}

export async function addXtream(page: Page, name: string): Promise<Source> {
  const dialog = await openAddSourceDialog(page);
  await dialog.getByRole('tab', { name: 'Xtream Codes' }).click();
  await fillName(dialog, name);
  await dialog.getByRole('textbox', { name: 'Server URL' }).fill(XTREAM.serverUrl);
  await dialog.getByRole('textbox', { name: 'Username', exact: true }).fill(XTREAM.username);
  await dialog.getByRole('textbox', { name: 'Password', exact: true }).fill(XTREAM.password);
  return submitAndWaitForImport(page, dialog, name);
}

export async function addStalker(page: Page, name: string): Promise<Source> {
  const dialog = await openAddSourceDialog(page);
  await dialog.getByRole('tab', { name: 'Stalker portal' }).click();
  await fillName(dialog, name);
  await dialog.getByRole('textbox', { name: 'Portal URL' }).fill(STALKER.portalUrl);
  await dialog.getByRole('textbox', { name: 'MAC address' }).fill(STALKER.macAddress);
  return submitAndWaitForImport(page, dialog, name);
}

/** The channels on Live: one list for an open group, one for each group where all channels show. */
export function channelList(page: Page): Locator {
  return page.getByTestId('channel-list');
}

/** Accessible name of a channel's button: "<number>, <name>, now: ...". */
export function channelName(name: string): RegExp {
  return new RegExp(`^(\\d+, )?${escapeRe(name)}(,|$)`);
}

/** A channel's button on Live, on a card or a line. */
export function channelButton(page: Page, name: string | RegExp): Locator {
  return channelList(page).getByRole('button', { name: typeof name === 'string' ? channelName(name) : name });
}

/** The player when it fills the window. */
export function fullWindow(page: Page): Locator {
  return page.locator('[data-player-window-layer]');
}

/** The full window's controls are up, or away: they leave by themselves, and any move brings them back. */
export async function expectControls(page: Page, state: 'shown' | 'hidden'): Promise<void> {
  await expect(fullWindow(page).locator('[data-cinema]')).toHaveAttribute('data-chrome', state, { timeout: 10_000 });
}

/** Moves the pointer over the picture of the full window, which brings its controls up. */
export async function wakeControls(page: Page): Promise<void> {
  const { width, height } = page.viewportSize()!;
  await page.mouse.move(width / 2, height / 3);
  await page.mouse.move(width / 2 + 8, height / 3 + 8);
  await expectControls(page, 'shown');
}

export type PlayerPanel = 'Channels' | 'Up next' | 'Episodes' | 'More like this' | 'Subtitles and audio' | 'More';

/** Opens the panel at the foot of the full window at one of its tabs, and returns what the tab shows. */
export async function openPlayerPanel(page: Page, tab: PlayerPanel): Promise<Locator> {
  const panel = fullWindow(page).getByTestId('player-panel');
  if (!(await panel.isVisible())) {
    await wakeControls(page);
    await fullWindow(page).getByRole('button', { name: 'More', exact: true }).click();
  }
  const pick = panel.getByRole('tab', { name: tab, exact: true });
  await pick.click();
  await expect(pick).toHaveAttribute('aria-selected', 'true');
  return panel;
}

/** The strip along the foot of the window: what plays, while a page is on show. */
export function playerStrip(page: Page): Locator {
  return page.getByRole('region', { name: 'Now playing' });
}

/** The window plays the channel `name`: it stands over its programme, or is the title where there is no guide. */
export async function expectWatching(page: Page, name: string): Promise<void> {
  await expect(fullWindow(page).getByTestId('now-playing').getByText(name, { exact: true }).first()).toBeVisible();
}

/** The "Player" region of the live view (stage + EPG ribbon). */
export function playerRegion(page: Page): Locator {
  return page.getByRole('region', { name: 'Player' });
}

export async function gotoLive(page: Page, sourceId: string, categoryId?: string): Promise<void> {
  await page.goto(categoryId ? `/s/${sourceId}/live/${categoryId}` : `/s/${sourceId}/live`);
  await expect(page.getByTestId('live-page')).toBeVisible();
  await expect(channelList(page).getByRole('listitem').first()).toBeVisible();
}

/** Live's chips: all channels, favorites, the groups, and the user's own lists, which open on Live too. */
export async function liveListsSection(page: Page): Promise<Locator> {
  const chips = page.getByTestId('live-chips');
  await expect(chips).toBeVisible();
  return chips;
}

/** From a source's Movies or Shows page, opens all its titles: the first of the category chips. */
export async function openAllTitlesGrid(page: Page, kind: 'movie' | 'series' = 'movie'): Promise<void> {
  await page.getByRole('group', { name: 'Categories' }).getByRole('link', { name: kind === 'movie' ? /^All movies/ : /^All shows/ }).click();
}

/** Moves focus off any control so global single-key shortcuts reach the shell registry. */
export async function blurFocus(page: Page): Promise<void> {
  await page.evaluate(() => {
    const el = document.activeElement;
    if (el instanceof HTMLElement) el.blur();
  });
}

export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The named source card's visible stat whose label matches `label` (`channels`, `radio`) reads `value`. */
export async function expectCardStat(page: Page, name: string, label: RegExp, value: number): Promise<void> {
  const stats = page.getByTestId('source-card').filter({ hasText: name }).locator('dl:visible');
  const stat = stats.locator('div').filter({ has: page.locator('dt').filter({ hasText: new RegExp(label.source, 'i') }) });
  await expect(stat.locator('dd')).toContainText(String(value));
}

/**
 * Adds a global XMLTV address in Settings > EPG and waits until the server
 * has parsed programmes from it.
 */
export async function addGlobalEpgUrl(page: Page, url: string): Promise<void> {
  await page.goto('/settings/epg');
  await page.getByTestId('epg-add-input').fill(url);
  await page.getByTestId('epg-add').click();
  await expect(page.getByTestId('epg-global-url').filter({ hasText: url })).toBeVisible();
  await expect
    .poll(async () => (await rpc<EpgSourceStatus[]>(page.request, 'epg.sources')).find((s) => s.url === url)?.programCount ?? 0, {
      timeout: 60_000,
      message: `guide ${url} parsed`,
    })
    .toBeGreaterThan(0);
}

/** Opens Live's Groups panel, with every group, Hidden channels and the ways to manage them, and returns it. */
export async function showGroups(page: Page): Promise<Locator> {
  const panel = page.getByTestId('live-groups-panel');
  const toggle = page.getByTestId('live-groups-toggle');
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(panel).toBeVisible();
  return panel;
}

/** Closes the Groups panel if it is open. */
export async function closeGroupsDrawer(page: Page): Promise<void> {
  const panel = page.getByTestId('live-groups-panel');
  if (!(await panel.isVisible())) return;
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
}

/** Presses a button in a card that opened under the pointer, once the card has come to rest: it slides open from under its picture. */
export async function pressInOpenCard(button: Locator): Promise<void> {
  await expect.poll(() => button.evaluate((el) => el.closest('[data-open-cell]')?.getAnimations({ subtree: true }).length)).toBe(0);
  await button.click();
}
