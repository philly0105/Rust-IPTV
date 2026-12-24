/** A saved channel, movie or show on its line (EntryLine) and a channel's tile: what they say, and what a press does. */

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ContentType } from '@/api/types';

import { ChannelTile } from '../components/ChannelTile';
import { EntryLine, type EntryLineProps } from '../components/EntryLine';
import { I18nWrap, installDomStubs } from './harness';

vi.mock('@/api/transport', () => ({
  rpc: async () => undefined,
  rpcRaw: async () => undefined,
  isDesktop: false,
  RpcError: class RpcError extends Error {},
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));
vi.mock('@/features/player', async () => (await import('./harness')).playerModule);

beforeAll(installDomStubs);
afterEach(cleanup);

const nothing = () => undefined;

function line(contentType: ContentType, title: string, over: Partial<EntryLineProps> = {}) {
  render(
    <I18nWrap>
      <EntryLine
        entryKey="k"
        entryRef={{ sourceId: 's1', contentType, itemId: 'i1' }}
        snapshot={{ title, contentType }}
        strip={false}
        busy={false}
        removeLabel="Remove it"
        onRemove={nothing}
        onOpen={nothing}
        onMenu={nothing}
        {...over}
      />
    </I18nWrap>,
  );
  return screen.getByTestId('entry-row');
}

/** What a screen reader says after a button's name. */
const described = (el: HTMLElement) =>
  (el.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .filter(Boolean)
    .join(', ');

const NOW = { title: 'Evening Bulletin', progress: 2 / 3, minutesLeft: 10 };

describe("a line's buttons", () => {
  for (const type of ['live', 'movie'] as const) {
    it(`${type}: each has a name, and none is a Tab stop: that is the line around them`, () => {
      line(type, 'BBC One');
      const buttons = screen.getAllByRole('button');
      expect(buttons).toHaveLength(3);
      for (const b of buttons) {
        expect((b.getAttribute('aria-label') ?? b.textContent ?? '').trim(), b.outerHTML).not.toBe('');
        expect(b.tabIndex).toBe(-1);
      }
    });
  }

  it('the picture is part of the one that opens it, so a press on it plays the channel', () => {
    const onOpen = vi.fn();
    const row = line('live', 'BBC One', { onOpen });
    const open = within(row).getByRole('button', { name: 'Play BBC One' });
    fireEvent.click(open.firstElementChild!);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('a right click opens the menu at the pointer, the menu button at itself', () => {
    const onMenu = vi.fn();
    const row = line('movie', 'Heat', { onMenu });
    fireEvent.contextMenu(row, { clientX: 40, clientY: 60 });
    expect(onMenu).toHaveBeenLastCalledWith({ x: 40, y: 60 });
    fireEvent.click(within(row).getByRole('button', { name: 'Actions for Heat' }));
    expect(onMenu).toHaveBeenCalledTimes(2);
  });

  it('Remove is there for the mouse and the keyboard; a finger has it in the menu', () => {
    const onRemove = vi.fn();
    line('movie', 'Heat', { onRemove });
    const remove = screen.getByRole('button', { name: 'Remove it' });
    expect(remove.className).toContain('pointer-coarse:hidden');
    expect(remove.className).toContain('group-hover/row:opacity-100');
    expect(remove.className).toContain('in-focus-visible:opacity-100');
    fireEvent.click(remove);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});

describe('what a line says', () => {
  it('a channel: what is on it now and how long that still runs, also for a screen reader', () => {
    const row = line('live', 'UK| BBC One', { now: NOW, source: 'Home portal', added: 'Added 3 days ago' });
    // The provider's prefix is a quiet tag after the name.
    expect(within(row).getByTestId('channel-name-tag').textContent).toBe('UK');
    const play = within(row).getByRole('button', { name: 'Play BBC One (UK)' });
    expect(described(play)).toBe('Evening Bulletin · Home portal · Added 3 days ago, 10m left');
    // The programme's time, not the user's, so the bar is the quiet one.
    const bar = row.querySelector('[role="progressbar"]')!;
    expect(bar.getAttribute('aria-valuenow')).toBe('67');
    expect(bar.firstElementChild!.className).toContain('bg-fg-subtle');
  });

  it('a channel the guide knows nothing of says what it is; one it has not answered for says nothing yet', () => {
    expect(within(line('live', 'BBC One', { now: null })).getByText('Live channel')).toBeTruthy();
    cleanup();
    expect(within(line('radio', 'Kiss FM', { now: null })).getByText('Radio')).toBeTruthy();
    cleanup();
    const row = line('live', 'BBC One', { now: undefined });
    expect(within(row).queryByText('Live channel')).toBeNull();
    expect(row.querySelector('[role="progressbar"]')).toBeNull();
  });

  it('a movie or a show: its cleaned name, isolated for mixed scripts, what it is, and its year', () => {
    const row = line('movie', 'EN - The Matrix (1999) [4K]', { added: 'Added 3 days ago' });
    const name = within(row).getByText('The Matrix');
    expect(name.getAttribute('dir')).toBe('auto');
    expect(name.className).toContain('text-match-parent');
    expect(row.textContent).toContain('Movie · 1999 · Added 3 days ago');
    expect(screen.queryByText(/EN - The Matrix/)).toBeNull();
    cleanup();
    expect(within(line('series', '|FR| Le Bureau FHD')).getByText('Le Bureau')).toBeTruthy();
    cleanup();
    // A channel keeps its whole name, quality word included.
    expect(line('live', 'US: News HD').textContent).toContain('News HD');
  });

  it("without a year in the name, a movie says the provider's own line; the dot between two facts is only drawn with both", () => {
    const row = line('movie', 'Heat', { snapshot: { title: 'Heat', contentType: 'movie', subtitle: '2019' } });
    expect(row.textContent).toContain('Movie · 2019');
    cleanup();
    expect(line('movie', 'Heat').textContent).toContain('Movie');
    expect(screen.queryByText(/·/)).toBeNull();
  });

  it('a title left half-watched: how far it was watched and what is left, in the bar of the user’s own progress', () => {
    const row = line('movie', 'EN - Black Harbor (2026) [4K]', { resume: { progress: 0.1, minutesLeft: 90, at: '10:00' } });
    const go = within(row).getByRole('button', { name: 'Continue Black Harbor at 10:00' });
    expect(described(go)).toBe('Movie · 2026, 1h 30m left');
    const bar = row.querySelector('[role="progressbar"]')!;
    expect(bar.getAttribute('aria-valuenow')).toBe('10');
    expect(bar.firstElementChild!.className).toMatch(/(^|\s)bg-fg(\s|$)/);
  });

  it('a title of unknown length says where it stopped, and has no bar', () => {
    const row = line('movie', 'Heat', { resume: { progress: undefined, minutesLeft: undefined, at: '30:00' } });
    expect(row.textContent).toContain('Movie · Stopped at 30:00');
    expect(row.querySelector('[role="progressbar"]')).toBeNull();
  });

  it('a show names the episode it goes back to', () => {
    const row = line('series', 'Dark', { resume: { progress: 0.5, minutesLeft: 25, at: '25:00', episode: 'S01E02 Lies' } });
    expect(row.textContent).toContain('Show · S01E02 Lies');
  });
});

describe("a channel's tile", () => {
  const tile = (over: Partial<Parameters<typeof ChannelTile>[0]> = {}) =>
    render(
      <I18nWrap>
        <ChannelTile entryKey="k" channel={{ sourceId: 's1', contentType: 'live', itemId: 'i1' }} snapshot={{ title: 'BBC One', contentType: 'live' }} now={NOW} strip={false} current={false} busy={false} onOpen={nothing} onMenu={nothing} {...over} />
      </I18nWrap>,
    );
  const words = (el: HTMLElement) => (el.getAttribute('aria-label') ?? '').replace(/[\u2068\u2069]/g, '');

  it('says in its name what is on and how long that still runs', () => {
    tile();
    const [play, menu] = screen.getAllByRole('button');
    expect(words(play!)).toBe('Play BBC One, Evening Bulletin, 10m left');
    expect(words(menu!)).toBe('Actions for BBC One');
    expect([play!.tabIndex, menu!.tabIndex]).toEqual([-1, -1]);
  });

  it('names its source where another channel here has the same name', () => {
    tile({ source: 'Backup list' });
    expect(screen.getByText('Backup list')).toBeTruthy();
    expect(words(screen.getAllByRole('button')[0]!)).toContain('Backup list');
  });

  it('says that the guide has nothing, once it has answered', () => {
    tile({ now: null });
    expect(screen.getByText('No guide data')).toBeTruthy();
    cleanup();
    tile({ now: undefined });
    expect(screen.queryByText('No guide data')).toBeNull();
  });
});
