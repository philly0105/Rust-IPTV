/**
 * The game the page is about, over its picture: the score as large as a title, how far it is and where it is
 * on, and what can be done about it, the main thing in white. The picture is the programme's own, or the two
 * teams' colours; while the game plays here, it is the game. Under it a line of the day's games, to put
 * another one there.
 */

import { Bell, Circle, Clock, Ellipsis, History, Maximize2, Play, RotateCcw, RotateCw, Star, TriangleAlert, Tv } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { itemKey } from '@/api/types';
import { channelQuality } from '@/lib/channelQuality';

import {
  Badge,
  Billing,
  Button,
  Facts,
  Hero,
  HeroActions,
  HeroText,
  IconButton,
  LiveFact,
  SearchEverythingLink,
  Skeleton,
  Tooltip,
  buttonMenuAnchor,
  cn,
  formatClock,
  ms,
  openPlayer,
  playsHere,
  useLocked,
  type HeroArt,
} from '../deps';
import { setFollowed, teamKey, useFollowedTeams } from '../hooks/useFollowedTeams';
import type { StreamContext } from '../hooks/useStreamContext';
import { WATCH_BEFORE_MS, gameOffer, watchesLater } from '../lib/actions';
import { matchTones } from '../lib/colors';
import type { StreamMatch } from '../lib/match';
import { clockLabel, dayLabel, finalLabel, inOrder, matchUp, spokenGame } from '../lib/say';
import type { Game, GameTeam } from '../lib/types';
import { LEAGUE_KEYS } from './LeagueFilter';
import { MatchBackdrop, TeamMark } from './MatchArt';
import { ScoreStrip, type StripGame } from './ScoreStrip';
import { LockedNote, NoStreams, QualityTag } from './StreamList';

/** How long the picture waits for the guide's still of a game before the teams' colours take its place. */
const STILL_WAIT_MS = 2_500;

/** How large the two names are set: nearly all fit their line at full size, a long college's give way. */
function nameScale(names: readonly string[], full: number): number {
  const longest = Math.max(...names.map((n) => n.length));
  return longest <= full ? 1 : longest <= full * 1.25 ? 0.86 : 0.72;
}

function FollowStar({ game, team }: { game: Game; team: GameTeam }) {
  const { t } = useTranslation('sports');
  const key = teamKey(game.league, team);
  const on = useFollowedTeams().has(key);
  const label = t(on ? 'unfollowTeam' : 'followTeam', { team: team.displayName });
  return (
    <Tooltip content={label} describe={false}>
      <button
        type="button"
        aria-label={label}
        onClick={() => setFollowed(key, !on, team)}
        className="relative inline-flex size-10 items-center justify-center rounded-full text-white/80 hover:bg-white/14 hover:text-white active:scale-90 motion-safe:transition-[background-color,scale] pointer-coarse:after:absolute pointer-coarse:after:-inset-0.5"
        data-testid="sports-hero-follow"
        data-team={key}
      >
        <Star aria-hidden size={20} className={cn(on && 'fill-current text-warning')} />
      </button>
    </Tooltip>
  );
}

