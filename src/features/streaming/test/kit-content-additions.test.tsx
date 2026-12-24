/**
 * The kit additions the looks asked for: the action hook and its variants on banner and preview
 * buttons; the scripted page slide (its length and curve from the look, the jump under reduced
 * motion, a second press during a slide, input that takes over, right to left, off screen); the
 * page marks; the wide card drawn from a poster, with and without a backdrop and after its image
 * fails; and the numbered row's skeleton.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ServiceId } from '@/api/types';
import { Button, setUiScaleState } from '@/ui';

import {
  DEFAULT_PAGE_EASE,
  DEFAULT_PAGE_MS,
  HeroBanner,
  NumberedRow,
  PreviewPanel,
  RowSkeleton,
  TitleRow,
  actionNodes,
  actionVariant,
  cardArtSource,
  markActionElements,
  type HeroLabels,
  type HeroLayoutProps,
  type HeroSlideView,
  type TitleRowLabels,
  type TitleView,
} from '../kit/content';
import { cubicBezier, pageStride, pageTarget, trackPages } from '../kit/content/slide';
import { pageEaseOf, pageMsOf } from '../kit/content/theme';
import { titleView } from '../kit/content/view';
import { serviceBrand } from '../kit/loader/brands';
import { ServiceThemeProvider } from '../kit/loader/context';
import { loadServiceTheme, setLookLoadersForTest } from '../kit/loader/load';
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
let onScreen = true;

beforeAll(() => {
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
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
});

beforeEach(() => {
  // The widths here are at one rem of 15 px, whatever share of the scale a window gets (theme.tsx).
  setUiScaleState(1, 'comfortable');
  reducedMotion = false;
  onScreen = true;
  delete document.documentElement.dataset['reducedMotion'];
  // Every observed element reports `onScreen` at once, as browsers report a first entry.
  globalThis.IntersectionObserver = class {
    constructor(private readonly cb: IntersectionObserverCallback) {}
    observe(el: Element) {
      const visible = onScreen;
      queueMicrotask(() => this.cb([{ target: el, isIntersecting: visible } as IntersectionObserverEntry], this as unknown as IntersectionObserver));
    }
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- fixtures

function theme(motion: Partial<ServiceTheme['motion']> = {}, layout: Partial<ServiceTheme['layout']> = {}, id: ServiceId = 'netflix'): ServiceTheme {
  return { id, brand: serviceBrand(id), layout: { ...REFERENCE_LAYOUT, ...layout }, motion: { ...REFERENCE_MOTION, ...motion } };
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

const LABELS: TitleRowLabels = { previous: 'Previous', next: 'Next' };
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

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
  });
}

const rowEl = (id: string) => document.querySelector<HTMLElement>(`[data-row="${id}"]`)!;

/** A track with a real-looking geometry: 800 px wide, `count` cards of 180 px, and a scroll position that sticks. */
function geometry(track: HTMLElement, count: number, clientWidth = 800) {
  let left = 0;
  Object.defineProperty(track, 'clientWidth', { configurable: true, value: clientWidth });
  Object.defineProperty(track, 'scrollWidth', { configurable: true, value: count * 180 });
  Object.defineProperty(track, 'scrollLeft', {
    configurable: true,
    get: () => left,
    set: (v: number) => {
      left = v;
    },
  });
  return { get left() {
    return left;
  } };
}

function fakeClock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
}
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

// ---------------------------------------------------------------- action hooks

