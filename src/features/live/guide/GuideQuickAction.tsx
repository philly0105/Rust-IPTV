/**
 * The one press for the programme under the pointer: watch what is on, watch again what is over,
 * record what is to come. One button for the whole grid, put at the end of the cell the pointer is on
 * (the page says where), so a sweep across the grid renders this and not the rows.
 *
 * For the pointer alone: the same things are at the top of the page once the programme is chosen.
 */

import { Bell, CircleDot, Play } from 'lucide-react';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';

import type { Channel, EpgProgram } from '@/api/types';
import { markFor, useProgramActionsShared } from '@/features/recording';
import { cn } from '@/ui';

import { displayChannelName } from '../lib/channelName';
import { useDisplayPrefs } from '../hooks/useDisplayPrefs';
import { programWhen } from '../lib/epgTime';
import { inlineStart } from '../lib/rtl';
import { subjectKey } from './subject';

export interface QuickTarget {
  channel: Channel;
  program: EpgProgram;
  cell: HTMLElement;
  /** An ended programme that can be watched again. */
  archive: boolean;
  /** px from the canvas's top to the row, and from its inline start to where the cell is cut or ends. */
  top: number;
  end: number;
}

export interface QuickActionHandle {
  show(target: QuickTarget): void;
  /** `now`: the grid moves under it; else it waits for the pointer to come to it. */
  hide(now?: boolean): void;
  /** A press on a cell is under way: one coming up under the pointer would take its release, and so its click. */
  hold(on: boolean): void;
}

/** The way from the cell to the button crosses nothing, but a pointer can leave the cell's row on it. */
const LEAVE_MS = 90;

export function GuideQuickAction({
  ref,
  height,
  now,
  rtl,
  chosen,
  onWatch,
  onCatchup,
}: {
  ref: Ref<QuickActionHandle>;
  /** A row's height, px. */
  height: number;
  now: number;
  rtl: boolean;
  /** The programme the page's top is about (`subjectKey`): on its pale cell the button is dark. */
  chosen: string | null;
  onWatch(channel: Channel): void;
  onCatchup(channel: Channel, program: EpgProgram): void;
}) {
  const [target, setTarget] = useState<QuickTarget | null>(null);
  const [held, setHeld] = useState(false);
  const timer = useRef(0);
  const { index, canRecord, remindersOn, actions, t } = useProgramActionsShared();
  const { stripCountryPrefix } = useDisplayPrefs();
  useImperativeHandle(ref, () => ({
    show(next) {
      window.clearTimeout(timer.current);
      setTarget((was) => (was?.cell === next.cell && was.end === next.end ? was : next));
    },
    hide(at) {
      window.clearTimeout(timer.current);
      if (at) setTarget(null);
      else timer.current = window.setTimeout(() => setTarget(null), LEAVE_MS);
    },
    hold: setHeld,
  }), []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // The cell under the button stays lit while the pointer is on the button.
  const cell = target?.cell;
  useEffect(() => () => cell?.removeAttribute('data-over'), [cell]);
  if (!target) return null;
  const { channel, program } = target;
  const when = programWhen(program, now);
  const marks = markFor(index, channel.ref, program);
  const watch = when === 'now' || (when === 'past' && target.archive);
  const record = when === 'future' && canRecord === true && !marks.recording;
  const remind = when === 'future' && canRecord === false && remindersOn && !marks.reminder;
  if (!watch && !record && !remind) return null;
  const press = () => {
    setTarget(null);
    const what = { ref: channel.ref, channelName: displayChannelName(channel.name, stripCountryPrefix), program };
    if (when === 'now') onWatch(channel);
    else if (watch) onCatchup(channel, program);
    else if (record) void actions.record(what);
    else void actions.toggleReminder(what, undefined);
  };
  return (
    <div className="pointer-events-none absolute z-[3] flex items-center" style={{ ...inlineStart(target.end, rtl), top: target.top, height }}>
      <button
        type="button"
        aria-hidden
        tabIndex={-1}
        data-testid="guide-quick-action"
        onMouseEnter={() => {
          window.clearTimeout(timer.current);
          target.cell.dataset.over = '';
        }}
        onMouseLeave={() => {
          delete target.cell.dataset.over;
          timer.current = window.setTimeout(() => setTarget(null), LEAVE_MS);
        }}
        onClick={press}
        className={cn(
          'absolute end-2.5 inline-flex h-9.5 items-center gap-2 rounded-control ps-3.25 pe-3.75 text-body-sm font-semibold whitespace-nowrap',
          'motion-safe:animate-fade-in motion-safe:transition-[scale] motion-safe:active:scale-[0.955]',
          chosen === subjectKey(target) ? 'bg-ink text-pale' : 'on-white shadow-2 hover:halo',
          !held && 'pointer-events-auto',
        )}
      >
        {watch ? <Play aria-hidden size={14} className="fill-current" /> : record ? <CircleDot aria-hidden size={16} className="text-live-dot" /> : <Bell aria-hidden size={16} />}
        {watch ? t('watch') : record ? t('record') : t('remindMe')}
      </button>
    </div>
  );
}
