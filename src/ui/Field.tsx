import { Check, ChevronDown, Minus, Search, X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, type ComponentPropsWithRef, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { TOUCH_BAND, TOUCH_TARGET, TOUCH_TARGET_SQUARE } from './Button';
import { cn } from './cn';
import { Kbd } from './Misc';
import { useMergedRef } from './Tooltip';

/**
 * The text field look shared by Input, Textarea and any field a feature has to build itself
 * (CommitInput, a filter box in a dialog): sunk into the sheet, with the 3:1 control border, a
 * hover firm-up, and on focus the focus colour on the border itself (the global rule in
 * globals.css; there is no offset outline on fields).
 *
 * On a touch screen a field takes the buttons' 44 px floor (TOUCH_TARGET), so it lines up with
 * the buttons beside it there too. A minimum height, so a mouse keeps h-9 and h-11.
 */
const fieldBase =
  'w-full rounded-lg border border-border bg-field text-fg placeholder:text-fg-subtle ' +
  'hover:border-fg-subtle focus-visible:border-focus disabled:cursor-not-allowed disabled:opacity-42 ' +
  'aria-[invalid=true]:border-danger motion-safe:transition-colors ' +
  TOUCH_TARGET;

/** Field classes for a hand-built input: `fieldClass('sm', 'font-mono')`. Sizes match Input (md) and an `sm` button. */
export function fieldClass(size: 'sm' | 'md' = 'md', className?: string): string {
  return cn(fieldBase, size === 'sm' ? 'h-9 px-3 text-sm' : 'h-11 px-3.5 text-ui', className);
}

/**
 * The pill a Select and a SearchInput sit in: the secondary button's, because both are pressed
 * before anything is typed or chosen, and stand in a row with buttons. A magnifier or a chevron
 * says what each is, so the edge can stay a hairline (WCAG 1.4.11 asks for 3:1 only where the edge
 * is what identifies the control).
 */
const pillField =
  // The fill stops inside the border, which shows only for focus and errors: else it ran 1 px past the pill's own edge.
  'w-full rounded-control border border-transparent bg-clip-padding pill-dark text-fg placeholder:text-fg-subtle hover:pill-dark-hover ' +
  'focus-visible:border-focus focus-visible:shadow-[inset_0_0_0_1px_var(--color-focus)] disabled:cursor-not-allowed disabled:opacity-42 ' +
  'aria-[invalid=true]:border-danger motion-safe:transition-[background-color,box-shadow,border-color] forced-colors:border-[CanvasText] ' +
  TOUCH_TARGET;

interface FieldChrome {
  /** Visible label rendered above the control and wired with htmlFor. */
  label?: ReactNode;
  /** Help text under the control (aria-describedby). */
  hint?: ReactNode;
  /** Error text; marks the control aria-invalid. */
  error?: ReactNode;
}

function FieldFrame({
  id,
  label,
  hint,
  error,
  className,
  children,
}: FieldChrome & { id: string; className?: string; children: ReactNode }) {
  if (!label && !hint && !error) return <>{children}</>;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {label && (
        <label htmlFor={id} className="text-ui font-medium text-fg">
          {label}
        </label>
      )}
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-sm text-fg-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function describedBy(id: string, { hint, error }: FieldChrome): string | undefined {
  if (error) return `${id}-error`;
  if (hint) return `${id}-hint`;
  return undefined;
}

export interface InputProps extends ComponentPropsWithRef<'input'>, FieldChrome {
  /** Fires with the string value; `onChange` (native) still works. */
  onValueChange?: (value: string) => void;
  /** Class for the wrapper when label/hint/error are present. */
  wrapperClassName?: string;
}

export function Input({
  label,
  hint,
  error,
  id: idProp,
  className,
  wrapperClassName,
  onChange,
  onValueChange,
  ...rest
}: InputProps) {
  const autoId = useId();
  const id = idProp ?? autoId;
  return (
    <FieldFrame id={id} label={label} hint={hint} error={error} className={wrapperClassName}>
      <input
        id={id}
        className={cn(fieldBase, 'h-11 px-3.5 text-ui', className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, { hint, error })}
        onChange={(e) => {
          onChange?.(e);
          onValueChange?.(e.target.value);
        }}
        {...rest}
      />
    </FieldFrame>
  );
}

export interface TextareaProps extends ComponentPropsWithRef<'textarea'>, FieldChrome {
  onValueChange?: (value: string) => void;
  wrapperClassName?: string;
}

export function Textarea({
  label,
  hint,
  error,
  id: idProp,
  className,
  wrapperClassName,
  onChange,
  onValueChange,
  rows = 4,
  ...rest
}: TextareaProps) {
  const autoId = useId();
  const id = idProp ?? autoId;
  return (
    <FieldFrame id={id} label={label} hint={hint} error={error} className={wrapperClassName}>
      <textarea
        id={id}
        rows={rows}
        className={cn(fieldBase, 'px-3.5 py-2.5 text-ui leading-relaxed', className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, { hint, error })}
        onChange={(e) => {
          onChange?.(e);
          onValueChange?.(e.target.value);
        }}
        {...rest}
      />
    </FieldFrame>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<ComponentPropsWithRef<'select'>, 'children'>, FieldChrome {
  options: SelectOption[];
  onValueChange?: (value: string) => void;
  wrapperClassName?: string;
  /**
   * On a phone the select is this icon in a round button, beside tabs that need the room: the list it
   * opens says the rest. Pale while anything but the first option is chosen. Needs an accessible name.
   */
  phoneIcon?: ReactNode;
}

/**
 * Native select (best keyboard and screen reader support), restyled. Enter opens its list, as Space
 * does in every browser: the shell's arrow keys go past a closed one.
 */
export function Select({
  options,
  label,
  hint,
  error,
  id: idProp,
  className,
  wrapperClassName,
  onChange,
  onValueChange,
  onKeyDown,
  phoneIcon,
  ...rest
}: SelectProps) {
  const autoId = useId();
  const id = idProp ?? autoId;
  // As the round button it is there, and seen through.
  const selectClass = cn(pillField, 'h-11 cursor-pointer appearance-none ps-4.5 pe-10 text-ui font-medium', className, phoneIcon && 'max-sm:h-full max-sm:w-full max-sm:opacity-0');
  const chosen = rest.value !== undefined && rest.value !== options[0]?.value;
  // `w-auto` asks for a select as wide as its longest option. Chrome's own width for an
  // `appearance: none` select falls a few px short at some UI scales and densities, which cut
  // "Recently added" to "Recently adde" (L1-visual-20). An invisible copy of every label, with
  // the same padding, border and type, sizes a one-cell grid instead, and the select fills it.
  const fit = selectClass.split(' ').includes('w-auto');
  return (
    <FieldFrame id={id} label={label} hint={hint} error={error} className={wrapperClassName}>
      <div
        className={cn(
          'relative',
          fit && 'grid',
          phoneIcon && 'max-sm:size-11 max-sm:pointer-coarse:size-[calc(44rem/15)] max-sm:shrink-0 max-sm:rounded-control max-sm:has-[select:focus-visible]:outline-2 max-sm:has-[select:focus-visible]:outline-offset-2 max-sm:has-[select:focus-visible]:outline-focus',
          !label && !hint && !error && wrapperClassName,
        )}
      >
        {phoneIcon && (
          <span aria-hidden className={cn('absolute inset-0 grid place-items-center rounded-control sm:hidden', chosen ? 'on-pale' : 'pill-dark text-fg')}>
            {phoneIcon}
          </span>
        )}
        {fit && (
          <span
            aria-hidden
            data-select-sizer=""
            className={cn(
              selectClass,
              'pointer-events-none invisible col-start-1 row-start-1 flex h-0 min-h-0 flex-col overflow-hidden border-transparent py-0 whitespace-nowrap pointer-coarse:min-h-0',
              phoneIcon && 'max-sm:hidden',
            )}
          >
            {options.map((o) => (
              <span key={o.value}>{o.label}</span>
            ))}
          </span>
        )}
        <select
          id={id}
          className={cn(selectClass, fit && 'col-start-1 row-start-1 justify-self-stretch')}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, { hint, error })}
          onChange={(e) => {
            onChange?.(e);
            onValueChange?.(e.target.value);
          }}
          onKeyDown={(e) => {
            onKeyDown?.(e);
            if (e.key !== 'Enter' || e.defaultPrevented || !('showPicker' in e.currentTarget)) return;
            e.preventDefault();
            e.currentTarget.showPicker();
          }}
          {...rest}
        >
          {options.map((o) => (
            // The browser's own list is opaque: it takes the menu colours rather than a see-through pill's.
            <option key={o.value} value={o.value} disabled={o.disabled} className="bg-deep text-fg">
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown
          aria-hidden
          size={16}
          className={cn('pointer-events-none absolute top-1/2 end-4 -translate-y-1/2 text-fg-muted', phoneIcon && 'max-sm:hidden')}
        />
      </div>
    </FieldFrame>
  );
}

export interface SwitchProps extends Omit<ComponentPropsWithRef<'button'>, 'onChange' | 'role' | 'children' | 'value' | 'type'> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

/**
 * The switch's colours per state, exported so src/ui/test/contrast.test.ts checks the pairs the
 * switch really draws. On is pale with a dark knob and a tick on it, as everything that is on is
 * pale; off is a see-through track with a white knob. The knob keeps 3:1 on both tracks, and its
 * side and the tick say the state without the colour (WCAG 1.4.1, 1.4.11).
 */
export const SWITCH_TONES = {
  off: { track: 'border-edge bg-active hover:bg-pressed', knob: 'bg-fg' },
  on: { track: 'border-transparent bg-pale hover:halo', knob: 'bg-ink' },
} as const;

/**
 * Forced colours (Windows High Contrast) turn every background into the system's, so the knob,
 * which is only a fill, vanished with the on fill. The switch opts out of that adjustment
 * (inherited by the knob) and draws both states in system colours: off is a framed track with a
 * knob in the text colour, on is the Highlight fill with a HighlightText knob.
 */
export const SWITCH_FORCED = {
  off: { track: 'forced-colors:border-[CanvasText] forced-colors:bg-[Canvas]', knob: 'forced-colors:bg-[CanvasText]' },
  on: { track: 'forced-colors:border-[Highlight] forced-colors:bg-[Highlight]', knob: 'forced-colors:bg-[HighlightText]' },
} as const;

/**
 * The one switch (role="switch"; Space and Enter toggle, as on any button). The knob slides with
 * motion allowed. Name it with a <label htmlFor> (a label click toggles it) or aria-label. Toggle
 * and the settings SwitchRow render it.
 */
export function Switch({ checked, onCheckedChange, className, onClick, ...rest }: SwitchProps) {
  const tones = checked ? SWITCH_TONES.on : SWITCH_TONES.off;
  const forced = checked ? SWITCH_FORCED.on : SWITCH_FORCED.off;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented) onCheckedChange(!checked);
      }}
      className={cn(
        'inline-flex h-8 w-13.5 shrink-0 items-center rounded-full border motion-safe:transition-[background-color,box-shadow]',
        TOUCH_BAND,
        'disabled:cursor-not-allowed disabled:opacity-42',
        tones.track,
        'forced-color-adjust-none',
        forced.track,
        className,
      )}
      {...rest}
    >
      <span
        aria-hidden
        data-switch-knob=""
        className={cn(
          'inline-flex size-6 items-center justify-center rounded-full motion-safe:transition-[translate,background-color] motion-safe:duration-(--duration-fast) motion-safe:ease-enter',
          tones.knob,
          forced.knob,
          checked ? 'translate-x-6.25 rtl:-translate-x-6.25' : 'translate-x-0.75 rtl:-translate-x-0.75',
        )}
      >
        {checked && <Check aria-hidden size={14} strokeWidth={3} className="text-pale forced-colors:text-[Highlight]" />}
      </span>
    </button>
  );
}

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  id?: string;
  className?: string;
  /** Hide the visible label (it stays the accessible name). */
  hideLabel?: boolean;
}

