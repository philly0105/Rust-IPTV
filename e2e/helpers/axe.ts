import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { atRest } from './screens';

async function look(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']).analyze();
  return result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.impact} ${v.id}: ${v.help} -> ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')} (${v.nodes[0]?.any[0]?.message ?? v.nodes[0]?.all[0]?.message ?? ''})`);
}

/**
 * axe's serious and critical findings on the page as it is: WCAG 2.1 A and AA, and axe's best practices.
 * Words that are just fading in, as a late answer changes the page, are faint for that moment only: what is
 * found has to be there still once the page has come to rest.
 */
export async function seriousViolations(page: Page): Promise<string[]> {
  if ((await look(page)).length === 0) return [];
  await atRest(page);
  return look(page);
}
