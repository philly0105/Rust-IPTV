import { CircleDot, Ellipsis, Heart, LayoutGrid, Play, RotateCcw, Trophy } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { itemKey, type Channel, type EpgProgram, type SourceKind } from '@/api/types';
import { ProgramActionsView, useProgramActionsShared, type RecordDialogs } from '@/features/recording';
import { channelQuality } from '@/lib/channelQuality';
import { Hero, HeroActions, HeroPlay, HeroText } from '@/shell/Hero';
import { useIsPlaying } from '@/shell/playing';
import { Billing, Button, Facts, IconButton, LiveFact, Skeleton, TOUCH_BAND, buttonClass, cn } from '@/ui';

import { useProgramDescription } from '../guide/programDescription';
import { displayChannelName, plainChannelName } from '../lib/channelName';
import { canCatchUp, formatRange, MINUTE } from '../lib/epgTime';
import { leftText, onAir, words } from './channelView';
import { underButton } from './LiveCard';
import { NextAt } from './NextAt';
import type { ChannelNow } from './useChannelNow';

/** The catch-up programme that plays, instead of the channel's live picture. */
export interface HeroArchive {
  title: string;
  /** Undefined where the player does not know the programme's times. */
  program: EpgProgram | undefined;
}

export interface LiveHeroProps {
  channel: Channel;
  kind: SourceKind | undefined;
  /** What is on it now; nothing while it is locked. */
  on: Pick<ChannelNow, 'nowNext' | 'pending'>;
  archive: HeroArchive | undefined;
  /** A catch-up programme left half-way: how to say where, and its title where that may be seen. */
  resume: { title: string | undefined; label: string } | undefined;
  favorite: boolean;
  locked: boolean;
  now: number;
  offset: number;
  strip: boolean;
  recording: RecordDialogs;
  onWatch(): void;
  onCatchUp(program: EpgProgram): void;
  onResume(): void;
  onFavorite(): void;
  onPrograms(): void;
  onMenu(pos: { x: number; y: number }): void;
}

/** The top of Live while it is not known yet which channel goes there. */
export function LiveHeroSkeleton({ radio = false }: { radio?: boolean }) {
  return (
    <Hero size="live" art={null} aria-hidden data-testid="live-hero-skeleton" className={cn(radio && RADIO)}>
      <Skeleton className="h-13 w-[min(24rem,70vw)] rounded-lg" />
      <Skeleton className="h-4 w-[min(17rem,55vw)]" />
      {!radio && <Skeleton className="h-4 w-[min(12rem,40vw)] opacity-70" />}
      <span className="mt-2 flex gap-2.5">
        <Skeleton className="h-13 w-38 rounded-control" />
        <Skeleton className="h-13 w-32 rounded-control" />
      </span>
    </Hero>
  );
}

/** A station has no picture to give the room to, and its logo stands between the bar and the tools. */
const RADIO =
  '[--hero-h:clamp(18rem,38vh,30rem)] sm:[--ident-at:calc((var(--top-bar)+var(--hero-h))/2)] sm:[--ident-h:calc(var(--hero-h)-var(--top-bar)-1.5rem)]';
/**
 * For words that take the place of their own shapes: there at once, without the entrance of a hero's
 * words (words-in, globals.css). Arriving one after the other they leave the place empty for as long
 * as a slow device is busy with what is under them.
 */
export const WORDS_AT_ONCE = '[&_.words-in>*]:animate-none';
/** The two places to go to from here, a step smaller on a phone, where they share one line. */
const ASIDE = 'max-sm:h-11 max-sm:gap-2 max-sm:px-4 max-sm:text-ui';

function useQuality(name: string): string | undefined {
  const { t } = useTranslation('live');
  const q = channelQuality(name);
  return q === 'uhd' ? t('qualityShortUhd') : q === 'fhd' ? t('qualityShortFhd') : q === 'hd' ? t('qualityShortHd') : undefined;
}

/** What a programme is about, where the window has the height for it. */
function About({ channel, programme, offset }: { channel: Channel; programme: EpgProgram; offset: number }) {
  const { description } = useProgramDescription(channel.ref, programme, offset * MINUTE);
  return description ? <HeroText className="[@media(max-height:960px)]:hidden max-sm:hidden">{description}</HeroText> : null;
}

/** Record, for a channel that says what is on: it records that, or stops doing so. */
function RecordProgramme({ channel, name, programme, now }: { channel: Channel; name: string; programme: EpgProgram; now: number }) {
  const shared = useProgramActionsShared();
  return <ProgramActionsView size="lg" channelRef={channel.ref} channelName={name} program={programme} now={now} explainNoRecording={false} shared={shared} />;
}

/**
 * The top of Live: one channel, billed by what is on it, over the picture. While it plays, that
 * picture is the moving one. What is on next is a line that opens all of its programmes.
 */
