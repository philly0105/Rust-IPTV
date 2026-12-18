/**
 * Plays a look's entrance animation over the frame when its tab opens: once per service per
 * session, only with the setting on and motion allowed. It ends when the animation says so, after
 * IDENT_MAX_MS at the latest, and at once on any key or pointer press.
 *
 * The press that skips it is spent on the skip: it does not also open the card or follow the link
 * under the pointer, or move along a row, which would read as the app acting on its own. Only that
 * one press is held back (its key-up or its pointer-up and click with it); the next one acts as
 * usual. The layer itself never takes focus or traps it: it is hidden from assistive technology,
 * inert, and lets pointers through, and the press is stopped before the browser moves focus.
 */

import { useEffect, useRef, useState } from 'react';

import type { ServiceId } from '@/api/types';
import { useReducedMotion } from '@/shell/theme';

import type { ServiceTheme } from '../kit';
import { identPlayed, markIdentPlayed } from '../nav';

/** The longest an entrance animation may hold the screen. */
export const IDENT_MAX_MS = 1200;

/**
 * How long the rest of a skipping press is waited for. A click follows its pointer-up at once and a
 * key-up follows a tap within a second; past this, the next event belongs to a new press.
 */
const PRESS_TAIL_MS = 1500;

function stop(e: Event): void {
  e.preventDefault();
  e.stopImmediatePropagation();
}

/**
 * Stops `first` (the press that skipped the animation) and the events of the same gesture that
 * follow it, so nothing on the page acts on it. Returns a function that stops listening early.
 *
 * Listening on the window in the capture phase runs before React's root listener and before any
 * element's own handler. Stopping `pointerdown` keeps focus where it was and stops the mouse events
 * the browser would derive from it, but not `click`, which is stopped separately. A key's default
 * action (Enter clicking a button, Space on key-up) goes with its `keydown` and `keyup`.
 */
export function swallowPress(first: Event): () => void {
  stop(first);
  const tail: [string, (e: Event) => void][] = [];
  let timer = 0;
  const done = () => {
    window.clearTimeout(timer);
    for (const [type, fn] of tail) window.removeEventListener(type, fn, true);
    tail.length = 0;
  };
  const on = (type: string, fn: (e: Event) => void) => {
    tail.push([type, fn]);
    window.addEventListener(type, fn, true);
  };
  timer = window.setTimeout(done, PRESS_TAIL_MS);

  if (first.type === 'keydown') {
    const code = (first as KeyboardEvent).code;
    const key = (first as KeyboardEvent).key;
    const same = (e: Event) => (e as KeyboardEvent).code === code && (e as KeyboardEvent).key === key;
    // A held key repeats its keydown until released: all of it is the one press.
    on('keydown', (e) => {
      if (same(e) && (e as KeyboardEvent).repeat) stop(e);
      else done();
    });
    on('keypress', (e) => {
      if (same(e)) stop(e);
    });
    on('keyup', (e) => {
      if (!same(e)) return;
      stop(e);
      done();
    });
  } else {
    const pointerId = (first as PointerEvent).pointerId;
    for (const type of ['pointerup', 'pointercancel', 'mousedown', 'mouseup']) {
      on(type, (e) => {
        if (type.startsWith('pointer') && (e as PointerEvent).pointerId !== pointerId) return;
        stop(e);
      });
    }
    for (const type of ['click', 'auxclick', 'contextmenu']) {
      on(type, (e) => {
        stop(e);
        done();
      });
    }
    // A new press starts over: the skipping one is over by then.
    on('pointerdown', () => done());
  }
  return done;
}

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

  // The rest of a skipping press outlives the animation by a moment (its click arrives after the
  // layer is gone), so it is held here and dropped only when the frame itself goes.
  const pressTail = useRef<(() => void) | null>(null);
  useEffect(() => () => pressTail.current?.(), []);

  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setPlaying(null), IDENT_MAX_MS);
    const skip = (e: Event) => {
      pressTail.current?.();
      pressTail.current = swallowPress(e);
      setPlaying(null);
    };
    window.addEventListener('keydown', skip, true);
    window.addEventListener('pointerdown', skip, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', skip, true);
      window.removeEventListener('pointerdown', skip, true);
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
