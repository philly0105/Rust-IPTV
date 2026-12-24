import { memo, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useRpcQuery } from '@/api/query';
import { itemKey, type Channel, type GuideSearchHit, type Source } from '@/api/types';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { useNow } from '@/features/live/hooks/useNow';
import { plainChannelName } from '@/features/live/lib/channelName';
import { floorTo, ms, shiftPrograms } from '@/features/live/lib/epgTime';
import { useMyListState } from '@/features/mylist/hooks/useMyList';
import { leaveUp } from '@/shell/arrowFlow';
import { ChannelMenuContext } from '@/shell/dashboard/cards';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { ROW_GRID, SectionHeader, Skeleton, cn } from '@/ui';

import { resumeKey } from '../../hooks/queries';
import { usePosterMenu } from '../../hooks/usePosterMenu';
import type { SearchLocks } from '../../hooks/useSearchLocks';
import { detailHref, groupDuplicateHits, type GroupedHit, type SearchGroup, type SearchGroupKind, type SearchHit, type SearchMore } from '../../lib/search';
import { bestAnswer, leadingProgrammes, type ProgrammeRow } from '../../lib/searchAnswer';
import { BestAnswerCard } from './BestAnswer';
import { ChannelTiles, ChannelTilesTop, TOP_CHANNELS, useOnNow, type PlayChannel } from './ChannelTiles';
import { ProgrammeRowItem, useProgrammeKit, type ProgrammeKit } from './ProgrammeRows';
import { menuItemOf, TitleGrid, TitleRail } from './TitleHits';

/** Programmes beside the best answer: as many as stand level with its card, more where that is taller. */
const SIDE_ROWS = 4;
const SIDE_ROWS_WIDE = 6;
const WIDE = '(min-width: 1700px)';
/** Programmes under "More on TV" before "See all". */
const MORE_PROGRAMMES = 6;
/**
 * Movies and series each this few share one row of posters: two short rows left two empty areas and
 * pushed the channels below the first screen on a phone.
 */
const SHORT_ROW = 3;
/** How far ahead "Next on" looks in a channel's guide. */
const NEXT_HOURS = 12;

const NO_ROWS: readonly ProgrammeRow[] = [];
const NO_HITS: readonly SearchHit[] = [];

/** What a channel airs after what is on now, from the guide on this device. */
function useNextOn(channel: Channel | undefined, now: number): readonly ProgrammeRow[] {
  const { epgOffsetMinutes } = useDisplayPrefs();
  // Floored to 5 minutes, so the query holds still between renders.
  const from = floorTo(now, 300_000) - epgOffsetMinutes * 60_000;
  const on = !!channel && !channel.isRadio;
  const args = { ref: channel?.ref ?? { sourceId: '', contentType: 'live' as const, itemId: '' }, from: new Date(from).toISOString(), to: new Date(from + NEXT_HOURS * 3_600_000).toISOString() };
  const programs = useRpcQuery('epg.programs', args, { enabled: on, staleTime: 60_000 }).data;
  return useMemo(() => {
    if (!on || !programs) return NO_ROWS;
    return shiftPrograms(programs, epgOffsetMinutes)
      .filter((p) => ms(p.start) > now)
      .slice(0, SIDE_ROWS_WIDE)
      .map((program, index): ProgrammeRow => {
        const { ref, name, number, logoUrl, categoryId } = channel;
        const hit: GuideSearchHit = {
          ref,
          channelName: name,
          program,
          ...(number !== undefined ? { channelNumber: number } : {}),
          ...(logoUrl ? { logoUrl } : {}),
          ...(categoryId ? { categoryId } : {}),
        };
        return { key: program.start, hit, index, at: ms(program.start), end: ms(program.end), also: [] };
      });
  }, [on, programs, epgOffsetMinutes, now, channel]);
}

