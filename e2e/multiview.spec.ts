import type { APIRequestContext, Page } from '@playwright/test';

import type { Channel, Page as RpcPage } from '../src/api/types';
import { ensureSource, resetApp, rpc } from './helpers/api';
import { MOCK, XTREAM } from './helpers/env';
import { expect, test } from './helpers/fixtures';
import { expectPlaying } from './helpers/media';
import { expectWatching, fullWindow, playerStrip } from './helpers/ui';

// Multi-view (contract C4, check 4): a wall of up to four live tiles. Every tile
// plays at once, exactly one has sound, and a tile whose stream fails shows its
// own error while the others keep playing.
//
// The tiles come from an M3U playlist added as text: four channels that point at
// the mock's live HLS (`/xtream/live/demo/secret/{id}.m3u8`) and one that points
// at the same route with a wrong password, which the mock answers with 401. An
// M3U source has no account limit, so the connection warning stays out of the
// way until the Xtream test asks for it (the demo account allows 2 streams).

const WALL_KEY = 'tsrust.multiview';
const PLAYLIST = 'Multiview Playlist';
const XTREAM_NAME = 'Multiview Xtream';

const liveUrl = (id: number) => `${MOCK}/xtream/live/${XTREAM.username}/${XTREAM.password}/${id}.m3u8`;
const BROKEN_URL = `${MOCK}/xtream/live/${XTREAM.username}/not-the-password/109.m3u8`;

const GOOD = ['Wall One', 'Wall Two', 'Wall Three', 'Wall Four'] as const;
const BROKEN = 'Wall Broken';

function playlistText(): string {
  const entries = [
    ...GOOD.map((name, i) => ({ name, url: liveUrl(101 + i) })),
    { name: BROKEN, url: BROKEN_URL },
  ];
  return [
    '#EXTM3U',
    ...entries.flatMap(({ name, url }, i) => [`#EXTINF:-1 tvg-id="wall.${i + 1}" tvg-chno="${i + 1}" group-title="Wall",${name}`, url]),
    '',
  ].join('\n');
}

let playlist: Channel[] = [];
let xtream: Channel[] = [];

async function liveChannels(request: APIRequestContext, sourceId: string): Promise<Channel[]> {
  const res = await rpc<RpcPage<Channel>>(request, 'catalog.channels', {
    sourceId,
    query: { offset: 0, limit: 50, sort: 'number', dir: 'asc' },
  });
  return res.items.filter((c) => !c.isRadio);
}

function byName(name: string): Channel {
  const ch = playlist.find((c) => c.name === name);
  if (!ch) throw new Error(`playlist has no channel named ${name}`);
  return ch;
}

interface SeedTile {
  key: string;
  channel: Channel;
}

/** Puts a wall into localStorage the way the store saves it, then opens /multiview. */
async function openWall(page: Page, tiles: SeedTile[], layout: '1x2' | '2x2' | '1+3' = '2x2'): Promise<void> {
  await page.goto('/');
  const value = JSON.stringify({
    v: 1,
    tiles: tiles.map(({ key, channel }) => ({ key, ref: channel.ref, title: channel.name })),
    layout,
    audioKey: tiles[0]?.key ?? null,
  });
  await page.evaluate(([k, v]) => {
    localStorage.setItem(k, v);
    localStorage.removeItem(`${k}.audio`);
  }, [WALL_KEY, value] as const);
  await page.goto('/multiview');
  await expect(page.getByTestId('multiview-wall')).toBeVisible();
  await expect(page.getByTestId('multiview-tile')).toHaveCount(tiles.length);
}

function tile(page: Page, key: string) {
  return page.locator(`[data-testid="multiview-tile"][data-tile-key="${key}"]`);
}

