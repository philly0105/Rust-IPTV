/**
 * The groups on Live TV: a chip for each beside the search, all of them in the Groups panel, and what
 * showing, hiding and picking a region does to the page.
 */
import { act, cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Category } from '@/api/types';
import { useToastStore } from '@/ui/Toast';

import { CHIPS_MAX } from '../page/LiveTools';
import { answers, asked, group, handlers } from './core';
import { installDomStubs, makeChannel, settings } from './harness';
import { address, chips, field, forgetLive, goTo, openChip, openLive, said } from './page';

vi.mock('@/api/transport', async () => (await import('./core')).transport);
vi.mock('@/api/events', async () => (await import('./core')).events);
vi.mock('@/shell', async () => await import('./fakes'));
vi.mock('@/features/player', async () => await import('./fakes'));

const CHANNELS = Array.from({ length: 40 }, (_, i) => ({ ...makeChannel(i), categoryId: i < 20 ? 'g1' : 'g2', categoryName: i < 20 ? 'News' : 'Sports' }));
let groups: Category[] = [];

const button = () => screen.getByTestId('live-groups-toggle');
const panel = () => screen.queryByTestId('live-groups-panel');
const open = () => {
  fireEvent.click(button());
  return screen.getByTestId('live-groups-panel');
};
const isOpen = () => {
  const el = panel();
  return !!el && !el.hasAttribute('inert');
};
const chipNames = () => [...chips().querySelectorAll('a')].map(said);
const shelves = () => screen.queryAllByTestId('live-shelf').map((s) => said(within(s).getByRole('heading')));

