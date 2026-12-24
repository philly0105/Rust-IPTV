import i18next from 'i18next';
import { CircleAlert, RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { isDesktop, RpcError } from '@/api/transport';
import type { RpcErrorCode } from '@/api/types';

import { Button } from './Button';
import { cn } from './cn';

export interface EmptyStateProps {
  /** Icon element, e.g. `<Tv />`. EmptyState sizes it (32 px on a page, 22 px inline), whatever size it was given. */
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Primary next step, usually a Button or link. */
  action?: ReactNode;
  className?: string;
  /** `page` centers in the available space; `inline` is compact for rails and panels. */
  size?: 'page' | 'inline';
}

export function EmptyState({ icon, title, description, action, className, size = 'page' }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center',
        size === 'page' ? 'min-h-[20rem] gap-3 px-6 py-16' : 'gap-2 px-4 py-8',
        className,
      )}
    >
      {/* The icon stands bare, large and thin: a plain sign for the place, not one more button. */}
      {icon && (
        <div aria-hidden className={cn('flex items-center justify-center text-fg-muted', size === 'page' ? '[&>svg]:size-8' : '[&>svg]:size-5.5')}>
          {icon}
        </div>
      )}
      {/*
        overflow-wrap:anywhere (not break-word): it also lowers the min-content width, so a long
        unbroken string (a pasted URL as the search query) wraps inside the column instead of
        widening this shrink-to-fit block past the window edge.
      */}
      <div className="flex max-w-120 flex-col gap-2 [overflow-wrap:anywhere]">
        <h2 className={size === 'page' ? 'text-title' : 'text-title-sm'}>{title}</h2>
        {description && <p className={cn('text-balance text-fg-muted', size === 'page' ? 'text-body' : 'text-body-sm')}>{description}</p>}
      </div>
      {action && (
        <div data-empty-actions="" className={cn('flex flex-wrap items-center justify-center gap-2.5', size === 'page' ? 'mt-3' : 'mt-1')}>
          {action}
        </div>
      )}
    </div>
  );
}

/** i18n key (common namespace) of the next-step hint for each error code. */
export const ERROR_HINT_KEYS: Record<RpcErrorCode, string> = {
  network: 'errorHintNetwork',
  timeout: 'errorHintTimeout',
  auth: 'errorHintAuth',
  not_found: 'errorHintNotFound',
  invalid: 'errorHintInvalid',
  unsupported: 'errorHintUnsupported',
  conflict: 'errorHintConflict',
  io: 'errorHintIo',
  db: 'errorHintDb',
  internal: 'errorHintInternal',
  engine_missing: 'errorHintEngineMissing',
  server: 'errorHintServer',
};

/** i18n key (common namespace) of the short title for each error code. */
export const ERROR_TITLE_KEYS: Record<RpcErrorCode, string> = {
  network: 'errorTitleNetwork',
  timeout: 'errorTitleTimeout',
  auth: 'errorTitleAuth',
  not_found: 'errorTitleNotFound',
  invalid: 'errorTitleInvalid',
  unsupported: 'errorTitleUnsupported',
  conflict: 'errorTitleConflict',
  io: 'errorTitleIo',
  db: 'errorTitleDb',
  internal: 'errorTitleInternal',
  engine_missing: 'errorTitleEngineMissing',
  server: 'errorTitleServer',
};

export interface ErrorStateProps {
  error: unknown;
  onRetry?: () => void;
  /** Extra action next to Retry (e.g. a link to source settings). */
  action?: ReactNode;
  className?: string;
  size?: 'page' | 'inline';
  /** Overrides the code-derived title. */
  title?: ReactNode;
  /**
   * Overrides the code-derived next-step hint, for callers that know where the data lives
   * (local library vs provider). The unreachable-server hint still wins: it is more specific.
   */
  hint?: ReactNode;
  /** A retry is in flight: Retry shows a spinner and ignores presses (focus stays on it). */
  retrying?: boolean;
}

/**
 * True when the transport could not reach the app's own server (web mode `fetch` failed).
 * transport.ts marks these with `details.transport === 'unreachable'`.
 */
export function isServerUnreachable(err: RpcError): boolean {
  const d = err.details;
  return err.code === 'network' && typeof d === 'object' && d !== null && (d as { transport?: unknown }).transport === 'unreachable';
}

