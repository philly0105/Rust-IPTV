/**
 * What the page is about: every sport, the teams they follow, or one league. Each chip counts its games of
 * the picked day, and a red dot marks one with a game on now.
 */

import { Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { ChipRow, FilterChip, cn } from '../deps';
import { LEAGUES, type League } from '../lib/types';

export const LEAGUE_KEYS: Record<League, string> = { nfl: 'leagueNfl', cfb: 'leagueCfb', nba: 'leagueNba', mlb: 'leagueMlb' };
/** Where room is short (a card's line, a phone's chips): "NCAAF" for college football. */
export const LEAGUE_SHORT_KEYS: Record<League, string> = { nfl: 'leagueNfl', cfb: 'leagueCfbShort', nba: 'leagueNba', mlb: 'leagueMlb' };

/** One league, the followed teams' games of every league, or everything. */
export type View = League | 'mine' | null;

function Label({ text, short, live }: { text: string; short?: string; live: boolean }) {
  const { t } = useTranslation('sports');
  return (
    <>
      {short && short !== text ? (
        <>
          <span aria-hidden className="sm:hidden">
            {short}
          </span>
          <span className="max-sm:sr-only">{text}</span>
        </>
      ) : (
        text
      )}
      {live ? (
        <>
          <span aria-hidden className="ms-1.5 inline-block size-1.5 -translate-y-1.5 rounded-full bg-live-dot" data-testid="sports-league-live" />
          <span className="sr-only">{`, ${t('shell:railOnNow')}`}</span>
        </>
      ) : null}
    </>
  );
}

export function LeagueFilter({
  value,
  onChange,
  counts,
  mine,
  live,
  className,
}: {
  value: View;
  onChange(next: View): void;
  /** Games of the picked day per league; left out while the day loads, and a league's left out when it failed. */
  counts?: Partial<Record<League, number>> | undefined;
  /** Games of the followed teams, or undefined while no team is followed. */
  mine: number | undefined;
  /** Leagues with a game in progress. */
  live: ReadonlySet<League>;
  className?: string;
}) {
  const { t } = useTranslation('sports');
  // A count for every sport only when every league answered: a sum without a failed league would be too low.
  const total = counts && LEAGUES.every((l) => counts[l] !== undefined) ? LEAGUES.reduce((sum, l) => sum + (counts[l] ?? 0), 0) : undefined;
  return (
    <ChipRow role="group" aria-label={t('leagues')} wrapperClassName={className ?? 'min-w-0 flex-1'} data-testid="sports-leagues">
      <FilterChip pressed={value === null} count={total} onClick={() => onChange(null)} data-testid="sports-view-all">
        <Label text={t('allSports')} live={live.size > 0} />
      </FilterChip>
      <FilterChip
        pressed={value === 'mine'}
        count={mine}
        onClick={() => onChange('mine')}
        icon={<Star aria-hidden size={16} className={cn('shrink-0', value === 'mine' && 'fill-current')} />}
        title={t(mine === undefined ? 'pickTeams' : 'myTeamsHint')}
        // With no team followed the press asks for them first.
        aria-haspopup={mine === undefined ? 'dialog' : undefined}
        data-testid="sports-my-teams"
      >
        {t('myTeams')}
      </FilterChip>
      {LEAGUES.map((l) => (
        // A league with no games that day reads as empty before it is picked.
        <FilterChip key={l} pressed={value === l} count={counts?.[l]} onClick={() => onChange(l)} className={cn(counts?.[l] === 0 && value !== l && 'text-fg-subtle')} data-testid={`sports-view-${l}`}>
          <Label text={t(LEAGUE_KEYS[l])} short={t(LEAGUE_SHORT_KEYS[l])} live={live.has(l)} />
        </FilterChip>
      ))}
    </ChipRow>
  );
}