/** Waits until every listed tile has data and its clock moves forward by `advance` seconds. */
async function expectTilesPlaying(page: Page, keys: readonly string[], advance = 1): Promise<void> {
  const start = new Map<string, number>();
  await expect
    .poll(
      async () => {
        const states = await page.evaluate((ks) => {
          return ks.map((k) => {
            const v = document.querySelector<HTMLVideoElement>(`[data-testid="multiview-tile"][data-tile-key="${k}"] video`);
            if (!v) return { k, t: -1, ready: 0, paused: true, error: 'no video element' };
            return { k, t: v.currentTime, ready: v.readyState, paused: v.paused, error: v.error ? `media error ${v.error.code}` : null };
          });
        }, keys);
        const lagging: string[] = [];
        for (const s of states) {
          if (s.error) {
            lagging.push(`${s.k}: ${s.error}`);
            continue;
          }
          if (s.ready < 3 || s.paused) {
            lagging.push(`${s.k}: readyState ${s.ready}${s.paused ? ', paused' : ''}`);
            continue;
          }
          const first = start.get(s.k) ?? s.t;
          start.set(s.k, first);
          if (s.t - first < advance) lagging.push(`${s.k}: t=${s.t.toFixed(2)}`);
        }
        return lagging.length ? lagging.join('; ') : 'playing';
      },
      { timeout: 45_000, intervals: [250, 500, 1000], message: `tiles ${keys.join(', ')} should play and advance ${advance}s` },
    )
    .toBe('playing');
}

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Boxes of every slot drawn on the wall, in slot order: the tiles, and the next free one while there is room. */
function slotRects(page: Page): Promise<(Rect & { free: boolean })[]> {
  return page.locator('[data-testid="multiview-wall"] > [data-slot]').evaluateAll((els) =>
    els
      .map((el) => ({ r: el.getBoundingClientRect(), free: el.getAttribute('data-testid') === 'multiview-next-slot' }))
      .filter(({ r }) => r.width > 0 && r.height > 0)
      .map(({ r, free }) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, free })),
  );
}

/** Whether two boxes share more than a rounding pixel. */
function intersects(a: Rect, b: Rect): boolean {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
}

/**
 * The slots drawn on the wall: no two overlap, each tile has the shape of a TV picture (a free slot
 * under stacked tiles is lower), none runs off the side of the window, and stacked slots follow each
 * other without a band between them.
 */
async function expectSlotsTiled(page: Page, count: number): Promise<void> {
  await expect.poll(async () => (await slotRects(page)).length).toBe(count);
  // A tile that changes its place glides there: measure once every slot rests.
  await page.locator('[data-testid="multiview-wall"] > [data-slot]').evaluateAll((els) =>
    Promise.allSettled(els.flatMap((el) => el.getAnimations().map((a) => a.finished))),
  );
  const rects = await slotRects(page);
  const { width, rem } = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    rem: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
  }));
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]!;
    if (!r.free) expect((r.right - r.left) / (r.bottom - r.top), `shape of slot ${i + 1}: ${JSON.stringify(r)}`).toBeCloseTo(16 / 9, 1);
    expect(r.left, `slot ${i + 1} starts in the window`).toBeGreaterThanOrEqual(0);
    expect(r.right, `slot ${i + 1} ends in the window`).toBeLessThanOrEqual(width);
    for (let j = i + 1; j < rects.length; j++) {
      expect(intersects(r, rects[j]!), `slot ${i + 1} overlaps slot ${j + 1}: ${JSON.stringify([r, rects[j]])}`).toBe(false);
    }
  }
  // Stacked in one column: each slot starts within a gap of the one above.
  const oneColumn = rects.every((r) => Math.abs(r.left - rects[0]!.left) < 1);
  if (oneColumn) {
    for (let i = 1; i < rects.length; i++) {
      expect(rects[i]!.top - rects[i - 1]!.bottom, `gap above slot ${i + 1}`).toBeLessThanOrEqual(rem);
    }
  }
}

