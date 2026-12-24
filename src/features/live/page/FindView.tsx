import { Search } from 'lucide-react';
import { memo, useEffect, useId, useMemo, useRef, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import { itemKey, sameRef, type Channel } from '@/api/types';
import { SearchEverythingLink } from '@/shell/SearchEverythingLink';
import { Button, EmptyState, ErrorState, FilterChip } from '@/ui';

import { useEntryChannels, useLiveViewChannels, type ChannelEntry, type LiveView } from '../hooks/useLiveViewChannels';
import { usePagedChannels } from '../hooks/usePagedChannels';
import { floorTo, MINUTE, ms } from '../lib/epgTime';
import { ChannelGrid } from './ChannelGrid';
import type { ListShared } from './GroupView';
import { joinChannels } from './joinChannels';
import { headHeights, useSize } from './layout';
import type { GroupReading } from './LiveBlocks';

/** How many channels to list for what is on them. */
const ON_NOW_MAX = 24;
/** One letter is on everywhere. */
const ON_NOW_FROM = 2;
/** The guide is asked about steps of this length, so its answer holds between two ticks of the page's clock. */
const ON_NOW_STEP = 5 * MINUTE;

/** The group, the favorites or what was watched last, that the words were typed over. */
export interface FindPlace {
  label: string;
  groupId: string | undefined;
  view: LiveView | undefined;
}

export interface FindViewProps extends Omit<ListShared, 'layout'> {
  reading: GroupReading;
  words: string;
  /** The channel with this number, when the words are one. */
  numbered: Channel | undefined;
  place: FindPlace | null;
  /** Only the channels of `place`, not all of the source's. */
  onlyHere: boolean;
  onOnlyHere(on: boolean): void;
  countLabel(count: number): string;
  onClear(): void;
  /** Set while the keyboard waits to go to what is found. */
  toList: RefObject<boolean>;
}

const NOTHING: readonly ChannelEntry[] = [];
const none = () => undefined;

/** Channels whose programme on now holds the words, from the guide the app has. */
function useOnNow(p: { sourceId: string; words: string; enabled: boolean; now: number; offset: number; locked(channel: Channel): boolean; skip: ReadonlySet<string> }): { entries: readonly ChannelEntry[]; pending: boolean } {
  const { sourceId, words, now, locked, skip } = p;
  const enabled = p.enabled && words.length >= ON_NOW_FROM;
  const guideNow = now - p.offset * MINUTE;
  const from = floorTo(guideNow, ON_NOW_STEP);
  const hits = useRpcQuery('epg.search', { sourceId, query: words, from: new Date(from).toISOString(), to: new Date(from + ON_NOW_STEP).toISOString(), limit: ON_NOW_MAX * 2 }, { enabled, staleTime: ON_NOW_STEP, keepPrevious: true });
  const entries = useMemo(() => {
    if (!enabled || !hits.data) return NOTHING;
    const seen = new Set<string>();
    return hits.data
      .filter((h) => {
        const key = itemKey(h.ref);
        if (seen.has(key) || skip.has(key) || ms(h.program.start) > guideNow || ms(h.program.end) <= guideNow) return false;
        // What is on a locked channel waits for the PIN, also as an answer.
        if (locked({ ref: h.ref, categoryId: h.categoryId ?? '' } as Channel)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, ON_NOW_MAX)
      .map((h): ChannelEntry => ({ ref: h.ref, snapshot: { title: h.channelName, posterUrl: h.logoUrl } }));
  }, [enabled, hits.data, guideNow, locked, skip]);
  return { entries, pending: enabled && hits.isPending };
}

/** The channels that match what is typed: by number, by name, and by what is on them now. */
export const FindView = memo(function FindView({ reading, words, numbered, place, onlyHere, onOnlyHere, countLabel, onClear, toList, live, ...grid }: FindViewProps) {
  const { t } = useTranslation('live');
  const { sourceId, radio, now, epgOffsetMinutes } = reading;
  const headingId = useId();
  const onNowId = useId();
  const heads = headHeights(useSize());
  const here = onlyHere ? place : null;
  const inGroup = usePagedChannels({ ...reading, sourceId: here?.view ? '' : sourceId, categoryId: here?.groupId, search: words });
  const inView = useLiveViewChannels(here?.view, { sourceId, contentType: radio ? 'radio' : 'live', search: words, now, epgOffsetMinutes });
  const named = inView ?? inGroup;

  // The number's channel leads, unless it does already.
  const first = named.getChannel(0);
  const leads = !!numbered && !here && !(first && sameRef(first.ref, numbered.ref));
  const lead = useMemo(
    (): readonly ChannelEntry[] => (numbered && leads ? [{ ref: numbered.ref, snapshot: { title: numbered.name, posterUrl: numbered.logoUrl, subtitle: numbered.categoryName } }] : NOTHING),
    [numbered, leads],
  );
  const leading = useEntryChannels(lead, { known: true, isLoading: false, error: null, retry: none, now, epgOffsetMinutes });
  const names = useMemo(() => joinChannels(leading, named), [leading, named]);

  const skip = useMemo(() => new Set(names.loaded.map((l) => itemKey(l.channel.ref))), [names.loaded]);
  const onNow = useOnNow({ sourceId, words, enabled: !radio && !here && !live.locksPending, now, offset: epgOffsetMinutes, locked: live.locked, skip });
  const airing = useEntryChannels(onNow.entries, { known: !onNow.pending, isLoading: onNow.pending, error: null, retry: none, now, epgOffsetMinutes });

  const total = names.total;
  const listId = `find|${sourceId}|${radio ? 'r' : 'l'}|${here ? (here.view ?? here.groupId) : ''}|${words}`;
  const found = (total ?? 0) + (airing.total ?? 0);
  const settled = total !== undefined && !names.refreshing && !onNow.pending;

  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!toList.current || !settled) return;
    const first = root.current?.querySelector<HTMLElement>('[data-row-index][tabindex="0"]');
    // Found, but not drawn yet: the next drawing has it.
    if (!first && found > 0) return;
    toList.current = false;
    first?.focus();
  });

  return (
    <div ref={root} className="grid grid-cols-[minmax(0,1fr)] px-(--page-gutter)" data-testid="live-found">
      {/* Heard as the words narrow the list. */}
      <p className="sr-only" aria-live="polite">
        {settled && found > 0 ? countLabel(found) : ''}
      </p>
      <section aria-labelledby={headingId}>
        <div className="flex items-center gap-3" style={{ height: heads.head, marginTop: heads.above, marginBottom: heads.below }}>
          <h2 id={headingId} className="flex min-w-0 items-baseline gap-2.5 text-title">
            <span dir="auto" className="truncate text-match-parent">
              {t(radio ? 'stationsFor' : 'channelsFor', { query: words })}
            </span>
          </h2>
          {total ? <span className="shrink-0 text-body-sm text-fg-subtle tabular">{countLabel(total)}</span> : null}
          {place && (
            <FilterChip pressed={onlyHere} onClick={() => onOnlyHere(!onlyHere)} className="ms-auto max-w-[50%]" data-testid="live-find-here">
              {t('onlyIn', { group: place.label })}
            </FilterChip>
          )}
        </div>
        {names.error && total === undefined ? (
          <ErrorState error={names.error} title={t('channelsLoadFailed')} onRetry={names.retry} />
        ) : total !== 0 || names.refreshing ? (
          <ChannelGrid {...grid} id={listId} label={t(radio ? 'stationsFor' : 'channelsFor', { query: words })} paged={names} shape="list" live={live} groups={!here} main />
        ) : null}
      </section>
      {onNow.entries.length > 0 && (
        <section aria-labelledby={onNowId} data-testid="live-found-on-now">
          <h2 id={onNowId} className="flex items-center text-title" style={{ height: heads.head, marginTop: heads.above, marginBottom: heads.below }}>
            {t('guide:airingNow')}
          </h2>
          <ChannelGrid {...grid} id={`${listId}|now`} label={t('guide:airingNow')} paged={airing} shape="list" live={live} groups main={total === 0} expected={onNow.entries.length} />
        </section>
      )}
      {settled && found === 0 && !names.error && (
        <EmptyState
          icon={<Search size={24} />}
          title={t(radio ? 'noStationSearchResults' : 'noSearchResults', { query: words })}
          description={here ? t('noSearchResultsInGroup', { group: here.label }) : t('findElsewhere')}
          action={
            <>
              {here ? (
                <Button variant="primary" onClick={() => onOnlyHere(false)} data-testid="live-search-all">
                  {t(radio ? 'searchAllStations' : 'searchAllChannels')}
                </Button>
              ) : (
                <SearchEverythingLink query={words} />
              )}
              <Button variant="ghost" onClick={onClear}>
                {t('clearSearch')}
              </Button>
            </>
          }
        />
      )}
    </div>
  );
});