/** The column beside the best answer. */
function Side({ title, section, seeAll, children }: { title: string; section: string; seeAll?: string | undefined; children: ReactNode }) {
  const id = `search-side-${section}`;
  return (
    // Pulled out by the rows' own padding, so their pictures and buttons stand in line with the page.
    <section aria-labelledby={id} data-search-section={section} className="-ms-2 -me-2 min-w-0 @min-[58rem]/results:me-[-0.9375rem]">
      <SectionHeader id={id} title={title} seeAll={seeAll ? { to: seeAll } : undefined} className="px-2" />
      {children}
    </section>
  );
}

function SideRows({ rows, kit, solo }: { rows: readonly ProgrammeRow[]; kit: ProgrammeKit; solo?: boolean }) {
  return (
    <ul>
      {rows.map((row) => (
        <ProgrammeRowItem key={row.key} row={row} kit={kit} solo={solo} />
      ))}
    </ul>
  );
}

function SideSkeleton({ rows }: { rows: number }) {
  return (
    <div aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 p-2">
          <Skeleton className="aspect-video w-30 shrink-0 rounded-[0.75rem] max-sm:w-23" />
          <span className="grid flex-1 gap-2">
            <Skeleton className="h-4 w-3/5" />
            <Skeleton className="h-3 w-2/5 opacity-70" />
          </span>
        </div>
      ))}
    </div>
  );
}

export interface TopResultsProps {
  query: string;
  /** Only one kind of thing was found, and nothing on TV: the page shows all of it, with no tabs. */
  whole: boolean;
  groups: readonly SearchGroup[];
  more: SearchMore;
  programmes: readonly ProgrammeRow[];
  programmesMore: boolean;
  /** The guide has not answered yet. */
  programmesPending: boolean;
  /** The guide's search failed: said where its programmes would be. */
  programmesError: ReactNode;
  sources: readonly Source[];
  showSource: boolean;
  strip: boolean;
  resume: ReadonlyMap<string, number>;
  locked: SearchLocks['locked'];
  /** The address of one type's tab. */
  typeHref: (kind: string) => string;
  onPlayChannel: PlayChannel;
  onWatchProgramme: (hit: GuideSearchHit) => void;
  /** A result is about to open: its place, in which part of the page. */
  onOpen: (index: number, section: string) => void;
  /** The place, in the part named, of the result that Back returns to. */
  openedIndex?: number | undefined;
  openedSection?: string | undefined;
}

/**
 * The answer in one page: the likeliest result large, with what the guide has for it beside it, then a
 * slice of every type, the one the query found most of first, or all there is of the only one. A title
 * that several sources carry is one poster in a slice. Each part numbers its results from 0 and carries
 * its name (`data-search-section`), so Back finds the one that was opened.
 *
 * Memoized: typing in the field re-renders the page, not this.
 */
