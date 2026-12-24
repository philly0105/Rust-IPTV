import type { Page } from '@playwright/test';

import { ensureSource, resetApp } from './helpers/api';
import { answerEspn } from './helpers/espn';
import { expect, test } from './helpers/fixtures';
import { expectWatching, fullWindow, playerStrip } from './helpers/ui';

// Game Day: its place in the bar, the game to watch with its score, the games by state, league, day and team, a
// game on one of the user's own channels, and the rule that ESPN is asked only while a page shows its games.
// ESPN is answered here (helpers/espn.ts): every league has a game on now, one later today and one that is over.

/** What the page asks ESPN for from here on. */
function espnRequests(page: Page): string[] {
  const asked: string[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith('https://site.api.espn.com/')) asked.push(r.url());
  });
  return asked;
}

const cards = (page: Page) => page.getByTestId('sports-card');
/** The groups of games on the page, from the top. */
const groups = (page: Page) =>
  page.locator('[data-testid="sports-live"], [data-testid="sports-upcoming"], [data-testid="sports-final"]').evaluateAll((all) => all.map((el) => (el as HTMLElement).dataset['testid']));

test.describe('Game Day', () => {
  test.beforeEach(async ({ page, request }) => {
    await resetApp(request);
    await ensureSource(request, 'xtream', 'Stadium Xtream');
    await answerEspn(page);
  });

  test('the bar opens it on a game that is on, with its score, and the white button plays it on my channel', async ({ page }) => {
    const asked = espnRequests(page);
    await page.goto('/dashboard');
    await expect(page.getByTestId('dashboard')).toBeVisible();
    await expect(page.getByTestId('home-hero')).toBeVisible();
    expect(asked, 'Home asks ESPN for nothing until its row of games is switched on').toEqual([]);

    await page.getByTestId('top-nav').getByRole('link', { name: 'Game Day' }).click();
    await expect(page).toHaveURL(/\/sports$/);
    const hero = page.getByTestId('sports-hero');
    await expect(hero.getByTestId('sports-board-score')).toHaveCount(2);
    await expect(hero.getByTestId('sports-hero-facts')).toContainText('Live');
    expect(asked.length).toBeGreaterThan(0);

    // Every game is somewhere on the page: on now, later, over.
    await expect.poll(() => groups(page)).toEqual(['sports-live', 'sports-upcoming', 'sports-final']);

    const play = hero.getByTestId('sports-hero-main');
    await expect(play).toHaveText('Watch live');
    await play.click();
    await expect(fullWindow(page)).toBeVisible();
    await expectWatching(page, 'ESPN');

    // Back on the page it goes on in the strip, and the button gives it the window again.
    await page.keyboard.press('Escape');
    await expect(fullWindow(page)).toBeHidden();
    await expect(playerStrip(page)).toBeVisible();
    await expect(play).toHaveText('Full window');
  });

  test('without scores no score is anywhere on the page, and the choice stays', async ({ page }) => {
    await page.goto('/sports');
    const scores = page.getByTestId('sports-board-score').or(page.getByTestId('sports-score'));
    await expect(scores.first()).toBeVisible();

    const toggle = page.getByRole('switch', { name: 'Show scores' });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(scores).toHaveCount(0);
    await expect(page.getByTestId('sports-clock')).toHaveCount(0);

    await page.reload();
    await expect(cards(page).first()).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Show scores' })).not.toBeChecked();
    await expect(scores).toHaveCount(0);

    await page.getByRole('switch', { name: 'Show scores' }).click();
    await expect(scores.first()).toBeVisible();
  });

  test('one league, and another day', async ({ page }) => {
    await page.goto('/sports');
    await expect(cards(page).first()).toBeVisible();
    // The hero's game is a card too: twelve games, three to a league.
    await expect(cards(page)).toHaveCount(12);

    await page.getByTestId('sports-view-nba').click();
    await expect(cards(page)).toHaveCount(3);
    await expect(page.getByTestId('sports-hero')).toContainText('Celtics');

    await page.getByTestId('sports-days').getByText('Tomorrow').click();
    // That day's games lead; what is on now stays in reach under them.
    await expect.poll(() => groups(page)).toEqual(['sports-upcoming', 'sports-live']);

    await page.getByTestId('sports-days').getByText('Yesterday').click();
    await expect.poll(() => groups(page)).toEqual(['sports-final', 'sports-live']);
  });

  test('my teams: choose one, and only its games are left', async ({ page }) => {
    await page.goto('/sports');
    await expect(cards(page).first()).toBeVisible();
    await page.getByTestId('sports-my-teams').click();
    const picker = page.getByRole('dialog', { name: 'Choose your teams' });
    await picker.getByRole('textbox').or(picker.getByRole('searchbox')).first().fill('Celt');
    await picker.getByTestId('sports-pick-team').first().click();
    await picker.getByRole('button', { name: 'Done' }).click();
    await expect(picker).toBeHidden();

    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).first()).toContainText('Celtics');
    await expect(page.getByTestId('sports-hero')).toContainText('Celtics');

    await page.reload();
    await expect(cards(page).first()).toContainText('Celtics');
  });

  test("today's games on Home, once that is switched on, and ESPN is asked no longer than that", async ({ page }) => {
    await page.goto('/sports');
    const toggle = page.getByTestId('sports-foot').getByRole('switch', { name: "Show today's games on Home" });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();

    await page.getByTestId('top-nav').getByRole('link', { name: 'Home' }).click();
    await expect(page.getByTestId('sports-home-game').first()).toBeAttached();

    await page.goto('/sports');
    await page.getByTestId('sports-foot').getByRole('switch', { name: "Show today's games on Home" }).click();
    const asked = espnRequests(page);
    await page.goto('/dashboard');
    await expect(page.getByTestId('home-hero')).toBeVisible();
    await expect(page.getByTestId('sports-home-game')).toHaveCount(0);
    expect(asked).toEqual([]);
  });

  test('a phone has it under More, with the same game to watch', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dashboard');
    await page.getByTestId('tab-bar').getByRole('button', { name: 'More' }).click();
    await page.getByTestId('more-sheet').getByRole('link', { name: 'Game Day' }).click();
    await expect(page).toHaveURL(/\/sports$/);
    await expect(page.getByTestId('sports-hero').getByTestId('sports-board-score')).toHaveCount(2);
    await expect(page.getByTestId('sports-hero-main')).toBeVisible();
    // Nothing on it is wider than the phone.
    expect(await page.evaluate(() => document.getElementById('main')!.scrollWidth - document.getElementById('main')!.clientWidth)).toBeLessThanOrEqual(0);
  });
});
