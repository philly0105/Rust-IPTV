import { useEffect, useRef, type ComponentPropsWithRef } from 'react';

import { cn, scrollerOf, useMergedRef } from '@/ui';

export interface ToolsProps extends ComponentPropsWithRef<'div'> {
  /** Stays on a phone too, for the one field a page is about (Search). */
  pinned?: boolean;
}

/**
 * Tells the bar whether a row is held under it (TopBar's Backing). On <html> rather than read with
 * `:root:has(…)`, which restyles the whole document whenever an element is added anywhere. Asked of the
 * document, not of one row: a page can leave after the next one's row is already held.
 */
function tellBar(): void {
  document.documentElement.toggleAttribute('data-tools-stuck', document.querySelector('[data-page-tools][data-stuck]') !== null);
}

/**
 * A page's row of tools: its groups or genres as chips, its filters, its search field. It stays under
 * the bar while the page scrolls, on the page's own colour once it does, so what passes under it does
 * not show through. On a phone it scrolls away and may take two lines.
 *
 * What the page scrolls to keeps clear of it (the scroller's scroll padding).
 */
export function Tools({ pinned = false, className, children, ref, ...rest }: ToolsProps) {
  const box = useRef<HTMLDivElement>(null);
  const merged = useMergedRef(ref, box);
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
      // A sticky offset counts from inside the scroller's padding, which keeps clear of the bar.
      const top = (parseFloat(getComputedStyle(page).paddingTop) || 0) + (parseFloat(getComputedStyle(el).top) || 0);
      const kept = el.offsetHeight + 12;
      page.style.scrollPaddingTop = `${Math.round(top + kept)}px`;
      el.style.setProperty('--tools-kept', `${kept}px`);
      io?.disconnect();
      // The mark stands where the row does until the row holds back and the mark goes on.
      io = new IntersectionObserver(
        ([entry]) => {
          el.toggleAttribute('data-stuck', !!entry && !entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0) + 1);
          tellBar();
        },
        { root: page, rootMargin: `-${Math.round(top)}px 0px 0px 0px` },
      );
      io.observe(edge);
    };
    const ro = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(fit);
    ro?.observe(el);
    fit();
    return () => {
      ro?.disconnect();
      io?.disconnect();
      page.style.scrollPaddingTop = '';
      tellBar();
    };
  }, []);
  return (
    <>
      <span ref={mark} aria-hidden className="block h-px -mb-px shrink-0" />
      <div
        ref={merged}
        data-page-tools=""
        className={cn(
          'group/tools -top-1.5 z-4 flex shrink-0 items-center gap-2.5 px-(--page-gutter) py-1.5',
          pinned ? 'sticky' : 'sm:sticky max-sm:flex-wrap',
          // Its own controls stand in what is kept clear: focus on one would scroll the page up to bring it out.
          'data-stuck:[&_:is(a,button,input)]:[scroll-margin-block:calc(var(--tools-kept)*-1)_var(--tools-kept)]',
          className,
        )}
        {...rest}
      >
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-x-0 -top-(--top-bar) -bottom-3 -z-1 bg-bg opacity-0 room-wash mask-[linear-gradient(#000_90%,transparent)] group-data-stuck/tools:opacity-100',
            !pinned && 'max-sm:hidden',
          )}
        />
        {children}
      </div>
    </>
  );
}
