import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';

import type { ServiceId, Settings, StreamingSettings } from '../src/api/types';
import { SERVICE_IDS, SERVICE_NAMES } from '../src/api/types';
import { ensureServiceSources, resetApp, rpc } from './helpers/api';
import { type InkKind, type InkReading, measureAll, openDecoder } from './helpers/contrast';
import { expect, test } from './helpers/fixtures';
import { expectNoHorizontalScroll } from './helpers/layout';

// Every look at desktop and phone size: Home once the entrance is over and the artwork has
// arrived, captured for review, with no sideways scroll and no serious or critical axe finding,
// and a banner whose slide controls keep clear of its buttons (on a phone, the full banner with its
// plot). Then the same pages under reduced motion (no entrance, no banner motion, no hover scale),
// Settings > Streaming and the groups sheet at both sizes, each look at 2560x1440, on wider phones
// and in a short window, and the contrast of the words on Home measured on the rendered pixels.

const SHOTS = 'test-results/screens';
const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
] as const;
const WIDE = { width: 2560, height: 1440 };
/** Phones wider than the reference one, where the full banner must still fit. */
const WIDER_PHONES = [
  { width: 412, height: 915 },
  { width: 430, height: 932 },
] as const;
/** A phone turned sideways: too short for the full banner. */
const SHORT = { width: 844, height: 390 };
/** The least room between a banner's buttons and the slide controls below them. */
const CONTROLS_GAP_PX = 8;

/** Looks whose top rated row carries numerals, and looks that always show a card's title under it. */
const NUMBERED: readonly ServiceId[] = ['netflix', 'apple-tv-plus', 'prime-video', 'hbo-max'];
const CAPTIONED: readonly ServiceId[] = ['apple-tv-plus', 'hulu', 'showtime', 'discovery-plus', 'crunchyroll'];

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
  await picturesInView(page);
}

/** The fonts in and every picture in the viewport decoded, then two frames for them to paint. */
async function picturesInView(page: Page): Promise<void> {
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

/** The slide on show: in a carousel, the real card, never one of its inert copies. */
function activeSlide(page: Page): Locator {
  return hero(page).locator('[data-svc="hero-slide"][data-state="active"]:not([data-clone])');
}

/**
 * Where a banner's slide controls come closer than `CONTROLS_GAP_PX` to its buttons: any control
 * that overlaps a button, or sits below a button's middle in the same column with less room than
 * that between them. Empty when the banner draws no controls.
 */
function controlsTooClose(page: Page): Promise<string[]> {
  return page.evaluate((gap) => {
    const banner = document.querySelector('[data-svc="hero"]:not([data-skeleton])');
    const shown = (el: Element) => el instanceof HTMLElement && el.offsetWidth > 0 && el.offsetHeight > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const box = banner?.querySelector('[data-svc="hero-controls"]');
    if (!banner || !box || !shown(box)) return [];
    const slide = banner.querySelector('[data-svc="hero-slide"][data-state="active"]:not([data-clone])');
    const actions = [...(slide?.querySelectorAll('[data-svc="hero-actions"] [data-svc="action"]') ?? [])].filter(shown);
    const controls = [box, ...box.querySelectorAll('[data-svc="hero-control"], [data-svc="hero-tick"]')].filter(shown);
    const name = (el: Element) => el.getAttribute('data-control') ?? el.getAttribute('aria-label') ?? el.getAttribute('data-svc') ?? el.tagName.toLowerCase();
    const out: string[] = [];
    for (const a of actions) {
      const ar = a.getBoundingClientRect();
      for (const c of controls) {
        const cr = c.getBoundingClientRect();
        const across = Math.min(ar.right, cr.right) - Math.max(ar.left, cr.left);
        if (across <= 0) continue;
        const overlaps = Math.min(ar.bottom, cr.bottom) - Math.max(ar.top, cr.top) > 0;
        const below = cr.bottom > (ar.top + ar.bottom) / 2;
        const room = cr.top - ar.bottom;
        if (overlaps || (below && room < gap - 0.5)) out.push(`${name(c)} ${overlaps ? 'overlaps' : `is ${room.toFixed(1)}px below`} "${(a.textContent ?? '').trim() || name(a)}"`);
      }
    }
    return out;
  }, CONTROLS_GAP_PX);
}

/** What is wrong with the full banner (plot shown, no compact copy) and its buttons' room, if anything. */
async function fullBannerProblems(page: Page): Promise<string[]> {
  const out: string[] = [];
  const room = await hero(page).getAttribute('data-room');
  if (room !== null) out.push(`compact banner (data-room="${room}")`);
  if (!(await activeSlide(page).locator('[data-svc="hero-plot"]').isVisible())) out.push('no plot');
  out.push(...(await controlsTooClose(page)));
  return out;
}

interface InkProbe {
  name: string;
  selector: string;
  kind?: InkKind;
  /** `true`: at least one reading or the look fails. `drawn`: required once an element is on show. */
  required?: boolean | 'drawn';
  limit?: number;
}

/** Reads every probe; a required one that gives no reading is a failure of its own. */
async function readProbes(page: Page, decoder: Page, probes: readonly InkProbe[], where: string, failures: string[]): Promise<InkReading[]> {
  const all: InkReading[] = [];
  for (const p of probes) {
    const found = page.locator(p.selector);
    const readings = await measureAll(page, decoder, found, p.name, p.kind ?? 'text', p.limit ?? 3);
    all.push(...readings);
    if (readings.length > 0) continue;
    const drawn = await found.evaluateAll((els) => els.some((el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })));
    if (p.required === true || (p.required === 'drawn' && drawn)) failures.push(`${where}: ${p.name} gave no reading (${drawn ? 'drawn but covered or out of view' : 'not drawn'})`);
  }
  for (const r of all) {
    if (r.pixels === 0) failures.push(`${where}: ${r.probe} "${r.text}" shows no ink${r.under ? ` (under ${r.under})` : ''}`);
    else if (r.ratio < r.need) failures.push(`${where}: ${r.probe} "${r.text}" ${r.ratio}:1 (weakest pixel ${r.min}:1), needs ${r.need}:1`);
  }
  return all;
}

