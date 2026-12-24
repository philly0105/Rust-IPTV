import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { categoriesArgs } from '@/api/bootPrefetch';
import { invalidate, rpcKey } from '@/api/query';
import { rpc } from '@/api/transport';
import type { Category, ContentType } from '@/api/types';
import { errorDescription, useToast } from '@/ui';

/** Switches pressed one after another go out together, this long after the last one. */
const SEND_AFTER_MS = 350;

export interface GroupVisibility {
  /** As the switches stand, sent or not. */
  isHidden(group: Category): boolean;
  /** A switch: it turns at once, and the page follows when the answer is in. */
  show(group: Category, show: boolean): void;
  /** Hides a group from its menu, with an Undo; resolves true once it is hidden. */
  hide(group: Category): Promise<boolean>;
}

/** Which of a source's groups are shown. What is hidden is read from the cache as a change goes out, so two changes never undo each other. */
export function useGroupVisibility(sourceId: string, contentType: ContentType): GroupVisibility {
  const { t } = useTranslation('live');
  const { toast } = useToast();
  const client = useQueryClient();
  const [pressed, setPressed] = useState<ReadonlyMap<string, boolean>>(() => new Map());

  const send = useCallback(
    async (changes: ReadonlyMap<string, boolean>): Promise<boolean> => {
      const all = client.getQueryData<Category[]>(rpcKey('catalog.categories', categoriesArgs(sourceId, contentType))) ?? [];
      const hidden = new Set(all.filter((g) => g.hidden).map((g) => g.id));
      for (const [id, show] of changes) {
        if (show) hidden.delete(id);
        else hidden.add(id);
      }
      try {
        await rpc('catalog.setCategoriesHidden', { sourceId, contentType, hiddenIds: [...hidden] });
        await invalidate('catalog.');
        return true;
      } catch (err) {
        toast({ title: t('groupsSaveFailed'), description: errorDescription(err), variant: 'error' });
        return false;
      }
    },
    [client, sourceId, contentType, t, toast],
  );

  // ---- the switches
  const waiting = useRef(new Map<string, boolean>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** One write at a time: the next one starts from what the last one left. */
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    if (waiting.current.size === 0) return;
    const changes = waiting.current;
    waiting.current = new Map();
    line.current = line.current.then(() => send(changes)).then(() =>
      setPressed((all) => {
        const next = new Map(all);
        // One pressed again meanwhile is still on its way.
        for (const [id, show] of changes) if (!waiting.current.has(id) && next.get(id) === show) next.delete(id);
        return next;
      }),
    );
  }, [send]);
  // Left with a change waiting (another source, another page): it goes out now.
  useEffect(() => () => flush(), [flush]);
  const show = useCallback(
    (group: Category, on: boolean) => {
      waiting.current.set(group.id, on);
      setPressed((all) => new Map(all).set(group.id, on));
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, SEND_AFTER_MS);
    },
    [flush],
  );

  const hide = useCallback(
    async (group: Category) => {
      if (!(await send(new Map([[group.id, false]])))) return false;
      toast({
        title: t('groupHidden', { group: group.name }),
        variant: 'success',
        action: { label: t('undoSwitch'), onClick: () => void send(new Map([[group.id, true]])) },
      });
      return true;
    },
    [send, t, toast],
  );
  const isHidden = useCallback((group: Category) => !(pressed.get(group.id) ?? !group.hidden), [pressed]);
  return { isHidden, show, hide };
}
