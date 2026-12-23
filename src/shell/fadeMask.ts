import type { CSSProperties } from 'react';

const FADE = '24px';

/**
 * A soft edge where a scrolling list goes on out of view, as a mask: at the top, the bottom, both or
 * neither (no style at all). `bottomSize` is how tall the bottom fade is.
 */
export function fadeMask(top: boolean, bottom: boolean, bottomSize = FADE): CSSProperties | undefined {
  if (!top && !bottom) return undefined;
  const stops = [top ? `transparent, #000 ${FADE}` : '#000', bottom ? `#000 calc(100% - ${bottomSize}), transparent` : '#000'];
  const image = `linear-gradient(to bottom, ${stops.join(', ')})`;
  return { maskImage: image, WebkitMaskImage: image };
}
