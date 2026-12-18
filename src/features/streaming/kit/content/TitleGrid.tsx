/**
 * The title grid of See all, section and search pages: the app's VirtualGrid with the kit's cards.
 *
 * Paging is sparse, as on the category grid: the grid holds one slot per title (0 to total - 1),
 * and each mounted cell asks the caller's `usePage` hook for the page that holds it. A page fetches
 * only once the grid rests on it (PageGate), so a scrollbar drag across a long grid sends nothing
 * for the pages it passes. The caller's hook is where the data comes from (the pages wrap
 * `useServiceTitlesPage`); the grid itself calls no RPC.
 *
 * Keyboard: the grid's own (arrows, Page Up and Down, Home, End, Enter opens), Space opens the
 * preview panel of an expanding look, Escape closes it, and S saves to My List. The cursor comes
 * back where it was through `initialIndex`.
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { useMyListToggle } from '@/features/mylist/hooks/useMyListToggle';
import { PageGate, PageGateProvider, usePageOpen } from '@/features/vod/hooks/pageGate';
import { usePrefetchIntent, type PrefetchTarget } from '@/features/vod/hooks/prefetch';
import type { MyListTarget } from '@/features/vod/hooks/useMyListKey';
import { useShortcut } from '@/shell/shortcuts';
import { useScaledPx, VirtualGrid } from '@/ui';

import { useServiceTheme } from '../loader/context';
import { CardSkeleton, TitleCard as KitTitleCard } from './Card';
import { PHONE_QUERY, useMedia } from './hooks';
import { PreviewPanel as KitPreviewPanel, usePreviewHost, type PreviewHost } from './Preview';
import { CARD_GAP, CARD_WIDTHS, useCardRootProps } from './Row';
import { useContentLook } from './theme';
import './content.css';
import type { CardArt, CardCaption, CardHover, CardLabels, ContentComponents, TitleView } from './types';

/** What the caller's page hook gives back for one page. */
export interface TitleGridPage {
  /** The page's titles, in order; undefined while it loads. */
  titles: readonly TitleView[] | undefined;
  /** The page failed and is not retrying. */
  error?: boolean;
}

export interface TitleGridProps {
  /** Titles in the whole grid. */
  total: number;
  pageSize: number;
  /**
   * A hook that returns one page. Called inside each cell with the cell's page and whether the
   * page may fetch now; it must call the same hooks every time (wrap `useServiceTitlesPage`).
   * Keep its identity stable.
   */
  usePage(pageIndex: number, fetchNow: boolean): TitleGridPage;
  labels: CardLabels & {
    /** The grid's accessible name. */
    grid: string;
    /** A page that failed (`Could not load`), shown in its cells. */
    pageError?: string;
    /** Description for the S key in the shortcut overlay (`Add to My List`). */
    myListShortcut?: string;
  };
  /** Card art; default the look's `layout.card`. */
  art?: CardArt;
  hrefFor?(view: TitleView): string | undefined;
  /** A title was opened (Enter or a press), before navigation; remember `index` for the way back. */
  onOpen?(view: TitleView, index: number): void;
  previewActions?(view: TitleView): ReactNode;
  myList?(view: TitleView): MyListTarget | undefined;
  prefetch?(view: TitleView): PrefetchTarget | null;
  /** The cursor's starting place (restored from scroll memory). */
  initialIndex?: number;
  /** A new key starts the cursor again (a new sort or filter). */
  resetKey?: string | number;
  /** Changing it drops the open pages (a new query). */
  queryKey?: string;
  className?: string;
  testId?: string;
}

const GRID_DEFAULTS = { TitleCard: KitTitleCard, PreviewPanel: KitPreviewPanel } satisfies Pick<ContentComponents, 'TitleCard' | 'PreviewPanel'>;

/** Caption heights at 100 % (two text lines and their gap), by caption mode. */
const CAPTION_HEIGHT: Record<CardCaption, number> = { always: 52, hover: 52, none: 8 };

/** Gap between grid cells and room above the first row, in px at 100 % scale. */
export const GRID_GAP = CARD_GAP + 4;
export const GRID_TOP = 12;

/**
 * A grid column's minimum width in px at 100 % scale, desktop then phone. Posters keep the rows'
 * card width. Wide cards are narrower than a row's: a row shows a few large ones and scrolls, but a
 * page of them at the row width held three per line at 1280 px and one on a phone, where the
 * services show five or six on a desktop and two on a phone.
 */
export const GRID_MIN_WIDTHS: Record<CardArt, { wide: number; phone: number }> = {
  poster: CARD_WIDTHS.poster,
  landscape: { wide: 200, phone: 156 },
};

