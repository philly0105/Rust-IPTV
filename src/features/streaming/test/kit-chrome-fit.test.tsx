/**
 * The chrome at the edges of the window: a desktop bar too narrow for its parts folds them in
 * steps (search, the page's control words, then the section links into one button), a short window
 * slides its bars away while the page is read, a finger gets 44 px targets in the bar, a look that
 * is still loading offers Exit (frame.test.tsx), and the player's seek bar takes the brand colour
 * inside a tab.
 */

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { MemoryRouter } from 'react-router';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { useShellStore } from '@/shell/store';

import { ServiceChrome, ServiceThemeProvider, type ChromeNavItem, type ChromeProps, type ServiceTheme } from '../kit';
import { applyFold, fitBar, type BarFold } from '../kit/chrome/fold';
import { SHORT_QUERY } from '../kit/chrome/ServiceChrome';
import { serviceBrand } from '../kit/loader/brands';
import { REFERENCE_LAYOUT, REFERENCE_MOTION } from '../services/_default/index';

const here = (p: string) => resolve(__dirname, p);
const chromeCss = readFileSync(here('../kit/chrome/chrome.css'), 'utf8');

/** The width the bar's contents need at each fold step, against a bar 600 px wide. */
const NEEDS: Record<BarFold, number> = { none: 760, search: 700, labels: 640, nav: 480 };
let barWidth = 600;
let short = false;

function foldOf(el: Element): BarFold {
  const bar = el.closest("[data-svc='top-bar']");
  const fold = bar?.getAttribute('data-fold');
  return fold === 'search' || fold === 'labels' || fold === 'nav' ? fold : 'none';
}

const restore: (() => void)[] = [];
beforeAll(() => {
  // jsdom lays nothing out: the bar's inner row reports the width its contents need at the fold on show.
  for (const [prop, read] of [
    ['scrollWidth', (el: Element) => (el.getAttribute('data-svc') === 'top-bar-inner' ? NEEDS[foldOf(el)] : 0)],
    ['clientWidth', (el: Element) => (el.getAttribute('data-svc') === 'top-bar-inner' ? barWidth : 0)],
  ] as const) {
    const before = Object.getOwnPropertyDescriptor(Element.prototype, prop);
    Object.defineProperty(Element.prototype, prop, {
      configurable: true,
      get(this: Element) {
        return read(this);
      },
    });
    restore.push(() => before && Object.defineProperty(Element.prototype, prop, before));
  }
  const media = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: query === SHORT_QUERY ? short : false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  restore.push(() => {
    window.matchMedia = media;
  });
});
afterAll(() => restore.forEach((r) => r()));

afterEach(() => {
  cleanup();
  barWidth = 600;
  short = false;
  useShellStore.setState({ header: null, headerOwner: null });
});

function look(): ServiceTheme {
  return { id: 'hulu', brand: serviceBrand('hulu'), layout: REFERENCE_LAYOUT, motion: REFERENCE_MOTION };
}

function nav(): ChromeNavItem[] {
  return (
    [
      ['home', 'Home', '/streaming/hulu'],
      ['series', 'Series', '/streaming/hulu/series'],
      ['movies', 'Movies', '/streaming/hulu/movies'],
      ['my-list', 'My List', '/streaming/hulu/my-list'],
    ] as const
  ).map(([id, label, to]) => ({ id, label, to, current: id === 'movies' }));
}

function props(over: Partial<ChromeProps> = {}): ChromeProps {
  return {
    service: 'hulu',
    nav: nav(),
    search: { value: '', onChange: () => {}, onSubmit: () => {}, label: 'Search Hulu', placeholder: 'Search', current: false, to: '/streaming/hulu/search' },
    exit: { label: 'Exit Hulu', onClick: () => {} },
    labels: { navigation: 'Hulu sections', back: 'Back', search: 'Search' },
    phone: false,
    children: <p>Page body</p>,
    ...over,
  };
}

function draw(p: ChromeProps = props()) {
  return render(
    <div data-streaming-frame="">
      <div data-streaming-tabs="">
        <button type="button">Hulu tab</button>
      </div>
      <MemoryRouter initialEntries={['/streaming/hulu/movies']}>
        <ServiceThemeProvider theme={look()}>
          <ServiceChrome {...p} />
        </ServiceThemeProvider>
      </MemoryRouter>
    </div>,
  );
}

const bar = () => document.querySelector<HTMLElement>("[data-svc='top-bar']")!;

