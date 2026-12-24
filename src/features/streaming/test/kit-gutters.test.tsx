/**
 * One gutter for a whole tab and the grids' density: the top bar follows the look's gutter and is
 * not capped, the page area hands that gutter to the app's own pages, the grid pads nothing of its
 * own, wide-card grids take a narrower column a look may tune, the grid's skeleton draws the grid's
 * own columns, and the frame skeleton keeps the kit's row rhythm and the look's remembered lengths.
 */

import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setUiScaleState } from '@/ui';

import { ServiceChrome, ServiceThemeProvider, type ServiceTheme } from '../kit';
import { CARD_WIDTHS } from '../kit/content/Row';
import { GRID_MIN_WIDTHS, gridMinToken, parseGridMin, TitleGridSkeleton } from '../kit/content/TitleGrid';
import { serviceBrand } from '../kit/loader/brands';
import { FrameSkeleton, readCardShapes, rememberCardShapes, SKELETON_ROW } from '../frame/FrameSkeleton';
import { REFERENCE_LAYOUT, REFERENCE_MOTION } from '../services/_default/index';

beforeEach(() => {
  // The widths here are at one rem of 15 px, whatever share of the scale a window gets (theme.tsx).
  setUiScaleState(1, 'comfortable');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.style.removeProperty('--svc-gutter');
  document.documentElement.style.removeProperty('--page-gutter');
  document.documentElement.style.removeProperty('--svc-hero-height');
  document.documentElement.style.removeProperty('--svc-grid-landscape');
});