/**
 * A labelled Switch: label and description on the start side, the switch on the end. On touch
 * the whole row is the target (at least 44 px tall), as a Settings switch row is: a tap on the
 * description or the gap toggles too. The switch stays the one control for the keyboard and
 * screen readers; taps on the label, a link or a button are left to the browser. With
 * `hideLabel` the row is a 44 px square around the switch.
 */
export function Toggle({ checked, onChange, label, description, disabled, id: idProp, className, hideLabel }: ToggleProps) {
  const autoId = useId();
  const id = idProp ?? autoId;
  const onRowClick = (e: MouseEvent<HTMLDivElement>) => {
    if (disabled || !window.matchMedia?.('(pointer: coarse)').matches) return;
    if ((e.target as Element).closest('label, a, button, input, select, textarea')) return;
    onChange(!checked);
  };
  return (
    <div
      className={cn(
        'flex gap-4',
        // With no visible label the switch alone is the row: a 44 px square with it centred.
        hideLabel ? cn('items-center justify-center', TOUCH_TARGET_SQUARE) : cn('items-start justify-between', TOUCH_TARGET),
        !disabled && 'pointer-coarse:cursor-pointer',
        className,
      )}
      onClick={onRowClick}
    >
      <div className={cn('min-w-0', hideLabel && 'sr-only')}>
        <label htmlFor={id} className="text-ui font-medium text-fg">
          {label}
        </label>
        {description && (
          <p id={`${id}-desc`} className="mt-0.5 text-sm text-fg-muted">
            {description}
          </p>
        )}
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-describedby={description ? `${id}-desc` : undefined}
      />
    </div>
  );
}

