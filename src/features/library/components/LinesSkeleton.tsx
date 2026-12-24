import { Skeleton } from '@/ui';
import { cn } from '@/ui/cn';
import { ROW_PICTURE } from '@/ui/rows';
import { useRowHeight } from '@/ui/scale';

import { LINE_HEIGHT, LINE_POSTER, LINE_SPACING } from './SavedLine';

const WIDTHS = ['w-2/5', 'w-1/3', 'w-1/4'];

/** Lines in the shape of the ones to come (SavedLine). `wide`: with a still at the start, not a poster; `placed`: with a place in front. */
export function LinesSkeleton({ rows = 7, wide, placed, label, className, testId }: { rows?: number; wide?: boolean; placed?: boolean; label: string; className?: string; testId?: string }) {
  const height = useRowHeight(LINE_HEIGHT, LINE_SPACING);
  return (
    <div role="status" aria-busy="true" className={cn('flex flex-col', className)} data-testid={testId}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden className="flex items-center gap-4 p-2" style={{ height }}>
          {placed && <span className="w-7 shrink-0" />}
          <span className={cn(wide ? ROW_PICTURE : LINE_POSTER, 'skeleton-surface motion-safe:animate-shimmer')} />
          <span className="flex min-w-0 flex-1 flex-col gap-2.5">
            <Skeleton className={cn('h-3.5', WIDTHS[i % 3])} />
            <Skeleton className="h-3 w-1/3 opacity-70" />
          </span>
        </div>
      ))}
    </div>
  );
}
