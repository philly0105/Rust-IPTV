/**
 * The top of a title's page: what stands behind a title without a picture, its name as the largest
 * type there is, and the one row of what can be done.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ItemRef, VodDetail } from '@/api/types';
import { useShellStore } from '@/shell';
import { Ident } from '@/shell/Ident';
import { nameSeed, useToastStore } from '@/ui';

import { MovieDetailPage } from '../pages/MovieDetailPage';
import { installDomStubs, makeSource, openHeroMenu, played, renderAt, settings, usePlayerStore } from './harness';

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  const call = async (cmd: string) => {
    const h = handlers[cmd];
    if (!h) throw new Error(`unmocked rpc ${cmd}`);
    return h(undefined);
  };
  return { handlers, call };
});

vi.mock('@/api/transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/transport')>();
  return { ...actual, rpc: (cmd: string) => rpcMock.call(cmd), rpcRaw: (cmd: string) => rpcMock.call(cmd) };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

const OFF = { enabled: false, mode: 'hide', autoAdult: false, unlockMinutes: 15, unlocked: false, failedAttempts: 0 };
const mref: ItemRef = { sourceId: 'src1', contentType: 'movie', itemId: 'm7' };
const detail = (extra: Partial<VodDetail['item']> = {}): VodDetail => ({
  item: { ref: mref, title: 'Harbor Lights', categoryId: 'c1', containerExtension: 'mkv', durationSeconds: 3600, ...extra },
  cast: [],
  backdrops: [],
  providerDetailsUnavailable: false,
});
const detailRoute = [{ path: '/s/:sourceId/movie/:itemId', element: <MovieDetailPage /> }];

beforeAll(installDomStubs);
beforeEach(() => {
  localStorage.clear();
  played.length = 0;
  usePlayerStore.getState().stop();
  useToastStore.setState({ toasts: [] });
  const h = rpcMock.handlers;
  for (const k of Object.keys(h)) delete h[k];
  const src = makeSource('src1', 'xtream', 'Alpha IPTV');
  h['sources.get'] = () => src;
  h['sources.list'] = () => [src];
  h['settings.get'] = () => settings();
  h['parental.status'] = () => OFF;
  h['catalog.categories'] = () => [];
  h['positions.watchedContains'] = () => [];
  h['watchlist.list'] = () => [];
  h['xtream.vodDetail'] = () => detail();
  h['favorites.contains'] = () => [];
  h['downloads.list'] = () => [];
  h['catalog.sameTitle'] = () => [];
  h['catalog.movies'] = () => ({ items: [], total: 0, offset: 0, limit: 0 });
  h['positions.get'] = () => null;
});
afterEach(() => cleanup());

/** The ground a name gives, as the page would paint it. */
function groundOf(name: string): string {
  const { container, unmount } = render(<Ident name={name} hero />);
  const ground = container.querySelector<HTMLElement>('[data-ident]')!.style.background;
  unmount();
  return ground;
}
const ground = () => document.querySelector<HTMLElement>('[data-hero-art] [data-ident]')?.style.background;

describe('a title page without a picture', () => {
  it("is lit in the colour of the title's name, and never an empty top", async () => {
    const own = groundOf('Harbor Lights');
    expect(own).not.toBe('');
    renderAt('/s/src1/movie/m7', detailRoute);
    await screen.findByRole('heading', { level: 1, name: 'Harbor Lights' });
    expect(ground()).toBe(own);
    // Behind the words, whose shade is drawn over it.
    const art = document.querySelector('[data-hero-art]')!;
    expect(art.querySelector('[data-ident]')!.compareDocumentPosition(art.querySelector('.melt-shade')!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("takes the colour of the name the rows show, not the provider's with its year", async () => {
    rpcMock.handlers['xtream.vodDetail'] = () => detail({ title: 'Harbor Lights (2021)', titleBase: 'Harbor Lights' });
    // The two names have different colours, so one tinted from the provider's name would fail below.
    expect(nameSeed('Harbor Lights (2021)')).not.toEqual(nameSeed('Harbor Lights'));
    const own = groundOf('Harbor Lights');
    renderAt('/s/src1/movie/m7', detailRoute);
    await screen.findByRole('heading', { level: 1, name: 'Harbor Lights' });
    expect(ground()).toBe(own);
  });

  it('leaves it out while there is a picture to show', async () => {
    rpcMock.handlers['xtream.vodDetail'] = () => detail({ posterUrl: 'https://img.example/harbor.jpg' });
    renderAt('/s/src1/movie/m7', detailRoute);
    await screen.findByRole('heading', { level: 1, name: 'Harbor Lights' });
    expect(document.querySelector('[data-hero-art] img')).not.toBeNull();
    expect(ground()).toBeUndefined();
  });
});

describe('the name of a title', () => {
  it('is billed as large as a page has it, under a bar that has only the way back', async () => {
    renderAt('/s/src1/movie/m7', detailRoute);
    const h1 = await screen.findByRole('heading', { level: 1, name: 'Harbor Lights' });
    expect(h1.className.split(' ')).toContain('bill');
    // 1 is what Home bills a short title with.
    expect(Number(h1.style.getPropertyValue('--bill'))).toBeGreaterThan(1);
    const header = useShellStore.getState().header!;
    expect(header.bare).toBe(true);
    expect(header.back).toBeTruthy();
    expect(screen.queryByTestId('page-head')).toBeNull();
  });
});

describe('the row of actions', () => {
  const row = () => within(screen.getByTestId('vod-hero-actions')).getAllByRole('button');

  it('has the main button first, Start over beside a Resume, and all that is done now and then in one menu', async () => {
    rpcMock.handlers['positions.get'] = () => ({ ref: mref, positionSeconds: 1200, durationSeconds: 3600, updatedAt: 'x', watched: false });
    renderAt('/s/src1/movie/m7', detailRoute);
    const resume = await screen.findByRole('button', { name: 'Resume · 40m left' });
    const buttons = row();
    expect(buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Resume · 40m left', 'Start over', 'My List', 'More actions for Harbor Lights']);
    expect(buttons[0]).toBe(resume);
    // One shape and one height for all of them.
    for (const b of buttons) {
      expect(b.className.split(' '), b.textContent ?? '').toEqual(expect.arrayContaining(['rounded-control', 'h-13']));
      expect(b.className, b.textContent ?? '').not.toContain('rounded-full');
    }
    expect(within(await openHeroMenu()).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Add to favorites', 'Mark as watched', 'Download']);
  });

  it('has no Start over for a title that has not begun', async () => {
    renderAt('/s/src1/movie/m7', detailRoute);
    await screen.findByRole('button', { name: 'Play' });
    expect(row().map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Play', 'My List', 'More actions for Harbor Lights']);
  });
});
