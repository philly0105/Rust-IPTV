/**
 * The Netflix card: wide box art with the title set over its foot, the way the service's own
 * rows read.
 *
 * Why an override: real catalogues are mostly upright posters (movies carry no provider backdrop,
 * series only about half the time), and the kit's landscape card crops a poster to a 16:9 band
 * through its middle, which cuts faces and title type. This card keeps the wide box for every
 * title and, when only a poster exists, builds the box itself: a field toned from the title, the
 * whole poster standing at the inline end, and the title in display type at the start. One image
 * either way, so a card never costs a second request.
 *
 * Upright cards (the numbered row, a poster grid) are drawn exactly as the kit draws them.
 */

import type { CSSProperties } from 'react';
import { Link } from 'react-router';

import { Poster } from '@/ui';

import { CardArtwork, CardMarks, TitleCardCaption, type TitleCardProps, type TitleView } from '../../kit/content';

/** A stable hue per title, so a poster-only box keeps its tone across renders and visits. */
function hueOf(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h % 360;
}

function BoxArt({ view, width }: { view: TitleView; width: number }) {
  const hue = hueOf(view.title);
  const field = { '--nf-box-hue': String(hue) } as CSSProperties;
  return (
    <div data-svc="card-art" data-art="landscape" data-nf-box="" style={field}>
      <span data-nf="box-field" aria-hidden />
      <span data-nf="box-poster">
        <Poster
          src={view.posterUrl}
          alt=""
          label={view.title}
          aspect="poster"
          sourceId={view.ref.sourceId}
          width={width > 0 ? Math.round(width * 0.36) : undefined}
          rounded="sm"
          tint="dark"
          className="svc-poster"
        />
      </span>
    </div>
  );
}

export function NetflixCard({ view, art, caption, hover, labels, href, interactive = true, width, rank, timeLeft, action, current, open, rootProps }: TitleCardProps) {
  const wide = art === 'landscape';
  const boxed = wide && !view.backdropUrl && !!view.posterUrl;
  const body = (
    <>
      <span data-svc="card-frame">
        {boxed ? <BoxArt view={view} width={width} /> : <CardArtwork view={view} art={art} width={width} />}
        {wide && (
          <span data-nf="card-title" data-boxed={boxed || undefined} dir="auto" aria-hidden>
            {view.title}
          </span>
        )}
        <CardMarks view={view} labels={labels} />
        <span data-svc="card-sheen" aria-hidden />
      </span>
      {caption !== 'none' && <TitleCardCaption view={view} labels={labels} timeLeft={timeLeft} />}
      {caption === 'none' && timeLeft && (
        <span data-nf="card-left" aria-hidden>
          {timeLeft}
        </span>
      )}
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
