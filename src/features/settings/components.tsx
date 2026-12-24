import { clsx } from 'clsx';
import { Check, Info, LoaderCircle } from 'lucide-react';
import { createContext, useContext, useEffect, useId, useState, type MouseEvent, type ReactNode } from 'react';

import { ErrorState, SHEET, SegmentedControl, Skeleton, Switch, cn, fieldClass } from '@/ui';

import { Place, useFinding, useFound } from './find';

/**
 * A device with touch and nothing that hovers: a phone or a tablet without a trackpad. Its nav
 * leaves out Keyboard shortcuts, a list of keys it has no keyboard for. A tablet with a keyboard
 * case or trackpad reports a fine pointer or hover and keeps it. The route itself stays, so a
 * link or the command palette still opens the section.
 */
export const TOUCH_ONLY_QUERY = '(hover: none) and (pointer: coarse)';

/** Where a save stands, for the inline confirmation (SS-17). */
export type SaveState = 'idle' | 'saving' | 'saved';

/**
 * The page's save state and the row it came from (`data-settings-row` of the row the user last
 * pressed or focused). That row shows a tick beside its control; a save from anywhere else (a
 * dialog) shows it in the sheet's top corner. One confirmation, next to what changed.
 */
// Marked pure, so a module that reaches this one only for a type or an unused export can drop it.
export const SaveFeedback = /* @__PURE__ */ createContext<{ state: SaveState; rowId: string | null }>({ state: 'idle', rowId: null });

/**
 * A tick that fades in and out; a spinner before it only when a save takes a while. Hidden from
 * screen readers: the page's polite status (SettingsPage) says the same thing once. Always mounted
 * and out of flow, so a save never moves the row under the pointer.
 */
function SavedMark({ state, className }: { state: SaveState; className?: string }) {
  return (
    <span
      aria-hidden
      data-testid="settings-saved-mark"
      data-state={state}
      className={cn(
        'pointer-events-none absolute inline-flex size-4 motion-safe:transition-opacity motion-safe:duration-(--duration-base)',
        state === 'idle' ? 'opacity-0' : 'opacity-100',
        state === 'saving' ? 'text-fg-muted motion-safe:delay-300' : 'text-success',
        className,
      )}
    >
      {state === 'saving' ? <LoaderCircle size={16} className="motion-safe:animate-spin" /> : <Check size={16} strokeWidth={2.75} />}
    </span>
  );
}

/** In the gap a row keeps before its control, inside the control's own `relative` box. */
const MARK_BESIDE = 'end-full top-1/2 me-2 -translate-y-1/2';
/** At the end of the row's first line, where the control has a line of its own. */
const MARK_CORNER = 'end-5 top-4 @md:end-7';

/** The mark of one row, shown while the last save came from it. */
export function RowMark({ rowId, className = MARK_BESIDE }: { rowId: string; className?: string }) {
  const fb = useContext(SaveFeedback);
  return <SavedMark state={fb.rowId === rowId ? fb.state : 'idle'} className={className} />;
}

/**
 * One section: a sheet of rows. The page's head and the list of sections name it, so its heading is
 * for screen readers. In search results its rows stand among those of other sections, on their sheet.
 *
 * `description` is accepted and not drawn, for callers outside this feature that pass one: the
 * phone's list of sections shows it, where it helps to pick one.
 */
export function SettingsSection({ title, children, testId }: { title: string; description?: string; children: ReactNode; testId?: string }) {
  const fb = useContext(SaveFeedback);
  const finding = useFinding();
  if (finding) return <Place section={title}>{children}</Place>;
  return (
    <section className={cn(SHEET, 'relative py-2')} aria-labelledby="settings-section-title" data-testid={testId}>
      <h2 id="settings-section-title" className="sr-only">
        {title}
      </h2>
      <SavedMark state={fb.rowId === null ? fb.state : 'idle'} className={MARK_CORNER} />
      <div className="flex flex-col divide-y divide-divider">
        <Place section={title}>{children}</Place>
      </div>
    </section>
  );
}

