/**
 * Plays a look's entrance animation over the frame when its tab opens: once per service per
 * session, only with the setting on and motion allowed. It ends when the animation says so, after
 * IDENT_MAX_MS at the latest, and at once on any key or pointer press. It never takes focus and
 * never blocks a press: the layer is hidden from assistive technology and lets pointers through,
 * so the page under it is usable from the first frame.
 */

import { useEffect, useState } from 'react';

import type { ServiceId } from '@/api/types';
import { useReducedMotion } from '@/shell/theme';

import type { ServiceTheme } from '../kit';
import { identPlayed, markIdentPlayed } from '../nav';

/** The longest an entrance animation may hold the screen. */
export const IDENT_MAX_MS = 1200;

function reducedByApp(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset['reducedMotion'] === 'true';
}

export interface IdentHostProps {
  /** The look on show, once it has loaded (null while it loads). */
  theme: ServiceTheme | null;
  /** settings.streaming.ident. */
  enabled: boolean;
}

export function IdentHost({ theme, enabled }: IdentHostProps) {
  const reduced = useReducedMotion();
  const [playing, setPlaying] = useState<ServiceId | null>(null);
  const id = theme?.id ?? null;
  const Ident = theme?.Ident;

  // Decide when a look arrives. The mark is written as it starts, so a reload, a second visit or
  // a press that cut it short does not play it again this session.
  useEffect(() => {
    if (!id || !Ident || !enabled || reduced || reducedByApp() || identPlayed(id)) return;
    markIdentPlayed(id);
    setPlaying(id);
  }, [id, Ident, enabled, reduced]);

  const shown = playing !== null && playing === id && !!Ident && !reduced;

  useEffect(() => {
    if (!shown) return;
    const end = () => setPlaying(null);
    const timer = window.setTimeout(end, IDENT_MAX_MS);
    // Capture, and nothing prevented: the press still does what it was for.
    window.addEventListener('keydown', end, true);
    window.addEventListener('pointerdown', end, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', end, true);
      window.removeEventListener('pointerdown', end, true);
    };
  }, [shown]);

  // A tab switch mid-animation ends it: the next look decides for itself.
  useEffect(() => {
    if (playing !== null && playing !== id) setPlaying(null);
  }, [id, playing]);

  if (!shown || !theme || !Ident) return null;
  return (
    <div aria-hidden inert className="pointer-events-none fixed inset-0 z-[60] overflow-hidden" data-streaming-ident={theme.id}>
      <Ident brand={theme.brand} onDone={() => setPlaying(null)} />
    </div>
  );
}
