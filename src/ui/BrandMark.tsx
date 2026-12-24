import { useId, type SVGProps } from 'react';

export interface BrandMarkProps extends Omit<SVGProps<SVGSVGElement>, 'children' | 'width' | 'height' | 'viewBox' | 'title'> {
  /** Width and height: px as a number, or any CSS length. Default 32. */
  size?: number | string;
  /**
   * `color` (default) is the app icon: the lit marquee on its green tile, the same in every theme
   * and room. `mono` is the glyph alone in currentColor, for small marks on any surface.
   */
  variant?: 'color' | 'mono';
  /** Accessible name. Without one the mark is decorative and hidden from assistive tech. */
  title?: string;
}

/**
 * The Tsrust IPTV mark, drawn inline so it needs no request and scales cleanly. The artwork is
 * docs/brand/mark.svg (color) and docs/brand/mark-mono.svg (mono); every app, installer and web
 * icon is rendered from those files, so change them together (docs/brand/README.md).
 */
export function BrandMark({ size = 32, variant = 'color', title, ...rest }: BrandMarkProps) {
  // Gradient ids must be unique per instance: two marks on one page would otherwise
  // share the first one's defs, and lose them when that one unmounts or is display:none.
  const uid = useId().replace(/[^\w-]/g, '');
  const id = (name: string) => `${uid}-${name}`;
  const url = (name: string) => `url(#${id(name)})`;
  const a11y = title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true as const };

  if (variant === 'mono') {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="8 10 48 48" fill="currentColor" {...a11y} {...rest}>
        <rect x="8" y="16" width="48" height="16" rx="5" />
        <path d="M24 36h16v13a3 3 0 0 1-3 3H27a3 3 0 0 1-3-3Z" />
      </svg>
    );
  }

  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 64 64" {...a11y} {...rest}>
      <defs>
        <linearGradient id={id('tile')} x1="4" y1="0" x2="60" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#2f9a72" />
          <stop offset=".55" stopColor="#0f5a45" />
          <stop offset="1" stopColor="#06281f" />
        </linearGradient>
        <linearGradient id={id('rim')} x1="0" y1="0" x2="0" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff" stopOpacity=".25" />
          <stop offset=".3" stopColor="#fff" stopOpacity=".06" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={id('post')} x1="0" y1="36" x2="0" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#e8f7ef" />
          <stop offset="1" stopColor="#a6d5bf" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill={url('tile')} />
      <rect x=".5" y=".5" width="63" height="63" rx="13.5" fill="none" stroke={url('rim')} />
      <rect x="8" y="16" width="48" height="16" rx="5" fill="#fff" />
      <path d="M24 36h16v13a3 3 0 0 1-3 3H27a3 3 0 0 1-3-3Z" fill={url('post')} />
    </svg>
  );
}
