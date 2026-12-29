/**
 * The content parts: the banner's rotation and every pause rule, reduced motion, the art fallback
 * order, the trailer's start and stop rules and its host; rows' keyboard paths (along a row, right
 * to left, between rows, up to the banner), lazy mounting; hover intent, the preview panel's open,
 * close and keyboard path, touch never opening it; overrides receiving the documented props; and
 * the grid's sparse paging.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ServiceId } from '@/api/types';
import { setUiScaleState } from '@/ui';

import {
  BrandTiles,
  HeroBanner,
  NumberedRow,
  PreviewPanel,
  TitleGrid,
  TitleRow,
  TRAILER_DELAY_MS,
  TRAILER_MAX_MS,
  type BrandTileProps,
  type ContentComponents,
  type HeroLabels,
  type HeroLayoutProps,
  type HeroSlideView,
  type PreviewPanelProps,
  type RowHeaderProps,
  type TitleCardProps,
  type TitleGridPage,
  type TitleRowLabels,
  type TitleView,
} from '../kit/content';
import { HERO_DRIFT_IDLE_MS, heroArtKind, heroArtSources, swipeStep, trailerSrc } from '../kit/content/Hero';
import { placePreview, PREVIEW_CLOSE_GRACE_MS } from '../kit/content/Preview';
import { trackStep } from '../kit/content/rowNav';
import { mountedFor, trackEdges } from '../kit/content/Track';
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

/** IntersectionObserver the test drives. New targets report `defaultVisible` at once, as browsers report a first entry. */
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
function intersect(el: Element, isIntersecting: boolean) {
  act(() => {
    for (const o of [...observers]) if (o.targets.has(el)) o.cb([{ target: el, isIntersecting } as IntersectionObserverEntry], o.self);
  });
}

beforeAll(() => {
  installMatchMedia();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollTo ??= function scrollTo() {};
  Element.prototype.scrollBy ??= function scrollBy() {};
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
});

beforeEach(() => {
  // The widths here are at one rem of 15 px, whatever share of the scale a window gets (theme.tsx).
  setUiScaleState(1, 'comfortable');
  reducedMotion = false;
  defaultVisible = true;
  installIntersection();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  observers.clear();
});

// ---------------------------------------------------------------- fixtures

function theme(over: { motion?: Partial<ServiceTheme['motion']>; layout?: Partial<ServiceTheme['layout']>; components?: Partial<ContentComponents> } = {}, id: ServiceId = 'netflix'): ServiceTheme {
  return {
    id,
    brand: serviceBrand(id),
    layout: { ...REFERENCE_LAYOUT, ...over.layout },
    motion: { ...REFERENCE_MOTION, ...over.motion },
    ...(over.components ? { components: over.components } : {}),
  };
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

const ROW_LABELS: TitleRowLabels = { previous: 'Previous', next: 'Next', watched: 'Watched', onMyList: 'On My List', locked: 'Locked', progress: (f) => `${Math.round(f * 100)}% watched` };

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

let urlSeed = 0;
function views(count: number, seed = 1): TitleView[] {
  urlSeed += 1;
  return makeTitles(count, seed).map((t, i) => ({ ...titleView(t), posterUrl: `/p/${urlSeed}-${i}.jpg`, backdropUrl: `/b/${urlSeed}-${i}.jpg` }));
}

function slides(count: number, extra: (i: number) => Partial<HeroSlideView> = () => ({})): HeroSlideView[] {
  return views(count, 4).map((v, i) => ({ ...v, actions: <button type="button">Play {v.title}</button>, ...extra(i) }));
}

const activeTitle = () => document.querySelector('[data-svc="hero-slide"][data-state="active"] [data-svc="hero-title"]')?.textContent;
const hero = () => document.querySelector<HTMLElement>('[data-svc="hero"]')!;

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
  });
}

// ---------------------------------------------------------------- banner

