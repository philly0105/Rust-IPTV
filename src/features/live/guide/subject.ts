/** What the top of the guide is about, and when it changes. */

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { itemKey, type Channel, type EpgProgram } from '@/api/types';

import { fetchProgramDescription } from './programDescription';

/** A channel, and a programme on it unless its guide has none. */
export interface GuideSubject {
  channel: Channel;
  program?: EpgProgram | undefined;
}

export const subjectKey = (s: GuideSubject): string => `${itemKey(s.channel.ref)}|${s.program?.start ?? ''}`;

/** The top waits this long for the new description, so its words change once and not twice. */
export const SETTLE_MS = 160;
/** Changes closer together than this are an arrow key held down: the top waits for the one it rests on. */
export const REPEAT_MS = 140;

/**
 * `subject`, a moment later: once its description is in (a read of the app's own guide), so the title,
 * the words under it and the picture change together. The first one shows at once.
 */
export function useSettledSubject(subject: GuideSubject | null, offsetMs: number): GuideSubject | null {
  const client = useQueryClient();
  const key = subject ? subjectKey(subject) : null;
  const [settled, setSettled] = useState(key);
  // Nothing to change from, or nothing to change to.
  if (settled !== key && (settled === null || key === null)) setSettled(key);
  const latest = useRef(subject);
  const shown = useRef(subject);
  latest.current = subject;
  if (key === settled || settled === null || key === null) shown.current = subject;
  const changedAt = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    const next = latest.current;
    const at = performance.now();
    const repeat = at - changedAt.current < REPEAT_MS;
    changedAt.current = at;
    if (!next || key === settled) return;
    let live = true;
    let timer = 0;
    const finish = () => {
      window.clearTimeout(timer);
      if (live) setSettled(key);
    };
    const ask = () => {
      timer = window.setTimeout(finish, SETTLE_MS);
      if (next.program) void fetchProgramDescription(client, next.channel.ref, next.program, offsetMs).then(finish);
      else finish();
    };
    if (repeat) timer = window.setTimeout(ask, REPEAT_MS);
    else ask();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return shown.current;
}
