import { cn, Skeleton } from '@/ui';

import { WATCH_LINKS } from './navigation';
import { SHELL_BOTTOM_INSET, TAB_BAR_HEIGHT } from './TabBar';

/** One place's word in the bar: a pill of its own padding around a line of text. */
const WORDS = ['w-10', 'w-8', 'w-11', 'w-13', 'w-12', 'w-18', 'w-14', 'w-14'];

/**
 * Text-free stand-in for the shell (SH-boot-skeletons): the router's first frame while a deep
 * link's page chunks load (routes.tsx AppLoading), and the shell's own while a fresh profile
 * waits for the server's language (no English first frame). One geometry for both, laid out like
 * the real bar, page and phone tab bar, so nothing jumps as the shell replaces it.
 */
export function ShellSkeleton({
  phone = false,
  homeBody = true,
  testId = 'shell-skeleton',
}: {
  phone?: boolean;
  /**
   * Home's shape (a large title over a picture, its buttons, a shelf). Off, one faint line where
   * every page starts: a cold link to Live TV or the guide drew Home's blocks and then jumped.
   */
  homeBody?: boolean;
  testId?: string;
}) {
  // Every place the bar always has: Home's six, Library and Search (Multi-view and Streaming are not among them).
  const places = WATCH_LINKS.filter((l) => !l.streaming && l.to !== '/multiview').length + 1;
  return (
    <div className="relative flex h-dvh min-h-0 w-full flex-col overflow-hidden text-fg" data-testid={testId} aria-busy="true">
      <div aria-hidden className="absolute inset-x-0 top-0 grid h-(--bar-height) grid-cols-[1fr_auto_1fr] items-center gap-4 px-(--page-gutter) pt-[env(safe-area-inset-top,0px)]">
        <div className="flex items-center gap-2.5 justify-self-start">
          <Skeleton className="size-7 rounded-md" />
          {!phone && <Skeleton className="h-4 w-22 max-lg:hidden" />}
        </div>
        {!phone && (
          <>
            <div className="flex h-13 items-center rounded-control px-1.25 pill-dark">
              {Array.from({ length: places }, (_, i) => (
                <span key={i} className="flex px-4.25 max-xl:px-3">
                  <Skeleton className={cn('h-3.5', WORDS[i % WORDS.length])} />
                </span>
              ))}
            </div>
            <Skeleton className="size-11 justify-self-end rounded-control xl:w-48" />
          </>
        )}
      </div>
      <div aria-hidden className="flex min-h-0 flex-1 flex-col overflow-hidden px-(--page-gutter) pt-(--top-bar)">
        {homeBody ? (
          <>
            <div className="flex flex-1 flex-col justify-end gap-5 pb-10 sm:max-w-[34rem]">
              <Skeleton className="h-14 w-full rounded-lg" />
              <Skeleton className="h-14 w-3/5 rounded-lg" />
              <Skeleton className="h-4 w-4/5" />
              <div className="flex gap-3">
                <Skeleton className="h-13 w-36 rounded-control" />
                <Skeleton className="h-13 w-32 rounded-control" />
              </div>
            </div>
            <div className="flex shrink-0 gap-4.5 overflow-hidden pb-14">
              {Array.from({ length: 7 }, (_, i) => (
                <Skeleton key={i} className="aspect-video w-73 shrink-0 rounded-xl" />
              ))}
            </div>
          </>
        ) : (
          <Skeleton className="mt-6 h-9 w-56 opacity-60" />
        )}
      </div>
      {phone && (
        <div aria-hidden className="grid shrink-0 grid-cols-5 items-center border-t border-divider bg-deep pb-[env(safe-area-inset-bottom,0px)]" style={{ height: SHELL_BOTTOM_INSET }}>
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex flex-col items-center gap-1.5" style={{ height: TAB_BAR_HEIGHT }}>
              <Skeleton className="mt-2.5 size-[calc(22rem/15)] rounded-sm" />
              <Skeleton className="h-2.5 w-10" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
