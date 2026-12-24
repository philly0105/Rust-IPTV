import { expect, type Page } from '@playwright/test';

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

/** Plays the movie on its detail page and waits for it to advance; returns the media url. */
export async function playMovieOnDetail(page: Page): Promise<string> {
  await page.getByTestId('vod-movie-detail').getByRole('button', { name: 'Play', exact: true }).click();
  const nowPlaying = page.getByRole('region', { name: 'Now playing' });
  await expect(nowPlaying).toBeVisible();
  await expect(nowPlaying.getByRole('button', { name: 'Pause' })).toBeVisible();
  const st = await expectPlaying(page, { advance: 2 });
  expect(st.duration ?? 0).toBeGreaterThan(30);
  return st.src;
}

/**
 * Toggles the favorite from the detail page's hero off and on, and checks /favorites. Since
 * 81468a15 the favorite is not a More-menu item but the hero's round heart toggle, between My List
 * and Watched: a button named "Favorite" whose pressed state says whether the title is one, and
 * whose tooltip (its description while shown) says which way a press goes (Add to favorites,
 * Remove from favorites).
 */
export async function favoriteFromDetail(page: Page, detailTestId: string, title: string): Promise<void> {
  const detail = page.getByTestId(detailTestId);
  const actions = detail.getByTestId('vod-hero-actions');
  const heart = actions.getByRole('button', { name: 'Favorite', exact: true });
  // The primary (Play, or Resume from a saved spot): a text button with no tooltip of its own,
  // where the pointer rests between presses.
  const play = actions.getByRole('button', { name: /^(Play|Resume from .+)$/ });
  const isFav = async () => (await favorites(page.request)).some((f) => f.snapshot.title.includes(title));
  /** Checks the button offers `offered` (the state the page shows), presses it and waits for the answer. */
  const toggle = async (offered: string, after: boolean) => {
    await expect(heart).toHaveAttribute('aria-pressed', String(!after));
    // Off the button and back on, so its tooltip shows again after the last press closed it.
    await play.hover();
    await heart.hover();
    await expect(heart).toHaveAccessibleDescription(offered);
    await heart.click();
    await expect(heart).toHaveAttribute('aria-pressed', String(after));
    // A press while the call runs is ignored: the next one waits for it.
    await expect(heart).not.toHaveAttribute('aria-busy', 'true');
  };
  await toggle('Add to favorites', true);
  await expect.poll(isFav).toBe(true);
  // Toggle off and back on; each time the button offers the other way.
  await toggle('Remove from favorites', false);
  await expect.poll(isFav).toBe(false);
  await toggle('Add to favorites', true);
  await expect.poll(isFav).toBe(true);
  await play.hover();
  await heart.hover();
  await expect(heart).toHaveAccessibleDescription('Remove from favorites');
  await expect(heart).toHaveAttribute('aria-pressed', 'true');

  await page.goto('/favorites');
  await expect(page.getByTestId('favorites-page')).toBeVisible();
  await expect(page.getByTestId('favorites-page').getByText(title).first()).toBeVisible();
}

/** Opens a series detail page, switches season tabs, and plays S01E01. Returns the media url. */
export async function playFirstEpisode(page: Page, sourceId: string, title: string): Promise<string> {
  await page.goto(`/s/${sourceId}/series`);
  await expect(page.getByTestId('vod-landing-series')).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: new RegExp(title) }).first().click();
  const detail = page.getByTestId('vod-series-detail');
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('heading', { level: 1, name: title })).toBeVisible();

  // Season tabs are driven by keyboard (roving tabindex): a pointer click is
  // intercepted by the DetailHero backdrop gradient (reported to U4).
  const seasons = detail.getByRole('tablist', { name: 'Seasons' });
  const s1 = seasons.getByRole('tab', { name: /^Season 1/ });
  const s2 = seasons.getByRole('tab', { name: /^Season 2/ });
  await expect(s1).toHaveAttribute('aria-selected', 'true');
  await s1.focus();
  await page.keyboard.press('ArrowRight');
  await expect(s2).toHaveAttribute('aria-selected', 'true');
  await expect(detail.getByRole('button', { name: /^Play S02E01/ })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(s1).toHaveAttribute('aria-selected', 'true');
  const ep = detail.getByRole('button', { name: /^Play S01E01/ }).first();
  await ep.focus();
  await page.keyboard.press('Enter');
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
