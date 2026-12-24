/**
 * Every channel that shows a game (lib/match.ts), best first: its picture quality, why it is here (the
 * guide, an event channel's name, a team's own channel, or a network carrying the game) and what fits the
 * game's phase: Watch from 15 minutes before the start, Watch again from the channel's archive once it is
 * over, Record and Remind me before it starts. A press on the row does what its main action does, or says
 * when Watch comes.
 */

import { Bell, BellOff, Circle, Clock, History, Lock, Play, TriangleAlert, Volume2 } from 'lucide-react';
import type { TFunction } from 'i18next';
import { Fragment, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { itemKey, sameRef, type ChannelQuality } from '@/api/types';
import { channelQuality } from '@/lib/channelQuality';

import { Badge, Button, ChannelLogo, ChannelName, MetaLine, cn, formatClock, formatTimeRange, ms, useLocked, useToast } from '../deps';
import type { StreamContext } from '../hooks/useStreamContext';
import { WATCH_BEFORE_MS, isTimed, orderStreams, remindProgram, streamAction, watchesLater } from '../lib/actions';
import type { MatchReason, StreamMatch } from '../lib/match';
import type { Game } from '../lib/types';

const MINUTE = 60_000;

const REASON_KEYS: Record<MatchReason, string> = { guide: 'reasonGuide', event: 'reasonEvent', team: 'reasonTeam', network: 'reasonNetwork' };

/** The sizes the quality filter's choices name ("HD (720p) and up"), so a row's tag reads against the "1080p+" chip. */
export const QUALITY_LABEL: Record<ChannelQuality, string> = { sd: 'SD', hd: '720p', fhd: '1080p', uhd: '4K' };

export function QualityTag({ quality }: { quality: ChannelQuality }) {
  return (
    <span className="rounded-xs border border-edge px-1 text-caption leading-4 font-semibold text-fg-muted tabular-nums" data-testid="sports-stream-quality">
      {QUALITY_LABEL[quality]}
    </span>
  );
}

/** The channel asks for the PIN before it plays (parental controls, "Ask for the PIN"). */
export function LockedNote({ size = 12 }: { size?: number }) {
  const { t } = useTranslation('live');
  return (
    <span className="inline-flex items-center gap-1" data-testid="sports-locked">
      <Lock aria-hidden size={size} className="shrink-0" />
      {t('locked')}
    </span>
  );
}

function StreamRow({ game, match, title, ctx, playing, best, locked }: { game: Game; match: StreamMatch; title: string; ctx: StreamContext; playing: boolean; best: boolean; locked: boolean }) {
  const { t, i18n } = useTranslation('sports');
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const name = ctx.nameOf(match);
  const action = streamAction(game, match, ctx.now, ctx.canRecord, title);
  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    void work().finally(() => setBusy(false));
  };

  let button: ReactNode = null;
  if (playing) {
    button = (
      <span className="inline-flex h-9 items-center gap-1.5 px-2 text-body-sm font-semibold text-fg" data-testid="sports-playing">
        <Volume2 aria-hidden size={16} />
        {t('playing')}
      </span>
    );
  } else if (action?.kind === 'watch') {
    button = (
      <Button
        size="sm"
        variant={best ? 'primary' : 'secondary'}
        icon={<Play size={14} aria-hidden className="fill-current" />}
        loading={busy}
        aria-label={t('watchLabel', { title, name })}
        onClick={() => run(() => ctx.watch(game, match, title))}
        data-testid="sports-watch"
      >
        {t('watch')}
      </Button>
    );
  } else if (action?.kind === 'replay') {
    const { program } = action;
    button = (
      <Button
        size="sm"
        variant={best ? 'primary' : 'secondary'}
        icon={<History size={16} aria-hidden />}
        loading={busy}
        aria-label={t('replayLabel', { title, name })}
        onClick={() => run(() => ctx.replay(game, match, program))}
        data-testid="sports-replay"
      >
        {t('replay')}
      </Button>
    );
  } else if (action?.kind === 'record') {
    const { program } = action;
    button = ctx.isRecording(match.channel.ref, program) ? (
      <Badge variant="success" data-testid="sports-recording-set">
        {t('recordingSet')}
      </Badge>
    ) : (
      <Button
        size="sm"
        variant="secondary"
        icon={<Circle size={14} aria-hidden className="fill-live text-live" />}
        loading={busy}
        aria-label={t('recordLabel', { title, name })}
        onClick={() => run(() => ctx.record(match, program))}
        data-testid="sports-record"
      >
        {t('record')}
      </Button>
    );
  }

  // Before Watch comes: a guide reminder for the game's programme, which fires with "Watch now" as the
  // guide's own do, whether or not Record is offered too. A press again takes it away.
  const later = watchesLater(game, ctx.now);
  const watchTime = later ? formatClock(game.startMs - WATCH_BEFORE_MS, i18n.language) : '';
  const programme = ctx.remindersOn ? remindProgram(game, match, ctx.now, title) : null;
  const reminder = programme ? ctx.reminderFor(match.channel.ref, programme) : undefined;
  const remind = programme && (reminder || ms(programme.start) > ctx.now) ? () => run(() => ctx.remind(match, programme, reminder)) : null;

  // Record never runs from a stray press on the row; with no reminder to set, the row says when Watch comes.
  let primary: (() => void) | null = null;
  if (playing) primary = null;
  else if (action?.kind === 'watch') primary = () => run(() => ctx.watch(game, match, title));
  else if (action?.kind === 'replay') primary = () => run(() => ctx.replay(game, match, action.program));
  else if (remind) primary = remind;
  else if (later) primary = () => toast({ title: t('watchFrom', { time: watchTime }) });
  const onRowClick = primary
    ? (e: MouseEvent<HTMLLIElement>) => {
        // The row's own buttons act for themselves.
        if (busy || (e.target as Element).closest('button, a')) return;
        primary();
      }
    : undefined;

  const { program } = match;
  const quality = channelQuality(match.channel.name);
  // The guide slot's times say what the page doesn't: when a live game's broadcast runs, which slot a
  // replay plays, or that coverage starts before the game. A slot that starts with a game to come only
  // repeats its start time, so it goes.
  const slotRepeatsStart = program !== null && game.phase === 'scheduled' && isTimed(game) && Math.abs(ms(program.start) - game.startMs) < MINUTE;
  const slot = program && !slotRepeatsStart ? formatTimeRange(ms(program.start), ms(program.end), i18n.language) : null;
  const reason = t(REASON_KEYS[match.reason]);
  return (
    <li
      className={cn('-mx-2.5 flex min-w-0 flex-wrap items-center gap-x-3.5 gap-y-2 rounded-lg px-2.5 py-2.5', primary && 'cursor-pointer hover:bg-hover')}
      aria-current={playing ? 'true' : undefined}
      onClick={onRowClick}
      data-testid="sports-stream"
      data-reason={match.reason}
    >
      <ChannelLogo src={match.channel.logoUrl} name={name} size={40} sourceId={match.sourceId} />
      <div className="grid min-w-0 flex-[1_1_12rem] gap-0.5">
        {/* Named as Live TV's list names it: the country tag after the name, quiet. */}
        <ChannelName name={match.channel.name} strip={ctx.strip} className="truncate text-match-parent text-ui font-semibold text-fg" testId="sports-stream-name" />
        <MetaLine
          as="span"
          items={[
            // First, so the rows' qualities line up down the list; the name's own marker is often cut
            // off or a superscript ("ᴴᴰ").
            quality ? <QualityTag key="quality" quality={quality} /> : null,
            best ? (
              <span key="best" className="font-medium text-fg" title={t('bestHint')} data-testid="sports-best">
                {t('best')}
              </span>
            ) : null,
            locked ? <LockedNote key="locked" /> : null,
            // It may be the wrong game, so it says so in the warning tone, and why it is here in the tooltip.
            match.regional ? (
              <Fragment key="regional">
                <span className="flex min-w-0 items-center gap-1 text-warning" title={t(match.reason === 'team' ? 'regionalTeamHint' : 'regionalHint')} data-testid="sports-regional">
                  <TriangleAlert aria-hidden size={12} className="shrink-0" />
                  <span className="truncate">{t('regional')}</span>
                </span>
              </Fragment>
            ) : null,
            <span key="reason" data-testid="sports-reason">
              {reason}
            </span>,
            ctx.multiSource ? (
              <span key="source" dir="auto" className="block truncate" data-testid="sports-stream-source">
                {match.sourceName}
              </span>
            ) : null,
            slot ? (
              <span key="time" className="tabular-nums" data-testid="sports-stream-slot">
                {slot}
              </span>
            ) : null,
          ]}
        />
      </div>
      {later || button ? (
        <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
          {/* A clock, not a play mark: nothing here can be pressed yet. */}
          {later && !remind ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-caption text-fg-muted tabular-nums" data-testid="sports-watch-from">
              <Clock aria-hidden size={12} />
              {t('watchFrom', { time: watchTime })}
            </span>
          ) : null}
          {remind ? (
            <Button
              size="sm"
              variant="secondary"
              icon={reminder ? <BellOff size={16} aria-hidden /> : <Bell size={16} aria-hidden />}
              aria-pressed={!!reminder}
              loading={busy}
              aria-label={reminder ? undefined : t('remindLabel', { title, name })}
              onClick={remind}
              data-testid="sports-remind"
            >
              {reminder ? t('reminderOn') : t('remindMe')}
            </Button>
          ) : null}
          {button}
        </div>
      ) : null}
    </li>
  );
}

