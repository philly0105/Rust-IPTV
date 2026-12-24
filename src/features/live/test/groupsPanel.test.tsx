/**
 * The Groups panel: every group of a source, to open and to show or hide. Providers ship up to 20,000
 * of them, so only the rows in view are drawn, and one Tab stop leads through all of them.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import type { Category } from '@/api/types';
import { scaleRowPx, setUiScaleState } from '@/ui/scale';

import { LONG_PRESS_MS } from '../hooks/useLongPress';
import { groupRegions } from '../lib/groupRegion';
import { GroupsPanel, type GroupsPanelProps } from '../page/GroupsPanel';
import { answers, group, handlers } from './core';
import { i18n, installDomStubs, scrollTo, settings } from './harness';

vi.mock('@/api/transport', async () => (await import('./core')).transport);
vi.mock('@/api/events', async () => (await import('./core')).events);

/** How often a row's link is drawn: each drawing asks for its rest once. */
const drawn = vi.hoisted(() => ({ links: 0 }));
vi.mock('@/shell/routeIntent', async (orig) => {
  const real = await orig<typeof import('@/shell/routeIntent')>();
  return {
    ...real,
    useRouteIntent: (to: string) => {
      drawn.links++;
      return real.useRouteIntent(to);
    },
  };
});

const nothing = () => undefined;
const no = () => false;
const hrefFor = (id?: string) => `/s/src1/live${id ? `/${id}` : ''}`;

type Given = Partial<GroupsPanelProps>;

function Panel({ groups, error = null, ...given }: Given) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(true);
  const onClose = useCallback(() => setOpen(false), []);
  return (
    <>
      <button ref={anchor} type="button" onClick={() => setOpen(true)}>
        Tools
      </button>
      <GroupsPanel
        open={open}
        onClose={onClose}
        anchor={anchor}
        id="panel"
        sourceId="src1"
        radio={false}
        groups={groups}
        error={error}
        onRetry={nothing}
        activeId={undefined}
        hrefFor={hrefFor}
        isHidden={(g) => g.hidden}
        onShow={nothing}
        isLocked={no}
        onMenu={nothing}
        onManage={nothing}
        regions={NO_REGIONS}
        region={null}
        onRegion={nothing}
        onSearchChannels={nothing}
        onMakeRoom={() => false}
        {...given}
      />
    </>
  );
}
const NO_REGIONS: GroupsPanelProps['regions'] = [];

const inApp = (node: ReactNode) => (
  <QueryClientProvider client={queryClient}>
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>{node}</MemoryRouter>
    </I18nextProvider>
  </QueryClientProvider>
);
const open = (given: Given) => render(inApp(<Panel {...given} />));

const many = (n: number): Category[] => Array.from({ length: n }, (_, i) => group(`g${i}`, `Group ${i}`, 1));
const links = () => [...document.querySelectorAll<HTMLElement>('[data-group-row]')];
const names = () => links().map((l) => l.title || l.textContent);
const stops = () => links().filter((l) => l.tabIndex === 0);
const field = () => screen.getByRole<HTMLInputElement>('searchbox', { name: 'Filter groups' });
const type = (words: string) => fireEvent.change(field(), { target: { value: words } });
const press = (key: string, more: object = {}) => fireEvent.keyDown(document.activeElement!, { key, ...more });

beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 4000 });
});
beforeEach(() => {
  answers([], [], settings());
  queryClient.clear();
  queryClient.setDefaultOptions({ queries: { retry: false, gcTime: 0 } });
});
afterEach(() => {
  cleanup();
  setUiScaleState(1, 'comfortable');
});

