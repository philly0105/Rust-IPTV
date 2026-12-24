import { useId } from 'react';

import { cn } from '@/ui';

/** One light: where it is, how large, its tone and how strong. */
type Light = readonly [x: number, y: number, r: number, tone: keyof typeof TONES, strength: number];

/** Street lamps, shop signs and windows: between amber and red, and white. */
const TONES = {
  amber: 'text-[color-mix(in_oklab,var(--color-warning)_62%,var(--color-live-dot))]',
  ember: 'text-[color-mix(in_oklab,var(--color-warning)_34%,var(--color-live-dot))]',
  pale: 'text-pale',
  rose: 'text-danger',
} as const;

/** The nearest first, so the small ones far down the street show through them. */
const LIGHTS: readonly Light[] = [
  [1395, 118, 104, 'amber', 0.26], [1160, 86, 70, 'pale', 0.2], [1462, 360, 86, 'ember', 0.24], [930, 190, 78, 'amber', 0.13],
  [690, 96, 92, 'ember', 0.1], [1010, 690, 120, 'amber', 0.1], [1330, 650, 96, 'pale', 0.1], [250, 170, 130, 'amber', 0.06],
  [977, 406, 44, 'amber', 0.28], [1300, 330, 38, 'pale', 0.41], [1129, 211, 29, 'pale', 0.26], [983, 386, 25, 'ember', 0.38],
  [1137, 509, 43, 'amber', 0.5], [808, 243, 41, 'pale', 0.27], [801, 350, 49, 'amber', 0.47], [1192, 396, 28, 'amber', 0.38],
  [765, 325, 48, 'pale', 0.43], [1341, 280, 32, 'ember', 0.46], [1110, 434, 39, 'ember', 0.42], [1397, 481, 48, 'amber', 0.4],
  [1037, 284, 42, 'amber', 0.48], [1174, 422, 34, 'amber', 0.32], [972, 435, 32, 'rose', 0.47], [934, 364, 35, 'amber', 0.48],
  [1323, 663, 28, 'amber', 0.24], [1225, 530, 11, 'amber', 0.66], [1318, 553, 12, 'amber', 0.67], [966, 562, 7, 'amber', 0.71],
  [1225, 472, 19, 'amber', 0.72], [1406, 499, 7, 'amber', 0.81], [1001, 489, 10, 'amber', 0.83], [601, 480, 18, 'amber', 0.45],
  [1153, 592, 17, 'rose', 0.67], [878, 427, 20, 'amber', 0.47], [898, 522, 17, 'amber', 0.47], [1136, 610, 12, 'amber', 0.73],
  [1102, 617, 14, 'rose', 0.58], [919, 577, 9, 'amber', 0.47], [907, 584, 19, 'ember', 0.58], [1057, 507, 7, 'ember', 0.74],
  [1095, 494, 9, 'pale', 0.59], [1105, 468, 9, 'amber', 0.68], [1321, 499, 20, 'amber', 0.69], [773, 372, 12, 'ember', 0.58],
  [1353, 546, 15, 'amber', 0.76], [971, 449, 18, 'amber', 0.63], [1025, 393, 9, 'amber', 0.68], [1272, 439, 16, 'ember', 0.73],
  [1258, 462, 12, 'amber', 0.77], [1098, 471, 7, 'amber', 0.45], [1209, 497, 8, 'rose', 0.77],
];

/**
 * The picture behind a first start, while there is no artwork to show: a street in the evening, out
 * of focus. It is drawn here, so it needs no request, and it leaves the start side to the words.
 */
export function WelcomeLights({ className }: { className?: string }) {
  const id = useId().replace(/[^\w-]/g, '');
  return (
    <svg
      aria-hidden
      viewBox="0 0 1440 900"
      preserveAspectRatio="xMaxYMin slice"
      className={cn('pointer-events-none absolute inset-0 -z-1 size-full motion-safe:animate-dissolve rtl:-scale-x-100', className)}
    >
      <defs>
        {Object.entries(TONES).map(([tone, color]) => (
          // Out of focus a point of light is a disc: even inside, brighter at its rim.
          <radialGradient key={tone} id={`${id}-${tone}`} className={color}>
            <stop offset="0" stopColor="currentColor" stopOpacity="0.5" />
            <stop offset="0.78" stopColor="currentColor" stopOpacity="0.68" />
            <stop offset="0.92" stopColor="currentColor" stopOpacity="1" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </radialGradient>
        ))}
        <radialGradient id={`${id}-haze`} cx="0.78" cy="0.5" r="0.52" className={TONES.amber}>
          <stop offset="0" stopColor="currentColor" stopOpacity="0.3" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="1440" height="900" fill={`url(#${id}-haze)`} />
      {LIGHTS.map(([x, y, r, tone, strength]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill={`url(#${id}-${tone})`} opacity={strength} />
      ))}
    </svg>
  );
}
