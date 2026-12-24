import { useEffect, useRef, type ComponentPropsWithRef } from 'react';

import { cn, scrollerOf } from '@/ui';

/**
 * A page's row of tools: its groups or genres as chips, its filters, its search field. It stays under
 * the bar while the page scrolls, on the page's own colour once it does, so what passes under it does
 * not show through. On a phone it scrolls away and may take two lines.
 *
 * What the page scrolls to keeps clear of it (the scroller's scroll padding).
 */
export function Tools({ className, children, ...rest }: ComponentPropsWithRef<'div'>) {
  const box = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = box.current;
    const edge = mark.current;
    const page = el && scrollerOf(el);
    if (!el || !edge || !page || typeof IntersectionObserver === 'undefined') return;
    let io: IntersectionObserver | undefined;
    const fit = () => {
      if (getComputedStyle(el).position !== 'sticky') {
        page.style.scrollPaddingTop = '';
        return;
      }
      const top = parseFloat(getComputedStyle(el).top) || 0;
      page.style.scrollPaddingTop = `${Math.round(top + el.offsetHeight + 12)}px`;
      io?.disconnect();
      // The mark stands where the row does until the row holds back and the mark goes on.
      io = new IntersectionObserver(([entry]) => el.toggleAttribute('data-stuck', !!entry && !entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0) + 1), {
        root: page,
        rootMargin: `-${Math.round(top)}px 0px 0px 0px`,
      });
      io.observe(edge);
    };
    const ro = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(fit);
    ro?.observe(el);
    fit();
    return () => {
      ro?.disconnect();
      io?.disconnect();
      page.style.scrollPaddingTop = '';
    };
  }, []);
  return (
    <>
      <span ref={mark} aria-hidden className="block h-px -mb-px shrink-0" />
      <div
        ref={box}
        data-page-tools=""
        className={cn(
          'group/tools top-[calc(var(--top-bar)-0.375rem)] z-4 flex shrink-0 items-center gap-2.5 px-(--page-gutter) py-1.5 sm:sticky max-sm:flex-wrap',
          className,
        )}
        {...rest}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 -top-(--top-bar) -bottom-3 -z-1 bg-bg opacity-0 room-wash mask-[linear-gradient(#000_90%,transparent)] group-data-stuck/tools:opacity-100 max-sm:hidden"
        />
        {children}
      </div>
    </>
  );
}
