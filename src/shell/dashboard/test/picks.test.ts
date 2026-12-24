import { describe, expect, it } from 'vitest';

import { itemKey, type EpgProgram, type ItemRef } from '@/api/types';

import { buildPicks, pickOnShow, PICK_LIMIT, type HomePick, type PickSources } from '../picks';
import { channel, favorite, film, half, live, movie, radio, saved, seen, series, show } from './fixtures';

const NOTHING: PickSources = {
  playing: null,
  half: [],
  offerHalf: true,
  favorites: [],
  saved: [],
  recent: [],
  arrivals: [],
  channels: [],
  airing: new Map(),
  sources: new Set(['s1', 's2']),
  locked: () => false,
};
const from = (over: Partial<PickSources>): PickSources => ({ ...NOTHING, ...over });

/** What each of these channels airs; `icon` when the programme has a picture. */
const airing = (...on: [ref: ItemRef, title: string, icon?: string][]): ReadonlyMap<string, EpgProgram> =>
  new Map(on.map(([ref, title, icon]) => [itemKey(ref), { channelId: ref.itemId, title, start: '2026-10-12T20:00:00Z', end: '2026-10-12T21:00:00Z', ...(icon ? { icon } : {}) }]));

const names = (picks: readonly HomePick[]) => picks.map((p) => (p.kind === 'live' ? (p.programme?.title ?? p.name) : p.name));
const offer = (over: Partial<PickSources>) => names(buildPicks(from(over)).picks);