/** Scrolls a row to the middle of the page area and waits for its cards and their pictures. */
async function bringRow(page: Page, row: string, part: string): Promise<boolean> {
  const target = page.locator(`[data-svc="row"][data-row="${row}"]`);
  if ((await target.count()) === 0) return false;
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect(target.locator(part).first()).toBeVisible({ timeout: 20_000 });
  await picturesInView(page);
  return true;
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
        // The banner's slide controls keep clear of its buttons; on a phone the whole banner, plot
        // included, fits above the bottom bar.
        if (vp.name === 'phone') expect.soft(await fullBannerProblems(page), 'full banner at 390x844').toEqual([]);
        else expect.soft(await controlsTooClose(page), 'slide controls clear of the buttons').toEqual([]);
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

  test('on wider phones every look draws the full banner with its plot', async ({ page }) => {
    test.setTimeout(300_000);
    const failures: string[] = [];
    for (const size of WIDER_PHONES) {
      await page.setViewportSize(size);
      for (const id of SERVICE_IDS) {
        await page.goto(`/streaming/${id}`);
        await waitForHome(page, id);
        for (const problem of await fullBannerProblems(page)) failures.push(`${id} @ ${size.width}x${size.height}: ${problem}`);
      }
    }
    expect(failures).toEqual([]);
  });

  test(`in a short window (${SHORT.width}x${SHORT.height}) the banner drops its plot and keeps its buttons in view`, async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize(SHORT);
    const failures: string[] = [];
    for (const id of SERVICE_IDS) {
      await page.goto(`/streaming/${id}`);
      await waitForHome(page, id);
      const room = await hero(page).getAttribute('data-room');
      if (room !== 'short' && room !== 'tight') failures.push(`${id}: banner not compact (data-room=${room})`);
      if (await activeSlide(page).locator('[data-svc="hero-plot"]').isVisible()) failures.push(`${id}: plot still shown`);
      const actions = activeSlide(page).locator('[data-svc="hero-actions"] [data-svc="action"]');
      if ((await actions.count()) === 0) failures.push(`${id}: no banner buttons`);
      const boxes = await actions.evaluateAll((els) => els.map((el) => ({ text: (el.textContent ?? '').trim(), bottom: el.getBoundingClientRect().bottom, shown: (el as HTMLElement).offsetHeight > 0 })));
      for (const box of boxes) {
        if (box.shown && box.bottom > SHORT.height) failures.push(`${id}: "${box.text}" ends at ${Math.round(box.bottom)}px, below the window`);
      }
      for (const problem of await controlsTooClose(page)) failures.push(`${id}: ${problem}`);
      try {
        await expectNoHorizontalScroll(page, `${SERVICE_NAMES[id]} Home @ ${SHORT.width}x${SHORT.height}`);
      } catch (err) {
        failures.push(String(err instanceof Error ? err.message : err).split('\n')[0] ?? id);
      }
    }
    expect(failures).toEqual([]);
  });

  for (const vp of VIEWPORTS) {
    test(`the words on Home reach their contrast on the rendered page at ${vp.width}x${vp.height}`, async ({ page }) => {
      test.setTimeout(480_000);
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const decoder = await openDecoder(page);
      const failures: string[] = [];
      const report: Record<string, InkReading[]> = {};
      try {
        for (const id of SERVICE_IDS) {
          await page.bringToFront();
          await page.goto(`/streaming/${id}`);
          await waitForHome(page, id);
          const where = `${id} @ ${vp.width}x${vp.height}`;
          const slide = '[data-svc="hero"]:not([data-skeleton]) [data-svc="hero-slide"][data-state="active"]:not([data-clone])';
          const bar: InkProbe[] =
            vp.name === 'phone'
              ? [
                  { name: 'bottom bar label', selector: '[data-svc="bottom-bar-label"]', required: true, limit: 5 },
                  { name: 'bottom bar current icon', selector: '[data-svc="bottom-bar-item"][data-current] [data-svc="bottom-bar-icon"]', kind: 'mark', limit: 1 },
                ]
              : [
                  { name: 'top bar link', selector: '[data-svc="nav"]:not([hidden]) [data-svc="nav-link"], [data-svc="nav-fold"]:not([hidden]) [data-svc="nav-fold-label"]', required: true, limit: 4 },
                  { name: 'current link mark', selector: '[data-svc="nav"]:not([hidden]) [data-svc="nav-link"][data-current]', kind: 'mark-after', limit: 1 },
                ];
          const readings = await readProbes(
            page,
            decoder,
            [
              { name: 'banner kicker', selector: `${slide} [data-svc="hero-kicker"]`, required: 'drawn', limit: 1 },
              { name: 'banner title', selector: `${slide} [data-svc="hero-title"]`, required: true, limit: 1 },
              { name: 'banner meta', selector: `${slide} [data-svc="hero-meta"] > span`, required: 'drawn', limit: 4 },
              { name: 'banner plot', selector: `${slide} [data-svc="hero-plot"]`, required: 'drawn', limit: 1 },
              ...bar,
            ],
            where,
            failures,
          );
          // A row heading and the words on its cards, with the row in the middle of the page.
          await bringRow(page, 'new', '[data-svc="card"]');
          const row = '[data-svc="row"][data-row="new"]';
          readings.push(
            ...(await readProbes(
              page,
              decoder,
              [
                { name: 'row heading', selector: `${row} [data-svc="row-title"]`, required: true, limit: 1 },
                { name: 'row count', selector: `${row} [data-svc="row-count"]`, required: 'drawn', limit: 1 },
                { name: 'card caption', selector: `${row} [data-svc="card-title"]`, required: CAPTIONED.includes(id) ? true : 'drawn' },
                { name: 'card title on art', selector: `${row} :is([data-svc="card-fallback-title"], [data-svc="card-art-title-text"])` },
              ],
              where,
              failures,
            )),
          );
          if (NUMBERED.includes(id)) {
            if (await bringRow(page, 'top', '[data-svc="rank-numeral"]:not([data-skeleton])')) {
              const numerals: InkProbe = { name: 'rank numeral', selector: '[data-svc="row"][data-row="top"] [data-svc="rank-numeral"]:not([data-skeleton])', required: true };
              readings.push(...(await readProbes(page, decoder, [numerals], where, failures)));
            } else failures.push(`${where}: no numbered row`);
          }
          report[id] = readings;
          console.log(`${where}: ${readings.map((r) => `${r.probe} ${r.ratio}`).join(', ')}`);
        }
      } finally {
        await decoder.close();
      }
      await test.info().attach(`contrast-${vp.name}.json`, { body: JSON.stringify(report, null, 1), contentType: 'application/json' });
      expect(failures).toEqual([]);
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
