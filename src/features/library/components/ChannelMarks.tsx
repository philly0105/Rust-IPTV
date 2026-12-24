import type { LucideIcon } from 'lucide-react';

import { ChannelName } from '@/features/live/components/ChannelLogo';
import { cn } from '@/ui/cn';

/** A sign beside a channel's name: a favorite, catch-up, a lock. */
export interface ChannelMark {
  icon: LucideIcon;
  /** What it means, for the channel's accessible name and the sign's tooltip. */
  label: string;
  filled?: boolean;
  testId: string;
}

/** A channel's name with its signs after it. A sign with no room beside the name wraps out of the line's height. */
export function MarkedName({ name, strip, marks = [] }: { name: string; strip: boolean; marks?: readonly ChannelMark[] | undefined }) {
  if (marks.length === 0) return <ChannelName name={name} strip={strip} title={name} />;
  return (
    <span className="flex h-[1lh] min-w-0 flex-wrap items-center gap-x-1.75 overflow-hidden">
      <ChannelName name={name} strip={strip} title={name} className="max-w-full min-w-0 truncate" />
      {marks.map(({ icon: Icon, label, filled, testId }) => (
        <span key={testId} aria-hidden title={label} className="inline-flex h-[1lh] shrink-0 items-center text-fg-subtle" data-testid={testId}>
          <Icon size={13} className={cn(filled && 'fill-current')} />
        </span>
      ))}
    </span>
  );
}
