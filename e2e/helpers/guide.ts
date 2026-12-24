import type { Locator } from '@playwright/test';

/** How wide an hour of the guide is, in px: the ruler labels every half hour. */
export function guideHourPx(grid: Locator): Promise<number> {
  return grid.evaluate((el) => 2 * Number(el.querySelector<HTMLElement>('[data-testid=ruler-label]')!.dataset.padWidth));
}
