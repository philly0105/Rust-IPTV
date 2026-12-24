import type { ReactNode } from 'react';

import { TEXT_LINK, TOUCH_TARGET, cn } from '@/ui';

export interface PageNoteProps {
  children: ReactNode;
  /** The one press that changes it. */
  action: string;
  onAction(): void;
  /** For something that went wrong meanwhile: read out when it comes. */
  role?: 'status';
  testId: string;
  actionTestId?: string;
}

/** A quiet line over Live's channels: what they are narrowed to, or why something is missing from them. */
export function PageNote({ children, action, onAction, role, testId, actionTestId }: PageNoteProps) {
  return (
    <div role={role} className="flex items-baseline gap-2 text-body-sm text-fg-muted" data-testid={testId}>
      <span className="min-w-0">{children}</span>
      <button type="button" className={cn(TEXT_LINK, TOUCH_TARGET, 'shrink-0')} onClick={onAction} data-testid={actionTestId}>
        {action}
      </button>
    </div>
  );
}
