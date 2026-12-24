/**
 * The teams to follow, by league, with a search. The scoreboards are the only list of teams there is, so these
 * are the ones with a game around now: the day the page shows, today and the week ahead, which it reads while
 * this is open (the same few boards the team search reads for the week).
 */

import { Star } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Dialog, SearchInput, Skeleton, cn, intlLocale } from '../deps';
import { leagueOfKey, setFollowed, teamKey, useFollowedTeams, useTeamLooks, type TeamLook } from '../hooks/useFollowedTeams';
import { useSportsDays } from '../hooks/useGames';
import { namesMatchQuery } from '../lib/filter';
import { LEAGUES, type Game } from '../lib/types';
import { LEAGUE_KEYS } from './LeagueFilter';
import { OnOpen } from './OnOpen';
import { TeamDisc } from './TeamMarks';

export interface TeamPickerProps {
  open: boolean;
  /** Games the page has at hand. */
  games: readonly Game[];
  /** Today and the days ahead, to read as well. */
  days: readonly string[];
  onClose(): void;
}

const NO_DAYS: readonly string[] = [];

/** A side that is not settled yet ("TBD", or "LAD/SD" under a negative id) is nobody to follow. */
const isTeam = (team: { id: string; displayName: string }): boolean => !team.id.startsWith('-') && !/^TBD\b/i.test(team.displayName);

function Picker({ open, games, days, onClose }: TeamPickerProps) {
  const { t, i18n } = useTranslation('sports');
  const [query, setQuery] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const followed = useFollowedTeams();
  const looks = useTeamLooks();
  const week = useSportsDays(open ? days : NO_DAYS, LEAGUES);
  const leagues = useMemo(() => {
    // A followed team without a game these days is here too, to let go of it.
    const all = new Map<string, TeamLook>(looks);
    for (const g of [...games, ...week.games]) for (const team of [g.away, g.home]) if (isTeam(team)) all.set(teamKey(g.league, team), team);
    const order = new Intl.Collator(intlLocale(i18n.language)).compare;
    return LEAGUES.map((league) => ({
      league,
      teams: [...all].filter(([key]) => leagueOfKey(key) === league).sort((a, b) => order(a[1].displayName, b[1].displayName)),
    }));
  }, [games, week.games, looks, i18n.language]);
  const found = leagues
    .map(({ league, teams }) => ({ league, teams: teams.filter(([, l]) => namesMatchQuery([l.displayName, l.shortDisplayName, l.abbreviation], query)) }))
    .filter(({ teams }) => teams.length > 0);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={t('pickTeams')}
      description={t('pickTeamsHint')}
      initialFocus={field}
      testId="sports-team-picker"
      bodyClassName="flex min-h-0 flex-col gap-3"
      footer={
        <Button variant="primary" onClick={onClose}>
          {t('lists:done')}
        </Button>
      }
    >
      <SearchInput
        ref={field}
        value={query}
        onChange={setQuery}
        placeholder={t('searchTeams')}
        onKeyDown={(e) => {
          const first = e.key === 'ArrowDown' ? list.current?.querySelector<HTMLElement>('button') : null;
          if (!first) return;
          e.preventDefault();
          first.focus();
        }}
      />
      {/* One height whatever the search finds, so the field stays where it is. */}
      <div ref={list} className="-mx-2.5 flex h-[min(30rem,52dvh)] flex-col gap-5 overflow-y-auto pt-1" data-testid="sports-teams">
        {found.map(({ league, teams }) => (
          <section key={league} aria-labelledby={`sports-teams-${league}`} className="flex flex-col gap-1">
            <h3 id={`sports-teams-${league}`} className="px-2.5 text-title-sm text-fg">
              {t(LEAGUE_KEYS[league])}
            </h3>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(17rem,100%),1fr))]">
              {teams.map(([key, look]) => {
                const on = followed.has(key);
                return (
                  <li key={key} className="min-w-0">
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => setFollowed(key, !on, look)}
                      className="flex w-full min-w-0 items-center gap-3 rounded-lg px-2.5 py-1.5 text-start hover:bg-hover active:bg-pressed"
                      data-testid="sports-pick-team"
                      data-team={key}
                    >
                      <TeamDisc team={look} />
                      <span dir="auto" className={cn('min-w-0 flex-1 truncate text-match-parent text-ui', on ? 'font-semibold text-fg' : 'text-fg-muted')}>
                        {look.displayName}
                      </span>
                      <Star aria-hidden size={18} className={cn('shrink-0', on ? 'fill-current text-warning' : 'text-fg-subtle')} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {found.length === 0 && !week.loading ? (
          <p className="px-2.5 py-6 text-center text-body text-fg-muted" data-testid="sports-no-team">
            {query.trim() ? t('noTeamFound', { query: query.trim() }) : t('noTeamsNow')}
          </p>
        ) : null}
        {week.loading ? (
          <div role="status" aria-busy="true" aria-label={t('loading')} className="grid grid-cols-[repeat(auto-fill,minmax(min(17rem,100%),1fr))]">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="flex items-center gap-3 px-2.5 py-1.5">
                <Skeleton className="size-9 rounded-full" />
                <Skeleton className="h-4 w-36" />
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

export function TeamPicker(props: TeamPickerProps) {
  return (
    <OnOpen open={props.open}>
      <Picker {...props} />
    </OnOpen>
  );
}
