/**
 * Title rows: the ordinary row, the numbered top ten and the continue row. A row is a heading
 * (with an optional count and See all link) over a sideways track of cards.
 *
 * The row draws nothing heavier than its skeleton until it comes within a screen of the viewport;
 * then its track mounts the cards that fit and more as it scrolls (Track). Cards keep the look's
 * art, caption and hover from `useServiceTheme()`; a look may replace the heading and the card.
 */

import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

import type { PrefetchTarget } from '@/features/vod/hooks/prefetch';
import { usePrefetchIntent } from '@/features/vod/hooks/prefetch';
import { MyListKey, type MyListTarget } from '@/features/vod/hooks/useMyListKey';
import { pauseWhenOffscreen, useScaledPx } from '@/ui';
import { Link } from 'react-router';

import { actionNodes } from './actions';
import { CardSkeleton, TitleCard as KitTitleCard, cardLabel } from './Card';
import { PHONE_QUERY, useInView, useMedia } from './hooks';
import { PreviewPanel as KitPreviewPanel, usePreviewHost, type PreviewHost } from './Preview';
import { isReferenceTheme } from '../loader/load';
import { useServiceTheme } from '../loader/context';
import { focusAcrossTracks, focusTrackItem } from './rowNav';
import { useContentLook } from './theme';
import { RowPages, Track, usePagesStore, type PagesStore } from './Track';
import './content.css';
import type { CardArt, CardCaption, CardHover, CardLabels, ContentComponents, RowHeaderProps, RowLink, TitleCardRootProps, TitleView } from './types';

/** Card widths at 100 % scale, in CSS px: desktop, then phone. */
export const CARD_WIDTHS: Record<CardArt | 'numbered', { wide: number; phone: number }> = {
  poster: { wide: 168, phone: 112 },
  landscape: { wide: 296, phone: 216 },
  numbered: { wide: 156, phone: 104 },
};
/** Gap between cards at 100 % scale. */
export const CARD_GAP = 12;
/** A numbered card's numeral takes this share of the card's width beside it. */
export const NUMERAL_SHARE = 0.74;
/** A numbered row shows ten. */
export const NUMBERED_LIMIT = 10;

/** The kit's row heading. */
export function RowHeader({ id, title, count, seeAll, level = 2 }: RowHeaderProps) {
  const Heading = level === 3 ? 'h3' : 'h2';
  return (
    <div data-svc="row-header">
      <Heading id={id} data-svc="row-title" dir="auto">
        {title}
      </Heading>
      {count && <span data-svc="row-count">{count}</span>}
      {seeAll && <SeeAllLink link={seeAll} />}
    </div>
  );
}

function SeeAllLink({ link }: { link: RowLink }) {
  if (link.href)
    return (
      <Link to={link.href} onClick={link.onClick} data-svc="row-see-all">
        {link.label}
      </Link>
    );
  return (
    <button type="button" onClick={link.onClick} data-svc="row-see-all">
      {link.label}
    </button>
  );
}

const ROW_DEFAULTS = { RowHeader, TitleCard: KitTitleCard, PreviewPanel: KitPreviewPanel } satisfies Pick<ContentComponents, 'RowHeader' | 'TitleCard' | 'PreviewPanel'>;

export interface TitleRowLabels extends CardLabels {
  /** The paging arrows' names. */
  previous: string;
  next: string;
}

/** Everything a page hands a row. Callbacks should be stable (memoised) so cards do not re-render. */
export interface TitleRowProps {
  /** The row's id (`new`, `facet-kids`); also its `data-row`. */
  id: string;
  title: string;
  /** Ready count text. */
  count?: string;
  seeAll?: RowLink;
  /** The titles; undefined while they load. */
  titles: readonly TitleView[] | undefined;
  loading?: boolean;
  /** Drawn in place of the track when the row loaded empty. Without it an empty row draws nothing. */
  empty?: ReactNode;
  labels: TitleRowLabels;
  /** Where a card leads. */
  hrefFor?(view: TitleView): string | undefined;
  /** A card was pressed (also for linked cards, before the route changes). */
  onOpen?(view: TitleView, index: number): void;
  /** The preview panel's actions (expanding cards only). */
  previewActions?(view: TitleView): ReactNode;
  /** A control beside each card, such as the My List button. */
  cardAction?(view: TitleView): ReactNode;
  /** My List targets for the S key while the row holds focus. */
  myList?(view: TitleView): MyListTarget | undefined;
  /** Warms the title page when a card is pointed at or focused. */
  prefetch?(view: TitleView): PrefetchTarget | null;
  /** Card art; default the look's `layout.card`. */
  art?: CardArt;
  /** Mount the cards at once (a row at the top of the page). */
  eager?: boolean;
  level?: 2 | 3;
}

