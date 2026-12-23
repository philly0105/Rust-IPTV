/**
 * Plays a look's entrance animation over the frame when its tab opens: once per service per
 * session, only with the setting on and motion allowed. It ends when the animation says so, after
 * IDENT_MAX_MS at the latest, and at once on any key or pointer press.
 *
 * It starts only once the look is really on screen. A look arrives with its module and its
 * stylesheet together, but on a busy machine the first frames after that can stall while the page
 * underneath renders, and the look's fonts may still be on their way. Until the frame has painted
 * and two frames in a row came on time (and the fonts are in, or ARM_MAX_MS has passed), the layer
 * holds a plain cover in the look's background colour, so neither a half-styled page nor the page
 * itself flashes before the animation. The limit and the "played this session" mark count from the
 * first frame of the animation itself, so a stall before it cannot eat the animation or mark one
 * nobody saw. A look that failed to load stands in as the reference look, which has no entrance.
 *
 * The press that skips it is spent on the skip: it does not also open the card or follow the link
 * under the pointer, or move along a row, which would read as the app acting on its own. Only that
 * one press is held back (its key-up or its pointer-up and click with it); the next one acts as
 * usual. The layer itself never takes focus or traps it: it is hidden from assistive technology,
 * inert, and lets pointers through, and the press is stopped before the browser moves focus.
 */

import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';

import type { ServiceId } from '@/api/types';
import { useReducedMotion } from '@/shell/theme';

import { isReferenceTheme, type IdentProps, type ServiceBrand, type ServiceTheme } from '../kit';
import { identPlayed, markIdentPlayed } from '../nav';

/** The longest an entrance animation may hold the screen, counted from its first frame. */
export const IDENT_MAX_MS = 1200;

/**
 * The longest the host waits for a quiet frame and the look's fonts before it plays anyway. While
 * the window is hidden it keeps waiting: an animation played there is one nobody saw.
 */
export const ARM_MAX_MS = 1500;

/** Frames this close together count as on time (a 60 Hz frame is 16.7 ms; this allows a dropped one or two). */
const ON_TIME_FRAME_MS = 50;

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

/**
 * Calls `ready` once the page has painted and settled: two frames in a row on time, then the fonts
 * the page asked for (when the browser tracks them), then one more frame. Past ARM_MAX_MS it stops
 * waiting, unless the window is hidden. Returns a function that cancels it.
 */
export function whenSettled(ready: () => void): () => void {
  let over = false;
  let raf = 0;
  let last = -1;
  let onTime = 0;
  const stop = () => {
    over = true;
    window.cancelAnimationFrame(raf);
    window.clearTimeout(timer);
  };
  const finish = () => {
    if (over) return;
    stop();
    ready();
  };
  const afterFonts = () => {
    const fonts = typeof document.fonts === 'object' ? document.fonts : undefined;
    if (!fonts || fonts.status === 'loaded') {
      finish();
      return;
    }
    void fonts.ready.then(() => {
      if (!over) raf = window.requestAnimationFrame(finish);
    });
  };
  const frame = (now: number) => {
    if (over) return;
    onTime = last >= 0 && now - last <= ON_TIME_FRAME_MS ? onTime + 1 : 0;
    last = now;
    if (onTime >= 2) afterFonts();
    else raf = window.requestAnimationFrame(frame);
  };
  const giveUp = () => {
    // A hidden window draws no frames: keep waiting for it to show rather than play to no one.
    if (document.visibilityState === 'hidden') timer = window.setTimeout(giveUp, 250);
    else finish();
  };
  let timer = window.setTimeout(giveUp, ARM_MAX_MS);
  raf = window.requestAnimationFrame(frame);
  return stop;
}

export interface IdentLayerProps {
  /** The look whose entrance this is; the layer carries it for the look's CSS. */
  service: ServiceId;
  brand: ServiceBrand;
  /** The look's entrance; null holds a cover in the look's background colour instead. */
  Ident: ComponentType<IdentProps> | null;
  onDone(): void;
  /** 'window' covers the window, as the frame shows it; 'stage' fills the nearest positioned box (the gallery's player). */
  fit?: 'window' | 'stage';
}