export function LiveHero(p: LiveHeroProps) {
  const { channel, on, archive, resume, favorite, locked, now, offset, strip, recording } = p;
  const { t, i18n } = useTranslation('live');
  const playing = useIsPlaying(channel.ref);
  const quality = useQuality(channel.name);
  const shared = useProgramActionsShared();
  const radio = channel.isRadio;
  const w = words(t);
  const { cur, next, left } = onAir(on.nowNext, now, offset, locked);
  // The first channel follows LiveHeroSkeleton; the next ones follow a channel.
  const [first] = useState(itemKey(channel.ref));
  const plain = plainChannelName(channel.name, strip);
  const name = displayChannelName(channel.name, strip);
  const running = shared.index.recordingChannels.get(itemKey(channel.ref));
  const billed = archive?.title ?? cur?.title ?? plain;
  const again = archive?.program ?? cur;

  const facts = archive
    ? [
        <span key="archive" className="text-fg">
          {t('archiveTitle')}
        </span>,
        <b key="channel" dir="auto">
          {plain}
        </b>,
        archive.program && formatRange(archive.program, i18n.language),
        quality,
      ]
    : [
        <LiveFact key="live" />,
        cur ? (
          <b key="channel" dir="auto">
            {plain}
          </b>
        ) : (
          channel.number !== undefined && t('channelNumberHit', { number: channel.number })
        ),
        cur && formatRange(cur, i18n.language),
        cur && leftText(t, i18n.language, left),
        !cur && channel.categoryName && (
          <span key="group" dir="auto">
            {plainChannelName(channel.categoryName, false)}
          </span>
        ),
        quality,
      ];

  return (
    <Hero
      size="live"
      art={{
        id: itemKey(channel.ref),
        name: channel.name,
        wide: archive ? archive.program?.icon : cur?.icon,
        logo: channel.logoUrl,
        number: channel.number,
        sourceId: channel.ref.sourceId,
        live: !radio,
        pending: on.pending && !radio && !locked,
      }}
      playing={playing}
      aside={
        radio ? undefined : (
          <>
            <Link to="/sports" className={buttonClass('secondary', 'lg', ASIDE)}>
              <Trophy aria-hidden size={18} />
              {t('gamesAndScores')}
            </Link>
            <Link to="/multiview" className={buttonClass('secondary', 'lg', ASIDE)}>
              <LayoutGrid aria-hidden size={18} />
              {t('multiview:title')}
            </Link>
          </>
        )
      }
      data-testid="live-hero"
      className={cn(radio && RADIO, first === itemKey(channel.ref) && WORDS_AT_ONCE)}
    >
      <Billing as="h2" text={billed} />
      {!archive && cur && <About channel={channel} programme={cur} offset={offset} />}
      {!archive && locked && <HeroText>{t('lockedGuide')}</HeroText>}
      <Facts items={facts} />
      {!radio && !on.pending && (next || cur || locked || archive) && (
        <button
          type="button"
          onClick={p.onPrograms}
          className={cn('-mt-1.5 -mb-1 flex w-fit max-w-full items-baseline gap-1.5 rounded-md text-start text-ui leading-6 text-fg-muted hover:text-fg', TOUCH_BAND)}
          data-testid="live-hero-next"
        >
          {next ? (
            <NextAt t={t} language={i18n.language} programme={next} titleClassName="font-medium text-fg" />
          ) : (
            <span className="underline decoration-current/40 underline-offset-4">{t('channelPrograms')}</span>
          )}
        </button>
      )}
      <HeroActions>
        <HeroPlay playing={playing && !archive} disabled={!p.kind} onPlay={p.onWatch} data-testid="live-hero-watch">
          {radio ? t('play') : archive ? t('backToLive') : t('watchLive')}
        </HeroPlay>
        {resume && !archive && (
          <Button size="lg" icon={<Play aria-hidden size={18} className="fill-current" />} title={resume.title} onClick={p.onResume} data-testid="live-hero-resume">
            {resume.label}
          </Button>
        )}
        {again && canCatchUp(again, channel, p.kind, now) && (
          <Button size="lg" icon={<RotateCcw aria-hidden size={18} />} onClick={() => p.onCatchUp(again)} data-testid="live-hero-restart">
            {t('startOver')}
          </Button>
        )}
        {!archive && cur && !running ? (
          <RecordProgramme channel={channel} name={name} programme={cur} now={now} />
        ) : (
          (running || shared.canRecord) && (
            <Button
              size="lg"
              aria-pressed={!!running}
              icon={<CircleDot aria-hidden size={18} className={cn(!running && 'text-live-dot')} />}
              onClick={() => (running ? recording.stop(running) : recording.ask({ ref: channel.ref, channelName: name }))}
              data-testid="live-hero-record"
            >
              {running ? t('stopRecording') : t('record')}
            </Button>
          )
        )}
        <Button
          size="lg"
          icon={<Heart aria-hidden size={18} className={cn(favorite && 'fill-current')} />}
          aria-pressed={favorite}
          onClick={p.onFavorite}
          // Next to the first button, it leaves its word out on a phone, where "…" would else get a line of its own.
          className="max-sm:nth-2:aspect-square max-sm:nth-2:px-0"
          data-testid="live-hero-favorite"
        >
          <span className="max-sm:in-[button:nth-child(2)]:sr-only">{w.favorite}</span>
        </Button>
        <IconButton
          variant="secondary"
          size="lg"
          label={t('shell:moreActionsFor', { title: plain })}
          tooltip={t('common:moreActions')}
          icon={<Ellipsis aria-hidden size={20} />}
          aria-haspopup="menu"
          onClick={(e) => p.onMenu(underButton(e.currentTarget))}
          data-testid="live-hero-more"
        />
      </HeroActions>
    </Hero>
  );
}