describe('what the top of Home offers, in order', () => {
  it('one of each kind first, then more of what is theirs, then what is new', () => {
    const c = [1, 2, 3, 4].map((n) => live(`c${n}`));
    const all = from({
      half: [half(movie('h1'), 'Half One'), half(movie('h2'), 'Half Two')],
      favorites: [favorite(c[0]!, 'One'), favorite(c[1]!, 'Two')],
      saved: [saved(movie('s1'), 'Saved')],
      recent: [seen(c[2]!, 'Three')],
      arrivals: [film(movie('n1'), 'New')],
      airing: airing([c[0]!, 'On One'], [c[1]!, 'On Two'], [c[2]!, 'On Three']),
    });
    expect(names(buildPicks(all).picks)).toEqual(['Half One', 'On One', 'Saved', 'On Two', 'New', 'On Three']);
    // With room for more, the next one half-watched.
    expect(names(buildPicks(all, undefined, 8).picks)).toEqual(['Half One', 'On One', 'Saved', 'On Two', 'New', 'On Three', 'Half Two']);
  });

  it('what plays comes first, known to Home or not', () => {
    const playing = { ref: live('x'), isLive: true, title: 'Zapped To' };
    expect(offer({ playing, half: [half(movie('h1'), 'Half')] })).toEqual(['Zapped To', 'Half']);
    const [film1, other] = buildPicks(from({ playing: { ref: movie('h2'), isLive: false, title: 'Half Two' }, half: [half(movie('h1'), 'Half One'), half(movie('h2'), 'Half Two')] })).picks;
    // It keeps what is known of it: where it was left.
    expect(film1).toMatchObject({ name: 'Half Two', position: { positionSeconds: 1200 } });
    expect(other).toMatchObject({ name: 'Half One' });
  });

  it('a past programme that plays is offered as itself, without what is on that channel now', () => {
    const archive = { title: 'Last Night', start: '2026-10-11T20:00:00Z' };
    const all = from({
      playing: { ref: live('c1'), isLive: false, title: 'News 24', archive },
      favorites: [favorite(live('c1'), 'News 24'), favorite(live('c2'), 'Sport 1')],
      airing: airing([live('c1'), 'Morning Bulletin', 'https://img.test/p.jpg'], [live('c2'), 'Cup Final', 'https://img.test/p.jpg']),
    });
    const { picks } = buildPicks(all);
    expect(picks).toHaveLength(2);
    expect(picks[0]).toMatchObject({ kind: 'live', name: 'News 24', archive });
    expect(picks[0]).toMatchObject({ programme: undefined, picture: undefined });
    // One that failed to play is not offered: the channel is, with what is on it now.
    expect(names(buildPicks({ ...all, playing: { ...all.playing!, failed: true } }, { picks, chosen: itemKey(live('c1')) }).picks)).toEqual(['Morning Bulletin', 'Cup Final']);
    // Stopped, it is about what is on again, in its place; or about the channel, when no list has it.
    expect(names(buildPicks({ ...all, playing: null }, { picks, chosen: itemKey(live('c1')) }).picks)).toEqual(['Morning Bulletin', 'Cup Final']);
    const { held } = buildPicks({ ...NOTHING }, { picks, chosen: itemKey(live('c1')) });
    expect(held).toMatchObject({ name: 'News 24' });
    expect(held).toMatchObject({ archive: undefined });
  });

  it('the episode that plays, for a show nothing is known of', () => {
    const { picks } = buildPicks(from({ playing: { ref: series('s'), isLive: false, title: 'Harbor', episodeId: 'e7' } }));
    expect(picks).toEqual([{ kind: 'title', key: itemKey(series('s')), ref: series('s'), name: 'Harbor', episodeId: 'e7' }]);
  });

  it(`never more than ${PICK_LIMIT}`, () => {
    const many = Array.from({ length: 20 }, (_, i) => live(`c${i}`));
    const picks = buildPicks(from({ favorites: many.map((r) => favorite(r, r.itemId)), airing: airing(...many.map((r): [ItemRef, string] => [r, r.itemId])) })).picks;
    expect(picks).toHaveLength(PICK_LIMIT);
    expect(new Set(picks.map((p) => p.key)).size).toBe(PICK_LIMIT);
  });

  it('a channel with a picture of its programme before one without', () => {
    expect(
      offer({
        favorites: [favorite(live('c1'), 'One'), favorite(live('c2'), 'Two')],
        airing: airing([live('c1'), 'Plain'], [live('c2'), 'Pictured', 'https://img.test/p.jpg']),
      }),
    ).toEqual(['Pictured', 'Plain']);
  });

  it('a new title needs a picture, one with a wide picture first', () => {
    expect(
      offer({
        arrivals: [film(movie('a'), 'Bare', { posterUrl: undefined }), film(movie('b'), 'Poster'), show(series('c'), 'Wide', { backdropUrl: 'https://img.test/w.jpg' })],
      }),
    ).toEqual(['Wide', 'Poster']);
  });

  it('not what they have seen, and nothing twice: not under two names with one picture either', () => {
    expect(
      offer({
        half: [half(movie('m1'), 'Half')],
        saved: [saved(movie('m2'), 'Seen Already', { watched: true }), saved(movie('m1'), 'Half'), saved(movie('m3'), 'Saved')],
        arrivals: [film(movie('m3'), 'Saved'), film(movie('m4'), 'Twin'), film(movie('m5'), 'Twin 4K', { posterUrl: 'https://img.test/m4.jpg' })],
      }),
    ).toEqual(['Half', 'Saved', 'Twin']);
  });

  it('the channels of the source for someone with none of their own: on air first, else by themselves', () => {
    const channels = [channel(live('c1'), 'One'), channel(live('c2'), 'Two')];
    expect(offer({ channels, airing: airing([live('c2'), 'On Two']) })).toEqual(['On Two', 'One']);
    expect(offer({ channels })).toEqual(['One', 'Two']);
  });

  it('a station is not on air: its favorite is offered for nothing', () => {
    expect(offer({ favorites: [favorite(radio('r1'), 'Jazz FM')], airing: airing([radio('r1'), 'Night Jazz']) })).toEqual([]);
  });

  it('the title without the year and tags of an older snapshot, and its year', () => {
    const [pick] = buildPicks(from({ saved: [saved(movie('m1'), 'EN - Heat (1995) [4K]')] })).picks;
    expect(pick).toMatchObject({ name: 'Heat', year: 1995 });
  });

  it('a catalog row over a snapshot', () => {
    const [pick] = buildPicks(from({ saved: [saved(movie('m1'), 'heat 1995')], arrivals: [film(movie('m1'), 'Heat (1995)', { titleBase: 'Heat', year: 1995, backdropUrl: 'https://img.test/w.jpg' })] })).picks;
    expect(pick).toMatchObject({ name: 'Heat', year: 1995, picture: 'https://img.test/w.jpg' });
  });
});

