import { clsx } from 'clsx';
import { useId, type ReactNode } from 'react';

export interface FieldControlProps {
  id: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}

/**
 * Label + control + hint/error, wired for screen readers. The control is
 * rendered by `children(props)` so any primitive can take the ids.
 */
export function Field({
  label,
  hint,
  error,
  optional,
  optionalLabel,
  className,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  optional?: boolean;
  optionalLabel?: string;
  className?: string;
  children: (props: FieldControlProps) => ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  // An error takes the hint's place, so the field gains no line and the two never stack.
  const showHint = !!hint && !error;
  const describedBy = error ? errorId : showHint ? hintId : undefined;
  return (
    <div className={clsx('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={id} className="flex items-baseline gap-2 text-body-sm font-medium text-fg">
        {label}
        {optional ? <span className="text-caption font-normal text-fg-subtle">{optionalLabel}</span> : null}
      </label>
      {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy })}
      {error ? (
        <p id={errorId} role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      {showHint ? (
        <p id={hintId} className="text-body-sm text-fg-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