/**
 * Rows that belong together. In a section of more than one group every group has a title, so a
 * group without one never reads as the overflow of the one above; only a section's single group
 * may go without. `tone="danger"` is the danger zone: what cannot be undone, at the end of a
 * section. `id` makes it a link target (`/settings/general#sources`); `descriptionId` lets a
 * control inside be described by the group's description.
 */
export function SettingsGroup({
  title,
  description,
  descriptionId,
  children,
  actions,
  tone = 'default',
  id,
}: {
  title?: string;
  description?: ReactNode;
  descriptionId?: string;
  children: ReactNode;
  actions?: ReactNode;
  tone?: 'default' | 'danger';
  id?: string;
}) {
  const finding = useFinding();
  if (finding) return <Place group={title}>{children}</Place>;
  return (
    <div id={id} className="flex flex-col" data-tone={tone} data-settings-group={title ? 'titled' : 'untitled'}>
      {title || actions ? (
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 px-5 pt-5 pb-1 @md:px-7">
          <div className="flex min-w-0 flex-[1_1_16rem] flex-col gap-0.5">
            {title ? (
              // Quieter than the names of the rows under it, which are what someone reads down the page for.
              <h3 className={clsx('text-body-sm font-semibold', tone === 'danger' ? 'text-danger' : 'text-fg-subtle')}>{title}</h3>
            ) : null}
            {description ? (
              <p id={descriptionId} className="max-w-[38rem] text-body-sm text-pretty text-fg-muted">
                {description}
              </p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className="flex flex-col divide-y divide-divider">{children}</div>
    </div>
  );
}

/**
 * What a group holds besides rows (a list, a preview, a form), with a row's side margins; `flush` for
 * a list whose lines have margins of their own. Search results leave it out.
 */
export function SettingsBlock({ flush = false, className, children, testId }: { flush?: boolean; className?: string; children: ReactNode; testId?: string }) {
  const finding = useFinding();
  if (finding) return null;
  return (
    <div className={cn(!flush && 'px-5 py-4 @md:px-7', className)} data-testid={testId}>
      {children}
    </div>
  );
}

/** A row's frame: its side margins and the least height, so a page of short rows keeps one rhythm. */
export const SETTINGS_ROW = 'relative flex min-h-17 items-center justify-between px-5 py-3 @md:px-7';

/**
 * A row's name and its line of help (capped for reading, not by a percentage), and in search results
 * the section it is from. `quiet`: the row does nothing right now, so the name steps down to the
 * muted tone and the help to the subtle one. Text is never faded with opacity: the help often says
 * how to turn the row on, and must stay readable (4.5:1 in every theme).
 */
function RowLabel({
  htmlFor,
  label,
  description,
  descId,
  quiet,
  section,
  className,
}: {
  htmlFor: string;
  label: ReactNode;
  description?: ReactNode;
  descId: string;
  quiet?: boolean;
  section?: string;
  className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-[1_1_16rem] flex-col gap-0.5', className)}>
      <span className="flex flex-wrap items-baseline gap-x-2.5">
        <label htmlFor={htmlFor} className={clsx('min-w-0 text-body font-medium', quiet ? 'text-fg-muted' : 'text-fg')}>
          {label}
        </label>
        {section ? <span className="text-caption text-fg-subtle">{section}</span> : null}
      </span>
      {description ? (
        <p id={descId} className={clsx('max-w-[36rem] text-body-sm text-pretty', quiet ? 'text-fg-subtle' : 'text-fg-muted')}>
          {description}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Name and help at the start, the control at the end. Where the row has no room for both (a phone)
 * the control has a line of its own under them. `children` receives the control's id.
 */
export function SettingsRow({
  label,
  description,
  error,
  children,
  stack = false,
  dimmed,
}: {
  label: ReactNode;
  description?: ReactNode;
  error?: string | null;
  children: (ids: { id: string; describedBy?: string; invalid?: boolean }) => ReactNode;
  /** The control under the words at every width: long fields, cards to choose from. */
  stack?: boolean;
  /** The row's setting does nothing right now (its feature is off): its text steps down a tone, as a disabled SwitchRow's does. The control needs its own `disabled`, which draws it faded. */
  dimmed?: boolean;
}) {
  const id = useId();
  const found = useFound(label, description);
  if (!found.shown) return null;
  const descId = `${id}-desc`;
  const errId = `${id}-err`;
  const describedBy = [error ? errId : null, description ? descId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div data-settings-row={id} data-dimmed={dimmed || undefined} className={cn(SETTINGS_ROW, 'flex-wrap gap-x-8 gap-y-3', stack && 'py-4')}>
      <RowLabel htmlFor={id} label={label} description={description} descId={descId} quiet={dimmed} section={found.section} className={stack ? 'basis-full pe-6' : '@max-md:pe-6'} />
      {/* A control that wraps under its label still keeps to the end edge from @md (ms-auto), as
          its neighbours on one line do. */}
      <div className={clsx('flex min-w-0 max-w-full flex-col gap-1.5', stack ? 'basis-full' : '@max-md:basis-full @md:relative @md:ms-auto @md:items-end')}>
        {children({ id, describedBy, invalid: error ? true : undefined })}
        {error ? (
          <p id={errId} role="alert" className="text-body-sm text-danger">
            {error}
          </p>
        ) : null}
        {/* In a row whose control wraps, the box it is placed against is the row until @md. */}
        <RowMark rowId={id} className={stack ? MARK_CORNER : '@max-md:end-5 @max-md:top-4 @md:end-full @md:top-1/2 @md:me-2 @md:-translate-y-1/2'} />
      </div>
    </div>
  );
}

/** Matches a device whose main pointer is a finger, where a tap anywhere on a switch row toggles it. */
const COARSE_POINTER_QUERY = '(pointer: coarse)';

/**
 * A switch row: name and help, and the kit Switch at the end (a click on the name toggles it).
 * On touch the whole row is the target: a tap on the help text or the padding toggles too, since
 * the switch alone is under 44 px and people tap the row. Links and buttons inside keep their own
 * clicks, and the label and switch already toggle, so they are left to the browser.
 */
export function SwitchRow({
  label,
  description,
  checked,
  onChange,
  disabled,
  testId,
}: {
  label: ReactNode;
  description?: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  testId?: string;
}) {
  const id = useId();
  const found = useFound(label, description);
  if (!found.shown) return null;
  const onRowClick = (e: MouseEvent<HTMLDivElement>) => {
    if (disabled || !window.matchMedia?.(COARSE_POINTER_QUERY).matches) return;
    if ((e.target as Element).closest('label, a, button, input, select, textarea')) return;
    onChange(!checked);
  };
  return (
    // The row's own click is only a larger target for the switch, which stays the one control
    // for the keyboard and screen readers.
    <div data-settings-row={id} className={cn(SETTINGS_ROW, 'gap-6', !disabled && 'pointer-coarse:cursor-pointer')} onClick={onRowClick}>
      <RowLabel htmlFor={id} label={label} description={description} descId={`${id}-desc`} quiet={disabled} section={found.section} />
      <span className="relative inline-flex shrink-0">
        <Switch
          id={id}
          checked={checked}
          onCheckedChange={onChange}
          aria-describedby={description ? `${id}-desc` : undefined}
          disabled={disabled}
          data-testid={testId}
        />
        <RowMark rowId={id} />
      </span>
    </div>
  );
}

/** A quiet line inside a group (what a feature that is off would need, a server-mode note): an info icon and muted text, no control. */
export function SettingsNote({ children, testId }: { children: ReactNode; testId?: string }) {
  const finding = useFinding();
  if (finding) return null;
  return (
    <p className="flex items-start gap-2.5 px-5 py-3.5 text-body-sm text-pretty text-fg-muted @md:px-7" data-testid={testId}>
      <Info aria-hidden size={16} className="mt-0.5 shrink-0 text-fg-subtle" />
      <span className="min-w-0 max-w-[38rem]">{children}</span>
    </p>
  );
}

/**
 * Text input that keeps a local draft and commits on blur or Enter after
 * validation. Escape restores the saved value. `invalid` (from
 * `SettingsRow`'s render prop) sets aria-invalid and the danger border.
 * It wears the kit's field look (fieldClass), and `className` merges through
 * tailwind-merge, so a width such as `w-28` replaces the default `w-full`.
 */
export function CommitInput({
  value,
  onCommit,
  validate,
  id,
  describedBy,
  placeholder,
  type = 'text',
  className,
  mono,
  inputMode,
  onError,
  disabled,
  invalid,
  testId,
}: {
  value: string;
  onCommit: (v: string) => void;
  validate?: (v: string) => string | null;
  id?: string;
  describedBy?: string;
  placeholder?: string;
  type?: 'text' | 'password' | 'url' | 'number';
  className?: string;
  mono?: boolean;
  inputMode?: 'text' | 'url' | 'numeric';
  onError: (key: string | null) => void;
  disabled?: boolean;
  invalid?: boolean;
  testId?: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft === value) {
      onError(null);
      return;
    }
    const err = validate?.(draft) ?? null;
    onError(err);
    if (!err) onCommit(draft);
  };
  return (
    <input
      id={id}
      type={type}
      inputMode={inputMode}
      value={draft}
      disabled={disabled}
      placeholder={placeholder}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      autoComplete="off"
      spellCheck={false}
      data-testid={testId}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape' && draft !== value) {
          e.preventDefault();
          e.stopPropagation();
          setDraft(value);
          onError(null);
        }
      }}
      className={fieldClass('md', cn(mono && 'font-mono', className))}
    />
  );
}

/**
 * Two to four short choices side by side: the kit SegmentedControl, as wide as its words. Where they
 * do not fit (a phone, a long language) the segments share the width and their words wrap.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  id,
  disabled,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
  id?: string;
  /** The row does nothing right now: every segment is out of use. */
  disabled?: boolean;
}) {
  return (
    <SegmentedControl<T>
      id={id}
      label={label}
      value={value}
      options={disabled ? options.map((o) => ({ ...o, disabled: true })) : options}
      onChange={onChange}
      className="w-fit max-w-full"
      itemClassName="py-1 text-center text-balance break-words"
    />
  );
}

/** A slider with its value after it: one line, as wide as the row where the control has a line of its own. */
export const SLIDER_ROW = 'flex w-full items-center gap-4 @md:w-auto';
export const SLIDER_TRACK = 'min-w-0 flex-1 @md:w-40 @md:flex-none @3xl:w-56';
export const SLIDER_VALUE = 'min-w-17 shrink-0 text-end text-ui font-medium text-fg tabular';

/** A section before its settings are read: the sheet, with the shape of rows. */
export function SectionSkeleton() {
  return (
    <div role="status" aria-busy="true" className={cn(SHEET, 'flex flex-col divide-y divide-divider py-2')} data-testid="settings-loading">
      {['w-32', 'w-44', 'w-36', 'w-52', 'w-40', 'w-28'].map((width) => (
        <div key={width} className={cn(SETTINGS_ROW, 'gap-8')}>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className={cn('h-3.5 max-w-full rounded-control', width)} />
            <Skeleton className="h-3 w-72 max-w-full rounded-control opacity-60" />
          </div>
          <Skeleton className="h-8 w-14 shrink-0 rounded-control" />
        </div>
      ))}
    </div>
  );
}

export function SectionError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className={SHEET} data-testid="settings-error">
      <ErrorState error={error} onRetry={onRetry} />
    </div>
  );
}
