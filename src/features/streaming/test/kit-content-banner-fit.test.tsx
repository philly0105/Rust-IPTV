/**
 * The banner on phones and in short windows: the slide controls never lie over the actions (the
 * banner reads where they really are, touch hit areas included, and lifts the copy); the compact
 * copy starts only when an action or a control would leave the room, not when art runs on under a
 * bottom bar; touch targets reach the top bar's floor without changing how they look; and the
 * look fixes that go with it (Netflix's first row, Apple TV+'s top bar buttons, the phone banners
 * of Apple TV+ and Disney+ that give up a strip of picture before going compact).
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ServiceId } from '@/api/types';

import { HeroBanner, type HeroLabels, type HeroSlideView } from '../kit/content';
import { HERO_CONTROLS_GAP_PX, heroControlsClear } from '../kit/content/Hero';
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

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8').replace(/\r\n/g, '\n');
const css = read('../kit/content/content.css');
const look = (id: string) => read(`../services/${id}/theme.css`);

// ---------------------------------------------------------------- a fake layout

let coarse = false;

interface Layout {
  /** The banner's own height; the room is the window's height (768 in jsdom) from its top at 0. */
  hero: number;
  /** Foot of the actions where the layout puts them, before any lift. */
  actionsBottom: number;
  /** Top of the slide controls' box, pinned to the banner's foot. */
  controlsTop: number;
  /** Height of one control or tick inside the box. */
  part: number;
  /** Inline extent of the controls. */
  controlsX: [number, number];
}
let layout: Layout;

function box(top: number, bottom: number, left: number, right: number): DOMRect {
  return { top, bottom, left, right, x: left, y: top, width: right - left, height: bottom - top, toJSON: () => ({}) } as DOMRect;
}

/** Each banner part's box, from `layout` and the lift the banner wrote on itself. */
function rectOf(el: Element): DOMRect {
  const svc = (el as HTMLElement).dataset?.['svc'];
  const banner = el.closest<HTMLElement>("[data-svc='hero']");
  const lift = banner ? parseFloat(banner.style.getPropertyValue('--svc-hero-controls-clear')) || 0 : 0;
  const [cl, cr] = layout.controlsX;
  switch (svc) {
    case 'hero':
      return box(0, layout.hero, 0, 390);
    case 'action': {
      const bottom = layout.actionsBottom - lift;
      return box(bottom - 44, bottom, 20, 370);
    }
    case 'hero-controls':
      return box(layout.controlsTop, layout.controlsTop + 36, cl, cr);
    case 'hero-control':
    case 'hero-tick': {
      const mid = layout.controlsTop + 18;
      return box(mid - layout.part / 2, mid + layout.part / 2, cl + 2, cr - 2);
    }
    default:
      return box(0, 0, 0, 0);
  }
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  globalThis.IntersectionObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
  Element.prototype.scrollTo ??= function scrollTo() {};
});

