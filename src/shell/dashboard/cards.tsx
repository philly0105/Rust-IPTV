import { Ellipsis, Play, Search } from 'lucide-react';
import { createContext, useContext, useMemo, type ComponentProps, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { type Channel, type ItemRef, type ItemSnapshot, type SeriesItem, type Source, type SourceKind } from '@/api/types';
import { ChannelName } from '@/features/live/components/ChannelLogo';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { useLongPress } from '@/features/live/hooks/useLongPress';
import { isRunningPhase, progressFraction, useImportProgressFeed, useSourceProgress } from '@/features/sources/lib/progress';
import { useOpenTitles, type OpenTitleItem } from '@/features/vod/components/OpenTitle';
import { PosterCard } from '@/features/vod/components/PosterCard';
import { usePrefetchIntent, type PrefetchTarget } from '@/features/vod/hooks/prefetch';
import type { PosterMenuItem } from '@/features/vod/hooks/usePosterMenu';
import { plainChannelName } from '@/lib/channelName';
import { intlLocale, listSeparator } from '@/lib/intl';
import { CARD_ART, CARD_ROOT, LivePill, ProgressBar, TINT, Tooltip, WideArt, cn, initialsOf, tintVars, useMergedRef, useScaledPx, useTooltip, type OpenCards } from '@/ui';

import { focusRoom } from '../ambient';
import { Shot, ShotLogo } from '../Ident';
import { sourceHomePath } from '../railLinks';
import { kindShortKey } from '../sourceKind';
import type { RailCardProps } from './DashboardRail';

/** The focusable card; its frames and its press are drawn on the picture (CARD_ART). */
const cardRoot = cn(CARD_ROOT, 'block w-full rounded-lg text-start');

/**
 * A letter or a digit in any script. Tried after the ASCII class (P2-HOME-6): the Unicode property
 * test was 3 ms of a cold Home at a 4x slowdown, for its two or three parts per card, and nearly
 * every part (a Latin title, a year, a count) has an ASCII letter or digit.
 */
const ASCII_WORD = /[A-Za-z0-9]/;
const ANY_WORD = /[\p{L}\p{N}]/u;

/** First-strong isolate (U+2068 ... U+2069): a part's own script sets its direction. */
const isolate = (part: string) => (ASCII_WORD.test(part) || ANY_WORD.test(part) ? `\u2068${part}\u2069` : part);

/**
 * Joins short facts ("120 channels", "40 movies") with the locale's separator,
 * each fact bidi-isolated so a Latin name or a year keeps its place in an RTL
 * list and vice versa. Falsy and empty parts are dropped. Exported for tests.
 */
export function joinList(parts: readonly (string | number | false | null | undefined)[], language: string): string {
  return parts
    .filter((p): p is string | number => p !== false && p !== null && p !== undefined && p !== '')
    .map((p) => isolate(String(p)))
    .join(listSeparator(language));
}

/** In-app path for an item's detail (movie/series) or browse (live/radio) page. */
export function itemPath(ref: ItemRef): string {
  const sid = encodeURIComponent(ref.sourceId);
  const iid = encodeURIComponent(ref.itemId);
  switch (ref.contentType) {
    case 'movie':
      return `/s/${sid}/movie/${iid}`;
    case 'series':
      return `/s/${sid}/series/${iid}`;
    case 'radio':
      return `/s/${sid}/radio`;
    default:
      return `/s/${sid}/live`;
  }
}

/**
 * Source kinds by source id, for hover prefetch targets (C4). The dashboard
 * provides it from `sources.list`; a card outside a provider, or of a source
 * not in it, simply does not prefetch.
 */
export const SourceKindContext = createContext<ReadonlyMap<string, SourceKind> | null>(null);

/**
 * The detail-page prefetch target for a movie or series ref, or null (no ref,
 * another content type, or an unknown source kind). Memoised on the ref's
 * fields, so a card re-rendered with an equal ref keeps the same target.
 */
export function usePrefetchTarget(ref: ItemRef | undefined, posterUrl?: string, backdropUrl?: string): PrefetchTarget | null {
  const kinds = useContext(SourceKindContext);
  const sourceId = ref?.sourceId;
  const contentType = ref?.contentType;
  const itemId = ref?.itemId;
  const sourceKind = sourceId !== undefined ? kinds?.get(sourceId) : undefined;
  return useMemo(() => {
    if (sourceId === undefined || itemId === undefined || !sourceKind) return null;
    if (contentType !== 'movie' && contentType !== 'series') return null;
    const target: PrefetchTarget = { ref: { sourceId, contentType, itemId }, sourceKind };
    if (posterUrl) target.posterUrl = posterUrl;
    if (backdropUrl) target.backdropUrl = backdropUrl;
    return target;
  }, [sourceId, contentType, itemId, sourceKind, posterUrl, backdropUrl]);
}

/** The two caption lines of every wide card (and of the row's placeholders, DashboardRail). */
const CAPTION_TITLE = 'mt-3 block truncate text-match-parent text-base leading-5.5 font-semibold text-fg';
const CAPTION_LINE = 'flex min-w-0 items-center gap-1.75 text-body-sm leading-5.5 text-fg-muted';

/** Between two facts of a card's line: drawn, not read (the card has a name of its own). */
function Dot() {
  return (
    <span aria-hidden className="shrink-0 text-fg-subtle">
      ·
    </span>
  );
}

/** On hover and focus: a press plays. At the end of the picture, clear of a logo or a name on it. */
function PlayMark() {
  return (
    <span
      aria-hidden
      className={cn(
        'absolute end-3 bottom-5.5 z-1 grid size-11 scale-80 place-items-center rounded-full on-white opacity-0',
        'group-hover/card:scale-100 group-hover/card:opacity-100 group-focus-visible/card:scale-100 group-focus-visible/card:opacity-100',
        'motion-safe:transition-[opacity,scale] motion-safe:duration-(--duration-fast)',
      )}
    >
      <Play size={18} className="translate-x-px fill-current" />
    </span>
  );
}

/** How far it has run, over the foot of the picture. A button's content is presentational, so it is drawn only. */
function FootBar({ value }: { value: number }) {
  return (
    <span className="absolute inset-x-3 bottom-2.75">
      <ProgressBar value={Math.min(1, value)} max={1} tone="glass" decorative />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Posters.

export interface RailPosterProps {
  rail: RailCardProps;
  itemRef: ItemRef;
  /** The title without its year. */
  title: string;
  posterUrl?: string | undefined;
  /** Warmed with its page when the pointer or the focus rests on the poster (C4). */
  backdropUrl?: string | undefined;
  year?: number | undefined;
  rating?: number | undefined;
  /** Finished: a tick in the corner. */
  watched?: boolean | undefined;
  /** What the accessible name says besides ("Show", the source's name). */
  meta?: string | undefined;
  /** The accessible name also says when the title is in My List. Off in the row of My List itself, where all are. */
  saysSaved?: boolean;
}

function useRailPoster({ rail, itemRef, title, posterUrl, backdropUrl, year, rating, watched, meta, saysSaved = true }: RailPosterProps): ComponentProps<typeof PosterCard> {
  const openPosterMenu = useContext(PosterMenuContext);
  const kinds = useContext(SourceKindContext);
  const openMenu = openPosterMenu
    ? (pos: { x: number; y: number }) => {
        const item: PosterMenuItem = { ref: itemRef, name: title };
        if (year) item.year = year;
        if (posterUrl) item.posterUrl = posterUrl;
        openPosterMenu({ pos, item, sourceKind: kinds?.get(itemRef.sourceId) });
      }
    : undefined;
  // iOS fires no contextmenu on a long press of a link (it shows its own preview): a timer does.
  const longPress = useLongPress((x, y) => openMenu?.({ x, y }));
  const snapshot: ItemSnapshot = { title, contentType: itemRef.contentType };
  return {
    title,
    href: itemPath(itemRef),
    posterUrl,
    year,
    rating,
    watched,
    meta,
    sourceId: itemRef.sourceId,
    myList: saysSaved ? { itemRef, snapshot } : undefined,
    prefetch: usePrefetchTarget(itemRef, posterUrl, backdropUrl) ?? undefined,
    link: {
      ...rail,
      ...menuHandlers<HTMLAnchorElement>(openMenu),
      ...(openMenu ? longPress : {}),
      // A long press opens the menu: no link preview or text selection on touch.
      className: 'pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]',
    },
  };
}

/**
 * A title in one of Home's rows: the poster of the Movies page as the row's Tab stop, with the poster's
 * menu on a right click, the menu key and a long press. It opens into its card in place (the row's
 * `open`), and a press opens its page.
 */
export function RailPoster(props: RailPosterProps) {
  return <PosterCard {...useRailPoster(props)} />;
}

/**
 * The `open` of a row of {@link RailPoster}s: each opens into its card in place, with the poster's own
 * menu on a right click. `title` says what an entry is about; undefined for one that does not open.
 */
export function useOpenPosters<T>(title: (entry: T) => OpenTitleItem | undefined): OpenCards<T> {
  const kinds = useContext(SourceKindContext);
  const openMenu = useContext(PosterMenuContext);
  const kindOf = (entry: T) => kinds?.get(title(entry)?.ref.sourceId ?? '');
  return useOpenTitles<T>({
    title: (entry) => title(entry) ?? NOTHING,
    sourceKind: kindOf,
    menu:
      openMenu &&
      ((entry, _index, pos) => {
        const { ref, title: name, year, posterUrl } = title(entry) ?? NOTHING;
        openMenu({ pos, item: { ref, name, ...(year ? { year } : {}), ...(posterUrl ? { posterUrl } : {}) }, sourceKind: kindOf(entry) });
      }),
  });
}

const NOTHING: OpenTitleItem = { ref: { sourceId: '', contentType: 'movie', itemId: '' }, title: '' };

/**
 * A title that TMDB calls trending. Without an `itemRef` none of the sources is known to have it: a press
 * looks for it, and a magnifier says so. Both are one and the same link, so the focus stays on it when
 * the source is found.
 */
export function TrendingPoster({ itemRef, ...props }: Omit<RailPosterProps, 'itemRef'> & { itemRef: ItemRef | undefined }) {
  const { t } = useTranslation('shell');
  const label = t('findInSources');
  const { triggerProps, tooltip } = useTooltip({ content: itemRef ? null : label, describe: false });
  const found = useRailPoster({ ...props, itemRef: itemRef ?? NOTHING.ref });
  const { rail, title, posterUrl, year } = props;
  const ref = useMergedRef(rail.ref, triggerProps.ref);
  return (
    <>
      {itemRef ? (
        <PosterCard {...found} link={{ ...found.link, ref }} />
      ) : (
        <PosterCard
          title={title}
          href={`/search?q=${encodeURIComponent(title)}`}
          posterUrl={posterUrl}
          year={year}
          opens={false}
          badge={
            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-glass-strong text-on-glass">
              <Search aria-hidden size={14} />
            </span>
          }
          badgeLabel={label}
          link={{ ...rail, ...triggerProps, ref }}
        />
      )}
      {tooltip}
    </>
  );
}

/** A show by its name: the picture, and the name large in the middle of it. */
export function NameCard({ rail, show, sourceName }: { rail: RailCardProps; show: SeriesItem; sourceName?: string | undefined }) {
  const { t, i18n } = useTranslation('shell');
  const openPosterMenu = useContext(PosterMenuContext);
  const kinds = useContext(SourceKindContext);
  const title = show.titleBase || show.title;
  const { ref, posterUrl, backdropUrl, year } = show;
  const intent = usePrefetchIntent(usePrefetchTarget(ref, posterUrl, backdropUrl));
  const openMenu = openPosterMenu
    ? (pos: { x: number; y: number }) =>
        openPosterMenu({ pos, item: { ref, name: title, ...(year ? { year } : {}), ...(posterUrl ? { posterUrl } : {}) }, sourceKind: kinds?.get(ref.sourceId) })
    : undefined;
  const longPress = useLongPress((x, y) => openMenu?.({ x, y }));
  const art = { url: backdropUrl ?? posterUrl ?? null, sourceId: ref.sourceId, name: title };
  return (
    <Link
      to={itemPath(ref)}
      aria-label={joinList([title, t('series'), year, sourceName], i18n.language)}
      {...rail}
      {...menuHandlers<HTMLAnchorElement>(openMenu)}
      {...(openMenu ? longPress : {})}
      onPointerEnter={(e) => {
        intent.onPointerEnter(e);
        if (e.pointerType === 'mouse') focusRoom(art);
      }}
      onPointerLeave={() => {
        intent.onPointerLeave();
        focusRoom(null);
      }}
      onFocus={(e) => {
        intent.onFocus(e);
        if (e.currentTarget.matches(':focus-visible')) focusRoom(art);
      }}
      onBlur={() => {
        intent.onBlur();
        focusRoom(null);
      }}
      className={cn(cardRoot, 'pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]')}
    >
      <span className={cn(CARD_ART, 'block aspect-video bg-surface-2')}>
        <WideArt title={title} wide={backdropUrl} poster={posterUrl} posterAt="none" sourceId={ref.sourceId} />
        <span className="absolute inset-0 bg-[radial-gradient(90%_90%_at_50%_50%,rgb(0_0_0/0.52),rgb(0_0_0/0.1)_80%)]" />
        <span className="absolute inset-0 grid place-items-center px-[13%] text-center">
          <span dir="auto" className="line-clamp-3 text-[1.5rem] leading-[1.06] font-bold tracking-[-0.03em] text-balance text-white">
            {title}
          </span>
        </span>
      </span>
    </Link>
  );
}

/** A channel card asking for its menu (Run 2 C2): where to draw it, the channel, and the card's Play. */
export interface ChannelMenuRequest {
  pos: { x: number; y: number };
  channel: Channel;
  onPlay(): void;
  /** What is on now, under the channel's name in the menu's header. */
  nowTitle?: string;
  /**
   * The rail's own actions (Remove from history, Remove from this list), with the channel's
   * Organize entries. One with the id {@link REMOVE_FAVORITE_ID} is the favourite heart's removal.
   */
  extra?: CardMenuItem[];
}

/** A rail's Remove from favorites (the Favorite channels rail), which the menu's heart uses for the removal. */
export const REMOVE_FAVORITE_ID = 'remove-favorite';

/**
 * Opens the dashboard's channel menu. `ChannelMenuHost` (ChannelCardMenu.tsx) provides it; with no
 * provider, or no `channel` on the card, a channel card has no menu.
 */
export const ChannelMenuContext = createContext<((request: ChannelMenuRequest) => void) | null>(null);

/** Anchor for a menu opened from the keyboard: near the card's inline start, low on its artwork. */
function menuAnchor(el: HTMLElement): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  const rtl = getComputedStyle(el).direction === 'rtl';
  return { x: rtl ? r.right - 48 : r.left + 48, y: r.top + Math.min(r.height - 8, 96) };
}

/**
 * Anchor for a menu a "more" button opens: just under the button, from its inline start (the
 * menu grows toward the inline end and keeps inside the window).
 */
export function buttonMenuAnchor(el: HTMLElement): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  const rtl = getComputedStyle(el).direction === 'rtl';
  return { x: rtl ? r.right : r.left, y: r.bottom + 4 };
}

/** Right click, the context-menu key and Shift+F10 on a card, as one pair of handlers (`open` gets where to draw the menu). */
export function menuHandlers<E extends HTMLElement>(open: ((pos: { x: number; y: number }) => void) | undefined) {
  if (!open) return {};
  return {
    onContextMenu: (e: MouseEvent<E>) => {
      e.preventDefault();
      // Focused, so closing the menu hands focus back to this card.
      e.currentTarget.focus({ preventScroll: true });
      // A keyboard-made contextmenu event (no keydown seen) has no pointer position.
      open(e.clientX === 0 && e.clientY === 0 ? menuAnchor(e.currentTarget) : { x: e.clientX, y: e.clientY });
    },
    onKeyDown: (e: KeyboardEvent<E>) => {
      if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
      e.preventDefault();
      e.stopPropagation();
      open(menuAnchor(e.currentTarget));
    },
  };
}

// ---------------------------------------------------------------------------
// Channels.

export interface ChannelCardProps {
  rail: RailCardProps;
  /** The provider's name; the card draws its country tag quietly, or hides it by the setting. */
  name: string;
  logoUrl?: string | undefined;
  number?: number | undefined;
  /** The programme on air, with its picture when the guide has one. */
  now?: string | undefined;
  still?: string | undefined;
  /** 0..1 of the programme gone by. */
  nowProgress?: number | undefined;
  /** "19 min left". */
  left?: string | undefined;
  /** Its source, when there are several: in the card's name, and in its line while nothing is known to be on. */
  sourceName?: string | undefined;
  isRadio?: boolean | undefined;
  ariaLabel?: string | undefined;
  onPlay(): void;
  /** The channel the menu acts on; without it the card has no menu. */
  channel?: Channel | undefined;
  sourceId?: string | undefined;
  /** The row's own actions in the menu. */
  menuExtra?: CardMenuItem[] | undefined;
}

/** `openMenu` bound to one channel, or undefined where there is no menu. */
export function useChannelMenu(channel: Channel | undefined, onPlay: () => void, nowTitle?: string, extra?: CardMenuItem[]): ((pos: { x: number; y: number }) => void) | undefined {
  const openMenu = useContext(ChannelMenuContext);
  if (!channel || !openMenu) return undefined;
  return (pos) => openMenu({ pos, channel, onPlay, ...(nowTitle ? { nowTitle } : {}), ...(extra ? { extra } : {}) });
}

/**
 * The hover text of a channel's name, which its line may cut: as the provider writes it, and from which
 * source when there are several. On the line, not on the button, where it would be read out as well.
 */
export const hoverName = (name: string, sourceName: string | undefined): string => (sourceName ? `${name} · ${sourceName}` : name);

/** A channel, wide: what is on, on which channel and how long it still runs. A press watches it in the full window. */
export function ChannelCard({ rail, name, logoUrl, number, now, still, nowProgress, left, sourceName, isRadio, ariaLabel, onPlay, channel, sourceId, menuExtra }: ChannelCardProps) {
  const { t, i18n } = useTranslation('shell');
  const { stripCountryPrefix: strip } = useDisplayPrefs();
  const menu = useChannelMenu(channel, onPlay, now, menuExtra);
  const longPress = useLongPress((x, y) => menu?.({ x, y }));
  const logoSize = useScaledPx(LOGO_PX);
  // Named as the card shows it ("ESPN2 FHD (US)"), not the provider's "US| ESPN2 FHD".
  const label = plainChannelName(name, strip);
  const from = sourceId ?? channel?.ref.sourceId;
  return (
    <div className="group/wide relative min-w-0">
      <button
        type="button"
        {...rail}
        onClick={onPlay}
        {...menuHandlers<HTMLButtonElement>(menu)}
        {...(menu ? longPress : {})}
        aria-label={joinList([ariaLabel ?? t('playTitle', { title: label }), now, sourceName], i18n.language)}
        className={cardRoot}
      >
        <span className={cn(CARD_ART, 'block aspect-video')}>
          <Shot still={still} name={name} logo={logoUrl} number={number ?? channel?.number} sourceId={from} className="absolute inset-0 h-full rounded-none">
            <ShotLogo name={name} logo={logoUrl} sourceId={from} size={logoSize} className="start-3 top-3" />
          </Shot>
          <PlayMark />
          {nowProgress !== undefined && <FootBar value={nowProgress} />}
        </span>
        {now ? (
          <span dir="auto" title={now} className={CAPTION_TITLE}>
            {now}
          </span>
        ) : (
          <ChannelName name={name} strip={strip} title={hoverName(name, sourceName)} className={CAPTION_TITLE} />
        )}
        <span className={CAPTION_LINE}>
          {isRadio ? <span className="shrink-0">{t('radio')}</span> : <LivePill dot="still" className="gap-2 leading-5.5" />}
          {now ? (
            <>
              <Dot />
              <ChannelName name={name} strip={strip} title={hoverName(name, sourceName)} className="min-w-0 truncate text-match-parent" />
              {left && (
                <>
                  <Dot />
                  <span className="shrink-0 tabular">{left}</span>
                </>
              )}
            </>
          ) : (
            (sourceName || !isRadio) && (
              <>
                <Dot />
                <span dir="auto" title={sourceName} className="min-w-0 truncate text-match-parent">
                  {sourceName ?? t('player:zapNoGuide')}
                </span>
              </>
            )
          )}
        </span>
      </button>
      {menu && <CardMenuButton label={t('moreActionsFor', { title: label })} tabIndex={rail.tabIndex} onOpen={(el) => menu(buttonMenuAnchor(el))} />}
    </div>
  );
}

/** The logo on a card's picture: 2.25rem. */
const LOGO_PX = 34;

// ---------------------------------------------------------------------------
// Half-watched titles, and the menus of all of these cards.

/** A card asking for a menu of plain actions (Continue watching): where to draw it, its name and its items. */
export interface CardMenuRequest {
  pos: { x: number; y: number };
  label: string;
  items: CardMenuItem[];
  /** Drawn above the items (a phone's sheet covers the card): the title and its episode or time left. */
  header?: { title: string; subtitle?: string };
}

export interface CardMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  onSelect(): void;
}

