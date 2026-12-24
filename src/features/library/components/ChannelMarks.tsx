import type { TFunction } from 'i18next';
import { Lock, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import type { ItemRef } from '@/api/types';
import { ChannelName } from '@/features/live/components/ChannelLogo';
import { cn } from '@/ui/cn';

/** A sign beside a name: a favorite, catch-up, a lock. */
export interface ChannelMark {
  icon: LucideIcon;
  /** What it means, for the accessible name and the sign's tooltip. */
  label: string;
  filled?: boolean;
  testId: string;
}

/** How what asks for the PIN (Ask mode) says so: a lock beside its name, and "Locked" in place of what is on. */
export function lockedLook(locked: boolean | undefined, { contentType }: ItemRef, t: TFunction): { note?: string; marks?: readonly ChannelMark[] } {
  if (!locked) return {};
  // Two words in languages where a channel and a title differ in gender.
  const label = t(contentType === 'live' || contentType === 'radio' ? 'live:locked' : 'vod:locked');
  return { note: label, marks: [{ icon: Lock, label, testId: 'row-locked' }] };
}

/** A channel's name with its signs after it. */
export function MarkedName({ name, strip, marks = [] }: { name: string; strip: boolean; marks?: readonly ChannelMark[] | undefined }) {
  if (marks.length === 0) return <ChannelName name={name} strip={strip} title={name} />;
  return (
    <Marked marks={marks}>
      <ChannelName name={name} strip={strip} title={name} className="max-w-full min-w-0 truncate" />
    </Marked>
  );
}

/** A name with signs after it. A sign with no room beside the name wraps out of the line's height. */
export function Marked({ marks, children }: { marks: readonly ChannelMark[]; children: ReactNode }) {
  return (
    <span className="flex h-[1lh] min-w-0 flex-wrap items-center gap-x-1.75 overflow-hidden">
      {children}
      {marks.map(({ icon: Icon, label, filled, testId }) => (
        <span key={testId} aria-hidden title={label} className="inline-flex h-[1lh] shrink-0 items-center text-fg-subtle" data-testid={testId}>
          <Icon size={13} className={cn(filled && 'fill-current')} />
        </span>
      ))}
    </span>
  );
}
