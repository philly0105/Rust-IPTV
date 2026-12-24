import { ChevronRight } from 'lucide-react';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/ui';

/** A block in a form's flow with something to say, on `bg-field`, or tinted (`bg-danger/12`) for a failure. */
export const FORM_NOTE = 'rounded-xl px-4 py-3.5 text-body-sm outline-none';

/** A short list inside a dialog: rows between hairlines on the ground its fields have. */
export const FORM_LIST = 'flex flex-col divide-y divide-divider rounded-xl bg-field';

/**
 * A part of a form most people never need, folded under one row: the request headers, the
 * catch-up override, a portal's advanced fields. `note` says beside its name that something in it
 * is set. It unfolds when `open` turns true (a value, an error) and never folds up by itself, under
 * the hand that empties its last field.
 */
export function Disclosure({ label, note, open, children, testId }: { label: ReactNode; note?: ReactNode; open: boolean; children: ReactNode; testId?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    if (open && ref.current) ref.current.open = true;
  }, [open]);
  return (
    <details ref={ref} className="group rounded-xl bg-field" data-testid={testId}>
      <summary className="flex min-h-12 cursor-pointer select-none items-center gap-2.5 rounded-xl px-4 py-2.5 text-ui font-medium text-fg hover:bg-hover active:bg-active [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden size={18} className="shrink-0 text-fg-subtle motion-safe:transition-transform rtl:-scale-x-100 ltr:group-open:rotate-90 rtl:group-open:-rotate-90" />
        {label}
        {note ? <span className="text-caption font-normal text-fg-subtle">{note}</span> : null}
      </summary>
      <div className="flex flex-col gap-5 px-4 pt-1 pb-5">{children}</div>
    </details>
  );
}

/** The core's own words for a failure (English, often technical), for whoever has to look into it. Already redacted. */
export function TechnicalDetails({ children, className }: { children: ReactNode; className?: string }) {
  const { t } = useTranslation('sources');
  return (
    <details className={cn('text-caption text-fg-subtle', className)}>
      <summary className="w-fit cursor-pointer select-none rounded-sm hover:text-fg">{t('technicalDetails')}</summary>
      <div className="mt-1 break-words font-mono" dir="ltr">
        {children}
      </div>
    </details>
  );
}
