/** Live TV as its tests open it: at its own addresses, on the app's query client, in the shell's scrolling outlet. */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from 'react-router';

import { queryClient } from '@/api/query';
import { forgetShellScrollForTests, useOutletScrollMemory } from '@/shell/scrollMemory';

import { LivePage } from '../components/LivePage';
import { resetStalkerPreviewSources } from '../lib/stalkerPreviewQueue';
import { resetChannelGridMemory } from '../page/ChannelGrid';
import { i18n } from './harness';

let at = '';
let navigate: NavigateFunction;
function Address() {
  const { pathname, search } = useLocation();
  at = pathname + search;
  navigate = useNavigate();
  return null;
}
/** The address the page is at now. */
export const address = (): string => at;
export const goTo = (to: string | -1, options?: Parameters<NavigateFunction>[1]): void =>
  act(() => void (to === -1 ? navigate(-1) : navigate(to, options)));

/**
 * As a browser has it: tall enough for any list, and telling of every move. jsdom has no heights, and
 * says nothing when a script scrolls.
 */
function scrolls(el: HTMLElement): void {
  let top = 0;
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 10_000_000 });
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => top,
    set(to: number) {
      if (to === top) return;
      top = to;
      requestAnimationFrame(() => el.dispatchEvent(new Event('scroll')));
    },
  });
}

/** The shell's outlet, which finds each address where it was left. */
function Outlet({ children }: { children: ReactNode }) {
  const main = useRef<HTMLElement>(null);
  useLayoutEffect(() => scrolls(main.current!), []);
  useOutletScrollMemory();
  return (
    <main id="main" data-shell-outlet="" ref={main}>
      {children}
    </main>
  );
}

export function openLive(path = '/s/src1/live') {
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[path]}>
          <Address />
          <Outlet>
            <Routes>
              <Route path="/s/:sourceId/live/:categoryId?" element={<LivePage />} />
              <Route path="/s/:sourceId/radio" element={<LivePage mode="radio" />} />
              <Route path="*" element={<p>Another page</p>} />
            </Routes>
          </Outlet>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

/** Between tests: nothing cached, and no list remembers its cursor. */
export function forgetLive(): void {
  localStorage.clear();
  resetChannelGridMemory();
  forgetShellScrollForTests();
  resetStalkerPreviewSources();
  queryClient.clear();
  queryClient.setDefaultOptions({ queries: { retry: false, gcTime: 0 } });
}

/** Scrolls the page to `top`, and waits for what then shows. */
export async function scrollPage(top: number): Promise<void> {
  document.querySelector<HTMLElement>('[data-shell-outlet]')!.scrollTop = top;
  await act(() => new Promise((done) => requestAnimationFrame(() => done())));
}

/** What an element says to a screen reader, without what is only drawn. */
export function said(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  for (const drawn of copy.querySelectorAll('[aria-hidden="true"]')) drawn.remove();
  return copy.textContent;
}

export const field = () => screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search channels' });
export const chips = () => screen.getByTestId('live-chips');
/** The chip of the group, view or list that is open. */
export const openChip = () => [...chips().querySelectorAll('[aria-current="page"]')].map(said)[0];
/** The button of the channel at place `i` of the page's first list. */
export const channelAt = (i: number, list = screen.getAllByTestId('channel-list')[0]!) => list.querySelector<HTMLButtonElement>(`button[data-row-index="${i}"]`);
