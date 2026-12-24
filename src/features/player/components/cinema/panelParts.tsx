import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useInRouterContext, useNavigate } from 'react-router';

import type { ItemRef } from '@/api/types';
import { Button } from '@/ui/Button';
import { useHiddenEdges } from '@/ui/ChipRow';
import { ShelfArrows, stepShelf } from '@/ui/Shelf';

import { cn } from '../../cn';
import { leaveFullWindow } from '../../windowHistory';

/* What the panels' bodies are made of (PanelSheet draws the frame around them). */

/** The end of the panel's heading row, for what steps through its body or searches it. */
export const HeadSlot = createContext<HTMLElement | null>(null);

export function InHead({ children }: { children: ReactNode }) {
  const slot = useContext(HeadSlot);
  return slot ? createPortal(children, slot) : null;
}

/**
 * One row of cards that scrolls sideways, stepped by the arrows in the heading row or a mouse's
 * wheel. `opensOn` names the list: a new one starts with its `data-panel-at` card at the margin,
 * what came before it a step back.
 */
export function PanelShelf({ label, opensOn, posters = false, children, ...rest }: { label: string; opensOn: string; posters?: boolean; children: ReactNode; 'data-testid'?: string }) {
  const [track, setTrack] = useState<HTMLDivElement | null>(null);
  const edges = useHiddenEdges(track);
  const rtl = track ? getComputedStyle(track).direction === 'rtl' : false;
  useLayoutEffect(() => {
    track?.querySelector('[data-panel-at]')?.scrollIntoView?.({ inline: 'start', block: 'nearest', behavior: 'instant' });
  }, [track, opensOn]);
  useEffect(() => {
    if (!track) return;
    // Nothing else here moves with the wheel, and a mouse's turns one way only.
    const onWheel = (e: WheelEvent): void => {
      if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      track.scrollLeft += rtl ? -e.deltaY : e.deltaY;
    };
    track.addEventListener('wheel', onWheel, { passive: false });
    return () => track.removeEventListener('wheel', onWheel);
  }, [track, rtl]);
  return (
    <>
      <InHead>
        <ShelfArrows back={rtl ? edges.right : edges.left} next={rtl ? edges.left : edges.right} onStep={(dir) => track && stepShelf(track, dir)} mouseOnly />
      </InHead>
      <div
        ref={setTrack}
        role="list"
        aria-label={label}
        className={cn(
          'cine-shelf flex min-h-0 flex-1 gap-4 overflow-x-auto overflow-y-hidden px-(--cine-side) pt-1.5 pb-4 scrollbar-none [scroll-padding-inline:var(--cine-side)]',
          posters && 'cine-shelf-posters',
        )}
        {...rest}
      >
        {children}
      </div>
    </>
  );
}

/** Why a panel is empty, in one line at its top. */
export function PanelNote({ children }: { children: ReactNode }) {
  return <div className="flex flex-col items-start gap-3 px-(--cine-side) py-4 text-ui text-fg-muted">{children}</div>;
}

/** A card's place while its list is read. */
export function PanelGhosts({ count = 6, className }: { count?: number; className: string }) {
  return (
    <div aria-hidden className="flex min-h-0 flex-1 gap-4 overflow-hidden px-(--cine-side) pt-1.5 pb-4">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={`shrink-0 rounded-lg bg-white/8 motion-safe:animate-pulse ${className}`} />
      ))}
    </div>
  );
}

/** A channel's place in the TV guide. */
export function guidePath(ref: ItemRef): string {
  return `/epg?${new URLSearchParams({ source: ref.sourceId, focus: ref.itemId }).toString()}`;
}

/** Opens a page of the app: the full window gives way to it, and what plays goes on in the strip. */
export function useOpenPage(): (path: string) => void {
  const navigate = useNavigate();
  return (path) => void leaveFullWindow().then(() => navigate(path));
}

function PageButton({ to, icon, children }: PageLinkProps) {
  const open = useOpenPage();
  return (
    <Button size="sm" icon={icon} onClick={() => open(to)} className="shrink-0">
      {children}
    </Button>
  );
}

interface PageLinkProps {
  to: string;
  icon?: ReactNode;
  children: ReactNode;
}

/** The way from a panel to a page; nothing where there are no pages (a player drawn outside the router). */
export function PageLink(props: PageLinkProps) {
  return useInRouterContext() ? <PageButton {...props} /> : null;
}