describe('action hooks', () => {
  it('marks the banner’s actions, first primary, and keeps the Button’s own classes', async () => {
    const slides: HeroSlideView[] = views(1).map((v) => ({
      ...v,
      actions: (
        <>
          <Button variant="primary">Play</Button>
          <Button variant="secondary">More info</Button>
        </>
      ),
    }));
    render(wrap(<HeroBanner slides={slides} labels={HERO_LABELS} />));
    const buttons = [...document.querySelectorAll<HTMLElement>('[data-svc="hero-actions"] button')];
    expect(buttons.map((b) => [b.dataset['svc'], b.dataset['variant']])).toEqual([
      ['action', 'primary'],
      ['action', 'secondary'],
    ]);
    // Looks that still select by the Button's classes keep working until they move to the hook.
    expect(buttons[0]!.className).toContain('bg-accent-solid');
    expect(buttons[1]!.className).toContain('pill-dark');
  });

  it('marks plain buttons by their place, and lets the caller say otherwise', () => {
    render(
      wrap(
        <PreviewPanel
          pinned
          id="p"
          label="T"
          view={views(1)[0]!}
          labels={LABELS}
          actions={[
            <button key="a" type="button">
              Add
            </button>,
            <button key="b" type="button" data-variant="primary">
              Play
            </button>,
            <a key="c" href="/x">
              Details
            </a>,
          ]}
        />,
      ),
    );
    const marks = [...document.querySelectorAll<HTMLElement>('[data-svc="preview-actions"] > *')].map((b) => [b.textContent, b.dataset['svc'], b.dataset['variant']]);
    expect(marks).toEqual([
      ['Add', 'action', 'primary'],
      ['Play', 'action', 'primary'],
      ['Details', 'action', 'secondary'],
    ]);
  });

  it('reaches the button inside an action component that drops data props', () => {
    function Swallow({ label }: { label: string }) {
      return (
        <span>
          <button type="button">{label}</button>
        </span>
      );
    }
    render(wrap(<PreviewPanel pinned id="p" label="T" view={views(1)[0]!} labels={LABELS} actions={[<Swallow key="1" label="Play" />, <Swallow key="2" label="My List" />]} />));
    const buttons = [...document.querySelectorAll<HTMLElement>('[data-svc="preview-actions"] button')];
    expect(buttons.map((b) => b.dataset['variant'])).toEqual(['primary', 'secondary']);
    expect(buttons.every((b) => b.dataset['svc'] === 'action')).toBe(true);
  });

  it('reads the variant from the caller, then the Button, then the place; and marks once', () => {
    expect(actionVariant({ 'data-variant': 'secondary', variant: 'primary' }, 0)).toBe('secondary');
    expect(actionVariant({ variant: 'primary' }, 3)).toBe('primary');
    expect(actionVariant({ variant: 'ghost' }, 0)).toBe('secondary');
    expect(actionVariant({}, 0)).toBe('primary');
    expect(actionVariant({}, 1)).toBe('secondary');
    expect(actionNodes(undefined)).toBeUndefined();
    expect(actionNodes(<></>)).toBeNull();
    const once = actionNodes(<button type="button">Play</button>);
    const twice = actionNodes(once);
    const props = (n: ReactNode) => (Array.isArray(n) ? n.map((e: { props: Record<string, unknown> }) => [e.props['data-svc'], e.props['data-variant']]) : n);
    expect(props(twice)).toEqual(props(once));
    expect(props(once)).toEqual([['action', 'primary']]);
    const box = document.createElement('div');
    const own = document.createElement('button');
    own.setAttribute('data-svc', 'hero-mylist');
    box.append(own, document.createElement('button'));
    markActionElements(box);
    expect([...box.children].map((b) => [b.getAttribute('data-svc'), b.getAttribute('data-variant')])).toEqual([
      ['hero-mylist', 'primary'],
      ['action', 'secondary'],
    ]);
  });
});

