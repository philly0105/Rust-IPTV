/**
 * The list of all categories (v-vod-06, v-vod-11): its All entry carries the titles' count, the list
 * is as tall as its rows up to the cap, and on touch focus goes to the list, not the filter whose
 * keyboard would cover it. It finds a category by name or language, says which one is on show and
 * which are locked, and leads on to hiding them.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Category } from '@/api/types';
import { setUiScaleState } from '@/ui/scale';

import { CategoryPickerDialog, type CategoryPickerDialogProps } from '../components/CategoryPickerDialog';
import type { Categories } from '../hooks/useCategories';
import { categoriesOf, installDomStubs } from './harness';

const cat = (i: number, itemCount: number, hidden = false): Category =>
  ({ id: `c${i}`, sourceId: 'src1', contentType: 'movie', name: `Movies | Genre ${i}`, hidden, itemCount, position: i }) as Category;

/** A row's height at 100 %. */
const ROW = 45;

function renderPicker(categories: Categories, props: Partial<CategoryPickerDialogProps> = {}) {
  return render(
    <MemoryRouter>
      <CategoryPickerDialog
        open
        onClose={() => undefined}
        kind="movie"
        categories={categories}
        current="c1"
        hrefFor={(id) => `/s/src1/movies/c/${id}?sort=rating`}
        state={null}
        replace
        locked={() => false}
        onManage={() => undefined}
        manageLabel="Manage categories"
        {...props}
      />
    </MemoryRouter>,
  );
}

function setCoarse(coarse: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({ matches: coarse && query.includes('coarse'), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
  );
}

const list = () => screen.getByRole('list', { name: 'Categories' });
const names = () => within(list()).queryAllByRole('link').map((a) => a.textContent);

beforeAll(installDomStubs);
beforeEach(() => setUiScaleState(1, 'comfortable'));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the list of all categories', () => {
  it('counts All movies as the shown categories do, and sizes the list to its rows', () => {
    setCoarse(false);
    renderPicker(categoriesOf([cat(1, 12), cat(2, 8), cat(3, 5, true)]));
    expect(names()).toEqual(['All movies20', 'Genre 112', 'Genre 28']);
    // Three rows, not a fixed panel.
    expect(list().style.height).toBe(`${3 * ROW}px`);
  });

  it('caps a long one at ten rows and a half: the cut row says there are more', () => {
    setCoarse(false);
    renderPicker(categoriesOf(Array.from({ length: 150 }, (_, i) => cat(i, 1))));
    expect(list().style.height).toBe(`${10.5 * ROW}px`);
    // A window of them is drawn, not 150 rows.
    expect(names().length).toBeLessThan(40);
  });

  it('focuses the filter with a mouse, and the list on touch', () => {
    setCoarse(false);
    renderPicker(categoriesOf([cat(1, 12)]));
    expect(document.activeElement).toBe(screen.getByPlaceholderText('Filter categories'));
    cleanup();
    setCoarse(true);
    renderPicker(categoriesOf([cat(1, 12)]));
    expect(document.activeElement).toBe(list());
  });

  it('marks the one on show, says which are locked, and a link takes the picks along', () => {
    setCoarse(false);
    renderPicker(categoriesOf([cat(1, 12), cat(2, 8)]), { locked: (id) => id === 'c2' });
    const [all, first, second] = within(list()).getAllByRole('link');
    expect([all, first, second].map((a) => a!.getAttribute('aria-current'))).toEqual([null, 'page', null]);
    expect(within(second!).getByRole('img', { name: 'Locked' })).toBeTruthy();
    expect(within(first!).queryByRole('img', { name: 'Locked' })).toBeNull();
    expect(second!.getAttribute('href')).toBe('/s/src1/movies/c/c2?sort=rating');
    expect(second!.title).toBe('Movies | Genre 2');
  });

  it('a name narrows it, and one that matches nothing says so with the way back', async () => {
    setCoarse(false);
    renderPicker(categoriesOf([cat(1, 12), cat(2, 8)]));
    const field = screen.getByPlaceholderText<HTMLInputElement>('Filter categories');
    fireEvent.change(field, { target: { value: 'genre 2' } });
    expect(names()).toEqual(['Genre 28']);
    // It keeps the height of the whole list, so the field holds still while typing.
    expect(list().style.height).toBe(`${3 * ROW}px`);
    fireEvent.change(field, { target: { value: 'opera' } });
    expect(names()).toEqual([]);
    expect(screen.getByText('No category matches that filter.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
    await waitFor(() => expect(names()).toEqual(['All movies20', 'Genre 112', 'Genre 28']));
    expect(field.value).toBe('');
  });

  it('narrows to a language the provider files them under, those without one after it', () => {
    setCoarse(false);
    const tagged = (id: string, name: string) => ({ ...cat(0, 3), id, name });
    const all = [tagged('a', 'EN | ACTION'), tagged('b', 'FR | ACTION'), tagged('c', 'CLASSICS')];
    const pickRegion = vi.fn();
    const regions = [
      { tag: 'EN', groups: 1 },
      { tag: 'FR', groups: 1 },
    ] as Categories['regions'];
    renderPicker(categoriesOf(all, { regions, region: 'FR', pickRegion }));
    expect(within(list()).getAllByRole('link').slice(1).map((a) => a.title)).toEqual(['FR | ACTION', 'CLASSICS']);
    fireEvent.change(screen.getByRole('combobox', { name: 'Language' }), { target: { value: '' } });
    expect(pickRegion).toHaveBeenCalledWith(null);
  });

  it('has the way to hide and show them at its foot', () => {
    setCoarse(false);
    const onManage = vi.fn();
    renderPicker(categoriesOf([cat(1, 12), cat(3, 5, true)]), { onManage, manageLabel: 'Manage categories (1 hidden)' });
    fireEvent.click(screen.getByRole('button', { name: 'Manage categories (1 hidden)' }));
    expect(onManage).toHaveBeenCalledTimes(1);
  });

  it('says that it is loading, and what went wrong with a way to try again', () => {
    setCoarse(false);
    renderPicker(categoriesOf(undefined));
    expect(screen.getByRole('status').textContent).toBe('Loading');
    cleanup();
    const refetch = vi.fn(async () => undefined);
    const query = { isPending: false, isError: true, error: { code: 'network', message: 'Portal unreachable' }, refetch } as unknown as Categories['query'];
    renderPicker(categoriesOf(undefined, { query }));
    expect(screen.getByText('Portal unreachable')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