vi.setConfig({ testTimeout: 15_000 });
beforeAll(() => {
  installDomStubs();
  configure({ asyncUtilTimeout: 5000 });
});
beforeEach(() => {
  forgetLive();
  groups = [group('g1', 'News', 20), group('g2', 'Sports', 20)];
  answers(CHANNELS, groups, settings());
  handlers['catalog.categories'] = () => groups;
  // As the core: the next answer has the change in it.
  handlers['catalog.setCategoriesHidden'] = ({ hiddenIds }: { hiddenIds: string[] }) => {
    groups = groups.map((g) => ({ ...g, hidden: hiddenIds.includes(g.id) }));
    return null;
  };
  useToastStore.getState().clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the Groups button', () => {
  it('opens the panel with the keyboard in it, and gets the focus back on Escape', async () => {
    groups = Array.from({ length: 12 }, (_, i) => group(`g${i + 1}`, `Group ${i + 1}`, 5));
    openLive();
    await screen.findByText('Group 12', { selector: 'a *' });
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(panel()).toBeNull();
    const box = open();
    expect(box.getAttribute('role')).toBe('dialog');
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect(button().getAttribute('aria-controls')).toBe(box.id);
    expect(document.activeElement).toBe(within(box).getByRole('searchbox', { name: 'Filter groups' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(button());
    expect(button().getAttribute('aria-expanded')).toBe('false');
  });

  it('lets Tab out at both ends, back to the button, and closes on a press elsewhere', async () => {
    openLive();
    await screen.findAllByText('Channel 0');
    for (const [shiftKey, edge] of [
      [false, -1],
      [true, 0],
    ] as const) {
      const box = open();
      const stops = [...box.querySelectorAll<HTMLElement>('input, a[href], button')].filter((el) => el.tabIndex === 0);
      stops.at(edge)!.focus();
      fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey });
      expect(isOpen()).toBe(false);
      expect(document.activeElement).toBe(button());
    }
    open();
    fireEvent.mouseDown(document.body);
    expect(isOpen()).toBe(false);
  });

  it("stays while a notification's button is pressed: its Undo takes back what was done in the panel", async () => {
    openLive();
    await screen.findAllByText('Channel 0');
    const notes = document.createElement('div');
    notes.setAttribute('data-toast-viewport', '');
    const undo = notes.appendChild(document.createElement('button'));
    document.body.append(notes);
    open();
    fireEvent.mouseDown(undo);
    undo.focus();
    expect(isOpen()).toBe(true);
    notes.remove();
  });

  it('has a key, Ctrl+B, which opens the panel and closes it from anywhere in it', async () => {
    groups = Array.from({ length: 12 }, (_, i) => group(`g${i + 1}`, `Group ${i + 1}`, 5));
    openLive();
    await screen.findByText('Group 12', { selector: 'a *' });
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(isOpen()).toBe(true);
    // Also while a name is being typed there.
    expect(document.activeElement?.tagName).toBe('INPUT');
    fireEvent.keyDown(document.activeElement!, { key: 'b', ctrlKey: true });
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(button());
  });
});

describe('the chips', () => {
  it('name every group in the provider\'s order, with the channels of the one that is open under them', async () => {
    openLive('/s/src1/live/g2');
    expect(await screen.findByText('Channel 20')).toBeTruthy();
    expect(chipNames()).toEqual(['All channels', 'Favorites', 'News', 'Sports', 'Recently watched']);
    expect(openChip()).toBe('Sports');
    expect(screen.queryByText('Channel 0')).toBeNull();
    fireEvent.click(within(chips()).getByText('News'));
    expect(address()).toBe('/s/src1/live/g1');
    expect(await screen.findAllByText('Channel 0')).not.toHaveLength(0);
    expect(openChip()).toBe('News');
    // Only one of them is the open one.
    expect(chips().querySelectorAll('[aria-current]')).toHaveLength(1);
  });

  it('stop at a couple of dozen, then lead to all of them; the open group has one wherever it is', async () => {
    groups = Array.from({ length: 400 }, (_, i) => group(`g${i + 1}`, `Group ${i + 1}`, 5));
    handlers['lists.list'] = () => [{ id: 'l1', name: 'My evening', itemCount: 3 }];
    openLive('/s/src1/live/g300');
    await within(chips()).findByText('My evening');
    const names = chipNames();
    // What they made themselves comes before the provider's groups.
    expect(names.slice(0, 4)).toEqual(['All channels', 'Favorites', 'My evening', 'Recently watched']);
    expect(names.slice(4)).toHaveLength(CHIPS_MAX + 1);
    expect(names.at(-1)).toBe('Group 300');
    expect(openChip()).toBe('Group 300');
    fireEvent.click(screen.getByTestId('live-more-groups'));
    expect(isOpen()).toBe(true);
  });

  it('spell the group of a playlist that tags it by country as its channels are', async () => {
    groups = [group('g1', 'News', 20), group('g2', 'US| SPORTS', 20)];
    openLive('/s/src1/live/g2');
    await screen.findByText('Channel 20');
    expect(openChip()).toBe('SPORTS (US)');
    // With the provider's own name to hover.
    expect(within(chips()).getByTitle('US| SPORTS')).toBeTruthy();
  });
});

describe('showing and hiding groups', () => {
  it('a switch turns at once; several pressed in a row are one change, which the page then follows', async () => {
    openLive();
    await waitFor(() => expect(shelves()).toEqual(['News', 'Sports']));
    const box = open();
    const news = within(box).getByRole('switch', { name: 'Show News' });
    const sports = within(box).getByRole('switch', { name: 'Show Sports' });
    fireEvent.click(news);
    fireEvent.click(sports);
    fireEvent.click(sports);
    expect([news, sports].map((s) => s.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    expect(within(box).getByText('1 hidden group')).toBeTruthy();
    expect(asked('catalog.setCategoriesHidden')).toEqual([]);
    await waitFor(() => expect(asked('catalog.setCategoriesHidden')).toEqual([{ sourceId: 'src1', contentType: 'live', hiddenIds: ['g1'] }]));
    await waitFor(() => expect(chipNames()).not.toContain('News'));
    expect(news.getAttribute('aria-checked')).toBe('false');
    expect(isOpen()).toBe(true);
  });

  it('what is waiting goes out when the page is left, and a change that fails turns the switch back', async () => {
    openLive();
    await waitFor(() => expect(shelves()).toEqual(['News', 'Sports']));
    fireEvent.click(within(open()).getByRole('switch', { name: 'Show News' }));
    goTo('/elsewhere');
    await screen.findByText('Another page');
    await waitFor(() => expect(asked('catalog.setCategoriesHidden')).toEqual([{ sourceId: 'src1', contentType: 'live', hiddenIds: ['g1'] }]));

    cleanup();
    forgetLive();
    groups = [group('g1', 'News', 20), group('g2', 'Sports', 20)];
    handlers['catalog.setCategoriesHidden'] = () => {
      throw new Error('Disk is full');
    };
    openLive();
    await waitFor(() => expect(shelves()).toEqual(['News', 'Sports']));
    const news = within(open()).getByRole('switch', { name: 'Show News' });
    fireEvent.click(news);
    expect(news.getAttribute('aria-checked')).toBe('false');
    await waitFor(() => expect(useToastStore.getState().toasts.map((t) => t.title)).toEqual(["Couldn't save group visibility"]));
    await waitFor(() => expect(news.getAttribute('aria-checked')).toBe('true'));
  });

  it("hides a group from its menu, with Undo, and leaves it for all channels when it was the open one", async () => {
    groups = [group('g1', 'News', 20), group('g2', 'Sports', 20, { hidden: true }), group('g3', 'Film', 5)];
    openLive('/s/src1/live/g1');
    await screen.findAllByText('Channel 0');
    fireEvent.contextMenu(within(open()).getByTitle('News'), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Hide group' }));
    // One hidden before stays hidden.
    await waitFor(() => expect(asked('catalog.setCategoriesHidden')).toEqual([{ sourceId: 'src1', contentType: 'live', hiddenIds: ['g2', 'g1'] }]));
    await waitFor(() => expect(address()).toBe('/s/src1/live'));
    const toast = useToastStore.getState().toasts[0]!;
    expect(toast.title).toBe('News hidden');
    await act(async () => toast.action!.onClick());
    await waitFor(() => expect(asked<{ hiddenIds: string[] }>('catalog.setCategoriesHidden').at(-1)!.hiddenIds).toEqual(['g2']));
  });
});

describe('a region', () => {
  const tagged = () => ['US| SPORT', 'US| NEWS', 'UK| SPORT', 'UK| NEWS'].map((name, i) => group(`g${i + 1}`, name, 10)).concat(Array.from({ length: 6 }, (_, i) => group(`h${i}`, `US| MORE ${i}`, 3)));

  it('picked in the panel narrows the chips and the shelves, says so, and is kept for the source', async () => {
    groups = tagged();
    openLive();
    await waitFor(() => expect(chipNames()).toHaveLength(13));
    fireEvent.change(within(open()).getByRole('combobox', { name: 'Region' }), { target: { value: 'UK' } });
    expect(chipNames()).toEqual(['All channels', 'Favorites', 'SPORT (UK)', 'NEWS (UK)', 'Recently watched']);
    expect(shelves()).toEqual(['SPORT (UK)', 'NEWS (UK)']);
    expect(screen.getByTestId('live-region-note').textContent).toContain('Only groups from UK · United Kingdom');

    cleanup();
    openLive('/s/src1/live/g1');
    // The group that is open keeps its chip outside the region.
    await waitFor(() => expect(chipNames()).toEqual(['All channels', 'Favorites', 'SPORT (US)', 'SPORT (UK)', 'NEWS (UK)', 'Recently watched']));

    cleanup();
    openLive('/s/src2/live');
    await waitFor(() => expect(chipNames()).toHaveLength(13));

    cleanup();
    openLive();
    fireEvent.click(await screen.findByRole('button', { name: 'Show all regions' }));
    expect(chipNames()).toHaveLength(13);
    expect(screen.queryByTestId('live-region-note')).toBeNull();
  });
});

describe('words typed for a group that name a channel', () => {
  it('go over to the search of the page, which looks through all channels', async () => {
    groups = [...groups, ...Array.from({ length: 10 }, (_, i) => group(`h${i}`, `More ${i}`, 1))];
    openLive('/s/src1/live/g1');
    await screen.findAllByText('Channel 0');
    const box = open();
    fireEvent.change(within(box).getByRole('searchbox', { name: 'Filter groups' }), { target: { value: 'Channel 27' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Search channels for "Channel 27"' }));
    expect(isOpen()).toBe(false);
    expect(field().value).toBe('Channel 27');
    expect(document.activeElement).toBe(field());
    // Found although another group is open.
    expect(await within(await screen.findByTestId('live-found')).findByText('Channel 27')).toBeTruthy();
    // While words are looked for, no group is the open one.
    expect(openChip()).toBeUndefined();
  });
});