describe('icon-only actions and the weight of a component’s own variant', () => {
  it('replaces a variant that is not a weight (My List’s round button says round)', () => {
    const box = document.createElement('div');
    const play = document.createElement('button');
    play.textContent = 'Play';
    const round = document.createElement('button');
    round.setAttribute('data-variant', 'round');
    round.setAttribute('aria-label', 'Save Harbor Lights to My List');
    round.innerHTML = '<svg aria-hidden="true"></svg>';
    box.append(play, round);
    markActionElements(box);
    expect([play, round].map((b) => [b.getAttribute('data-svc'), b.getAttribute('data-variant'), b.getAttribute('data-icon-only')])).toEqual([
      ['action', 'primary', null],
      ['action', 'secondary', 'true'],
    ]);
  });

  it('counts only words on show: an icon with hidden or screen-reader text is icon-only', () => {
    const box = document.createElement('div');
    const hidden = document.createElement('button');
    hidden.innerHTML = '<svg aria-hidden="true"><title>x</title></svg><span class="sr-only">My List</span><span aria-hidden="true"> </span>';
    const worded = document.createElement('a');
    worded.setAttribute('href', '/x');
    worded.innerHTML = '<svg aria-hidden="true"></svg><span>More info</span>';
    const bare = document.createElement('button');
    bare.textContent = 'Retry';
    box.append(hidden, worded, bare);
    markActionElements(box);
    expect([hidden, worded, bare].map((b) => b.getAttribute('data-icon-only'))).toEqual(['true', null, null]);
  });

  it('judges each action by its own text, not by a hidden slide around it', () => {
    const slide = document.createElement('div');
    slide.setAttribute('aria-hidden', 'true');
    const box = document.createElement('div');
    slide.append(box);
    const play = document.createElement('button');
    play.innerHTML = '<svg aria-hidden="true"></svg>Play';
    box.append(play);
    markActionElements(box);
    expect(play.hasAttribute('data-icon-only')).toBe(false);
  });

  it('takes back its own mark when words appear, and leaves a caller’s mark alone', () => {
    const box = document.createElement('div');
    const toggle = document.createElement('button');
    toggle.innerHTML = '<svg aria-hidden="true"></svg>';
    const own = document.createElement('a');
    own.setAttribute('href', '/x');
    own.setAttribute('data-icon-only', 'true');
    own.innerHTML = '<svg aria-hidden="true"></svg><span class="max-sm:hidden">More info</span>';
    box.append(toggle, own);
    markActionElements(box);
    expect(toggle.getAttribute('data-icon-only')).toBe('true');
    toggle.append('My List');
    markActionElements(box);
    expect(toggle.hasAttribute('data-icon-only')).toBe(false);
    expect(own.getAttribute('data-icon-only')).toBe('true');
  });

  it('marks a round icon button in a rendered banner, and keeps the text actions unmarked', () => {
    function RoundSave() {
      // Like My List's round button: a component that drops data props and sets its own variant.
      return (
        <button type="button" aria-label="Save to My List" data-variant="round">
          <svg aria-hidden />
        </button>
      );
    }
    const slides: HeroSlideView[] = views(1).map((v) => ({
      ...v,
      actions: (
        <>
          <Button variant="primary">Play</Button>
          <Button variant="secondary">More info</Button>
          <RoundSave />
        </>
      ),
    }));
    render(wrap(<HeroBanner slides={slides} labels={HERO_LABELS} />));
    const buttons = [...document.querySelectorAll<HTMLElement>('[data-svc="hero-actions"] button')];
    expect(buttons.map((b) => [b.dataset['svc'], b.dataset['variant'], b.dataset['iconOnly']])).toEqual([
      ['action', 'primary', undefined],
      ['action', 'secondary', undefined],
      ['action', 'secondary', 'true'],
    ]);
  });
});

describe('the banner reports the slide on show', () => {
  it('tells the caller the first slide and each change, even under a layout that drops the slide marks', () => {
    // A look's own layout that draws only the active slide's copy, with no data-state anywhere.
    function Bare({ slides, active, controls }: HeroLayoutProps) {
      return (
        <div>
          {slides[active]?.copy}
          {controls}
        </div>
      );
    }
    const seen: number[] = [];
    render(wrap(<HeroBanner slides={views(3)} labels={HERO_LABELS} onActiveChange={(i) => seen.push(i)} />, { ...theme(), components: { HeroLayout: Bare } }));
    expect(document.querySelector('[data-state]')).toBeNull();
    expect(seen).toEqual([0]);
    fireEvent.click(document.querySelector<HTMLElement>('[data-control="next"]')!);
    fireEvent.click(document.querySelector<HTMLElement>('[data-control="next"]')!);
    expect(seen).toEqual([0, 1, 2]);
    fireEvent.click(document.querySelector<HTMLElement>('[data-control="previous"]')!);
    expect(seen).toEqual([0, 1, 2, 1]);
  });

  it('does not call again for a new callback alone', () => {
    const first: number[] = [];
    const second: number[] = [];
    const slides = views(2);
    const view = render(wrap(<HeroBanner slides={slides} labels={HERO_LABELS} onActiveChange={(i) => first.push(i)} />));
    view.rerender(wrap(<HeroBanner slides={slides} labels={HERO_LABELS} onActiveChange={(i) => second.push(i)} />));
    expect(first).toEqual([0]);
    expect(second).toEqual([]);
  });
});

