/**
 * The page area while a look loads for the first time: a bar, a banner and two rows of cards in
 * dim greys on black. Its colours are fixed, not the look's tokens: the look's CSS is what is
 * still on its way, and the app's own navy would flash between two black screens.
 */

import { cn } from '@/ui';

function Block({ className }: { className: string }) {
  return <div className={cn('rounded-md bg-[#161616] motion-safe:animate-pulse', className)} />;
}

export function FrameSkeleton({ label, phone }: { label: string; phone: boolean }) {
  return (
    <div role="status" aria-label={label} aria-busy="true" data-streaming-skeleton="" className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#000000]">
      <div aria-hidden className="flex h-[calc(60rem/15)] shrink-0 items-center gap-6 px-(--page-gutter)">
        <Block className="h-5 w-24" />
        {!phone && (
          <>
            <Block className="h-3.5 w-14" />
            <Block className="h-3.5 w-14" />
            <Block className="h-3.5 w-14" />
          </>
        )}
        <div className="flex-1" />
        <Block className="h-8 w-8 rounded-full" />
      </div>
      <div aria-hidden className="flex min-h-0 flex-1 flex-col gap-8 px-(--page-gutter) pb-6">
        <Block className="aspect-[16/9] max-h-[52vh] w-full rounded-lg sm:aspect-[21/9]" />
        {[0, 1].map((row) => (
          <div key={row} className="flex flex-col gap-3">
            <Block className="h-4 w-44" />
            <div className="flex gap-2 overflow-hidden">
              {Array.from({ length: 8 }, (_, i) => (
                <Block key={i} className="aspect-[2/3] w-[calc(130rem/15)] shrink-0" />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
