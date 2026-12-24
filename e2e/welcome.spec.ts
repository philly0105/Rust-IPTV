import type { Page } from '@playwright/test';

import type { Source } from '../src/api/types';
import { listSources, removeAllSources, resetApp } from './helpers/api';
import { M3U_URL, MOCK_FACTS } from './helpers/env';
import { expect, test } from './helpers/fixtures';
import { channelButton, submitAndWaitForImport } from './helpers/ui';

// Home on a fresh install (SH-welcome-generic, src/shell/dashboard/Welcome.tsx): one box takes
// whatever the provider sent and says what it found. "Enter the details myself" opens Add a source
// right on Home with a tab for each kind, and closing it leaves the user on Home
// (SH-cancel-returns). The first source, added either way, opens on its own channels (SS-6).

const NAME = 'Welcome M3U';

const KINDS = ['Xtream Codes', 'M3U playlist', 'Stalker portal'] as const;

async function expectOpenedOnChannels(page: Page, source: Source): Promise<void> {
  expect(source.channelCount).toBe(MOCK_FACTS.m3uChannels);
  await expect(page).toHaveURL(new RegExp(`/s/${source.id}/live$`));
  await expect(page.getByTestId('live-page')).toBeVisible();
  await expect(channelButton(page, 'BBC One')).toBeVisible();
  await expect(page.locator('[data-toast-id]').filter({ hasText: `Added ${NAME}` })).toBeVisible();
}

test.describe('Home welcome', () => {
  test.beforeEach(async ({ request }) => {
    await resetApp(request);
  });

  test.afterAll(async ({ request }) => {
    await removeAllSources(request);
  });

  test('Enter the details myself opens Add a source over Home, each kind on its tab, and closing it stays on Home', async ({ page }) => {
    await page.goto('/dashboard');
    const byHand = page.getByTestId('dashboard-welcome').getByRole('button', { name: 'Enter the details myself' });
    const dialog = page.getByRole('dialog', { name: 'Add a source' });
    const kinds = dialog.getByRole('tablist', { name: 'Source type' });
    for (const kind of KINDS) {
      await byHand.click();
      await expect(dialog).toBeVisible();
      await kinds.getByRole('tab', { name: kind }).click();
      await expect(kinds.getByRole('tab', { selected: true })).toHaveAccessibleName(kind);
      // Nothing typed yet, so Cancel closes at once.
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByTestId('discard-prompt')).toHaveCount(0);
      await expect(page).toHaveURL(/\/dashboard$/);
      await expect(byHand).toBeFocused();
    }
  });

  test('a message pasted into the box is recognised on the spot, and its source opens on its channels', async ({ page }) => {
    await page.goto('/dashboard');
    const box = page.getByTestId('dashboard-welcome').getByTestId('add-box');
    const add = box.getByRole('button', { name: 'Add source', exact: true });
    await expect(add).toBeDisabled();

    // Reading the message is this page's own work: nothing of it goes anywhere before Add source.
    const sent: string[] = [];
    page.on('request', (r) => sent.push(`${r.url()} ${r.postData() ?? ''}`));
    await box.getByRole('textbox', { name: 'What your provider sent you' }).fill(`Hello, here is your playlist:\n${M3U_URL}\nEnjoy`);
    const found = box.getByTestId('paste-found');
    await expect(found).toContainText('M3U playlist');
    await expect(found).toContainText(new URL(M3U_URL).hostname);
    await box.getByRole('textbox', { name: /^Name/ }).fill(NAME);
    await expect(add).toBeEnabled();
    expect(sent.filter((r) => r.includes('sample.m3u'))).toEqual([]);

    await add.click();
    await expect.poll(async () => (await listSources(page.request)).find((s) => s.name === NAME)?.lastRefreshAt ?? null, { timeout: 90_000 }).not.toBeNull();
    const source = (await listSources(page.request)).find((s) => s.name === NAME)!;
    expect(source.lastError).toBeFalsy();
    await expectOpenedOnChannels(page, source);
  });

  test('an M3U playlist added by hand opens on its channels', async ({ page }) => {
    await page.goto('/dashboard');
    await page.getByTestId('dashboard-welcome').getByRole('button', { name: 'Enter the details myself' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a source' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('tab', { name: 'M3U playlist' }).click();
    await dialog.getByRole('tab', { name: 'URL', exact: true }).click();
    await dialog.getByRole('textbox', { name: 'Playlist URL' }).fill(M3U_URL);
    await dialog.getByRole('textbox', { name: /^Name/ }).fill(NAME);
    await expectOpenedOnChannels(page, await submitAndWaitForImport(page, dialog, NAME));
  });
});