describe('room between rows', () => {
  it('ends every row, skeletons included, with the same room before the next heading', () => {
    const css = readFileSync(join(__dirname, '../kit/content/content.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(/:where\(:root\) \{[^}]*--svc-row-space: clamp\(1\.75rem, 1\.25rem \+ 1vw, 2\.5rem\);/);
    expect(css).toMatch(/:where\(\[data-svc='row'\]\) \{[^}]*margin-block-end: var\(--svc-row-space\);/);
  });
});

// ---------------------------------------------------------------- paging

describe('row paging', () => {
  async function pagedRow(t: ServiceTheme = theme({ pageMs: 600, pageEase: [0, 0, 1, 1] }), count = 60) {
    render(wrap(<TitleRow id="long" title="Long" titles={views(count)} labels={LABELS} eager />, t));
    await flushMicrotasks();
    const row = rowEl('long');
    const track = row.querySelector<HTMLElement>('[data-svc="row-track"]')!;
    const pos = geometry(track, count);
    const next = row.querySelector<HTMLElement>('[data-svc="row-page"][data-dir="next"]')!;
    const previous = row.querySelector<HTMLElement>('[data-svc="row-page"][data-dir="previous"]')!;
    return { row, track, pos, next, previous };
  }

  it('slides one page over the look’s length and curve, with snapping off while it runs', async () => {
    fakeClock();
    const { track, pos, next } = await pagedRow();
    const target = pageTarget(0, 1, 800, 180, 60 * 180 - 800);
    expect(target).toBe(540);
    fireEvent.click(next);
    expect(pos.left).toBe(0);
    advance(16); // the first frame starts the clock
    expect(track.style.scrollSnapType).toBe('none');
    advance(300);
    // Linear curve: half the time, half the way.
    expect(pos.left).toBeGreaterThan(240);
    expect(pos.left).toBeLessThan(300);
    advance(270);
    expect(pos.left).toBeLessThan(540);
    advance(40);
    expect(pos.left).toBe(540);
    expect(track.style.scrollSnapType).toBe('');
  });

  it('takes the default length and curve when the look gives none or gives nonsense', async () => {
    expect(pageMsOf(undefined)).toBe(DEFAULT_PAGE_MS);
    expect(pageMsOf(Number.NaN)).toBe(DEFAULT_PAGE_MS);
    expect(pageMsOf(-5)).toBe(DEFAULT_PAGE_MS);
    expect(pageMsOf(800)).toBe(800);
    expect(pageEaseOf(undefined)).toEqual(DEFAULT_PAGE_EASE);
    expect(pageEaseOf([2, 0, 0.5, 1])).toEqual(DEFAULT_PAGE_EASE);
    expect(pageEaseOf([0.1, 0.2, 0.3])).toEqual(DEFAULT_PAGE_EASE);
    expect(pageEaseOf([0.2, -0.4, 0.6, 1.5])).toEqual([0.2, -0.4, 0.6, 1.5]);
    fakeClock();
    const { pos, next } = await pagedRow(theme({ pageMs: undefined, pageEase: undefined }));
    fireEvent.click(next);
    advance(16);
    advance(DEFAULT_PAGE_MS - 20);
    expect(pos.left).toBeLessThan(540);
    advance(40);
    expect(pos.left).toBe(540);
  });

  it('jumps under the OS reduced-motion setting and under the app’s own', async () => {
    fakeClock();
    reducedMotion = true;
    const a = await pagedRow();
    fireEvent.click(a.next);
    expect(a.pos.left).toBe(540);
    cleanup();
    reducedMotion = false;
    document.documentElement.dataset['reducedMotion'] = 'true';
    const b = await pagedRow();
    fireEvent.click(b.next);
    expect(b.pos.left).toBe(540);
  });

  it('jumps when the track is off screen', async () => {
    fakeClock();
    onScreen = false;
    const { pos, next } = await pagedRow();
    fireEvent.click(next);
    expect(pos.left).toBe(540);
  });

  it('goes on from where the track is on a second press, and never queues', async () => {
    fakeClock();
    const { pos, next } = await pagedRow();
    fireEvent.click(next);
    advance(16);
    advance(300);
    const mid = pos.left;
    fireEvent.click(next);
    advance(16);
    // The new slide starts where the track was, not back at 0 and not at the first slide's end.
    expect(Math.abs(pos.left - mid)).toBeLessThan(30);
    advance(300);
    expect(pos.left).toBeGreaterThan(540);
    expect(pos.left).toBeLessThan(1080);
    advance(320);
    expect(pos.left).toBe(1080);
    advance(1000);
    expect(pos.left).toBe(1080);
  });

  it('gives way to a wheel, a touch or a key during a slide', async () => {
    fakeClock();
    const { track, pos, next } = await pagedRow();
    fireEvent.click(next);
    advance(16);
    advance(200);
    const at = pos.left;
    fireEvent.wheel(track);
    advance(800);
    expect(pos.left).toBe(at);
    expect(track.style.scrollSnapType).toBe('');
    fireEvent.click(next);
    advance(16);
    advance(100);
    const at2 = pos.left;
    fireEvent.keyDown(track, { key: 'Shift' });
    advance(800);
    expect(pos.left).toBe(at2);
  });

  it('slides right to left with a negative scroll position', async () => {
    fakeClock();
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const style = real(el, pseudo);
      return el instanceof HTMLElement && el.dataset['svc'] === 'row-track' ? ({ ...style, direction: 'rtl' } as CSSStyleDeclaration) : style;
    });
    const { pos, next, previous } = await pagedRow();
    fireEvent.click(next);
    advance(16);
    advance(300);
    expect(pos.left).toBeLessThan(-240);
    advance(400);
    expect(pos.left).toBe(-540);
    fireEvent.click(previous);
    advance(16);
    advance(700);
    expect(pos.left).toBe(-0);
  });

  it('lands on card starts and never past either end', () => {
    expect(pageStride(800, 180)).toBe(540);
    expect(pageTarget(530, 1, 800, 180, 10000)).toBe(1080);
    expect(pageTarget(100, -1, 800, 180, 10000)).toBe(0);
    expect(pageTarget(9500, 1, 800, 180, 9700)).toBe(9700);
    const linear = cubicBezier(0, 0, 1, 1);
    expect(linear(0.3)).toBeCloseTo(0.3, 4);
    const standard = cubicBezier(0.4, 0, 0.2, 1);
    expect(standard(0)).toBe(0);
    expect(standard(1)).toBe(1);
    expect(standard(0.5)).toBeGreaterThan(0.7);
  });
});

