/**
 * Guide search (Run 2 C5): the field and its results panel. One debounced `epg.search` per
 * pause in typing, for the selected source and from now to 14 days ahead in raw guide time;
 * the hint, loading, error, empty and "guide not loaded" states; hits grouped by day in display
 * time (EPG offset applied); select, Watch on an airing hit, the keyboard and Escape.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EpgSourceStatus, GuideSearchHit } from '@/api/types';
import { SEARCH_FIELD } from '@/shell/focusSearch';

import { DAY, HOUR, MINUTE } from '../../lib/epgTime';
import { HeaderSlot, lastHeader } from '../../test/fakes';
import { ALSO_SHOWN, GuideSearch, GuideSearchPanel, SEARCH_DEBOUNCE_MS, type GuideSearchProps } from '../GuideSearchPanel';
import { SEARCH_LIMIT } from '../search';
import { createRpcMock, hit, i18n, installDomStubs, renderGuide, settings } from './harness';

const rpcMock = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import('./harness')['createRpcMock']> }));
vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<object>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.current!.call(cmd, args),
  isDesktop: true,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/shell', async () => await import('../../test/fakes'));
vi.mock('@/features/player', async () => await import('../../test/fakes'));
vi.mock('@/features/player/remote', async () => await import('../../test/fakes'));

rpcMock.current = createRpcMock();
const rpc = rpcMock.current;

const ORIGINAL_TZ = process.env.TZ;
// Wed 14 Oct 2026, 10:02 local (UTC here): hits today, tomorrow and next week.
let NOW = 0;
beforeAll(() => {
  process.env.TZ = 'UTC';
  installDomStubs();
  NOW = Date.UTC(2026, 9, 14, 10, 2);
});
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

const guideLoaded: EpgSourceStatus[] = [{ url: 'http://x/epg.xml', status: 'ok', programCount: 1200, channelCount: 40, enabled: true, origin: 'settings' }];

beforeEach(() => {
  rpc.reset();
  rpc.handlers['epg.sources'] = () => guideLoaded;
  rpc.handlers['epg.search'] = () => [];
  rpc.handlers['catalog.channels'] = () => ({ items: [], total: 0, offset: 0, limit: 5 });
  rpc.handlers['reminders.list'] = () => [];
  rpc.handlers['recordings.list'] = () => [];
  rpc.handlers['recordings.rules'] = () => [];
  rpc.handlers['recordings.capabilities'] = () => ({ supported: true });
  rpc.handlers['settings.get'] = () => settings();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const HITS: GuideSearchHit[] = [
  hit('Evening News', NOW_PLUS(-12 * MINUTE), NOW_PLUS(18 * MINUTE), { channelName: 'Alpha', channelNumber: 1, ref: { sourceId: 'src1', contentType: 'live', itemId: 'a' } }),
  hit('Evening News', NOW_PLUS(8 * HOUR - 2 * MINUTE), NOW_PLUS(9 * HOUR - 2 * MINUTE), { channelName: 'Beta', channelNumber: 2, ref: { sourceId: 'src1', contentType: 'live', itemId: 'b' } }),
  hit('Evening News Late', NOW_PLUS(DAY + 10 * HOUR), NOW_PLUS(DAY + 11 * HOUR), { channelName: 'Alpha', channelNumber: 1, ref: { sourceId: 'src1', contentType: 'live', itemId: 'a' } }),
  hit('Weekend News', NOW_PLUS(5 * DAY), NOW_PLUS(5 * DAY + HOUR), { channelName: 'Gamma', ref: { sourceId: 'src1', contentType: 'live', itemId: 'g' } }),
];
// Built lazily: NOW is set in beforeAll, after this module's top level ran.
function NOW_PLUS(delta: number) {
  return Date.UTC(2026, 9, 14, 10, 2) + delta;
}

function panel(props: Partial<Parameters<typeof GuideSearchPanel>[0]> = {}) {
  const onSelect = vi.fn();
  const onSelectChannel = vi.fn();
  const onWatch = vi.fn();
  const onClose = vi.fn();
  renderGuide(
    <GuideSearchPanel query="news" sourceId="src1" offsetMinutes={0} now={NOW} onSelect={onSelect} onSelectChannel={onSelectChannel} onWatch={onWatch} onClose={onClose} {...props} />,
  );
  return { onSelect, onSelectChannel, onWatch, onClose, el: () => screen.getByTestId('guide-search-panel') };
}
const state = () => screen.getByTestId('guide-search-panel').getAttribute('data-state');

describe('GuideSearchPanel states', () => {
  it('asks for two characters before searching', async () => {
    panel({ query: 'n' });
    expect(state()).toBe('hint');
    expect(screen.getByText('Type at least 2 characters.')).toBeTruthy();
    await new Promise((r) => setTimeout(r, SEARCH_DEBOUNCE_MS + 50));
    expect(rpc.of('epg.search')).toEqual([]);
  });

  it('shows a skeleton while the search runs', async () => {
    rpc.handlers['epg.search'] = () => new Promise(() => undefined);
    panel();
    expect(state()).toBe('loading');
    await waitFor(() => expect(rpc.of('epg.search')).toHaveLength(1));
    expect(state()).toBe('loading');
    expect(screen.getByTestId('guide-search-panel').getAttribute('aria-busy')).toBe('true');
  });

  it('shows the error with Retry, and Retry searches again', async () => {
    let fail = true;
    rpc.handlers['epg.search'] = () => {
      if (fail) throw new Error('The guide store is busy');
      return HITS;
    };
    panel();
    await waitFor(() => expect(state()).toBe('error'));
    expect(screen.getByText(/The guide store is busy/)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    await waitFor(() => expect(state()).toBe('results'));
    expect(rpc.of('epg.search')).toHaveLength(2);
  });

  it('says when nothing matches', async () => {
    panel({ query: '  zzz  ' });
    await waitFor(() => expect(state()).toBe('empty'));
    expect(screen.getByText('Nothing matches “zzz”')).toBeTruthy();
    expect(screen.getByText('Searches titles for the next 14 days.')).toBeTruthy();
    // The search of everything finds channels, movies and series as well as programmes.
    expect(screen.getByTestId('search-everything-for').getAttribute('href')).toBe('/search?q=zzz');
  });

  it('without a loaded guide it says so, links to the guide settings and does not search', async () => {
    rpc.handlers['epg.sources'] = () => [{ ...guideLoaded[0]!, programCount: 0 }];
    panel();
    await waitFor(() => expect(state()).toBe('noGuide'));
    expect(screen.getByText('No guide loaded')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Guide settings' }).getAttribute('href')).toBe('/settings/epg');
    await new Promise((r) => setTimeout(r, SEARCH_DEBOUNCE_MS + 50));
    expect(rpc.of('epg.search')).toEqual([]);
  });

  it('a disabled guide does not count as loaded', async () => {
    rpc.handlers['epg.sources'] = () => [{ ...guideLoaded[0]!, enabled: false }];
    panel();
    await waitFor(() => expect(state()).toBe('noGuide'));
  });
});

describe('GuideSearchPanel results', () => {
  it('sends the selected source, the trimmed query and a 14-day raw-time window', async () => {
    rpc.handlers['epg.search'] = () => HITS;
    panel({ query: ' news ', offsetMinutes: 60 });
    await waitFor(() => expect(state()).toBe('results'));
    const args = rpc.of('epg.search')[0] as { sourceId: string; query: string; from: string; to: string; limit: number };
    expect(args.sourceId).toBe('src1');
    expect(args.query).toBe('news');
    expect(args.limit).toBe(SEARCH_LIMIT);
    // From what airs now (10:00, floored to 5 minutes) moved back by the 60-minute offset.
    expect(args.from).toBe('2026-10-14T09:00:00.000Z');
    expect(Date.parse(args.to) - Date.parse(args.from)).toBe(14 * DAY);
  });

  it('groups hits by day with channel, time and title, in display time', async () => {
    rpc.handlers['epg.search'] = () => HITS;
    panel({ offsetMinutes: 60 });
    await waitFor(() => expect(state()).toBe('results'));
    const days = screen.getAllByTestId('guide-search-day').map((h) => h.textContent);
    expect(days).toHaveLength(3);
    expect(days[0]).toMatch(/^Today, /);
    expect(days[1]).toMatch(/^Tomorrow, /);
    expect(days[2]).not.toMatch(/Today|Tomorrow/);
    const rows = screen.getAllByTestId('guide-search-hit');
    expect(rows).toHaveLength(4);
    // 18:00 raw + 60 min offset = 19:00 on screen.
    expect(within(rows[1]!).getByText('Beta')).toBeTruthy();
    expect(within(rows[1]!).getByText('Evening News')).toBeTruthy();
    expect(rows[1]!.textContent).toMatch(/7:00\s?PM|19:00/);
    expect(screen.getByTestId('guide-search-count').textContent).toBe('4 results');
  });

  it('Watch is offered only while a hit airs', async () => {
    rpc.handlers['epg.search'] = () => HITS;
    const { onWatch } = panel();
    await waitFor(() => expect(state()).toBe('results'));
    const rows = screen.getAllByTestId('guide-search-hit');
    expect(within(rows[0]!).getByText('On now')).toBeTruthy();
    expect(rows.filter((r) => within(r).queryByTestId('guide-search-watch'))).toEqual([rows[0]]);
    fireEvent.click(within(rows[0]!).getByTestId('guide-search-watch'));
    expect(onWatch).toHaveBeenCalledWith(HITS[0]);
  });

  it('each hit offers Remind, Record and Record series', async () => {
    rpc.handlers['epg.search'] = () => HITS;
    panel();
    await waitFor(() => expect(state()).toBe('results'));
    const future = screen.getAllByTestId('guide-search-hit')[1]!;
    await waitFor(() => expect(within(future).getByTestId('program-record-series')).toBeTruthy());
    expect(within(future).getByRole('button', { name: 'Remind me' })).toBeTruthy();
    expect(within(future).getByTestId('program-record')).toBeTruthy();
    expect(within(future).getByRole('button', { name: 'Record series' })).toBeTruthy();
  });

  it('choosing a hit hands over the display-time hit', async () => {
    rpc.handlers['epg.search'] = () => HITS;
    const { onSelect } = panel({ offsetMinutes: 30 });
    await waitFor(() => expect(state()).toBe('results'));
    fireEvent.click(screen.getAllByRole('button', { name: /^Evening News, Beta, / })[0]!);
    const chosen = onSelect.mock.calls[0]![0] as GuideSearchHit;
    expect(chosen.ref.itemId).toBe('b');
    expect(Date.parse(chosen.program.start)).toBe(Date.parse(HITS[1]!.program.start) + 30 * MINUTE);
  });

  it('says when the results are cut at the limit: the count is a floor and the end says how far it got (v-guide-04)', async () => {
    // Each show airs on two channels at once, so the 100 airings fold into 50 rows.
    rpc.handlers['epg.search'] = () =>
      Array.from({ length: SEARCH_LIMIT }, (_, i) => {
        const k = Math.floor(i / 2);
        return hit(`News ${k}`, NOW_PLUS(HOUR + k * MINUTE), NOW_PLUS(2 * HOUR + k * MINUTE), { ref: { sourceId: 'src1', contentType: 'live', itemId: `c${i}` } });
      });
    panel();
    await waitFor(() => expect(state()).toBe('results'));
    expect(screen.getByTestId('guide-search-count').textContent).toBe('50+ results');
    // The last airing listed starts at 11:51 AM (10:02 + 1 h + 49 min).
    expect(screen.getByTestId('guide-search-more').textContent).toMatch(/^Showing airings up to .+ 11:51\sAM\. See all results for more\.$/);
    expect(screen.queryByText(/Refine the search/)).toBeNull();
  });

  it('results under the limit are counted plainly, with no end note', async () => {
    rpc.handlers['epg.search'] = () => [hit('News', NOW_PLUS(HOUR), NOW_PLUS(2 * HOUR))];
    panel();
    await waitFor(() => expect(state()).toBe('results'));
    expect(screen.getByTestId('guide-search-count').textContent).toBe('1 result');
    expect(screen.queryByTestId('guide-search-more')).toBeNull();
  });

  // Review round 1: the heading's join came from code (`${rel}, ${date}`), so ja, zh and ar showed
  // an ASCII comma. It is now the locale's `dayHeading` string.
  it('day headings are joined by the locale string, not a hardcoded comma', async () => {
    const original = i18n.getResource('en', 'guide', 'dayHeading') as string;
    expect(original).toBe('{{rel}}, {{date}}');
    i18n.addResource('en', 'guide', 'dayHeading', '{{rel}} · {{date}}');
    try {
      rpc.handlers['epg.search'] = () => HITS;
      panel();
      await waitFor(() => expect(state()).toBe('results'));
      const days = screen.getAllByTestId('guide-search-day').map((h) => h.textContent);
      expect(days[0]).toMatch(/^Today · /);
      expect(days[1]).toMatch(/^Tomorrow · /);
      // A day with no relative name is the date alone, with no joiner.
      expect(days[2]).not.toContain('·');
    } finally {
      i18n.addResource('en', 'guide', 'dayHeading', original);
    }
  });

  it('lists the channels whose name matches first, and choosing one hands it over', async () => {
    const espn = { ...hit('x', NOW, NOW).ref, itemId: 'e' };
    rpc.handlers['catalog.channels'] = () => ({
      items: [{ ref: espn, name: 'US| ESPN HD', number: 1, categoryId: 'g', categoryName: 'Sports', isRadio: false }],
      total: 1,
      offset: 0,
      limit: 5,
    });
    const { onSelectChannel } = panel({ query: 'espn' });
    await waitFor(() => expect(state()).toBe('empty'));
    expect(rpc.of('catalog.channels')[0]).toMatchObject({ sourceId: 'src1', query: { offset: 0, limit: 5, search: 'espn' } });
    const channels = await screen.findByTestId('guide-search-channels');
    // Under a matching channel, the programmes' empty state is one quiet line.
    // It speaks of programme titles: the channels above it do match (v-guide-03).
    expect(screen.getByTestId('guide-search-no-programmes').textContent).toBe('No programme titles match “espn”');
    fireEvent.click(within(channels).getByTestId('guide-search-channel'));
    expect(onSelectChannel).toHaveBeenCalledWith(expect.objectContaining({ ref: espn }));
  });

  it('ends with a link to search everything for the query', async () => {
    panel({ query: 'zzz' });
    await waitFor(() => expect(state()).toBe('empty'));
    expect(screen.getByTestId('guide-search-everything').getAttribute('href')).toBe('/search?q=zzz');
  });

  it('folds a show airing on several channels at once into one row', async () => {
    const at = NOW_PLUS(HOUR);
    rpc.handlers['epg.search'] = () =>
      ['a', 'b', 'c'].map((id, i) => hit('SportsCenter', at, at + HOUR, { channelName: `Chan ${id}`, channelNumber: i + 1, ref: { sourceId: 'src1', contentType: 'live', itemId: id } }));
    const { onSelect } = panel({ query: 'sports' });
    await waitFor(() => expect(state()).toBe('results'));
    expect(screen.getAllByTestId('guide-search-hit')).toHaveLength(1);
    expect(screen.getByTestId('guide-search-count').textContent).toBe('1 result');
    const toggle = screen.getByTestId('guide-search-also-toggle');
    expect(toggle.textContent).toBe('+2 channels');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(within(screen.getByTestId('guide-search-also')).getByRole('button', { name: /^SportsCenter, Chan c, / }));
    expect((onSelect.mock.calls[0]![0] as GuideSearchHit).ref.itemId).toBe('c');
  });

  it('lists the first eight other channels of a widely carried show, then Show all', async () => {
    const at = NOW_PLUS(HOUR);
    rpc.handlers['epg.search'] = () =>
      Array.from({ length: 61 }, (_, i) => hit('SportsCenter', at, at + HOUR, { channelName: `Chan ${i}`, channelNumber: i + 1, ref: { sourceId: 'src1', contentType: 'live', itemId: `x${i}` } }));
    panel({ query: 'sports' });
    await waitFor(() => expect(state()).toBe('results'));
    const toggle = screen.getByTestId('guide-search-also-toggle');
    expect(toggle.textContent).toBe('+60 channels');
    fireEvent.click(toggle);
    const list = () => screen.getByTestId('guide-search-also');
    expect(within(list()).getAllByRole('button', { name: /^SportsCenter, Chan / })).toHaveLength(ALSO_SHOWN);
    const all = within(list()).getByTestId('guide-search-also-all');
    expect(all.textContent).toBe('Show all (61)');
    fireEvent.click(all);
    expect(within(list()).getAllByRole('button', { name: /^SportsCenter, Chan / })).toHaveLength(60);
    expect(within(list()).queryByTestId('guide-search-also-all')).toBeNull();
    // Focus moves on to the first channel it brought in.
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^SportsCenter, Chan 9, /);
  });

  // Review round 1: "05:00 AM" wrapped in the old w-12 column. The time never wraps now and the
  // column is wide enough for a 12-hour clock.
  it('the time column keeps a 12-hour time on one line', async () => {
    rpc.handlers['epg.search'] = () => HITS;
    panel();
    await waitFor(() => expect(state()).toBe('results'));
    const row = screen.getAllByTestId('guide-search-hit')[1]!;
    const time = within(row).getByText(/6:00\s?PM|18:00/);
    expect(time.className).toContain('whitespace-nowrap');
    expect(time.parentElement!.className).toContain('min-w-[4.5rem]');
    expect(time.parentElement!.className).not.toMatch(/(^|\s)w-12(\s|$)/);
  });
});

/** The guide's field beside a place for it in a row of tools, as the page has it. */
function PlacedSearch(props: GuideSearchProps) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <>
      <HeaderSlot />
      <div ref={setSlot} data-testid="tools" />
      <GuideSearch {...props} slot={slot} />
    </>
  );
}

