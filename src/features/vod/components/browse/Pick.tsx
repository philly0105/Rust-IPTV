import type { ReactNode } from 'react';

import { Select, cn, type SelectOption } from '@/ui';

export interface PickProps {
  /** What is chosen, for a screen reader and the tooltip: "Year". */
  label: string;
  value: string;
  options: SelectOption[];
  /** It narrows what is on show: pale, as everything that is on. */
  on?: boolean | undefined;
  /** Before the words, for the one that narrows nothing (the order). */
  icon?: ReactNode;
  disabled?: boolean | undefined;
  onPick(value: string): void;
  testId?: string | undefined;
}

/** One choice of a page's tools, a list that opens from a pill as wide as what is chosen. Two stand side by side on a phone. */
export function Pick({ label, value, options, on = false, icon, disabled, onPick, testId }: PickProps) {
  return (
    <span className="relative inline-flex min-w-0 shrink-0">
      <Select
        aria-label={label}
        title={label}
        value={value}
        options={options}
        onValueChange={onPick}
        disabled={disabled}
        data-on={on || undefined}
        data-testid={testId}
        className={cn(
          'w-fit max-w-56 field-sizing-content truncate font-semibold tabular max-sm:w-full max-sm:max-w-none',
          'data-on:on-pale data-on:shadow-none data-on:hover:halo',
          icon && 'ps-10.5',
        )}
        wrapperClassName={cn('max-sm:w-full', on && '[&>svg]:text-ink')}
      />
      {icon && (
        <span aria-hidden className="pointer-events-none absolute inset-y-0 start-4.5 inline-flex items-center text-fg">
          {icon}
        </span>
      )}
    </span>
  );
}
