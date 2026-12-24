/**
 * The content parts after the first review: the carousel loops with copies at both ends; a row
 * whose cards are not drawn still takes arrow and Tab focus and hands it to a card; a card whose art
 * failed keeps its name in looks without captions; the banner title keeps its descenders and never
 * shows a third line; the banner fits a short window; the preview panel's Tab edges lead back to
 * the card, and an expanding card says that it opens one; a trailer shows only once the player
 * says it plays.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ServiceId } from '@/api/types';

import { HeroBanner, TitleRow, TRAILER_DELAY_MS, type HeroLabels, type HeroSlideView, type TitleRowLabels, type TitleView } from '../kit/content';
import { CardArtwork, TitleCard } from '../kit/content/Card';
import { CAROUSEL_CLONES, fitTitle, heroRoomTier, HERO_TIGHT_REM, TRAILER_START_MS, trailerState } from '../kit/content/Hero';
import { HERO_ACTIONS } from '../kit/content/rowNav';
import { titleView } from '../kit/content/view';
import { ServiceThemeProvider } from '../kit/loader/context';
import { serviceBrand } from '../kit/loader/brands';
import type { ServiceTheme } from '../kit/theme';
import { REFERENCE_LAYOUT, REFERENCE_MOTION } from '../services/_default/index';
import { makeTitles } from './fixtures';

vi.mock('@/api/transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/transport')>();
  return { ...actual, rpc: async () => [], rpcRaw: async () => [] };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', () => ({}));

// ---------------------------------------------------------------- stubs

let reducedMotion = false;
function installMatchMedia() {
  window.matchMedia = ((query: string) => ({
    get matches() {
      if (query.includes('prefers-reduced-motion: reduce')) return reducedMotion;
      if (query.includes('hover: hover')) return true;
      return false;
    },
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

const observers = new Set<{ cb: IntersectionObserverCallback; targets: Set<Element>; self: IntersectionObserver }>();
let defaultVisible = true;
function installIntersection() {
  globalThis.IntersectionObserver = class {
    private readonly o: { cb: IntersectionObserverCallback; targets: Set<Element>; self: IntersectionObserver };
    constructor(cb: IntersectionObserverCallback) {
      this.o = { cb, targets: new Set(), self: this as unknown as IntersectionObserver };
      observers.add(this.o);
    }
    observe(el: Element) {
      this.o.targets.add(el);
      const visible = defaultVisible;
      queueMicrotask(() => this.o.targets.has(el) && this.o.cb([{ target: el, isIntersecting: visible } as IntersectionObserverEntry], this.o.self));
    }
    unobserve(el: Element) {
      this.o.targets.delete(el);
    }
    disconnect() {
      this.o.targets.clear();
      observers.delete(this.o);
    }
    takeRecords() {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
}

beforeAll(() => {
  installMatchMedia();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollTo ??= function scrollTo() {};
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
});

beforeEach(() => {
  reducedMotion = false;
  defaultVisible = true;
  installIntersection();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  observers.clear();
});

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
  });
}

// ---------------------------------------------------------------- fixtures

function theme(over: { motion?: Partial<ServiceTheme['motion']>; layout?: Partial<ServiceTheme['layout']> } = {}, id: ServiceId = 'netflix'): ServiceTheme {
  return { id, brand: serviceBrand(id), layout: { ...REFERENCE_LAYOUT, ...over.layout }, motion: { ...REFERENCE_MOTION, ...over.motion } };
}

function wrap(children: ReactNode, t: ServiceTheme = theme()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ServiceThemeProvider theme={t}>{children}</ServiceThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const ROW_LABELS: TitleRowLabels = { previous: 'Previous', next: 'Next' };
const HERO_LABELS: HeroLabels = {
  region: 'Featured',
  roleDescription: 'carousel',
  slide: 'slide',
  slidePosition: (i, n) => `Slide ${i} of ${n}`,
  previous: 'Previous slide',
  next: 'Next slide',
  pause: 'Pause',
  play: 'Play slides',
  ticks: 'Slides',
  trailer: (t) => `Trailer: ${t}`,
};

let urlSeed = 100;
function views(count: number, seed = 1): TitleView[] {
  urlSeed += 1;
  return makeTitles(count, seed).map((t, i) => ({ ...titleView(t), posterUrl: `/p/${urlSeed}-${i}.jpg`, backdropUrl: `/b/${urlSeed}-${i}.jpg` }));
}
function slides(count: number, extra: (i: number) => Partial<HeroSlideView> = () => ({})): HeroSlideView[] {
  return views(count, 4).map((v, i) => ({ ...v, actions: <button type="button">Play {v.title}</button>, ...extra(i) }));
}
const hero = () => document.querySelector<HTMLElement>('[data-svc="hero"]')!;
const css = readFileSync(resolve(__dirname, '../kit/content/content.css'), 'utf8');

// ---------------------------------------------------------------- carousel

describe('carousel loop', () => {
  const track = () => document.querySelector<HTMLElement>('[data-svc="hero-track"]')!;
  const index = () => track().style.getPropertyValue('--svc-hero-index');
  /** The track runs a transition, as the stylesheet gives it outside reduced motion. */
  function withTransition() {
    const real = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const cs = real(el, pseudo);
      if (el instanceof HTMLElement && el.dataset['svc'] === 'hero-track') return { ...cs, transitionDuration: '0.76s', transitionDelay: '0s' } as CSSStyleDeclaration;
      return cs;
    });
  }
  function endTransition() {
    const e = new Event('transitionend');
    Object.assign(e, { propertyName: 'transform' });
    act(() => void track().dispatchEvent(e));
  }

  it('draws copies of the slides at both ends: inert, hidden from assistive tech, without ids, after the real slides', async () => {
    const list = slides(4);
    render(wrap(<HeroBanner slides={list} labels={HERO_LABELS} variant="carousel" motion={false} />));
    await flushMicrotasks();
    const cards = [...track().children] as HTMLElement[];
    expect(cards).toHaveLength(4 + 2 * CAROUSEL_CLONES);
    // Real slides come first in the document; the start copies are placed first by `order`.
    expect(cards.slice(0, 4).every((c) => c.dataset['clone'] === undefined)).toBe(true);
    const clones = cards.filter((c) => c.dataset['clone'] !== undefined);
    expect(clones.map((c) => c.dataset['clone'])).toEqual(['end', 'end', 'start', 'start']);
    for (const c of clones) {
      expect(c.hasAttribute('inert')).toBe(true);
      expect(c.getAttribute('aria-hidden')).toBe('true');
      expect(c.querySelector('[id]')).toBeNull();
      expect(c.querySelector('iframe')).toBeNull();
    }
    // The start copies are the last slides, so the first card has a neighbour on each side.
    const titleOf = (c: HTMLElement) => c.querySelector('[data-svc="hero-title"]')!.textContent;
    expect(clones.slice(2).map(titleOf)).toEqual([list[2]!.title, list[3]!.title]);
    expect(clones.slice(0, 2).map(titleOf)).toEqual([list[0]!.title, list[1]!.title]);
    expect(index()).toBe(String(CAROUSEL_CLONES));
    expect(css).toMatch(/\[data-svc='hero-slide'\]\[data-clone='start'\]\) \{\s*order: -1;/);
    // Up from the rows reaches the real slide's actions, never a copy's.
    expect(document.querySelector(HERO_ACTIONS)!.closest('[data-clone]')).toBeNull();
    // One region and one group: the copies add nothing a screen reader reads.
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
  });

  it('turns forward from the last card onto the copy of the first, then lands on the first without motion', async () => {
    withTransition();
    const list = slides(3);
    render(wrap(<HeroBanner slides={list} labels={HERO_LABELS} variant="carousel" motion={false} />));
    await flushMicrotasks();
    fireEvent.click(screen.getByRole('tab', { name: list[2]!.title }));
    expect(index()).toBe(String(CAROUSEL_CLONES + 2));
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    // On to the copy of the first after the last, not back across every card.
    expect(index()).toBe(String(CAROUSEL_CLONES + 3));
    expect(track().style.transition).toBe('');
    endTransition();
    expect(index()).toBe(String(CAROUSEL_CLONES));
    expect(track().style.transition).toBe('');
    // And back from the first onto the copy of the last.
    fireEvent.click(screen.getByRole('button', { name: 'Previous slide' }));
    expect(index()).toBe(String(CAROUSEL_CLONES - 1));
    endTransition();
    expect(index()).toBe(String(CAROUSEL_CLONES + 2));
  });

  it('lands a loop in flight before the next turn, and lands it even when no transition end comes', async () => {
    withTransition();
    vi.useFakeTimers();
    const list = slides(3);
    render(wrap(<HeroBanner slides={list} labels={HERO_LABELS} variant="carousel" motion={false} />));
    await flushMicrotasks();
    fireEvent.click(screen.getByRole('tab', { name: list[2]!.title }));
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(index()).toBe(String(CAROUSEL_CLONES + 3));
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(index()).toBe(String(CAROUSEL_CLONES + 1));
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(index()).toBe(String(CAROUSEL_CLONES + 3));
    act(() => vi.advanceTimersByTime(1000));
    expect(index()).toBe(String(CAROUSEL_CLONES));
  });

  it('moves straight to the slide with reduced motion, where the track has no transition', async () => {
    reducedMotion = true;
    const list = slides(3);
    render(wrap(<HeroBanner slides={list} labels={HERO_LABELS} variant="carousel" />));
    await flushMicrotasks();
    fireEvent.click(screen.getByRole('tab', { name: list[2]!.title }));
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(index()).toBe(String(CAROUSEL_CLONES));
    expect(hero().dataset['change']).toBe('none');
  });

  it('draws no copies for a single slide or the other layouts', async () => {
    const r = render(wrap(<HeroBanner slides={slides(1)} labels={HERO_LABELS} variant="carousel" />));
    expect(document.querySelectorAll('[data-clone]')).toHaveLength(0);
    r.unmount();
    render(wrap(<HeroBanner slides={slides(3)} labels={HERO_LABELS} variant="billboard" />));
    expect(document.querySelectorAll('[data-clone]')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- rows not drawn yet

describe('rows whose cards are not drawn', () => {
  const rowEl = (id: string) => document.querySelector<HTMLElement>(`[data-svc="row"][data-row="${id}"]`)!;
  const cardsOf = (row: HTMLElement) => Array.from(row.querySelectorAll<HTMLElement>('[data-svc="card-link"]'));
  const standIn = (row: HTMLElement) => row.querySelector<HTMLElement>('[data-svc="row-pending"]');

  it('offers a stand-in that holds the row’s Tab stop and joins the arrow paths', async () => {
    defaultVisible = false;
    render(wrap(<TitleRow id="far" title="Far" titles={views(8)} labels={ROW_LABELS} />));
    await flushMicrotasks();
    const row = rowEl('far');
    expect(cardsOf(row)).toHaveLength(0);
    const el = standIn(row)!;
    expect(el.tabIndex).toBe(0);
    expect(el.getAttribute('role')).toBe('group');
    expect(el.getAttribute('aria-labelledby')).toBe(row.querySelector('[data-svc="row-title"]')!.id);
    expect(el.closest('[data-svc-nav]')).not.toBeNull();
  });

  it('one ArrowDown reaches the next row and lands on a card, without drawing rows further down', async () => {
    defaultVisible = false;
    render(
      wrap(
        <>
          <TitleRow id="one" title="One" titles={views(10, 2)} labels={ROW_LABELS} eager />
          <TitleRow id="two" title="Two" titles={views(10, 3)} labels={ROW_LABELS} />
          <TitleRow id="three" title="Three" titles={views(10, 5)} labels={ROW_LABELS} />
        </>,
      ),
    );
    await flushMicrotasks();
    act(() => cardsOf(rowEl('one'))[0]!.focus());
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect((document.activeElement as HTMLElement).closest('[data-svc="row"]')).toBe(rowEl('two'));
    expect((document.activeElement as HTMLElement).dataset['svc']).toBe('card-link');
    expect(cardsOf(rowEl('three'))).toHaveLength(0);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect((document.activeElement as HTMLElement).closest('[data-svc="row"]')).toBe(rowEl('three'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect((document.activeElement as HTMLElement).closest('[data-svc="row"]')).toBe(rowEl('one'));
  });

  it('Tab onto the stand-in draws the row and gives focus to its first card', async () => {
    defaultVisible = false;
    render(wrap(<TitleRow id="far" title="Far" titles={views(8)} labels={ROW_LABELS} />));
    await flushMicrotasks();
    act(() => standIn(rowEl('far'))!.focus());
    expect(document.activeElement).toBe(cardsOf(rowEl('far'))[0]);
  });

  it('keeps focus on the stand-in while the titles load, then hands it to a card', async () => {
    defaultVisible = false;
    const list = views(6);
    const r = render(wrap(<TitleRow id="slow" title="Slow" titles={undefined} loading labels={ROW_LABELS} />));
    await flushMicrotasks();
    const el = standIn(rowEl('slow'))!;
    act(() => el.focus());
    expect(document.activeElement).toBe(el);
    // A second row's stand-in is still reachable meanwhile: focus is not stuck.
    expect(el.getAttribute('aria-busy')).toBe('true');
    r.rerender(wrap(<TitleRow id="slow" title="Slow" titles={list} labels={ROW_LABELS} />));
    expect(document.activeElement).toBe(cardsOf(rowEl('slow'))[0]);
  });

  it('leaves focus alone when it moved on before the titles came', async () => {
    defaultVisible = false;
    const r = render(
      wrap(
        <>
          <button type="button">Elsewhere</button>
          <TitleRow id="slow" title="Slow" titles={undefined} loading labels={ROW_LABELS} />
        </>,
      ),
    );
    await flushMicrotasks();
    act(() => standIn(rowEl('slow'))!.focus());
    const other = screen.getByRole('button', { name: 'Elsewhere' });
    act(() => other.focus());
    r.rerender(
      wrap(
        <>
          <button type="button">Elsewhere</button>
          <TitleRow id="slow" title="Slow" titles={views(4)} labels={ROW_LABELS} />
        </>,
      ),
    );
    expect(document.activeElement).toBe(other);
  });
});

// ---------------------------------------------------------------- failed art

describe('a card whose art failed', () => {
  const view = (): TitleView => ({ ...views(1)[0]!, title: 'Letters from Saltreach' });

  it('carries its title over the poster tile, shown in looks without a caption', () => {
    const v = view();
    render(wrap(<CardArtwork view={{ ...v, backdropUrl: undefined }} art="poster" width={168} />));
    const name = document.querySelector('[data-svc="card-art-name"]')!;
    expect(name.getAttribute('data-title')).toBe('Letters from Saltreach');
    expect(name.getAttribute('aria-hidden')).toBe('true');
    // Drawn by CSS from the attribute, so the card's text holds the title once.
    expect(name.textContent).toBe('');
    expect(css).toMatch(/:where\(\[data-svc='card-art-name'\]\)::before \{\s*content: attr\(data-title\);/);
    expect(css).toMatch(/:where\(\[data-svc='card'\]:not\(\[data-caption='always'\]\)\) :where\(\[data-svc='card-art'\]:has\(\[data-poster-fallback\]\)\) > :where\(\[data-svc='card-art-name'\]\) \{\s*display: flex;/);
    // The initials give way to the title.
    expect(css).toMatch(/:where\(\[data-poster-fallback\]\) > \* \{\s*visibility: hidden;/);
  });

  it('a wide card drawn from a poster keeps the title when the poster fails', () => {
    const v = { ...view(), backdropUrl: undefined, posterUrl: '/p/broken.jpg' };
    render(wrap(<CardArtwork view={v} art="landscape" width={296} />));
    fireEvent.error(document.querySelector('[data-svc="card-fallback-poster"] img')!);
    const art = document.querySelector('[data-svc="card-art"]')!;
    expect(art.hasAttribute('data-failed')).toBe(true);
    expect(art.querySelector('[data-svc="card-art-name"]')!.getAttribute('data-title')).toBe(v.title);
  });

  it('a wide backdrop card names itself through its foot title, which shows when the art fails', () => {
    const v = view();
    render(wrap(<TitleCard view={v} art="landscape" caption="none" hover="scale" labels={ROW_LABELS} width={296} current={false} open={false} rootProps={{ ref: () => undefined, tabIndex: 0, 'aria-label': v.title, 'data-svc': 'card-link', 'data-grid-index': 0 }} />));
    expect(document.querySelector('[data-svc="card-art-name"]')).toBeNull();
    expect(document.querySelector('[data-svc="card-art-title"]')!.textContent).toBe(v.title);
    expect(css).toMatch(/:where\(\[data-svc='card-frame'\]:has\(> \[data-svc='card-art'\] \[data-poster-fallback\]\)\) > :where\(\[data-svc='card-art-foot'\]\) :where\(\[data-svc='card-art-title'\]\) \{\s*display: block;/);
  });
});

// ---------------------------------------------------------------- banner title

describe('banner title', () => {
  it('pads the clamp so the last line’s descenders show, and gives the room back', () => {
    const rule = css.slice(css.indexOf(":where([data-svc='hero-title']) {"));
    expect(rule.slice(0, rule.indexOf('}'))).toMatch(/margin: 0 0 -0\.2em;\s*padding-block-end: 0\.2em;/);
  });

  it('cuts a title that would overflow to whole words and an ellipsis, so no third line peeks into the padding', () => {
    const el = document.createElement('h2');
    el.appendChild(document.createTextNode(''));
    // Two lines hold 24 characters in this fake layout.
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 100 });
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => ((el.textContent ?? '').length > 24 ? 150 : 100) });
    fitTitle(el, 'Thunder over Juniper Ridge and the Glyphs');
    expect(el.textContent).toBe('Thunder over Juniper…');
    fitTitle(el, 'Juniper Ridge');
    expect(el.textContent).toBe('Juniper Ridge');
  });

  it('keeps the whole title as the heading’s name', async () => {
    const list = slides(1, () => ({ title: 'A Very Long Title' }));
    render(wrap(<HeroBanner slides={list} labels={HERO_LABELS} />));
    expect(screen.getByRole('heading', { level: 2, name: 'A Very Long Title' })).toBeTruthy();
  });
});

// ---------------------------------------------------------------- short windows

describe('banner in a short window', () => {
  it('goes compact only when its height does not fit the room, tighter under the tight mark', () => {
    expect(heroRoomTier(700, 600, 16)).toBeUndefined();
    expect(heroRoomTier(341, 460, 16)).toBe('short');
    expect(heroRoomTier(HERO_TIGHT_REM * 16 - 1, 400, 16)).toBe('tight');
    expect(heroRoomTier(0, 400, 16)).toBeUndefined();
  });

  it('never grows past the measured room, whatever floor a look gives its height', () => {
    expect(css).toMatch(/min-height: min\(var\(--svc-hero-height\), var\(--svc-hero-room, 100vh\)\);/);
  });

  it('draws a compact copy in a short room, with weight enough to beat a look’s spacing for tall banners', () => {
    expect(css).toMatch(/\n\[data-svc='hero'\]\[data-room\] \[data-svc='hero-frame'\] \[data-svc='hero-plot'\] \{\s*display: none;/);
    expect(css).toMatch(/\n\[data-svc='hero'\]\[data-room\] \[data-svc='hero-frame'\] \[data-svc='hero-slides'\] \[data-svc='hero-slide'\] \{\s*padding-block: calc\(var\(--svc-top-bar-offset, 0px\) \+ 0\.75rem\) 3\.25rem;/);
    expect(css).toMatch(/\[data-svc='hero'\]\[data-room\]\[data-variant='carousel'\] \[data-svc='hero-frame'\] \[data-svc='hero-track'\] \[data-svc='hero-card'\] \{\s*height: max\(9rem, calc\(var\(--svc-hero-room\) - 5\.75rem\)\);/);
  });

  it('writes the room on the banner', async () => {
    render(wrap(<HeroBanner slides={slides(2)} labels={HERO_LABELS} />));
    expect(hero().style.getPropertyValue('--svc-hero-room')).toMatch(/^\d+px$/);
  });
});

// ---------------------------------------------------------------- preview panel

describe('preview panel focus', () => {
  const expandTheme = () => theme({ motion: { cardHover: 'expand', hoverDelayMs: 450 } });
  const panel = () => document.querySelector<HTMLElement>('[data-svc="preview"]');
  const rowCards = () => Array.from(document.querySelectorAll<HTMLElement>('[data-svc="card-link"]'));

  function renderExpand() {
    render(
      wrap(
        <TitleRow
          id="ex"
          title="Ex"
          titles={views(4)}
          labels={ROW_LABELS}
          eager
          previewActions={(v) => (
            <>
              <button type="button">Play {v.title}</button>
              <button type="button">Details</button>
            </>
          )}
        />,
        expandTheme(),
      ),
    );
  }

  it('says that Space opens a panel, before it opens', () => {
    renderExpand();
    const card = rowCards()[1]!;
    expect(card.getAttribute('aria-haspopup')).toBe('dialog');
    expect(card.getAttribute('aria-expanded')).toBe('false');
    expect(card.getAttribute('aria-keyshortcuts')).toBe('Space');
    act(() => card.focus());
    fireEvent.keyDown(card, { key: ' ' });
    expect(rowCards()[1]!.getAttribute('aria-expanded')).toBe('true');
    expect(rowCards()[1]!.getAttribute('aria-controls')).toBe(panel()!.id);
  });

  it('carries none of it when the cards do not expand', () => {
    render(wrap(<TitleRow id="plain" title="Plain" titles={views(2)} labels={ROW_LABELS} eager />));
    expect(rowCards()[0]!.hasAttribute('aria-haspopup')).toBe(false);
    expect(rowCards()[0]!.hasAttribute('aria-expanded')).toBe(false);
  });

  it('Tab past the last action closes the panel and gives focus back to the card', () => {
    renderExpand();
    const card = rowCards()[2]!;
    act(() => card.focus());
    fireEvent.keyDown(card, { key: ' ' });
    const last = screen.getByRole('button', { name: 'Details' });
    act(() => last.focus());
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(rowCards()[2]);
  });

  it('Tab between the actions stays in the panel', () => {
    renderExpand();
    const card = rowCards()[2]!;
    act(() => card.focus());
    fireEvent.keyDown(card, { key: ' ' });
    const first = document.activeElement as HTMLElement;
    fireEvent.keyDown(first, { key: 'Tab' });
    expect(panel()).not.toBeNull();
  });

  it('Shift+Tab from the first action closes the panel back to the card', () => {
    renderExpand();
    const card = rowCards()[0]!;
    act(() => card.focus());
    fireEvent.keyDown(card, { key: ' ' });
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(rowCards()[0]);
  });

  it('closes when focus falls to the page itself', () => {
    vi.useFakeTimers();
    renderExpand();
    const card = rowCards()[0]!;
    act(() => card.focus());
    fireEvent.keyDown(card, { key: ' ' });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => vi.advanceTimersByTime(1));
    expect(panel()).toBeNull();
  });
});

// ---------------------------------------------------------------- trailer

describe('trailer only once it plays', () => {
  const frame = () => document.querySelector<HTMLIFrameElement>('iframe[data-svc="hero-trailer"]');
  const activeTitle = () => document.querySelector('[data-svc="hero-slide"][data-state="active"] [data-svc="hero-title"]')?.getAttribute('aria-label');
  const say = (data: unknown, origin = 'https://www.youtube-nocookie.com', source: MessageEventSource | null = frame()!.contentWindow) =>
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: typeof data === 'string' ? data : JSON.stringify(data), origin, source }));
    });

  async function renderTrailer(dwellMs = 60_000) {
    const list = slides(2, (i) => ({ trailerKey: i === 0 ? 'abcDEF12345' : 'zyxWVU98765' }));
    render(wrap(<HeroBanner slides={list} labels={HERO_LABELS} trailers dwellMs={dwellMs} />));
    await flushMicrotasks();
    return list;
  }

  it('reads the player’s state from its messages', () => {
    expect(trailerState('{"event":"onStateChange","info":1}')).toBe('playing');
    expect(trailerState({ event: 'infoDelivery', info: { playerState: 1, currentTime: 2 } })).toBe('playing');
    expect(trailerState('{"event":"initialDelivery","info":{"playerState":-1}}')).toBeNull();
    expect(trailerState('{"event":"onStateChange","info":3}')).toBeNull();
    expect(trailerState('{"event":"onError","info":150}')).toBe('error');
    expect(trailerState('not json')).toBeNull();
  });

  it('keeps the art while the frame only loaded (an error page loads too), and the rotation going', async () => {
    vi.useFakeTimers();
    const list = await renderTrailer(TRAILER_DELAY_MS + 1000);
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS + 10));
    fireEvent.load(frame()!);
    expect(frame()!.dataset['shown']).toBeUndefined();
    expect(hero().dataset['trailer']).toBeUndefined();
    act(() => vi.advanceTimersByTime(1000));
    expect(activeTitle()).toBe(list[1]!.title);
  });

  it('ignores messages from anywhere but the player in its frame', async () => {
    vi.useFakeTimers();
    await renderTrailer();
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS + 10));
    say({ event: 'onStateChange', info: 1 }, 'https://example.invalid');
    say({ event: 'onStateChange', info: 1 }, 'https://www.youtube-nocookie.com', window);
    expect(frame()!.dataset['shown']).toBeUndefined();
    say({ event: 'onStateChange', info: 1 });
    expect(frame()!.dataset['shown']).toBe('true');
  });

  it('asks the player for its state until it answers', async () => {
    vi.useFakeTimers();
    await renderTrailer();
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS + 10));
    const post = vi.spyOn(frame()!.contentWindow!, 'postMessage');
    act(() => vi.advanceTimersByTime(600));
    expect(post).toHaveBeenCalledWith(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), 'https://www.youtube-nocookie.com');
    say({ event: 'initialDelivery', info: { playerState: -1 } });
    post.mockClear();
    act(() => vi.advanceTimersByTime(600));
    expect(post).not.toHaveBeenCalled();
  });

  it('gives up when it never plays: the frame goes and that slide does not try again', async () => {
    vi.useFakeTimers();
    await renderTrailer();
    fireEvent.pointerEnter(hero(), { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS + 10));
    expect(frame()).not.toBeNull();
    act(() => vi.advanceTimersByTime(TRAILER_START_MS));
    expect(frame()).toBeNull();
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS * 4));
    expect(frame()).toBeNull();
  });

  it('gives up at once when the player reports an error, and the next slide still tries its own', async () => {
    vi.useFakeTimers();
    await renderTrailer();
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS + 10));
    say({ event: 'onError', info: 150 });
    expect(frame()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS + 10));
    expect(new URL(frame()!.src).pathname).toBe('/embed/zyxWVU98765');
  });
});
