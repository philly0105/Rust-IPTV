/**
 * One game: the two teams in their colours with the score between them, how far it is, and the channel it is
 * on. A press watches it, or watches it again once it is over; a game with nothing to watch yet goes up into
 * the picture at the top, where everything about it is. The rest is in its menu (GameMenu.tsx): the "more"
 * button, a right click, the menu key or a long press. A star in each team's corner follows the team.
 */

import { Bell, Circle, Play, Star } from 'lucide-react';
import { memo, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { listSeparator } from '@/lib/intl';

import { CARD_ART, CARD_ROOT, CardMenuButton, buttonMenuAnchor, cn, menuHandlers, useLongPress } from '../deps';
import { setFollowed, teamKey, useFollowedTeams } from '../hooks/useFollowedTeams';
import type { StreamContext } from '../hooks/useStreamContext';
import { gameOffer } from '../lib/actions';
import type { StreamMatch } from '../lib/match';
import { inOrder, matchUp, spokenGame } from '../lib/say';
import type { Game, GameTeam } from '../lib/types';
import { LINE, Middle, Names, StateLine, stateText } from './CardParts';
import { LEAGUE_SHORT_KEYS } from './LeagueFilter';
import { MatchArt } from './MatchArt';
import { NoStreams, noStreamsText } from './StreamList';

/** A star over a team's corner of the picture. */
function FollowCorner({ game, team, followed, start }: { game: Game; team: GameTeam; followed: boolean; start: boolean }) {
  const { t } = useTranslation('sports');
  const label = t(followed ? 'unfollowTeam' : 'followTeam', { team: team.displayName });
  return (
    <button
      type="button"
      // The menu has the same for the keyboard: a stop per star would be two more on every card.
      tabIndex={-1}
      data-arrow-skip=""
      aria-label={label}
      title={label}
      onClick={() => setFollowed(teamKey(game.league, team), !followed, team)}
      className={cn(
        'absolute top-2 z-3 inline-flex size-8 items-center justify-center rounded-full text-white hover:bg-black/35',
        start ? 'start-2' : 'end-2',
        'opacity-0 group-hover/wide:opacity-100 group-focus-within/wide:opacity-100 [@media(hover:none)]:opacity-100',
        "pointer-coarse:after:absolute pointer-coarse:after:-inset-[calc(7rem/15)] pointer-coarse:after:rounded-full pointer-coarse:after:content-['']",
        'active:scale-90 motion-safe:transition-[opacity,scale] motion-safe:duration-(--duration-fast)',
      )}
      data-testid="sports-follow"
    >
      <Star aria-hidden size={16} className={cn(followed && 'fill-current text-warning')} />
    </button>
  );
}

export interface GameCardProps {
  game: Game;
  streams: readonly StreamMatch[] | undefined;
  streamsLoading: boolean;
  /** False with no source: there is nothing to match against. */
  showStreams: boolean;
  /** Every league is on show: the card names its own. */
  showLeague: boolean;
  /** It is what plays. */
  playing: boolean;
  /** It is the one in the picture at the top. */
  current: boolean;
  ctx: StreamContext;
  /** Puts the game in the picture at the top; `keys`: asked for from the keyboard, so the focus goes along. */
  onShow(game: Game, keys: boolean): void;
  onMenu(game: Game, pos: { x: number; y: number }): void;
}

/**
 * Memoized: the page renders again for every key of the team search, every filter and every scores
 * poll, and a card whose game (kept by the query's structural sharing), streams and context did not
 * change keeps its render. The context changes with the page's clock, which each card reads.
 */
export const GameCard = memo(function GameCard({ game, streams, streamsLoading, showStreams, showLeague, playing, current, ctx, onShow, onMenu }: GameCardProps) {
  const { t, i18n } = useTranslation('sports');
  const lang = i18n.language;
  const [busy, setBusy] = useState(false);
  const teams = useFollowedTeams();
  const follows = (team: GameTeam) => teams.has(teamKey(game.league, team));
  const title = matchUp(game, t);
  const { best, action, remind, record } = gameOffer(game, streams, ctx, title);
  const [one, two] = inOrder(game, t);
  const live = game.phase === 'live';
  // A postponed or canceled game has nothing on air to offer.
  const playable = showStreams && (live || game.phase === 'final' || game.phase === 'scheduled');

  const plays = action?.kind === 'watch' || action?.kind === 'replay';
  const verb = action?.kind === 'watch' ? t('watch') : action?.kind === 'replay' ? t('replay') : t('shell:details');
  const press = (e: MouseEvent) => {
    if (busy) return;
    if (!best || !plays) {
      onShow(game, e.detail === 0);
      return;
    }
    setBusy(true);
    const work = action.kind === 'replay' ? ctx.replay(game, best, action.program) : ctx.watch(game, best, title);
    void work.finally(() => setBusy(false));
  };
  const openMenu = (pos: { x: number; y: number }) => onMenu(game, pos);
  const longPress = useLongPress((x, y) => openMenu({ x, y }));

  const league = t(LEAGUE_SHORT_KEYS[game.league]);
  const channel = best && ctx.nameOf(best);
  const where = channel ? (showLeague ? t('leagueOnChannel', { league, channel }) : channel) : null;
  // Drawn, each name keeps its own direction and the words between them this language's.
  const whereDrawn = channel && showLeague ? t('leagueOnChannel', { league: `\u2068${league}\u2069`, channel: `\u2068${channel}\u2069` }) : where;
  const networks = [...new Set(game.broadcasts.map((b) => b.name))].join(', ');
  const mine = [one, two].filter(follows);
  // What was asked for ahead of a game shows on its card.
  const reminded = !!best && !!remind && !!ctx.reminderFor(best.channel.ref, remind);
  const recording = !!best && !!record && ctx.isRecording(best.channel.ref, record);
  const asked = [reminded ? t('reminderOn') : null, recording ? t('recordingSet') : null];
  const spokenWhere = where ? [where] : [showLeague ? league : null, playable ? noStreamsText(streamsLoading, ctx, t) : networks];
  return (
    <li className="group/wide relative min-w-0" data-testid="sports-game" data-game={game.key} data-phase={game.phase}>
      <h3>
        <button
          type="button"
          onClick={press}
          {...menuHandlers<HTMLButtonElement>(openMenu)}
          {...longPress}
          aria-busy={busy || undefined}
          aria-current={current || undefined}
          aria-label={[verb, spokenGame(game, lang, t), mine.length > 0 ? t('myTeams') : null, stateText(game, playing, lang, t), ...spokenWhere, ...asked].filter(Boolean).join(listSeparator(lang))}
          title={title}
          className={cn(CARD_ROOT, 'block w-full rounded-lg text-start font-normal pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]')}
          data-testid="sports-card"
        >
          <span
            className={cn(
              CARD_ART,
              'block aspect-[16/7.6]',
              // What plays keeps a frame, so it is found at a glance among the rest.
              playing && 'after:shadow-[inset_0_0_0_0.1875rem_#fff]',
            )}
          >
            <MatchArt game={game} middle={<Middle game={game} />} />
            {/* What a press does, over the foot of the picture. */}
            <span
              aria-hidden
              className={cn(
                'absolute bottom-3 start-1/2 z-1 inline-flex h-9 -translate-x-1/2 scale-94 items-center gap-1.75 rounded-control px-3.5 text-body-sm font-semibold whitespace-nowrap opacity-0 rtl:translate-x-1/2',
                plays ? 'on-white' : 'bg-black/60 text-white',
                'group-hover/card:scale-100 group-hover/card:opacity-100 group-focus-visible/card:scale-100 group-focus-visible/card:opacity-100',
                'motion-safe:transition-[opacity,scale] motion-safe:duration-(--duration-fast)',
              )}
              data-testid="sports-verb"
            >
              {plays ? <Play size={14} className="fill-current" /> : null}
              {verb}
            </span>
          </span>
          <Names game={game} follows={follows} tools />
          <StateLine game={game} playing={playing} />
          <span className={cn(LINE, 'pe-1')} title={networks || undefined}>
            {where ? (
              <span dir={showLeague ? undefined : 'auto'} className="min-w-0 truncate" data-testid="sports-game-where">
                {whereDrawn}
              </span>
            ) : (
              <>
                {showLeague ? (
                  <span className="shrink-0" data-testid="sports-game-league">
                    {league}
                  </span>
                ) : null}
                {playable ? (
                  <>
                    {showLeague ? (
                      <span aria-hidden className="shrink-0 text-fg-subtle">
                        ·
                      </span>
                    ) : null}
                    <NoStreams loading={streamsLoading} ctx={ctx} className="min-w-0 truncate text-fg-subtle" />
                  </>
                ) : networks ? (
                  <span dir="auto" className="min-w-0 truncate" data-testid="sports-networks">
                    {networks}
                  </span>
                ) : null}
              </>
            )}
            {reminded ? <Bell aria-hidden size={14} className="shrink-0 fill-current text-fg" data-testid="sports-reminded" /> : null}
            {recording ? <Circle aria-hidden size={12} className="shrink-0 fill-live text-live" data-testid="sports-recording" /> : null}
          </span>
        </button>
      </h3>
      <FollowCorner game={game} team={one} followed={follows(one)} start />
      <FollowCorner game={game} team={two} followed={follows(two)} start={false} />
      <CardMenuButton label={t('gameMenu', { title })} onOpen={(el) => openMenu(buttonMenuAnchor(el))} className={cn('top-auto end-0 bg-transparent text-fg-muted [@media(hover:none)]:bg-transparent', game.phase === 'scheduled' ? 'bottom-4.5' : 'bottom-10')} />
    </li>
  );
});
