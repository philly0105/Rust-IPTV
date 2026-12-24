import { Play, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { ItemRef, ItemSnapshot } from '@/api/types';
import { plainChannelName } from '@/lib/channelName';
import { timeLeftText } from '@/lib/timeLeft';
import { titleOfEntry } from '@/lib/title';
import { joinList } from '@/shell/dashboard/cards';
import { Shot } from '@/shell/Ident';
import { IconButton, Poster, WideArt, useScaledPx } from '@/ui';
import { cn } from '@/ui/cn';
import { ROW_PICTURE } from '@/ui/rows';

import type { DragHandlers, DropSide } from '../hooks/useRowDrag';
import type { NowOn } from '../hooks/useNowOn';
import { MarkedName, type ChannelMark } from './ChannelMarks';
import { LINE_POSTER, SavedLine } from './SavedLine';

/** Where a title was left, when it was. */
export interface EntryResume {
  /** 0..1 of it watched; undefined without a duration. */
  progress: number | undefined;
  minutesLeft: number | undefined;
  /** The clock it stopped at ("30:00"), for a title whose length is not known. */
  at: string;
  /** The episode it goes back to, for a series. */
  episode?: string | undefined;
}

export interface EntryLineProps {
  entryKey: string;
  entryRef: ItemRef;
  snapshot: ItemSnapshot;
  /** What is on a channel now (useNowOn). */
  now?: NowOn | null | undefined;
  /** Said in place of the programme ("Locked"). */
  note?: string | undefined;
  /** The signs beside a channel's name. */
  marks?: readonly ChannelMark[] | undefined;
  /** A channel's number at its provider. */
  number?: number | undefined;
  /** `settings.stripCountryPrefix`. */
  strip: boolean;
  /** Its source, where the page has several. */
  source?: string | undefined;
  /** When it was watched; said first. */
  watched?: string | undefined;
  /** When it was saved; said last. */
  added?: string | undefined;
  resume?: EntryResume | undefined;
  /** Every line begins with a still, so that channels and titles in one list line up. Otherwise a title has its poster. */
  stills?: boolean;
  /** Its place in the user's order. */
  place?: string | undefined;
  twice?: boolean | undefined;
  current?: boolean | undefined;
  busy: boolean;
  drag?: DragHandlers | undefined;
  held?: boolean;
  drop?: DropSide | null;
  onOpen: () => void;
  onMenu: (pos: { x: number; y: number }) => void;
  /** Takes it off the page; the button shows on the line under the pointer or the keyboard. */
  removeLabel: string;
  onRemove: () => void;
}

/** ROW_PICTURE's and LINE_POSTER's widths on the 15 px root. */
const STILL_PX = 112;
const POSTER_PX = 45;

/** On the picture of a line that plays when it is pressed. */
function PlayMark() {
  return (
    <span
      aria-hidden
      className="absolute inset-0 z-1 grid place-items-center bg-black/45 text-white opacity-0 group-hover/row:opacity-100 in-focus-visible:opacity-100 motion-safe:transition-opacity motion-safe:duration-(--duration-fast)"
    >
      <Play size={20} className="translate-x-px fill-current" />
    </span>
  );
}

/** A saved channel, movie or show on a line: in Favorites, Recently watched, a channel list. */
export function EntryLine({ entryKey, entryRef: ref, snapshot, now, note, marks, number, strip, source, watched, added, resume, stills, removeLabel, onRemove, ...line }: EntryLineProps) {
  const { t, i18n } = useTranslation('library');
  const { language } = i18n;
  const still = useScaledPx(STILL_PX);
  const poster = useScaledPx(POSTER_PX);
  const channel = ref.contentType === 'live' || ref.contentType === 'radio';
  const leftText = (minutes: number | undefined) => (minutes === undefined ? undefined : timeLeftText(minutes, t, language));

  let name: string;
  let title: ReactNode;
  let picture: ReactNode;
  let about: readonly ReactNode[];
  if (channel) {
    name = plainChannelName(snapshot.title, strip);
    title = <MarkedName name={snapshot.title} strip={strip} marks={marks} />;
    picture = (
      <Shot still={now?.icon} name={snapshot.title} logo={snapshot.posterUrl} sourceId={ref.sourceId} width={still} className={ROW_PICTURE}>
        <PlayMark />
      </Shot>
    );
    // Nothing until the guide has answered, so the words do not change under the reader.
    about = [note ?? now?.title ?? (now === undefined ? undefined : (snapshot.subtitle ?? t(ref.contentType === 'radio' ? 'typeRadio' : 'typeLive'))), number !== undefined && t('live:channelNumberHit', { number })];
  } else {
    const known = titleOfEntry({ ref, snapshot });
    name = known.title;
    picture = stills ? (
      <span className={ROW_PICTURE}>
        <WideArt title={name} poster={known.posterUrl} sourceId={ref.sourceId} width={still} posterAt="fill">
          {resume && <PlayMark />}
        </WideArt>
      </span>
    ) : (
      <span className={LINE_POSTER}>
        <Poster src={known.posterUrl} sourceId={ref.sourceId} alt="" label={name} aspect="poster" rounded="sm" width={poster} />
        {resume && <PlayMark />}
      </span>
    );
    about = [t(ref.contentType === 'movie' ? 'typeMovie' : 'typeSeries'), known.year ?? (resume?.episode ? undefined : snapshot.subtitle), resume?.episode, resume && resume.minutesLeft === undefined && t('stoppedAt', { time: resume.at })];
  }

  const signs = channel && marks ? marks.map((m) => m.label) : [];
  const play = t('playTitle', { title: name });
  return (
    <SavedLine
      {...line}
      testId="entry-row"
      entryKey={entryKey}
      contentType={ref.contentType}
      name={name}
      title={title}
      picture={picture}
      facts={[watched, ...about, source, added]}
      {...(channel ? { progress: now?.progress, left: leftText(now?.minutesLeft), airing: true } : { progress: resume?.progress, left: leftText(resume?.minutesLeft) })}
      openLabel={channel ? (signs.length > 0 ? joinList([play, ...signs], language) : play) : resume ? t('continueTitle', { title: name, time: resume.at }) : undefined}
      action={
        <IconButton
          size="sm"
          tabIndex={-1}
          label={removeLabel}
          icon={<X aria-hidden size={16} />}
          onClick={onRemove}
          className={cn('pointer-coarse:hidden', 'opacity-0 group-hover/row:opacity-100 in-focus-visible:opacity-100 focus-visible:opacity-100')}
          data-action="remove"
        />
      }
    />
  );
}
