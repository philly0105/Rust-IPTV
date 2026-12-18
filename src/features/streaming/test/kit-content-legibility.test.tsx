/**
 * Words over pictures, and the shared parts the looks could not fix alone: the banner's copy
 * shade (its rule, its knobs and the contrast its default buys over a white picture), the title
 * and time left over a wide card's art, the preview panel's whole-poster art, the panels' second
 * action, the poster banner under an overlay bar, and the gallery entrance player's clock.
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
import { ContinueRow, HeroBanner, PreviewPanel, TitleRow, cardLabel, type HeroLabels, type HeroSlideView, type TitleRowLabels, type TitleView } from '../kit/content';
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
  const body = ruleBody(css, "[data-svc='hero-copy'])::after");

  it('is a pseudo-element of the copy block, behind its text, off the layout and the pointer', () => {
    expect(body).toMatch(/content:\s*''/);
    expect(body).toMatch(/position:\s*absolute/);
    expect(body).toMatch(/z-index:\s*-1/);
    expect(body).toMatch(/pointer-events:\s*none/);
    // The copy block is its containing block and keeps the shade in its own stacking context.
    const copy = ruleBody(css, ":where([data-svc='hero-copy']) {");
    expect(copy).toMatch(/position:\s*relative/);
    expect(copy).toMatch(/isolation:\s*isolate/);
  });

  it('fades out beyond the copy in every direction with gradients only', () => {
    expect(body).toMatch(/inset:\s*calc\(-1 \* var\(--svc-shade-rb\)\) calc\(-1 \* var\(--svc-shade-ri\)\)/);
    expect(body).toMatch(/mask-image:\s*linear-gradient\(to right, var\(--svc-shade-across\)\), linear-gradient\(to bottom, var\(--svc-shade-down\)\)/);
    expect(body).toMatch(/mask-composite:\s*intersect/);
    // Transparent at both outer edges, full strength between the reaches.
    for (const ramp of ['--svc-shade-across', '--svc-shade-down']) {
      const value = body.slice(body.indexOf(`${ramp}:`)).split(';')[0]!;
      expect(value.trim().split(/\s+/)[1]).toBe('transparent');
      expect(value).toMatch(/transparent 100%$/);
      expect(value).toContain('#000 calc(100% - var(');
    }
    expect(css).not.toMatch(/backdrop-filter/);
  });

  it('takes its strength, reach and colour from knobs, the page colour by default', () => {
    expect(body).toMatch(/opacity:\s*var\(--svc-copy-shade, 0\.78\)/);
    expect(body).toMatch(/background:\s*var\(--svc-copy-shade-color, var\(--color-bg\)\)/);
    expect(body).toMatch(/--svc-shade-ri:\s*var\(--svc-copy-shade-reach,/);
    expect(body).toMatch(/--svc-shade-rb:\s*var\(--svc-copy-shade-reach,/);
    // On phones the sideways fade falls past the screen's edges.
    const phone = css.slice(css.indexOf('@media (max-width: 639px)'));
    expect(ruleBody(phone, "[data-svc='hero-copy'])::after")).toMatch(/--svc-shade-ri:\s*var\(--svc-copy-shade-reach, clamp\(5rem, 80cqw, 20rem\)\)/);
  });

  it('is left off the loading banner', () => {
    expect(css).toContain(":where([data-svc='hero']:not([data-skeleton])) :where([data-svc='hero-copy'])::after");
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

  it('adds no element to the copy, so a look’s rules on the copy’s children are untouched', () => {
    const slides: HeroSlideView[] = views(1).map((v) => ({ ...v, kicker: 'New', plot: 'A plot.' }));
    render(wrap(<HeroBanner slides={slides} labels={HERO_LABELS} />));
    const copy = document.querySelector('[data-svc="hero-copy"]')!;
    expect([...copy.children].map((c) => c.getAttribute('data-svc'))).toEqual(['hero-kicker', 'hero-title', 'hero-meta', 'hero-plot']);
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
