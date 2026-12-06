/**
 * The category lists' rows follow the UI scale and density. Their h-11 links are rem-sized: with
 * the slots fixed at 100 % sizes, the links overlapped the next row from about 105 % up, and the
 * hidden categories' checkbox rows kept their 100 % height at every scale. A scale change while a
 * list is open moves the rows too, so each row still starts where the one above it ends.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Category } from '@/api/types';
import { scaleRowPx, setUiScaleState } from '@/ui/scale';

import { CategoryIndex, type CategoryEntry } from '../components/CategoryIndex';
import { CategoryPickerDialog } from '../components/CategoryPickerDialog';
import { HiddenCategoriesDialog } from '../components/HiddenCategoriesDialog';
import { installDomStubs, renderAt } from './harness';

const cat = (i: number): Category =>
  ({ id: `c${i}`, sourceId: 'src1', contentType: 'movie', name: `Movies | Genre ${i}`, hidden: false, itemCount: 3, position: i }) as Category;

// The hidden categories dialog reads the source's categories; nothing else here calls the core.
vi.mock('@/api/transport', async (importOriginal) => {
  const answer = async (cmd: string) => (cmd === 'catalog.categories' ? [cat(1), cat(2), cat(3)] : undefined);
  return { ...(await importOriginal<typeof import('@/api/transport')>()), rpc: answer, rpcRaw: answer };
});

/** Every rendered row has the slot height `h`, and row i starts at i * h. */
function expectRows(rows: HTMLElement[], h: number) {
  expect(rows.length).toBeGreaterThan(1);
  rows.forEach((row, i) => {
    expect(row.style.height, `row ${i} height`).toBe(`${h}px`);
    expect(row.style.top, `row ${i} top`).toBe(`${i * h}px`);
  });
}

beforeAll(installDomStubs);
afterEach(() => {
  cleanup();
  setUiScaleState(1, 'comfortable');
});

describe('category picker rows', () => {
  const rows = () => screen.getAllByRole('listitem');

  it('follow the UI scale and density, also when it changes while the picker is open', () => {
    setUiScaleState(1.25, 'comfortable');
    render(
      <MemoryRouter>
        <CategoryPickerDialog
          open
          onClose={() => undefined}
          kind="movie"
          categories={[cat(1), cat(2), cat(3)]}
          currentId="c1"
          hrefFor={(id) => `/s/src1/movies/c/${id}`}
          state={null}
          locked={() => false}
        />
      </MemoryRouter>,
    );
    const large = scaleRowPx(44, 44, 1.25, 'comfortable');
    expect(large).toBeGreaterThan(44);
    expectRows(rows(), large);
    // All movies and the three categories.
    expect(screen.getByRole('list', { name: 'Categories' }).style.height).toBe(`${4 * large}px`);

    act(() => setUiScaleState(1, 'compact'));
    const compact = scaleRowPx(44, 44, 1, 'compact');
    expect(compact).toBeLessThan(44);
    expectRows(rows(), compact);
  });
});

describe('category index rows', () => {
  const entries: CategoryEntry[] = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, name: `Genre ${i}`, count: 2 }));

  function Index() {
    const scrollRef = useRef<HTMLDivElement>(null);
    return (
      <div ref={scrollRef}>
        <CategoryIndex entries={entries} hrefFor={(id) => `/c/${id}`} scrollRef={scrollRef} label="Categories" />
      </div>
    );
  }

  /** The row boxes: each holds its columns' list items. */
  const rows = () => [...new Set(screen.getAllByRole('listitem').map((item) => item.parentElement!))];

  it('follow the UI scale and density, also when it changes while the index is open', () => {
    setUiScaleState(1.25, 'comfortable');
    render(
      <MemoryRouter>
        <Index />
      </MemoryRouter>,
    );
    const large = scaleRowPx(48, 46, 1.25, 'comfortable');
    expect(large).toBeGreaterThan(48);
    expectRows(rows(), large);

    act(() => setUiScaleState(1, 'compact'));
    const compact = scaleRowPx(48, 46, 1, 'compact');
    expect(compact).toBeLessThan(48);
    expectRows(rows(), compact);
  });
});

describe('hidden categories rows', () => {
  it('follow the UI scale and density, also when it changes while the dialog is open', async () => {
    setUiScaleState(1.25, 'comfortable');
    renderAt('/', [{ path: '/', element: <HiddenCategoriesDialog open onClose={() => undefined} sourceId="src1" contentType="movie" /> }]);
    await screen.findByText('Movies | Genre 3');
    const rows = () => [1, 2, 3].map((i) => screen.getByText(`Movies | Genre ${i}`).closest('label')!);
    // 44 px at 100 %: a text-sm line and the 1 px divider keep their size, compact tightens the other 23 px.
    const large = scaleRowPx(44, 23, 1.25, 'comfortable');
    expect(large).toBeGreaterThan(44);
    expectRows(rows(), large);

    act(() => setUiScaleState(1, 'compact'));
    const compact = scaleRowPx(44, 23, 1, 'compact');
    expect(compact).toBeLessThan(44);
    expectRows(rows(), compact);
  });
});
