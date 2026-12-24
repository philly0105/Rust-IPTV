/** What each card of Home draws, and what of it is there in full: for the pointer in a title, for a screen reader in the name. */

import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';
import type { Source } from '@/api/types';

import { installDomStubs, makeSource, rpcMock, settings } from '../../test/harness';
import type { OnNowItem } from '../onAir';
import { channel, live, onAir, spoken } from './fixtures';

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

/** What the room was told of the cards: the picture, or null for its own colour again. */
const lent = vi.hoisted(() => [] as (string | null)[]);
vi.mock('@/shell/ambient', async (orig) => ({
  ...(await orig<typeof import('@/shell/ambient')>()),
  focusRoom: (art: { url?: string | null } | null) => void lent.push(art && (art.url ?? '')),
}));

const { queryClient } = await import('@/api/query');
const { ChannelCard, ContinueCard, NameCard, SourceCard, joinList } = await import('../cards');
const { OnNow } = await import('../OnNow');
const { useImportProgressStore } = await import('@/features/sources/lib/progress');

const rail = { 'data-rail-card': '', tabIndex: 0 } as const;

function wrap(node: React.ReactNode) {
  queryClient.clear();
  queryClient.setDefaultOptions({ queries: { retry: false, gcTime: Infinity } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

/** One tile of On now. */
function Tile({ name, programme = 'NFL Live', number, sourceName }: { name: string; programme?: string; number?: number; sourceName?: string }) {
  const of = channel(live('c1'), name, number ? { number } : {});
  const item: OnNowItem = { ref: of.ref, name, channel: of, programme: onAir(programme).now!, progress: 0.4, left: 41 };
  return <OnNow items={[item]} loaded columns={1} limit={1} sourceName={() => sourceName} play={() => undefined} />;
}
const tile = () => within(screen.getByTestId('dashboard-rail-on-now')).getByRole('button');

beforeAll(installDomStubs);
beforeEach(() => {
  rpcMock.reset();
  rpcMock.handlers['settings.get'] = () => settings();
  useImportProgressStore.setState({ bySource: {}, cancelling: {} });
});
afterEach(cleanup);

/** A channel's name as it is drawn: the name, then the quiet tag. */
function drawn(card: HTMLElement): string[] {
  const tag = card.querySelector('[data-testid=channel-name-tag]');
  return tag ? [tag.previousElementSibling!.textContent!, tag.textContent!] : [];
}
/** The hover text of the element a text stands in. */
const hover = (el: HTMLElement) => el.closest('[title]')?.getAttribute('title');

describe('a channel, by its name as Live TV shows it', () => {
  it('the country tag comes after the name, quiet; the name as the provider writes it is the hover text', async () => {
    wrap(
      <>
        <ChannelCard rail={rail} name="US| ESPN HD" now="NFL Live" onPlay={vi.fn()} />
        <Tile name="US| CBS HD" />
      </>,
    );
    for (const [card, name] of [[screen.getAllByRole('button')[0]!, 'ESPN'], [tile(), 'CBS']] as const) {
      await waitFor(() => expect(drawn(card)).toEqual([`${name} HD`, 'US']));
      const tag = card.querySelector<HTMLElement>('[data-testid=channel-name-tag]')!;
      expect(tag.className).toContain('text-fg-subtle');
      expect(hover(tag)).toBe(`US| ${name} HD`);
      expect(spoken(card.getAttribute('aria-label'))).toContain(`Play ${name} HD (US), NFL Live`);
      // Not on the button: there a screen reader says it after the name.
      expect(card.closest('[title]')).toBeNull();
    }
  });

  it('with several sources both say which, the tile on hover', () => {
    wrap(
      <>
        <ChannelCard rail={rail} name="US| ESPN HD" sourceName="Northwind Premium" onPlay={vi.fn()} />
        <Tile name="US| CBS HD" sourceName="Northwind Premium" />
      </>,
    );
    const card = screen.getAllByRole('button')[0]!;
    expect(hover(within(card).getByText('Northwind Premium'))).toBe('Northwind Premium');
    expect(spoken(card.getAttribute('aria-label'))).toBe('Play ESPN HD (US), Northwind Premium');
    expect(hover(tile().querySelector<HTMLElement>('[data-testid=channel-name-tag]')!)).toBe('US| CBS HD · Northwind Premium');
    expect(spoken(tile().getAttribute('aria-label'))).toMatch(/Northwind Premium$/);
  });

  it('with "Hide country tags" on, neither shows one', async () => {
    rpcMock.handlers['settings.get'] = () => settings({ stripCountryPrefix: true });
    wrap(
      <>
        <ChannelCard rail={rail} name="US| ESPN HD" onPlay={vi.fn()} />
        <Tile name="US| CBS HD" />
      </>,
    );
    const card = screen.getAllByRole('button')[0]!;
    await waitFor(() => expect(spoken(card.getAttribute('aria-label'))).toBe('Play ESPN HD'));
    for (const c of [card, tile()]) {
      expect(c.querySelector('[data-testid=channel-name-tag]')).toBeNull();
      expect(c.textContent).not.toMatch(/US\|| US/);
    }
    expect(tile().textContent).toContain('CBS HD');
  });
});

describe('a channel without a picture', () => {
  it('has a card of its own, in its colour and with its number, not a blank frame', () => {
    wrap(
      <>
        <ChannelCard rail={rail} name="ESPN HD" number={206} now="NFL Live" nowProgress={0.4} onPlay={vi.fn()} />
        <Tile name="CBS HD" number={6} />
      </>,
    );
    for (const [card, number] of [[screen.getAllByRole('button')[0]!, '206'], [tile(), '6']] as const) {
      const ident = card.querySelector<HTMLElement>('[data-ident]')!;
      expect(ident.textContent).toBe(number);
      expect(ident.style.background).toContain('radial-gradient');
      // Drawn, not read: the name of the button says all of it.
      expect(ident.closest('[aria-hidden]')).not.toBeNull();
    }
  });

  it('two channels have two colours, and one has the same on every card', () => {
    wrap(
      <>
        <ChannelCard rail={rail} name="ESPN HD" now="NFL Live" onPlay={vi.fn()} />
        <ChannelCard rail={rail} name="CBS HD" now="NFL Live" onPlay={vi.fn()} />
        <Tile name="CBS HD" />
      </>,
    );
    const [espn, cbs, small] = [...document.querySelectorAll<HTMLElement>('[data-ident]')].map((i) => i.style.background);
    expect(espn).not.toBe(cbs);
    expect(small).toBe(cbs);
  });
});

describe('cut lines in full on hover (L3-visual-12)', () => {
  it('a programme, a channel, an episode and a source', () => {
    wrap(
      <>
        <ChannelCard rail={rail} name="Harbor News International HD" now="The Evening Bulletin With Extended Weather" onPlay={vi.fn()} />
        <Tile name="CBS HD" programme="The Late Bulletin With Extended Weather" />
        <ContinueCard rail={rail} title="Harbor Nine" episode="S2 E4 · A Remarkably Long Episode Title" ariaLabel="Resume Harbor Nine" onPlay={vi.fn()} menu={[]} />
        <SourceCard rail={rail} source={makeSource('s9', { name: 'A Provider Name Long Enough To Truncate' })} />
      </>,
    );
    for (const text of ['Harbor News International HD', 'The Evening Bulletin With Extended Weather', 'The Late Bulletin With Extended Weather', 'S2 E4 · A Remarkably Long Episode Title', 'A Provider Name Long Enough To Truncate']) {
      // A channel's name is drawn in parts ("Harbor News International" + " HD") under one titled
      // span; the text found is its screen-reader copy inside that span.
      expect(hover(screen.getByText(text)), text).toBe(text);
    }
    expect(screen.getByTestId('source-card-caption').getAttribute('title')).toBeTruthy();
  });
});

it('what a provider wrote keeps its own writing direction, at the side the page is read from', () => {
  wrap(
    <>
      <ChannelCard rail={rail} name="Harbor News" now="Morning Bulletin" onPlay={vi.fn()} />
      <ChannelCard rail={rail} name="City FM" sourceName="Night Portal" onPlay={vi.fn()} />
      <Tile name="CBS" programme="Match Day" />
      <ContinueCard rail={rail} title="Paper Moons" ariaLabel="Resume Paper Moons" onPlay={vi.fn()} menu={[]} />
      <SourceCard rail={rail} source={makeSource('s9', { name: 'Backup' })} />
    </>,
  );
  for (const text of ['Harbor News', 'Morning Bulletin', 'City FM · Night Portal', 'Night Portal', 'CBS', 'Match Day', 'Paper Moons', 'Backup']) {
    const line = document.querySelector<HTMLElement>(`[title="${text}"]`);
    expect(line?.getAttribute('dir'), text).toBe('auto');
    expect(line!.className, text).toContain('text-match-parent');
  }
});

it('facts in a name are joined as the language joins them, each kept in its own direction', () => {
  const iso = (x: string) => `\u2068${x}\u2069`;
  expect(joinList(['120 channels', false, undefined, '', '40 movies'], 'en')).toBe(`${iso('120 channels')}, ${iso('40 movies')}`);
  for (const lng of ['ru', 'fr', 'ko', 'tr', 'de']) expect(joinList(['a', 'b'], lng)).toBe(`${iso('a')}, ${iso('b')}`);
  for (const lng of ['ja', 'zh-TW']) expect(joinList(['a', 'b'], lng)).toBe(`${iso('a')}、${iso('b')}`);
  // Arabic: its comma, no "and", and the year on its own so it stays in place.
  expect(joinList(['مصدر', 2019], 'ar')).toBe(`${iso('مصدر')}، ${iso('2019')}`);
  expect(joinList([2019], 'ary')).toBe(iso('2019'));
  // Parts without letters or digits stay bare: the search page finds its own mark again that way.
  expect(joinList(['·', '·'], 'en')).toBe('·, ·');
  expect(joinList([], 'en')).toBe('');
});

describe('a half-watched title', () => {
  function card(art: { posterUrl?: string; backdropUrl?: string }) {
    wrap(<ContinueCard rail={rail} title="Harbor Lights" left="1h left" progress={0.3} sourceId="s1" ariaLabel="Resume Harbor Lights" onPlay={vi.fn()} menu={[]} {...art} />);
    return screen.getByRole('button');
  }

  it('without any picture shows its initials, as its poster does, not a blank frame', () => {
    const el = card({});
    expect(el.querySelector('[data-poster-fallback]')?.textContent).toBe('HL');
    expect(el.querySelector('[role="progressbar"]')!.closest('[aria-hidden]')).not.toBeNull();
    expect(spoken(el.getAttribute('aria-label'))).toBe('Resume Harbor Lights, 1h left');
  });

  it('with only a poster stands it upright over its own colours; a wide picture fills the frame', () => {
    const pictures = (el: HTMLElement) => [...el.querySelectorAll('img')].map((i) => decodeURIComponent(i.getAttribute('src')!));
    let el = card({ posterUrl: 'https://img.test/p.jpg' });
    // Twice the one poster: soft and large behind, whole in front.
    expect(pictures(el)).toEqual([expect.stringContaining('https://img.test/p.jpg'), expect.stringContaining('https://img.test/p.jpg')]);
    expect(el.querySelector('[data-poster-fallback]')).toBeNull();
    cleanup();
    el = card({ posterUrl: 'https://img.test/p.jpg', backdropUrl: 'https://img.test/b.jpg' });
    expect(pictures(el)).toEqual([expect.stringContaining('https://img.test/b.jpg')]);
  });
});

describe('a source (L2-sources-home-4, L2-sources-home-9)', () => {
  const card = (over: Partial<Source> = {}) => wrap(<SourceCard rail={rail} source={makeSource('big', { name: 'Big Xtream', ...over })} />);

  it('is named first, then says its kind; the initials on it are decoration', () => {
    card();
    const link = screen.getByRole('link', { name: /^Big Xtream, Xtream/ });
    expect(within(link).getByText('BX').getAttribute('aria-hidden')).toBe('true');
  });

  it('groups large counts with the locale formatter', () => {
    card({ channelCount: 19500, movieCount: 60000, seriesCount: 8000 });
    expect(screen.getByTestId('source-card-caption').textContent).toContain('19,500 channels');
    expect(screen.getByTestId('source-card-caption').textContent).toContain('60,000 movies');
  });

  it('shows the running import, not "Nothing imported yet", and goes back to counts once it ends', () => {
    act(() => useImportProgressStore.getState().apply({ sourceId: 'big', phase: 'parsing', done: 50, total: 200 }));
    card({ channelCount: 0, movieCount: 0, seriesCount: 0 });
    const caption = () => spoken(screen.getByTestId('source-card-caption').textContent);
    expect(caption()).toBe('Reading the playlist, 25%');
    expect(screen.getByTestId('source-card-progress')).toBeTruthy();
    act(() => useImportProgressStore.getState().apply({ sourceId: 'big', phase: 'fetching', done: 1_050_283 }));
    // Bytes with no total: the phase alone, over an indeterminate bar.
    expect(caption()).toBe('Downloading');
    act(() => useImportProgressStore.getState().apply({ sourceId: 'big', phase: 'done', done: 0 }));
    expect(caption()).toBe('Nothing imported yet');
    expect(screen.queryByTestId('source-card-progress')).toBeNull();
  });
});

describe('a show by its name', () => {
  const show = { ref: { sourceId: 's1', contentType: 'series' as const, itemId: 'v1' }, title: 'Harbor Nine', categoryId: '1', backdropUrl: 'http://p/harbor.jpg' };
  const card = () => screen.getByRole('link', { name: /Harbor Nine/ });
  beforeEach(() => void (lent.length = 0));

  it('lends the room its colour while it is pointed at', () => {
    wrap(<NameCard rail={rail} show={show} />);
    fireEvent.pointerEnter(card(), { pointerType: 'mouse' });
    expect(lent).toEqual(['http://p/harbor.jpg']);
    fireEvent.pointerLeave(card());
    expect(lent).toEqual(['http://p/harbor.jpg', null]);
  });

  it('opened, it goes with its row, and the room has its own colour again', () => {
    const { unmount } = wrap(<NameCard rail={rail} show={show} />);
    fireEvent.pointerEnter(card(), { pointerType: 'mouse' });
    unmount();
    expect(lent).toEqual(['http://p/harbor.jpg', null]);
  });

  it('a card nobody points at takes no colour from one that somebody does', () => {
    const { unmount } = wrap(<NameCard rail={rail} show={show} />);
    unmount();
    expect(lent).toEqual([]);
  });
});
