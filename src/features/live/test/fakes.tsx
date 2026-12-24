/**
 * Test doubles for the live feature's imports from @/ui, @/shell, @/features/player and @/features/player/remote.
 * Signatures follow C8, C11 and C16; `playItem`, `playSource` and `playOnceResolved` are spies-friendly no-ops.
 */
import { useEffect, useLayoutEffect, useRef, type ButtonHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type Ref } from 'react';
import { create } from 'zustand';

import { rpc } from '@/api/transport';
import { sameRef, type Channel, type ItemRef, type PlayerSource, type SourceKind } from '@/api/types';

// ---------------------------------------------------------------------------
// @/ui
// ---------------------------------------------------------------------------

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  icon?: ReactNode;
  loading?: boolean;
};

const VARIANT: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'bg-accent-solid text-accent-solid-fg hover:bg-accent-solid-hover',
  secondary: 'bg-surface-2 text-fg border border-edge hover:bg-surface-3',
  ghost: 'text-fg hover:bg-hover',
  danger: 'bg-danger text-white',
};

export function Button({ variant = 'secondary', size = 'md', icon, loading, className, children, disabled, ...rest }: ButtonProps) {
  const pad = size === 'sm' ? 'h-8 px-3 text-sm' : size === 'lg' ? 'h-11 px-5' : 'h-9 px-4 text-sm';
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-md font-medium focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50 ${pad} ${VARIANT[variant]} ${className ?? ''}`}
    >
      {icon}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  icon,
  className,
  size: _size,
  pressed,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: ReactNode; size?: 'sm' | 'md' | 'lg'; pressed?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      {...rest}
      className={`inline-flex size-8 items-center justify-center rounded-md text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-focus ${className ?? ''}`}
    >
      {icon}
    </button>
  );
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-lg border border-edge bg-surface text-fg shadow-2"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 className="px-5 pt-4 pb-2 text-lg font-semibold">{title}</h2>
        <div className="min-h-0 flex-1 overflow-auto px-5 pb-4">{children}</div>
        {footer ? <div className="flex justify-end gap-2 border-t border-divider px-5 py-3">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={`rounded bg-surface-3 motion-safe:animate-pulse ${className ?? ''}`} />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 p-8 text-center">
      {icon ? <div className="text-fg-subtle">{icon}</div> : null}
      <p className="font-medium text-fg">{title}</p>
      {description ? <p className="max-w-sm text-sm text-fg-muted">{description}</p> : null}
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div role="alert" className="flex flex-col items-center gap-2 p-8 text-center">
      <p className="font-medium text-danger">{message}</p>
      {onRetry ? (
        <Button size="sm" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-edge bg-surface-2 px-1.5 font-mono text-xs">{children}</kbd>;
}

export function useToast(): {
  toast(opts: {
    title: string;
    description?: string;
    variant?: 'info' | 'success' | 'error';
    action?: { label: string; onClick: () => void };
  }): void;
} {
  return {
    toast: (opts) => {
      console.info('[toast]', opts.title, opts.description ?? '');
    },
  };
}

// ---------------------------------------------------------------------------
// @/shell
// ---------------------------------------------------------------------------

export interface ShellHeader {
  title: string;
  subtitle?: string | undefined;
  /** The page has a top of its own: its title is only read out. */
  bare?: boolean;
  /** Back, in the bar. */
  back?: { label: string; onClick(): void };
  actions?: ReactNode;
  stepAside?: boolean;
  search?: {
    value: string;
    onChange: (v: string) => void;
    placeholder?: string;
    onSubmit?: (v: string) => void;
    onKeyDown?: (e: ReactKeyboardEvent<HTMLInputElement>) => void;
    label?: string;
    inputRef?: Ref<HTMLInputElement>;
    onFocus?: () => void;
    controls?: string;
    disabled?: boolean;
  };
}

const headers: ShellHeader[] = [];
/** Last non-empty header a page set (pages clear it with `{ title: '' }` on unmount). */
export function lastHeader(): ShellHeader | undefined {
  return [...headers].reverse().find((h) => h.title);
}
/** The header now on show, for HeaderSlot. */
const useHeaderStore = create<{ header: ShellHeader | null }>(() => ({ header: null }));
const recordHeader = (h: ShellHeader) => {
  headers.push(h);
  useHeaderStore.setState({ header: h });
};

/**
 * The page head's search field and actions, for a test that renders a page whose field or
 * actions live there (the guide's search): the field as the real header's SearchInput draws it
 * (its name, ref, focus and keys, Escape clearing a query), and the actions as given.
 */
export function HeaderSlot() {
  const header = useHeaderStore((s) => s.header);
  // The next test starts without this one's header (the real shell clears it with the page).
  useEffect(() => () => useHeaderStore.setState({ header: null }), []);
  const search = header?.search;
  return (
    <div data-testid="page-head">
      {header?.actions ? <div data-testid="header-actions">{header.actions}</div> : null}
      {search ? (
        <input
          ref={search.inputRef}
          type="search"
          role="searchbox"
          data-shell-search=""
          value={search.value}
          placeholder={search.placeholder}
          aria-label={search.label ?? search.placeholder}
          aria-controls={search.controls}
          disabled={search.disabled}
          onFocus={search.onFocus}
          onChange={(e) => search.onChange(e.target.value)}
          onKeyDown={(e) => {
            search.onKeyDown?.(e);
            if (e.defaultPrevented) return;
            if (e.key === 'Enter') search.onSubmit?.(search.value);
            if (e.key === 'Escape' && search.value) {
              e.stopPropagation();
              search.onChange('');
            }
          }}
        />
      ) : null}
    </div>
  );
}

export function useShell(): { setHeader(h: ShellHeader): void; setContextPanel(node: ReactNode | null): void } {
  return { setHeader: recordHeader, setContextPanel: () => undefined };
}

export function useShellHeader(h: ShellHeader, deps: readonly unknown[]): void {
  // h is rebuilt each render; deps decide when to push it.
  useLayoutEffect(() => recordHeader(h), [...deps]);
}

export interface Command {
  id: string;
  title: string;
  group: string;
  shortcut?: string;
  keywords?: string[];
  run(): void;
}

export function registerCommands(_cmds: Command[]): () => void {
  return () => undefined;
}

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName);
}

function matchesCombo(combo: string, e: KeyboardEvent): boolean {
  const parts = combo.toLowerCase().split('+');
  const key = parts.pop() ?? '';
  const mod = parts.includes('mod');
  if (mod !== (e.ctrlKey || e.metaKey)) return false;
  if (parts.includes('shift') !== e.shiftKey && key !== '?') return false;
  if (parts.includes('alt') !== e.altKey) return false;
  if (key === 'digit') return /^[0-9]$/.test(e.key);
  if (key === 'space') return e.key === ' ';
  return e.key.toLowerCase() === key;
}

export function useShortcut(
  combo: string,
  handler: (e: KeyboardEvent) => void,
  opts: { description: string; area: string; enabled?: boolean; allowInInput?: boolean },
): void {
  const ref = useRef(handler);
  ref.current = handler;
  const enabled = opts.enabled ?? true;
  const allowInInput = opts.allowInInput ?? false;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (!allowInInput && isTypingTarget(e.target)) return;
      if (matchesCombo(combo, e)) ref.current(e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [combo, enabled, allowInInput]);
}

// ---------------------------------------------------------------------------
// @/features/player
// ---------------------------------------------------------------------------

export type PlayerMode = 'inline' | 'embedded-mpv' | 'external' | 'radio';
export interface PlayerState {
  source?: PlayerSource;
  mode: PlayerMode;
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'error';
  error?: string;
  isFullscreen: boolean;
  dock: 'stage' | 'mini' | 'hidden';
  volume: number;
  muted: boolean;
  positionSeconds: number;
  durationSeconds?: number;
  queue: PlayerSource[];
  zapContext?: { sourceId: string; categoryId?: string };
  play(source: PlayerSource, opts?: PlayOpts): Promise<void>;
  stop(): void;
}
type PlayOpts = { queue?: PlayerSource[]; mode?: PlayerMode; externalPlayer?: 'mpv' | 'vlc' };

export const usePlayerStore = create<PlayerState>((set) => ({
  mode: 'inline',
  status: 'idle',
  isFullscreen: false,
  dock: 'hidden',
  volume: 1,
  muted: false,
  positionSeconds: 0,
  queue: [],
  // As the real store: an external play opens the chosen player (MPV by default) and hands the stage to it.
  async play(source, opts) {
    recorded.play.push({ source, opts });
    const mode = opts?.mode ?? 'inline';
    set({ source, mode, queue: opts?.queue ?? [], status: 'loading', error: undefined, dock: mode === 'external' ? 'hidden' : 'stage' });
    if (mode !== 'external') return;
    try {
      await rpc('player.openExternal', { player: opts?.externalPlayer ?? 'mpv', source });
      set({ status: 'playing' });
    } catch (err) {
      set({ status: 'error', error: err instanceof Error ? err.message : String(err), dock: 'stage' });
    }
  },
  stop() {
    set({ source: undefined, status: 'idle', error: undefined, queue: [], dock: 'hidden', mode: 'inline' });
  },
}));

/** Recorded calls, for assertions. */
export const recorded = {
  playItem: [] as PlayItemArgs[],
  playSource: [] as PlayerSource[],
  /** What was playing already and only went on (`playOnceResolved` with `goOn`). */
  wentOn: [] as Omit<PlayerSource, 'url' | 'kind'>[],
  play: [] as { source: PlayerSource; opts?: PlayOpts }[],
};

export async function playSource(source: PlayerSource): Promise<void> {
  recorded.playSource.push(source);
  usePlayerStore.setState({ source, status: 'loading' });
}

/** As the store's: asks for the address unless `goOn` and it plays already. What it then plays is in `recorded.playSource`. */
export async function playOnceResolved(item: Omit<PlayerSource, 'url' | 'kind'>, resolve: () => Promise<PlayerSource>, opts: { goOn?: boolean } = {}): Promise<void> {
  const { source } = usePlayerStore.getState();
  if (opts.goOn && source?.ref && item.ref && sameRef(source.ref, item.ref) && source.catchupProgramStart === item.catchupProgramStart) {
    recorded.wentOn.push(item);
    return;
  }
  await playSource(await resolve());
}

type PlayItemArgs = {
  ref: ItemRef;
  episodeId?: string;
  title: string;
  subtitle?: string;
  posterUrl?: string;
  isLive: boolean;
  isRadio?: boolean;
  sourceKind: SourceKind;
  categoryId?: string;
  channel?: Channel;
};

export async function playItem(args: PlayItemArgs): Promise<void> {
  recorded.playItem.push(args);
  usePlayerStore.setState({
    source: {
    url: '',
    kind: 'hls',
    title: args.title,
    subtitle: args.subtitle,
    posterUrl: args.posterUrl,
    ref: args.ref,
    isLive: args.isLive,
    isRadio: args.isRadio ?? false,
    },
  });
}

export function useChannelZap(): { up(): void; down(): void; selectNumber(n: number): void } {
  return {
    up: () => undefined,
    down: () => undefined,
    selectNumber: (n) => {
      const ctx = usePlayerStore.getState().zapContext;
      if (ctx) void rpc('catalog.channelByNumber', { sourceId: ctx.sourceId, number: n });
    },
  };
}

export const remoteClaims = { count: 0 };
export function claimRemoteChannelCommands(): () => void {
  remoteClaims.count++;
  return () => {
    remoteClaims.count--;
  };
}

export function PlayerStage({ className, children }: { className?: string; children?: ReactNode }) {
  const source = usePlayerStore((s) => s.source);
  return (
    <div data-testid="player-stage" className={`bg-black ${className ?? ''}`}>
      {source ? null : children}
    </div>
  );
}

export function RadioPlayer({ className }: { className?: string; variant?: 'stage' | 'compact' }) {
  return <div data-testid="radio-player" className={className} />;
}