/** Opens a card's action menu. `ChannelMenuHost` provides it; without it a card has no menu. */
export const CardMenuContext = createContext<((request: CardMenuRequest) => void) | null>(null);

/** A movie or series poster asking for the Movies grids' poster menu (usePosterMenu): where to draw it, and the title. */
export interface PosterMenuRequest {
  pos: { x: number; y: number };
  item: PosterMenuItem;
  /** The title's source kind, for Play; unknown, Play opens the details instead. */
  sourceKind: SourceKind | undefined;
}

/** Opens a poster's menu. `ChannelMenuHost` provides it; without it a poster has no menu. */
export const PosterMenuContext = createContext<((request: PosterMenuRequest) => void) | null>(null);

/**
 * The visible "more" button of a card, beside the card's own button (a button inside a button is a
 * nested control), in the picture's corner. It shows on hover and on the focused card, and always on
 * touch screens, where there is no hover and no reliable long press.
 */
export function CardMenuButton({ label, tabIndex, onOpen, className }: { label: string; tabIndex?: number | undefined; onOpen: (anchor: HTMLElement) => void; className?: string }) {
  return (
    <Tooltip content={label} side="top" describe={false}>
      <button
        type="button"
        tabIndex={tabIndex}
        aria-label={label}
        aria-haspopup="menu"
        onClick={(e) => onOpen(e.currentTarget)}
        data-card-menu=""
        className={cn(
          'absolute top-2.5 end-2.5 z-3 inline-flex size-8 items-center justify-center rounded-full bg-glass-strong text-on-glass',
          'opacity-0 group-hover/wide:opacity-100 group-focus-within/wide:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
          // On touch it is on every card at once: a lighter disc, so a row of them is not a row of dark dots.
          '[@media(hover:none)]:bg-glass/50',
          // A finger gets the 44 px target every phone control has: an invisible band round the 30 px
          // disc, above the card's own button, so a near miss opens the menu instead of playing.
          "pointer-coarse:after:absolute pointer-coarse:after:-inset-[calc(7rem/15)] pointer-coarse:after:rounded-full pointer-coarse:after:content-['']",
          'hover:on-white active:scale-95 motion-safe:transition-[opacity,scale] motion-safe:duration-(--duration-fast)',
          className,
        )}
      >
        <Ellipsis aria-hidden size={16} />
      </button>
    </Tooltip>
  );
}

