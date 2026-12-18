/**
 * How the content parts read the current look: the layout and motion choices with their defaults
 * filled in, and the five override points resolved to either the look's component or the kit's.
 */

import { useMemo } from 'react';

import { useReducedMotion } from '@/shell/theme';

import { useServiceTheme } from '../loader/context';
import type { ServiceLayout, ServiceMotion } from '../theme';
import type { ContentComponents } from './types';

/** Rest before an expanding card opens its preview, when the look gives none. */
export const DEFAULT_HOVER_DELAY_MS = 450;
/** Time a banner slide stays, when the look gives none. */
export const DEFAULT_HERO_DWELL_MS = 8000;

export interface ContentLook {
  layout: ServiceLayout;
  motion: Required<ServiceMotion>;
  /** The user or the OS asked for reduced motion: no rotation, drift, trailer, scale or slide. */
  reducedMotion: boolean;
  components: ContentComponents;
}

/**
 * The look's content choices with the kit's parts filled in for every override the look leaves
 * out. `defaults` are the kit's own parts; each container passes its own so this module stays free
 * of the components (and of an import cycle with them).
 */
export function useContentLook<K extends keyof ContentComponents>(
  defaults: Pick<ContentComponents, K>,
): Omit<ContentLook, 'components'> & { components: Pick<ContentComponents, K> } {
  const theme = useServiceTheme();
  const reducedMotion = useReducedMotion();
  const overrides = theme.components;
  const components = useMemo(() => {
    const out: Pick<ContentComponents, K> = { ...defaults };
    for (const key of Object.keys(defaults) as K[]) {
      const own: ContentComponents[K] | undefined = overrides?.[key];
      if (own) out[key] = own;
    }
    return out;
    // `defaults` is a module constant at every call site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overrides]);
  const m = theme.motion;
  const motion = useMemo<Required<ServiceMotion>>(
    () => ({
      cardHover: m.cardHover,
      hoverDelayMs: m.hoverDelayMs ?? DEFAULT_HOVER_DELAY_MS,
      heroChange: m.heroChange,
      heroDwellMs: m.heroDwellMs ?? DEFAULT_HERO_DWELL_MS,
      heroDrift: m.heroDrift,
    }),
    [m.cardHover, m.hoverDelayMs, m.heroChange, m.heroDwellMs, m.heroDrift],
  );
  return { layout: theme.layout, motion, reducedMotion, components };
}