type RowVariant = 'plain' | 'numbered' | 'continue';

/** An ordinary row of titles. */
export function TitleRow(props: TitleRowProps) {
  return <RowBase {...props} variant="plain" />;
}

/** The top ten: posters beside large numerals. Shows the first ten titles. */
export function NumberedRow(props: Omit<TitleRowProps, 'art'>) {
  return <RowBase {...props} variant="numbered" />;
}

export interface ContinueRowProps extends Omit<TitleRowProps, 'art'> {
  /** Ready time-left text per card (`38 min left`). */
  timeLeft?(view: TitleView): string | undefined;
}

/** Continue watching: the look's `layout.continueCard` art with a progress edge and the time left. */
export function ContinueRow(props: ContinueRowProps) {
  return <RowBase {...props} variant="continue" />;
}

function RowBase(props: TitleRowProps & { variant: RowVariant; timeLeft?(view: TitleView): string | undefined }) {
  const { id, title, count, seeAll, titles, loading, empty, variant, eager, level } = props;
  const look = useContentLook(ROW_DEFAULTS);
  const reference = isReferenceTheme(useServiceTheme());
  const { RowHeader: Header } = look.components;
  const headingId = `${useId()}-title`;
  const pages = usePagesStore();
  const sectionRef = useRef<HTMLElement>(null);
  const near = useInView(sectionRef, { margin: '600px 0px', sticky: true });
  const phone = useMedia(PHONE_QUERY);
  // Keyboard focus reached the row before it came near: it draws its cards at once, and focus moves
  // from the stand-in to the card nearest the column it came from (`x`, null for Tab).
  const [wanted, setWanted] = useState(false);
  const handoff = useRef<{ x: number | null } | null>(null);

  const art: CardArt = variant === 'numbered' ? 'poster' : variant === 'continue' ? look.layout.continueCard : (props.art ?? look.layout.card);
  const sizeKey = variant === 'numbered' ? 'numbered' : art;
  const width = useScaledPx(phone ? CARD_WIDTHS[sizeKey].phone : CARD_WIDTHS[sizeKey].wide, true);
  const gap = useScaledPx(CARD_GAP, true);
  const numeral = variant === 'numbered' ? Math.round(width * NUMERAL_SHARE) : 0;
  // A numbered card stands on its numeral's foot, so it draws no caption; the title stays in its name.
  const caption: CardCaption = variant === 'numbered' ? 'none' : look.layout.caption;

  const list = useMemo(() => (variant === 'numbered' ? titles?.slice(0, NUMBERED_LIMIT) : titles), [titles, variant]);
  const n = list?.length ?? 0;
  const waiting = !list && (loading ?? true);
  const drawn = !waiting && (near || eager || wanted);

  // Hands focus from the stand-in to a real card once the cards are drawn, unless focus moved on
  // meanwhile (to anything but the page itself, where it falls when the stand-in leaves).
  useLayoutEffect(() => {
    const pending = handoff.current;
    if (!pending || !drawn) return;
    handoff.current = null;
    const section = sectionRef.current;
    const at = document.activeElement;
    if (!section || (at && at !== document.body && !section.contains(at))) return;
    focusTrackItem(section.querySelector<HTMLElement>('[data-svc-nav]'), pending.x);
  });

  const pending: PendingTrack = {
    labelledBy: headingId,
    onFocus: (e) => {
      const raw = e.currentTarget.dataset['navX'];
      delete e.currentTarget.dataset['navX'];
      const x = raw ? Number(raw) : Number.NaN;
      handoff.current = { x: Number.isFinite(x) ? x : null };
      // With the titles here the cards draw now, in this event; otherwise when they arrive (the
      // page loads a row's titles as it nears the view, and focus has scrolled it there).
      if (!waiting) flushSync(() => setWanted(true));
      else setWanted(true);
    },
    onBlur: (e) => {
      if (e.relatedTarget instanceof Node) handoff.current = null;
    },
  };

  if (!waiting && n === 0 && !empty) return null;

  const style = { '--svc-card-width': `${width}px`, '--svc-card-gap': `${gap}px`, '--svc-numeral-width': `${numeral}px` } as CSSProperties;

  return (
    <section ref={sectionRef} data-svc="row" data-row={id} data-variant={variant} data-art={art} data-look={reference ? 'reference' : undefined} aria-labelledby={headingId} style={style}>
      <Header id={headingId} title={title} count={count} seeAll={seeAll} level={level} />
      {!waiting && n > 0 && <RowPages store={pages} />}
      {!drawn ? (
        <RowSkeletonTrack count={skeletonCount(variant)} art={art} caption={caption} variant={variant} pending={pending} />
      ) : n === 0 ? (
        <div data-svc="row-empty">{empty}</div>
      ) : (
        <RowTrack {...props} list={list!} art={art} caption={caption} hover={look.motion.cardHover} hoverDelayMs={look.motion.hoverDelayMs} reducedMotion={look.reducedMotion} width={width} step={width + numeral + gap} headingId={headingId} components={look.components} pages={pages} />
      )}
    </section>
  );
}

