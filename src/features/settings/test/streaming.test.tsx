/**
 * Settings > Streaming: the page switch, the tab rows (show, hide, reorder), motion, the
 * trailer switch's TMDB rule, and bringing left-out groups back.
 */

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ServiceSummary, Settings, StreamingSettings } from '@/api/types';
import { DEFAULT_SETTINGS, SERVICE_IDS } from '@/api/types';
import { makeStreamingSettings, makeSummary } from '@/features/streaming/test/fixtures';

import { eagerRoutes, installDomStubs, pending, renderAt, rpcMock, settings } from '../../sources/test/harness';
import { fullOrder, movedOrder, tabEntries, tabKey, withHidden } from '../lib/streamingTabs';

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

const settingsRoutes = await eagerRoutes((await import('../routes')).settingsRoutes);

/** Most titles first, as the core answers. */
const LIST: ServiceSummary[] = [makeSummary('netflix'), makeSummary('disney-plus'), makeSummary('hulu'), makeSummary('peacock')];

let stored: Settings;
const updates: Partial<Settings>[] = [];

function serve(streaming: Partial<StreamingSettings> = {}, over: Partial<Settings> = {}, list: ServiceSummary[] | (() => unknown) = LIST) {
  stored = settings({ streaming: makeStreamingSettings(streaming), ...over });
  rpcMock.handlers['settings.get'] = () => stored;
  rpcMock.handlers['services.list'] = typeof list === 'function' ? list : () => list;
}

/** The services the Tabs group lists, in order. */
const rowIds = () => screen.getAllByTestId('streaming-tab-row').map((r) => r.getAttribute('data-service'));
/** The last `streaming` object sent. */
const lastStreaming = () => updates.at(-1)?.streaming;

async function open() {
  renderAt(settingsRoutes, '/settings/streaming');
  return screen.findByTestId('settings-streaming');
}

beforeAll(installDomStubs);
beforeEach(() => {
  rpcMock.reset();
  updates.length = 0;
  serve();
  rpcMock.handlers['settings.update'] = (args) => {
    const patch = (args as { patch: Partial<Settings> }).patch;
    updates.push(patch);
    stored = { ...stored, ...patch };
    return stored;
  };
});
afterEach(cleanup);

describe('tab ordering rules', () => {
  const s = (patch: Partial<StreamingSettings> = {}) => makeStreamingSettings(patch);

  it('lists visible tabs in strip order, then hidden ones, including a hidden service with no titles now', () => {
    const rows = tabEntries(LIST, s({ order: ['hulu'], hidden: ['disney-plus', 'viaplay'] }));
    expect(rows.map((r) => [r.id, r.position, r.hidden])).toEqual([
      ['hulu', 1, false],
      ['netflix', 2, false],
      ['peacock', 3, false],
      ['disney-plus', undefined, true],
      ['viaplay', undefined, true],
    ]);
    expect(rows.at(-1)!.summary).toBeUndefined();
  });

  it('ignores unknown and repeated ids in order', () => {
    expect(fullOrder(LIST, s({ order: ['nope', 'hulu', 'hulu', 'crunchyroll'] }))).toEqual(['hulu', 'netflix', 'disney-plus', 'peacock']);
  });

  it('moves at the start, middle and end, and refuses past either end', () => {
    const base = s();
    expect(movedOrder(LIST, base, 'netflix', 'up')).toBeNull();
    expect(movedOrder(LIST, base, 'netflix', 'down')).toEqual(['disney-plus', 'netflix', 'hulu', 'peacock']);
    expect(movedOrder(LIST, base, 'hulu', 'up')).toEqual(['netflix', 'hulu', 'disney-plus', 'peacock']);
    expect(movedOrder(LIST, base, 'peacock', 'down')).toBeNull();
    expect(movedOrder(LIST, base, 'peacock', 'up')).toEqual(['netflix', 'disney-plus', 'peacock', 'hulu']);
  });

  it('keeps hidden services in their slots when visible tabs move past them', () => {
    const withGap = s({ order: ['netflix', 'disney-plus', 'hulu', 'peacock'], hidden: ['disney-plus'] });
    // Hulu moves up past the hidden Disney+ to swap with Netflix; Disney+ keeps the second slot.
    expect(movedOrder(LIST, withGap, 'hulu', 'up')).toEqual(['hulu', 'disney-plus', 'netflix', 'peacock']);
    expect(movedOrder(LIST, withGap, 'disney-plus', 'up')).toBeNull();
  });

  it('names the digit that opens each place: 1 to 9, 0 for the tenth, none past it', () => {
    expect([1, 2, 9, 10, 11, 12].map(tabKey)).toEqual(['1', '2', '9', '0', undefined, undefined]);
    expect(tabKey(undefined)).toBeUndefined();
  });

  it('writes hidden as a whole list', () => {
    expect(withHidden(s({ hidden: ['hulu'] }), 'netflix', true)).toEqual(['hulu', 'netflix']);
    expect(withHidden(s({ hidden: ['hulu', 'netflix'] }), 'hulu', false)).toEqual(['netflix']);
  });
});