/** The whole wall is in view at once: nothing of it is cut off at the foot of its room. */
async function expectWallInView(page: Page): Promise<void> {
  const room = page.getByTestId('multiview-wall-host');
  expect(await room.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
}

async function setUiScale(page: Page, uiScale: number): Promise<void> {
  await rpc(page.request, 'settings.update', { patch: { uiScale } });
}

/** `muted` of every tile's video, in slot order. */
function mutedStates(page: Page): Promise<boolean[]> {
  return page.getByTestId('multiview-video').evaluateAll((els) => els.map((el) => (el as HTMLVideoElement).muted));
}

test.describe.serial('multi-view', () => {
  test.beforeAll(async ({ request }) => {
    await resetApp(request);
    const m3u = await rpc<{ id: string }>(request, 'sources.add', {
      kind: 'm3u',
      name: PLAYLIST,
      m3u: { origin: 'text', text: playlistText(), headers: {} },
    });
    playlist = await liveChannels(request, m3u.id);
    expect(playlist.map((c) => c.name).sort()).toEqual([...GOOD, BROKEN].sort());
    const xt = await ensureSource(request, 'xtream', XTREAM_NAME);
    xtream = (await liveChannels(request, xt.id)).slice(0, 4);
    expect(xtream).toHaveLength(4);
  });

  test('four tiles play at once and exactly one has sound', async ({ page }) => {
    const tiles = GOOD.map((name, i) => ({ key: `good-${i + 1}`, channel: byName(name) }));
    await openWall(page, tiles);
    const keys = tiles.map((t) => t.key);

    await expectTilesPlaying(page, keys);

    // Clicking a tile is the gesture that lets its sound play; the others stay muted.
    await tile(page, 'good-3').getByTestId('multiview-tile-main').click();
    await expect(tile(page, 'good-3')).toHaveAttribute('data-sound', 'true');
    await expect.poll(() => mutedStates(page)).toEqual([true, true, false, true]);
    await expect(page.locator('[data-testid="multiview-tile"][data-sound="true"]')).toHaveCount(1);

    // The number keys move the sound; still exactly one tile is audible.
    await page.keyboard.press('1');
    await expect(tile(page, 'good-1')).toHaveAttribute('data-sound', 'true');
    await expect.poll(() => mutedStates(page)).toEqual([false, true, true, true]);

    // Moving the sound did not stop anyone.
    await expectTilesPlaying(page, keys);
  });

  test('a broken stream shows its own error while the other three keep playing', async ({ page }) => {
    const tiles = [
      { key: 'ok-1', channel: byName(GOOD[0]) },
      { key: 'broken', channel: byName(BROKEN) },
      { key: 'ok-2', channel: byName(GOOD[1]) },
      { key: 'ok-3', channel: byName(GOOD[2]) },
    ];
    await openWall(page, tiles);

    const broken = tile(page, 'broken');
    await expect(broken.getByTestId('multiview-tile-error')).toBeVisible({ timeout: 30_000 });
    await expect(broken).toHaveAttribute('data-phase', 'error');
    await expect(broken.getByTestId('multiview-tile-retry')).toBeVisible();

    await expectTilesPlaying(page, ['ok-1', 'ok-2', 'ok-3']);
    for (const key of ['ok-1', 'ok-2', 'ok-3']) {
      await expect(tile(page, key).getByTestId('multiview-tile-error')).toHaveCount(0);
    }

    // Retrying the broken tile fails again on its own; the others are untouched.
    await broken.getByTestId('multiview-tile-retry').click();
    await expect(broken.getByTestId('multiview-tile-error')).toBeVisible({ timeout: 30_000 });
    await expectTilesPlaying(page, ['ok-1', 'ok-2', 'ok-3']);

    // Closing the broken tile leaves three playing tiles.
    await broken.getByTestId('multiview-tile-close').click();
    await expect(page.getByTestId('multiview-tile')).toHaveCount(3);
    await expectTilesPlaying(page, ['ok-1', 'ok-2', 'ok-3']);
  });

  test('more tiles than the account allows raise the connection warning', async ({ page }) => {
    // The demo account allows 2 connections; four of its channels go up.
    await openWall(
      page,
      xtream.map((channel, i) => ({ key: `xt-${i + 1}`, channel })),
    );
    const banner = page.getByTestId('multiview-limit-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(XTREAM_NAME);
    await expect(banner).toContainText('allows 2 streams');

    // Within what it allows, the line under the wall counts the connections in use.
    await openWall(
      page,
      xtream.slice(0, 2).map((channel, i) => ({ key: `xt-${i + 1}`, channel })),
    );
    // The name keeps its own reading direction inside the sentence, with marks nobody sees.
    await expect(page.getByTestId('multiview-connections')).toHaveText(new RegExp(`^2 of 2 connections in use at .?${XTREAM_NAME}.?$`));
    await expect(banner).toHaveCount(0);
  });

  test('stacked walls tile their slots: no overlap, no gaps (390 px and 1024x768 at 125 %)', async ({ page }) => {
    const four = GOOD.map((name, i) => ({ key: `stack-${i + 1}`, channel: byName(name) }));
    const two = four.slice(0, 2);

    await page.setViewportSize({ width: 390, height: 844 });
    for (const layout of ['2x2', '1+3'] as const) {
      await openWall(page, four, layout);
      await expectSlotsTiled(page, 4);
    }
    await openWall(page, two, '1x2');
    await expectSlotsTiled(page, 2);
    // Two tiles on a grid of four: the next free slot sits right after them, the last is left out.
    await openWall(page, two, '2x2');
    await expectSlotsTiled(page, 3);

    // The empty wall: what it is for, and the way to put the first channel up. No layout to choose yet.
    await page.evaluate((k) => localStorage.removeItem(k), WALL_KEY);
    await page.reload();
    const wall = page.getByTestId('multiview-wall');
    await expect(wall.getByRole('heading', { name: 'Up to four channels at once' })).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: 'Layout' })).toHaveCount(0);
    const add = (await wall.getByRole('button', { name: 'Add a channel' }).boundingBox())!;
    expect(add.x, 'Add a channel inside the viewport').toBeGreaterThanOrEqual(0);
    expect(add.x + add.width, 'Add a channel inside the viewport').toBeLessThanOrEqual(390);

    // 125 % UI scale on a 1024x768 window stays below the wall's 42rem breakpoint: stacked too.
    await setUiScale(page, 1.25);
    try {
      await page.setViewportSize({ width: 1024, height: 768 });
      await openWall(page, four, '2x2');
      await expectSlotsTiled(page, 4);
    } finally {
      await setUiScale(page, 1);
    }
  });

  test("a broken small tile keeps its buttons clear of the channel's name (1280x800, 1+3)", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const tiles = [
      { key: 'big', channel: byName(GOOD[0]) },
      { key: 'side-1', channel: byName(GOOD[1]) },
      { key: 'side-broken', channel: byName(BROKEN) },
      { key: 'side-3', channel: byName(GOOD[2]) },
    ];
    await openWall(page, tiles, '1+3');
    await expectSlotsTiled(page, 4);
    await expectWallInView(page);
    const broken = tile(page, 'side-broken');
    await expect(broken.getByTestId('multiview-tile-error')).toBeVisible({ timeout: 30_000 });
    const strip = (await broken.getByTestId('multiview-tile-strip').boundingBox())!;
    for (const button of await broken.getByTestId('multiview-tile-error').getByRole('button').all()) {
      const b = (await button.boundingBox())!;
      const r = { left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height };
      const s = { left: strip.x, top: strip.y, right: strip.x + strip.width, bottom: strip.y + strip.height };
      expect(intersects(r, s), `${await button.textContent()} over the channel's name: ${JSON.stringify([r, s])}`).toBe(false);
    }
  });

  test('what is started over the wall plays in the strip; Watch in the player keeps the window it opens', async ({ page }) => {
    const tiles = GOOD.slice(0, 2).map((name, i) => ({ key: `watch-${i + 1}`, channel: byName(name) }));
    await openWall(page, tiles, '1x2');
    await expectTilesPlaying(page, ['watch-1', 'watch-2']);

    // A channel from the command palette: the wall stays in sight, with the line that offers to end one of the two.
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await page.keyboard.press('ControlOrMeta+k');
    await expect(palette).toBeVisible();
    await page.keyboard.type(GOOD[2]);
    await palette.getByRole('option', { name: new RegExp(`^${GOOD[2]}`) }).click();
    await expect(playerStrip(page)).toContainText(GOOD[2]);
    await expect(fullWindow(page)).toBeHidden();
    await expect(page.getByTestId('multiview-main-playing')).toBeVisible();
    await expectTilesPlaying(page, ['watch-1', 'watch-2']);

    // A tile's own way into the player leaves for Live, and the window it opens stays.
    const second = tile(page, 'watch-2');
    await second.hover();
    await second.getByTestId('multiview-tile-watch').click();
    await expect(page).toHaveURL(/\/live(\/|$)/);
    await expectWatching(page, GOOD[1]);
    await expectPlaying(page, { advance: 1, selector: '[data-player-window-layer] video' });
    await expect(page.getByTestId('multiview-wall')).toHaveCount(0);

    // Back shows the page underneath, and once more the wall.
    await page.goBack();
    await expect(fullWindow(page)).toBeHidden();
    await expect(page.getByTestId('live-page')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/multiview$/);
    await expect(page.getByTestId('multiview-tile')).toHaveCount(2);
  });

  test('channels go on the wall from the picker, and keys drive the wall', async ({ page }) => {
    await page.goto('/');
    await page.evaluate((k) => localStorage.removeItem(k), WALL_KEY);
    await page.goto('/multiview');

    // An empty wall says what it is for and how to fill it. Its sound, its layout and the way to
    // clear it come with the channels.
    const head = page.getByTestId('multiview-head');
    await expect(head.getByRole('heading', { level: 1, name: 'Multi-view' })).toBeVisible();
    await expect(page.getByTestId('multiview-tile')).toHaveCount(0);
    await expect(page.getByTestId('multiview-foot')).toHaveCount(0);

    await page.getByTestId('multiview-wall').getByRole('button', { name: 'Add a channel' }).click();
    const picker = page.getByTestId('multiview-picker');
    await expect(picker).toBeVisible();
    await picker.getByRole('searchbox').or(picker.getByRole('textbox', { name: 'Search channels' })).first().fill('Wall');

    for (const name of [GOOD[0], GOOD[1]]) {
      const row = picker.getByRole('button', { name: `Add ${name} to the wall` });
      await row.click();
      await expect(picker.getByRole('button', { name: new RegExp(`^${name}, In slot \\d$`) })).toBeVisible();
    }
    await picker.getByRole('button', { name: 'Done' }).click();
    await expect(picker).toBeHidden();

    await expect(page.getByTestId('multiview-tile')).toHaveCount(2);
    await expect(page.getByTestId('multiview-foot')).toContainText('2 of 4 on the wall');
    await expect(head.getByRole('button', { name: 'Add a channel' })).toBeVisible();

    // One large to begin with; two channels of the same size stand side by side.
    const wall = page.getByTestId('multiview-wall');
    await expect(wall).toHaveAttribute('data-layout', '1+3');
    await head.getByRole('radio', { name: 'Same size' }).click();
    await expect(wall).toHaveAttribute('data-layout', '1x2');
    await expectSlotsTiled(page, 2);

    // Arrow keys move focus between tiles; Delete closes the focused one.
    const firstMain = page.getByTestId('multiview-tile-main').first();
    await firstMain.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('multiview-tile-main').nth(1)).toBeFocused();
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('multiview-tile')).toHaveCount(1);
    await expect(page.getByTestId('multiview-announcer')).toContainText(`Closed ${GOOD[1]}`);

    // The wall survives a reload.
    await page.reload();
    await expect(page.getByTestId('multiview-tile')).toHaveCount(1);
    await expect(page.getByTestId('multiview-tile')).toContainText(GOOD[0]);

    // Clear wall takes everything down, and Undo puts it back.
    await head.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Clear wall' }).click();
    await expect(page.getByTestId('multiview-tile')).toHaveCount(0);
    await page.locator('[data-toast-id]').filter({ hasText: 'Wall cleared' }).getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByTestId('multiview-tile')).toHaveCount(1);

    // F shows the wall full screen, with its controls over the pictures, and leaves it again.
    await page.keyboard.press('f');
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute('data-testid') ?? null)).toBe('multiview-stage');
    await expect(page.getByRole('group', { name: 'Wall controls' }).getByRole('button', { name: 'Exit full screen' })).toBeVisible();
    await page.keyboard.press('f');
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(false);

    // Back leaves the page, and the wall is as it was on the next visit.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page).not.toHaveURL(/\/multiview/);
    await page.goto('/multiview');
    await expect(page.getByTestId('multiview-tile')).toHaveCount(1);
  });
});