function skeletonCount(variant: RowVariant): number {
  return variant === 'numbered' ? 6 : 8;
}

interface RowTrackProps extends TitleRowProps {
  variant: RowVariant;
  timeLeft?(view: TitleView): string | undefined;
  list: readonly TitleView[];
  art: CardArt;
  caption: CardCaption;
  hover: CardHover;
  hoverDelayMs: number;
  reducedMotion: boolean;
  width: number;
  step: number;
  headingId: string;
  components: Pick<ContentComponents, 'TitleCard' | 'PreviewPanel'>;
  pages: PagesStore;
}

function RowTrack({ list, labels, variant, art, caption, hover, hoverDelayMs, width, step, headingId, components, pages, hrefFor, onOpen, previewActions, cardAction, myList, prefetch, timeLeft }: RowTrackProps) {
  const host = usePreviewHost({ enabled: hover === 'expand', delayMs: hoverDelayMs });
  const [focused, setFocused] = useState(false);
  const { TitleCard, PreviewPanel } = components;
  const listRef = useRef(list);
  listRef.current = list;
  const myListRef = useRef(myList);
  myListRef.current = myList;
  const targetAt = useCallback((index: number) => {
    const v = listRef.current[index];
    return v ? myListRef.current?.(v) : undefined;
  }, []);
  const open = useCallback(
    (index: number) => {
      const v = listRef.current[index];
      if (v) onOpen?.(v, index);
    },
    [onOpen],
  );

  return (
    <>
      {myList && <MyListKey enabled={focused} targetAt={targetAt} />}
      <Track
        count={list.length}
        step={step}
        labels={labels}
        labelledBy={headingId}
        variant={variant}
        onFocusChange={setFocused}
        onEnter={open}
        onPages={pages.set}
        renderItem={(index, state) => {
          const view = list[index]!;
          if (!state.mounted) return <span data-svc="card-placeholder" />;
          const rank = variant === 'numbered' ? index + 1 : undefined;
          const card = (
            <RowCard
              view={view}
              index={index}
              current={state.current}
              art={art}
              caption={caption}
              hover={hover}
              labels={labels}
              width={width}
              rank={rank}
              href={hrefFor?.(view)}
              timeLeft={timeLeft?.(view)}
              action={cardAction?.(view)}
              prefetch={prefetch}
              onOpen={open}
              host={host}
              open={host.openKey === view.key}
              TitleCard={TitleCard}
            />
          );
          if (rank === undefined) return card;
          return (
            <div data-svc="rank">
              <span data-svc="rank-numeral" data-digits={String(rank).length} aria-hidden>
                {rank}
              </span>
              {card}
            </div>
          );
        }}
      />
      {host.panel((key, panel) => {
        const view = list.find((v) => v.key === key);
        if (!view) return null;
        return <PreviewPanel view={view} labels={labels} actions={actionNodes(previewActions?.(view))} label={view.title} href={hrefFor?.(view)} {...panel} />;
      })}
    </>
  );
}

