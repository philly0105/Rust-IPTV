/**
 * Words over pictures, and the shared parts the looks could not fix alone: the banner's copy
 * shade (its layer, its shape, its knobs, the phone layout and the contrast its default buys over
 * a white picture), the title and time left over a wide card's art, a poster-only wide card in a
 * look with captions, the preview panel's whole-poster art, the panels' second action, the poster
 * banner under an overlay bar, the phone title page under one, and the gallery entrance player's
 * clock.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ServiceId } from '@/api/types';

import { IDENT_MAX_MS } from '../frame/IdentHost';
import { ContinueRow, HeroBanner, HeroSkeleton, PreviewPanel, TitleRow, cardLabel, type HeroLabels, type HeroSlideView, type TitleRowLabels, type TitleView } from '../kit/content';
import { shadeShape, type ShadeShape } from '../kit/content/Hero';
import { titleView } from '../kit/content/view';
import { entranceOutcome } from '../kit/gallery/sections/chrome-entrance';
import { serviceBrand } from '../kit/loader/brands';
import { ServiceThemeProvider } from '../kit/loader/context';
import { EmptyPanel, ErrorPanel } from '../kit/states/States';
import type { ServiceTheme } from '../kit/theme';
import { REFERENCE_LAYOUT, REFERENCE_MOTION } from '../services/_default/index';
import { makeTitles } from './fixtures';

vi.mock('@/api/transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/transport')>();
  return { ...actual, rpc: async () => [], rpcRaw: async () => [] };
});
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', () => ({}));

const KIT = join(__dirname, '../kit');
/** The kit's content stylesheet without its comments, so a rule's words in a comment never pass for the rule. */
const contentCss = () => readFileSync(join(KIT, 'content/content.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of the first rule whose selector holds every one of `parts` (a part ending in ` {` is the whole selector). */
function ruleBody(css: string, ...parts: string[]): string {
  const re = /([^{}]+)\{([^{}]*)\}/g;
  const fits = (selector: string, p: string) => (p.endsWith(' {') ? selector.trim() === p.slice(0, -2) : selector.includes(p));
  for (let m = re.exec(css); m; m = re.exec(css)) if (parts.every((p) => fits(m![1]!, p))) return m[2]!;
  throw new Error(`no rule with ${parts.join(' + ')}`);
}

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('hover: hover'),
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
  globalThis.IntersectionObserver = class {
    constructor(private readonly cb: IntersectionObserverCallback) {}
    observe(el: Element) {
      queueMicrotask(() => this.cb([{ target: el, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver));
    }
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
});

afterEach(() => cleanup());

function theme(layout: Partial<ServiceTheme['layout']> = {}, id: ServiceId = 'netflix'): ServiceTheme {
  return { id, brand: serviceBrand(id), layout: { ...REFERENCE_LAYOUT, ...layout }, motion: { ...REFERENCE_MOTION } };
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

let seed = 0;
function views(count: number): TitleView[] {
  seed += 1;
  return makeTitles(count, seed).map((t, i) => ({ ...titleView(t), posterUrl: `/p/${seed}-${i}.jpg`, backdropUrl: `/b/${seed}-${i}.jpg` }));
}
const rowEl = (id: string) => document.querySelector<HTMLElement>(`[data-row="${id}"]`)!;

// ------------------------------------------------------------------ contrast arithmetic

function hex(c: string): [number, number, number] {
  const h = c.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}
function luminance([r, g, b]: readonly number[]): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
}
function ratio(a: readonly number[], b: readonly number[]): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
/** `shade` of `color` laid over white at `alpha`. */
function overWhite(color: readonly number[], alpha: number): number[] {
  return color.map((c) => alpha * c + (1 - alpha) * 255);
}

describe('the banner copy shade', () => {
  const css = contentCss();
  const base = ruleBody(css, ":where([data-svc='hero-shade']) {");
  const pool = ruleBody(css, ":where([data-svc='hero-shade'][data-shape='pool']) {");
  const phone = css.slice(css.indexOf('--svc-hero-art-room: max('));

  it('is its own layer the size of the banner, under the copy, off the layout and the pointer', () => {
    expect(base).toMatch(/position:\s*absolute/);
    expect(base).toMatch(/inset:\s*0;/);
    expect(base).toMatch(/z-index:\s*2/);
    expect(base).toMatch(/pointer-events:\s*none/);
    // The pool that followed the copy's box is gone: nothing hangs off the copy any more.
    expect(css).not.toMatch(/hero-copy'\]\)::after/);
    expect(css).not.toMatch(/backdrop-filter/);
  });

  it('is drawn with plain gradients only: a ramp from the foot, or ellipses around a point on the foot', () => {
    expect(base).toMatch(/mask-image:\s*linear-gradient\(\s*to top,/);
    expect(base).not.toMatch(/mask-composite/);
    expect(pool).toMatch(/mask-image:\s*radial-gradient\(\s*var\(--svc-shade-rx\) var\(--svc-shade-ry\) at var\(--svc-shade-at\),/);
    // Its centre is measured from the inline start and mirrored in right to left.
    expect(pool).toMatch(/--svc-shade-at:\s*var\(--svc-shade-x, 0px\) 100%/);
    expect(ruleBody(css, ":where([dir='rtl'] [data-svc='hero-shade'][data-shape='pool']) {")).toMatch(/--svc-shade-at:\s*right var\(--svc-shade-x, 0px\) bottom 0/);
    // Both reach nothing before their end: the last stop is transparent.
    for (const body of [base, pool]) expect(body).toMatch(/transparent (calc\([^;]*\)|100%)\s*\);/);
  });

  it('takes its strength, reach and colour from the knobs, the page colour by default', () => {
    expect(base).toMatch(/--svc-shade-k:\s*var\(--svc-copy-shade, 0\.78\)/);
    expect(base).toMatch(/background:\s*var\(--svc-copy-shade-color, var\(--color-bg\)\)/);
    expect(base).toMatch(/--svc-shade-fx:\s*var\(--svc-copy-shade-reach-inline, var\(--svc-copy-shade-reach,/);
    expect(base).toMatch(/--svc-shade-fy:\s*var\(--svc-copy-shade-reach-block, var\(--svc-copy-shade-reach,/);
  });

  it('switches off whole at --svc-copy-shade: 0, since every stop scales with the strength', () => {
    expect(base).toMatch(/--svc-shade-foot:\s*min\(1, calc\(var\(--svc-shade-k\) \* 1\.28\)\)/);
    for (const body of [base, pool]) {
      const mask = body.slice(body.indexOf('mask-image:'));
      const alphas = [...mask.matchAll(/rgb\(0 0 0 \/ (var\([^)]*\)|calc\(var\([^)]*\) \* [\d.]+\))\)/g)].map((m) => m[1]!);
      expect(alphas.length).toBeGreaterThan(10);
      for (const a of alphas) expect(a, a).toMatch(/^(var\(--svc-shade-k\)|var\(--svc-shade-foot\)|calc\(var\(--svc-shade-k\) \* 0\.\d+\))$/);
      // No stop at full strength regardless of the knob.
      expect(mask).not.toMatch(/#000/);
    }
  });

  it('never makes the banner scrollable: the section and the frame clip what passes their sides', () => {
    expect(ruleBody(css, ":where([data-svc='hero']) {")).toMatch(/overflow:\s*clip/);
    expect(ruleBody(css, ":where([data-svc='hero-frame']) {")).toMatch(/overflow-x:\s*clip/);
  });

  it('lays a phone banner out as a picture with the copy at its foot', () => {
    expect(phone).toMatch(/^--svc-hero-art-room: max\(calc\(var\(--svc-top-bar-offset, 0px\) \+ 16rem\), 100cqw\);/);
    expect(phone).toMatch(/--svc-hero-card-art-room:/);
    expect(ruleBody(phone, ":where([data-svc='hero-slides']) > :where([data-svc='hero-slide'])")).toMatch(/padding:\s*var\(--svc-hero-art-room\) var\(--svc-gutter\)/);
    expect(ruleBody(phone, ":where([data-svc='hero-meta'])")).toMatch(/white-space:\s*nowrap/);
    expect(ruleBody(phone, ":where([data-svc='hero-plot'])")).toMatch(/-webkit-line-clamp:\s*2/);
    // A long fade above the copy, and a carousel card that grows to its copy under a clear room.
    expect(ruleBody(phone, ":where([data-svc='hero-shade'])")).toMatch(/--svc-shade-fy:\s*var\(--svc-copy-shade-reach-block, var\(--svc-copy-shade-reach, 10rem\)\)/);
    const card = ruleBody(phone, ":where([data-svc='hero-card'])");
    expect(card).toMatch(/height:\s*auto/);
    expect(card).toMatch(/padding-top:\s*var\(--svc-hero-card-art-room\)/);
    // Only the foot blends on a phone: no start-edge scrim over the clear room.
    expect(ruleBody(phone, ":where([data-svc='hero-scrim'])")).not.toMatch(/to (right|left)/);
  });

  it('holds the reference look’s banner copy at 4.5:1 over a white picture at its default strength', () => {
    const ref = readFileSync(join(__dirname, '../services/_default/theme.css'), 'utf8');
    const token = (name: string) => hex(ref.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`))![1]!);
    const behind = overWhite(token('bg'), 0.78);
    // Title, meta and plot, and the kicker.
    for (const name of ['fg', 'fg-muted', 'accent']) expect(ratio(token(name), behind), name).toBeGreaterThanOrEqual(4.5);
    // A clearly lighter shade (0.7) would not hold the muted lines: the default is tuned, not guessed.
    expect(ratio(token('fg-muted'), overWhite(token('bg'), 0.7))).toBeLessThan(4.5);
  });

  it('draws one shade per banner and one per carousel card, hidden, and none in the loading banner', () => {
    const slides: HeroSlideView[] = views(3).map((v) => ({ ...v, kicker: 'New', plot: 'A plot.' }));
    const { unmount } = render(wrap(<HeroBanner slides={slides} labels={HERO_LABELS} />));
    const shades = document.querySelectorAll<HTMLElement>('[data-svc="hero-shade"]');
    expect(shades).toHaveLength(1);
    expect(shades[0]!.parentElement!.getAttribute('data-svc')).toBe('hero-frame');
    expect(shades[0]!.getAttribute('aria-hidden')).toBe('true');
    // Placed as soon as it renders.
    expect(shades[0]!.dataset['shape']).toMatch(/^(band|pool)$/);
    unmount();
    const carousel = render(wrap(<HeroBanner slides={slides} labels={HERO_LABELS} variant="carousel" />));
    // Three cards and the looping track's copies, two at each end: one shade each.
    const cards = [...document.querySelectorAll('[data-svc="hero-card"]')];
    expect(cards.map((c) => c.querySelectorAll(':scope > [data-svc="hero-shade"]').length)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    carousel.unmount();
    render(wrap(<HeroSkeleton />));
    expect(document.querySelector('[data-svc="hero-shade"]')).toBeNull();
  });

  it('marks the chrome while a banner or its placeholder is on the page', () => {
    const page = (hero: ReactNode) => wrap(<div data-svc="chrome">{hero}</div>);
    const marked = () => document.querySelector('[data-svc="chrome"]')!.hasAttribute('data-has-hero');
    const { rerender } = render(page(<HeroSkeleton />));
    expect(marked()).toBe(true);
    // A banner without titles yet draws nothing, then gets them.
    rerender(page(<HeroBanner slides={[]} labels={HERO_LABELS} />));
    expect(marked()).toBe(false);
    rerender(page(<HeroBanner slides={views(1)} labels={HERO_LABELS} />));
    expect(marked()).toBe(true);
    rerender(page(null));
    expect(marked()).toBe(false);
  });

  it('adds no element to the copy, so a look’s rules on the copy’s children are untouched', () => {
    const slides: HeroSlideView[] = views(1).map((v) => ({ ...v, kicker: 'New', plot: 'A plot.' }));
    render(wrap(<HeroBanner slides={slides} labels={HERO_LABELS} />));
    const copy = document.querySelector('[data-svc="hero-copy"]')!;
    expect([...copy.children].map((c) => c.getAttribute('data-svc'))).toEqual(['hero-kicker', 'hero-title', 'hero-meta', 'hero-plot']);
  });
});

describe('the shade’s shape', () => {
  const box = { width: 1280, height: 720, fadeX: 360, fadeY: 190 };
  /** The core ellipse's equation at a point: 1 means the core passes through it. */
  const at = (s: ShadeShape, x: number, y: number) => {
    if (s.kind !== 'pool') throw new Error('not a pool');
    const k = s.core / 100;
    return ((x - s.centerX) / (s.radiusX * k)) ** 2 + (y / (s.radiusY * k)) ** 2;
  };

  it('rises flat from the foot when the copy spans the banner, as on a phone', () => {
    expect(shadeShape({ ...box, width: 390, height: 640, copy: { left: 16, top: 360, width: 358, height: 220 } })).toEqual({ kind: 'band', rise: 280 });
  });

  it('pools around the start corner for copy at the start edge, its core just holding the copy', () => {
    const s = shadeShape({ ...box, copy: { left: 51, top: 300, width: 560, height: 300 } });
    expect(s).toMatchObject({ kind: 'pool', centerX: 0, rise: 420 });
    expect(at(s, 611, 420)).toBeCloseTo(1, 1);
    // Past the core each axis fades over its own length.
    if (s.kind !== 'pool') throw new Error('not a pool');
    expect(Math.abs(s.radiusX * (1 - s.core / 100) - 360)).toBeLessThan(3);
    expect(Math.abs(s.radiusY * (1 - s.core / 100) - 190)).toBeLessThan(3);
  });

  it('pools around the end corner when the copy sits at the inline end', () => {
    expect(shadeShape({ ...box, copy: { left: 669, top: 300, width: 560, height: 300 } })).toMatchObject({ kind: 'pool', centerX: 1280 });
  });

  it('centres under centred copy', () => {
    expect(shadeShape({ ...box, copy: { left: 340, top: 360, width: 600, height: 260 } })).toMatchObject({ kind: 'pool', centerX: 640 });
  });

  it('shades less for a short title than for a long one', () => {
    const short = shadeShape({ ...box, copy: { left: 51, top: 420, width: 300, height: 180 } });
    const long = shadeShape({ ...box, copy: { left: 51, top: 260, width: 560, height: 340 } });
    if (short.kind !== 'pool' || long.kind !== 'pool') throw new Error('not a pool');
    expect(short.radiusX).toBeLessThan(long.radiusX);
    expect(short.radiusY).toBeLessThan(long.radiusY);
  });
});

describe('the poster banner under an overlay bar', () => {
  it('starts the poster below the bar at every width', () => {
    const css = contentCss();
    expect(ruleBody(css, ":where([data-svc='hero-poster']) {")).toMatch(/top:\s*calc\(var\(--svc-top-bar-offset, 0px\) \+ 10%\)/);
    const phone = css.slice(css.indexOf('@media (max-width: 639px)'));
    expect(ruleBody(phone, ":where([data-svc='hero-poster'])")).toMatch(/top:\s*calc\(var\(--svc-top-bar-offset, 0px\) \+ 1\.25rem\)/);
  });
});

describe('words over a card’s art', () => {
  const wide = theme({ card: 'landscape', continueCard: 'landscape', caption: 'none' });

  it('sets the title over a wide card’s backdrop, hidden from assistive tech, under the marks and progress', () => {
    const [v] = views(1);
    const view = { ...v!, title: 'Harbor Lights', progress: 0.4 };
    render(wrap(<TitleRow id="t" title="T" titles={[view]} labels={LABELS} eager />, wide));
    const frame = rowEl('t').querySelector<HTMLElement>('[data-svc="card-frame"]')!;
    const foot = frame.querySelector<HTMLElement>('[data-svc="card-art-foot"]')!;
    expect(foot.getAttribute('aria-hidden')).toBe('true');
    expect(foot.querySelector('[data-svc="card-art-title"]')!.textContent).toBe('Harbor Lights');
    expect(foot.querySelector('[data-svc="card-art-title"]')!.getAttribute('dir')).toBe('auto');
    expect(foot.querySelector('[data-svc="card-time-left"]')).toBeNull();
    // Drawn before the progress bar, so the bar paints over the shade, never under it.
    const order = [...frame.children].map((c) => c.getAttribute('data-svc'));
    expect(order.indexOf('card-art-foot')).toBeLessThan(order.indexOf('card-progress'));
    // The card's name still says the title once.
    expect(rowEl('t').querySelector('[data-svc="card-link"]')!.getAttribute('aria-label')).toContain('Harbor Lights');
  });

  it('draws no art title for a poster card, or for a wide card drawn from its poster (that has its own)', () => {
    const [a, b] = views(2);
    render(wrap(<TitleRow id="p" title="P" titles={[a!]} labels={LABELS} eager />, theme({ caption: 'none' })));
    expect(rowEl('p').querySelector('[data-svc="card-art-foot"]')).toBeNull();
    cleanup();
    render(wrap(<TitleRow id="f" title="F" titles={[{ ...b!, backdropUrl: undefined }]} labels={LABELS} eager />, wide));
    expect(rowEl('f').querySelector('[data-svc="card-art-title"]')).toBeNull();
    expect(rowEl('f').querySelector('[data-svc="card-fallback-title"]')).not.toBeNull();
  });

  it('gives a continue card’s time left a place over the art, for any art', () => {
    const list = views(2).map((v) => ({ ...v, progress: 0.5 }));
    const left = (v: TitleView) => (v === list[0] ? '38 min left' : '12 min left');
    render(wrap(<ContinueRow id="c" title="C" titles={list} labels={LABELS} timeLeft={left} eager />, wide));
    const feet = rowEl('c').querySelectorAll('[data-svc="card-time-left"]');
    expect([...feet].map((f) => f.textContent)).toEqual(['38 min left', '12 min left']);
    expect(rowEl('c').querySelector('[data-svc="card-link"]')!.getAttribute('aria-label')).toBe(cardLabel(list[0]!, LABELS, { timeLeft: '38 min left' }));
    cleanup();
    render(wrap(<ContinueRow id="cp" title="C" titles={list} labels={LABELS} timeLeft={left} eager />, theme({ continueCard: 'poster', caption: 'none' })));
    expect(rowEl('cp').querySelectorAll('[data-svc="card-time-left"]')).toHaveLength(2);
    expect(rowEl('cp').querySelector('[data-svc="card-art-title"]')).toBeNull();
  });

  it('is hidden by the kit, shaded from the foot, clear of the progress bar and the badges', () => {
    const css = contentCss();
    expect(ruleBody(css, ":where([data-svc='card-art-title'], [data-svc='card-time-left']) {")).toMatch(/display:\s*none/);
    const foot = ruleBody(css, ":where([data-svc='card-art-foot']) {");
    expect(foot).toMatch(/position:\s*absolute/);
    expect(foot).toMatch(/bottom:\s*0/);
    expect(foot).toMatch(/max-height:\s*calc\(100% - 2rem\)/);
    expect(foot).toMatch(/pointer-events:\s*none/);
    const shade = ruleBody(css, ":where([data-svc='card-art-foot'])::before");
    expect(shade).toMatch(/linear-gradient\(\s*to top/);
    expect(shade).toMatch(/opacity:\s*var\(--svc-art-foot-shade, 0\.8\)/);
    expect(ruleBody(css, "> [data-svc='card-progress'])) > :where([data-svc='card-art-foot'])")).toMatch(/--svc-art-foot-pad:\s*1\.125rem/);
    // The text clamps itself, so a look's display: block is the one rule it needs.
    expect(ruleBody(css, ":where([data-svc='card-art-title-text'])")).toMatch(/-webkit-line-clamp:\s*var\(--svc-art-title-lines, 2\)/);
  });

  it('holds the title and the time left at 4.5:1 over a white picture in the reference look', () => {
    const ref = readFileSync(join(__dirname, '../services/_default/theme.css'), 'utf8');
    const token = (name: string) => hex(ref.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`))![1]!);
    const behind = overWhite(token('bg'), 0.8);
    expect(ratio(token('on-glass'), behind)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token('on-glass-muted'), behind)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the preview panel’s art', () => {
  it('draws a poster-only title whole on a field, from one picture, as the wide card does', () => {
    const view = { ...views(1)[0]!, backdropUrl: undefined, title: 'Cobalt Foundry' };
    render(wrap(<PreviewPanel pinned id="p" label="Cobalt Foundry" view={view} labels={LABELS} />));
    const art = document.querySelector<HTMLElement>('[data-svc="preview-art"]')!;
    const box = art.querySelector<HTMLElement>('[data-svc="card-fallback"]')!;
    expect(box).not.toBeNull();
    expect(art.querySelector('[data-svc="card-art"]')!.getAttribute('data-art-src')).toBe('poster');
    const imgs = art.querySelectorAll('img');
    expect(imgs).toHaveLength(1);
    fireEvent.load(imgs[0]!);
    expect(box.querySelector<HTMLElement>('[data-svc="card-fallback-field"]')!.style.backgroundImage).toContain(imgs[0]!.getAttribute('src')!);
  });

  it('keeps a backdrop as it was, and falls back to the initials tile when the poster fails', () => {
    const [withBackdrop, posterOnly] = views(2);
    render(wrap(<PreviewPanel pinned id="a" label="A" view={withBackdrop!} labels={LABELS} />));
    expect(document.querySelector('[data-svc="preview-art"] [data-svc="card-fallback"]')).toBeNull();
    cleanup();
    render(wrap(<PreviewPanel pinned id="b" label="B" view={{ ...posterOnly!, backdropUrl: undefined, title: 'Tallow Quarry' }} labels={LABELS} />));
    const art = () => document.querySelector<HTMLElement>('[data-svc="preview-art"]')!;
    for (let i = 0; i < 8 && art().querySelector('img'); i++) fireEvent.error(art().querySelector('img')!);
    expect(art().querySelector('[data-svc="card-art"]')!.hasAttribute('data-failed')).toBe(true);
    expect(art().querySelector('[data-poster-fallback]')!.textContent).toBe('TQ');
  });
});

describe('the panels’ second action', () => {
  it('draws the empty panel’s and the error panel’s second action as the same control, with the hooks', () => {
    const noop = () => undefined;
    render(
      <>
        <EmptyPanel title="Empty" action={{ label: 'Go', onClick: noop }} secondaryAction={{ label: 'Exit', onClick: noop }} />
        <ErrorPanel title="Error" retry={{ label: 'Retry', onClick: noop }} action={{ label: 'Exit', onClick: noop }} />
      </>,
    );
    const [a, b] = [...document.querySelectorAll<HTMLElement>('[data-svc="action"][data-variant="secondary"]')];
    expect(a!.closest('[data-svc="empty-panel"]')).not.toBeNull();
    expect(b!.closest('[data-svc="error-panel"]')).not.toBeNull();
    expect(a!.className).toBe(b!.className);
    expect(a!.textContent).toBe(b!.textContent);
  });
});

describe('the gallery entrance player’s clock', () => {
  it('reports what the stopwatch shows: past the limit is a cut-off, whoever ended it', () => {
    expect(entranceOutcome(1104.4, false)).toEqual({ by: 'look', ms: 1104 });
    expect(entranceOutcome(IDENT_MAX_MS, false)).toEqual({ by: 'look', ms: IDENT_MAX_MS });
    expect(entranceOutcome(IDENT_MAX_MS + 37, false)).toEqual({ by: 'limit', ms: IDENT_MAX_MS + 37 });
    expect(entranceOutcome(IDENT_MAX_MS + 2, true)).toEqual({ by: 'limit', ms: IDENT_MAX_MS + 2 });
  });
});

describe('poster-only wide cards and the phone title page', () => {
  const css = contentCss();
  const posterWide = "[data-svc='card-art'][data-art='landscape'][data-art-src='poster']:not([data-failed])";

  it('keeps a continue card’s time left and its shade to the poster’s column, off the title beside it', () => {
    const foot = ruleBody(css, posterWide, "> :where([data-svc='card-art-foot'])");
    expect(foot).toMatch(/inset-inline:\s*auto var\(--svc-fallback-inset, 0px\)/);
    expect(foot).toMatch(/width:\s*calc\(37\.5% - var\(--svc-fallback-inset, 0px\) \* 4 \/ 3\)/);
    // The fallback title's own width ends where the poster starts, so the two never meet.
    expect(ruleBody(css, ":where([data-svc='card-fallback-title']) {")).toMatch(/width:\s*calc\(100cqw - 37\.5cqw - 13cqw/);
  });

  it('names a poster-only wide card once in a look with captions: the caption carries it, the poster stands centred', () => {
    expect(ruleBody(css, "[data-caption='always']", "[data-svc='card-fallback-title']")).toMatch(/display:\s*none/);
    const poster = ruleBody(css, "[data-caption='always']", "[data-svc='card-fallback-poster']");
    expect(poster).toMatch(/inset-inline:\s*0/);
    expect(poster).toMatch(/margin-inline:\s*auto/);
    // In the DOM the caption still names it and the art keeps its aria-hidden title for other looks.
    const [v] = views(1);
    render(wrap(<TitleRow id="cap" title="C" titles={[{ ...v!, title: 'Pewter Tollhouse', backdropUrl: undefined }]} labels={LABELS} eager />, theme({ card: 'landscape', caption: 'always' })));
    expect(rowEl('cap').querySelector('[data-svc="card"]')!.getAttribute('data-caption')).toBe('always');
    expect(rowEl('cap').querySelector('[data-svc="card-title"]')!.textContent).toBe('Pewter Tollhouse');
  });

  it('starts a phone title page below an overlay top bar', () => {
    const chrome = readFileSync(join(KIT, 'chrome/chrome.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const phone = chrome.slice(chrome.indexOf('@media (max-width: 639px)'));
    expect(ruleBody(phone, "[data-svc-page='title'] :has(> [data-testid='vod-detail-poster'])")).toMatch(/padding-top:\s*calc\(var\(--svc-top-bar-offset, 0px\) \+ 1\.5rem\)/);
  });
});
