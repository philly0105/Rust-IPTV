import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, within } from '@testing-library/react';
import i18next from 'i18next';
import type { ReactNode } from 'react';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router';

import type { Channel, EpgProgram, Settings } from '@/api/types';
import { DEFAULT_SETTINGS } from '@/api/types';

import { resetStalkerPreviewSources } from '../lib/stalkerPreviewQueue';

/** Every English word, as the app has them: a page takes some from other features. */
const en = Object.fromEntries(
  Object.entries(import.meta.glob<Record<string, string>>('@/i18n/en/*.json', { eager: true, import: 'default' })).map(([path, words]) => [path.replace(/^.*\/|\.json$/g, ''), words]),
);

export const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  ns: Object.keys(en),
  defaultNS: 'live',
  resources: { en },
  interpolation: { escapeValue: false },
});

/** jsdom has no layout; give the virtualizer a ResizeObserver that reports nothing. */
export function installDomStubs(): void {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('min-width'),
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  // jsdom has no layout: report a desktop-sized box so virtualizers render a window of rows.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 800 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1200 });
  Element.prototype.scrollTo ??= function scrollTo() {};
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
}

/** jsdom scrolls nothing: puts `el` where a browser would have scrolled it, and says so as one does. */
export function scrollTo(el: HTMLElement, top: number): void {
  Object.defineProperty(el, 'scrollTop', { configurable: true, writable: true, value: top });
  act(() => void el.dispatchEvent(new Event('scroll')));
}

export function renderAt(path: string, routes: { path: string; element: ReactNode }[]) {
  // Portal backoff and answers are per source and outlive a render; each test starts clean.
  resetStalkerPreviewSources();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[path]}>
          {/* The shell's outlet: it scrolls the page, and a page's lists are drawn for what of it shows. */}
          <main id="main" data-shell-outlet="">
            <Routes>
              {routes.map((r) => (
                <Route key={r.path} path={r.path} element={r.element} />
              ))}
            </Routes>
          </main>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

/**
 * The guide grid's cell for the programme `title`: a button in the row that shows the title, named
 * after it. It looks in the grid only: the top of the page may name the same programme. The wait
 * polls the title text, not the role. A role query works out the accessible name of every button in
 * the grid, tens of ms in jsdom and far more on a busy machine, and findByRole repeats it on every
 * DOM change and every 50 ms: that held up the very render it waited for until the 1 s default ran
 * out. The role and name are checked once the title is there, within its row, so the check stays
 * cheap. The cell itself comes after the grid's timers, animation frames and, on a portal, its
 * spaced requests, which took up to 2 s with three test runs in parallel. The wait allows 4 s: under
 * the 5 s a test gets, so a missing cell fails with its own message rather than the test's timeout.
 */
export async function findCell(title: string): Promise<HTMLElement> {
  const grid = await screen.findByTestId('epg-grid', undefined, { timeout: 4000 });
  const text = await within(grid).findByText(title, undefined, { timeout: 4000 });
  const row = text.closest<HTMLElement>('[role="row"]');
  if (!row) throw new Error(`"${title}" is not in a guide row`);
  return within(row).getByRole('button', { name: new RegExp(`^${title},`) });
}

export function makeChannel(i: number, sourceId = 'src1'): Channel {
  return {
    ref: { sourceId, contentType: 'live', itemId: `c${i}` },
    name: `Channel ${i}`,
    number: i + 1,
    categoryId: 'g1',
    categoryName: 'News',
    isRadio: false,
    archive: i < 3 ? { enabled: true, durationHours: 48 } : undefined,
  };
}

export function program(title: string, startMs: number, endMs: number): EpgProgram {
  return { channelId: 'ch', title, start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() };
}

export const settings = (patch: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...patch });
