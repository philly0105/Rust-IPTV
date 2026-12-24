import { useContext, type ReactNode } from 'react';

import { cn } from './cn';
import { QUARTER_BLUR, useImageChain } from './image';
import { Poster, PosterWidthContext } from './Poster';
import { tintOf } from './tint';

export interface WideArtProps {
  /** The title: its tint and initials stand in for a missing picture. */
  title: string;
  /** A wide picture (a backdrop, an episode's still). */
  wide?: string | null | undefined;
  /** An upright poster, for a title without one. */
  poster?: string | null | undefined;
  sourceId?: string | undefined;
  /** CSS px of the frame's width. Defaults to the rail's (PosterWidthContext). */
  width?: number;
  /**
   * Where the upright poster stands in the frame; `none` leaves its colours alone, for a card with
   * the name on it, and `fill` crops it to the frame, for a still too small to hold both.
   */
  posterAt?: 'start' | 'end' | 'none' | 'fill';
  eager?: boolean;
  className?: string;
  children?: ReactNode;
}

/**
 * A title's picture in a wide frame, which it fills (the parent is `relative` and sets the shape).
 * With only a poster, that stands upright at one side over a soft field of its own colours (the
 * quarter-size blur), whole and unstretched, so a row of titles from a provider that sends no
 * backdrops still reads as one row of stills. With neither, the title's initials on its tint.
 */
export function WideArt({ title, wide, poster, sourceId, width, posterAt = 'start', eager, className, children }: WideArtProps) {
  const railWidth = useContext(PosterWidthContext);
  const frame = width ?? railWidth;
  // Upright, it is as high as the frame at 2:3: 3/8 of the width.
  const upright = frame ? Math.round((frame * 3) / 8) : undefined;
  const only = wide || posterAt === 'fill' ? undefined : poster;
  const field = useImageChain([only], sourceId, upright);
  if (!only) {
    return (
      <Poster
        src={wide || poster}
        fallbackSrc={wide ? poster : undefined}
        sourceId={sourceId}
        width={width}
        alt=""
        label={title}
        aspect="wide"
        eager={eager}
        className={cn('absolute inset-0 h-full rounded-none after:hidden', className)}
      >
        {children}
      </Poster>
    );
  }
  const tint = tintOf(title);
  return (
    <div aria-hidden className={cn('absolute inset-0 overflow-hidden', className)} style={{ background: `linear-gradient(160deg, ${tint.dark[1]}, ${tint.deep})` }}>
      {field.url && (
        <img
          src={field.url}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
          onError={field.onError}
          className={cn(QUARTER_BLUR, 'opacity-80 saturate-150')}
        />
      )}
      {posterAt !== 'none' && (
        <>
          <span className={cn('absolute inset-0 from-black/45 to-transparent', posterAt === 'start' ? 'bg-gradient-to-r rtl:bg-gradient-to-l' : 'bg-gradient-to-l rtl:bg-gradient-to-r')} />
          <Poster
            src={only}
            sourceId={sourceId}
            width={upright}
            alt=""
            label={title}
            aspect="poster"
            eager={eager}
            className={cn('absolute inset-y-0 h-full w-auto rounded-none shadow-2 after:hidden', posterAt === 'start' ? 'start-0' : 'end-0')}
          />
        </>
      )}
      {children}
    </div>
  );
}
