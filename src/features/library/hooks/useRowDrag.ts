import { useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';

const MIME = 'application/x-tsrust-row';

/** Which side of a line the held one would land on. */
export type DropSide = 'before' | 'after';

/** The mouse's part of moving a line. One object serves every line and stays the same across renders. */
export interface DragHandlers {
  onStart(key: string, title: string, e: DragEvent<HTMLElement>): void;
  onEnd(): void;
  onOver(key: string, e: DragEvent<HTMLElement>): void;
  onDrop(key: string, e: DragEvent<HTMLElement>): void;
}

export interface RowDrag {
  handlers: DragHandlers;
  /** The line that is held. */
  held: string | null;
  /** The line under the pointer that the held one would land beside. */
  over: { key: string; side: DropSide } | null;
}

/** Lines of a list moved with the mouse. `land` is called with the held line and where it was let go; `may` says which lines take it. */
export function useRowDrag({ land, may }: { land: (held: string, target: string, side: DropSide) => void; may?: (held: string, target: string) => boolean }): RowDrag {
  const [drag, setDrag] = useState<Pick<RowDrag, 'held' | 'over'>>({ held: null, over: null });
  const latest = useRef({ drag, land, may });
  useLayoutEffect(() => {
    latest.current = { drag, land, may };
  });
  const handlers = useMemo<DragHandlers>(() => {
    const letGo = () => setDrag({ held: null, over: null });
    const takes = (target: string) => {
      const { drag: now, may: allowed } = latest.current;
      return now.held !== null && (!allowed || allowed(now.held, target)) ? now.held : null;
    };
    return {
      onStart: (key, title, e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData(MIME, key);
        e.dataTransfer.setData('text/plain', title);
        setDrag({ held: key, over: null });
      },
      onEnd: letGo,
      onOver: (key, e) => {
        if (takes(key) === null) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const box = e.currentTarget.getBoundingClientRect();
        const side = e.clientY < box.top + box.height / 2 ? 'before' : 'after';
        setDrag((was) => (was.over?.key === key && was.over.side === side ? was : { ...was, over: { key, side } }));
      },
      onDrop: (key, e) => {
        e.preventDefault();
        const held = takes(key);
        const over = latest.current.drag.over;
        letGo();
        if (held !== null && held !== key && over) latest.current.land(held, key, over.side);
      },
    };
  }, []);
  return { ...drag, handlers };
}

/** The place a line gets when it is let go on one `side` of the line at `target`. */
export function landingIndex(from: number, target: number, side: DropSide): number {
  const to = target + (side === 'after' ? 1 : 0);
  return from < to ? to - 1 : to;
}