describe('while a list is still being asked for', () => {
  const later = { saved: [saved(movie('s1'), 'Saved')], arrivals: [film(movie('n1'), 'New')] };

  it('nothing after it is offered, and more may come', () => {
    expect(buildPicks(from({ half: undefined, ...later }))).toEqual({ picks: [], pending: true, held: undefined });
    const built = buildPicks(from({ half: [half(movie('h1'), 'Half')], saved: undefined, arrivals: later.arrivals }));
    expect(names(built.picks)).toEqual(['Half']);
    expect(built.pending).toBe(true);
  });

  it('a favorite waits for the guide, unless there is no channel to ask about', () => {
    const mine = buildPicks(from({ favorites: [favorite(live('c1'), 'One')], airing: undefined, ...later }));
    expect(mine).toMatchObject({ picks: [], pending: true });
    const none = buildPicks(from({ airing: undefined, ...later }));
    expect(names(none.picks)).toEqual(['Saved', 'New']);
    expect(none.pending).toBe(false);
  });

  it('it is over once enough are found, whatever is still on its way', () => {
    const built = buildPicks(from({ half: [half(movie('h1'), 'Half')], saved: undefined }), undefined, 1);
    expect(built).toMatchObject({ pending: false });
    expect(names(built.picks)).toEqual(['Half']);
  });

  it('and once everything has answered', () => {
    expect(buildPicks(NOTHING)).toEqual({ picks: [], pending: false, held: undefined });
  });
});

describe('what asks for the PIN', () => {
  const lists = { half: [half(movie('h1'), 'Behind It'), half(movie('h2'), 'Open')], saved: [saved(movie('s1'), 'Saved')] };
  const locks = (known: Record<string, boolean | undefined>) => (key: string) => (key in known ? known[key] : false);

  it('is left out, and the next of its kind comes instead', () => {
    expect(offer({ ...lists, locked: locks({ [itemKey(movie('h1'))]: true }) })).toEqual(['Open', 'Saved']);
  });

  it('is left out while it plays, too', () => {
    const playing = { ref: movie('h1'), isLive: false, title: 'Behind It' };
    expect(offer({ playing, ...lists, locked: locks({ [itemKey(movie('h1'))]: true }) })).toEqual(['Open', 'Saved']);
  });

  it('while it is asked, nothing after it is offered', () => {
    const built = buildPicks(from({ ...lists, locked: locks({ [itemKey(movie('s1'))]: undefined }) }));
    expect(names(built.picks)).toEqual(['Behind It']);
    expect(built.pending).toBe(true);
  });

  it('while it is asked about one on show, nothing takes its place', () => {
    const shown = buildPicks(from(lists));
    const again = from({ ...lists, locked: locks({ [itemKey(movie('h1'))]: undefined }) });
    expect(buildPicks(again, { picks: shown.picks, chosen: null })).toMatchObject({ picks: [], pending: true });
  });
});

describe('with Continue watching switched off', () => {
  const lists = {
    offerHalf: false,
    half: [half(movie('h1'), 'Half'), half(movie('s1'), 'Saved And Begun'), half(movie('n1'), 'New And Begun')],
    saved: [saved(movie('s1'), 'Saved And Begun'), saved(movie('s2'), 'Saved')],
    arrivals: [film(movie('n1'), 'New And Begun'), film(movie('n2'), 'New')],
  };

  it('nothing half-watched is offered, whichever list has it; what plays is', () => {
    expect(offer(lists)).toEqual(['Saved', 'New']);
    const { picks } = buildPicks(from({ ...lists, playing: { ref: movie('h1'), isLive: false, title: 'Half' } }));
    expect(names(picks)).toEqual(['Half', 'Saved', 'New']);
    expect(picks[0]).toMatchObject({ position: { positionSeconds: 1200 } });
  });

  it('what was on show half-watched goes, the chosen one too, also before the list has answered', () => {
    const shown = { picks: buildPicks(from({ ...lists, offerHalf: true })).picks, chosen: itemKey(movie('s1')) };
    expect(names(shown.picks)).toEqual(['Half', 'Saved', 'New And Begun', 'Saved And Begun', 'New']);
    expect(names(buildPicks(from(lists), shown).picks)).toEqual(['Saved', 'New']);
    expect(names(buildPicks(from({ ...lists, half: undefined }), shown).picks)).toEqual(['Saved', 'New']);
  });

  it('nothing is offered before it is known what is half-watched', () => {
    expect(buildPicks(from({ ...lists, half: undefined }))).toMatchObject({ picks: [], pending: true });
  });
});

