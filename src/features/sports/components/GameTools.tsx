/**
 * What the page lists: which sport or teams, which day, only what their channels show, and whether scores do.
 * Two rows that stay under the top bar while the cards scroll. On a phone the chips scroll away with the page, a
 * sheet has all of it, and the button that opens the sheet comes within reach of the thumb once the chips are gone.
 */

import { Hd, SlidersHorizontal, Tv } from 'lucide-react';
import { useEffect, useId, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { listSeparator } from '@/lib/intl';

import { Button, Dialog, FilterChip, IconButton, SearchInput, Switch, Toggle, Tools, cn } from '../deps';
import type { League } from '../lib/types';
import { DayChips, DayStrip, useDayNames } from './DayStrip';
import { LEAGUE_KEYS, LeagueFilter, type View } from './LeagueFilter';

/** A filter that may be on, with what it is called and what it does. */
export interface PageFilter {
  on: boolean;
  label: string;
  hint: string;
  count?: number | undefined;
  toggle(): void;
}

export interface GameToolsProps {
  view: View;
  onView(next: View): void;
  counts: Partial<Record<League, number>> | undefined;
  mine: number | undefined;
  live: ReadonlySet<League>;
  days: readonly string[];
  day: string;
  today: string;
  onDay(day: string): void;
  /** The day tabs' panel is `${dayPanel}-${day}`. */
  dayPanel: string;
  query: string;
  onQuery(query: string): void;
  scores: boolean;
  onScores(on: boolean): void;
  /** Only what a channel of theirs shows. Null with no source. */
  watchable: PageFilter | null;
  /** Only channels in full HD and up. Null with no source. */
  quality: PageFilter | null;
  /** The sheet with all of it, on a phone. */
  onSheet(open: boolean): void;
}

/** Something is left out that the chips do not show. */
const narrowed = (p: GameToolsProps): boolean => !p.scores || p.query.trim() !== '' || !!p.watchable?.on || !!p.quality?.on;

function Dot({ className }: { className?: string }) {
  return <span aria-hidden className={cn('size-2 shrink-0 rounded-full bg-warning', className)} />;
}

/** On a phone they are in the sheet, and one that is on is here too: what hides games says so by its name. */
function ChannelFilters({ watchable, quality }: Pick<GameToolsProps, 'watchable' | 'quality'>) {
  const off = (f: PageFilter) => (f.on ? undefined : 'max-sm:hidden');
  if (!watchable && !quality) return null;
  return (
    <div className={cn('flex shrink-0 items-center gap-1.5', !watchable?.on && !quality?.on && 'max-sm:hidden')} data-testid="sports-filters">
      {watchable ? (
        <FilterChip
          pressed={watchable.on}
          onClick={watchable.toggle}
          icon={<Tv aria-hidden size={16} className="shrink-0" />}
          count={watchable.count}
          title={watchable.hint}
          className={off(watchable)}
          data-testid="sports-streams-only"
        >
          {watchable.label}
        </FilterChip>
      ) : null}
      {quality ? (
        <FilterChip pressed={quality.on} onClick={quality.toggle} icon={<Hd aria-hidden size={16} className="shrink-0" />} title={quality.hint} className={off(quality)} data-testid="sports-quality">
          {quality.label}
        </FilterChip>
      ) : null}
    </div>
  );
}

export function GameTools({ ref, ...p }: GameToolsProps & { ref?: RefObject<HTMLDivElement | null> }) {
  const { t } = useTranslation('sports');
  const scoresId = useId();
  return (
    <Tools ref={ref} className="flex-col items-stretch gap-1.5 max-sm:flex-nowrap [@media(max-height:39.99rem)]:static" data-testid="sports-toolbar">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="relative sm:hidden">
          <IconButton variant="secondary" label={t('filters')} icon={<SlidersHorizontal aria-hidden size={18} />} aria-haspopup="dialog" onClick={() => p.onSheet(true)} data-testid="sports-open-filters" />
          {narrowed(p) ? <Dot className="absolute end-0.5 top-0.5" /> : null}
        </span>
        <LeagueFilter value={p.view} onChange={p.onView} counts={p.counts} mine={p.mine} live={p.live} />
        <span className="inline-flex h-11 shrink-0 items-center gap-3 rounded-control ps-4.5 pe-1.5 pill-dark max-sm:hidden">
          <label htmlFor={scoresId} className="cursor-pointer text-ui font-medium text-fg">
            {t('showScores')}
          </label>
          <Switch id={scoresId} checked={p.scores} onCheckedChange={p.onScores} data-testid="sports-scores" />
        </span>
        <SearchInput value={p.query} onChange={p.onQuery} placeholder={t('searchTeams')} className="w-56 shrink-0 max-lg:w-48 max-sm:hidden" data-page-search="" data-testid="sports-search" />
      </div>
      <div className="flex min-w-0 items-center gap-2.5">
        <DayStrip className="flex-1" days={p.days} value={p.day} today={p.today} onChange={p.onDay} panelIdPrefix={p.dayPanel} />
        <ChannelFilters watchable={p.watchable} quality={p.quality} />
      </div>
    </Tools>
  );
}

/** The phone's sheet, and its button over the foot of the page while the chips (`tools`) are out of sight above. */
export function ThumbFilters({ tools, open, ...p }: GameToolsProps & { tools: RefObject<HTMLDivElement | null>; open: boolean }) {
  const { t, i18n } = useTranslation('sports');
  const dayName = useDayNames(p.today);
  const [away, setAway] = useState(false);
  useEffect(() => {
    const bar = tools.current;
    if (!bar || typeof IntersectionObserver === 'undefined') return;
    // The first few lines of the window are the bar's: what is behind it is out of sight.
    const io = new IntersectionObserver(([e]) => setAway(!!e && !e.isIntersecting && e.boundingClientRect.top < (e.rootBounds?.top ?? 0)), { rootMargin: '-64px 0px 0px 0px' });
    io.observe(bar);
    return () => io.disconnect();
  }, [tools]);
  const viewName = p.view === null ? t('allSports') : p.view === 'mine' ? t('myTeams') : t(LEAGUE_KEYS[p.view]);
  const named = [viewName, dayName(p.day), p.query.trim(), ...[p.watchable, p.quality].map((f) => (f?.on ? f.label : ''))].filter(Boolean);
  const close = () => p.onSheet(false);
  return (
    // In the page's flow, so its end has room for the button under the last thing there is to read.
    <div className="pointer-events-none sticky bottom-3 z-5 mt-6 flex justify-center px-(--page-gutter) sm:hidden">
      <Button
        icon={<SlidersHorizontal aria-hidden size={16} />}
        onClick={() => p.onSheet(true)}
        aria-haspopup="dialog"
        aria-label={[t('filters'), ...named].join(listSeparator(i18n.language))}
        className={cn(
          'max-w-full bg-deep shadow-3 motion-safe:transition-[opacity,translate,visibility]',
          away || open ? 'pointer-events-auto' : 'invisible translate-y-3 opacity-0',
        )}
        data-testid="sports-thumb-filters"
      >
        <span className="truncate">
          {viewName} · {dayName(p.day)}
        </span>
        {narrowed(p) ? <Dot /> : null}
      </Button>
      <Dialog
        open={open}
        onClose={close}
        title={t('filters')}
        testId="sports-filter-sheet"
        footer={
          // It takes the focus, so that the search field does not bring up a phone's keyboard at once.
          <Button variant="primary" className="w-full" onClick={close} data-autofocus="">
            {t('showGames')}
          </Button>
        }
      >
        <div className="flex flex-col gap-5">
          <SearchInput value={p.query} onChange={p.onQuery} placeholder={t('searchTeams')} />
          <LeagueFilter
            value={p.view}
            onChange={(next) => {
              // The teams are asked for in a dialog of their own.
              if (next === 'mine' && p.mine === undefined) close();
              p.onView(next);
            }}
            counts={p.counts}
            mine={p.mine}
            live={p.live}
            className="w-full"
          />
          <DayChips days={p.days} value={p.day} today={p.today} onChange={p.onDay} />
          <Toggle checked={p.scores} onChange={p.onScores} label={t('showScores')} />
          {[p.watchable, p.quality].map((f) => (f ? <Toggle key={f.label} checked={f.on} onChange={f.toggle} label={f.label} description={f.hint} /> : null))}
        </div>
      </Dialog>
    </div>
  );
}