interface RowCardProps {
  view: TitleView;
  index: number;
  current: boolean;
  art: CardArt;
  caption: CardCaption;
  hover: CardHover;
  labels: CardLabels;
  width: number;
  rank: number | undefined;
  href: string | undefined;
  timeLeft: string | undefined;
  action: ReactNode;
  prefetch: TitleRowProps['prefetch'];
  onOpen(index: number): void;
  host: PreviewHost;
  open: boolean;
  TitleCard: ContentComponents['TitleCard'];
}

/** One card with its root props: roving focus, hover intent, prefetch and the open callback. */
const RowCard = memo(function RowCard({ view, index, current, art, caption, hover, labels, width, rank, href, timeLeft, action, prefetch, onOpen, host, open, TitleCard }: RowCardProps) {
  const target = useMemo(() => prefetch?.(view) ?? null, [prefetch, view]);
  const intent = usePrefetchIntent(target);
  const rootProps = useCardRootProps({ view, index, current, labels, rank, timeLeft, intent, onOpen, host });
  return (
    <TitleCard view={view} art={art} caption={caption} hover={hover} labels={labels} href={href} width={width} rank={rank} timeLeft={timeLeft} action={action} current={current} open={open} rootProps={rootProps} />
  );
});

/** The root props of a card in a row, shared with the grid's cards. */
export function useCardRootProps({
  view,
  index,
  current,
  labels,
  rank,
  timeLeft,
  intent,
  onOpen,
  host,
  tabIndex,
}: {
  view: TitleView;
  index: number;
  current: boolean;
  labels: CardLabels;
  rank?: number;
  timeLeft?: string;
  intent: ReturnType<typeof usePrefetchIntent>;
  onOpen(index: number): void;
  host: PreviewHost | null;
  tabIndex?: number;
}): TitleCardRootProps {
  const key = view.key;
  const register = host?.register;
  const ref = useCallback((el: HTMLElement | null) => register?.(key, el), [register, key]);
  const handlers = host?.cardHandlers(key);
  return {
    ref,
    tabIndex: tabIndex ?? (current ? 0 : -1),
    'aria-label': cardLabel(view, labels, { rank, timeLeft }),
    'data-svc': 'card-link',
    'data-grid-index': index,
    // A card that expands says so before it opens: Space opens its panel (a non-modal dialog).
    // Grid cards are not the control (their listbox option is), so they carry none of it.
    ...(host?.enabled && tabIndex === undefined ? { 'aria-haspopup': 'dialog' as const, 'aria-keyshortcuts': 'Space', 'aria-expanded': host.openKey === key } : {}),
    ...(host && host.openKey === key ? { 'aria-expanded': true, 'aria-controls': host.panelId } : {}),
    onClick: () => onOpen(index),
    onPointerEnter: (e) => {
      intent.onPointerEnter(e);
      handlers?.onPointerEnter(e);
    },
    onPointerLeave: (e) => {
      intent.onPointerLeave();
      handlers?.onPointerLeave(e);
    },
    onPointerDown: (e) => handlers?.onPointerDown(e),
    onFocus: (e) => intent.onFocus(e),
    onBlur: () => intent.onBlur(),
    onKeyDown: (e) => handlers?.onKeyDown(e),
  };
}

/**
 * A row's place in the keyboard paths before its cards are drawn: its track is a navigable track
 * (`data-svc-nav`) whose one item is a stand-in holding the Tab stop. Focus on the stand-in asks the
 * row for its cards, then moves to a real one, so the arrows and Tab reach every row however fast
 * they go, without every row's cards drawn up front.
 */