describe('what is on show', () => {
  const first = from({
    half: [half(movie('h1'), 'Half')],
    favorites: [favorite(live('c1'), 'One')],
    arrivals: [film(movie('n1'), 'New')],
    airing: airing([live('c1'), 'Before']),
  });
  const shown = (chosen: string | null = null) => ({ picks: buildPicks(first).picks, chosen });
  const again = (over: Partial<PickSources>, chosen: string | null = null) => buildPicks({ ...first, ...over }, shown(chosen));

  it('keeps its place when the lists change, and says what is on now', () => {
    const { picks } = again({
      half: [half(movie('h9'), 'Newer Half'), half(movie('h1'), 'Half')],
      airing: airing([live('c1'), 'After']),
    });
    expect(names(picks)).toEqual(['Half', 'After', 'New', 'Newer Half']);
  });

  it('keeps what was on while the guide has not answered', () => {
    expect(names(again({ airing: undefined }).picks)).toEqual(['Half', 'Before', 'New']);
    // It has answered, and nothing is on: the channel itself.
    expect(names(again({ airing: airing() }).picks)).toEqual(['Half', 'One', 'New']);
  });

  it('goes with its list, and what starts to play goes in front', () => {
    expect(names(again({ half: [], arrivals: [] }).picks)).toEqual(['Before']);
    expect(names(again({ playing: { ref: movie('n1'), isLive: false, title: 'New' } }).picks)).toEqual(['New', 'Half', 'Before']);
  });

  it('the chosen one stays without a list, and says so; a half-watched one taken off that list goes', () => {
    const key = itemKey(movie('n1'));
    const built = again({ arrivals: [] }, key);
    expect(names(built.picks)).toEqual(['Half', 'Before', 'New']);
    expect(built.held).toMatchObject({ key });
    expect(again({}, key).held).toBeUndefined();
    expect(names(again({ half: [] }, itemKey(movie('h1'))).picks)).toEqual(['Before', 'New']);
  });

  it('nothing from a source that is gone, not even the chosen one, nor what plays', () => {
    const s2 = from({ favorites: [favorite(live('c1', 's2'), 'One')], airing: airing([live('c1', 's2'), 'On']), half: [half(movie('h1'), 'Half')] });
    const was = buildPicks(s2).picks;
    expect(names(was)).toEqual(['Half', 'On']);
    const gone = { ...s2, favorites: [], sources: new Set(['s1']) };
    expect(names(buildPicks(gone, { picks: was, chosen: itemKey(live('c1', 's2')) }).picks)).toEqual(['Half']);
    expect(names(buildPicks({ ...gone, playing: { ref: live('c1', 's2'), isLive: true, title: 'One' } }).picks)).toEqual(['Half']);
  });
});

describe('the one that fills the window', () => {
  const picks = buildPicks(from({ half: [half(movie('h1'), 'Half')], saved: [saved(movie('s1'), 'Saved')] })).picks;

  it('is the chosen one while it is offered, else the first', () => {
    expect(pickOnShow(picks, itemKey(movie('s1')))?.name).toBe('Saved');
    expect(pickOnShow(picks, itemKey(movie('gone')))?.name).toBe('Half');
    expect(pickOnShow(picks, null)?.name).toBe('Half');
    expect(pickOnShow([], null)).toBeUndefined();
  });
});