/**
 * The i18n key of the next-step hint for `err`. An unreachable app server says so. In the
 * browser, "unsupported" is about the browser build and external players are not offered, so
 * the hint stops at what is not supported (FW-ERROR-HINT-LEAD).
 */
function hintKey(err: RpcError): string {
  if (isServerUnreachable(err)) return 'errorHintServerUnreachable';
  if (err.code === 'unsupported' && !isDesktop) return 'errorHintUnsupportedWeb';
  // In the browser there is no app to restart, and a backup restore is too much for what is
  // usually a passing lock: reload, then restart the server.
  if (err.code === 'db' && !isDesktop) return 'errorHintDbWeb';
  return ERROR_HINT_KEYS[err.code] ?? 'errorHintInternal';
}

/**
 * Description for an error toast. For an error from the core, the translated next step for its
 * code leads, and the raw message (the core's English text, a browser error) follows in small
 * print for support. An error the UI raised itself (a plain Error, often already translated,
 * such as "That download is not a file") says what went wrong in its own words: its message
 * leads and no code hint is guessed (FW-ERROR-HINT-LEAD). `redact` strips credentials from the
 * raw text where it may carry a provider URL.
 */
export function errorDescription(error: unknown, redact?: (text: string) => string): ReactNode {
  const err = RpcError.from(error);
  const raw = (redact ? redact(err.message) : err.message).trim();
  if (error instanceof Error && !(error instanceof RpcError) && raw) {
    return (
      <span dir="auto" data-error-message="">
        {raw}
      </span>
    );
  }
  const hint = i18next.t(hintKey(err), { ns: 'common' });
  return (
    <>
      {hint}
      {raw && raw !== hint && (
        <span className="mt-0.5 block text-xs break-words text-fg-subtle" dir="auto" data-error-message="">
          {raw}
        </span>
      )}
    </>
  );
}

/**
 * Renders a translated title and next-step hint chosen by an RpcError's code. The raw message,
 * usually the core's English text, sits in a folded details disclosure with the code, so the
 * translated text leads in every language.
 */
export function ErrorState({ error, onRetry, action, className, size = 'page', title, hint, retrying = false }: ErrorStateProps) {
  const { t } = useTranslation('common');
  const err = RpcError.from(error);
  const unreachable = isServerUnreachable(err);
  // Asking again cannot bring back something that is not there.
  const retry = err.code === 'not_found' ? undefined : onRetry;
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center text-center',
        size === 'page' ? 'min-h-[20rem] gap-3 px-6 py-16' : 'gap-2 px-4 py-6',
        className,
      )}
    >
      <div aria-hidden className="flex items-center justify-center text-danger">
        <CircleAlert size={size === 'page' ? 32 : 22} />
      </div>
      <div className="flex max-w-120 flex-col gap-2">
        <h2 className={size === 'page' ? 'text-title' : 'text-title-sm'}>{title ?? t(ERROR_TITLE_KEYS[err.code] ?? 'errorTitleInternal')}</h2>
        {unreachable && <p className={cn('break-words text-fg-muted', size === 'page' ? 'text-body' : 'text-body-sm')}>{t('errorBodyServerUnreachable')}</p>}
        <p className={cn('text-balance text-fg-muted', size === 'page' ? 'text-body' : 'text-body-sm')}>
          {unreachable ? t('errorHintServerUnreachable') : (hint ?? t(hintKey(err)))}
        </p>
        {/* The code and raw message are what support asks for; they stay folded away so the translated text leads. */}
        <details className="text-xs text-fg-subtle">
          <summary className="cursor-pointer rounded-sm hover:text-fg-muted active:text-fg">{t('errorTechnicalDetails')}</summary>
          <p className="mt-1" data-error-code={err.code}>
            {t('errorCode', { code: err.code })}
          </p>
          {err.message && (
            <p className="mt-1 font-mono break-words" dir="auto" data-error-message="">
              {err.message}
            </p>
          )}
        </details>
      </div>
      {(retry || action) && (
        <div className={cn('flex flex-wrap items-center justify-center gap-2.5', size === 'page' ? 'mt-3' : 'mt-1')}>
          {retry && (
            <Button
              // Inside a page or a dialog, the white button is that place's own.
              variant={size === 'page' ? 'primary' : 'secondary'}
              size={size === 'page' ? 'md' : 'sm'}
              icon={<RotateCw size={16} aria-hidden />}
              loading={retrying}
              onClick={retry}
            >
              {t('retry')}
            </Button>
          )}
          {action}
        </div>
      )}
    </div>
  );
}