export const TopResults = memo(function TopResults({
  query,
  whole,
  groups,
  more,
  programmes,
  programmesMore,
  programmesPending,
  programmesError,
  sources,
  showSource,
  strip,
  resume,
  locked,
  typeHref,
  onPlayChannel,
  onWatchProgramme,
  onOpen,
  openedIndex,
  openedSection,
}: TopResultsProps) {
  const { t } = useTranslation('vod');
  const navigate = useNavigate();
  const now = useNow();
  const { kit, dialog } = useProgrammeKit({ sources, showSource, strip, onWatch: onWatchProgramme });
  const sideRows = useMediaQuery(WIDE) ? SIDE_ROWS_WIDE : SIDE_ROWS;

  // What the user has already wins among equals.
  const saved = useMyListState().keys;
  const live = useMemo(() => groups.find((g) => g.kind === 'live')?.hits ?? NO_HITS, [groups]);
  const firstChannels = useMemo(() => live.slice(0, TOP_CHANNELS * 2).map((h) => h.ref), [live]);
  const favorites = useRpcQuery('favorites.contains', { refs: firstChannels }, { enabled: firstChannels.length > 0, staleTime: 30_000 }).data;
  const leading = useMemo(() => leadingProgrammes(programmes, query, now), [programmes, query, now]);
  const best = useMemo(() => {
    const favorite = new Set((favorites ?? []).map(itemKey));
    return bestAnswer({
      groups,
      programmes: leading,
      query,
      locked: (h) => locked(h.item),
      known: (h) => saved.has(itemKey(h.ref)) || favorite.has(itemKey(h.ref)) || (resume.get(resumeKey(h.ref)) ?? 0) > 0,
    });
  }, [groups, leading, query, locked, favorites, saved, resume]);

  // What stands beside it: what comes next on a channel, else the guide's programmes.
  const channel = best?.kind === 'channel' ? (best.hit.item as Channel) : undefined;
  const next = useNextOn(channel, now);
  const others = useMemo(() => (best?.kind === 'programme' ? leading.filter((r) => r !== best.row) : leading), [leading, best]);
  const beside = next.length > 0 ? 'next' : others.length > 0 || programmesError ? 'tv' : programmesPending ? 'waiting' : undefined;
  const onTv = beside === 'tv' ? others.slice(0, sideRows) : NO_ROWS;
  const moreOnTv = others.slice(onTv.length, onTv.length + MORE_PROGRAMMES);

  // The best answer is not said again in the lists under it, whose numbers stay the tabs' own.
  const channels = useMemo(() => (channel ? live.filter((h) => h.item !== channel) : live), [live, channel]);
  // All of the channels ask for themselves.
  const nowRefs = useMemo(() => {
    const shown = whole ? [] : channels.slice(0, TOP_CHANNELS);
    return best?.kind === 'channel' ? [best.hit, ...shown] : shown;
  }, [channels, best, whole]);
  const on = useOnNow(nowRefs, locked);
  const titles = useMemo(
    () =>
      groups
        .filter((g) => g.kind !== 'live')
        .map((g) => {
          const folded = showSource ? groupDuplicateHits(g.hits) : g.hits.map((hit): GroupedHit => ({ hit, others: [] }));
          return { kind: g.kind, count: g.hits.length, folded: best?.kind === 'title' ? folded.filter((f) => f.hit !== best.hit) : folded };
        }),
    [groups, showSource, best],
  );

  const only = whole ? groups[0]?.kind : undefined;
  const rest = useMemo(() => (!only || only === 'live' ? NO_HITS : (groups[0]?.hits ?? NO_HITS).filter((h) => best?.kind !== 'title' || h !== best.hit)), [only, groups, best]);
  const openOne = useCallback((index: number) => only && onOpen(index, only), [only, onOpen]);

  const openMenu = useContext(ChannelMenuContext);
  const posterMenu = usePosterMenu({ sourceKind: undefined, resume, openDetails: (ref) => void navigate(detailHref(ref) ?? '#') });
  const openPosterMenu = posterMenu.open;
  const titleMenu = useCallback((hit: SearchHit, pos: { x: number; y: number }) => openPosterMenu(menuItemOf(hit), 0, pos), [openPosterMenu]);
  const channelMenu = useCallback(
    (hit: SearchHit, pos: { x: number; y: number }) => openMenu?.({ pos, channel: hit.item as Channel, onPlay: () => onPlayChannel(hit.item as Channel, hit) }),
    [openMenu, onPlayChannel],
  );

  const count = (n: number, capped: boolean | undefined) => (capped ? t('searchCountMore', { count: n }) : n);
  const facts = { resume, locked, showSource };
  const sections: { count: number; node: ReactNode }[] = [];
  const allOfOne = (kind: SearchGroupKind, node: ReactNode) => (
    <section aria-labelledby="search-top-all" data-search-section={kind}>
      <SectionHeader id="search-top-all" title={t(`group_${kind}`)} count={count(groups[0]!.hits.length, more[kind])} className={kind === 'live' ? 'mb-1' : 'mb-3'} />
      {node}
    </section>
  );
  const short = titles.length === 2 && titles.every((x) => x.folded.length <= SHORT_ROW);
  if (short) {
    const all = titles.reduce((n, x) => n + x.count, 0);
    const folded = titles.flatMap((x) => x.folded);
    if (folded.length > 0)
      sections.push({
        count: all,
        node: <TitleRail key="titles" section="titles" title={t('group_titles')} count={count(all, titles.some((x) => more[x.kind]))} folded={folded} menu={titleMenu} {...facts} />,
      });
  } else {
    for (const { kind, count: all, folded } of titles) {
      if (folded.length === 0) continue;
      sections.push({
        count: all,
        node: <TitleRail key={kind} section={kind} title={t(`group_${kind}`)} count={count(all, more[kind])} folded={folded} seeAll={typeHref(kind)} menu={titleMenu} {...facts} />,
      });
    }
  }
  if (channels.length > 0) {
    sections.push({
      count: live.length,
      node: (
        <section key="live" aria-labelledby="search-top-live" data-search-section="live">
          <SectionHeader id="search-top-live" title={t('group_live')} count={count(live.length, more.live)} seeAll={{ to: typeHref('live') }} className="mb-1" />
          <ChannelTilesTop hits={channels} locked={locked} showSource={showSource} strip={strip} onPlay={onPlayChannel} on={on} />
        </section>
      ),
    });
  }
  // Most results first; a tie keeps the order above (movies, series, channels). Sort is stable.
  sections.sort((a, b) => b.count - a.count);
  return (
    <div className="@container/results flex flex-col gap-8" data-testid="search-top">
      {(best || beside) && (
        <div className={cn('grid grid-cols-[minmax(0,1fr)] gap-6', best && beside && '@min-[58rem]/results:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]')}>
          {best && (
            <BestAnswerCard
              answer={best}
              kit={kit}
              alone={!beside}
              showSource={showSource}
              strip={strip}
              program={channel && on.get(itemKey(channel.ref))}
              onPlayChannel={onPlayChannel}
              onTitleMenu={titleMenu}
              onChannelMenu={channelMenu}
            />
          )}
          {beside === 'next' && channel && (
            <Side section="next" title={t('nextOn', { channel: plainChannelName(channel.name, strip) })}>
              <SideRows rows={next.slice(0, sideRows)} kit={kit} solo />
            </Side>
          )}
          {beside === 'tv' && (
            <Side section="programmes" title={t('onTv')} seeAll={moreOnTv.length === 0 && others.length > 0 ? typeHref('programmes') : undefined}>
              <SideRows rows={onTv} kit={kit} />
              {programmesError}
            </Side>
          )}
          {beside === 'waiting' && (
            <Side section="waiting" title={t('onTv')}>
              <SideSkeleton rows={sideRows} />
            </Side>
          )}
        </div>
      )}
      {only === 'live'
        ? channels.length > 0 && allOfOne(only, <ChannelTiles hits={channels} locked={locked} showSource={showSource} strip={strip} onPlay={onPlayChannel} />)
        : only
          ? rest.length > 0 &&
            allOfOne(only, <TitleGrid kind={only} hits={rest} initialIndex={openedSection === only ? openedIndex : undefined} onOpen={openOne} onLeaveTop={leaveUp} {...facts} />)
          : sections.map((x) => x.node)}
      {(moreOnTv.length > 0 || (programmesError && beside !== 'tv')) && (
        <section aria-labelledby="search-top-programmes" data-search-section="more-programmes">
          <SectionHeader
            id="search-top-programmes"
            title={t(beside === 'tv' ? 'moreOnTv' : 'onTv')}
            count={programmes.length > 0 ? count(programmes.length, programmesMore) : undefined}
            seeAll={programmes.length > 0 ? { to: typeHref('programmes') } : undefined}
            className="mb-1"
          />
          <ul className={ROW_GRID}>
            {moreOnTv.map((row) => (
              <ProgrammeRowItem key={row.key} row={row} kit={kit} />
            ))}
          </ul>
          {beside !== 'tv' && programmesError}
        </section>
      )}
      {posterMenu.element}
      {dialog}
    </div>
  );
});
