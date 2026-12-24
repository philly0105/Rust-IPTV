import { useLayoutEffect, useRef, type ComponentPropsWithoutRef, type KeyboardEvent, type ReactNode } from 'react';

import { cn, scrollerOf } from '@/ui';

import { skipToContent } from './arrowFlow';
import { PHONE_QUERY } from './navigation';
import { HeadField } from './PageHead';
import { useShellHeader, type HeaderSearch } from './store';
import { Tools } from './Tools';
import { useMediaQuery } from './useMediaQuery';

/** Below it the search field folds to a magnifier, so that the row stays one line. */
const NARROW_QUERY = '(max-width: 1023px)';

/** Enter and Down in the search field go on to what it found. */
const TO_RESULTS = {
  onSubmit: skipToContent,
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'ArrowDown') return;
    e.preventDefault();
    skipToContent();
  },
};

export interface LibraryPageProps extends Omit<ComponentPropsWithoutRef<'div'>, 'title'> {
  /** The page's name: its one heading, the window's title, and the bar's on a phone. */
  title: string;
  /** What the window is called, when that is not `title`: the list that is open. */
  windowTitle?: string | undefined;
  /** What narrows the page, at the start of its row of tools: chips with their counts. */
  tools?: ReactNode;
  /** The page's search, in the row; on a phone in the bar, where it is a magnifier until it is used. */
  search?: HeaderSearch | undefined;
  /** The order, the view and the page's own buttons, at the end of the row. */
  end?: ReactNode;
  /** Under the row, from edge to edge of the window: a row of cards. */
  shelf?: ReactNode;
  /** What the page lists (its filter, order and search in one word). When that changes, the page shows its beginning. */
  lists?: string;
}

/**
 * One of Library's pages, under the head that says so and has their tabs (PageHead.tsx): one row of
 * tools, which holds under the bar while the page scrolls, then what the page is about.
 */
export function LibraryPage({ title, windowTitle, tools, search, end, shelf, lists, className, children, ...rest }: LibraryPageProps) {
  const root = useRef<HTMLDivElement>(null);
  const listed = useRef(lists);
  useLayoutEffect(() => {
    if (listed.current === lists) return;
    listed.current = lists;
    const page = root.current && scrollerOf(root.current);
    if (page && page.scrollTop > 0) page.scrollTop = 0;
  }, [lists]);
  const phone = useMediaQuery(PHONE_QUERY);
  const narrow = useMediaQuery(NARROW_QUERY);
  const find = search && { ...TO_RESULTS, ...search };
  useShellHeader({ title, ...(windowTitle ? { documentTitle: windowTitle } : {}), ...(phone && find ? { search: find } : {}) }, [title, windowTitle, phone, search?.value, search?.onChange, search?.placeholder]);
  const field = !phone && find && (
    <HeadField search={find} phone={narrow} className={cn(narrow && 'focus-within:min-w-56 has-[input:not(:placeholder-shown)]:min-w-56')} />
  );
  return (
    <div ref={root} className="flex min-w-0 flex-1 flex-col pb-14" {...rest}>
      <h1 className="sr-only">{title}</h1>
      {(tools || field || end) && (
        // One line on a phone too: the chips scroll sideways.
        <Tools className="max-sm:flex-nowrap">
          {tools}
          {(field || end) && (
            <div className="ms-auto flex shrink-0 grow items-center justify-end gap-2.5 max-sm:grow-0 max-sm:gap-2">
              {field}
              {end}
            </div>
          )}
        </Tools>
      )}
      {shelf && <div className="pt-2">{shelf}</div>}
      <div className={cn('flex min-w-0 flex-1 flex-col px-(--page-gutter) pt-3', className)}>{children}</div>
    </div>
  );
}
