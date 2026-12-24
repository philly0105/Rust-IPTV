/*
 * Apple TV+ row headings are the link: the row's name with a chevron straight after it, rather
 * than a separate "See all" at the far end of the line. The heading's text stays the row's name
 * alone, because the row and its list take their names from it. The See all words describe the
 * link from a hidden element outside the heading, so the link still says where it goes.
 */

import { ChevronRight } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router';

import type { RowHeaderProps } from '../../kit/content/types';

export function AppleRowHeader({ id, title, count, seeAll, level = 2 }: RowHeaderProps): ReactElement {
  const Heading = level === 3 ? 'h3' : 'h2';
  const describedBy = seeAll?.label ? `${id}-see-all` : undefined;
  const inner: ReactNode = (
    <>
      <span data-atv="row-name">{title}</span>
      <ChevronRight aria-hidden size={20} strokeWidth={2.6} data-atv="row-chevron" className="rtl:rotate-180" />
    </>
  );
  return (
    <div data-svc="row-header" data-atv-linked={seeAll ? '' : undefined}>
      <Heading id={id} data-svc="row-title" dir="auto">
        {seeAll?.href ? (
          <Link to={seeAll.href} onClick={seeAll.onClick} aria-describedby={describedBy} data-svc="row-see-all" data-atv="row-link">
            {inner}
          </Link>
        ) : seeAll ? (
          <button type="button" onClick={seeAll.onClick} aria-describedby={describedBy} data-svc="row-see-all" data-atv="row-link">
            {inner}
          </button>
        ) : (
          title
        )}
      </Heading>
      {describedBy && (
        <span id={describedBy} hidden>
          {seeAll?.label}
        </span>
      )}
      {count && <span data-svc="row-count">{count}</span>}
    </div>
  );
}