/** The token a look sets to change a grid's minimum column width for one card art. */
export function gridMinToken(art: CardArt): string {
  return `--svc-grid-${art}`;
}

/**
 * A look's grid column width from its token, in px at 100 % scale: a number of px (`184`,
 * `184px`) or of the kit's 15 px rems (`12rem`). Anything else, or nothing, is null.
 */
export function parseGridMin(value: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(px|rem)?\s*$/.exec(value);
  if (!m) return null;
  const n = Number(m[1]) * (m[2] === 'rem' ? 15 : 1);
  return n >= 48 && n <= 960 ? n : null;
}

/**
 * The minimum column width for `art`: the look's `--svc-grid-<art>` on :root[data-service] when it
 * sets one (read again when the look, the art or the phone breakpoint changes, so a look may set it
 * per width in a media query), else the kit's.
 */
export function useGridMinWidth(art: CardArt, phone: boolean): number {
  const lookId = useServiceTheme().id;
  const fallback = phone ? GRID_MIN_WIDTHS[art].phone : GRID_MIN_WIDTHS[art].wide;
  const [own, setOwn] = useState<number | null>(null);
  useLayoutEffect(() => {
    setOwn(parseGridMin(getComputedStyle(document.documentElement).getPropertyValue(gridMinToken(art))));
  }, [art, phone, lookId]);
  return own ?? fallback;
}

export function TitleGrid({
  total,
  pageSize,
  usePage,
  labels,
  art: artProp,
  hrefFor,
  onOpen,
  previewActions,
  myList,
  prefetch,
  initialIndex,
  resetKey,
  queryKey,
  className,
  testId,
}: TitleGridProps) {
  const look = useContentLook(GRID_DEFAULTS);
  const { TitleCard, PreviewPanel } = look.components;
  const navigate = useNavigate();
  const art = artProp ?? look.layout.card;
  const caption = look.layout.caption;
  const hover = look.motion.cardHover;
  const host = usePreviewHost({ enabled: hover === 'expand', delayMs: look.motion.hoverDelayMs });
  const gate = useMemo(() => new PageGate(), [queryKey]);
  useEffect(() => () => gate.dispose(), [gate]);

  const slots = useMemo(() => Array.from({ length: total }, (_, i) => i), [total]);
  // The views the mounted cells hold, by index: Enter, Space and S act on the cursor's title.
  const views = useRef(new Map<number, TitleView>());
  const active = useRef(-1);
  const toggle = useMyListToggle();

  const openAt = useCallback(
    (index: number) => {
      const view = views.current.get(index);
      if (!view) return;
      onOpen?.(view, index);
      const href = hrefFor?.(view);
      if (href) navigate(href);
    },
    [onOpen, hrefFor, navigate],
  );

  const [focused, setFocused] = useState(false);
  useShortcut(
    's',
    () => {
      const view = views.current.get(active.current);
      const target = view ? myList?.(view) : undefined;
      if (target) void toggle(target.itemRef, target.snapshot);
    },
    { description: labels.myListShortcut ?? '', area: 'Vod', enabled: focused && !!myList && !!labels.myListShortcut },
  );

  const onKeyDownCapture = (e: KeyboardEvent<HTMLDivElement>) => {
    if (hover !== 'expand' || !(e.target instanceof HTMLElement) || e.target.getAttribute('role') !== 'listbox') return;
    const view = views.current.get(active.current);
    if (!view) return;
    host.cardHandlers(view.key).onKeyDown(e);
  };

  // A phone takes the phone column width, so a 390 px window holds two or three cards, not one.
  const phone = useMedia(PHONE_QUERY);
  const width = useGridMinWidth(art, phone);
  return (
    <div
      data-svc="grid"
      data-art={art}
      data-caption={caption}
      className={className}
      onKeyDownCapture={onKeyDownCapture}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setFocused(false);
      }}
    >
      <PageGateProvider value={gate}>
        <VirtualGrid
          items={slots}
          minColumnWidth={width}
          aspect={art === 'landscape' ? 'wide' : 'poster'}
          captionHeight={CAPTION_HEIGHT[caption]}
          gap={GRID_GAP}
          paddingStart={GRID_TOP}
          label={labels.grid}
          initialActiveIndex={initialIndex}
          resetKey={resetKey}
          testId={testId}
          postersFillCells
          onSelect={(_, index) => openAt(index)}
          render={(index, _i, state) => (
            <GridCell
              index={index}
              pageSize={pageSize}
              usePage={usePage}
              active={state.active}
              art={art}
              caption={caption}
              hover={hover}
              labels={labels}
              views={views.current}
              activeRef={active}
              host={host}
              prefetch={prefetch}
              TitleCard={TitleCard}
            />
          )}
        />
      </PageGateProvider>
      {host.panel((key, panel) => {
        const view = [...views.current.values()].find((v) => v.key === key);
        if (!view) return null;
        return <PreviewPanel view={view} labels={labels} actions={previewActions?.(view)} label={view.title} href={hrefFor?.(view)} {...panel} />;
      })}
    </div>
  );
}