/** The two teams, one line each, with the score as large as their names. */
function Board({ game }: { game: Game }) {
  const { t, i18n } = useTranslation('sports');
  const two = inOrder(game, t);
  const scored = game.away.score !== null && game.home.score !== null;
  const behind = (team: GameTeam) => {
    const other = team === game.away ? game.home : game.away;
    return scored && (game.phase === 'final' ? team.winner === false : (team.score ?? 0) < (other.score ?? 0));
  };
  return (
    <>
      <h2 className="sr-only">{spokenGame(game, i18n.language, t)}</h2>
      <div
        className="grid max-w-full grid-cols-[auto_minmax(0,auto)_auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5 text-[calc(min(2.5rem,5.2vh)*var(--name))] leading-[1.1] font-bold tracking-[-0.035em] text-white max-sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] max-sm:gap-x-3 max-sm:text-[calc(1.75rem*var(--short))]"
        style={{ '--name': nameScale(two.map((team) => team.displayName), 20), '--short': nameScale(two.map((team) => team.shortDisplayName), 13) } as CSSProperties}
        data-testid="sports-board"
      >
        {two.map((team) => {
          const dim = behind(team) && 'text-white/74';
          return (
            <div key={team.id} className="contents" data-testid="sports-team">
              <TeamMark team={team} className="size-[min(3.5rem,7.2vh)] shrink-0 max-sm:size-10" letters="text-[1.125rem]" />
              <span aria-hidden className={cn('flex min-w-0 items-baseline gap-2.5', dim)}>
                {team.rank !== null ? <span className="shrink-0 text-body font-semibold tracking-normal text-white/74 tabular">{team.rank}</span> : null}
                <span dir="auto" className="min-w-0 truncate pb-[0.12em]" title={team.displayName}>
                  <span className="max-sm:hidden">{team.displayName}</span>
                  <span className="sm:hidden">{team.shortDisplayName}</span>
                </span>
                {team.record ? <span className="shrink-0 text-body font-medium tracking-normal text-white/74 tabular max-sm:hidden">{team.record}</span> : null}
              </span>
              <FollowStar game={game} team={team} />
              <span aria-hidden className={cn('ps-3 text-[min(3rem,6.2vh)] leading-none tracking-[-0.02em] tabular empty:ps-0 max-sm:ps-0 max-sm:text-end max-sm:text-[1.875rem]', dim)} data-testid="sports-board-score">
                {team.score}
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}

export interface GameHeroProps {
  game: Game;
  /** The line of games under the words, this one among them. */
  strip: readonly StripGame[];
  streams: readonly StreamMatch[] | undefined;
  streamsLoading: boolean;
  /** False with no source: there is nothing to match against. */
  showStreams: boolean;
  ctx: StreamContext;
  /** The key of the game that plays. */
  playing: string | null;
  /** 'YYYY-MM-DD', today in the East: a game of another day says which. */
  today: string;
  onChoose(key: string): void;
  onChannels(game: Game): void;
  onMenu(game: Game, pos: { x: number; y: number }): void;
}

export function GameHero({ game, strip, streams, streamsLoading, showStreams, ctx, playing, today, onChoose, onChannels, onMenu }: GameHeroProps) {
  const { t, i18n } = useTranslation('sports');
  const lang = i18n.language;
  const id = useId();
  const [busy, setBusy] = useState(false);
  const title = matchUp(game, t);
  const offer = gameOffer(game, streams, ctx, title);
  const { best, action, over, remind, record, channels } = offer;
  const plays = playing === game.key;
  const live = game.phase === 'live';
  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    void work().finally(() => setBusy(false));
  };

  // The channel in the facts is the one that plays while one does.
  const shown = (plays && ctx.playing ? channels.find((m) => m.channel.ref.itemId === ctx.playing?.ref.itemId && m.sourceId === ctx.playing.ref.sourceId) : undefined) ?? best;
  const quality = shown && channelQuality(shown.channel.name);
  const shownRef = shown?.channel.ref;
  const locks = useLocked(useMemo(() => (shownRef ? [shownRef] : []), [shownRef]));
  const locked = shownRef ? locks(itemKey(shownRef)) : false;
  const later = watchesLater(game, ctx.now);
  // A network of the very name the channel has says nothing more.
  const networks = [...new Set(game.broadcasts.map((b) => b.name))].filter((n) => !shown || !ctx.nameOf(shown).toLowerCase().startsWith(n.toLowerCase()));
  // A live game's down and distance leads ESPN's notes ("2nd & 7 at NO 35"), and where it is played ends them.
  const said = [live ? game.situation : null, game.seriesSummary, game.note, game.timeNote].filter((n): n is string => !!n);
  const notes = [...said, ...(networks.length > 0 && said.length === 0 ? [t('onTv', { networks: networks.join(', ') })] : []), ...(game.venue ? [game.venue] : [])];

  const reminder = best && remind ? ctx.reminderFor(best.channel.ref, remind) : undefined;
  const canRemind = !!best && !!remind && ctx.remindersOn && (!!reminder || ms(remind.start) > ctx.now);
  const recording = !!best && !!record && ctx.isRecording(best.channel.ref, record);

  // What is on a channel that asks for the PIN stays behind it, its picture too: then it is the teams' colours.
  const icon = shown?.program?.icon;
  const still = locked === false ? icon : undefined;
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!streamsLoading) return;
    const wait = setTimeout(() => setWaited(true), STILL_WAIT_MS);
    return () => clearTimeout(wait);
  }, [streamsLoading]);
  const art: HeroArt = {
    id: game.key,
    name: title,
    wide: still,
    pending: !still && !plays && ((showStreams && streamsLoading && !waited) || (!!icon && locked === undefined)),
    ...(shown ? { sourceId: shown.sourceId } : {}),
    live: plays,
    backdrop: <MatchBackdrop game={game} />,
    tint: matchTones(game.away, game.home).seed,
  };

  let main: ReactNode = null;
  if (plays && playsHere(ctx.playing)) {
    main = (
      <Button variant="primary" size="lg" icon={<Maximize2 aria-hidden size={18} />} onClick={() => void openPlayer()} data-testid="sports-hero-main">
        {t('player:windowFill')}
      </Button>
    );
  } else if (best && action?.kind === 'watch') {
    main = (
      <Button variant="primary" size="lg" icon={<Play aria-hidden size={18} className="fill-current" />} loading={busy} onClick={() => run(() => ctx.watch(game, best, title))} data-testid="sports-hero-main">
        {live ? t('live:watchLive') : t('watch')}
      </Button>
    );
  } else if (best && action?.kind === 'replay') {
    main = (
      <Button variant="primary" size="lg" icon={<History aria-hidden size={18} />} loading={busy} onClick={() => run(() => ctx.replay(game, best, action.program))} data-testid="sports-hero-main">
        {t('replay')}
      </Button>
    );
  } else if (best && remind && canRemind) {
    main = (
      <Button
        variant={reminder ? 'secondary' : 'primary'}
        size="lg"
        icon={<Bell aria-hidden size={18} className={cn(reminder && 'fill-current')} />}
        aria-pressed={!!reminder}
        loading={busy}
        onClick={() => run(() => ctx.remind(best, remind, reminder))}
        data-testid="sports-hero-main"
      >
        {reminder ? t('reminderOn') : t('remindMe')}
      </Button>
    );
  }

  const tabId = (key: string) => `${id}-${key}`;
  const panel = `${id}-panel`;
  const several = strip.length > 1;
  const none = showStreams && channels.length === 0 && (live || game.phase === 'scheduled' || game.phase === 'final');
  return (
    <Hero
      size="sports"
      art={art}
      playing={plays}
      words={several ? { id: panel, role: 'tabpanel', 'aria-labelledby': tabId(game.key) } : undefined}
      below={several ? <ScoreStrip games={strip} current={game.key} playing={playing} panel={panel} tabId={tabId} onChoose={onChoose} /> : undefined}
      data-testid="sports-hero"
      data-game={game.key}
    >
      <Board game={game} />
      <Facts
        data-testid="sports-hero-facts"
        items={[
          live && <LiveFact key="live" />,
          live && clockLabel(game, lang, t),
          game.phase === 'final' && <b key="final">{finalLabel(game, t)}</b>,
          (game.phase === 'final' || game.phase === 'scheduled') && dayLabel(game, today, lang, t),
          (game.phase === 'postponed' || game.phase === 'canceled' || game.phase === 'suspended') && (
            <Badge key="phase" variant="warning">
              {t(game.phase)}
            </Badge>
          ),
          t(LEAGUE_KEYS[game.league]),
          shown && (
            <b key="channel" dir="auto" title={shown.sourceName}>
              {ctx.nameOf(shown)}
            </b>
          ),
          locked && <LockedNote key="locked" size={14} />,
          quality && <QualityTag key="quality" quality={quality} />,
          ctx.multiSource && shown && (
            <span key="source" dir="auto">
              {shown.sourceName}
            </span>
          ),
        ]}
      />
      {/* One line, there or not, so the page below stays where it is from one game to the next. */}
      <p className="flex min-h-6 min-w-0 items-center gap-2 text-ui leading-6 text-white/80" data-testid="sports-notes">
        {shown?.regional ? (
          <span className="flex min-w-0 items-center gap-1.5 text-warning">
            <TriangleAlert aria-hidden size={14} className="shrink-0" />
            <span className="truncate">{t(shown.reason === 'team' ? 'regionalTeamHint' : 'regionalHint')}</span>
          </span>
        ) : (
          <span dir="auto" className="min-w-0 truncate" title={notes.join(' · ')}>
            {notes.join(' · ')}
          </span>
        )}
      </p>
      {/* One row on a phone, where the menu has what is left out here. */}
      <HeroActions className="max-sm:flex-nowrap max-sm:[&>button:not([aria-haspopup])]:min-w-0 max-sm:[&>button:not([aria-haspopup])]:flex-auto max-sm:[&>button:not([aria-haspopup])]:px-3.5">
        {main}
        {over && !(plays && !ctx.playing?.isLive) ? (
          <Button size="lg" icon={<RotateCcw aria-hidden size={18} />} onClick={() => void ctx.replay(game, over.match, over.program)} data-testid="sports-hero-over">
            {t('live:startOver')}
          </Button>
        ) : null}
        {best && record && !live ? (
          <Button
            size="lg"
            icon={<Circle aria-hidden size={16} className="fill-live text-live" />}
            disabled={recording}
            onClick={() => void ctx.record(best, record)}
            aria-label={recording ? undefined : t('recordLabel', { title, name: ctx.nameOf(best) })}
            data-testid="sports-hero-record"
          >
            {recording ? t('recordingSet') : t('record')}
          </Button>
        ) : null}
        {channels.length > 1 ? (
          <Button size="lg" icon={<Tv aria-hidden size={18} />} onClick={() => onChannels(game)} className={cn((over || record) && 'max-sm:hidden')} data-testid="sports-hero-channels">
            {t('otherChannels')}
          </Button>
        ) : null}
        {none ? (
          <>
            <NoStreams loading={streamsLoading} ctx={ctx} className="text-ui text-white/80" />
            {!streamsLoading && !ctx.streamsFailed ? <SearchEverythingLink query={game.home.shortDisplayName} className="h-13 px-5.5 text-base" /> : null}
          </>
        ) : null}
        <IconButton
          variant="secondary"
          size="lg"
          label={t('gameMenu', { title })}
          tooltip={t('common:moreActions')}
          icon={<Ellipsis aria-hidden size={20} />}
          aria-haspopup="menu"
          onClick={(e) => onMenu(game, buttonMenuAnchor(e.currentTarget))}
          data-testid="sports-hero-more"
        />
        {later && best && !main ? (
          <span className="inline-flex items-center gap-1.5 text-ui text-white/80 tabular" data-testid="sports-watch-from">
            <Clock aria-hidden size={14} />
            {t('watchFrom', { time: formatClock(game.startMs - WATCH_BEFORE_MS, lang) })}
          </span>
        ) : null}
      </HeroActions>
    </Hero>
  );
}

/** The hero's place with no game to show: why, and what to do about it. */
export function HeroMessage({ title, text, error, onRetry, children }: { title: string; text: string; error?: unknown; onRetry?: () => void; children?: ReactNode }) {
  const { t } = useTranslation('sports');
  return (
    <Hero size="sports" art={null} data-testid="sports-hero-message">
      <div className="grid gap-3" role={onRetry ? 'alert' : undefined}>
        <Billing as="h2" text={title} scale={0.8} />
        <HeroText>{text}</HeroText>
        {error instanceof Error && error.message ? (
          <p dir="auto" className="max-w-140 truncate text-caption text-white/60" title={error.message}>
            {error.message}
          </p>
        ) : null}
      </div>
      {onRetry || children ? (
        <HeroActions>
          {onRetry ? (
            <Button variant="primary" size="lg" icon={<RotateCw aria-hidden size={18} />} onClick={onRetry} data-testid="sports-hero-retry">
              {t('common:retry')}
            </Button>
          ) : null}
          {children}
        </HeroActions>
      ) : null}
    </Hero>
  );
}

/** The hero's place while the day's games load. */
export function GameHeroSkeleton() {
  return (
    <Hero size="sports" art={null} aria-hidden data-testid="sports-hero-skeleton">
      <Skeleton className="h-13 w-[min(26rem,75vw)] rounded-lg" />
      <Skeleton className="h-13 w-[min(24rem,68vw)] rounded-lg" />
      <Skeleton className="h-4 w-[min(20rem,60vw)]" />
      <span className="mt-6 flex gap-2.5">
        <Skeleton className="h-13 w-38 rounded-control" />
        <Skeleton className="h-13 w-32 rounded-control" />
      </span>
    </Hero>
  );
}
