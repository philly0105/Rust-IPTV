import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';

import type { ServiceId, Settings, StreamingSettings } from '../src/api/types';
import { SERVICE_IDS, SERVICE_NAMES } from '../src/api/types';
import { ensureServiceSources, resetApp, rpc } from './helpers/api';
import { expect, test } from './helpers/fixtures';
import { expectNoHorizontalScroll } from './helpers/layout';

// Every look at desktop and phone size: Home once the entrance is over and the artwork has
// arrived, captured for review, with no sideways scroll and no serious or critical axe finding.
// Then the same pages under reduced motion (no entrance, no banner motion, no hover scale),
// Settings > Streaming and the groups sheet at both sizes, and each look at 2560x1440.

const SHOTS = 'test-results/screens';
const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
] as const;
const WIDE = { width: 2560, height: 1440 };

const DEFAULT_STREAMING: StreamingSettings = {
  enabled: true,
  hidden: [],
  order: [],
  ident: true,
  heroMotion: true,
  trailerBanners: false,
  excludedGroups: [],
};

/** The tags a11y.spec.ts runs axe with. */
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'];

async function seriousViolations(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  return result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.impact} ${v.id}: ${v.help} -> ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')} (${v.nodes[0]?.any[0]?.message ?? v.nodes[0]?.all[0]?.message ?? ''})`);
}

async function setStreaming(page: Page, patch: Partial<StreamingSettings>): Promise<void> {
  const current = await rpc<Settings>(page.request, 'settings.get');
  await rpc<Settings>(page.request, 'settings.update', { patch: { streaming: { ...current.streaming, ...patch } } });
}

/** Records every entrance layer that ever attaches. */
async function watchEntrances(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __entrances: string[] }).__entrances = seen;
    new MutationObserver(() => {
      for (const el of document.querySelectorAll('[data-streaming-ident]')) {
        const id = el.getAttribute('data-streaming-ident') ?? '';
        if (!seen.includes(id)) seen.push(id);
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

function hero(page: Page): Locator {
  return page.locator('[data-svc="hero"]:not([data-skeleton])');
}

/**
 * Real content on screen: the look applied, the entrance gone, the banner and the first row of
 * cards drawn, the fonts in, and every picture in the viewport decoded. Waits on the page, never
 * on a timer.
 */
async function waitForHome(page: Page, id: ServiceId): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('data-service', id);
  await expect(page.locator(`[data-service-chrome="${id}"]`)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-streaming-ident]')).toHaveCount(0, { timeout: 10_000 });
  await expect(hero(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-svc="row"][data-row="new"] [data-svc="card"]').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-svc-page="rows-loading"], [data-svc="row"][data-skeleton]').first()).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          const pending: string[] = [];
          for (const img of document.querySelectorAll('img')) {
            if (!img.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
            // The part of the picture a person can see: inside the window and every box that clips it
            // (a row's track, a carousel's neighbours).
            const r = img.getBoundingClientRect();
            let left = Math.max(r.left, 0);
            let top = Math.max(r.top, 0);
            let right = Math.min(r.right, vw);
            let bottom = Math.min(r.bottom, vh);
            for (let p = img.parentElement; p && right > left && bottom > top; p = p.parentElement) {
              const style = getComputedStyle(p);
              if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
              const c = p.getBoundingClientRect();
              left = Math.max(left, c.left);
              top = Math.max(top, c.top);
              right = Math.min(right, c.right);
              bottom = Math.min(bottom, c.bottom);
            }
            if (right - left < 2 || bottom - top < 2) continue;
            if (!img.complete || img.naturalWidth === 0) pending.push(img.currentSrc || img.src);
          }
          return pending;
        }),
      { message: 'pictures in view still loading', timeout: 20_000 },
    )
    .toEqual([]);
  // Two frames for the decoded pictures and the reveal that follows them to paint.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/** Scale factors of every element in `root`'s subtree whose transform scales it. */
function scaledParts(root: Locator): Promise<string[]> {
  return root.evaluate((el) => {
    const out: string[] = [];
    for (const node of [el, ...el.querySelectorAll('*')]) {
      const t = getComputedStyle(node).transform;
      if (!t || t === 'none') continue;
      const m = new DOMMatrixReadOnly(t);
      const sx = Math.hypot(m.a, m.b);
      const sy = Math.hypot(m.c, m.d);
      if (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001) out.push(`${node.getAttribute('data-svc') ?? node.tagName.toLowerCase()} ${sx.toFixed(3)}x${sy.toFixed(3)}`);
    }
    return out;
  });
}

