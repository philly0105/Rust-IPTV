/**
 * The top of the guide: the programme that is chosen in the grid under it, billed over its own
 * picture, with what can be done about it. It gives way to the grid once that is scrolled down
 * (`tall`), and then keeps to one line (useTopFrame moves the parts).
 *
 * While the channel plays, the moving picture is the picture. While something else plays, that has
 * a small picture of its own in the corner.
 */

import { Ellipsis, Heart, Maximize2, Play, RotateCcw } from 'lucide-react';
import { memo, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import { sameRef, type Channel, type EpgProgram, type Source } from '@/api/types';
import { ProgramActions } from '@/features/recording';
import HeroStage from '@/features/player/components/HeroStage';
import { timeLeftText } from '@/lib/timeLeft';
import { HeroActions, HeroBackdrop, HeroOpen, HeroText, type HeroArt } from '@/shell/Hero';
import { openPlayer } from '@/shell/playFromShell';
import { usePlaying } from '@/shell/playing';
import { buttonMenuAnchor } from '@/shell/dashboard/cards';
import { Billing, Button, cn, Facts, IconButton, LiveFact, Skeleton } from '@/ui';

import { plainChannelName } from '../lib/channelName';
import { canCatchUp, formatRange, localDayDiff, minutesLeft, ms, programWhen } from '../lib/epgTime';
import { useDisplayPrefs } from '../hooks/useDisplayPrefs';
import { dayName } from './layout';
import { useProgramDescription } from './programDescription';
import { startsIn } from './startsIn';
import { subjectKey, type GuideSubject } from './subject';

/** Its size over a list, and on the one line that is left beside a scrolled grid; on a phone by its own measure. */
const TITLE = { low: 0.68, tall: 0.42 };

/**
 * The picture is never taller than most of the window: the grid's sheet lies over its foot. A channel's
 * logo, for a programme without a picture, keeps clear of the small picture in the corner, and goes
 * where the buttons take its place. A phone has no shade under the one line that is left, so there the
 * picture itself steps back.
 */
const ART = cn(
  'h-[min(72vh,56.25vw)] max-sm:h-[74vw]',
  'sm:group-data-corner/top:[&_[data-ident]>span]:end-[calc(var(--page-gutter)+21rem)]',
  'motion-safe:[&_[data-ident]>span]:transition-opacity group-data-tall/top:[&_[data-ident]>span]:opacity-0',
  'motion-safe:transition-opacity motion-safe:duration-(--duration-slow) max-sm:group-data-tall/top:opacity-35',
);

function Description({ subject, offsetMs }: { subject: GuideSubject & { program: EpgProgram }; offsetMs: number }) {
  const { description } = useProgramDescription(subject.channel.ref, subject.program, offsetMs);
  if (!description) return null;
  return (
    <HeroText title={description} data-testid="guide-top-description" className="max-w-[37rem] text-body max-sm:hidden [@media(max-height:820px)]:hidden group-data-tall/top:hidden">
      {description}
    </HeroText>
  );
}

/** What plays, small, while the page is about something else: a press gives it the window. */
function Corner() {
  const { t } = useTranslation('player');
  const title = usePlaying((s) => s.item?.title);
  return (
    <div
      data-top-part="corner"
      data-testid="guide-corner"
      className="pointer-events-auto absolute end-0 bottom-0 aspect-video w-74 overflow-hidden rounded-lg bg-deep shadow-3 group-data-tall/top:w-35.5 max-sm:bottom-16 max-sm:w-32 max-sm:group-data-tall/top:bottom-0 max-sm:group-data-tall/top:w-24"
    >
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <HeroStage melt="none" />
      </div>
      <button
        type="button"
        onClick={() => void openPlayer()}
        aria-label={[title, t('windowFill')].filter(Boolean).join(', ')}
        className="group/open absolute inset-0 grid place-items-center rounded-[inherit] -outline-offset-4"
      >
        <span
          aria-hidden
          className="inline-flex size-11 scale-94 items-center justify-center rounded-control bg-deep text-fg opacity-0 group-hover/open:scale-100 group-hover/open:opacity-100 group-focus-visible/open:scale-100 group-focus-visible/open:opacity-100 motion-safe:transition-[opacity,scale] motion-safe:duration-(--duration-fast)"
        >
          <Maximize2 size={16} />
        </span>
      </button>
    </div>
  );
}

export interface GuideTopProps {
  ref?: Ref<HTMLElement>;
  /** Null while there is nothing to show: `pending` while that may still change. */
  subject: GuideSubject | null;
  pending: boolean;
  /** The subject is what plays: its channel live with this programme on, or this programme from the archive. */
  playing: 'live' | 'archive' | null;
  source: Source | undefined;
  now: number;
  /** The grid is scrolled down and has the room. */
  tall: boolean;
  /** How much later than the guide says its programmes are shown. */
  offsetMs: number;
  /** A favorite toggle still under way. */
  favoriteOverride: boolean | undefined;
  onWatch(channel: Channel): void;
  onCatchup(channel: Channel, program: EpgProgram): void;
  onToggleFavorite(channel: Channel, wasFavorite: boolean): void;
  /** The channel's menu, at a place on the screen. */
  onMore(subject: GuideSubject, at: { x: number; y: number }): void;
}

function Words({ subject, now, offsetMs, tall }: { subject: GuideSubject; now: number; offsetMs: number; tall: boolean }) {
  const { t, i18n } = useTranslation('live');
  const lang = i18n.language;
  const { stripCountryPrefix } = useDisplayPrefs();
  const { channel, program } = subject;
  const name = plainChannelName(channel.name, stripCountryPrefix);
  const when = program && programWhen(program, now);
  const from = program ? ms(program.start) : now;
  const category = (text: string | undefined): ReactNode =>
    text && (
      <span key="category" dir="auto">
        {text}
      </span>
    );
  const bold = (
    <b key="channel" dir="auto">
      {name}
    </b>
  );
  return (
    <div key={subjectKey(subject)} className="pointer-events-auto grid min-w-0 shrink-0 grow basis-[calc(100%-22rem)] grid-cols-[minmax(0,1fr)] content-end gap-2.5 words-in sm:max-w-[calc(100%-22rem)] group-data-tall/top:max-w-none group-data-tall/top:shrink group-data-tall/top:basis-0 group-data-tall/top:gap-0.5 max-sm:basis-full max-sm:gap-1.5 max-sm:group-data-corner/top:max-w-[calc(100%-9rem)] max-sm:group-data-tall/top:max-w-full">
      <Billing
        as="h2"
        text={program?.title || name}
        scale={tall ? TITLE.tall : TITLE.low}
        data-top-part="title"
        data-testid="guide-top-title"
        className="origin-top-left line-clamp-2 rtl:origin-top-right max-sm:text-[1.625rem] group-data-tall/top:line-clamp-1 max-sm:group-data-tall/top:text-title-sm"
      />
      <Facts
        data-top-part="facts"
        data-testid="guide-top-facts"
        // One line, which a narrow window cuts with a fade.
        className="group-data-tall/top:flex-nowrap group-data-tall/top:overflow-hidden group-data-tall/top:whitespace-nowrap group-data-tall/top:*:shrink-0 max-sm:group-data-tall/top:mask-[linear-gradient(to_right,#000_calc(100%-2rem),transparent)] max-sm:group-data-tall/top:rtl:mask-[linear-gradient(to_left,#000_calc(100%-2rem),transparent)]"
        items={
          !program
            ? [<LiveFact key="live" />, channel.number !== undefined && t('channelNumberHit', { number: channel.number }), category(channel.categoryName)]
            : when === 'now'
              ? [<LiveFact key="live" />, bold, formatRange(program, lang), timeLeftText(minutesLeft(program, now), t, lang), category(program.category)]
              : [
                  bold,
                  localDayDiff(from, now) !== 0 && dayName(from, now, lang),
                  formatRange(program, lang),
                  when === 'future' && t('startsIn', { duration: startsIn(from - now, lang, t) }),
                  category(program.category),
                ]
        }
      />
      {program ? (
        <Description subject={{ channel, program }} offsetMs={offsetMs} />
      ) : (
        <HeroText className="text-body group-data-tall/top:hidden">{t('player:zapNoGuide')}</HeroText>
      )}
    </div>
  );
}

function Actions({ subject, source, playing, now, favoriteOverride, onWatch, onCatchup, onToggleFavorite, onMore }: Omit<GuideTopProps, 'ref' | 'subject' | 'pending' | 'tall' | 'offsetMs'> & { subject: GuideSubject }) {
  const { t } = useTranslation('live');
  const { stripCountryPrefix } = useDisplayPrefs();
  const { channel, program } = subject;
  const name = plainChannelName(channel.name, stripCountryPrefix);
  const favorites = useRpcQuery('favorites.contains', { refs: [channel.ref] });
  const favorite = favoriteOverride ?? (favorites.data ? favorites.data.some((r) => sameRef(r, channel.ref)) : undefined);
  const when = program ? programWhen(program, now) : 'now';
  const archive = !!program && canCatchUp(program, channel, source?.kind, now);
  const play = <Play aria-hidden size={18} className="fill-current" />;
  // What plays already is only given the window: asking for it again would open a second stream.
  const watch = () => (playing === 'live' ? void openPlayer() : onWatch(channel));
  return (
    <HeroActions
      data-top-part="actions"
      className={cn(
        'pointer-events-auto mt-0 w-full group-data-tall/top:w-auto group-data-tall/top:shrink-0 group-data-tall/top:flex-nowrap group-data-tall/top:group-data-corner/top:me-42',
        // A phone keeps them in one row, which runs on past the edge. The padding is for the focus ring.
        'max-sm:-mx-(--page-gutter) max-sm:-my-2 max-sm:w-[calc(100%+2*var(--page-gutter))] max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-(--page-gutter) max-sm:py-2 max-sm:scrollbar-none max-sm:group-data-tall/top:hidden',
        'max-sm:*:h-11.5 max-sm:*:shrink-0 max-sm:*:gap-1.5 max-sm:*:px-3.5 max-sm:*:text-body-sm',
      )}
    >
      {when === 'now' ? (
        <Button variant="primary" size="lg" icon={play} disabled={!source} onClick={watch} data-testid="guide-watch">
          {t('watchLive')}
        </Button>
      ) : null}
      {program && archive ? (
        <Button
          variant={when === 'past' ? 'primary' : 'secondary'}
          size="lg"
          icon={when === 'past' ? play : <RotateCcw aria-hidden size={18} />}
          onClick={() => (when === 'past' && playing === 'archive' ? void openPlayer() : onCatchup(channel, program))}
          data-testid="guide-catchup"
        >
          {when === 'past' ? t('watchCatchup') : t('startOver')}
        </Button>
      ) : null}
      {program && when !== 'past' ? (
        <ProgramActions key={program.start} size="lg" lead={when === 'future'} channelRef={channel.ref} channelName={name} program={program} now={now} explainNoRecording={false} />
      ) : null}
      {when !== 'now' ? (
        <Button
          size="lg"
          variant={when === 'past' && !archive ? 'primary' : 'secondary'}
          icon={<Play aria-hidden size={18} />}
          disabled={!source}
          onClick={() => onWatch(channel)}
          aria-label={t('playChannel', { name })}
          className="group-data-tall/top:max-xl:hidden"
          data-testid="guide-watch-channel"
        >
          {t('watchChannel')}
        </Button>
      ) : null}
      <IconButton
        variant="secondary"
        size="lg"
        label={favorite ? t('removeFavorite') : t('addFavorite')}
        icon={<Heart aria-hidden size={18} className={cn(favorite && 'fill-current')} />}
        pressed={!!favorite}
        aria-disabled={favorite === undefined || undefined}
        onClick={() => {
          if (favorite !== undefined) onToggleFavorite(channel, favorite);
        }}
        className="max-sm:w-11.5 group-data-tall/top:max-xl:hidden"
        data-testid="guide-favorite"
      />
      <IconButton
        variant="secondary"
        size="lg"
        label={t('shell:moreActionsFor', { title: name })}
        tooltip={t('common:moreActions')}
        icon={<Ellipsis aria-hidden size={20} />}
        aria-haspopup="menu"
        onClick={(e) => onMore(subject, buttonMenuAnchor(e.currentTarget))}
        className="max-sm:w-11.5"
        data-testid="guide-more"
      />
    </HeroActions>
  );
}

export const GuideTop = memo(function GuideTop({ ref, subject, pending, tall, ...rest }: GuideTopProps) {
  const { t } = useTranslation('live');
  const { playing, now, offsetMs } = rest;
  const movable = usePlaying((s) => s.movable);
  const corner = movable && !playing;
  const channel = subject?.channel;
  const art: HeroArt | null = channel
    ? {
        id: subjectKey(subject),
        name: channel.name,
        wide: subject.program?.icon,
        logo: channel.logoUrl,
        number: channel.number,
        sourceId: channel.ref.sourceId,
        live: true,
      }
    : null;
  return (
    <section
      ref={ref}
      data-hero="guide"
      data-tall={tall ? '' : undefined}
      data-corner={corner ? '' : undefined}
      data-testid="guide-top"
      className="group/top absolute inset-x-0 top-0 h-(--guide-top) data-tall:h-(--guide-top-tall)"
    >
      <HeroBackdrop art={art} playing={!!playing} className={ART} />
      {movable && playing && <HeroOpen />}
      <div className="pointer-events-none absolute inset-x-(--page-gutter) top-(--top-bar) bottom-5 flex flex-wrap content-end gap-x-8 gap-y-4 group-data-tall/top:flex-nowrap group-data-tall/top:items-center max-sm:bottom-4 max-sm:gap-y-3">
        {subject ? (
          <>
            <Words subject={subject} now={now} offsetMs={offsetMs} tall={tall} />
            <Actions subject={subject} {...rest} />
          </>
        ) : pending ? (
          <div aria-hidden className="grid w-full gap-3" data-testid="guide-top-pending">
            <Skeleton className="h-9 w-[min(22rem,70vw)] rounded-lg" />
            <Skeleton className="h-4 w-[min(17rem,55vw)]" />
            <span className="mt-1 flex gap-2.5">
              <Skeleton className="h-13 w-38 rounded-control" />
              <Skeleton className="h-13 w-32 rounded-control" />
            </span>
          </div>
        ) : (
          <Billing as="p" aria-hidden text={t('guide')} scale={TITLE.low} />
        )}
        {corner && <Corner />}
      </div>
    </section>
  );
});
