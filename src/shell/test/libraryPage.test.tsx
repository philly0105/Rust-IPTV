/** The frame of Library's pages: one row of tools, whose search goes where the window has room for it. */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FilterChip } from '@/ui';

import { LibraryPage, type LibraryPageProps } from '../LibraryPage';
import { useShellStore } from '../store';

const before = window.matchMedia;
/** Answers `(max-width: Npx)` for a window this wide. */
function windowIs(px: number) {
  window.matchMedia = ((query: string) => {
    const most = /max-width: (\d+)px/.exec(query);
    return { matches: !!most && px <= Number(most[1]), media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false };
  }) as unknown as typeof window.matchMedia;
}

const search = { value: '', onChange: vi.fn(), placeholder: 'Find in favorites' };
const frame = (over: Partial<LibraryPageProps> = {}) => (
  <MemoryRouter>
    <main id="main" tabIndex={-1} style={{ overflowY: 'auto' }} data-testid="scroller">
      <LibraryPage title="Favorites" search={search} tools={<FilterChip pressed={false}>All</FilterChip>} end={<button type="button">Order</button>} {...over}>
        <div data-skip-target="">
          <button type="button" tabIndex={0}>
            First title
          </button>
        </div>
      </LibraryPage>
    </main>
  </MemoryRouter>
);

afterEach(() => {
  cleanup();
  window.matchMedia = before;
  useShellStore.setState({ header: null, headerOwner: null });
});

describe("a Library page's frame", () => {
  it('names the page once for a screen reader and in the bar, not again on the page', () => {
    render(frame());
    const h1 = screen.getByRole('heading', { level: 1, name: 'Favorites' });
    expect(h1.className).toContain('sr-only');
    expect(useShellStore.getState().header?.title).toBe('Favorites');
  });

  it('has its search in the row between the chips and the order; a narrow window folds it, a phone has it in the bar', () => {
    windowIs(1440);
    render(frame());
    const field = screen.getByRole('searchbox', { name: 'Find in favorites' });
    const after = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after(screen.getByRole('button', { name: 'All' }), field)).toBe(true);
    expect(after(field, screen.getByRole('button', { name: 'Order' }))).toBe(true);
    expect(useShellStore.getState().header?.search).toBeUndefined();
    cleanup();

    windowIs(390);
    render(frame());
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(useShellStore.getState().header?.search?.placeholder).toBe('Find in favorites');
  });

  it('Enter and Down in the search lead to the first thing on the page', () => {
    windowIs(1440);
    for (const key of ['Enter', 'ArrowDown']) {
      render(frame({ search: { ...search, value: 'dark' } }));
      const field = screen.getByRole('searchbox');
      act(() => field.focus());
      fireEvent.keyDown(field, { key });
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'First title' }));
      cleanup();
    }
  });

  it('shows its beginning again when it lists something else, and stays where it is otherwise', () => {
    const { rerender } = render(frame({ lists: 'all' }));
    const page = screen.getByTestId('scroller');
    page.scrollTop = 900;
    rerender(frame({ lists: 'all', end: null }));
    expect(page.scrollTop).toBe(900);
    rerender(frame({ lists: 'movies' }));
    expect(page.scrollTop).toBe(0);
  });

  it('has no row of tools with nothing to put in it', () => {
    render(frame({ search: undefined, tools: false, end: undefined }));
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});
