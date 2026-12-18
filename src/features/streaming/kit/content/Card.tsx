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
import { useCallback, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';

import { Poster, QUARTER_BLUR, gateImage, tintVars, useImageChain } from '@/ui';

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

/** Where a card's picture comes from: the art its shape asks for, the poster standing in, or none. */
export type CardArtSource = 'backdrop' | 'poster';

/** Which picture a card of `art` shows for `view`, or undefined when the title has none. */
export function cardArtSource(view: TitleView, art: CardArt): CardArtSource | undefined {
  if (art === 'landscape') return view.backdropUrl ? 'backdrop' : view.posterUrl ? 'poster' : undefined;
  return view.posterUrl ? 'poster' : view.backdropUrl ? 'backdrop' : undefined;
}

/** A poster's width beside a 16:9 frame `width` px wide: two thirds of the frame's height. */
export function fallbackPosterWidth(width: number): number {
  return Math.round(((width * 9) / 16) * (2 / 3));
}

/**
 * The art of a card: the poster upright, or the backdrop wide. A wide card with only a poster gets
 * the poster-in-a-box fallback instead of a crop through the poster's middle (`WidePosterArt`).
 */
export function CardArtwork({ view, art, width, eager }: { view: TitleView; art: CardArt; width: number; eager?: boolean }) {
  const wide = art === 'landscape';
  const source = cardArtSource(view, art);
  if (wide && source === 'poster') return <WidePosterArt view={view} width={width} eager={eager} />;
  return (
    <div data-svc="card-art" data-art={art} data-art-src={source}>
      {/* A wide backdrop card names itself through its foot's title (CardArtFoot) instead. */}
      {!(wide && source === 'backdrop') && <CardArtName title={view.title} />}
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

/**
 * The title set over the art's fallback tile. A card whose picture is missing or failed would
 * otherwise show only two initials, and in a look without captions nothing else names it on
 * screen. The stylesheet shows it only then (the tile is drawn, `[data-poster-fallback]`) and only
 * on cards whose caption is not always shown; it is hidden from assistive tech, as the card's name
 * already says it. The words come from `data-title` through CSS `content`, so the card's text
 * holds the title once (text search and find-in-page see one, not a hidden copy).
 */
function CardArtName({ title }: { title: string }) {
  return <span data-svc="card-art-name" data-title={title} dir="auto" aria-hidden />;
}

/**
 * A wide card for a title that has only a poster: the whole poster standing at the inline end, a
 * soft field behind it made from the same picture, and the title set in the room beside it.
 *
 * One image request: the poster's <img> goes through the image gate like any card's, and once it
 * has loaded the field takes the same URL from the browser's cache as a background, blurred the
 * cheap way (QUARTER_BLUR). Both are written on the DOM, so a picture arriving re-renders nothing.
 * Every layer is absolutely placed in a 16:9 box, so nothing moves when it arrives. Before that the
 * box shows the title's tint; when every attempt fails it is the kit's usual tile, named by
 * CardArtName in looks that do not always show the caption.
 */
export function WidePosterArt({ view, width, eager }: { view: TitleView; width: number; eager?: boolean }) {
  const posterWidth = width > 0 ? fallbackPosterWidth(width) : undefined;
  const image = useImageChain([view.posterUrl], view.ref.sourceId, posterWidth);
  const url = image.url;
  const fieldRef = useRef<HTMLSpanElement>(null);
  const imgRef = useCallback(
    (el: HTMLImageElement | null) => {
      if (!el || !url) return;
      const show = () => {
        if (el.dataset['state'] === 'loaded') return;
        el.dataset['state'] = 'loaded';
        const field = fieldRef.current;
        if (!field) return;
        // JSON quoting is a valid CSS string, whatever the URL holds.
        field.style.backgroundImage = `url(${JSON.stringify(el.currentSrc || el.src)})`;
        field.dataset['state'] = 'loaded';
      };
      el.addEventListener('load', show);
      const cancel = gateImage(el, url, eager);
      if (el.complete && el.naturalWidth > 0) show();
      return () => {
        el.removeEventListener('load', show);
        cancel();
      };
    },
    [url, eager],
  );
  if (image.failed) {
    return (
      <div data-svc="card-art" data-art="landscape" data-art-src="poster" data-failed="">
        <CardArtName title={view.title} />
        <Poster src={null} alt="" label={view.title} aspect="wide" rounded="md" tint="dark" className="svc-poster" />
      </div>
    );
  }
  return (
    <div data-svc="card-art" data-art="landscape" data-art-src="poster">
      <span data-svc="card-fallback" className="svc-poster" style={tintVars(view.title)}>
        <span key={`field:${url}`} ref={fieldRef} data-svc="card-fallback-field" className={QUARTER_BLUR} aria-hidden />
        <span data-svc="card-fallback-poster">
          <img key={url} ref={imgRef} alt="" decoding="async" draggable={false} referrerPolicy="no-referrer" loading={eager ? 'eager' : 'lazy'} data-state="loading" onError={image.onError} />
        </span>
        <span data-svc="card-fallback-title" dir="auto" aria-hidden>
          {view.title}
        </span>
      </span>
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

/**
 * Words over the foot of the art, for looks that draw no caption: the title of a wide card whose
 * picture is a backdrop (a provider's backdrop rarely carries the title, and the poster fallback
 * already sets its own), and a continue card's time left. The kit's CSS hides both, so a look
 * shows either with one rule; the foot's shade sizes to what shows and is nothing when both are
 * hidden. Hidden from assistive tech: the card's name already says both.
 */
export function CardArtFoot({ view, art, timeLeft }: { view: TitleView; art: CardArt; timeLeft?: string }) {
  const title = art === 'landscape' && cardArtSource(view, art) === 'backdrop';
  if (!title && !timeLeft) return null;
  return (
    <span data-svc="card-art-foot" aria-hidden>
      {title && (
        <span data-svc="card-art-title" dir="auto">
          <span data-svc="card-art-title-text">{view.title}</span>
        </span>
      )}
      {timeLeft && <span data-svc="card-time-left">{timeLeft}</span>}
    </span>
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
        <CardArtFoot view={view} art={art} timeLeft={timeLeft} />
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