/** Animations and transitions still running inside the banner. */
function runningInHero(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const banner = document.querySelector('[data-svc="hero"]');
    if (!banner) return [];
    return document
      .getAnimations()
      .filter((a) => {
        const target = (a.effect as KeyframeEffect | null)?.target;
        return a.playState === 'running' && target instanceof Element && banner.contains(target);
      })
      .map((a) => {
        const target = (a.effect as KeyframeEffect).target as Element;
        const name = a instanceof CSSAnimation ? a.animationName : a instanceof CSSTransition ? `transition ${a.transitionProperty}` : 'script';
        return `${target.getAttribute('data-svc') ?? target.tagName.toLowerCase()}: ${name}`;
      });
  });
}

test.describe('Streaming looks', () => {
  test.beforeAll(async ({ request }) => {
    test.setTimeout(240_000);
    await resetApp(request);
    await ensureServiceSources(request);
    // A still banner, so a capture never lands between two slides.
    const current = await rpc<Settings>(request, 'settings.get');
    await rpc<Settings>(request, 'settings.update', { patch: { streaming: { ...current.streaming, heroMotion: false } } });
  });

  test.afterAll(async ({ request }) => {
    await rpc<Settings>(request, 'settings.update', { patch: { streaming: DEFAULT_STREAMING } });
  });

  for (const id of SERVICE_IDS) {
    for (const vp of VIEWPORTS) {
      test(`${SERVICE_NAMES[id]} Home at ${vp.width}x${vp.height}`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(`/streaming/${id}`);
        await waitForHome(page, id);
        if (vp.name === 'phone') await expect(page.locator('[data-svc="bottom-bar"]')).toBeVisible();
        await expectNoHorizontalScroll(page, `${SERVICE_NAMES[id]} Home @ ${vp.width}x${vp.height}`);
        await page.screenshot({ path: `${SHOTS}/streaming-${id}-${vp.name}.png` });
        expect(await seriousViolations(page)).toEqual([]);
      });
    }
  }

  test('no entrance, banner motion or hover scale under reduced motion', async ({ page }) => {
    test.setTimeout(300_000);
    await setStreaming(page, { heroMotion: true, ident: true });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await watchEntrances(page);
    const failures: string[] = [];
    for (const id of SERVICE_IDS) {
      await page.goto(`/streaming/${id}`);
      await waitForHome(page, id);
      const running = await runningInHero(page);
      if (running.length) failures.push(`${id} banner still moves: ${running.join(', ')}`);
      const card = page.locator('[data-svc="row"][data-row="new"] [data-svc="card"]').first();
      await card.hover();
      // Longer than any look's hover delay and transition, so a scale would have landed.
      await page.waitForTimeout(700);
      const scaled = await scaledParts(card);
      if (scaled.length) failures.push(`${id} card scales on hover: ${scaled.join(', ')}`);
      await page.mouse.move(0, 0);
    }
    const entrances = await page.evaluate(() => (window as unknown as { __entrances: string[] }).__entrances);
    expect(entrances, 'entrance layers under reduced motion').toEqual([]);
    expect(failures).toEqual([]);
    await setStreaming(page, { heroMotion: false });
  });

  for (const vp of VIEWPORTS) {
    test(`Settings > Streaming and the groups sheet at ${vp.width}x${vp.height}`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/settings/streaming');
      const section = page.getByTestId('settings-streaming');
      await expect(section).toBeVisible();
      await expect(section.getByRole('switch', { name: 'Show Netflix' })).toBeVisible();
      await expectNoHorizontalScroll(page, `Settings > Streaming @ ${vp.width}x${vp.height}`);
      await page.screenshot({ path: `${SHOTS}/streaming-settings-${vp.name}.png` });
      expect(await seriousViolations(page)).toEqual([]);

      await page.goto('/streaming/netflix');
      await waitForHome(page, 'netflix');
      await page.getByTestId('streaming-groups-button').click();
      const sheet = page.getByRole('dialog', { name: 'Groups in this tab' });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByTestId('streaming-group-row').first()).toBeVisible();
      await expect.poll(() => sheet.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length)).toBe(0);
      await expectNoHorizontalScroll(page, `Groups sheet @ ${vp.width}x${vp.height}`);
      await page.screenshot({ path: `${SHOTS}/streaming-groups-${vp.name}.png` });
      expect(await seriousViolations(page)).toEqual([]);
    });
  }

  test(`every look at ${WIDE.width}x${WIDE.height} has no sideways scroll`, async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize(WIDE);
    const failures: string[] = [];
    for (const id of SERVICE_IDS) {
      await page.goto(`/streaming/${id}`);
      await waitForHome(page, id);
      try {
        await expectNoHorizontalScroll(page, `${SERVICE_NAMES[id]} Home @ ${WIDE.width}x${WIDE.height}`);
      } catch (err) {
        failures.push(String(err instanceof Error ? err.message : err).split('\n')[0] ?? id);
      }
    }
    expect(failures).toEqual([]);
  });
});