export interface CheckboxProps extends Omit<ComponentPropsWithRef<'input'>, 'type' | 'size'> {
  /** The mixed state (some of a group chosen). Drawn as a bar; the input's `indeterminate` is set too. */
  indeterminate?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  /** Classes for the box's wrapper (margins, alignment). `className` styles the input itself. */
  wrapperClassName?: string;
}

/**
 * Checkbox: a native input (so labels, forms, Space and screen readers work as usual) drawn as a
 * small box with the 3:1 control border; checked and mixed fill pale with a dark mark, as the
 * Switch does. Wrap it in a <label> with its text, or give it aria-label.
 */
export function Checkbox({ indeterminate = false, onChange, onCheckedChange, className, wrapperClassName, ref, ...rest }: CheckboxProps) {
  const inner = useRef<HTMLInputElement | null>(null);
  const mergedRef = useMergedRef(ref, inner);
  useLayoutEffect(() => {
    if (inner.current) inner.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <span className={cn('relative inline-flex size-5 shrink-0', wrapperClassName)}>
      <input
        ref={mergedRef}
        type="checkbox"
        onChange={(e) => {
          onChange?.(e);
          onCheckedChange?.(e.target.checked);
        }}
        className={cn(
          'peer m-0 size-full cursor-pointer appearance-none rounded-xs border border-border bg-field motion-safe:transition-colors',
          'not-checked:not-indeterminate:hover:border-fg checked:border-pale checked:bg-pale indeterminate:border-pale indeterminate:bg-pale',
          'disabled:cursor-not-allowed disabled:opacity-42',
          className,
        )}
        {...rest}
      />
      <Check
        aria-hidden
        strokeWidth={3}
        className="pointer-events-none absolute inset-0 m-auto size-3.5 text-ink opacity-0 peer-checked:opacity-100 peer-indeterminate:opacity-0"
      />
      <Minus
        aria-hidden
        strokeWidth={3}
        className="pointer-events-none absolute inset-0 m-auto size-3.5 text-ink opacity-0 peer-indeterminate:opacity-100"
      />
    </span>
  );
}

export interface SliderProps extends Omit<ComponentPropsWithRef<'input'>, 'type' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max' | 'step' | 'size'> {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  /** Every move, as a number (drag, arrow keys, Home/End). Commit on pointer up, key up or blur if saving is costly. */
  onValueChange: (value: number) => void;
}

