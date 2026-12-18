/**
 * The kit's title card: poster or landscape art through the app's image pipeline, the caption,
 * and the marks a streaming card carries (rank, progress, watched, My List, lock, badges).
 *
 * The card only draws. What it does under the pointer and the keyboard (lift, scale, glow, or
 * expand into the preview panel) is the container's business and the stylesheet's: the container
 * puts state on the card (`data-current`, `data-open`) and handlers on its focusable root, and
 * content.css turns `data-hover` into motion with transforms only, so nothing around the card
 * moves.
 */

import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { Poster } from '@/ui';

import './content.css';
import type { CardArt, CardLabels, TitleCardProps, TitleView } from './types';

/** The rating as the card shows it. */
export function ratingText(value: number, labels: CardLabels): string {
  return labels.rating ? labels.rating(value) : value.toFixed(1);
}

/**
 * The accessible name of a card: everything the card shows that a screen reader would otherwise
 * read in pieces, in reading order.
 */
export function cardLabel(view: TitleView, labels: CardLabels, extra: { rank?: number; timeLeft?: string } = {}): string {
  const parts: string[] = [];
  if (extra.rank !== undefined) parts.push(String(extra.rank));
  parts.push(view.title);
  if (view.year !== undefined) parts.push(String(view.year));
  if (view.rating !== undefined) parts.push(labels.ratingLabel ? labels.ratingLabel(view.rating) : ratingText(view.rating, labels));
  for (const badge of view.badges ?? []) parts.push(badge);
  if (view.locked && labels.locked) parts.push(labels.locked);
  if (view.watched && labels.watched) parts.push(labels.watched);
  else if (view.progress && view.progress > 0 && labels.progress) parts.push(labels.progress(view.progress));
  if (extra.timeLeft) parts.push(extra.timeLeft);
  if (view.onMyList && labels.onMyList) parts.push(labels.onMyList);
  return parts.filter(Boolean).join(', ');
}

/** The art of a card: the poster upright, or the backdrop wide with the poster as its fallback. */
export function CardArtwork({ view, art, width, eager }: { view: TitleView; art: CardArt; width: number; eager?: boolean }) {
  const wide = art === 'landscape';
  return (
    <div data-svc="card-art" data-art={art}>
      <Poster
        src={wide ? (view.backdropUrl ?? view.posterUrl) : (view.posterUrl ?? view.backdropUrl)}
        fallbackSrc={wide ? view.posterUrl : view.backdropUrl}
        alt=""
        label={view.title}
        aspect={wide ? 'wide' : 'poster'}
        sourceId={view.ref.sourceId}
        width={width > 0 ? width : undefined}
        eager={eager}
        rounded="md"
        tint="dark"
        className="svc-poster"
      />
    </div>
  );
}

/** The marks over the art: lock and badges at the start, watched and My List at the end, progress at the foot. */
export function CardMarks({ view, labels }: { view: TitleView; labels: CardLabels }) {
  const showProgress = !view.watched && view.progress !== undefined && view.progress > 0;
  const badges = view.badges ?? [];
  return (
    <>
      {(view.locked || badges.length > 0) && (
        <span data-svc="card-badges" aria-hidden>
          {view.locked && (
            <span data-svc="card-lock" title={labels.locked}>
              <Lock size={12} />
            </span>
          )}
          {badges.map((b) => (
            <span key={b} data-svc="card-badge">
              {b}
            </span>
          ))}
        </span>
      )}
      {((view.watched && labels.watched) || (view.onMyList && labels.onMyList)) && (
        <span data-svc="card-marks" aria-hidden>
          {view.watched && labels.watched && (
            <span data-svc="card-mark" data-mark="watched">
              {labels.watched}
            </span>
          )}
          {view.onMyList && labels.onMyList && (
            <span data-svc="card-mark" data-mark="my-list">
              {labels.onMyList}
            </span>
          )}
        </span>
      )}
      {showProgress && (
        <span data-svc="card-progress" aria-hidden>
          <span data-svc="card-progress-fill" style={{ transform: `scaleX(${Math.min(1, view.progress!).toFixed(4)})` }} />
        </span>
      )}
    </>
  );
}

/** The caption: the title, then the year and rating (or the time left of a continue card). */
export function CardCaption({ view, labels, timeLeft }: { view: TitleView; labels: CardLabels; timeLeft?: string }) {
  const meta: ReactNode[] = [];
  if (timeLeft) meta.push(<span key="left">{timeLeft}</span>);
  else {
    if (view.year !== undefined) meta.push(<span key="year">{view.year}</span>);
    if (view.rating !== undefined)
      meta.push(
        <span key="rating" data-svc="card-rating">
          {ratingText(view.rating, labels)}
        </span>,
      );
  }
  return (
    <span data-svc="card-caption" aria-hidden>
      <span data-svc="card-title" dir="auto">
        {view.title}
      </span>
      <span data-svc="card-meta">{meta}</span>
    </span>
  );
}

/**
 * The kit's card. A look that replaces it keeps the contract of `TitleCardProps`: spread
 * `rootProps` onto the focusable element and keep `action` outside it.
 */
export function TitleCard({ view, art, caption, hover, labels, href, interactive = true, width, rank, timeLeft, action, current, open, rootProps }: TitleCardProps) {
  const body = (
    <>
      <span data-svc="card-frame">
        <CardArtwork view={view} art={art} width={width} />
        <CardMarks view={view} labels={labels} />
        <span data-svc="card-sheen" aria-hidden />
      </span>
      {caption !== 'none' && <CardCaption view={view} labels={labels} timeLeft={timeLeft} />}
    </>
  );
  return (
    <div
      data-svc="card"
      data-art={art}
      data-hover={hover}
      data-caption={caption}
      data-current={current || undefined}
      data-open={open || undefined}
      data-watched={view.watched || undefined}
      data-locked={view.locked || undefined}
      data-rank={rank}
    >
      {!interactive ? (
        // The grid's option is the control and takes its name from this text.
        <div {...rootProps} aria-label={undefined}>
          <span data-svc="sr-only">{rootProps['aria-label']}</span>
          {body}
        </div>
      ) : href ? (
        <Link to={href} {...rootProps}>
          {body}
        </Link>
      ) : (
        <button type="button" {...rootProps}>
          {body}
        </button>
      )}
      {action && <span data-svc="card-action">{action}</span>}
    </div>
  );
}

/** A placeholder card the size of the real one, caption lines included. */
export function CardSkeleton({ art, caption, width }: { art: CardArt; caption: TitleCardProps['caption']; width?: number }) {
  return (
    <div data-svc="card-skeleton" data-art={art} data-caption={caption} aria-hidden style={width ? { width } : undefined}>
      <span data-svc="skeleton-block" className="motion-safe:animate-shimmer" data-shape="art" />
      {caption !== 'none' && (
        <span data-svc="card-caption">
          <span data-svc="skeleton-line" className="motion-safe:animate-shimmer" data-width="title" />
          <span data-svc="skeleton-line" className="motion-safe:animate-shimmer" data-width="meta" />
        </span>
      )}
    </div>
  );
}