/**
 * The layer an entrance plays in. The frame and the gallery's player both mount a look's Ident
 * through it, so what a look author sees in the gallery is what the tab shows.
 */
export function IdentLayer({ service, brand, Ident, onDone, fit = 'window' }: IdentLayerProps) {
  return (
    <div
      aria-hidden
      inert
      className={fit === 'window' ? 'pointer-events-none fixed inset-0 z-[60] overflow-hidden' : 'pointer-events-none absolute inset-0 overflow-hidden'}
      data-streaming-ident={service}
      data-stage={Ident ? 'playing' : 'arming'}
    >
      {Ident ? <Ident brand={brand} onDone={onDone} /> : <div className="absolute inset-0 bg-bg" />}
    </div>
  );
}

export interface IdentHostProps {
  /** The look on show, once it has loaded (null while it loads). */
  theme: ServiceTheme | null;
  /** settings.streaming.ident. */
  enabled: boolean;
}

/** 'arming' waits under the cover for the look to settle on screen; 'over' covers ended, skipped and never started. */
type Stage = 'arming' | 'playing' | 'over';

export function IdentHost({ theme, enabled }: IdentHostProps) {
  const reduced = useReducedMotion();
  const [run, setRun] = useState<{ id: ServiceId; stage: Stage } | null>(null);
  const id = theme?.id ?? null;
  const Ident = theme?.Ident;
  const reference = theme ? isReferenceTheme(theme) : false;

  // Decide as a look arrives, before the browser paints it, so the cover goes up in the same frame
  // as the look and nothing of the page shows first. A tab switch drops the last tab's run: the
  // next look decides for itself.
  useLayoutEffect(() => {
    if (run?.id === id) return;
    const wanted = !!id && !!Ident && !reference && enabled && !reduced && !reducedByApp() && !identPlayed(id);
    setRun(wanted && id ? { id, stage: 'arming' } : null);
  }, [id, Ident, reference, enabled, reduced, run]);

  const stage: Stage = run !== null && run.id === id && !!Ident && !reduced ? run.stage : 'over';
  const up = stage === 'arming' || stage === 'playing';

  // Arming: wait for the look to be painted and settled, then play.
  useEffect(() => {
    if (stage !== 'arming' || !id) return;
    return whenSettled(() => setRun((r) => (r?.id === id && r.stage === 'arming' ? { id, stage: 'playing' } : r)));
  }, [stage, id]);

  // Playing: the mark and the limit count from the animation's first frame. The mark makes a
  // reload, a second visit or a press that cut it short skip it for the rest of the session.
  useEffect(() => {
    if (stage !== 'playing' || !id) return;
    let timer = 0;
    const raf = window.requestAnimationFrame(() => {
      markIdentPlayed(id);
      timer = window.setTimeout(() => setRun((r) => (r?.id === id ? { id, stage: 'over' } : r)), IDENT_MAX_MS);
    });
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [stage, id]);

  // The rest of a skipping press outlives the animation by a moment (its click arrives after the
  // layer is gone), so it is held here and dropped only when the frame itself goes.
  const pressTail = useRef<(() => void) | null>(null);
  useEffect(() => () => pressTail.current?.(), []);

  // A press while the layer is up ends it and is spent on that. Under the cover it ends the wait
  // too: the page is what the user is reaching for, and it is hidden until the layer goes.
  useEffect(() => {
    if (!up || !id) return;
    const skip = (e: Event) => {
      pressTail.current?.();
      pressTail.current = swallowPress(e);
      setRun((r) => (r?.id === id ? { id, stage: 'over' } : r));
    };
    window.addEventListener('keydown', skip, true);
    window.addEventListener('pointerdown', skip, true);
    return () => {
      window.removeEventListener('keydown', skip, true);
      window.removeEventListener('pointerdown', skip, true);
    };
  }, [up, id]);

  if (!up || !theme || !Ident) return null;
  const end = () => setRun((r) => (r?.id === theme.id ? { id: theme.id, stage: 'over' } : r));
  return <IdentLayer service={theme.id} brand={theme.brand} Ident={stage === 'playing' ? Ident : null} onDone={end} />;
}