describe('banner rotation', () => {
  const DWELL = 1000;
  /** One dwell per act: each turn arms the next timer in an effect. */
  const turns = (n: number) => {
    for (let i = 0; i < n; i++) act(() => vi.advanceTimersByTime(DWELL));
  };

  async function renderHero(props: Partial<Parameters<typeof HeroBanner>[0]> = {}, t?: ServiceTheme) {
    const list = props.slides ?? slides(3);
    const r = render(wrap(<HeroBanner slides={list} labels={HERO_LABELS} dwellMs={DWELL} {...props} />, t));
    await flushMicrotasks();
    return { ...r, list };
  }

  it('turns to the next slide after the dwell, and wraps', async () => {
    vi.useFakeTimers();
    const { list } = await renderHero();
    expect(activeTitle()).toBe(list[0]!.title);
    act(() => vi.advanceTimersByTime(DWELL));
    expect(activeTitle()).toBe(list[1]!.title);
    turns(2);
    expect(activeTitle()).toBe(list[0]!.title);
  });

  it('pauses while the pointer is over it and keeps the time already spent', async () => {
    vi.useFakeTimers();
    const { list } = await renderHero();
    act(() => vi.advanceTimersByTime(600));
    fireEvent.pointerEnter(hero(), { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(DWELL * 3));
    expect(activeTitle()).toBe(list[0]!.title);
    fireEvent.pointerLeave(hero(), { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(399));
    expect(activeTitle()).toBe(list[0]!.title);
    act(() => vi.advanceTimersByTime(2));
    expect(activeTitle()).toBe(list[1]!.title);
  });

  it('pauses while focus is inside', async () => {
    vi.useFakeTimers();
    const { list } = await renderHero();
    act(() => screen.getByRole('button', { name: `Play ${list[0]!.title}` }).focus());
    act(() => vi.advanceTimersByTime(DWELL * 3));
    expect(activeTitle()).toBe(list[0]!.title);
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => vi.advanceTimersByTime(DWELL));
    expect(activeTitle()).toBe(list[1]!.title);
  });

  it('pauses while the window is hidden or unfocused', async () => {
    vi.useFakeTimers();
    const { list } = await renderHero();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    act(() => vi.advanceTimersByTime(DWELL * 3));
    expect(activeTitle()).toBe(list[0]!.title);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    act(() => void window.dispatchEvent(new Event('blur')));
    act(() => vi.advanceTimersByTime(DWELL * 3));
    expect(activeTitle()).toBe(list[0]!.title);
    act(() => void window.dispatchEvent(new Event('focus')));
    act(() => vi.advanceTimersByTime(DWELL));
    expect(activeTitle()).toBe(list[1]!.title);
  });

  it('pauses while scrolled out of view', async () => {
    vi.useFakeTimers();
    const { list } = await renderHero();
    intersect(hero(), false);
    act(() => vi.advanceTimersByTime(DWELL * 3));
    expect(activeTitle()).toBe(list[0]!.title);
    expect(hero().dataset['drift']).toBeUndefined();
    intersect(hero(), true);
    act(() => vi.advanceTimersByTime(DWELL));
    expect(activeTitle()).toBe(list[1]!.title);
  });

  it('rests after two rounds without input, and the next input resumes it', async () => {
    vi.useFakeTimers();
    const { list } = await renderHero();
    turns(6);
    expect(activeTitle()).toBe(list[0]!.title);
    expect(hero().dataset['running']).toBeUndefined();
    turns(4);
    expect(activeTitle()).toBe(list[0]!.title);
    act(() => void window.dispatchEvent(new Event('pointermove')));
    act(() => vi.advanceTimersByTime(DWELL));
    expect(activeTitle()).toBe(list[1]!.title);
  });

  it('pauses on the pause toggle, and previous, next and the ticks move it', async () => {
    vi.useFakeTimers();
    const { list } = await renderHero();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    act(() => vi.advanceTimersByTime(DWELL * 3));
    expect(activeTitle()).toBe(list[0]!.title);
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(activeTitle()).toBe(list[1]!.title);
    fireEvent.click(screen.getByRole('button', { name: 'Previous slide' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous slide' }));
    expect(activeTitle()).toBe(list[2]!.title);
    fireEvent.click(screen.getByRole('tab', { name: list[1]!.title }));
    expect(activeTitle()).toBe(list[1]!.title);
  });

  it('gives the ticks roving focus with arrows, Home and End', async () => {
    const { list } = await renderHero();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    act(() => tabs[0]!.focus());
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getAllByRole('tab')[1]);
    expect(activeTitle()).toBe(list[1]!.title);
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(activeTitle()).toBe(list[2]!.title);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(activeTitle()).toBe(list[0]!.title);
  });

  it('turns on a sideways swipe, not on a scroll', async () => {
    const { list } = await renderHero();
    fireEvent.pointerDown(hero(), { pointerType: 'touch', pointerId: 1, isPrimary: true, clientX: 300, clientY: 100 });
    fireEvent.pointerUp(hero(), { pointerType: 'touch', pointerId: 1, clientX: 200, clientY: 110 });
    expect(activeTitle()).toBe(list[1]!.title);
    expect(swipeStep(-100, 10, false)).toBe(1);
    expect(swipeStep(100, 10, true)).toBe(1);
    expect(swipeStep(-60, 200, false)).toBe(0);
    expect(swipeStep(-20, 0, false)).toBe(0);
  });

  it('stays still with reduced motion: no rotation, no drift, no animated change, no pause toggle', async () => {
    reducedMotion = true;
    vi.useFakeTimers();
    const { list } = await renderHero();
    act(() => vi.advanceTimersByTime(DWELL * 5));
    expect(activeTitle()).toBe(list[0]!.title);
    expect(hero().dataset['change']).toBe('none');
    expect(hero().dataset['drift']).toBeUndefined();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(document.querySelector('[data-state="leaving"]')).toBeNull();
  });

  it('stays still when the banner motion setting is off', async () => {
    vi.useFakeTimers();
    const { list } = await renderHero({ motion: false });
    act(() => vi.advanceTimersByTime(DWELL * 5));
    expect(activeTitle()).toBe(list[0]!.title);
    expect(hero().dataset['drift']).toBeUndefined();
  });

  it('drifts and changes by the look: fade or slide, and marks the leaving slide', async () => {
    await renderHero({}, theme({ motion: { heroChange: 'slide', heroDrift: true } }));
    expect(hero().dataset['change']).toBe('slide');
    expect(hero().dataset['drift']).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Previous slide' }));
    expect(hero().dataset['direction']).toBe('previous');
    expect(document.querySelectorAll('[data-svc="hero-layer"][data-state="leaving"]')).toHaveLength(1);
  });

  describe('drift', () => {
    const drifting = () => {
      const { drift, driftHeld } = hero().dataset;
      // One or the other, never neither: taking the animation away would send the picture back to its start.
      expect([drift, driftHeld].filter((v) => v === '')).toHaveLength(1);
      return drift === '';
    };
    const input = (type = 'pointermove') => act(() => void window.dispatchEvent(new Event(type)));

    it('holds where it is while the window is unfocused or hidden or the banner is out of view', async () => {
      await renderHero();
      expect(drifting()).toBe(true);
      input('blur');
      expect(drifting()).toBe(false);
      input('focus');
      expect(drifting()).toBe(true);
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
      expect(drifting()).toBe(false);
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
      expect(drifting()).toBe(true);
      intersect(hero(), false);
      expect(drifting()).toBe(false);
      intersect(hero(), true);
      expect(drifting()).toBe(true);
    });

    it('takes a press for focus, but not a pointer passing over an unfocused window', async () => {
      await renderHero();
      for (const press of ['pointerdown', 'keydown']) {
        input('blur');
        input('pointermove');
        expect(drifting()).toBe(false);
        input(press);
        expect(drifting()).toBe(true);
        expect(hero().dataset['running']).toBe('true');
      }
    });

    it('holds when the rotation rests, not before, and the next input moves it again', async () => {
      vi.useFakeTimers();
      await renderHero();
      turns(5);
      expect(drifting()).toBe(true);
      turns(1);
      expect(drifting()).toBe(false);
      input();
      expect(drifting()).toBe(true);
    });

    it('keeps moving while the slides turn, however long a round takes', async () => {
      vi.useFakeTimers();
      await renderHero({ dwellMs: HERO_DRIFT_IDLE_MS });
      act(() => vi.advanceTimersByTime(HERO_DRIFT_IDLE_MS));
      act(() => vi.advanceTimersByTime(HERO_DRIFT_IDLE_MS / 2));
      expect(drifting()).toBe(true);
    });

    it('holds on a banner of one slide after a while without input', async () => {
      vi.useFakeTimers();
      await renderHero({ slides: slides(1) });
      act(() => vi.advanceTimersByTime(HERO_DRIFT_IDLE_MS / 2));
      input();
      act(() => vi.advanceTimersByTime(HERO_DRIFT_IDLE_MS - 1));
      expect(drifting()).toBe(true);
      act(() => vi.advanceTimersByTime(1));
      expect(drifting()).toBe(false);
      input('keydown');
      expect(drifting()).toBe(true);
      act(() => vi.advanceTimersByTime(HERO_DRIFT_IDLE_MS));
      expect(drifting()).toBe(false);
      input('focus');
      expect(drifting()).toBe(true);
    });

    it('holds under a pointer or focus left on the banner, where no turn is counted', async () => {
      vi.useFakeTimers();
      const { list } = await renderHero();
      fireEvent.pointerEnter(hero(), { pointerType: 'mouse' });
      expect(drifting()).toBe(true);
      act(() => vi.advanceTimersByTime(HERO_DRIFT_IDLE_MS));
      expect(drifting()).toBe(false);
      input();
      fireEvent.pointerLeave(hero(), { pointerType: 'mouse' });
      act(() => screen.getByRole('button', { name: `Play ${list[0]!.title}` }).focus());
      expect(drifting()).toBe(true);
      act(() => vi.advanceTimersByTime(HERO_DRIFT_IDLE_MS));
      expect(drifting()).toBe(false);
    });

    it('is neither moving nor held where the look, the setting or reduced motion has none', async () => {
      const none = () => expect([hero().dataset['drift'], hero().dataset['driftHeld']]).toEqual([undefined, undefined]);
      await renderHero({}, theme({ motion: { heroDrift: false } }));
      none();
      cleanup();
      await renderHero({ motion: false });
      none();
      cleanup();
      reducedMotion = true;
      await renderHero();
      input('blur');
      none();
    });
  });

  it('draws each of the three layouts', async () => {
    for (const variant of ['billboard', 'spotlight', 'carousel'] as const) {
      const r = await renderHero({ variant });
      expect(hero().dataset['variant']).toBe(variant);
      if (variant === 'carousel') expect(document.querySelector('[data-svc="hero-track"]')).not.toBeNull();
      else expect(document.querySelector('[data-svc="hero-stage"]')).not.toBeNull();
      r.unmount();
    }
  });
});

describe('banner art', () => {
  it('tries the provider backdrop, then the resolved backdrop, then the poster, then the tint', async () => {
    const one: HeroSlideView = { ...slides(1)[0]!, backdropUrl: '/art/a-backdrop.jpg', extraBackdropUrl: '/art/a-extra.jpg', posterUrl: '/art/a-poster.jpg' };
    expect(heroArtSources(one)).toEqual(['/art/a-backdrop.jpg', '/art/a-extra.jpg', '/art/a-poster.jpg']);
    render(wrap(<HeroBanner slides={[one]} labels={HERO_LABELS} />));
    const art = () => document.querySelector<HTMLElement>('[data-svc="hero-art"]')!;
    const img = () => art().querySelector<HTMLImageElement>('[data-svc="hero-image"]');
    expect(art().dataset['kind']).toBe('backdrop');
    expect(img()!.getAttribute('src')).toBe('/art/a-backdrop.jpg');
    fireEvent.error(img()!);
    expect(art().dataset['kind']).toBe('extra');
    expect(img()!.getAttribute('src')).toBe('/art/a-extra.jpg');
    fireEvent.error(img()!);
    expect(art().dataset['kind']).toBe('poster');
    expect(img()!.dataset['kind']).toBe('poster-field');
    fireEvent.load(img()!);
    expect(art().querySelector('[data-svc="hero-poster"]')).not.toBeNull();
    fireEvent.error(img()!);
    expect(art().dataset['kind']).toBe('tint');
    expect(img()).toBeNull();
    expect(art().style.background).toContain('gradient');
  });

  it('names the art kinds by their source', () => {
    const v = { ...slides(1)[0]!, backdropUrl: 'b', extraBackdropUrl: 'e', posterUrl: 'p' };
    expect(heroArtKind(v, 'b', false)).toBe('backdrop');
    expect(heroArtKind(v, 'e', false)).toBe('extra');
    expect(heroArtKind(v, 'p', false)).toBe('poster');
    expect(heroArtKind(v, undefined, true)).toBe('tint');
  });
});

describe('banner trailer', () => {
  const trailerFrame = () => document.querySelector<HTMLIFrameElement>('iframe[data-svc="hero-trailer"]');
  /** The player in the frame reports that the video plays, as YouTube's widget does. */
  const playerSays = (data: unknown) =>
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data), origin: 'https://www.youtube-nocookie.com', source: trailerFrame()!.contentWindow }));
    });

  async function renderTrailer(props: Partial<Parameters<typeof HeroBanner>[0]> = {}) {
    const list = slides(2, (i) => ({ trailerKey: i === 0 ? 'abcDEF12345' : 'zyxWVU98765' }));
    render(wrap(<HeroBanner slides={list} labels={HERO_LABELS} trailers dwellMs={60_000} {...props} />));
    await flushMicrotasks();
    return list;
  }

  it('starts after a short dwell, muted, in the privacy-enhanced player only', async () => {
    vi.useFakeTimers();
    const list = await renderTrailer();
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS - 10));
    expect(trailerFrame()).toBeNull();
    act(() => vi.advanceTimersByTime(20));
    const frame = trailerFrame()!;
    const url = new URL(frame.src);
    expect(url.host).toBe('www.youtube-nocookie.com');
    expect(url.pathname).toBe('/embed/abcDEF12345');
    expect(url.searchParams.get('mute')).toBe('1');
    expect(url.searchParams.get('autoplay')).toBe('1');
    expect(url.searchParams.get('enablejsapi')).toBe('1');
    expect(frame.title).toBe(`Trailer: ${list[0]!.title}`);
    expect(frame.tabIndex).toBe(-1);
    // Hidden until the player says it plays.
    expect(frame.dataset['shown']).toBeUndefined();
    expect(hero().dataset['trailer']).toBeUndefined();
    playerSays({ event: 'infoDelivery', info: { playerState: 1 } });
    expect(trailerFrame()!.dataset['shown']).toBe('true');
    expect(hero().dataset['trailer']).toBe('true');
    expect(new URL(trailerSrc('a b')).host).toBe('www.youtube-nocookie.com');
  });

  it('stops when the slide changes', async () => {
    vi.useFakeTimers();
    await renderTrailer();
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS + 10));
    expect(trailerFrame()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
    expect(trailerFrame()).toBeNull();
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS + 10));
    expect(new URL(trailerFrame()!.src).pathname).toBe('/embed/zyxWVU98765');
  });

  it('stops when the banner leaves the view or the window hides', async () => {
    vi.useFakeTimers();
    await renderTrailer();
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS + 10));
    intersect(hero(), false);
    expect(trailerFrame()).toBeNull();
    intersect(hero(), true);
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS + 10));
    expect(trailerFrame()).not.toBeNull();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(trailerFrame()).toBeNull();
  });

  it('holds the rotation while it plays and lets it go on after the longest play', async () => {
    vi.useFakeTimers();
    const list = await renderTrailer({ dwellMs: TRAILER_DELAY_MS + 500 });
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS + 10));
    expect(trailerFrame()).not.toBeNull();
    playerSays({ event: 'onStateChange', info: 1 });
    act(() => vi.advanceTimersByTime(TRAILER_MAX_MS - 100));
    expect(activeTitle()).toBe(list[0]!.title);
    act(() => vi.advanceTimersByTime(200));
    expect(trailerFrame()).toBeNull();
    act(() => vi.advanceTimersByTime(600));
    expect(activeTitle()).toBe(list[1]!.title);
  });

  it('never plays when trailers are off, or with reduced motion', async () => {
    vi.useFakeTimers();
    await renderTrailer({ trailers: false });
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS * 3));
    expect(trailerFrame()).toBeNull();
    cleanup();
    reducedMotion = true;
    await renderTrailer();
    act(() => vi.advanceTimersByTime(TRAILER_DELAY_MS * 3));
    expect(trailerFrame()).toBeNull();
  });
});

