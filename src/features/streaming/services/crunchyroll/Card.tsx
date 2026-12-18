/**
 * Crunchyroll's title card. Its catalogue cards do not grow or open a separate panel under the
 * pointer: a dark information sheet covers the poster and its caption in place, with the title, a
 * rating line, the start of the synopsis and an orange play mark. No kit card variant draws the
 * synopsis inside the card, so this one wraps the kit's own pieces and adds that sheet.
 *
 * The sheet repeats what the card's accessible name already says, so it is hidden from assistive
 * technology, and it sits inside the focusable root, so keyboard focus shows it too.
 */

import { Play, Star } from 'lucide-react';
import { Link } from 'react-router';

import { CardArtFoot, CardArtwork, CardMarks, TitleCardCaption, type TitleCardProps } from '../../kit/content';

function rating(value: number, labels: TitleCardProps['labels']): string {
  return labels.rating ? labels.rating(value) : value.toFixed(1);
}

function Cover({ view, labels, timeLeft }: Pick<TitleCardProps, 'view' | 'labels' | 'timeLeft'>) {
  const meta: string[] = [];
  if (timeLeft) meta.push(timeLeft);
  else {
    if (view.year !== undefined) meta.push(String(view.year));
    if (view.genres?.length) meta.push(view.genres.slice(0, 2).join(', '));
  }
  return (
    <span data-svc="card-cover" aria-hidden>
      <span data-svc="card-cover-title" dir="auto">
        {view.title}
      </span>
      {view.rating !== undefined && (
        <span data-svc="card-cover-rating">
          <Star size={12} fill="currentColor" strokeWidth={0} />
          {rating(view.rating, labels)}
        </span>
      )}
      {meta.length > 0 && (
        <span data-svc="card-cover-meta">
          {meta.map((m) => (
            <span key={m}>{m}</span>
          ))}
        </span>
      )}
      {view.plot && (
        <span data-svc="card-cover-plot" dir="auto">
          {view.plot}
        </span>
      )}
      <span data-svc="card-cover-play">
        <Play size={18} fill="currentColor" strokeWidth={0} />
      </span>
    </span>
  );
}

export function CrunchyrollCard({ view, art, caption, hover, labels, href, interactive = true, width, rank, timeLeft, action, current, open, rootProps }: TitleCardProps) {
  const body = (
    <>
      <span data-svc="card-frame">
        <CardArtwork view={view} art={art} width={width} />
        <CardArtFoot view={view} art={art} timeLeft={timeLeft} />
        <CardMarks view={view} labels={labels} />
        <span data-svc="card-sheen" aria-hidden />
      </span>
      {caption !== 'none' && <TitleCardCaption view={view} labels={labels} timeLeft={timeLeft} />}
      {rank === undefined && <Cover view={view} labels={labels} timeLeft={timeLeft} />}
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
      data-cover=""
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