/** Why a game has no channel: it is still being looked for, couldn't be, or there is none. */
export const noStreamsText = (loading: boolean, ctx: Pick<StreamContext, 'streamsFailed'>, t: TFunction<'sports'>): string => t(loading ? 'findingStreams' : ctx.streamsFailed ? 'streamsFailed' : 'noStreams');

/** The same where its channel would stand. */
export function NoStreams({ loading, ctx, className }: { loading: boolean; ctx: Pick<StreamContext, 'streamsFailed' | 'qualityFiltered'>; className?: string }) {
  const { t } = useTranslation('sports');
  if (loading) {
    return (
      <span className={className} data-testid="sports-streams-loading">
        {noStreamsText(loading, ctx, t)}
      </span>
    );
  }
  if (ctx.streamsFailed) {
    return (
      <span className={className} data-testid="sports-streams-failed">
        {noStreamsText(loading, ctx, t)}
      </span>
    );
  }
  return (
    <span className={className} data-testid="sports-no-streams">
      {noStreamsText(loading, ctx, t)}
      {ctx.qualityFiltered ? <span data-testid="sports-quality-note"> · {t('qualityNote')}</span> : null}
    </span>
  );
}

export function StreamList({
  game,
  title,
  streams,
  loading,
  ctx,
  playing,
}: {
  game: Game;
  /** "Away at Home": the player's subtitle and the recording's title. */
  title: string;
  streams: readonly StreamMatch[] | undefined;
  loading: boolean;
  ctx: StreamContext;
  /** This game is what plays: the row of its channel says so. */
  playing: boolean;
}) {
  const { t } = useTranslation('sports');
  const list = useMemo(() => orderStreams(game, streams, ctx.now, ctx.canRecord, title), [streams, game, ctx.now, ctx.canRecord, title]);
  const locked = useLocked(useMemo(() => list.map((m) => m.channel.ref), [list]));
  if (list.length === 0) return <NoStreams loading={loading} ctx={ctx} className="text-body-sm text-fg-muted" />;
  const on = playing ? ctx.playing?.ref : undefined;
  return (
    <ul className="flex flex-col" aria-label={t('streamsFor', { title })} data-testid="sports-streams">
      {list.map((m, i) => (
        <StreamRow
          key={`${m.sourceId}|${m.channel.ref.itemId}`}
          game={game}
          match={m}
          title={title}
          ctx={ctx}
          playing={sameRef(on, m.channel.ref)}
          best={i === 0 && list.length > 1}
          locked={locked(itemKey(m.channel.ref)) === true}
        />
      ))}
    </ul>
  );
}