describe('the keyboard', () => {
  it('has one Tab stop among all the rows, on the one that is open', () => {
    open({ groups: many(12) });
    expect(stops().map((l) => l.textContent)).toEqual(['All channels12']);
    cleanup();
    open({ groups: many(12), activeId: '@recent' });
    expect(stops().map((l) => l.textContent)).toEqual(['Recently watched']);
    // The box that scrolls the rows is no unnamed stop beside them.
    expect(screen.getByTestId('group-list').tabIndex).toBe(-1);
  });

  it('moves through the rows with the arrows, Home and End, and from the field into them', async () => {
    open({ groups: many(2000) });
    expect(document.activeElement).toBe(field());
    press('ArrowDown');
    expect(document.activeElement?.textContent).toContain('All channels');
    for (let i = 0; i < 4; i++) press('ArrowDown');
    expect(document.activeElement?.textContent).toContain('Group 1');
    expect(stops()).toEqual([document.activeElement]);
    press('ArrowUp');
    expect(document.activeElement?.textContent).toContain('Group 0');
    press('Home');
    expect(document.activeElement?.textContent).toContain('All channels');
    // A page is what the list shows of itself: ten rows here, of which it leaves one in view.
    const list = screen.getByTestId('group-list');
    Object.defineProperty(list, 'clientHeight', { value: 420 });
    press('PageDown');
    expect(document.activeElement?.textContent).toContain('Group 6');
    // The last row is not drawn yet: the keyboard is on it as soon as it is.
    press('End');
    scrollTo(list, 2003 * 42 - 800);
    await waitFor(() => expect(document.activeElement?.textContent).toContain('Group 1999'));
  });

  it("goes across to a row's switch and back, and from switch to switch", () => {
    open({ groups: many(12), activeId: 'g3' });
    stops()[0]!.focus();
    press('ArrowRight');
    expect(document.activeElement).toBe(screen.getByRole('switch', { name: 'Show Group 3' }));
    press('ArrowDown');
    expect(document.activeElement).toBe(screen.getByRole('switch', { name: 'Show Group 4' }));
    press('ArrowLeft');
    expect(document.activeElement?.textContent).toContain('Group 4');
  });

  it('is the other way round where the page reads from right to left', () => {
    document.documentElement.dir = 'rtl';
    try {
      open({ groups: many(12), activeId: 'g3' });
      stops()[0]!.focus();
      press('ArrowLeft');
      expect(document.activeElement).toBe(screen.getByRole('switch', { name: 'Show Group 3' }));
      press('ArrowRight');
      expect(document.activeElement?.textContent).toContain('Group 3');
    } finally {
      document.documentElement.removeAttribute('dir');
    }
  });

  it("opens a group's menu with its key, a right click and a long press", () => {
    vi.useFakeTimers();
    try {
      const onMenu = vi.fn();
      const groups = many(12);
      open({ groups, activeId: 'g3', onMenu });
      stops()[0]!.focus();
      press('F10', { shiftKey: true });
      expect(onMenu).toHaveBeenLastCalledWith({ x: expect.any(Number), y: expect.any(Number) }, groups[3]);
      const five = screen.getByTitle('Group 5');
      fireEvent.contextMenu(five, { clientX: 40, clientY: 50 });
      expect(onMenu).toHaveBeenLastCalledWith({ x: 40, y: 50 }, groups[5]);
      fireEvent.pointerDown(five, { pointerType: 'touch', isPrimary: true, clientX: 7, clientY: 8 });
      act(() => vi.advanceTimersByTime(LONG_PRESS_MS));
      expect(onMenu).toHaveBeenCalledTimes(3);
      expect(onMenu).toHaveBeenLastCalledWith({ x: 7, y: 8 }, groups[5]);
      // The page's own views have none.
      onMenu.mockClear();
      screen.getByText('Favorites').closest('a')!.focus();
      press('F10', { shiftKey: true });
      expect(onMenu).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('20,000 groups', () => {
  it('draws only the rows in view', () => {
    open({ groups: many(20_000) });
    expect(links().length).toBeLessThan(80);
    type('Group 19999');
    expect(names()).toEqual(['Group 19999']);
  });

  it('opens at the group that is open, which is the Tab stop, 1500 rows down', async () => {
    open({ groups: many(20_000), activeId: 'g1500' });
    await waitFor(() => expect(stops().map((l) => l.title)).toEqual(['Group 1500']));
    expect(stops()[0]!.getAttribute('aria-current')).toBe('page');
    expect(links().length).toBeLessThan(80);
  });

  it('draws again only the rows that changed when another group opens', () => {
    const given: Given = { groups: many(12), isHidden: no, activeId: 'g1' };
    const { rerender } = open(given);
    expect(screen.getByTitle('Group 11')).toBeTruthy();
    drawn.links = 0;
    rerender(inApp(<Panel {...given} activeId="g2" />));
    expect(screen.getByTitle('Group 2').getAttribute('aria-current')).toBe('page');
    expect(screen.getByTitle('Group 1').getAttribute('aria-current')).toBeNull();
    // The group left, the group opened, and the three views over them: not all twelve.
    expect(drawn.links).toBeLessThanOrEqual(5);
  });

  it("follows a change of density or scale while it is open, each row starting where the last one ends", () => {
    open({ groups: many(12) });
    const rows = () => [...document.querySelectorAll<HTMLElement>('[data-row]')];
    const expectRows = (height: number) => {
      expect(rows().length).toBeGreaterThan(5);
      rows().forEach((row, i) => {
        expect(row.style.height).toBe(`${height}px`);
        expect(row.style.transform).toBe(`translateY(${i * height}px)`);
      });
    };
    expectRows(42);
    act(() => setUiScaleState(1, 'compact'));
    expect(scaleRowPx(42, 20, 1, 'compact')).toBeLessThan(42);
    expectRows(scaleRowPx(42, 20, 1, 'compact'));
    act(() => setUiScaleState(1.25, 'comfortable'));
    expectRows(scaleRowPx(42, 20, 1.25, 'comfortable'));
  });
});

describe('finding a group', () => {
  it('has a field for it once there are more groups than fit at a glance', () => {
    open({ groups: many(8) });
    expect(screen.queryByRole('searchbox')).toBeNull();
    cleanup();
    open({ groups: many(9) });
    expect(field()).toBeTruthy();
  });

  it('ignores accents and case', () => {
    open({ groups: [group('a', 'España', 1), group('b', 'Ελλάδα', 1), ...many(9)] });
    type('ESPANA');
    expect(names()).toEqual(['España']);
    type('ελλαδα');
    expect(names()).toEqual(['Ελλάδα']);
  });

  it('with no match says so and offers to clear the field; Escape clears it too', () => {
    open({ groups: many(12) });
    type('sport');
    expect(screen.getByText('No groups match "sport"')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear search' }).at(-1)!);
    expect(screen.getByTitle('Group 0')).toBeTruthy();
    type('sport');
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(field().value).toBe('');
    expect(screen.getByTitle('Group 0')).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Groups' })).toBeTruthy();
  });

  it('with no match hands the words to the search of the channels', () => {
    const onSearchChannels = vi.fn();
    open({ groups: many(12), onSearchChannels });
    type(' espn ');
    fireEvent.click(screen.getByRole('button', { name: 'Search channels for "espn"' }));
    expect(onSearchChannels).toHaveBeenCalledWith('espn');
    cleanup();
    open({ groups: many(12), radio: true });
    type('jazz');
    expect(screen.getByRole('button', { name: 'Search stations for "jazz"' })).toBeTruthy();
  });
});

describe('groups tagged by country', () => {
  const tagged = ['US| SPORT ᴴᴰ', 'US| NEWS', 'US| NFL PPV', 'UK| SPORT', 'UK| NEWS', 'DE| SPORT', 'Sports misc', 'More', 'Else'].map((name, i) => group(`g${i}`, name, 1));
  const regions = groupRegions(tagged.map((g) => g.name));
  const inGroups = () => names().filter((n) => n?.includes('|'));

  it('has a list of the regions, most groups first, and none where the groups carry no tags', () => {
    const onRegion = vi.fn();
    open({ groups: tagged, regions, onRegion });
    const picker = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Region' });
    // A tag on one group only (DE) is not offered.
    expect([...picker.options].map((o) => o.text)).toEqual(['All regions', 'US · United States · 3 groups', 'UK · United Kingdom · 2 groups']);
    fireEvent.change(picker, { target: { value: 'UK' } });
    expect(onRegion).toHaveBeenLastCalledWith('UK');
    cleanup();
    open({ groups: many(12) });
    expect(screen.queryByRole('combobox', { name: 'Region' })).toBeNull();
  });

  it('shows the groups of the one picked, and finds among them; the open group stays', () => {
    const onRegion = vi.fn();
    open({ groups: tagged, regions, region: 'UK', onRegion });
    expect(inGroups()).toEqual(['UK| SPORT', 'UK| NEWS']);
    type('news');
    expect(names()).toEqual(['UK| NEWS']);
    fireEvent.change(screen.getByRole('combobox', { name: 'Region' }), { target: { value: '' } });
    expect(onRegion).toHaveBeenLastCalledWith(null);
    cleanup();
    open({ groups: tagged, regions, region: 'UK', activeId: 'g0' });
    expect(inGroups()).toEqual(['US| SPORT ᴴᴰ', 'UK| SPORT', 'UK| NEWS']);
  });
});

describe('a row', () => {
  it('says how many channels a group has, that it is locked, and whether it is shown', () => {
    const onShow = vi.fn();
    const groups = [group('g1', 'News', 1234), group('g2', 'Adults', 5, { hidden: true })];
    open({ groups, isLocked: (id) => id === 'g2', onShow });
    expect(screen.getByTitle('News').textContent).toBe('News1,234');
    expect(within(screen.getByTitle('News')).queryByTestId('group-locked')).toBeNull();
    expect(within(screen.getByTitle('Adults')).getByRole('img', { name: 'Locked' })).toBeTruthy();
    // The hidden ones are counted at the top, and their channels are not part of all of them.
    expect(screen.getByText('1 hidden group')).toBeTruthy();
    expect(screen.getByText('All channels').closest('a')!.textContent).toBe('All channels1,234');
    const adults = screen.getByRole('switch', { name: 'Show Adults' });
    expect(adults.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(adults);
    expect(onShow).toHaveBeenCalledWith(groups[1], true);
    fireEvent.click(screen.getByRole('switch', { name: 'Show News' }));
    expect(onShow).toHaveBeenLastCalledWith(groups[0], false);
    // A switch is not a way into the group.
    expect(screen.getByRole('dialog', { name: 'Groups' })).toBeTruthy();
  });

  it('opens the group and closes the panel', () => {
    open({ groups: many(3) });
    const link = screen.getByTitle('Group 1');
    expect(link.getAttribute('href')).toBe('/s/src1/live/g1');
    fireEvent.click(link);
    // On its way out: nothing in it takes the keyboard any more.
    expect(screen.queryByRole('dialog', { name: 'Groups' })?.hasAttribute('inert') ?? true).toBe(true);
  });
});

describe('its states', () => {
  it('keeps the place of the rows while they load, and offers to ask again when they do not come', () => {
    open({ groups: undefined });
    const loading = screen.getByRole('status', { name: 'Loading groups' });
    expect(loading.getAttribute('aria-busy')).toBe('true');
    for (const row of [...loading.children] as HTMLElement[]) expect(row.style.height).toBe('42px');
    cleanup();
    const onRetry = vi.fn();
    open({ groups: undefined, error: new Error('Bad credentials'), onRetry });
    expect(screen.getByText("Groups didn't load")).toBeTruthy();
    expect(screen.getByText('Bad credentials')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(onRetry).toHaveBeenCalledOnce();
    cleanup();
    open({ groups: [] });
    expect(screen.getByText('This source has no groups')).toBeTruthy();
  });

  it('leads to the hidden channels at its foot, only while there are some', async () => {
    handlers['channels.edits'] = () => ['c3', 'c4'].map((itemId) => ({ ref: { sourceId: 'src1', contentType: 'live', itemId }, hidden: true }));
    open({ groups: many(40) });
    const button = await screen.findByTestId('hidden-channels-button');
    expect(button.textContent).toBe('Hidden channels2');
    expect(button.compareDocumentPosition(screen.getByTestId('group-list')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    cleanup();
    queryClient.clear();
    handlers['channels.edits'] = () => [];
    open({ groups: many(40) });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByTestId('hidden-channels-button')).toBeNull();
  });

  it('on a phone is a sheet with a title of its own', () => {
    const wide = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...wide(query), matches: query.includes('max-width') })) as typeof window.matchMedia;
    try {
      open({ groups: many(12) });
      const sheet = screen.getByRole('dialog', { name: 'Groups' });
      expect(sheet.getAttribute('aria-modal')).toBe('true');
      expect(within(sheet).getByTitle('Group 3')).toBeTruthy();
    } finally {
      window.matchMedia = wide;
    }
  });
});