beforeEach(() => {
  coarse = false;
  layout = { hero: 700, actionsBottom: 600, controlsTop: 650, part: 32, controlsX: [100, 300] };
  window.matchMedia = ((query: string) => ({
    get matches() {
      if (query.includes('pointer: coarse')) return coarse;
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
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return rectOf(this);
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return rectOf(this).height;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return rectOf(this).width;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function theme(id: ServiceId = 'netflix'): ServiceTheme {
  return { id, brand: serviceBrand(id), layout: { ...REFERENCE_LAYOUT }, motion: { ...REFERENCE_MOTION } };
}

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ServiceThemeProvider theme={theme()}>{children}</ServiceThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const LABELS: HeroLabels = {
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

function slides(count: number): HeroSlideView[] {
  return makeTitles(count, 7).map((t) => {
    const v = titleView(t);
    return { ...v, actions: <button type="button">Play {v.title}</button> };
  });
}

const hero = () => document.querySelector<HTMLElement>('[data-svc="hero"]')!;
const lift = () => hero().style.getPropertyValue('--svc-hero-controls-clear');
const showBanner = () => render(wrap(<HeroBanner slides={slides(3)} labels={LABELS} motion={false} />));

// ---------------------------------------------------------------- controls and actions

describe('slide controls under the actions', () => {
  it('works out the lift that leaves the gap, never more than the cap, and keeps a small surplus', () => {
    expect(heroControlsClear(0, 700, 690, 8, 96)).toBe(18);
    expect(heroControlsClear(18, 682, 690, 8, 96)).toBe(18);
    // Already clear by more than a pixel: the lift comes down, but never below nothing.
    expect(heroControlsClear(18, 600, 690, 8, 96)).toBe(0);
    expect(heroControlsClear(10, 681.5, 690, 8, 96)).toBe(10);
    expect(heroControlsClear(0, 900, 690, 8, 96)).toBe(96);
    // Fractions round up, so the gap is never a fraction short.
    expect(heroControlsClear(0, 682.4, 690, 8, 96)).toBe(1);
  });

  it('lifts the copy so the actions end 8px above controls that lie over them', () => {
    layout = { ...layout, actionsBottom: 700, controlsTop: 690, hero: 760 };
    showBanner();
    expect(lift()).toBe('18px');
    const action = hero().querySelector('[data-svc="action"]')!.getBoundingClientRect();
    const controls = hero().querySelector('[data-svc="hero-controls"]')!.getBoundingClientRect();
    expect(controls.top - action.bottom).toBeGreaterThanOrEqual(HERO_CONTROLS_GAP_PX);
  });

  it('counts the touch hit areas of the controls, not just what is drawn', () => {
    coarse = true;
    layout = { ...layout, actionsBottom: 700, controlsTop: 690, part: 24, hero: 760 };
    showBanner();
    // A 24px tick presses over calc(44rem / 15) = 46.93px about its middle at 708: from 684.53.
    const floor = (44 / 15) * 16;
    const hitTop = 708 - floor / 2;
    expect(parseFloat(lift())).toBe(Math.ceil(700 + HERO_CONTROLS_GAP_PX - hitTop));
  });

  it('leaves the copy alone when the controls are clear of the actions, or beside them', () => {
    layout = { ...layout, actionsBottom: 600, controlsTop: 650 };
    showBanner();
    expect(lift()).toBe('');
    cleanup();
    layout = { ...layout, actionsBottom: 700, controlsTop: 670, controlsX: [372, 388] };
    showBanner();
    expect(lift()).toBe('');
  });

  it('applies the lift as the copy’s foot margin, in every layout, with weight over a look’s spacing', () => {
    expect(css).toMatch(
      /\n\[data-svc='hero'\] \[data-svc='hero-frame'\] :is\(\[data-svc='hero-slide'\], \[data-svc='hero-card'\]\) > \[data-svc='hero-copy'\] \{\s*margin-block-end: var\(--svc-hero-controls-clear, 0px\);/,
    );
  });
});

// ---------------------------------------------------------------- the fit test

describe('when the banner goes compact', () => {
  it('stays full when its actions and controls fit the room, though its art runs on past it', () => {
    layout = { ...layout, hero: 900, actionsBottom: 640, controlsTop: 700 };
    showBanner();
    expect(hero().style.getPropertyValue('--svc-hero-room')).toBe('768px');
    expect(hero().dataset['room']).toBeUndefined();
  });

  it('goes compact once a control would reach past the room', () => {
    layout = { ...layout, hero: 900, actionsBottom: 640, controlsTop: 740 };
    showBanner();
    expect(hero().dataset['room']).toBe('short');
  });

  it('goes compact once an action would reach past the room', () => {
    layout = { ...layout, hero: 900, actionsBottom: 800, controlsTop: 300, controlsX: [372, 388] };
    showBanner();
    expect(hero().dataset['room']).toBe('short');
  });
});

// ---------------------------------------------------------------- touch targets

describe('touch targets', () => {
  const coarseBlock = (() => {
    const at = css.indexOf("@media (pointer: coarse) {\n  :where([data-svc='hero-control'], [data-svc='hero-tick'], [data-svc='row-see-all'])");
    return at < 0 ? '' : css.slice(at, css.indexOf('\n}\n', at));
  })();

  it('gives the banner controls and See all the top bar’s 44px floor on touch, through a clear layer', () => {
    expect(coarseBlock).not.toBe('');
    expect(coarseBlock).toMatch(/::before \{\s*content: '';\s*position: absolute;\s*inset-block: min\(0px, calc\(\(100% - 44rem \/ 15\) \/ 2\)\);\s*inset-inline: 0;\s*\}/);
    // The pause and step buttons grow both ways; ticks only in height, so they never cover each other.
    expect(coarseBlock).toMatch(/:where\(\[data-svc='hero-control'\]\)::before \{\s*inset-inline: min\(0px, calc\(\(100% - 44rem \/ 15\) \/ 2\)\);/);
    // Nothing drawn changes: no size, padding, background or border in the block.
    expect(coarseBlock).not.toMatch(/\b(min-height|height|width|padding|background|border)\s*:/);
  });

  it('lets the kit floor set the width of Apple TV+’s top bar buttons on touch', () => {
    const atv = look('apple-tv-plus');
    const base = atv.slice(atv.indexOf(":root[data-service='apple-tv-plus'] [data-svc='top-bar-actions'] :is(a, button) {"));
    expect(base.slice(0, base.indexOf('}'))).not.toMatch(/min-width/);
    expect(atv).toMatch(/@media not all and \(pointer: coarse\) \{\s*:root\[data-service='apple-tv-plus'\] \[data-svc='top-bar-actions'\] :is\(a, button\) \{\s*min-width: calc\(36rem \/ 15\);/);
  });
});

// ---------------------------------------------------------------- look fixes

describe('look fixes for the compact and phone banners', () => {
  it('keeps Netflix’s first row below a compact banner', () => {
    expect(look('netflix')).toMatch(
      /\[data-svc-page='banner'\]:has\(\[data-svc='hero'\]\[data-variant='billboard'\]:not\(\[data-skeleton\]\):not\(\[data-room\]\)\) \+ \[data-svc-page='rows'\]/,
    );
  });

  it('lets Apple TV+ and Disney+ give up a strip of picture on a phone before going compact, keeping a clear room', () => {
    expect(look('apple-tv-plus')).toMatch(
      /--svc-hero-art-room: max\(calc\(var\(--svc-top-bar-offset, 0px\) \+ 16rem\), min\(108cqw, calc\(var\(--svc-hero-room, 100vh\) - 330rem \/ 15\)\)\);/,
    );
    expect(look('disney-plus')).toMatch(/--svc-hero-card-art-room: clamp\(64cqw, calc\(var\(--svc-hero-room, 100vh\) - 350rem \/ 15\), 100cqw\);/);
  });
});