export interface ContinueCardProps {
  rail: RailCardProps;
  title: string;
  /** The episode a series resumes ("S2 E4 · Calm Before"): the card's title, and the show's name goes on the picture. */
  episode?: string | undefined;
  /** "17 min left". */
  left?: string | undefined;
  progress?: number | undefined;
  posterUrl?: string | undefined;
  backdropUrl?: string | undefined;
  sourceId?: string | undefined;
  ariaLabel: string;
  onPlay(): void;
  /** Go to details, Mark watched, Remove (CB-CONTINUE-MENU). */
  menu: CardMenuItem[];
}

/** Something half-watched, wide: its picture, how far it has got and what is left. A press carries on in the full window. */
export function ContinueCard({ rail, title, episode, left, progress, posterUrl, backdropUrl, sourceId, ariaLabel, onPlay, menu }: ContinueCardProps) {
  const { t, i18n } = useTranslation('shell');
  const openMenu = useContext(CardMenuContext);
  const open = openMenu
    ? (pos: { x: number; y: number }) => openMenu({ pos, label: title, items: menu, header: { title, subtitle: joinList([episode, left], i18n.language) || undefined } })
    : undefined;
  const longPress = useLongPress((x, y) => open?.({ x, y }));
  const caption = episode || title;
  return (
    <div className="group/wide relative min-w-0">
      <button
        type="button"
        {...rail}
        onClick={onPlay}
        {...menuHandlers<HTMLButtonElement>(open)}
        {...(open ? longPress : {})}
        aria-label={joinList([ariaLabel, episode, left], i18n.language)}
        className={cardRoot}
      >
        <span className={cn(CARD_ART, 'block aspect-video bg-surface-2')}>
          <WideArt title={title} wide={backdropUrl} poster={posterUrl} posterAt="end" sourceId={sourceId} />
          {episode && (
            <span className="absolute inset-0 flex items-end bg-[linear-gradient(20deg,rgb(0_0_0/0.72),transparent_66%)] ps-4 pe-[34%] pb-5.75 rtl:bg-[linear-gradient(-20deg,rgb(0_0_0/0.72),transparent_66%)]">
              <span dir="auto" className="line-clamp-2 text-match-parent text-[1.25rem] leading-[1.08] font-bold tracking-[-0.03em] text-balance text-white">
                {title}
              </span>
            </span>
          )}
          <PlayMark />
          {progress !== undefined && progress > 0 && <FootBar value={progress} />}
        </span>
        <span dir="auto" title={caption} className={CAPTION_TITLE}>
          {caption}
        </span>
        <span className={CAPTION_LINE}>
          <span className="shrink-0">{t('resume')}</span>
          {left && (
            <>
              <Dot />
              <span className="min-w-0 truncate tabular">{left}</span>
            </>
          )}
        </span>
      </button>
      {open && <CardMenuButton label={t('moreActionsFor', { title })} tabIndex={rail.tabIndex} onOpen={(el) => open(buttonMenuAnchor(el))} />}
    </div>
  );
}

