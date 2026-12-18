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

import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { useMyListToggle } from '@/features/mylist/hooks/useMyListToggle';
import { PageGate, PageGateProvider, usePageOpen } from '@/features/vod/hooks/pageGate';
import { usePrefetchIntent, type PrefetchTarget } from '@/features/vod/hooks/prefetch';
import type { MyListTarget } from '@/features/vod/hooks/useMyListKey';
import { useShortcut } from '@/shell/shortcuts';
import { VirtualGrid } from '@/ui';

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

  // A phone takes the rows' phone card width, so a 390 px window holds three posters, not one.
  const phone = useMedia(PHONE_QUERY);
  const width = phone ? CARD_WIDTHS[art].phone : CARD_WIDTHS[art].wide;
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
          gap={CARD_GAP + 4}
          paddingStart={12}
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

/** The grid while its first page loads: rows of placeholder cards in the grid's columns. */
export function TitleGridSkeleton({ art, count = 18 }: { art?: CardArt; count?: number }) {
  const look = useContentLook(GRID_DEFAULTS);
  const a = art ?? look.layout.card;
  const cells: ReactNode[] = [];
  for (let i = 0; i < count; i++) cells.push(<CardSkeleton key={i} art={a} caption={look.layout.caption} />);
  return (
    <div data-svc="grid-skeleton" data-art={a} aria-hidden>
      {cells}
    </div>
  );
}