describe.each([
  ['a phone, whose field is in the header', true],
  ['a wider page, whose field is in the row of tools', false],
])("GuideSearch: the guide's own search on %s", (_, inHeader) => {
  function field(over: Partial<GuideSearchProps> = {}) {
    const onSelect = vi.fn();
    const onWatch = vi.fn();
    const inputRef = { current: null as HTMLInputElement | null };
    renderGuide(<PlacedSearch title="TV guide" inHeader={inHeader} inputRef={inputRef} sourceId="src1" offsetMinutes={0} now={NOW} onSelect={onSelect} onSelectChannel={vi.fn()} onWatch={onWatch} {...over} />);
    const input = screen.getByRole('searchbox', { name: 'Search the guide' }) as HTMLInputElement;
    return { onSelect, onWatch, input, inputRef };
  }

  it('sets the page title and puts the field in its place, which points at the panel while it shows', async () => {
    const { input } = field();
    expect(lastHeader()!.title).toBe('TV guide');
    expect(lastHeader()!.search?.label).toBe(inHeader ? 'Search the guide' : undefined);
    expect(screen.getByTestId(inHeader ? 'shell-header' : 'tools').contains(input)).toBe(true);
    // The field the shell's `/` and Ctrl+F go to.
    expect(input.matches(SEARCH_FIELD)).toBe(true);
    expect(input.getAttribute('aria-controls')).toBeNull();
    fireEvent.change(input, { target: { value: 'news' } });
    const panelEl = screen.getByTestId('guide-search-panel');
    expect(input.getAttribute('aria-controls')).toBe(panelEl.id);
    // Under the header it is fixed, so the header's edge does not clip it; in the row it hangs from the field.
    expect(panelEl.className).toContain(inHeader ? 'fixed' : 'absolute');
    expect(screen.getByTestId('tools').contains(panelEl)).toBe(!inHeader);
  });

  it('a disabled field (no source yet) opens no panel', async () => {
    const { input } = field({ sourceId: '', disabled: true });
    expect(input.hasAttribute('disabled')).toBe(true);
    expect(screen.queryByTestId('guide-search-panel')).toBeNull();
  });

  it('debounces typing into one search for the final text', async () => {
    rpc.handlers['epg.search'] = () => HITS;
    const { input, inputRef } = field();
    expect(inputRef.current).toBe(input);
    expect(screen.queryByTestId('guide-search-panel')).toBeNull();
    for (const v of ['n', 'ne', 'new', 'news']) fireEvent.change(input, { target: { value: v } });
    expect(screen.getByTestId('guide-search-panel')).toBeTruthy();
    await waitFor(() => expect(state()).toBe('results'));
    expect(rpc.of('epg.search').map((a) => (a as { query: string }).query)).toEqual(['news']);
  });

  it('ArrowDown goes to the hits, arrows move between them, Escape closes and returns to the field', async () => {
    rpc.handlers['epg.search'] = () => HITS;
    const { input } = field();
    input.focus();
    fireEvent.change(input, { target: { value: 'news' } });
    await waitFor(() => expect(state()).toBe('results'));
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    const mains = () => [...screen.getByTestId('guide-search-panel').querySelectorAll<HTMLElement>('[data-hit]')];
    await waitFor(() => expect(document.activeElement).toBe(mains()[0]));
    fireEvent.keyDown(mains()[0]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(mains()[1]);
    // The last row hands the query to the Search page.
    fireEvent.keyDown(mains()[1]!, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByTestId('guide-search-everything'));
    fireEvent.keyDown(mains()[4]!, { key: 'Home' });
    expect(document.activeElement).toBe(mains()[0]);
    // Up from the first hit: back to the field, panel still open.
    fireEvent.keyDown(mains()[0]!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(mains()[0]!, { key: 'Escape' });
    expect(screen.queryByTestId('guide-search-panel')).toBeNull();
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('news');
  });

  it('Escape in the field closes the panel first, then clears the text', async () => {
    const { input } = field();
    fireEvent.change(input, { target: { value: 'news' } });
    expect(screen.getByTestId('guide-search-panel')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByTestId('guide-search-panel')).toBeNull();
    expect(input.value).toBe('news');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('');
  });

  it('a press outside closes the panel; a press inside does not', async () => {
    rpc.handlers['epg.search'] = () => HITS;
    const { input } = field();
    fireEvent.change(input, { target: { value: 'news' } });
    await waitFor(() => expect(state()).toBe('results'));
    fireEvent.mouseDown(screen.getByTestId('guide-search-panel'));
    expect(screen.getByTestId('guide-search-panel')).toBeTruthy();
    act(() => {
      fireEvent.mouseDown(document.body);
    });
    expect(screen.queryByTestId('guide-search-panel')).toBeNull();
    // Focus brings it back with the same text.
    fireEvent.focus(input);
    expect(screen.getByTestId('guide-search-panel')).toBeTruthy();
  });

  it('choosing a hit closes the panel and hands over the hit', async () => {
    rpc.handlers['epg.search'] = () => HITS;
    const { input, onSelect } = field();
    fireEvent.change(input, { target: { value: 'news' } });
    await waitFor(() => expect(state()).toBe('results'));
    fireEvent.click(screen.getAllByRole('button', { name: /^Weekend News, / })[0]!);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('guide-search-panel')).toBeNull();
  });
});

describe('guide search hits name a channel as Live TV does (round 5)', () => {
  const tagged = [hit('Evening News', NOW_PLUS(-12 * MINUTE), NOW_PLUS(18 * MINUTE), { channelName: 'US| Alpha HD', channelNumber: 1, ref: { sourceId: 'src1', contentType: 'live', itemId: 'a' } })];

  it('draws the country tag after the name, quiet, and names the channel for screen readers as toasts do (w-a11y-03)', async () => {
    rpc.handlers['epg.search'] = () => tagged;
    panel();
    await waitFor(() => expect(state()).toBe('results'));
    const row = screen.getByTestId('guide-search-hit');
    const tag = within(row).getByTestId('channel-name-tag');
    expect(tag.textContent).toBe('US');
    expect(tag.previousElementSibling!.textContent).toBe('Alpha HD');
    expect(tag.className).toContain('text-fg-subtle');
    expect(within(row).getAllByRole('button', { name: /Alpha HD \(US\)/ }).length).toBeGreaterThan(0);
    expect(within(row).queryAllByRole('button', { name: /US\|/ })).toHaveLength(0);
  });

  it('leaves the tag out with "Hide country tags" on', async () => {
    rpc.handlers['epg.search'] = () => tagged;
    panel({ stripCountryPrefix: true });
    await waitFor(() => expect(state()).toBe('results'));
    const row = screen.getByTestId('guide-search-hit');
    expect(within(row).queryByTestId('channel-name-tag')).toBeNull();
    expect(within(row).getByText('Alpha HD')).toBeTruthy();
    expect(row.textContent).not.toContain('US|');
  });
});
