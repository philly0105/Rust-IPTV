/**
 * The service chrome: landmarks and current marks, Back, title and actions from the shell header,
 * the search field (typing, Enter, Escape), the exit control, the overlay bar filling on scroll,
 * the phone layout with its bottom bar, look overrides receiving the same props, the states, and
 * right-to-left readiness of the structural CSS.
 */

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SERVICE_NAMES, type ServiceId } from '@/api/types';
import { useShellStore } from '@/shell/store';

import {
  EmptyPanel,
  ErrorPanel,
  PageSkeleton,
  ServiceChrome,
  ServiceThemeProvider,
  useChromeScroll,
  type BottomBarProps,
  type ChromeNavItem,
  type ChromeProps,
  type ServiceTheme,
  type TopBarProps,
} from '../kit';
import { serviceBrand } from '../kit/loader/brands';
import { REFERENCE_LAYOUT, REFERENCE_MOTION } from '../services/_default/index';

afterEach(() => {
  cleanup();
  useShellStore.setState({ header: null, headerOwner: null });
});

function theme(over: Partial<ServiceTheme> = {}, id: ServiceId = 'netflix'): ServiceTheme {
  return { id, brand: serviceBrand(id), layout: REFERENCE_LAYOUT, motion: REFERENCE_MOTION, ...over };
}

function nav(current: ChromeNavItem['id'] | null): ChromeNavItem[] {
  return (
    [
      ['home', 'Home', '/streaming/netflix'],
      ['series', 'Series', '/streaming/netflix/series'],
      ['movies', 'Movies', '/streaming/netflix/movies'],
      ['my-list', 'My List', '/streaming/netflix/my-list'],
    ] as const
  ).map(([id, label, to]) => ({ id, label, to, current: id === current }));
}

function props(over: Partial<ChromeProps> = {}): ChromeProps & { spies: { change: ReturnType<typeof vi.fn>; submit: ReturnType<typeof vi.fn>; exit: ReturnType<typeof vi.fn> } } {
  const spies = { change: vi.fn(), submit: vi.fn(), exit: vi.fn() };
  return {
    service: 'netflix',
    nav: nav('series'),
    search: {
      value: '',
      onChange: spies.change,
      onSubmit: spies.submit,
      label: 'Search Netflix',
      placeholder: 'Titles, people, genres',
      current: false,
      to: '/streaming/netflix/search',
    },
    exit: { label: 'Exit Netflix', onClick: spies.exit },
    labels: { navigation: 'Netflix sections', back: 'Back', search: 'Search' },
    phone: false,
    children: <p>Page body</p>,
    ...over,
    spies,
  };
}

function draw(p: ChromeProps, look: ServiceTheme = theme(), wrap?: (n: ReactNode) => ReactNode) {
  const tree = (
    <MemoryRouter initialEntries={['/streaming/netflix/series']}>
      <ServiceThemeProvider theme={look}>
        <ServiceChrome {...p} />
      </ServiceThemeProvider>
    </MemoryRouter>
  );
  return render(<>{wrap ? wrap(tree) : tree}</>);
}

