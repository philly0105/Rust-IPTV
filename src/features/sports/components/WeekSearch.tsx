/**
 * The days ahead, for a question the picked day cannot answer: when a searched team, or one of theirs, plays
 * next. It reads the week's scoreboards on a press (React Query keeps each day, so the day strip opens them at
 * once afterwards) and lists the games it finds, each opening its day.
 */

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { EmptyState, SearchEverythingLink, SectionHeader } from '../deps';
import { useSportsDays } from '../hooks/useGames';
import { dayLabel, matchUp } from '../lib/say';
import { LEAGUES, type Game } from '../lib/types';
import { LEAGUE_SHORT_KEYS } from './LeagueFilter';
import { MatchTile } from './MatchArt';

/** At most this many games: the next few are the answer, not the whole season. */
const SHOWN = 8;

export function WeekSearch({
  days,
  today,
  finds,
  query,
  onPick,
}: {
  days: readonly string[];
  /** 'YYYY-MM-DD', today in the East. */
  today: string;
  /** Which games are the answer. */
  finds(game: Game): boolean;
  /** What was typed, or null when it is about the followed teams. */
  query: string | null;
  onPick(game: Game): void;
}) {
  const { t, i18n } = useTranslation('sports');
  const lang = i18n.language;
  // Every league: a team plays in one, whichever is picked.
  const week = useSportsDays(days, LEAGUES);
  const found = useMemo(() => week.games.filter(finds).slice(0, SHOWN), [week.games, finds]);
  if (found.length === 0) {
    if (week.loading) {
      return (
        <p role="status" className="py-10 text-center text-body text-fg-muted" data-testid="sports-week-loading">
          {t('searchingWeek')}
        </p>
      );
    }
    // No game this week: the search of everything may still find the team's channel or a show about it.
    return (
      <EmptyState
        size="inline"
        title={query === null ? t('noMyTeamsWeek') : t('noTeamWeek', { query })}
        description={t('emptyDayHint')}
        action={query === null ? undefined : <SearchEverythingLink query={query} size="sm" />}
      />
    );
  }
  return (
    <section aria-labelledby="sports-week-heading" className="flex flex-col gap-2" data-testid="sports-week">
      <SectionHeader id="sports-week-heading" title={t('nextGames')} />
      <ul className="-mx-2 grid grid-cols-[repeat(auto-fill,minmax(min(27rem,100%),1fr))] gap-x-4">
        {found.map((g) => (
          <li key={g.key} className="min-w-0">
            <button
              type="button"
              onClick={() => onPick(g)}
              className="flex w-full min-w-0 items-center gap-3.5 rounded-lg p-2 text-start hover:bg-hover active:bg-pressed"
              data-testid="sports-week-game"
            >
              <MatchTile game={g} />
              <span className="grid min-w-0 flex-1 gap-px">
                <span dir="auto" className="truncate text-match-parent text-body leading-5.5 font-semibold text-fg">
                  {matchUp(g, t)}
                </span>
                <span className="truncate text-body-sm text-fg-muted tabular">
                  {dayLabel(g, today, lang, t)} · {t(LEAGUE_SHORT_KEYS[g.league])}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
