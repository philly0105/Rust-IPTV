/** The cards' columns, and their place while the day loads: the page's own shape, so nothing jumps when games land. */

import { Skeleton, cn } from '../deps';

/** As many cards of at least 18.75rem as the page's width holds. */
export const CARD_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,18.75rem),1fr))] gap-x-4.5 gap-y-7';

export function SportsSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="flex flex-col gap-3" data-testid="sports-loading">
      <span className="flex min-h-11 items-center">
        <Skeleton className="h-6 w-40" />
      </span>
      <div className={cn(CARD_GRID)}>
        {[0, 1, 2, 3, 4, 5].map((card) => (
          <div key={card}>
            <Skeleton className="aspect-[16/7.6] rounded-lg" />
            <Skeleton className="mt-4 h-4 w-3/5" />
            <Skeleton className="mt-2.5 h-3.5 w-2/5" />
          </div>
        ))}
      </div>
    </div>
  );
}