// ---------------------------------------------------------------- rows

function cardsOf(row: HTMLElement): HTMLElement[] {
  return Array.from(row.querySelectorAll<HTMLElement>('[data-svc="card-link"]'));
}
function rowEl(id: string): HTMLElement {
  return document.querySelector<HTMLElement>(`[data-svc="row"][data-row="${id}"]`)!;
}

describe('title row keyboard', () => {
  async function twoRows(withHero = false) {
    const a = views(12, 2);
    const b = views(12, 3);
    render(
      wrap(
        <>
          {withHero && <HeroBanner slides={slides(2)} labels={HERO_LABELS} motion={false} />}
          <TitleRow id="one" title="One" titles={a} labels={ROW_LABELS} eager />
          <TitleRow id="two" title="Two" titles={b} labels={ROW_LABELS} eager />
        </>,
      ),
    );
    await flushMicrotasks();
    return { a, b };
  }

  it('is one Tab stop; arrows, Home and End move along it', async () => {
    await twoRows();
    const cards = cardsOf(rowEl('one'));
    expect(cards.filter((c) => c.tabIndex === 0)).toHaveLength(1);
    act(() => cards[0]!.focus());
    fireEvent.keyDown(cards[0]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(cardsOf(rowEl('one'))[1]);
    expect(cardsOf(rowEl('one'))[1]!.tabIndex).toBe(0);
    expect(cardsOf(rowEl('one'))[0]!.tabIndex).toBe(-1);
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect((document.activeElement as HTMLElement).dataset['gridIndex']).toBe('11');
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect((document.activeElement as HTMLElement).dataset['gridIndex']).toBe('0');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect((document.activeElement as HTMLElement).dataset['gridIndex']).toBe('0');
  });

  it('flips the arrows right to left', () => {
    expect(trackStep('ArrowLeft', 3, 10, true)).toBe(4);
    expect(trackStep('ArrowRight', 3, 10, true)).toBe(2);
    expect(trackStep('ArrowRight', 3, 10, false)).toBe(4);
    expect(trackStep('ArrowRight', 9, 10, false)).toBe(9);
    expect(trackStep('Tab', 3, 10, false)).toBeNull();
  });

  it('moves right to left in a right-to-left page', async () => {
    const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({ direction: 'rtl' }) as CSSStyleDeclaration);
    await twoRows();
    const cards = cardsOf(rowEl('one'));
    act(() => cards[2]!.focus());
    fireEvent.keyDown(cards[2]!, { key: 'ArrowLeft' });
    expect((document.activeElement as HTMLElement).dataset['gridIndex']).toBe('3');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect((document.activeElement as HTMLElement).dataset['gridIndex']).toBe('1');
    spy.mockRestore();
  });

  it('moves down and up between rows, and up from the first row to the banner', async () => {
    await twoRows(true);
    const one = cardsOf(rowEl('one'));
    act(() => one[3]!.focus());
    fireEvent.keyDown(one[3]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cardsOf(rowEl('two'))[3]);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(cardsOf(rowEl('one'))[3]);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    const active = document.activeElement as HTMLElement;
    expect(active.closest('[data-svc="hero-actions"]')).not.toBeNull();
    fireEvent.keyDown(active, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cardsOf(rowEl('one'))[3]);
  });

  it('opens a card with Enter through its link, and calls onOpen with the index', async () => {
    const onOpen = vi.fn();
    const list = views(4);
    render(wrap(<TitleRow id="x" title="X" titles={list} labels={ROW_LABELS} hrefFor={(v) => `/t/${v.ref.itemId}`} onOpen={onOpen} eager />));
    const card = cardsOf(rowEl('x'))[2]!;
    expect(card.tagName).toBe('A');
    expect(card.getAttribute('href')).toBe(`/t/${list[2]!.ref.itemId}`);
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledWith(list[2], 2);
  });

  it('names a card with everything it shows', async () => {
    const v: TitleView = { ...views(1)[0]!, year: 2024, rating: 8.14, badges: ['4K'], watched: true, onMyList: true, locked: true };
    render(wrap(<TitleRow id="n" title="N" titles={[v]} labels={{ ...ROW_LABELS, ratingLabel: (r) => `Rated ${r.toFixed(1)}` }} eager />));
    expect(cardsOf(rowEl('n'))[0]!.getAttribute('aria-label')).toBe(`${v.title}, 2024, Rated 8.1, 4K, Locked, Watched, On My List`);
  });
});

