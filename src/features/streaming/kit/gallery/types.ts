import type { ReactNode } from 'react';

import type { ServiceId } from '@/api/types';
import type { ServiceTheme } from '../theme';

/** What the content sections draw: their parts with data, loading, with nothing, or failed. */
export type GalleryState = 'ready' | 'loading' | 'empty' | 'error';

export const GALLERY_STATES: readonly GalleryState[] = ['ready', 'loading', 'empty', 'error'];

/** What every gallery section is handed. */
export interface GalleryContext {
  service: ServiceId;
  /** The look on show (the reference look when the service has none yet). */
  theme: ServiceTheme;
  /** From `?state=`; 'ready' when absent or unknown. */
  state: GalleryState;
  /** The window is phone-sized (the chrome draws its phone layout). */
  phone: boolean;
}

/**
 * One section of the gallery. Each file in `kit/gallery/sections/` exports `section` of this type;
 * the page finds them with an eager glob and shows them by `order`, lowest first.
 * Orders in use: 10 to 19 chrome, 20 to 69 content parts, 80 to 99 controls and states.
 */
export interface GallerySection {
  /** Stable id: the section's anchor (`#<id>`) and its `data-gallery-section`. */
  id: string;
  /** Heading of the section. Plain English: the gallery is a development harness. */
  title: string;
  order: number;
  render(ctx: GalleryContext): ReactNode;
}