interface GridCellProps {
  index: number;
  pageSize: number;
  usePage: TitleGridProps['usePage'];
  active: boolean;
  art: CardArt;
  caption: CardCaption;
  hover: CardHover;
  labels: TitleGridProps['labels'];
  views: Map<number, TitleView>;
  activeRef: { current: number };
  host: PreviewHost;
  prefetch: TitleGridProps['prefetch'];
  TitleCard: ContentComponents['TitleCard'];
}

/** One cell: subscribes to its page, so only pages near the viewport stay loaded. */
const GridCell = memo(function GridCell({ index, pageSize, usePage, active, art, caption, hover, labels, views, activeRef, host, prefetch, TitleCard }: GridCellProps) {
  const page = Math.floor(index / pageSize);
  const result = usePage(page, usePageOpen(page));
  const view = result.titles?.[index - page * pageSize];
  useEffect(() => {
    if (!view) return;
    views.set(index, view);
    return () => {
      if (views.get(index) === view) views.delete(index);
    };
  }, [views, index, view]);
  useEffect(() => {
    if (active) activeRef.current = index;
  }, [active, activeRef, index]);
  if (!view) {
    if (result.error)
      return (
        <div data-svc="grid-error" role="presentation">
          {labels.pageError}
        </div>
      );
    return <CardSkeleton art={art} caption={caption} />;
  }
  return <GridCard view={view} index={index} active={active} art={art} caption={caption} hover={hover} labels={labels} host={host} prefetch={prefetch} TitleCard={TitleCard} />;
});

const GridCard = memo(function GridCard({
  view,
  index,
  active,
  art,
  caption,
  hover,
  labels,
  host,
  prefetch,
  TitleCard,
}: {
  view: TitleView;
  index: number;
  active: boolean;
  art: CardArt;
  caption: CardCaption;
  hover: CardHover;
  labels: CardLabels;
  host: PreviewHost;
  prefetch: TitleGridProps['prefetch'];
  TitleCard: ContentComponents['TitleCard'];
}) {
  const target = useMemo(() => prefetch?.(view) ?? null, [prefetch, view]);
  const intent = usePrefetchIntent(target);
  const rootProps = useCardRootProps({ view, index, current: active, labels, intent, onOpen: noop, host, tabIndex: -1 });
  const open = host.openKey === view.key;
  return (
    <TitleCard
      view={view}
      art={art}
      caption={caption}
      hover={hover}
      labels={labels}
      interactive={false}
      width={0}
      current={active}
      open={open}
      rootProps={{ ...rootProps, onClick: undefined }}
    />
  );
});

const noop = () => undefined;

/**
 * The grid while its first page loads: rows of placeholder cards in the columns the grid will have
 * (the same minimum width, gap and top room, scaled the same way), so no card moves when it arrives.
 */
export function TitleGridSkeleton({ art, count = 18 }: { art?: CardArt; count?: number }) {
  const look = useContentLook(GRID_DEFAULTS);
  const a = art ?? look.layout.card;
  const phone = useMedia(PHONE_QUERY);
  const cell = useScaledPx(useGridMinWidth(a, phone), true);
  const gap = useScaledPx(GRID_GAP, true);
  const top = useScaledPx(GRID_TOP, true);
  // The grid's row height: the art at the cell's width plus the caption room (text: UI scale only).
  const caption = useScaledPx(CAPTION_HEIGHT[look.layout.caption]);
  const style = {
    '--svc-grid-cell': `${cell}px`,
    '--svc-grid-gap': `${gap}px`,
    '--svc-grid-top': `${top}px`,
    '--svc-grid-aspect': a === 'landscape' ? 16 / 9 : 2 / 3,
    '--svc-grid-caption': `${caption}px`,
  } as CSSProperties;
  const cells: ReactNode[] = [];
  for (let i = 0; i < count; i++)
    cells.push(
      <div key={i} data-svc="grid-skeleton-cell">
        <div data-svc="grid-skeleton-slot">
          <CardSkeleton art={a} caption={look.layout.caption} />
        </div>
      </div>,
    );
  return (
    <div data-svc="grid-skeleton" data-art={a} aria-hidden style={style}>
      {cells}
    </div>
  );
}