describe('row mounting', () => {
  it('draws only its skeleton until it comes near the viewport', async () => {
    defaultVisible = false;
    render(wrap(<TitleRow id="lazy" title="Lazy" titles={views(10)} labels={ROW_LABELS} />));
    await flushMicrotasks();
    const row = rowEl('lazy');
    expect(cardsOf(row)).toHaveLength(0);
    expect(row.querySelectorAll('[data-svc="card-skeleton"]').length).toBeGreaterThan(0);
    intersect(row, true);
    expect(cardsOf(row)).toHaveLength(10);
  });

  it('shows skeleton cards while loading and nothing when loaded empty without an empty state', async () => {
    const r = render(wrap(<TitleRow id="l" title="L" titles={undefined} loading labels={ROW_LABELS} eager />));
    expect(rowEl('l').querySelectorAll('[data-svc="card-skeleton"]')).toHaveLength(8);
    r.rerender(wrap(<TitleRow id="l" title="L" titles={[]} labels={ROW_LABELS} eager />));
    expect(rowEl('l')).toBeNull();
    r.rerender(wrap(<TitleRow id="l" title="L" titles={[]} labels={ROW_LABELS} eager empty={<p>Nothing here</p>} />));
    expect(screen.getByText('Nothing here')).toBeTruthy();
  });

  it('mounts the cards that fit and more as the track scrolls', async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
    render(wrap(<TitleRow id="long" title="Long" titles={views(60)} labels={ROW_LABELS} eager />));
    const row = rowEl('long');
    const mounted = cardsOf(row).length;
    expect(mounted).toBe(mountedFor(800, 168 + 12, 60));
    expect(mounted).toBeLessThan(60);
    expect(row.querySelectorAll('[data-placeholder]')).toHaveLength(60 - mounted);
    const track = row.querySelector<HTMLElement>('[data-svc="row-track"]')!;
    Object.defineProperty(track, 'scrollLeft', { configurable: true, value: 1800 });
    Object.defineProperty(track, 'clientWidth', { configurable: true, value: 800 });
    Object.defineProperty(track, 'scrollWidth', { configurable: true, value: 60 * 180 });
    fireEvent.scroll(track);
    expect(cardsOf(row).length).toBe(mountedFor(2600, 180, 60));
    // End draws the last card at once.
    act(() => cardsOf(row)[0]!.focus());
    fireEvent.keyDown(cardsOf(row)[0]!, { key: 'End' });
    expect((document.activeElement as HTMLElement).dataset['gridIndex']).toBe('59');
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  });

  it('reads its edges from the scroll position, both directions', () => {
    expect(trackEdges(0, 800, 2000)).toEqual({ start: true, end: false });
    expect(trackEdges(1200, 800, 2000)).toEqual({ start: false, end: true });
    expect(trackEdges(-1200, 800, 2000)).toEqual({ start: false, end: true });
  });

  it('numbers the top ten and shows no more than ten', async () => {
    render(wrap(<NumberedRow id="top" title="Top" titles={views(14)} labels={ROW_LABELS} eager />));
    const row = rowEl('top');
    expect(row.querySelectorAll('[data-svc="row-item"]')).toHaveLength(10);
    expect(row.querySelector('[data-svc="rank-numeral"]')!.textContent).toBe('1');
    expect(cardsOf(row)[0]!.getAttribute('aria-label')!.startsWith('1, ')).toBe(true);
    act(() => cardsOf(row)[0]!.focus());
    fireEvent.keyDown(cardsOf(row)[0]!, { key: 'End' });
    const last = document.activeElement as HTMLElement;
    expect(last.dataset['gridIndex']).toBe('9');
    expect(last.closest('[data-svc="rank"]')!.querySelector('[data-svc="rank-numeral"]')!.textContent).toBe('10');
  });
});

