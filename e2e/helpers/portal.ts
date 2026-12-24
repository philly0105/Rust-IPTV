import { expect, type Locator, type Page } from '@playwright/test';

import { favorites } from './api';
import { expectPlaying, resumeRecord } from './media';
import { channelButton, closeGroupsDrawer, expectWatching, fullWindow, gotoLive, openAllTitlesGrid, showGroups } from './ui';

/** Steps shared by the Xtream and Stalker flows (check 6). */

/** Opens the live view, plays the first channel and waits for playback. */
export async function playFirstLiveChannel(page: Page, sourceId: string, channel = 'BBC One'): Promise<void> {
  await gotoLive(page, sourceId);
  const groups = await showGroups(page);
  for (const g of ['News', 'Sports', 'Entertainment']) {
    await expect(groups.getByRole('link', { name: new RegExp(`^${g} \\d+$`) })).toBeVisible();
  }
  await closeGroupsDrawer(page);
  await channelButton(page, channel).click();
  await expectWatching(page, channel);
  await expectPlaying(page, { advance: 2 });
  const rec = await resumeRecord(page);
  expect(rec?.source.isLive).toBe(true);
}

/**
 * From a playing archive channel, back on Live, watches the latest ended programme of the channel at
 * the top of the page and checks the player switched to a timeshift source (`pathPart` is what the
 * provider's archive url contains).
 */
export async function openCatchup(page: Page, pathPart: RegExp): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(fullWindow(page)).toBeHidden();
  await page.getByTestId('live-hero-more').click();
  await page.getByRole('menuitem', { name: 'Programmes on this channel' }).click();
  const programs = page.getByTestId('programs-sheet');
  const past = programs.locator('[data-when="past"]').getByRole('button', { name: /^Watch: / });
  await expect(past.first()).toBeVisible();
  await past.last().click();
  await expect(programs).toBeHidden();
  await expect.poll(async () => (await resumeRecord(page))?.source.url ?? '').toMatch(pathPart);
  const rec = await resumeRecord(page);
  expect(rec?.source.isLive, 'catch-up plays as a seekable recording').toBe(false);
  // The archive (an MPEG-TS stream) actually plays.
  await expectPlaying(page, { advance: 1 });
  // The window offers the way back to the live stream.
  await expect(fullWindow(page).getByRole('button', { name: 'Watch live' })).toBeVisible();
}

/** Opens a movie detail page from the "All movies" category grid. */
export async function openMovieFromGrid(page: Page, sourceId: string, title: string): Promise<void> {
  await page.goto(`/s/${sourceId}/movies`);
  await expect(page.getByTestId('vod-landing-movie')).toBeVisible();
  await openAllTitlesGrid(page);
  await expect(page.getByTestId('vod-grid-movie')).toBeVisible();
  await expect(page.getByTestId('page-title')).toHaveText('All movies');
  const card = page.getByTestId('vod-grid-movie').getByRole('listbox').getByRole('option', { name: new RegExp(title) }).first();
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByTestId('vod-movie-detail')).toBeVisible();
  await expect(page.getByTestId('vod-movie-detail').getByRole('heading', { level: 1, name: new RegExp(title) })).toBeVisible();
}

/** Plays the movie of its detail page, in the full window, and waits for it to advance; returns the media url. */
export async function playMovieOnDetail(page: Page): Promise<string> {
  await page.getByTestId('vod-movie-detail').getByRole('button', { name: 'Play', exact: true }).click();
  await expect(fullWindow(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  const st = await expectPlaying(page, { advance: 2 });
  expect(st.duration ?? 0).toBeGreaterThan(30);
  return st.src;
}

/** The "…" menu of a title's page: favorite, watched, download, other sources, the lock. */
export async function openTitleMenu(page: Page, detailTestId: string): Promise<Locator> {
  await page.getByTestId(detailTestId).getByTestId('vod-hero-actions').getByRole('button', { name: /^More actions/ }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}

/**
 * Makes the title a favorite, takes that back and makes it one again, from the menu of its page, and
 * checks /favorites. The menu's entry says which way a press goes.
 */
export async function favoriteFromDetail(page: Page, detailTestId: string, title: string): Promise<void> {
  const isFav = async () => (await favorites(page.request)).some((f) => f.snapshot.title.includes(title));
  const toggle = async (offered: string, after: boolean) => {
    const menu = await openTitleMenu(page, detailTestId);
    await menu.getByRole('menuitem', { name: offered, exact: true }).click();
    await expect(menu).toBeHidden();
    await expect.poll(isFav).toBe(after);
  };
  await toggle('Add to favorites', true);
  await toggle('Remove from favorites', false);
  await toggle('Add to favorites', true);
  const menu = await openTitleMenu(page, detailTestId);
  await expect(menu.getByRole('menuitem', { name: 'Remove from favorites', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await page.goto('/favorites');
  await expect(page.getByTestId('favorites-page')).toBeVisible();
  await expect(page.getByTestId('favorites-page').getByRole('option', { name: new RegExp(title) })).toBeVisible();
}

/** Opens a show's page, goes to its second season and back, and plays S01E01 in the full window. Returns the media url. */
export async function playFirstEpisode(page: Page, sourceId: string, title: string): Promise<string> {
  await page.goto(`/s/${sourceId}/series`);
  await expect(page.getByTestId('vod-landing-series')).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: new RegExp(title) }).first().click();
  const detail = page.getByTestId('vod-series-detail');
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('heading', { level: 1, name: title })).toBeVisible();

  // With a press, and back with the keyboard.
  const seasons = detail.getByRole('tablist', { name: 'Seasons' });
  const s1 = seasons.getByRole('tab', { name: /^Season 1/ });
  const s2 = seasons.getByRole('tab', { name: /^Season 2/ });
  await expect(s1).toHaveAttribute('aria-selected', 'true');
  await s2.click();
  await expect(s2).toHaveAttribute('aria-selected', 'true');
  await expect(detail.getByRole('button', { name: /^Play S02E01/ })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(s1).toHaveAttribute('aria-selected', 'true');
  await detail.getByTestId('vod-episodes').getByRole('button', { name: /^Play S01E01/ }).click();
  await expect(fullWindow(page)).toBeVisible();
  const st = await expectPlaying(page, { advance: 2 });
  return st.src;
}

/** Global search (header search box on /search) finds a movie by a word of its title. */
export async function searchFindsMovie(page: Page, query: string, title: string, sourceId: string): Promise<void> {
  await page.goto('/search');
  const main = page.getByRole('main');
  await main.getByRole('searchbox').fill(query);
  // No other name fits what is typed as well: it is the answer the page opens on.
  const best = main.getByTestId('search-best');
  await expect(best.getByRole('heading', { name: new RegExp(title) })).toBeVisible();
  const details = best.getByRole('link', { name: /^Details/ });
  await expect(details).toHaveAttribute('href', new RegExp(`^/s/${sourceId}/movie/`));
  await details.click();
  await expect(page.getByTestId('vod-movie-detail').getByRole('heading', { level: 1, name: new RegExp(title) })).toBeVisible();
}
