/**
 * The row itself: the day's match-ups, the followed teams' first, then what is on, to come and over. It reads
 * the same scoreboards as Game Day, at the same pace, only while Home is on screen, and looks for no channels:
 * a card opens Game Day on its game, which does.
 */

import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { listSeparator } from '@/lib/intl';
import { DashboardRail, type RailCardProps } from '@/shell/dashboard/DashboardRail';

import { LINE, Middle, Names, StateLine, stateText } from '../components/CardParts';
import { LEAGUE_SHORT_KEYS } from '../components/LeagueFilter';
import { MatchArt } from '../components/MatchArt';
import { CARD_ART, CARD_ROOT, cn } from '../deps';
import { followsGame, teamKey, useFollowedTeams } from '../hooks/useFollowedTeams';
import { useEtToday, useLiveGames, useSportsDay } from '../hooks/useGames';
import { usePref } from '../hooks/usePrefs';
import { followedFirst } from '../lib/featured';
import { sectionGames } from '../lib/filter';
import { matchUp, spokenGame } from '../lib/say';
import { gamesToShow } from '../lib/spoilers';
import { LEAGUES, type Game } from '../lib/types';
import { SPORTS_PATH, gamePath } from '../paths';
import { GAME_ROW } from './row';

/** A college Saturday has more than sixty: the rest is a press on "See all" away. */
const SHOWN = 20;

const HomeGame = memo(function HomeGame({ game, ...rest }: { game: Game } & RailCardProps) {
  const { t, i18n } = useTranslation('sports');
  const teams = useFollowedTeams();
  const lang = i18n.language;
  const league = t(LEAGUE_SHORT_KEYS[game.league]);
  return (
    <Link
      to={gamePath(game.key)}
      aria-label={[spokenGame(game, lang, t), stateText(game, false, lang, t), league].join(listSeparator(lang))}
      title={matchUp(game, t)}
      className={cn(CARD_ROOT, 'block rounded-lg')}
      data-testid="sports-home-game"
      data-game={game.key}
      {...rest}
    >
      <span className={cn(CARD_ART, 'block aspect-[16/7.6]')}>
        <MatchArt game={game} middle={<Middle game={game} />} />
      </span>
      <Names game={game} follows={(team) => teams.has(teamKey(game.league, team))} />
      {/* On one line with the league here: a row's cards have two lines under their picture. */}
      <span className={cn(LINE, 'pe-1')}>
        {game.phase === 'scheduled' ? null : (
          <>
            <StateLine game={game} playing={false} />
            <span aria-hidden className="shrink-0 text-fg-subtle">
              ·
            </span>
          </>
        )}
        <span className="shrink-0">{league}</span>
      </span>
    </Link>
  );
});

const renderCard = (game: Game, props: RailCardProps) => <HomeGame game={game} {...props} />;
const keyOf = (game: Game) => game.key;
const SEE_ALL = { to: SPORTS_PATH };

export function HomeGames() {
  const { t } = useTranslation('sports');
  const today = useEtToday();
  const day = useSportsDay(today, LEAGUES);
  const live = useLiveGames(LEAGUES);
  const scores = !usePref('hideScores');
  const followed = useFollowedTeams();
  const games = useMemo(() => {
    const { live: on, upcoming, final } = sectionGames(gamesToShow(live.games, scores), gamesToShow(day.games, scores));
    return followedFirst([...on, ...upcoming, ...final], (g) => followsGame(followed, g)).slice(0, SHOWN);
  }, [live.games, day.games, scores, followed]);
  return (
    <DashboardRail
      {...GAME_ROW}
      title={t('title')}
      items={games}
      getKey={keyOf}
      renderCard={renderCard}
      loading={day.loading}
      loaded={!day.loading && day.error === null}
      // What answered is shown; only a day with nothing at all says why.
      error={games.length === 0 && !day.loading ? (day.error ?? undefined) : undefined}
      errorHint={t('errorHint')}
      onRetry={day.refetch}
      seeAll={SEE_ALL}
    />
  );
}
