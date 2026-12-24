/**
 * Sources, review round 2 (2026-10-20): the header's count as a number and none for an empty
 * list, the empty state at the headline size, a phone's actions in the header (no Add bar above
 * the cards), Refresh all's progress still on the page there, the toolbar's More in the cards'
 * More column, and the shared count columns.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { eagerRoutes, installDomStubs, makeSource, renderAt, rpcMock, settings } from './harness';

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({
  onAppEvent: () => () => undefined,
  onAnyAppEvent: () => () => undefined,
  onConnectionState: () => () => undefined,
}));

const sourcesRoutes = await eagerRoutes((await import('../routes')).sourcesRoutes);
const { useShellStore } = await import('@/shell/store');
const { statColumnsOf } = await import('../lib/stats');

const PHONE = '(max-width: 639.98px)';
const realMatchMedia = window.matchMedia;
function phoneWindow(on: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: on && query === PHONE,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

const three = () => [
  makeSource('a', { kind: 'xtream', name: 'Alpha', m3u: undefined, xtream: { serverUrl: 'http://xt.example.com', username: 'u', password: 'p' }, movieCount: 60, seriesCount: 25 }),
  makeSource('b', { name: 'Bravo', position: 1, radioCount: 8 }),
  makeSource('c', { name: 'Charlie', position: 2 }),
];

beforeAll(installDomStubs);
afterAll(() => {
  window.matchMedia = realMatchMedia;
});
beforeEach(() => {
  rpcMock.reset();
  localStorage.clear();
  phoneWindow(false);
  useShellStore.setState({ header: null });
  rpcMock.handlers['settings.get'] = () => settings();
  rpcMock.handlers['sources.list'] = three;
});
afterEach(cleanup);

describe('the head of the page', () => {
  it('counts the sources beside "Your sources", with the noun for a screen reader', async () => {
    renderAt(sourcesRoutes, '/sources');
    await screen.findAllByTestId('source-card');
    expect(screen.getByRole('heading', { level: 2, name: /^Your sources/ }).textContent).toBe('Your sources3, 3 sources');
    expect(screen.getByTestId('sources-count').querySelector('[aria-hidden]')?.textContent).toBe('3');
    const header = useShellStore.getState().header;
    expect(header?.title).toBe('Sources');
    // The way back stands where the wordmark is, and nothing else crowds the head.
    expect(header?.back).toBeTruthy();
    expect(header?.actions).toBeUndefined();
  });

  it('has no count, order or bulk actions for one source, which has its own right there', async () => {
    rpcMock.handlers['sources.list'] = () => [three()[0]!];
    renderAt(sourcesRoutes, '/sources');
    await screen.findByTestId('source-card');
    expect(screen.queryByTestId('sources-count')).toBeNull();
    expect(screen.queryByTestId('sources-view')).toBeNull();
    expect(screen.queryByTestId('sources-toolbar-actions')).toBeNull();
    expect(screen.queryByTestId('source-actions')?.querySelector('[data-testid="source-refresh"]')).toBeTruthy();
  });
});

describe('the empty state', () => {
  it('starts with the box, then offers the three kinds and a backup', async () => {
    rpcMock.handlers['sources.list'] = () => [];
    renderAt(sourcesRoutes, '/sources');
    const others = await screen.findByTestId('sources-onboarding');
    const box = screen.getByRole('form', { name: 'Add your first source' });
    expect(box.compareDocumentPosition(others) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(others).getAllByRole('button')).toHaveLength(3);
    expect(within(others).getByRole('link', { name: 'Import a backup' }).getAttribute('href')).toBe('/settings/backup');
  });
});

describe('on a phone', () => {
  it('keeps the sort and filters and More beside "Your sources", and Refresh all in More', async () => {
    phoneWindow(true);
    renderAt(sourcesRoutes, '/sources');
    await screen.findAllByTestId('source-card');
    const actions = screen.getByTestId('sources-toolbar-actions');
    expect(within(actions).getAllByRole('button')).toHaveLength(2);
    expect(within(actions).getByTestId('sources-view-button')).toBeTruthy();
    expect(screen.queryByTestId('sources-refresh-all')).toBeNull();
    fireEvent.click(within(actions).getByRole('button', { name: 'More source actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Refresh all' })).toBeTruthy();
  });

  it("names the source once in a card's menu, with plain Refresh and Edit items", async () => {
    phoneWindow(true);
    renderAt(sourcesRoutes, '/sources');
    const [alpha] = await screen.findAllByTestId('source-card');
    fireEvent.click(within(alpha!).getByRole('button', { name: 'More actions for Alpha' }));
    expect(await screen.findByRole('menuitem', { name: 'Refresh' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeTruthy();
  });

  it('keeps every action of a card in its menu, Remove last', async () => {
    phoneWindow(true);
    renderAt(sourcesRoutes, '/sources');
    const [alpha] = await screen.findAllByTestId('source-card');
    expect(within(alpha!).queryByTestId('source-remove')).toBeNull();
    fireEvent.click(within(alpha!).getByRole('button', { name: 'More actions for Alpha' }));
    await screen.findByRole('menuitem', { name: 'Refresh' });
    expect(screen.getAllByRole('menuitem').map((e) => e.textContent)).toEqual([
      'Refresh',
      'Edit',
      'Subscription details',
      'Hidden and renamed channels',
      'Move up',
      'Move down',
      'Remove',
    ]);
  });

  it('moves a card from its menu, for a finger that cannot drag', async () => {
    phoneWindow(true);
    rpcMock.handlers['sources.reorder'] = () => null;
    renderAt(sourcesRoutes, '/sources');
    const [alpha] = await screen.findAllByTestId('source-card');
    fireEvent.click(within(alpha!).getByRole('button', { name: 'More actions for Alpha' }));
    expect(screen.getByRole('menuitem', { name: 'Move up' }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));
    await waitFor(() => expect(rpcMock.callsOf('sources.reorder')).toEqual([{ ids: ['b', 'a', 'c'] }]));
    // Focus stays with the card that moved, on the menu that moved it.
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('More actions for Alpha'));
  });

  it('brings a running Refresh all onto the page, with its progress and Stop', async () => {
    phoneWindow(true);
    let release!: () => void;
    rpcMock.handlers['sources.refresh'] = (a) =>
      new Promise((resolve) => {
        release = () => resolve(three().find((s) => s.id === (a as { id: string }).id));
      });
    renderAt(sourcesRoutes, '/sources');
    await screen.findAllByTestId('source-card');
    fireEvent.click(screen.getByRole('button', { name: 'More source actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Refresh all' }));
    const progress = await screen.findByTestId('sources-refresh-all');
    expect(progress.textContent).toContain('1 of 3');
    expect(screen.getByTestId('sources-refresh-all-stop')).toBeTruthy();
    // Stop ends the run; the page settles back to the cards alone.
    rpcMock.handlers['sources.cancelImport'] = () => null;
    fireEvent.click(screen.getByTestId('sources-refresh-all-stop'));
    await act(async () => release());
    await waitFor(() => expect(screen.queryByTestId('sources-refresh-all')).toBeNull());
  });
});

describe('the row over the list on a wider window', () => {
  it('holds the order, Refresh all and More', async () => {
    renderAt(sourcesRoutes, '/sources');
    await screen.findAllByTestId('source-card');
    const group = screen.getByTestId('sources-toolbar-actions');
    expect(within(group).getByTestId('sources-view-trigger')).toBeTruthy();
    expect(within(group).getByTestId('sources-refresh-all')).toBeTruthy();
    expect(within(group).getByRole('button', { name: 'More source actions' })).toBeTruthy();
  });
});

describe('refresh times', () => {
  it('says "just now" under a minute, not "now"', async () => {
    const at = new Date().toISOString();
    rpcMock.handlers['sources.list'] = () => [makeSource('a', { name: 'Alpha', lastRefreshAt: at, lastError: 'HTTP 404', lastErrorAt: at })];
    renderAt(sourcesRoutes, '/sources');
    expect((await screen.findByTestId('source-refreshed')).textContent).toBe('Just now');
    expect(screen.getByTestId('source-failed-at').textContent).toBe('Failed just now');
  });
});

describe('count columns', () => {
  it('are every count any card has, in one order, so a column holds one kind of count', () => {
    expect(statColumnsOf(three())).toEqual(['channels', 'radio', 'movies', 'series']);
    expect(statColumnsOf([three()[2]!])).toEqual(['channels']);
    expect(statColumnsOf([])).toEqual([]);
  });

  it('give every card the same slots, with a dash where a source has none', async () => {
    renderAt(sourcesRoutes, '/sources');
    const cards = await screen.findAllByTestId('source-card');
    for (const card of cards) {
      expect(within(card).getAllByTestId('source-stat').map((e) => e.dataset['stat'])).toEqual(['channels', 'radio', 'movies', 'series']);
    }
    const alpha = cards.find((c) => c.dataset['sourceId'] === 'a')!;
    const radio = within(alpha).getAllByTestId('source-stat').find((e) => e.dataset['stat'] === 'radio')!;
    expect(radio.dataset['empty']).toBe('');
    // The dash is for the eye; a screen reader hears the number.
    expect(radio.querySelector('dd [aria-hidden]')?.textContent).toBe('–');
    expect(radio.querySelector('dd .sr-only')?.textContent).toBe('0');
    expect(radio.querySelector('dd')?.className).toContain('text-fg-subtle');
  });
});
