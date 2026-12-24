/**
 * The one row of tools on the guide's sheet: whose channels these are, which day, and a menu for the
 * rest. Memoised with stable handlers, so a scroll frame or a cursor move of the grid does not
 * re-render it (L2-perf-ui-1); the day it names comes from a context only that label reads.
 */

import { CalendarClock, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Heart, LayoutList, ListFilter, ListVideo, LocateFixed, Settings2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { ChipRow, chipClass, FilterChip, IconButton, Menu, Tooltip, type MenuItem } from '@/ui';

import { ScopePicker, type PickerSection } from '../components/ScopePicker';
import { DAY, formatDay, formatTimeRange } from '../lib/epgTime';
import { GENRES, genreColor, type Genre } from './genre';
import { dayName, guideJumps, jumpDayName, viewLead, type GuideJump } from './layout';
import { guideViewParam, type GuideView } from './viewChannels';
import { GUIDE_ZOOM_SLOT_PX } from './zoom';

/** Marks the scope's views (favorites, a list) and sources apart from the source's group ids. */
const VIEW_OPTION = '@view:';
const SOURCE_OPTION = '@source:';

/** The time on screen, for the day label. */
export const GuideWindowContext = createContext<{ start: number; end: number }>({ start: 0, end: 0 });

/** How long after a jump the window is read out: the view has moved by then. */
const JUMP_ANNOUNCE_MS = 400;

/**
 * Reads the window's span out after an explicit jump (`seq` changes), not on every scroll: the
 * labels themselves were live regions, so each horizontal scroll step was spoken (w-a11y-08).
 */
export const GuideWindowAnnouncer = memo(function GuideWindowAnnouncer({ seq, lang }: { seq: number; lang: string }) {
  const { start, end } = useContext(GuideWindowContext);
  const latest = useRef({ start, end });
  useLayoutEffect(() => {
    latest.current = { start, end };
  });
  const [text, setText] = useState('');
  useEffect(() => {
    if (seq === 0) return;
    const id = window.setTimeout(() => {
      const w = latest.current;
      setText(`${formatDay(w.start, lang)} ${formatTimeRange(w.start, w.end, lang)}`);
    }, JUMP_ANNOUNCE_MS);
    return () => window.clearTimeout(id);
  }, [seq, lang]);
  return (
    <span role="status" className="sr-only" data-testid="guide-window-announce">
      {text}
    </span>
  );
});

/** The day on screen; pressing it opens Jump to date and time. Its name for screen readers has the times too. */
const GuideDayButton = memo(function GuideDayButton({ now, lang, onOpen }: { now: number; lang: string; onOpen(): void }) {
  const { t } = useTranslation('guide');
  const { start, end } = useContext(GuideWindowContext);
  const day = dayName(viewLead(start), now, lang);
  // As wide as the longest of the days around now: the tools beside it hold still as a scroll passes midnight.
  const longest = useMemo(() => Math.max(...[-DAY, 0, DAY].map((d) => dayName(now + d, now, lang).length)), [now, lang]);
  return (
    <Tooltip content={t('jumpTitle')} shortcut="t" describe={false}>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={onOpen}
        data-testid="guide-window"
        style={{ minWidth: `calc(${longest}ch + 1.5rem)` }}
        className="inline-flex h-10 shrink-0 items-center justify-center rounded-control px-3 text-ui whitespace-nowrap text-fg-muted tabular hover:bg-hover hover:text-fg active:bg-active motion-safe:transition-colors"
      >
        {day}
        <span className="sr-only">
          , {formatDay(start, lang)} {formatTimeRange(start, end, lang)}, {t('jumpTitle')}
        </span>
      </button>
    </Tooltip>
  );
});

/** What the genre picker offers, wherever it is drawn. */
function useGenreSections(): PickerSection[] {
  const { t } = useTranslation('guide');
  return useMemo(
    () => [
      { id: 'all', options: [{ value: '', label: t('allGenres') }] },
      { id: 'genres', options: GENRES.map((g) => ({ value: g, label: t(`genre_${g}`), icon: <span className="size-2 rounded-full" style={{ background: genreColor(g) }} /> })) },
    ],
    [t],
  );
}

export interface GuideRareTools {
  /** The time scale's step (GUIDE_ZOOM_SLOT_PX). */
  zoom: number;
  onZoom(delta: 1 | -1): void;
  /** CB-GUIDE-GENRE: the genre the cells are filtered to. */
  genre: Genre | null;
  onGenre(genre: Genre | null): void;
  onShiftDay(days: 1 | -1): void;
  /** Opens Jump to date and time. */
  onOpenJump(): void;
  /** Scrolls to the playing channel's row; undefined while it is on screen or not in this list. */
  onGoToPlaying?: (() => void) | undefined;
}

/** The genre filter and the menu of what is needed now and then: in the row, or in a phone's header. */
export const GuideMore = memo(function GuideMore({ zoom, onZoom, genre, onGenre, onShiftDay, onOpenJump, onGoToPlaying }: GuideRareTools) {
  const { t } = useTranslation('live');
  const { t: tg } = useTranslation('guide');
  const navigate = useNavigate();
  const genres = useGenreSections();
  const items = useMemo((): MenuItem[] => {
    const step = (icon: typeof ChevronsLeft) => {
      const Icon = icon;
      return <Icon aria-hidden size={18} className="rtl:rotate-180" />;
    };
    return [
      ...(onGoToPlaying ? [{ id: 'playing', label: tg('goToPlaying'), icon: <LocateFixed aria-hidden size={18} />, onSelect: onGoToPlaying }] : []),
      { id: 'jump', label: tg('jumpTitle'), icon: <CalendarClock aria-hidden size={18} />, hint: 't', onSelect: onOpenJump },
      { id: 'previous-day', label: t('previousDay'), icon: step(ChevronsLeft), onSelect: () => onShiftDay(-1) },
      { id: 'next-day', label: t('nextDay'), icon: step(ChevronsRight), onSelect: () => onShiftDay(1) },
      { id: 'sep-zoom', type: 'separator' },
      { id: 'zoom-in', label: tg('zoomIn'), icon: <ZoomIn aria-hidden size={18} />, disabled: zoom >= GUIDE_ZOOM_SLOT_PX.length - 1, onSelect: () => onZoom(1) },
      { id: 'zoom-out', label: tg('zoomOut'), icon: <ZoomOut aria-hidden size={18} />, disabled: zoom <= 0, onSelect: () => onZoom(-1) },
      { id: 'sep-settings', type: 'separator' },
      { id: 'settings', label: tg('epgSettings'), icon: <Settings2 aria-hidden size={18} />, onSelect: () => void navigate('/settings/epg') },
    ];
  }, [onGoToPlaying, onOpenJump, onShiftDay, onZoom, zoom, navigate, t, tg]);
  return (
    <>
      <ScopePicker
        label={tg('genreFilter')}
        value={genre ?? ''}
        sections={genres}
        onChange={(v) => onGenre((v || null) as Genre | null)}
        triggerIcon={<ListFilter size={18} />}
        openOnArrows={false}
        testId="guide-genre-picker"
      />
      <Menu items={items} label={t('common:moreActions')} triggerClassName="sm:size-10" />
    </>
  );
});

export interface GuideToolsProps extends GuideRareTools {
  sources: readonly { id: string; name: string; channelCount?: number }[] | undefined;
  sourceId: string;
  categories: readonly { id: string; name: string; itemCount?: number; hidden?: boolean }[] | undefined;
  categoryId: string | undefined;
  view: GuideView | undefined;
  lists: readonly { id: string; name: string }[] | undefined;
  /** The guides hold programmes: offer the view of the channels that have some. */
  withGuideView: boolean;
  /** A phone's row is the scope and the days; the rest is in its header (GuideMore, the search). */
  phone: boolean;
  /** Which of the jumps is on screen. */
  jump: GuideJump['id'] | null;
  now: number;
  onQuery(key: string, value: string | undefined): void;
  onJump(at: number): void;
  onNow(): void;
  /** Earlier or later by most of what is on screen. */
  onStep(dir: 1 | -1): void;
  /** Where the page's search field goes. */
  searchSlot(el: HTMLElement | null): void;
}

export const GuideTools = memo(function GuideTools({
  sources,
  sourceId,
  categories,
  categoryId,
  view,
  lists,
  withGuideView,
  phone,
  jump,
  now,
  onQuery,
  onJump,
  onNow,
  onStep,
  searchSlot,
  ...rare
}: GuideToolsProps) {
  const { t, i18n } = useTranslation('live');
  const { t: tg } = useTranslation('guide');
  const lang = i18n.language;
  const { genre, onGenre, onOpenJump } = rare;
  // One source with channels and it is on show (most accounts): naming it chose nothing.
  const several = !!sources && (sources.length > 1 || (sources[0] !== undefined && sources[0].id !== sourceId));
  // LG-11: all channels (and those of them with guide data: a patchy guide leaves most rows empty),
  // then the views (favorites, each custom list), the sources, and the source's groups.
  const sections: PickerSection[] = useMemo(
    () => [
      {
        id: 'all',
        options: [
          { value: '', label: t('allChannels'), icon: <LayoutList size={14} /> },
          ...(withGuideView ? [{ value: `${VIEW_OPTION}${guideViewParam({ kind: 'withGuide' })}`, label: tg('viewWithGuide'), icon: <CalendarClock size={14} /> }] : []),
        ],
      },
      {
        id: 'views',
        heading: t('pickerViews'),
        options: [
          { value: `${VIEW_OPTION}${guideViewParam({ kind: 'favorites' })}`, label: tg('viewFavorites'), icon: <Heart size={14} /> },
          ...(lists ?? []).map((l) => ({
            value: `${VIEW_OPTION}${guideViewParam({ kind: 'list', id: l.id })}`,
            label: tg('viewList', { name: l.name }),
            icon: <ListVideo size={14} />,
          })),
        ],
      },
      ...(several ? [{ id: 'sources', heading: t('guideSource'), options: sources.map((s) => ({ value: `${SOURCE_OPTION}${s.id}`, label: s.name, count: s.channelCount })) }] : []),
      {
        id: 'groups',
        heading: t('groups'),
        options: (categories ?? []).filter((c) => !c.hidden).map((c) => ({ value: c.id, label: c.name, count: c.itemCount })),
      },
    ],
    [categories, lists, withGuideView, several, sources, t, tg],
  );
  const pick = (v: string) => {
    if (v.startsWith(SOURCE_OPTION)) onQuery('source', v.slice(SOURCE_OPTION.length));
    else if (v.startsWith(VIEW_OPTION)) onQuery('view', v.slice(VIEW_OPTION.length));
    else onQuery('category', v || undefined);
  };
  const also = useMemo(() => [`${SOURCE_OPTION}${sourceId}`], [sourceId]);
  const jumps = useMemo(() => guideJumps(now), [now]);
  const days = useRef<HTMLDivElement>(null);
  // The day on screen is in view among the days too: a phone shows two or three of them.
  useEffect(() => {
    const row = days.current;
    const chip = jump ? row?.querySelector<HTMLElement>(`[data-jump="${jump}"]`) : null;
    if (!row || !chip || row.scrollWidth <= row.clientWidth) return;
    const a = row.getBoundingClientRect();
    const b = chip.getBoundingClientRect();
    row.scrollLeft += b.left + b.width / 2 - (a.left + a.width / 2);
  }, [jump, lang]);
  return (
    <div data-testid="guide-tools" className="relative z-20 flex shrink-0 items-center gap-2.5 px-(--page-gutter) pt-3 pb-1.5 max-sm:gap-2">
      <ScopePicker
        label={t('channels')}
        // For a list or group that is no longer there, and while they load.
        placeholder={t('channels')}
        value={view ? `${VIEW_OPTION}${guideViewParam(view)}` : (categoryId ?? '')}
        also={also}
        sections={sections}
        onChange={pick}
        optionIcon={false}
        openOnArrows={false}
        // A long group name takes a second line before it is cut.
        wrapLabel
        className="h-11 max-w-64 max-sm:max-w-[55%]"
        // Live TV's region select over the groups, sharing its pick for this source.
        regionScope={`${sourceId}:live`}
        testId="guide-scope"
      />
      {genre ? (
        <FilterChip pressed dot={genreColor(genre)} count={<X aria-hidden size={14} />} onClick={() => onGenre(null)} data-testid="guide-genre-active">
          {tg(`genre_${genre}`)}
        </FilterChip>
      ) : null}
      <ChipRow ref={days} role="group" aria-label={t('guideTime')} data-testid="guide-time" wrapperClassName="flex-1">
        {jumps.map(({ id, at }) => (
          <button key={id} type="button" data-jump={id} aria-pressed={jump === id} onClick={() => (id === 'now' ? onNow() : onJump(at))} className={chipClass(jump === id)}>
            {id === 'now' ? t('jumpToNow') : id === 'tonight' ? tg('tonight') : jumpDayName(at, now, lang)}
          </button>
        ))}
      </ChipRow>
      {phone ? null : (
        <>
          <div className="flex shrink-0 items-center gap-0.5">
            {/* The results hang from the field, so its place is what they are placed by. */}
            <div ref={searchSlot} className="relative" />
            <GuideMore {...rare} />
          </div>
          <GuideDayButton now={now} lang={lang} onOpen={onOpenJump} />
          <div className="flex shrink-0 items-center gap-2.5">
            <IconButton icon={<ChevronLeft aria-hidden size={18} className="rtl:rotate-180" />} onClick={() => onStep(-1)} label={tg('earlier')} className="size-10 bg-hover text-fg hover:bg-active" />
            <IconButton icon={<ChevronRight aria-hidden size={18} className="rtl:rotate-180" />} onClick={() => onStep(1)} label={tg('later')} className="size-10 bg-hover text-fg hover:bg-active" />
          </div>
        </>
      )}
    </div>
  );
});