/** Source tile: monogram, name, kind, and catalog counts. */
export function SourceCard({ rail, source }: { rail: RailCardProps; source: Source }) {
  const { t, i18n } = useTranslation('shell');
  const counts = [
    source.channelCount > 0 && t('countChannels', { count: source.channelCount }),
    source.movieCount > 0 && t('countMovies', { count: source.movieCount }),
    source.seriesCount > 0 && t('countSeries', { count: source.seriesCount }),
  ];
  // A running import or refresh shows its phase and share here and as a bar on the tile, as on
  // the Sources page: "Nothing imported yet" read like a failure while the first import ran.
  useImportProgressFeed();
  const progress = useSourceProgress(source.id);
  const importing = progress && isRunningPhase(progress.phase) ? progress : undefined;
  const fraction = importing ? progressFraction(importing) : undefined;
  const phaseLabel =
    importing && (importing.phase === 'fetching' || importing.phase === 'parsing' || importing.phase === 'saving')
      ? t(`importPhase_${importing.phase}`)
      : t('sourceCardImporting');
  const caption = importing
    ? joinList([phaseLabel, fraction !== undefined && new Intl.NumberFormat(intlLocale(i18n.language), { style: 'percent' }).format(fraction)], i18n.language)
    : joinList(counts, i18n.language) || t('emptySource');
  return (
    <Link to={sourceHomePath(source)} {...rail} className={cardRoot}>
      <div
        // The source's tint, as its monogram has everywhere.
        className={cn(CARD_ART, TINT, 'flex aspect-video w-full flex-col justify-between p-4')}
        style={tintVars(source.name)}
      >
        {/* Decorative: the link's name reads the source name first, then its kind (sr-only below). */}
        <span aria-hidden className="text-headline font-bold">{initialsOf(source.name)}</span>
        <span aria-hidden className="self-start rounded-control bg-black/35 px-2.5 py-1 text-caption font-semibold text-white">
          {t(kindShortKey(source.kind))}
        </span>
        {source.lastError && (
          <span aria-hidden className="absolute top-3 end-3 h-2.5 w-2.5 rounded-full bg-danger ring-2 ring-black/30" title={t('sourceHasError')} />
        )}
        {importing && (
          // Visual only: the caption below carries the same phase and share for the link's name.
          <span className="absolute inset-x-3 bottom-2.75" aria-hidden data-testid="source-card-progress">
            <ProgressBar value={(fraction ?? 0) * 100} indeterminate={fraction === undefined} tone="glass" />
          </span>
        )}
      </div>
      <span dir="auto" title={source.name} className={CAPTION_TITLE}>
        {source.name}
      </span>
      {/* A title alone is never read on a link; these join the card's name after the source name. */}
      <span className="sr-only" data-testid="source-card-kind">{`, ${t(kindShortKey(source.kind))}`}</span>
      {source.lastError && <span className="sr-only">{`, ${t('sourceHasError')}`}</span>}
      <span title={caption} className={cn('block truncate text-body-sm leading-5.5 tabular', importing ? 'text-fg' : 'text-fg-muted')} data-testid="source-card-caption">
        {caption}
      </span>
    </Link>
  );
}
