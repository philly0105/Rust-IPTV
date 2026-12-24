import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

import { motionOff } from '@/ui/motion';

import { useMultiviewStore } from './store';

const MOVE_MS = 280;
const MOVE_ID = 'wall-move';

const tilesIn = (wall: HTMLElement | null) => [...(wall?.querySelectorAll<HTMLElement>('[data-tile-key]') ?? [])];

/**
 * When tiles trade places or the layout changes, each picture glides from where it was to where it is
 * now, so it is plain which one went where. Only transforms: the streams and the layout know nothing of it.
 */
export function useTileMoves(wall: RefObject<HTMLElement | null>): void {
  const tiles = useMultiviewStore((s) => s.tiles);
  const layout = useMultiviewStore((s) => s.layout);
  const from = useRef<Map<string, DOMRect> | null>(null);

  // The store tells its listeners before React draws the change: the last look at the old places.
  useEffect(
    () =>
      useMultiviewStore.subscribe((s, prev) => {
        if (s.tiles === prev.tiles && s.layout === prev.layout) return;
        from.current ??= new Map(tilesIn(wall.current).map((el) => [el.dataset['tileKey']!, el.getBoundingClientRect()]));
      }),
    [wall],
  );

  useLayoutEffect(() => {
    const was = from.current;
    from.current = null;
    if (!was || motionOff()) return;
    for (const el of tilesIn(wall.current)) {
      const a = was.get(el.dataset['tileKey']!);
      if (!a?.width || typeof el.animate !== 'function') continue;
      // One still on its way starts over from where it was seen last (`a`), not from its old start.
      for (const running of el.getAnimations()) if (running.id === MOVE_ID) running.cancel();
      const b = el.getBoundingClientRect();
      if (!b.width || (Math.abs(a.left - b.left) < 2 && Math.abs(a.top - b.top) < 2 && Math.abs(a.width - b.width) < 2)) continue;
      const start = `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width})`;
      el.animate([{ transform: start, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], {
        id: MOVE_ID,
        duration: MOVE_MS,
        easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      });
    }
  }, [tiles, layout, wall]);
}
