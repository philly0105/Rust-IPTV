/*
 * The reference brand: what a tab shows for a service whose look is missing or failed to load.
 *
 * A look author copies this file to `services/<id>/brand.tsx` and changes it to export
 * `const brand: ServiceBrand` for that one service: the brand colour and an ink that reads on it
 * at 4.5:1 or better, and a Wordmark drawn as SVG outlines of the name set in an open-licensed
 * typeface (made with the run's wordmark tool), with the typeface and its licence named here.
 * Keep the file tiny: no CSS, no font, no kit import beyond types. It loads with the tab strip.
 *
 * This reference draws the name as live text in the app's own interface face (Inter, SIL Open
 * Font Licence 1.1, already loaded by the app), so it costs nothing and works for any service.
 */

import { SERVICE_NAMES, type ServiceId } from '@/api/types';
import type { ServiceBrand, WordmarkProps } from '../../kit/theme';

/** Neutral chip colours for the tab strip: pale silver with near-black ink (15.9:1). */
export const REFERENCE_BRAND_COLOR = '#e6e8ec';
export const REFERENCE_BRAND_INK = '#15171b';

function textMark(name: string, compact: boolean) {
  return function ReferenceWordmark({ className, title }: WordmarkProps) {
    const shown = compact ? compactName(name) : name;
    return (
      <span
        className={className}
        data-svc="wordmark"
        data-wordmark="text"
        role={title ? 'img' : undefined}
        aria-label={title}
        aria-hidden={title ? undefined : true}
        style={{
          display: 'inline-block',
          fontFamily: 'var(--font-display)',
          fontWeight: 700,
          fontSize: '1em',
          lineHeight: 1,
          letterSpacing: '-0.02em',
          whiteSpace: 'nowrap',
        }}
      >
        {shown}
      </span>
    );
  };
}

/** The initials of a long name for narrow tabs ("Prime Video" to "PV"); short names stay whole. */
function compactName(name: string): string {
  if (name.length <= 7) return name;
  const words = name.split(/\s+/).filter(Boolean);
  return words.length > 1 ? words.map((w) => w[0]).join('') : name.slice(0, 6);
}

const cache = new Map<ServiceId, ServiceBrand>();

/** The reference brand for `id`. One object per service, so React sees a stable component. */
export function referenceBrand(id: ServiceId): ServiceBrand {
  const hit = cache.get(id);
  if (hit) return hit;
  const name = SERVICE_NAMES[id];
  const made: ServiceBrand = {
    id,
    name,
    color: REFERENCE_BRAND_COLOR,
    ink: REFERENCE_BRAND_INK,
    Wordmark: textMark(name, false),
    Mark: textMark(name, true),
  };
  cache.set(id, made);
  return made;
}