describe('a narrow desktop bar', () => {
  it('folds only as far as it must, in order', () => {
    for (const [width, want] of [
      [800, 'none'],
      [720, 'search'],
      [660, 'labels'],
      [600, 'nav'],
    ] as const) {
      barWidth = width;
      draw();
      expect(bar().getAttribute('data-fold') ?? 'none', `${width} px`).toBe(want);
      cleanup();
    }
  });

  it('keeps one navigation on show: the links, or the button that lists them', () => {
    barWidth = 800;
    draw();
    const links = document.querySelector<HTMLElement>("[data-svc='nav']")!;
    const folded = document.querySelector<HTMLElement>("[data-svc='nav-fold']")!;
    expect([links.hidden, folded.hidden]).toEqual([false, true]);
    // The same bar narrowed: measured again, the links fold into the button.
    barWidth = 600;
    expect(fitBar(bar())).toBe('nav');
    expect([links.hidden, folded.hidden]).toEqual([true, false]);
    applyFold(bar(), 'none');
    expect([links.hidden, folded.hidden, bar().hasAttribute('data-fold')]).toEqual([false, true, false]);
  });

  it('names the section on show on the folded button, and lists every section as a link', () => {
    draw();
    const folded = screen.getByRole('navigation', { name: 'Hulu sections' });
    expect(folded.getAttribute('data-svc')).toBe('nav-fold');
    const button = within(folded).getByRole('button', { name: 'Movies' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const list = document.getElementById(button.getAttribute('aria-controls')!)!;
    const links = within(list).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Home', 'Series', 'Movies', 'My List']);
    expect(links.map((l) => l.getAttribute('href'))).toEqual(nav().map((n) => n.to));
    expect(within(list).getByRole('link', { name: 'Movies' }).getAttribute('aria-current')).toBe('page');
    fireEvent.click(within(list).getByRole('link', { name: 'Series' }));
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes on Escape without letting the key leave the tab, and on a press outside', () => {
    draw();
    const leave = vi.fn();
    window.addEventListener('keydown', leave);
    try {
      const button = screen.getByRole('button', { name: 'Movies' });
      fireEvent.click(button);
      fireEvent.keyDown(within(document.getElementById(button.getAttribute('aria-controls')!)!).getByRole('link', { name: 'Home' }), { key: 'Escape' });
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(leave).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(button);
      fireEvent.click(button);
      fireEvent.pointerDown(screen.getByText('Page body'));
      expect(button.getAttribute('aria-expanded')).toBe('false');
    } finally {
      window.removeEventListener('keydown', leave);
    }
  });

  it('gives the end group its smallest width instead of letting it run over the links', () => {
    expect(chromeCss).toMatch(/grid-template-columns: max-content minmax\(0, max-content\) minmax\(min-content, 1fr\);/);
    expect(chromeCss).toMatch(/grid-template-columns: minmax\(max-content, 1fr\) minmax\(0, max-content\) minmax\(min-content, 1fr\);/);
    expect(chromeCss).not.toMatch(/minmax\(0, max-content\) minmax\(0, 1fr\)/);
    // The search never shrinks below its icon.
    expect(chromeCss).toMatch(/:where\(\[data-svc='search'\]\) \{[^}]*min-width: calc\(36rem \/ 15\);/);
  });

  it('drops visible words only from controls named by aria-label', () => {
    expect(chromeCss).toContain(":is([data-fold='labels'], [data-fold='nav']) [data-svc='top-bar-actions'] :is(button, a)[aria-label] span:not(:has(svg)):not([aria-hidden]):not(.sr-only)");
  });

  it('leaves a phone bar alone: it has no section links to fold', () => {
    barWidth = 100;
    draw(props({ phone: true }));
    expect(bar().hasAttribute('data-fold')).toBe(false);
    expect(document.querySelector("[data-svc='nav-fold']")).toBeNull();
  });
});

describe('a short window', () => {
  function scroller() {
    const el = screen.getByTestId('scroller');
    Object.defineProperty(el, 'scrollHeight', { value: 3000 });
    Object.defineProperty(el, 'clientHeight', { value: 150 });
    return el;
  }
  const scrollTo = (el: HTMLElement, top: number) => {
    el.scrollTop = top;
    act(() => void el.dispatchEvent(new Event('scroll')));
  };
  const chrome = () => document.querySelector("[data-svc='chrome']")!;

  it('slides the bars away while the page is read, and back on the way up and at the top', () => {
    short = true;
    draw(props({ phone: true, children: <div data-testid="scroller" /> }));
    const el = scroller();
    expect(chrome().hasAttribute('data-short')).toBe(true);
    expect(chrome().hasAttribute('data-bars-away')).toBe(false);
    scrollTo(el, 300);
    expect(chrome().hasAttribute('data-bars-away')).toBe(true);
    // A jitter of a few pixels changes nothing.
    scrollTo(el, 297);
    expect(chrome().hasAttribute('data-bars-away')).toBe(true);
    scrollTo(el, 200);
    expect(chrome().hasAttribute('data-bars-away')).toBe(false);
    scrollTo(el, 600);
    expect(chrome().hasAttribute('data-bars-away')).toBe(true);
    scrollTo(el, 0);
    expect(chrome().hasAttribute('data-bars-away')).toBe(false);
  });

  it('marks the frame around the tab strip while the bars are away, and only then', () => {
    short = true;
    const { unmount } = draw(props({ children: <div data-testid="scroller" /> }));
    const frame = document.querySelector('[data-streaming-frame]')!;
    const el = scroller();
    expect(frame.hasAttribute('data-bars-away')).toBe(false);
    scrollTo(el, 300);
    expect(frame.hasAttribute('data-bars-away')).toBe(true);
    scrollTo(el, 0);
    expect(frame.hasAttribute('data-bars-away')).toBe(false);
    unmount();
  });

  it('brings the bars back when focus moves into them', () => {
    short = true;
    draw(props({ children: <div data-testid="scroller" /> }));
    scrollTo(scroller(), 400);
    expect(chrome().hasAttribute('data-bars-away')).toBe(true);
    act(() => screen.getByRole('button', { name: 'Hulu tab' }).focus());
    expect(chrome().hasAttribute('data-bars-away')).toBe(false);
  });

  it('keeps the bars in a window of ordinary height', () => {
    draw(props({ children: <div data-testid="scroller" /> }));
    scrollTo(scroller(), 400);
    expect(chrome().hasAttribute('data-short')).toBe(false);
    expect(chrome().hasAttribute('data-bars-away')).toBe(false);
  });

  it('gives the page the room the bars leave, and the phone bottom bar a slimmer height', () => {
    short = true;
    draw(props({ phone: true, children: <div data-testid="scroller" /> }));
    expect((chrome() as HTMLElement).style.getPropertyValue('--svc-bottom-bar-height')).toBe('calc(44rem / 15 + env(safe-area-inset-bottom, 0px))');
    for (const rule of [
      "[data-streaming-frame][data-bars-away] > [data-streaming-tabs]",
      "[data-svc='chrome'][data-bars-away] > [data-svc='top-bar-slot']",
      "[data-svc='chrome'][data-bars-away] > [data-svc='bottom-bar-slot']",
    ]) {
      expect(chromeCss).toContain(rule);
    }
  });
});

describe('styles of the containers around a whole page', () => {
  // With a :has() on one of these, every node added anywhere in the page restyled all of it: 19 of
  // 100 frames over 33 ms on the first scroll down a service's Home. Put the state on the element.
  it('never read their contents with :has()', () => {
    const root = here('..');
    const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.css'));
    expect(files.length).toBeGreaterThan(10);
    const wide = /(?:\[data-streaming-frame\]|\[data-svc='(?:chrome|page)'\])(?:\[[^\]]*\])*:has\(/;
    const found = files.filter((f) => wide.test(readFileSync(resolve(root, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')));
    expect(found).toEqual([]);
  });
});

describe('touch targets in the bar', () => {
  it('gives Back, the folded links and the page controls the 44 px floor Exit has', () => {
    const coarse = chromeCss.slice(chromeCss.indexOf('@media (pointer: coarse)'));
    const block = coarse.slice(0, coarse.indexOf('\n}\n'));
    for (const part of ["[data-svc='brand-link']", "[data-svc='back']", "[data-svc='nav-fold-button']", "[data-svc='top-bar-actions'] :is(button, a)", "[data-svc='exit']"]) {
      expect(block, part).toContain(part);
    }
    expect(block).toMatch(/min-height: calc\(44rem \/ 15\)/);
    expect(block).toMatch(/min-width: calc\(44rem \/ 15\)/);
  });
});

describe("the player's seek bar inside a tab", () => {
  it('points the seek bar, and only it, at the brand fill while a service owns the window', () => {
    expect(chromeCss).toMatch(/:where\(:root\[data-service\] \.group\\\/seek\[role='slider'\]\) \{\s*--color-accent-mark: var\(--color-accent-solid\);\s*\}/);
  });

  it("matches the player's markup: the slider is the seek group, its fill and thumb read the token or the brand fill itself", () => {
    // The strip's bar reads the re-pointed token; the full window's line is drawn in the brand fill.
    for (const [file, fill] of [
      ['SeekBar.tsx', 'bg-accent-mark'],
      ['cinema/ScrubRow.tsx', 'bg-accent-solid'],
    ] as const) {
      const seek = readFileSync(here(`../../player/components/${file}`), 'utf8');
      // `props` is useScrub's, which gives the element its slider role.
      expect(seek, file).toMatch(/\{\.\.\.props\}[\s\S]{0,700}?['"]group\/seek relative/);
      expect(seek, file).toContain(`className="absolute inset-y-0 left-0 ${fill}"`);
      expect(seek.slice(seek.indexOf('data-testid="seek-thumb"')).slice(0, 420), file).toContain(fill);
    }
    expect(readFileSync(here('../../player/components/SeekBar.tsx'), 'utf8')).toMatch(/role: 'slider'/);
  });

  it('is the token the Continue cards use for their progress', () => {
    const content = readFileSync(here('../kit/content/content.css'), 'utf8');
    expect(content).toMatch(/\[data-svc='card-progress-fill'\]\) \{[^}]*background: var\(--color-accent-solid\);/);
    const guide = readFileSync(here('../kit/THEMING.md'), 'utf8');
    expect(guide).not.toMatch(/accent-mark`[^\n]*seek bar/);
    expect(guide).toMatch(/accent-solid`[^\n]*seek bar/);
  });
});
