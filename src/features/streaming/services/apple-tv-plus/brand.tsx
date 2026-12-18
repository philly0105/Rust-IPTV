/*
 * The Apple TV+ brand for the tab strip and the top bar.
 *
 * The wordmark is the letters "tv+" set in Inter SemiBold (Rasmus Andersson, SIL Open Font
 * Licence 1.1) with letter-spacing of -0.03em, converted to outlines with the run's wordmark tool.
 * It is the service's short name in an open face, not its logo: the symbol that sits before the
 * letters in the official mark is left out on purpose, and nothing here is traced from it.
 *
 * The tab chip is the off-white Apple prints its marks on, with black ink (19.8:1).
 */

import type { ServiceBrand, WordmarkProps } from '../../kit/theme';

const VIEW_BOX = '0 0 145.22 68.31';
const PATH =
  'M20.46 12.99L31.01 12.99L31.01 22.95L20.46 22.95L20.46 52.20Q20.46 55.18 21.73 56.57Q23.00 57.96 25.88 57.96L25.88 57.96Q26.76 57.96 28.20 57.74Q29.64 57.52 30.52 57.32L30.52 57.32L32.52 67.14Q30.42 67.77 28.22 68.04Q26.03 68.31 24.02 68.31L24.02 68.31Q16.16 68.31 11.96 64.40Q7.76 60.50 7.76 53.27L7.76 53.27L7.76 22.95L0 22.95L0 12.99L7.76 12.99L7.76 0L20.46 0L20.46 12.99ZM67.75 67.58L53.54 67.58L33.23 12.99L46.80 12.99L56.77 42.68Q58.52 47.90 59.79 53.17L59.79 53.17Q60.28 55.27 60.82 57.37L60.82 57.37Q61.31 55.27 61.84 53.17L61.84 53.17Q63.06 47.90 64.77 42.68L64.77 42.68L74.69 12.99L88.16 12.99L67.75 67.58ZM126.18 63.28L115.14 63.28L115.14 43.90L96.15 43.90L96.15 33.50L115.14 33.50L115.14 14.16L126.18 14.16L126.18 33.50L145.22 33.50L145.22 43.90L126.18 43.90L126.18 63.28Z';

function AppleTvPlusWordmark({ className, title }: WordmarkProps) {
  return (
    <svg
      className={className}
      viewBox={VIEW_BOX}
      fill="currentColor"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <path d={PATH} />
    </svg>
  );
}

export const brand: ServiceBrand = {
  id: 'apple-tv-plus',
  name: 'Apple TV+',
  color: '#f5f5f7',
  ink: '#000000',
  Wordmark: AppleTvPlusWordmark,
};