// ---------------------------------------------------------------- page marks

describe('page marks', () => {
  it('draws one decorative mark per page, the page in view current, updated once a frame', async () => {
    fakeClock();
    render(wrap(<TitleRow id="long" title="Long" titles={views(60)} labels={LABELS} eager />));
    await flushMicrotasks();
    const row = rowEl('long');
    const track = row.querySelector<HTMLElement>('[data-svc="row-track"]')!;
    geometry(track, 60);
    expect(row.querySelector('[data-svc="row-pages"]')).toBeNull();
    fireEvent.scroll(track);
    advance(20);
    const marks = () => row.querySelector<HTMLElement>('[data-svc="row-pages"]')!;
    const expected = trackPages(0, 60 * 180 - 800, 540);
    expect(expected.count).toBe(20);
    expect(marks().children).toHaveLength(20);
    expect(marks().getAttribute('aria-hidden')).toBe('true');
    expect(marks().querySelector('[tabindex]')).toBeNull();
    expect(marks().textContent).toBe('');
    const current = () => [...marks().children].findIndex((c) => (c as HTMLElement).dataset['current'] === 'true');
    expect(current()).toBe(0);
    track.scrollLeft = 1620;
    fireEvent.scroll(track);
    fireEvent.scroll(track);
    expect(current()).toBe(0);
    advance(20);
    expect(current()).toBe(3);
    track.scrollLeft = 60 * 180 - 800;
    fireEvent.scroll(track);
    advance(20);
    expect(current()).toBe(19);
    // The marks sit in the header area, before the track.
    expect(marks().compareDocumentPosition(track) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('updates once the slide ends, not on every frame of it', async () => {
    fakeClock();
    render(wrap(<TitleRow id="long" title="Long" titles={views(60)} labels={LABELS} eager />, theme({ pageMs: 400 })));
    await flushMicrotasks();
    const row = rowEl('long');
    const track = row.querySelector<HTMLElement>('[data-svc="row-track"]')!;
    geometry(track, 60);
    fireEvent.scroll(track);
    advance(20);
    fireEvent.click(row.querySelector<HTMLElement>('[data-svc="row-page"][data-dir="next"]')!);
    advance(200);
    fireEvent.scroll(track);
    advance(20);
    const current = () => [...row.querySelector('[data-svc="row-pages"]')!.children].findIndex((c) => (c as HTMLElement).dataset['current'] === 'true');
    expect(current()).toBe(0);
    advance(400);
    expect(current()).toBe(1);
  });

  it('draws none for a track that fits on one page', async () => {
    fakeClock();
    render(wrap(<TitleRow id="short" title="Short" titles={views(3)} labels={LABELS} eager />));
    await flushMicrotasks();
    const track = rowEl('short').querySelector<HTMLElement>('[data-svc="row-track"]')!;
    geometry(track, 3, 800);
    Object.defineProperty(track, 'scrollWidth', { configurable: true, value: 800 });
    fireEvent.scroll(track);
    advance(20);
    expect(rowEl('short').querySelector('[data-svc="row-pages"]')).toBeNull();
    expect(trackPages(0, 0, 540)).toEqual({ count: 1, current: 0 });
  });

  it('is hidden by the kit and shown by the reference look', async () => {
    const css = readFileSync(join(__dirname, '../kit/content/content.css'), 'utf8');
    expect(css).toMatch(/:where\(\[data-svc='row-pages'\]\) \{\s*display: none;/);
    expect(css).toMatch(/:where\(\[data-svc='row'\]\[data-look='reference'\][^)]*\) > :where\(\[data-svc='row-pages'\]\) \{\s*display: flex;/);
    // The gallery's _default page shows the reference look by name, so its rows show them too.
    expect(css).toMatch(/:where\(\[data-svc='row'\]\[data-look='reference'\], :root\[data-service='_default'\] \[data-svc='row'\]\) > :where\(\[data-svc='row-pages'\]\)/);
    // The arrows' rules no longer reach the marks that share their hook name.
    expect(css).not.toMatch(/(?<!> ):where\(\[data-svc='row-page'\]\)/);
    const restore = setLookLoadersForTest({}, () => import('../services/_default/index'));
    try {
      const reference = await loadServiceTheme('hulu');
      render(wrap(<TitleRow id="r" title="R" titles={views(4)} labels={LABELS} eager />, reference));
      expect(rowEl('r').dataset['look']).toBe('reference');
      cleanup();
      render(wrap(<TitleRow id="own" title="Own" titles={views(4)} labels={LABELS} eager />));
      expect(rowEl('own').dataset['look']).toBeUndefined();
    } finally {
      restore();
    }
  });
});

// ---------------------------------------------------------------- wide cards from posters

describe('wide cards from posters', () => {
  const landscape = theme({}, { card: 'landscape' });

  it('keeps a backdrop card as it was, and marks where each picture comes from', () => {
    const [withBackdrop] = views(1);
    expect(cardArtSource(withBackdrop!, 'landscape')).toBe('backdrop');
    expect(cardArtSource({ ...withBackdrop!, backdropUrl: undefined }, 'landscape')).toBe('poster');
    expect(cardArtSource({ ...withBackdrop!, backdropUrl: undefined, posterUrl: undefined }, 'landscape')).toBeUndefined();
    expect(cardArtSource(withBackdrop!, 'poster')).toBe('poster');
    render(wrap(<TitleRow id="w" title="W" titles={[withBackdrop!]} labels={LABELS} eager />, landscape));
    const art = rowEl('w').querySelector<HTMLElement>('[data-svc="card-art"]')!;
    expect(art.dataset['artSrc']).toBe('backdrop');
    expect(art.querySelector('[data-svc="card-fallback"]')).toBeNull();
    cleanup();
    render(wrap(<TitleRow id="p" title="P" titles={[withBackdrop!]} labels={LABELS} eager />));
    expect(rowEl('p').querySelector<HTMLElement>('[data-svc="card-art"]')!.dataset['artSrc']).toBe('poster');
  });

  it('stands the whole poster at the end on a field of the same picture, the title beside it', () => {
    const view = { ...views(1)[0]!, backdropUrl: undefined, title: 'Marrow Lighthouse' };
    render(wrap(<TitleRow id="f" title="F" titles={[view]} labels={LABELS} eager />, landscape));
    const art = rowEl('f').querySelector<HTMLElement>('[data-svc="card-art"]')!;
    expect(art.dataset['artSrc']).toBe('poster');
    expect(art.dataset['art']).toBe('landscape');
    const box = art.querySelector<HTMLElement>('[data-svc="card-fallback"]')!;
    expect(box.querySelector('[data-svc="card-fallback-title"]')!.textContent).toBe('Marrow Lighthouse');
    expect(box.querySelector('[data-svc="card-fallback-title"]')!.getAttribute('aria-hidden')).toBe('true');
    // One picture: a single <img>; the field takes the same URL once it has loaded.
    const imgs = art.querySelectorAll('img');
    expect(imgs).toHaveLength(1);
    const img = imgs[0]!;
    const field = box.querySelector<HTMLElement>('[data-svc="card-fallback-field"]')!;
    expect(field.style.backgroundImage).toBe('');
    expect(img.getAttribute('src')).toBeTruthy();
    fireEvent.load(img);
    expect(img.dataset['state']).toBe('loaded');
    expect(field.dataset['state']).toBe('loaded');
    expect(field.style.backgroundImage).toContain(img.getAttribute('src')!);
    // The blur is the shared quarter-size one, nothing bigger.
    expect(field.className).toContain('blur-md');
    // The title's tint stands behind it until the picture arrives.
    expect(box.style.getPropertyValue('--tint-dark')).not.toBe('');
  });

  it('falls back to the kit’s initials tile when the poster fails', () => {
    const view = { ...views(1)[0]!, backdropUrl: undefined, title: 'Tallow Quarry' };
    render(wrap(<TitleRow id="e" title="E" titles={[view]} labels={LABELS} eager />, landscape));
    const art = () => rowEl('e').querySelector<HTMLElement>('[data-svc="card-art"]')!;
    for (let i = 0; i < 8 && art().querySelector('img'); i++) fireEvent.error(art().querySelector('img')!);
    expect(art().querySelector('img')).toBeNull();
    expect(art().dataset['failed']).toBe('');
    expect(art().dataset['artSrc']).toBe('poster');
    expect(art().querySelector('[data-poster-fallback]')!.textContent).toBe('TQ');
    expect(art().querySelector('[data-svc="card-fallback"]')).toBeNull();
  });

  it('draws the usual tile for a title with no art at all', () => {
    const view = { ...views(1)[0]!, backdropUrl: undefined, posterUrl: undefined };
    render(wrap(<TitleRow id="n" title="N" titles={[view]} labels={LABELS} eager />, landscape));
    const art = rowEl('n').querySelector<HTMLElement>('[data-svc="card-art"]')!;
    expect(art.dataset['artSrc']).toBeUndefined();
    expect(art.querySelector('[data-poster-fallback]')).not.toBeNull();
  });
});

// ---------------------------------------------------------------- numbered skeleton

describe('numbered row loading', () => {
  it('draws a numeral and a poster placeholder in every slot', () => {
    render(wrap(<NumberedRow id="top" title="Top" titles={undefined} loading labels={LABELS} />));
    const slots = rowEl('top').querySelectorAll('[data-svc="rank"]');
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      expect(slot.querySelector('[data-svc="rank-numeral"][data-skeleton] [data-svc="skeleton-block"][data-shape="numeral"]')).not.toBeNull();
      expect(slot.querySelector('[data-svc="card-skeleton"] [data-svc="skeleton-block"][data-shape="art"]')).not.toBeNull();
    }
    cleanup();
    render(wrap(<RowSkeleton variant="numbered" />));
    expect(document.querySelectorAll('[data-shape="numeral"]').length).toBe(document.querySelectorAll('[data-svc="rank"] [data-svc="card-skeleton"]').length);
  });

  it('gives the poster placeholder its width and the numeral its shape in the kit CSS', () => {
    const css = readFileSync(join(__dirname, '../kit/content/content.css'), 'utf8');
    expect(css).toMatch(/:where\(\[data-svc='rank'\]\) > :where\(\[data-svc='card-skeleton'\]\) \{[^}]*flex: 0 0 var\(--svc-card-width\)/);
    expect(css).toMatch(/:where\(\[data-svc='skeleton-block'\]\[data-shape='numeral'\]\) \{/);
  });
});
