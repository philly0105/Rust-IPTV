/**
 * The look's entrance animation on demand. It plays in a stage shaped like the window, through the
 * same layer the frame uses (IdentLayer), after the same wait for a settled frame, and under the
 * same 1200 ms limit counted from its first frame. Beside it, how the last play ended: by the look
 * itself at a measured time, or cut off by the limit, which a look should never reach.
 *
 * It does not end on a key press as the frame's does, so the Replay button can be pressed while it
 * plays.
 */

import { Play, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { useReducedMotion } from '@/shell/theme';
import { Button } from '@/ui';

import { IDENT_MAX_MS, IdentLayer, whenSettled } from '../../../frame/IdentHost';
import type { GalleryContext, GallerySection } from '../types';

type Stage = 'idle' | 'arming' | 'playing' | 'ended';

export interface Outcome {
  by: 'look' | 'limit';
  ms: number;
}

/**
 * How a play ended, from one stopwatch: the limit's timer firing, or an onDone that lands past
 * the limit, is a cut-off; anything else the look ended itself. Pure, for tests.
 */
export function entranceOutcome(elapsedMs: number, limitFired: boolean): Outcome {
  const ms = Math.round(elapsedMs);
  return { by: limitFired || ms > IDENT_MAX_MS ? 'limit' : 'look', ms };
}

function windowRatio(): string {
  if (typeof window === 'undefined' || !window.innerHeight) return '16 / 10';
  return `${window.innerWidth} / ${window.innerHeight}`;
}

function EntrancePlayer({ theme, phone }: Pick<GalleryContext, 'theme' | 'phone'>) {
  const reduced = useReducedMotion();
  const [stage, setStage] = useState<Stage>('idle');
  const [take, setTake] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const started = useRef(0);
  // The stage keeps the window's shape, so a look sized in vw or vh looks as it does in the tab.
  const [ratio] = useState(windowRatio);
  const Ident = theme.Ident;

  useEffect(() => {
    if (stage !== 'arming') return;
    return whenSettled(() => setStage('playing'));
  }, [stage, take]);

  useEffect(() => {
    if (stage !== 'playing') return;
    let timer = 0;
    const raf = window.requestAnimationFrame((now) => {
      started.current = now;
      // One clock for the limit and the stopwatch: the limit falls due IDENT_MAX_MS after the
      // first frame's timestamp, not after this callback, which can run later than that.
      const due = Math.max(0, IDENT_MAX_MS - (performance.now() - now));
      timer = window.setTimeout(() => finishRef.current(true), due);
    });
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [stage, take]);

  const play = () => {
    setOutcome(null);
    setTake((n) => n + 1);
    setStage('arming');
  };
  // Whoever ends the play, the outcome comes from the stopwatch: an onDone that lands past the
  // limit was cut off, whatever the timer's order.
  const finish = (limit: boolean) => {
    setOutcome(entranceOutcome(performance.now() - started.current, limit));
    setStage('ended');
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;
  const done = () => {
    if (stage === 'playing') finish(false);
  };

  const note = !Ident
    ? 'This look has no entrance animation, so its tab opens straight onto the page.'
    : reduced
      ? 'Motion is reduced on this device, so the entrance does not play here or in the tab.'
      : null;

  return (
    <div className="flex flex-col gap-3 px-(--page-gutter)" data-gallery-entrance={theme.id}>
      <div
        className="relative w-full overflow-hidden rounded-lg bg-bg ring-1 ring-edge"
        style={{ aspectRatio: ratio, maxHeight: phone ? '70vh' : '34rem', marginInline: 'auto' }}
        data-entrance-stage={stage}
      >
        {(stage === 'arming' || stage === 'playing') && Ident && (
          <IdentLayer key={take} service={theme.id} brand={theme.brand} Ident={stage === 'playing' ? Ident : null} onDone={done} fit="stage" />
        )}
        {(stage === 'idle' || stage === 'ended' || note) && (
          <div className="absolute inset-0 grid place-items-center p-6 text-center">
            <p className="max-w-[28rem] text-body text-fg-muted">
              {note ?? (stage === 'idle' ? 'The entrance plays here when you press Play.' : 'The page shows from here on.')}
            </p>
          </div>
        )}
      </div>
      {!note && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            variant="secondary"
            onClick={play}
            icon={stage === 'idle' ? <Play aria-hidden size={16} /> : <RotateCcw aria-hidden size={16} />}
          >
            {stage === 'idle' ? 'Play' : 'Replay'}
          </Button>
          <p className="text-sm text-fg-muted" aria-live="polite" data-entrance-outcome={outcome?.by}>
            {stage === 'arming'
              ? 'Waiting for the look to settle on screen.'
              : stage === 'playing'
                ? 'Playing.'
                : outcome?.by === 'look'
                  ? `Ended by the look after ${outcome.ms} ms, within the ${IDENT_MAX_MS} ms limit.`
                  : outcome?.by === 'limit'
                    ? `Cut off at the ${IDENT_MAX_MS} ms limit (stopped after ${outcome.ms} ms): the look should end it sooner by calling onDone.`
                    : `Shown once per session when the tab opens, ${IDENT_MAX_MS} ms at most.`}
          </p>
        </div>
      )}
    </div>
  );
}

export const section: GallerySection = {
  id: 'chrome-entrance',
  title: 'Entrance animation',
  order: 18,
  render: ({ theme, phone }) => <EntrancePlayer key={theme.id} theme={theme} phone={phone} />,
};
