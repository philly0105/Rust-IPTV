import { Search, X } from 'lucide-react';
import { useRef, type ComponentPropsWithRef } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from './cn';
import { Kbd } from './Misc';
import { PILL_FIELD } from './pillField';
import { useMergedRef } from './Tooltip';

// Apart from the other fields (Field.tsx), because a page's head can hold one: the head is in the file every start
// loads, and with one module for all of them the forms' switches, drop-downs and sliders came along.

export interface SearchInputProps extends Omit<ComponentPropsWithRef<'input'>, 'onChange' | 'onSubmit' | 'value' | 'type' | 'size'> {
  value: string;
  onChange: (value: string) => void;
  /** Enter key. */
  onSubmit?: (value: string) => void;
  /** Accessible name when there is no visible label. Defaults to the placeholder. */
  label?: string;
  /** `lg` is the main thing on its page (Search): it stands out before it is pressed, with a light ring of its own. */
  size?: 'sm' | 'md' | 'lg';
  /**
   * The key that focuses the field (`mod+f`), drawn as compact caps at its end while it rests
   * empty and unfocused, as the header's field shows it. Display only: bind the key elsewhere.
   */
  shortcut?: string;
}

const SEARCH_SIZES = {
  sm: 'h-9 text-sm',
  md: 'h-11 text-ui',
  lg:
    'h-17 ps-18 pe-17 text-[1.625rem] font-semibold tracking-[-0.025em] placeholder:font-medium pointer-coarse:pe-17 max-sm:h-14 max-sm:ps-15 max-sm:text-title-sm ' +
    'shadow-[inset_0_0_0_0.125rem_color-mix(in_srgb,var(--color-fg)_85%,transparent)] hover:shadow-[inset_0_0_0_0.125rem_var(--color-fg)] focus-visible:shadow-[inset_0_0_0_0.125rem_var(--color-fg)]',
} as const;

export function SearchInput({
  value,
  onChange,
  onSubmit,
  label,
  placeholder,
  className,
  size = 'md',
  shortcut,
  onKeyDown,
  ref,
  ...rest
}: SearchInputProps) {
  const { t } = useTranslation('common');
  const input = useRef<HTMLInputElement | null>(null);
  const mergedRef = useMergedRef(ref, input);
  return (
    <div className={cn('relative flex items-center', className)}>
      <Search
        aria-hidden
        size={size === 'lg' ? 28 : 16}
        className={cn('pointer-events-none absolute z-1', size === 'lg' ? 'start-6.5 text-fg max-sm:start-5 max-sm:size-6' : 'start-4 text-fg-muted')}
      />
      <input
        ref={mergedRef}
        type="search"
        role="searchbox"
        value={value}
        placeholder={placeholder ?? t('search')}
        aria-label={label ?? placeholder ?? t('search')}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.defaultPrevented) return;
          if (e.key === 'Enter') onSubmit?.(value);
          if (e.key === 'Escape' && value) {
            e.stopPropagation();
            onChange('');
          }
        }}
        className={cn(
          PILL_FIELD,
          // pe-12 on touch: the clear button's 44 px hit band reaches 43.75 px in from the end
          // there, so the text stops short of it and a tap at the end of a query moves the caret
          // instead of clearing the search.
          'peer ps-10.5 pe-10 font-medium placeholder:font-normal pointer-coarse:pe-12 [&::-webkit-search-cancel-button]:hidden',
          SEARCH_SIZES[size],
          // Empty, it has no clear button to keep clear of; words that are still too long end in an ellipsis.
          'text-ellipsis placeholder-shown:pe-4',
          // Room for the key hint while it shows.
          shortcut && 'pointer-fine:[&:placeholder-shown:not(:focus)]:pe-16',
        )}
        {...rest}
      />
      {shortcut && !value && (
        <Kbd combo={shortcut} size="sm" className="pointer-events-none absolute end-3 peer-focus:hidden pointer-coarse:hidden" />
      )}
      {value && (
        <button
          type="button"
          aria-label={t('clearSearch')}
          onClick={() => {
            onChange('');
            // The button goes with the text; focus stays in the field instead of dropping to the page.
            input.current?.focus();
          }}
          // In the 44 px touch field the clear button grows to 36 px, the most it can draw inside
          // the field's border, and an invisible 4 px band around it makes the 44 px touch target;
          // the input's end padding grows with it (pointer-coarse:pe-12).
          className={cn(
            'absolute inline-flex size-[calc(28rem/15)] items-center justify-center rounded-control text-fg-muted hover:bg-active hover:text-fg active:bg-pressed motion-safe:transition-colors pointer-coarse:size-[calc(36rem/15)] pointer-coarse:after:absolute pointer-coarse:after:-inset-[calc(4rem/15)] pointer-coarse:after:content-[\'\']',
            size === 'lg' ? 'end-3 size-11 text-fg pointer-coarse:size-11 max-sm:end-1.5' : 'end-1.5',
          )}
        >
          <X aria-hidden size={size === 'lg' ? 22 : 14} />
        </button>
      )}
    </div>
  );
}
