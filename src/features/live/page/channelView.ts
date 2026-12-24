/** What a card or a line of Live says about its channel, worked out once for both. */

import type { TFunction } from 'i18next';

import type { Channel, EpgNowNext, EpgProgram, ItemKey, SourceKind } from '@/api/types';
import { timeLeftText } from '@/lib/timeLeft';

import { plainChannelName } from '../lib/channelName';
import { hasUsableArchive, isValidProgram, minutesLeft, ms, programProgress, shiftNowNext } from '../lib/epgTime';

/** How a channel is drawn, whichever shape it takes. */
export interface ChannelViewProps {
  /** `useTranslation('live')`'s, the language and its list separator, read once for the whole list. */
  t: TFunction<'live'>;
  language: string;
  separator: string;
  /** Its place in the list it is in. */
  index: number;
  /** Undefined while its page is on its way. */
  channel: Channel | undefined;
  nowNext: EpgNowNext | undefined;
  favorite: boolean;
  playing: boolean;
  /** It asks for the PIN: a lock beside its name, and its programmes stay back. */
  locked: boolean;
  /** The one of its list that Tab stops at. */
  tabbable: boolean;
  now: number;
  /** `settings.epgOffsetMinutes`. */
  offset: number;
  /** `settings.stripCountryPrefix`. */
  strip: boolean;
  /** Its source's kind: whether what has been on can be played. */
  kind: SourceKind | undefined;
  /** Its group's name, where the list mixes several. */
  group?: string | undefined;
  /** What is on is still being read, so it is too early to say that the guide has nothing. */
  guidePending?: boolean;
  /** A portal whose guide is not answering. */
  guideDown?: boolean;
  /** `double`: the second press of a double click. */
  onActivate(index: number, how: 'click' | 'double'): void;
  onFavorite(index: number): void;
  onMenu(pos: { x: number; y: number }, index: number): void;
}

/** What the page knows and does, the same for every list on it. */
export interface LiveShared {
  t: TFunction<'live'>;
  language: string;
  separator: string;
  now: number;
  offset: number;
  strip: boolean;
  /** `itemKey` of the channel on air. */
  playing: ItemKey | null;
  /** `settings.openStreamOnDoubleClick`. */
  openOnDoubleClick: boolean;
  /** Which channels ask for the PIN is still being read: programmes stay back until it is known. */
  locksPending: boolean;
  locked(channel: Channel): boolean;
  kind(channel: Channel): SourceKind | undefined;
  /** The heart as it stands: a press that is on its way wins over what was read. */
  favorite(channel: Channel, stored: boolean): boolean;
  /** The list is the favorites: a heart on every line would tell none from another. */
  allFavorites?: boolean;
  play(channel: Channel, nowNext: EpgNowNext | undefined): void;
  toggleFavorite(channel: Channel, favorite: boolean): void;
  openMenu(pos: { x: number; y: number }, at: ChannelAt): void;
}

/** What is on, at the times the app shows. */
export interface OnAir {
  cur: EpgProgram | undefined;
  next: EpgProgram | undefined;
  /** 0..1 of `cur` gone by, and the whole minutes left of it. */
  progress: number;
  left: number;
}

const NOTHING: OnAir = { cur: undefined, next: undefined, progress: 0, left: 0 };

export function onAir(nowNext: EpgNowNext | undefined, now: number, offset: number, locked = false): OnAir {
  // A locked channel's programmes wait for the PIN, like its stream.
  const shown = locked ? undefined : shiftNowNext(nowNext, offset);
  if (!shown) return NOTHING;
  // A programme with unreadable times would read as on air since 1970.
  const cur = shown.now && isValidProgram(shown.now) ? shown.now : undefined;
  const next = shown.next && isValidProgram(shown.next) && ms(shown.next.start) > now ? shown.next : undefined;
  return { cur, next, progress: cur ? programProgress(cur, now) : 0, left: cur ? minutesLeft(cur, now) : 0 };
}

interface Words {
  favorite: string;
  locked: string;
  playing: string;
  onNow: string;
  noGuide: string;
  guideDown: string;
  archive: string;
  more: string;
  counted: Map<string, string>;
}

/** Per `t`, which is a new function in a new language: a screen of rows asks for each word once, not once each. */
const wordsOf = new WeakMap<TFunction<'live'>, Words>();

export function words(t: TFunction<'live'>): Words {
  let w = wordsOf.get(t);
  if (!w) {
    w = {
      favorite: t('favorite'),
      locked: t('locked'),
      playing: t('playingNow'),
      onNow: t('player:nowPlaying'),
      noGuide: t('noGuideShort'),
      guideDown: t('guideNotAnswering'),
      archive: t('archive'),
      more: t('common:moreActions'),
      counted: new Map(),
    };
    wordsOf.set(t, w);
  }
  return w;
}

/** "19m left". */
export function leftText(t: TFunction<'live'>, language: string, minutes: number): string {
  const { counted } = words(t);
  const key = `left ${minutes}`;
  let text = counted.get(key);
  if (text === undefined) counted.set(key, (text = timeLeftText(minutes, t, language)));
  return text;
}

/** "Catch-up: 7 days", or that there is some; undefined for a channel with none that plays here. */
export function archiveText(t: TFunction<'live'>, channel: Channel, kind: SourceKind | undefined): string | undefined {
  if (!hasUsableArchive(channel, kind)) return undefined;
  const w = words(t);
  const hours = channel.archive?.durationHours;
  if (!hours) return w.archive;
  const count = Math.max(1, Math.round(hours / 24));
  const key = `archive ${count}`;
  let text = w.counted.get(key);
  if (text === undefined) w.counted.set(key, (text = t('archiveDays', { count })));
  return text;
}

/**
 * The name a screen reader gives the channel's button: number, name, group, and what the marks and
 * the picture show. Named as it is drawn ("ESPN HD (US)"), not "US pipe ESPN HD".
 */
export function channelViewName(p: ChannelViewProps, channel: Channel, cur: EpgProgram | undefined): string {
  const { t } = p;
  const w = words(t);
  return [
    channel.number !== undefined ? `${channel.number}` : '',
    plainChannelName(channel.name, p.strip),
    p.group ? plainChannelName(p.group, false) : '',
    p.favorite ? w.favorite : '',
    p.locked ? w.locked : '',
    cur ? t('nowShowing', { title: cur.title }) : '',
    p.playing ? w.playing : '',
  ]
    .filter(Boolean)
    .join(p.separator);
}

/** What the page needs of a card or line it finds by its element (the keys act on what has focus). */
export interface ChannelAt {
  channel: Channel;
  nowNext: EpgNowNext | undefined;
  favorite: boolean;
}

const elements = new WeakMap<Element, ChannelAt>();

/** Notes what an element shows; a ref callback of a card or line. */
export function noteChannel(el: Element | null, at: ChannelAt): void {
  if (el) elements.set(el, at);
}

/** The channel of the card or line `el` is in, if any; an opened card's own buttons count as the card. */
export function channelAt(el: EventTarget | null): ChannelAt | undefined {
  if (!(el instanceof Element)) return undefined;
  const row = el.closest('[data-row-index]') ?? el.closest('[data-open-cell]')?.querySelector('[data-row-index]');
  return row ? elements.get(row) : undefined;
}

/** Whether a channel keeps a place for its programme: the guide has not answered, and nothing else would stand there. */
export function awaitsGuide(p: Pick<ChannelViewProps, 'guidePending' | 'nowNext' | 'locked'>, channel: Channel): boolean {
  return !!p.guidePending && !p.nowNext && !p.locked && !channel.isRadio;
}
