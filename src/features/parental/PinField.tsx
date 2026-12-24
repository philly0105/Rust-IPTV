import { Delete, Eye, EyeOff, X } from 'lucide-react';
import { useState, type ClipboardEvent, type ReactNode, type Ref, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { IconButton, cn } from '@/ui';

import { PIN_MAX, PIN_MIN, sanitizePin } from './pin';

export interface PinFieldProps {
  value: string;
  onChange: (pin: string) => void;
  /** Accessible name of the input ("PIN", "New PIN"). */
  label: string;
  id?: string;
  /** Id of the message under the field (hint, wrong PIN, lockout). */
  describedBy?: string;
  invalid?: boolean;
  disabled?: boolean;
  revealed: boolean;
  onRevealedChange: (revealed: boolean) => void;
  inputRef?: Ref<HTMLInputElement>;
  /** The slot row; the dialog shakes it after a wrong PIN. */
  slotsRef?: RefObject<HTMLDivElement | null>;
  /** Marks the input for the Dialog's initial focus. */
  autoFocus?: boolean;
  /** Shown between the slots and the keypad (hint, error, lockout countdown). */
  message?: ReactNode;
  testId?: string;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

/**
 * PIN entry: a row of slots that light up as digits arrive, a show/hide
 * toggle, and a keypad for pointer and touch use.
 *
 * The real control is a native input stretched invisibly over the slots, so
 * typing, IME input, paste, autofill blocking and screen readers all work as
 * they do in any field. Input is normalized to ASCII digits (Arabic-Indic and
 * full-width digits count). Digits always read left to right, in RTL locales
 * too. The keypad keys are skipped by Tab (the input takes the same digits)
 * and do not take focus from the input when pressed.
 */
export function PinField({
  value,
  onChange,
  label,
  id,
  describedBy,
  invalid,
  disabled,
  revealed,
  onRevealedChange,
  inputRef,
  slotsRef,
  autoFocus,
  message,
  testId = 'pin-field',
}: PinFieldProps) {
  const { t } = useTranslation('parental');
  const [focused, setFocused] = useState(false);
  // Four slots to start, one more per digit typed, up to eight.
  const slots = Math.min(PIN_MAX, Math.max(PIN_MIN, value.length + 1));
  // The slot that wears the focus ring: the one the next digit goes into, or the last once all are full.
  const here = Math.min(value.length, slots - 1);

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = sanitizePin(e.clipboardData.getData('text'));
    if (!pasted) return;
    // A whole PIN replaces what is there; a few digits continue it.
    onChange(pasted.length >= PIN_MIN ? pasted : sanitizePin(value + pasted));
  };

  const press = (key: string) => {
    if (disabled) return;
    if (key === 'back') onChange(value.slice(0, -1));
    else if (key === 'clear') onChange('');
    else onChange(sanitizePin(value + key));
  };

  return (
    <div className="flex w-full flex-col items-center gap-3" data-testid={testId}>
      {/* The slots stand in the middle of the dialog, the eye beside them; from five digits on they share the room. */}
      <div className="grid w-full grid-cols-[minmax(0,1fr)_minmax(0,auto)_minmax(2.75rem,1fr)] items-center">
        <div
          ref={slotsRef}
          dir="ltr"
          className={cn('relative col-start-2 flex min-w-0 justify-center', slots > PIN_MIN ? 'gap-1.5' : 'gap-2.5', disabled && 'opacity-50')}
        >
          {Array.from({ length: slots }, (_, i) => {
            const digit = value[i];
            const current = focused && !disabled && i === here;
            return (
              <span
                key={i}
                aria-hidden
                data-filled={digit !== undefined || undefined}
                className={cn(
                  'flex h-15 w-13 min-w-0 shrink items-center justify-center rounded-lg bg-field font-numeric text-title text-fg tabular',
                  current ? 'inset-ring-2 inset-ring-focus' : invalid ? 'inset-ring-2 inset-ring-danger' : 'inset-ring inset-ring-border',
                )}
              >
                {digit === undefined ? null : revealed ? digit : <span className="size-3 rounded-full bg-fg" />}
              </span>
            );
          })}
          <input
            ref={inputRef}
            id={id}
            type={revealed ? 'text' : 'password'}
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="done"
            aria-label={label}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            // Read-only rather than disabled while locked out: a disabled input drops focus to <body>.
            readOnly={disabled}
            aria-disabled={disabled || undefined}
            value={value}
            data-autofocus={autoFocus ? '' : undefined}
            data-testid={`${testId}-input`}
            // Password managers: this is not a site password.
            data-1p-ignore=""
            data-lpignore="true"
            data-form-type="other"
            onChange={(e) => {
              if (!disabled) onChange(sanitizePin(e.target.value));
            }}
            onPaste={(e) => (disabled ? e.preventDefault() : onPaste(e))}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            className="absolute inset-0 h-full w-full cursor-text text-base caret-transparent opacity-0 aria-disabled:cursor-not-allowed"
          />
        </div>
        <IconButton
          label={revealed ? t('hidePin') : t('showPin')}
          pressed={revealed}
          icon={revealed ? <EyeOff aria-hidden size={20} /> : <Eye aria-hidden size={20} />}
          onClick={() => onRevealedChange(!revealed)}
          data-testid={`${testId}-reveal`}
        />
      </div>

      {message}

      {/* As wide as the four slots over it. */}
      <div role="group" aria-label={t('keypad')} dir="ltr" className="grid w-full max-w-[14.875rem] grid-cols-3 gap-2.5" data-testid={`${testId}-keypad`}>
        {KEYS.map((k) => (
          <KeypadKey key={k} label={k} disabled={disabled} onPress={() => press(k)}>
            {k}
          </KeypadKey>
        ))}
        <KeypadKey label={t('clearPin')} disabled={disabled || value.length === 0} onPress={() => press('clear')} muted>
          <X aria-hidden size={20} />
        </KeypadKey>
        <KeypadKey label="0" disabled={disabled} onPress={() => press('0')}>
          0
        </KeypadKey>
        <KeypadKey label={t('deleteDigit')} disabled={disabled || value.length === 0} onPress={() => press('back')} muted>
          <Delete aria-hidden size={20} />
        </KeypadKey>
      </div>
    </div>
  );
}

function KeypadKey({
  label,
  disabled,
  onPress,
  muted,
  children,
}: {
  label: string;
  disabled?: boolean;
  onPress: () => void;
  muted?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      disabled={disabled}
      // Keep focus (and the soft keyboard state) in the PIN input.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
      className={cn(
        'flex h-13 items-center justify-center rounded-lg font-numeric text-title-sm tabular select-none active:bg-pressed disabled:cursor-not-allowed disabled:opacity-40',
        'motion-safe:transition-colors',
        // Digits are keys; what takes them back is quieter until the pointer is on it.
        muted ? 'text-fg-muted not-disabled:hover:bg-hover not-disabled:hover:text-fg' : 'bg-hover text-fg not-disabled:hover:bg-active',
      )}
    >
      {children}
    </button>
  );
}