/**
 * The one range slider: a native input (arrows, Home/End, Page keys) drawn by the `slider`
 * utility (globals.css). The part up to the value is white, the rest see-through white, and the
 * fill follows the input's direction, so it grows from the right in RTL. Focus is
 * the global outline. Name it with a <label htmlFor> or aria-label, and pass `aria-valuetext`
 * when the number alone does not say it ("6.5 stars", "110 %").
 */
export function Slider({ value, min = 0, max = 100, step = 1, onValueChange, className, style, ...rest }: SliderProps) {
  const fill = max > min ? (Math.max(min, Math.min(max, value)) - min) / (max - min) : 0;
  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onValueChange(Number(e.currentTarget.value))}
      className={cn('slider', className)}
      style={{ ...style, ['--slider-fill' as string]: `${Math.round(fill * 10000) / 100}%` }}
      {...rest}
    />
  );
}

export interface RadioProps extends Omit<ComponentPropsWithRef<'input'>, 'type' | 'size'> {
  /** Classes for the circle's wrapper (margins, alignment). */
  wrapperClassName?: string;
}

/**
 * Radio: a native input (arrow keys move within its `name` group) drawn as a circle with the
 * control border; checked it fills pale with a dark dot. The dot is only a fill, which forced
 * colours (Windows High Contrast) paint over, so there the input goes back to the system's own
 * radio. Most screens want RadioGroup.
 */