describe('top bar', () => {
  it('names its navigation, marks the current section and links the wordmark to Home', () => {
    draw(props());
    const navEl = screen.getByRole('navigation', { name: 'Netflix sections' });
    const links = within(navEl).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Home', 'Series', 'Movies', 'My List']);
    const series = within(navEl).getByRole('link', { name: 'Series' });
    expect(series.getAttribute('aria-current')).toBe('page');
    expect(series.hasAttribute('data-current')).toBe(true);
    expect(within(navEl).getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBeNull();
    const brand = screen.getByRole('link', { name: SERVICE_NAMES.netflix });
    expect(brand.getAttribute('href')).toBe('/streaming/netflix');
    expect(screen.getByText('Page body')).toBeTruthy();
  });

  it('carries a styling hook on every part', () => {
    const { container } = draw(props());
    for (const part of ['chrome', 'top-bar-slot', 'top-bar', 'top-bar-inner', 'brand-link', 'nav', 'nav-link', 'search', 'search-input', 'exit', 'page']) {
      expect(container.querySelector(`[data-svc='${part}']`), part).not.toBeNull();
    }
    expect(container.querySelector("[data-svc='top-bar']")?.getAttribute('data-variant')).toBe('overlay');
    expect(container.querySelector("[data-svc='top-bar']")?.getAttribute('data-nav-align')).toBe('start');
  });

  it('types, submits on Enter, and clears on Escape without letting it reach the frame', () => {
    const p = props();
    p.search = { ...p.search, value: 'harbour' };
    draw(p);
    const field = screen.getByRole('searchbox', { name: 'Search Netflix' });
    expect(field.hasAttribute('data-page-search')).toBe(true);
    expect(screen.getByRole('search')).toBeTruthy();
    fireEvent.change(field, { target: { value: 'harbours' } });
    expect(p.spies.change).toHaveBeenCalledWith('harbours');
    fireEvent.submit(field.closest('form')!);
    expect(p.spies.submit).toHaveBeenCalledWith('harbour');

    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    fireEvent.keyDown(field, { key: 'Escape' });
    document.removeEventListener('keydown', outer);
    expect(p.spies.change).toHaveBeenLastCalledWith('');
    expect(outer).not.toHaveBeenCalled();
  });

  it('lets Escape through when the field is empty', () => {
    draw(props());
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    document.removeEventListener('keydown', outer);
    expect(outer).toHaveBeenCalledTimes(1);
  });

  it('exits through its labelled control', () => {
    const p = props();
    draw(p);
    fireEvent.click(screen.getByRole('button', { name: 'Exit Netflix' }));
    expect(p.spies.exit).toHaveBeenCalledTimes(1);
  });

  it('shows Back, the title and the actions the page set in the shell header', () => {
    const back = vi.fn();
    const p = props({ nav: nav(null) });
    draw(p);
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    act(() =>
      useShellStore.setState({
        header: { title: 'The Long Quiet Harbour', back: { onClick: back }, actions: <button type="button">Share</button> },
        headerOwner: 'page',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(screen.getByText('The Long Quiet Harbour').getAttribute('data-svc')).toBe('page-title');
    expect(screen.getByRole('button', { name: 'Share' }).closest("[data-svc='top-bar-actions']")).not.toBeNull();
  });

  it("uses the header's own Back label when it has one", () => {
    draw(props());
    act(() => useShellStore.setState({ header: { title: 'Seen it all', back: { onClick: () => {}, label: 'Back to Netflix' } } }));
    expect(screen.getByRole('button', { name: /Back to Netflix/ })).toBeTruthy();
  });

  it('leaves the title out while a section link already says where the user is', () => {
    draw(props());
    act(() => useShellStore.setState({ header: { title: 'Series' } }));
    expect(document.querySelector("[data-svc='page-title']")).toBeNull();
  });

  it('turns solid once the page area scrolls, from any vertical scroller inside it', () => {
    function Scroller() {
      const { scrolled } = useChromeScroll();
      return <div data-testid="scroller" data-page-scrolled={scrolled ? '' : undefined} />;
    }
    const { container } = draw(props({ children: <Scroller /> }));
    const bar = container.querySelector("[data-svc='top-bar']")!;
    const scroller = screen.getByTestId('scroller');
    Object.defineProperty(scroller, 'scrollHeight', { value: 2000 });
    Object.defineProperty(scroller, 'clientHeight', { value: 600 });
    expect(bar.hasAttribute('data-scrolled')).toBe(false);

    scroller.scrollTop = 300;
    act(() => void scroller.dispatchEvent(new Event('scroll')));
    expect(bar.hasAttribute('data-scrolled')).toBe(true);
    expect(scroller.hasAttribute('data-page-scrolled')).toBe(true);

    scroller.scrollTop = 0;
    act(() => void scroller.dispatchEvent(new Event('scroll')));
    expect(bar.hasAttribute('data-scrolled')).toBe(false);
  });

  it('ignores a row scrolling sideways', () => {
    const { container } = draw(props({ children: <div data-testid="row" /> }));
    const row = screen.getByTestId('row');
    Object.defineProperty(row, 'scrollHeight', { value: 300 });
    Object.defineProperty(row, 'clientHeight', { value: 300 });
    row.scrollTop = 0;
    act(() => void row.dispatchEvent(new Event('scroll')));
    expect(container.querySelector("[data-svc='top-bar']")!.hasAttribute('data-scrolled')).toBe(false);
  });

  it('follows the layout: a solid bar, links centred', () => {
    const { container } = draw(props(), theme({ layout: { ...REFERENCE_LAYOUT, topBar: 'solid', navAlign: 'center' } }));
    expect(container.querySelector("[data-svc='chrome']")?.getAttribute('data-top-bar')).toBe('solid');
    expect(container.querySelector("[data-svc='top-bar']")?.getAttribute('data-variant')).toBe('solid');
    expect(container.querySelector("[data-svc='top-bar']")?.getAttribute('data-nav-align')).toBe('center');
  });
});

describe('phone', () => {
  it('moves the section links to a bottom bar with Search, and keeps the top bar to the wordmark and exit', () => {
    const { container } = draw(props({ phone: true }));
    const top = container.querySelector("[data-svc='top-bar']")!;
    expect(top.hasAttribute('data-phone')).toBe(true);
    expect(within(top as HTMLElement).queryByRole('navigation')).toBeNull();
    expect(within(top as HTMLElement).queryByRole('searchbox')).toBeNull();

    const bottom = screen.getByRole('navigation', { name: 'Netflix sections' });
    expect(bottom.getAttribute('data-svc')).toBe('bottom-bar');
    expect(bottom.hasAttribute('data-toast-avoid')).toBe(true);
    const items = within(bottom).getAllByRole('link');
    // The short word fits the narrow cell and names the link; the full label describes it.
    expect(items.map((l) => l.textContent)).toEqual(['Home', 'Series', 'Movies', 'My List', 'Search']);
    expect(within(bottom).getByRole('link', { name: 'Series' }).getAttribute('aria-current')).toBe('page');
    const search = within(bottom).getByRole('link', { name: 'Search', description: 'Search Netflix' });
    expect(search.getAttribute('href')).toBe('/streaming/netflix/search');
    expect(search.hasAttribute('aria-label')).toBe(false);
    const style = (container.querySelector("[data-svc='chrome']") as HTMLElement).style;
    expect(style.getPropertyValue('--svc-bottom-bar-height')).toContain('56rem / 15');
  });

  it('names the Search item only by its word when the long label says the same', () => {
    draw(props({ phone: true, search: { ...props().search, label: 'Search' } }));
    const link = within(screen.getByRole('navigation', { name: 'Netflix sections' })).getByRole('link', { name: 'Search' });
    expect(link.hasAttribute('aria-label')).toBe(false);
    expect(link.hasAttribute('aria-describedby')).toBe(false);
    expect(link.textContent).toBe('Search');
  });

  it('names the Search item by the word on show even when the long label does not start with it', () => {
    // A language whose short word is not the first word of "Search Netflix": a voice-control user
    // says the word they see, so that word must be the name.
    draw(props({ phone: true, labels: { navigation: 'Netflix sections', back: 'Back', search: 'Find' } }));
    const bottom = screen.getByRole('navigation', { name: 'Netflix sections' });
    const link = within(bottom).getByRole('link', { name: 'Find', description: 'Search Netflix' });
    expect(link.textContent).toBe('Find');
    expect(within(bottom).queryByRole('link', { name: 'Search Netflix' })).toBeNull();
  });

  it('hands a bottom bar override the short Search word', () => {
    const bottom = vi.fn((p: BottomBarProps) => <div data-testid="custom-bottom">{p.labels.search}</div>);
    draw(props({ phone: true, labels: { navigation: 'Netflix sections', back: 'Back', search: 'Find' } }), theme({ components: { BottomBar: bottom } }));
    expect(bottom.mock.calls.at(-1)![0].labels).toEqual({ navigation: 'Netflix sections', search: 'Find' });
    expect(screen.getByTestId('custom-bottom').textContent).toBe('Find');
  });

  it('shows the field on the search page', () => {
    draw(props({ phone: true, nav: nav(null), search: { ...props().search, current: true } }));
    expect(screen.getByRole('searchbox', { name: 'Search Netflix' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Search', description: 'Search Netflix' }).getAttribute('aria-current')).toBe('page');
  });

  it('gives the search page Back and then the field, side by side, in every look', () => {
    const { container } = draw(props({ phone: true, nav: nav(null), search: { ...props().search, current: true } }));
    act(() => useShellStore.setState({ header: { title: 'Search', back: { onClick: () => {} } } }));
    const top = container.querySelector<HTMLElement>("[data-svc='top-bar']")!;
    expect(top.hasAttribute('data-searching')).toBe(true);
    expect(within(top).getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(within(top).getByRole('searchbox', { name: 'Search Netflix' })).toBeTruthy();
    // The layout itself is CSS: Back's column fits Back, the field takes the rest, and the title
    // that would only repeat the field gives up its room. A title page keeps room for Back too.
    const css = readFileSync(resolve(__dirname, '../kit/chrome/chrome.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(/\[data-phone\]\[data-has-back\]\[data-searching\] \[data-svc='top-bar-inner'\]\) \{\s*grid-template-columns: auto minmax\(0, 1fr\);/);
    expect(css).toMatch(/\[data-phone\]\[data-searching\] \[data-svc='page-title'\]\) \{\s*display: none;/);
    expect(css).toMatch(/\[data-phone\]\[data-has-back\] \[data-svc='top-bar-inner'\]\) \{\s*grid-template-columns: minmax\(calc\(40rem \/ 15\), 1fr\) auto;/);
  });

  it('marks no search on a phone page that does not show the field', () => {
    const { container } = draw(props({ phone: true }));
    expect(container.querySelector("[data-svc='top-bar']")!.hasAttribute('data-searching')).toBe(false);
    cleanup();
    const desk = draw(props({ search: { ...props().search, current: true } }));
    expect(desk.container.querySelector("[data-svc='top-bar']")!.hasAttribute('data-searching')).toBe(false);
  });

  it('puts Back and the title in place of the wordmark on a title page', () => {
    draw(props({ phone: true, nav: nav(null) }));
    act(() => useShellStore.setState({ header: { title: 'The Long Quiet Harbour', back: { onClick: () => {} } } }));
    expect(screen.queryByRole('link', { name: SERVICE_NAMES.netflix })).toBeNull();
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(screen.getByText('The Long Quiet Harbour')).toBeTruthy();
  });
});

describe('overrides', () => {
  it('hands a look override exactly the props of the kit bar it replaces', () => {
    const top = vi.fn((p: TopBarProps) => <div data-testid="custom-top">{p.nav.length}</div>);
    const bottom = vi.fn((p: BottomBarProps) => <div data-testid="custom-bottom">{p.nav.length}</div>);
    const look = theme({ components: { TopBar: top, BottomBar: bottom } });
    draw(props({ phone: true }), look);
    expect(screen.getByTestId('custom-top')).toBeTruthy();
    expect(screen.getByTestId('custom-bottom')).toBeTruthy();
    const topProps = top.mock.calls.at(-1)![0];
    expect(Object.keys(topProps).sort()).toEqual(['exit', 'labels', 'nav', 'navAlign', 'overlay', 'page', 'phone', 'scrolled', 'search', 'service'].sort());
    expect(topProps).toMatchObject({ service: 'netflix', phone: true, overlay: true, scrolled: false, page: null, navAlign: 'start' });
    expect(Object.keys(bottom.mock.calls.at(-1)![0]).sort()).toEqual(['labels', 'nav', 'search', 'service']);
  });
});

describe('states', () => {
  it('draws the empty panel with its words and its way out', () => {
    const go = vi.fn();
    render(<EmptyPanel title="Nothing in this language" description="Try another." action={{ label: 'Every language', onClick: go }} />);
    expect(screen.getByRole('heading', { name: 'Nothing in this language' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Every language' }));
    expect(go).toHaveBeenCalled();
  });

  it('announces the error panel and offers Retry', () => {
    const retry = vi.fn();
    render(<ErrorPanel title="The titles did not load" retry={{ label: 'Try again', onClick: retry }} />);
    expect(screen.getByRole('alert').textContent).toContain('The titles did not load');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });

  it('hooks every panel button as an action, primary first, with its classes as before', () => {
    const { container } = render(
      <>
        <EmptyPanel title="Nothing here" action={{ label: 'Every language', onClick: () => {} }} secondaryAction={{ label: 'Leave', onClick: () => {} }} />
        <ErrorPanel title="Failed" retry={{ label: 'Try again', onClick: () => {} }} action={{ label: 'Exit', onClick: () => {} }} />
      </>,
    );
    const actions = [...container.querySelectorAll("[data-svc='panel-actions'] > *")];
    expect(actions.map((b) => [b.textContent, b.getAttribute('data-svc'), b.getAttribute('data-variant')])).toEqual([
      ['Every language', 'action', 'primary'],
      ['Leave', 'action', 'secondary'],
      ['Try again', 'action', 'primary'],
      ['Exit', 'action', 'secondary'],
    ]);
    // Still the kit's own buttons: a look keeps any rule it had for them by class.
    for (const button of actions) expect(button.tagName).toBe('BUTTON');
    expect(actions[0]!.className).not.toBe('');
  });

  it('leaves a filling skeleton block to the content parts, whichever stylesheet loads last', () => {
    const css = readFileSync(resolve(__dirname, '../kit/states/states.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    // Every rule here that positions a skeleton block must leave data-shape="fill" out.
    for (const rule of css.matchAll(/([^{}]*skeleton-block[^{}]*)\{([^}]*)\}/g)) {
      if (/(^|[\s;])position\s*:/.test(rule[2]!) && !rule[1]!.includes('::after')) expect(rule[1], rule[1]).toContain(":not([data-shape='fill'])");
    }
  });

  it('labels the skeleton as busy only when given a label', () => {
    const { container, rerender } = render(<PageSkeleton />);
    expect(container.querySelector("[data-svc='page-skeleton']")?.getAttribute('aria-hidden')).toBe('true');
    rerender(<PageSkeleton variant="grid" label="Loading" />);
    expect(screen.getByRole('status', { name: 'Loading' }).getAttribute('data-variant')).toBe('grid');
  });
});

describe('right to left', () => {
  it('renders under dir="rtl" with the Back arrow mirrored', () => {
    draw(props({ nav: nav(null) }), theme(), (n) => <div dir="rtl">{n}</div>);
    act(() => useShellStore.setState({ header: { title: 'عنوان', back: { onClick: () => {} } } }));
    const icon = document.querySelector("[data-svc='back-icon']");
    expect(icon?.getAttribute('class')).toContain('rtl:rotate-180');
    expect(screen.getByText('عنوان').getAttribute('dir')).toBe('auto');
  });

  it('uses only logical directions in the structural CSS', () => {
    for (const file of ['../kit/chrome/chrome.css', '../kit/states/states.css']) {
      const css = readFileSync(resolve(__dirname, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      const physical = css.match(/(^|[\s;{])(left|right|margin-left|margin-right|padding-left|padding-right|border-left|border-right|text-align:\s*(left|right))\s*:/gm);
      expect(physical, file).toBeNull();
    }
  });
});