const css = (file: string) => readFileSync(resolve(__dirname, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(source: string, selector: string): string {
  const at = source.indexOf(selector + ' {');
  if (at < 0) throw new Error(`no rule ${selector}`);
  return source.slice(at, source.indexOf('}', at));
}

function theme(layout: Partial<ServiceTheme['layout']> = {}): ServiceTheme {
  return { id: 'netflix', brand: serviceBrand('netflix'), layout: { ...REFERENCE_LAYOUT, ...layout }, motion: REFERENCE_MOTION };
}

describe('the top bar and the page area', () => {
  const chrome = css('../kit/chrome/chrome.css');

  it("pads the bar by the look's gutter and caps nothing", () => {
    expect(rule(chrome, ":where([data-svc='top-bar'])")).toMatch(/padding-inline: var\(--svc-gutter\);/);
    const inner = rule(chrome, ":where([data-svc='top-bar-inner'])");
    expect(inner).not.toMatch(/max-width/);
    expect(inner).not.toMatch(/margin-inline: auto/);
    // The scrollbar's room sits on the contents, so a look that pads the bar by its gutter keeps it.
    expect(inner).toMatch(/margin-inline-end: var\(--svc-scrollbar, 0px\);/);
  });

  it("hands the look's gutter to the app's own pages inside the tab, and lifts their 120rem cap there only", () => {
    expect(rule(chrome, ":where([data-svc='page'])")).toMatch(/--page-gutter: var\(--svc-gutter\);/);
    expect(chrome).toMatch(/:where\(\[data-svc='page'\] \[data-svc-page='title'\] \[class~='max-w-\[120rem\]'\]\) \{\s*max-width: none;/);
    expect(rule(chrome, ':where(:root)')).toMatch(/--svc-gutter: var\(--page-gutter, 1rem\);/);
  });

  it('measures the room a page scroller keeps for its scrollbar onto the chrome', () => {
    render(
      <MemoryRouter>
        <ServiceThemeProvider theme={theme()}>
          <ServiceChrome
            service="netflix"
            nav={[]}
            search={{ value: '', onChange: vi.fn(), onSubmit: vi.fn(), label: 'Search', placeholder: '', current: false, to: '/s' }}
            exit={{ label: 'Exit', onClick: vi.fn() }}
            labels={{ navigation: 'Sections', back: 'Back', search: 'Search' }}
            phone={false}
          >
            <p>Body</p>
          </ServiceChrome>
        </ServiceThemeProvider>
      </MemoryRouter>,
    );
    const root = document.querySelector<HTMLElement>('[data-svc="chrome"]')!;
    // jsdom lays nothing out, so the room is 0; what matters is that the chrome carries it, and that the probe is gone.
    expect(root.style.getPropertyValue('--svc-scrollbar')).toBe('0px');
    expect(document.querySelector('[data-svc="page"]')!.children).toHaveLength(1);
  });
});

describe('the grid', () => {
  const content = css('../kit/content/content.css');

  it('pads nothing of its own and keeps its scrollbar room steady', () => {
    expect(rule(content, ":where([data-svc='grid'])")).not.toMatch(/padding/);
    expect(content).toMatch(/:where\(\[data-svc='grid'\]\) > :where\(\[role='listbox'\]\) \{\s*scrollbar-gutter: stable;/);
    expect(rule(content, ":where([data-svc='grid-skeleton'])")).not.toMatch(/var\(--svc-gutter\)/);
  });

  it('gives wide cards a narrower column than a row card, and keeps posters at the row width', () => {
    expect(GRID_MIN_WIDTHS.poster).toEqual(CARD_WIDTHS.poster);
    expect(GRID_MIN_WIDTHS.landscape.wide).toBeLessThan(CARD_WIDTHS.landscape.wide);
    // Five or six wide cards at 1280 px with the widest look gutter, two on a 390 px phone.
    const columns = (width: number, min: number) => Math.floor((width + 16) / (min + 16));
    expect(columns(1280 - 2 * 56, GRID_MIN_WIDTHS.landscape.wide)).toBeGreaterThanOrEqual(5);
    expect(columns(1280 - 2 * 30, GRID_MIN_WIDTHS.landscape.wide)).toBeLessThanOrEqual(6);
    expect(columns(390 - 2 * 16, GRID_MIN_WIDTHS.landscape.phone)).toBe(2);
  });

  it("reads a look's column width in px or the kit's rems, and ignores anything else", () => {
    expect(gridMinToken('landscape')).toBe('--svc-grid-landscape');
    expect(parseGridMin(' 184 ')).toBe(184);
    expect(parseGridMin('184px')).toBe(184);
    expect(parseGridMin('12rem')).toBe(180);
    for (const bad of ['', 'auto', '20vw', 'calc(10rem)', '4', '5000px']) expect(parseGridMin(bad), bad).toBeNull();
  });

  it("draws its skeleton in the grid's columns, with the look's own column width", () => {
    document.documentElement.style.setProperty('--svc-grid-landscape', '240');
    render(
      <ServiceThemeProvider theme={theme({ card: 'landscape', caption: 'none' })}>
        <TitleGridSkeleton count={3} />
      </ServiceThemeProvider>,
    );
    const skeleton = document.querySelector<HTMLElement>('[data-svc="grid-skeleton"]')!;
    expect(skeleton.style.getPropertyValue('--svc-grid-cell')).toBe('240px');
    expect(skeleton.style.getPropertyValue('--svc-grid-gap')).toBe('16px');
    expect(skeleton.style.getPropertyValue('--svc-grid-top')).toBe('12px');
    expect(Number(skeleton.style.getPropertyValue('--svc-grid-aspect'))).toBeCloseTo(16 / 9);
    expect(skeleton.style.getPropertyValue('--svc-grid-caption')).toBe('8px');
    expect(skeleton.querySelectorAll('[data-svc="grid-skeleton-cell"] > [data-svc="grid-skeleton-slot"] [data-svc="card-skeleton"]')).toHaveLength(3);
  });
});

describe('the frame skeleton', () => {
  it("spaces its rows as the kit does: heading line, heading gap, caption room and the row space", () => {
    render(<FrameSkeleton label="Loading" phone={false} cards={{ card: 'poster', continueCard: 'landscape', caption: 'always' }} />);
    const rows = [...document.querySelectorAll<HTMLElement>('[data-skeleton-row]')];
    expect(rows.map((r) => r.getAttribute('data-caption'))).toEqual(['always', 'always']);
    // The style as the engine writes it back, for comparison.
    const as = (prop: 'gap' | 'marginBlockEnd' | 'height', value: string) => {
      const probe = document.createElement('div');
      probe.style[prop] = value;
      return probe.style[prop];
    };
    for (const row of rows) {
      expect(row.style.gap).toBe(as('gap', SKELETON_ROW.headingGap));
      expect(row.style.marginBlockEnd).toBe(as('marginBlockEnd', SKELETON_ROW.space));
      expect((row.firstElementChild as HTMLElement).style.height).toBe(as('height', SKELETON_ROW.heading));
    }
    expect(SKELETON_ROW.space).toContain('--svc-row-space');
    const kit = css('../kit/content/content.css');
    expect(kit).toContain('--svc-row-space: clamp(1.75rem, 1.25rem + 1vw, 2.5rem);');
    expect(SKELETON_ROW.space).toContain('clamp(1.75rem, 1.25rem + 1vw, 2.5rem)');
    expect(kit).toContain('--svc-hero-height: clamp(24rem, 52vw, min(44rem, 82vh));');
    expect(SKELETON_ROW.hero).toContain('clamp(24rem, 52vw, min(44rem, 82vh))');
  });

  it('leaves the caption room out for a look without captions', () => {
    render(<FrameSkeleton label="Loading" phone={false} cards={{ card: 'landscape', continueCard: 'landscape', caption: 'none' }} />);
    const row = document.querySelector('[data-skeleton-row]')!;
    expect(row.querySelector('.aspect-video + div')).toBeNull();
  });

  it("keeps a look's own gutter and banner height for the next cold start, and stands on them", () => {
    document.documentElement.style.setProperty('--page-gutter', '2rem');
    document.documentElement.style.setProperty('--svc-gutter', 'clamp(1rem, 4vw, 3.75rem)');
    document.documentElement.style.setProperty('--svc-hero-height', 'clamp(26rem, 56vw, min(48rem, 86vh))');
    rememberCardShapes('hulu', { card: 'landscape', continueCard: 'poster', caption: 'none' });
    const kept = readCardShapes('hulu');
    expect(kept).toEqual({ card: 'landscape', continueCard: 'poster', caption: 'none', gutter: 'clamp(1rem, 4vw, 3.75rem)', hero: 'clamp(26rem, 56vw, min(48rem, 86vh))' });
    render(<FrameSkeleton label="Loading" phone={false} cards={kept} />);
    const root = document.querySelector<HTMLElement>('[data-streaming-skeleton]')!;
    expect(root.style.getPropertyValue('--skeleton-gutter')).toBe('clamp(1rem, 4vw, 3.75rem)');
    expect(root.style.getPropertyValue('--skeleton-hero')).toBe('clamp(26rem, 56vw, min(48rem, 86vh))');
  });

  it("keeps no gutter for a look that uses the kit's, and refuses anything that is not a length", () => {
    document.documentElement.style.setProperty('--page-gutter', '2rem');
    document.documentElement.style.setProperty('--svc-gutter', '2rem');
    rememberCardShapes('hulu', { card: 'poster', continueCard: 'poster' });
    expect(readCardShapes('hulu')?.gutter).toBeUndefined();
    localStorage.setItem('tsrust.streaming.cards.hulu', JSON.stringify({ card: 'poster', continueCard: 'poster', gutter: 'url(x)', hero: 'var(--a)' }));
    expect(readCardShapes('hulu')).toEqual({ card: 'poster', continueCard: 'poster' });
    localStorage.setItem('tsrust.streaming.cards.hulu', JSON.stringify({ card: 'square', continueCard: 'poster' }));
    expect(readCardShapes('hulu')).toBeNull();
  });
});