export function Radio({ className, wrapperClassName, ...rest }: RadioProps) {
  return (
    <span className={cn('relative inline-flex size-5 shrink-0', wrapperClassName)}>
      <input
        type="radio"
        className={cn(
          'peer m-0 size-full cursor-pointer appearance-none rounded-full border border-border bg-field motion-safe:transition-colors',
          'not-checked:hover:border-fg checked:border-pale checked:bg-pale disabled:cursor-not-allowed disabled:opacity-42',
          'forced-colors:appearance-auto',
          className,
        )}
        {...rest}
      />
      <span
        aria-hidden
        data-radio-dot=""
        className="pointer-events-none absolute inset-0 m-auto size-2 scale-0 rounded-full bg-ink peer-checked:scale-100 motion-safe:transition-transform motion-safe:duration-(--duration-fast) forced-colors:hidden"
      />
    </span>
  );
}

export interface RadioGroupOption<T extends string> {
  value: T;
  label: ReactNode;
  description?: ReactNode;
  /** A line under the description (a warning, a missing dependency). */
  note?: ReactNode;
  disabled?: boolean;
  testId?: string;
}

export interface RadioGroupProps<T extends string> {
  /** Accessible name of the group. */
  label: string;
  value: T;
  options: RadioGroupOption<T>[];
  onValueChange: (value: T) => void;
  /** Shared `name` of the inputs; generated when left out. */
  name?: string;
  className?: string;
}

/**
 * A vertical list of choices with a line of help each (pick a player, a quality). Each row is
 * a label, so the whole row picks it; the chosen row takes the neutral selected fill. For two
 * to four short options in a row use SegmentedControl.
 */
export function RadioGroup<T extends string>({ label, value, options, onValueChange, name: nameProp, className }: RadioGroupProps<T>) {
  const autoName = useId();
  const name = nameProp ?? autoName;
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex flex-col gap-0.5', className)}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <label
            key={o.value}
            className={cn(
              'flex cursor-pointer items-start gap-3 rounded-lg px-3.5 py-3 motion-safe:transition-colors',
              selected ? 'bg-active' : 'hover:bg-hover',
              o.disabled && 'cursor-not-allowed opacity-60',
            )}
          >
            <Radio
              name={name}
              value={o.value}
              checked={selected}
              disabled={o.disabled}
              onChange={() => onValueChange(o.value)}
              wrapperClassName="mt-0.5"
              data-testid={o.testId}
            />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium text-fg">{o.label}</span>
              {o.description ? <span className="text-sm text-fg-muted">{o.description}</span> : null}
              {o.note ? <span className="text-sm text-warning">{o.note}</span> : null}
            </span>
          </label>
        );
      })}
    </div>
  );
}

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
          pillField,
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