describe('Settings > Streaming', () => {
  it('renders with its test id, one h1, titled groups and kit switches', async () => {
    const section = await open();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const groups = [...section.querySelectorAll<HTMLElement>('[data-settings-group]')];
    expect(groups.map((g) => g.querySelector('h3')?.textContent)).toEqual(['Streaming page', 'Tabs', 'Motion', 'Groups']);
    await screen.findAllByTestId('streaming-tab-row');
    for (const sw of section.querySelectorAll('[role="switch"]')) expect(sw.querySelector('[data-switch-knob]')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Streaming' }).getAttribute('aria-current')).toBe('page');
  });

  it('badges each tab with the key that opens it: 0 on the tenth, none on the eleventh and twelfth', async () => {
    serve({}, {}, SERVICE_IDS.map((id) => makeSummary(id)));
    await open();
    await waitFor(() => expect(rowIds()).toHaveLength(12));
    const keys = screen.getAllByTestId('streaming-tab-place').map((b) => b.textContent);
    expect(keys).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '', '']);
  });

  it('lists each service by brand name and title count, with its place in the strip', async () => {
    serve({ hidden: ['hulu'] });
    await open();
    await waitFor(() => expect(rowIds()).toEqual(['netflix', 'disney-plus', 'peacock', 'hulu']));
    const first = screen.getAllByTestId('streaming-tab-row')[0]!;
    expect(first.textContent).toContain('Netflix');
    expect(first.textContent).toContain('900 titles');
    expect(within(first).getByTestId('streaming-tab-place').textContent).toBe('1');
    const hulu = screen.getAllByTestId('streaming-tab-row')[3]!;
    expect(hulu.getAttribute('data-hidden')).toBe('true');
    expect(within(hulu).getByRole('switch', { name: 'Show Hulu' }).getAttribute('aria-checked')).toBe('false');
    expect((within(hulu).getByRole('button', { name: 'Move Hulu up' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('hides and shows a tab, sending the whole streaming object', async () => {
    await open();
    fireEvent.click(await screen.findByRole('switch', { name: 'Show Disney+' }));
    await waitFor(() => expect(lastStreaming()).toEqual({ ...makeStreamingSettings(), hidden: ['disney-plus'] }));
    await waitFor(() => expect(rowIds()).toEqual(['netflix', 'hulu', 'peacock', 'disney-plus']));
    expect(screen.getByTestId('streaming-announce').textContent).toBe('Disney+ tab hidden');
    fireEvent.click(screen.getByRole('switch', { name: 'Show Disney+' }));
    await waitFor(() => expect(lastStreaming()?.hidden).toEqual([]));
    await waitFor(() => expect(rowIds()).toEqual(['netflix', 'disney-plus', 'hulu', 'peacock']));
  });

  it('says the Streaming row is gone when every tab is hidden', async () => {
    serve({ hidden: ['netflix', 'disney-plus', 'hulu', 'peacock'] });
    await open();
    expect(await screen.findByTestId('streaming-all-hidden')).toBeTruthy();
  });

  it('reorders with the buttons, disabled at the ends, keeping focus on the moved row and saying where it went', async () => {
    await open();
    const up = await screen.findByRole('button', { name: 'Move Netflix up' });
    expect((up as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Move Peacock down' }) as HTMLButtonElement).disabled).toBe(true);

    // Middle: Hulu up one.
    const huluUp = screen.getByRole('button', { name: 'Move Hulu up' });
    huluUp.focus();
    fireEvent.click(huluUp);
    await waitFor(() => expect(rowIds()).toEqual(['netflix', 'hulu', 'disney-plus', 'peacock']));
    expect(lastStreaming()?.order).toEqual(['netflix', 'hulu', 'disney-plus', 'peacock']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move Hulu up' }));
    expect(screen.getByTestId('streaming-announce').textContent).toBe('Hulu moved to place 2 of 4');

    // To the start: the pressed button goes out of use, so focus moves to the row's other one.
    fireEvent.click(screen.getByRole('button', { name: 'Move Hulu up' }));
    await waitFor(() => expect(rowIds()).toEqual(['hulu', 'netflix', 'disney-plus', 'peacock']));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move Hulu down' }));

    // At the end: Disney+ down to the last place.
    fireEvent.click(screen.getByRole('button', { name: 'Move Disney+ down' }));
    await waitFor(() => expect(rowIds()).toEqual(['hulu', 'netflix', 'peacock', 'disney-plus']));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move Disney+ up' }));
    expect(lastStreaming()?.order).toEqual(['hulu', 'netflix', 'peacock', 'disney-plus']);
  });

  it('moves past a hidden service without moving it', async () => {
    serve({ order: ['netflix', 'disney-plus', 'hulu', 'peacock'], hidden: ['disney-plus'] });
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Move Hulu up' }));
    await waitFor(() => expect(lastStreaming()?.order).toEqual(['hulu', 'disney-plus', 'netflix', 'peacock']));
    expect(lastStreaming()?.hidden).toEqual(['disney-plus']);
    await waitFor(() => expect(rowIds()).toEqual(['hulu', 'netflix', 'peacock', 'disney-plus']));
  });

  it('puts the order back to most titles first', async () => {
    serve({ order: ['peacock'] });
    await open();
    fireEvent.click(await screen.findByTestId('streaming-order-reset'));
    await waitFor(() => expect(lastStreaming()?.order).toEqual([]));
    await waitFor(() => expect(rowIds()).toEqual(['netflix', 'disney-plus', 'hulu', 'peacock']));
  });

  it('reverts a failed write', async () => {
    rpcMock.handlers['settings.update'] = () => {
      throw new Error('disk full');
    };
    await open();
    fireEvent.click(await screen.findByRole('switch', { name: 'Show Netflix' }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Show Netflix' }).getAttribute('aria-checked')).toBe('true'));
    expect(rowIds()[0]).toBe('netflix');
  });

  it('turned off: quiets the rest, says where its place in the menus went, and keeps the choices', async () => {
    serve({ enabled: false, ident: false });
    const section = await open();
    expect(await screen.findByTestId('streaming-off-note')).toBeTruthy();
    expect(screen.getByTestId('streaming-off-note').textContent).toContain('gone from the menus');
    await screen.findAllByTestId('streaming-tab-row');
    // The page switch itself stays in use and turns it back on.
    const page = within(section).getByTestId('toggle-streaming-enabled');
    expect((page as HTMLButtonElement).disabled).toBe(false);
    const rest = within(section).getAllByRole('switch').filter((sw) => sw !== page);
    expect(rest.length).toBeGreaterThan(3);
    for (const sw of rest) {
      expect((sw as HTMLButtonElement).disabled, sw.id).toBe(true);
      expect(document.querySelector(`label[for="${sw.id}"]`)!.className, sw.id).toContain('text-fg-muted');
    }
    expect(screen.getByTestId('toggle-streaming-ident').getAttribute('aria-checked')).toBe('false');
    fireEvent.click(page);
    await waitFor(() => expect(lastStreaming()).toEqual({ ...makeStreamingSettings(), ident: false }));
    await waitFor(() => expect(screen.queryByTestId('streaming-off-note')).toBeNull());
  });

  it('writes the motion switches', async () => {
    await open();
    fireEvent.click(screen.getByTestId('toggle-streaming-ident'));
    await waitFor(() => expect(lastStreaming()?.ident).toBe(false));
    fireEvent.click(screen.getByTestId('toggle-streaming-hero-motion'));
    await waitFor(() => expect(lastStreaming()).toMatchObject({ ident: false, heroMotion: false }));
  });

  it('keeps Trailers in banners out of use while TMDB is off, says why and links to TMDB', async () => {
    serve({ trailerBanners: true }, { tmdb: { ...DEFAULT_SETTINGS.tmdb, enabled: false } });
    await open();
    const sw = screen.getByTestId('toggle-streaming-trailers') as HTMLButtonElement;
    expect(sw.disabled).toBe(true);
    expect(sw.getAttribute('aria-checked')).toBe('false');
    const why = screen.getByTestId('streaming-trailers-tmdb');
    expect(why.textContent).toContain('Needs TMDB');
    expect(within(why).getByRole('link', { name: 'Posters and details' }).getAttribute('href')).toBe('/settings/metadata');
    expect(document.getElementById(sw.getAttribute('aria-describedby')!)!.textContent).toContain("YouTube's privacy-enhanced player");
  });

  it('turns trailers on while TMDB is on', async () => {
    serve({}, { tmdb: { ...DEFAULT_SETTINGS.tmdb, enabled: true } });
    await open();
    const sw = screen.getByTestId('toggle-streaming-trailers') as HTMLButtonElement;
    expect(sw.disabled).toBe(false);
    expect(screen.queryByTestId('streaming-trailers-tmdb')).toBeNull();
    fireEvent.click(sw);
    await waitFor(() => expect(lastStreaming()?.trailerBanners).toBe(true));
  });

  it('brings left-out groups back after a confirmation', async () => {
    serve({ excludedGroups: ['s1|movie|10', 's1|series|11', 's2|movie|4'] });
    await open();
    expect(screen.getByText('3 groups left out')).toBeTruthy();
    fireEvent.click(screen.getByTestId('streaming-groups-reset'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('3 groups go back into their tabs');
    // Cancel changes nothing.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(updates).toEqual([]);
    fireEvent.click(screen.getByTestId('streaming-groups-reset'));
    fireEvent.click(await screen.findByTestId('streaming-groups-reset-confirm'));
    await waitFor(() => expect(lastStreaming()?.excludedGroups).toEqual([]));
    expect(await screen.findByText('No groups left out')).toBeTruthy();
    expect((screen.getByTestId('streaming-groups-reset') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('streaming-announce').textContent).toBe('3 groups brought back');
  });

  it('with no service found, explains what makes a tab and links to Sources', async () => {
    serve({}, {}, []);
    await open();
    const note = await screen.findByTestId('streaming-no-services');
    expect(note.textContent).toContain('movie or series group whose name carries');
    expect(within(note).getByRole('link', { name: 'Sources' }).getAttribute('href')).toBe('/sources');
    expect(screen.queryByTestId('streaming-order-reset')).toBeNull();
  });

  it('shows a loading state, then a retry when the services fail', async () => {
    serve({}, {}, () => pending());
    await open();
    expect(await screen.findByRole('status', { name: 'Loading the services in your playlists' })).toBeTruthy();
    cleanup();
    let calls = 0;
    serve({}, {}, () => {
      calls += 1;
      if (calls === 1) throw new Error('offline');
      return LIST;
    });
    await open();
    const error = await screen.findByTestId('streaming-tabs-error', undefined, { timeout: 5000 });
    await act(async () => {
      fireEvent.click(within(error).getByRole('button', { name: 'Try again' }));
    });
    await waitFor(() => expect(rowIds()).toHaveLength(4));
  });
});