interface PendingTrack {
  labelledBy: string;
  onFocus(e: FocusEvent<HTMLElement>): void;
  onBlur(e: FocusEvent<HTMLElement>): void;
}

/** A track of placeholder cards, the size of the real row; with `pending`, the row's stand-in for focus. */
function RowSkeletonTrack({ count, art, caption, variant, pending }: { count: number; art: CardArt; caption: CardCaption; variant: RowVariant; pending?: PendingTrack }) {
  const cells: ReactNode[] = [];
  for (let i = 0; i < count; i++) {
    const card =
      variant === 'numbered' ? (
        <div data-svc="rank" data-skeleton="">
          <span data-svc="rank-numeral" data-skeleton="">
            <span data-svc="skeleton-block" className="motion-safe:animate-shimmer" data-shape="numeral" />
          </span>
          <CardSkeleton art={art} caption={caption} />
        </div>
      ) : (
        <CardSkeleton art={art} caption={caption} />
      );
    cells.push(
      <li key={i} ref={pauseWhenOffscreen} data-svc="row-item" aria-hidden={pending && i > 0 ? true : undefined}>
        {pending && i === 0 ? (
          <div
            data-svc="row-pending"
            data-grid-index={0}
            tabIndex={0}
            role="group"
            aria-labelledby={pending.labelledBy}
            aria-busy
            onFocus={pending.onFocus}
            onBlur={pending.onBlur}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
              if (e.altKey || e.ctrlKey || e.metaKey) return;
              const track = e.currentTarget.closest<HTMLElement>('[data-svc-nav]');
              if (track && focusAcrossTracks(track, e.currentTarget, e.key === 'ArrowDown' ? 1 : -1)) e.preventDefault();
            }}
          >
            {card}
          </div>
        ) : (
          card
        )}
      </li>,
    );
  }
  return (
    <div data-svc="row-body" data-at-start="" data-loading="">
      {pending ? (
        <ul data-svc="row-track" data-variant={variant} data-svc-nav="" data-pending="">
          {cells}
        </ul>
      ) : (
        <ul data-svc="row-track" data-variant={variant} aria-hidden>
          {cells}
        </ul>
      )}
    </div>
  );
}

export interface RowSkeletonProps {
  /** Default the look's `layout.card`. */
  art?: CardArt;
  variant?: RowVariant;
  /** Draw a heading bar; default true. */
  header?: boolean;
}

/** A whole row while its data loads: heading bar and placeholder cards, sized like the real row. */
export function RowSkeleton({ art, variant = 'plain', header = true }: RowSkeletonProps) {
  const look = useContentLook(ROW_DEFAULTS);
  const phone = useMedia(PHONE_QUERY);
  const a: CardArt = variant === 'numbered' ? 'poster' : variant === 'continue' ? look.layout.continueCard : (art ?? look.layout.card);
  const sizeKey = variant === 'numbered' ? 'numbered' : a;
  const width = useScaledPx(phone ? CARD_WIDTHS[sizeKey].phone : CARD_WIDTHS[sizeKey].wide, true);
  const gap = useScaledPx(CARD_GAP, true);
  const numeral = variant === 'numbered' ? Math.round(width * NUMERAL_SHARE) : 0;
  const caption: CardCaption = variant === 'numbered' ? 'none' : look.layout.caption;
  const style = { '--svc-card-width': `${width}px`, '--svc-card-gap': `${gap}px`, '--svc-numeral-width': `${numeral}px` } as CSSProperties;
  return (
    <div data-svc="row" data-variant={variant} data-art={a} data-skeleton="" aria-hidden style={style}>
      {header && (
        <div data-svc="row-header">
          <span data-svc="skeleton-line" className="motion-safe:animate-shimmer" data-width="heading" />
        </div>
      )}
      <RowSkeletonTrack count={skeletonCount(variant)} art={a} caption={caption} variant={variant} />
    </div>
  );
}