// ---------------------------------------------------------------- hover intent and preview

describe('expanding cards', () => {
  const DELAY = 450;
  const expandTheme = () => theme({ motion: { cardHover: 'expand', hoverDelayMs: DELAY } });
  const panel = () => document.querySelector<HTMLElement>('[data-svc="preview"]');

  function renderExpand(t = expandTheme()) {
    const list = views(6);
    render(
      wrap(
        <TitleRow
          id="ex"
          title="Ex"
          titles={list}
          labels={ROW_LABELS}
          eager
          previewActions={(v) => (
            <>
              <button type="button">Play {v.title}</button>
              <button type="button">Details</button>
            </>
          )}
        />,
        t,
      ),
    );
    return list;
  }

  it('opens after the pointer rests for the look’s delay, not before', () => {
    vi.useFakeTimers();
    const list = renderExpand();
    const card = cardsOf(rowEl('ex'))[1]!;
    fireEvent.pointerEnter(card, { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(DELAY - 1));
    expect(panel()).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(panel()).not.toBeNull();
    expect(within(panel()!).getByRole('heading').textContent).toBe(list[1]!.title);
    expect(panel()!.getAttribute('role')).toBe('dialog');
    expect(cardsOf(rowEl('ex'))[1]!.getAttribute('aria-expanded')).toBe('true');
    expect(cardsOf(rowEl('ex'))[1]!.getAttribute('aria-controls')).toBe(panel()!.id);
  });

  it('opens nothing when the pointer sweeps across', () => {
    vi.useFakeTimers();
    renderExpand();
    const cards = cardsOf(rowEl('ex'));
    for (const c of cards) {
      fireEvent.pointerEnter(c, { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(100));
      fireEvent.pointerLeave(c, { pointerType: 'mouse' });
    }
    act(() => vi.advanceTimersByTime(DELAY * 2));
    expect(panel()).toBeNull();
  });

  it('closes when the pointer leaves both the card and the panel, and stays while it crosses between them', () => {
    vi.useFakeTimers();
    renderExpand();
    const card = cardsOf(rowEl('ex'))[0]!;
    fireEvent.pointerEnter(card, { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(DELAY));
    fireEvent.pointerLeave(card, { pointerType: 'mouse' });
    fireEvent.pointerEnter(panel()!, { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(PREVIEW_CLOSE_GRACE_MS * 3));
    expect(panel()).not.toBeNull();
    fireEvent.pointerLeave(panel()!, { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(PREVIEW_CLOSE_GRACE_MS - 1));
    expect(panel()).not.toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(panel()).toBeNull();
  });

  it('never opens on touch', () => {
    vi.useFakeTimers();
    renderExpand();
    const card = cardsOf(rowEl('ex'))[0]!;
    fireEvent.pointerEnter(card, { pointerType: 'touch' });
    fireEvent.pointerDown(card, { pointerType: 'touch' });
    act(() => vi.advanceTimersByTime(DELAY * 4));
    expect(panel()).toBeNull();
  });

  it('opens from the keyboard with Space, focuses its first action, and Escape closes it back to the card', () => {
    renderExpand();
    const card = cardsOf(rowEl('ex'))[2]!;
    act(() => card.focus());
    fireEvent.keyDown(card, { key: ' ' });
    expect(panel()).not.toBeNull();
    expect((document.activeElement as HTMLElement).textContent).toContain('Play');
    expect(panel()!.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(cardsOf(rowEl('ex'))[2]);
  });

  it('closes on a scroll', () => {
    vi.useFakeTimers();
    renderExpand();
    fireEvent.pointerEnter(cardsOf(rowEl('ex'))[0]!, { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(DELAY));
    expect(panel()).not.toBeNull();
    fireEvent.scroll(document);
    expect(panel()).toBeNull();
  });

  it('opens nothing for the other hover behaviours', () => {
    vi.useFakeTimers();
    renderExpand(theme({ motion: { cardHover: 'scale' } }));
    const card = cardsOf(rowEl('ex'))[0]!;
    fireEvent.pointerEnter(card, { pointerType: 'mouse' });
    fireEvent.keyDown(card, { key: ' ' });
    act(() => vi.advanceTimersByTime(DELAY * 4));
    expect(panel()).toBeNull();
    expect(document.querySelector('[data-svc="card"]')!.getAttribute('data-hover')).toBe('scale');
  });

  it('places the panel over its card and inside the window', () => {
    const mid = placePreview({ left: 500, top: 100, width: 160, height: 240 }, { width: 1280, height: 800 }, 340, 12);
    expect(mid.width).toBe(340);
    expect(mid.left).toBe(Math.round(580 - 170));
    expect(mid.top).toBeDefined();
    const edge = placePreview({ left: 1200, top: 100, width: 160, height: 240 }, { width: 1280, height: 800 }, 340, 12);
    expect(edge.left + edge.width).toBeLessThanOrEqual(1280 - 12);
    const low = placePreview({ left: 0, top: 600, width: 160, height: 240 }, { width: 1280, height: 800 }, 340, 12);
    expect(low.left).toBe(12);
    expect(low.bottom).toBeDefined();
    expect(low.top).toBeUndefined();
    const phone = placePreview({ left: 10, top: 100, width: 300, height: 170 }, { width: 390, height: 844 }, 340, 12);
    expect(phone.width).toBe(390 - 24);
  });
});

// ---------------------------------------------------------------- overrides

describe('overrides', () => {
  it('hand each look component the documented props', async () => {
    const seen: Record<string, unknown[]> = { HeroLayout: [], RowHeader: [], TitleCard: [], PreviewPanel: [], BrandTile: [] };
    const components: ContentComponents = {
      HeroLayout: (p: HeroLayoutProps) => {
        seen['HeroLayout']!.push(p);
        return <div data-testid="my-hero">{p.controls}</div>;
      },
      RowHeader: (p: RowHeaderProps) => {
        seen['RowHeader']!.push(p);
        return <h2 id={p.id}>Mine: {p.title}</h2>;
      },
      TitleCard: (p: TitleCardProps) => {
        seen['TitleCard']!.push(p);
        return (
          <button type="button" {...p.rootProps}>
            {p.view.title}
          </button>
        );
      },
      PreviewPanel: (p: PreviewPanelProps) => {
        seen['PreviewPanel']!.push(p);
        return <section data-testid="my-preview">{p.view.title}</section>;
      },
      BrandTile: (p: BrandTileProps) => {
        seen['BrandTile']!.push(p);
        return (
          <button type="button" {...p.rootProps}>
            {p.view.name}
          </button>
        );
      },
    };
    const t = theme({ components, layout: { card: 'landscape', caption: 'hover' }, motion: { cardHover: 'glow' } });
    const list = views(3);
    render(
      wrap(
        <>
          <HeroBanner slides={slides(2)} labels={HERO_LABELS} />
          <TitleRow id="o" title="Overridden" count="3 titles" seeAll={{ label: 'See all', href: '/all' }} titles={list} labels={ROW_LABELS} eager hrefFor={() => '/x'} />
          <BrandTiles title="Brands" tiles={[{ facet: 'marvel', name: 'Marvel', count: '4 titles' }]} labels={ROW_LABELS} />
          <PreviewPanel pinned id="pp" label="P" view={list[0]!} labels={ROW_LABELS} />
        </>,
        t,
      ),
    );
    await flushMicrotasks();
    expect(screen.getByTestId('my-hero')).toBeTruthy();
    expect(screen.getByText('Mine: Overridden')).toBeTruthy();

    const hero = seen['HeroLayout']!.at(-1) as HeroLayoutProps;
    expect(Object.keys(hero).sort()).toEqual(['active', 'change', 'controls', 'direction', 'drift', 'onOpen', 'onSelect', 'slides', 'variant'].sort());
    expect(hero.slides[0]).toMatchObject({ index: 0, state: 'active' });
    expect(Object.keys(hero.slides[0]!).sort()).toEqual(['art', 'copy', 'index', 'state', 'titleId', 'view'].sort());

    const header = seen['RowHeader']!.find((p) => (p as RowHeaderProps).title === 'Overridden') as RowHeaderProps;
    expect(header).toMatchObject({ title: 'Overridden', count: '3 titles', seeAll: { label: 'See all', href: '/all' } });
    expect(typeof header.id).toBe('string');

    const card = seen['TitleCard']!.at(-1) as TitleCardProps;
    expect(card).toMatchObject({ art: 'landscape', caption: 'hover', hover: 'glow', href: '/x', current: false, open: false });
    expect(card.rootProps).toMatchObject({ 'data-svc': 'card-link', tabIndex: -1 });
    expect(typeof card.rootProps.ref).toBe('function');
    expect(typeof card.width).toBe('number');
    // The override's own root keeps the keyboard: it carries the row's Tab stop.
    expect(screen.getByRole('button', { name: new RegExp(list[0]!.title) }).tabIndex).toBe(0);

    const tile = seen['BrandTile']!.at(-1) as BrandTileProps;
    expect(tile).toMatchObject({ view: { facet: 'marvel', name: 'Marvel', count: '4 titles' }, current: true });
    expect(tile.rootProps).toMatchObject({ 'data-svc': 'brand-tile', 'data-facet': 'marvel', 'aria-label': 'Marvel, 4 titles', tabIndex: 0 });

    // A pinned panel is the kit's own export; the override replaces the one cards open.
    expect(document.querySelector('[data-svc="preview"][data-pinned]')).not.toBeNull();
  });

  it('hands an expanding card’s panel to the look’s PreviewPanel', () => {
    vi.useFakeTimers();
    const seen: PreviewPanelProps[] = [];
    const t = theme({
      motion: { cardHover: 'expand', hoverDelayMs: 100 },
      components: {
        PreviewPanel: (p) => {
          seen.push(p);
          return (
            <section data-testid="my-preview" {...p.rootProps} style={p.style}>
              {p.view.title}
            </section>
          );
        },
      },
    });
    const list = views(2);
    render(wrap(<TitleRow id="pv" title="Pv" titles={list} labels={ROW_LABELS} eager previewActions={() => <button type="button">Go</button>} hrefFor={() => '/t'} />, t));
    fireEvent.pointerEnter(cardsOf(rowEl('pv'))[1]!, { pointerType: 'mouse' });
    act(() => vi.advanceTimersByTime(100));
    expect(screen.getByTestId('my-preview').textContent).toBe(list[1]!.title);
    const p = seen.at(-1)!;
    expect(p).toMatchObject({ view: list[1], label: list[1]!.title, href: '/t' });
    expect(p.style).toMatchObject({ position: 'fixed' });
    expect(typeof p.id).toBe('string');
    expect(p.actions).toBeTruthy();
  });
});

// ---------------------------------------------------------------- grid

describe('title grid', () => {
  it('asks for pages sparsely, draws loaded cells and skeletons for the rest, and opens the cursor’s title', async () => {
    const all = views(200, 6);
    const asked: { page: number; now: boolean }[] = [];
    const loaded = new Set([0]);
    const usePage = (page: number, now: boolean): TitleGridPage => {
      asked.push({ page, now });
      return { titles: loaded.has(page) ? all.slice(page * 20, page * 20 + 20) : undefined };
    };
    const onOpen = vi.fn();
    render(
      wrap(
        <div style={{ height: 600 }}>
          <TitleGrid total={200} pageSize={20} usePage={usePage} labels={{ ...ROW_LABELS, grid: 'All titles' }} onOpen={onOpen} />
        </div>,
      ),
    );
    await flushMicrotasks();
    const pages = new Set(asked.map((a) => a.page));
    expect(pages.has(0)).toBe(true);
    // Only the pages near the rows on screen, never all ten.
    expect(pages.size).toBeLessThan(10);
    expect(asked.some((a) => a.page === 0 && a.now)).toBe(true);
    const grid = screen.getByRole('listbox', { name: 'All titles' });
    expect(grid.querySelectorAll('[data-svc="card"]').length).toBeGreaterThan(0);
    const cellsOnPageOne = Array.from(grid.querySelectorAll<HTMLElement>('[role="option"]')).filter((o) => Number(o.dataset['index']) >= 20);
    for (const cell of cellsOnPageOne) expect(cell.querySelector('[data-svc="card-skeleton"]')).not.toBeNull();

    // Until the first frame a scroll takes the grid's size, which jsdom gives as 0: no cell would be left.
    await act(async () => void (await new Promise((r) => requestAnimationFrame(r))));
    act(() => grid.focus());
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    fireEvent.keyDown(grid, { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledWith(all[1], 1);
  });

  it('starts the cursor where it was left', async () => {
    const all = views(40, 8);
    const onOpen = vi.fn();
    render(
      wrap(<TitleGrid total={40} pageSize={20} usePage={(p) => ({ titles: all.slice(p * 20, p * 20 + 20) })} labels={{ ...ROW_LABELS, grid: 'Grid' }} initialIndex={5} onOpen={onOpen} />),
    );
    await flushMicrotasks();
    const grid = screen.getByRole('listbox', { name: 'Grid' });
    expect(grid.getAttribute('aria-activedescendant')).toMatch(/cell-5$/);
    fireEvent.keyDown(grid, { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledWith(all[5], 5);
  });

  it('names each cell by its title', async () => {
    const all = views(4, 9);
    render(wrap(<TitleGrid total={4} pageSize={20} usePage={() => ({ titles: all })} labels={{ ...ROW_LABELS, grid: 'G' }} />));
    await flushMicrotasks();
    const options = screen.getAllByRole('option');
    expect(options[0]!.textContent).toContain(all[0]!.title);
    expect(options[0]!.querySelector('a, button')).toBeNull();
  });
});
