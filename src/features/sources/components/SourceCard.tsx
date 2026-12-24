import { ArrowDown, ArrowUp, CalendarClock, CircleAlert, EyeOff, GripVertical, IdCard, Pencil, RefreshCw, Trash2, TriangleAlert } from 'lucide-react';
import { memo, useId, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import type { AccountStatus, ScheduleEntry } from '@/api/rpc';
import type { Source, SourceKind } from '@/api/types';

import { sourceHomePath } from '@/shell/railLinks';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { Button, Menu, SHEET, TOUCH_BAND, Tooltip, cn, type MenuItem } from '@/ui';
import { connections, connectionsFull, expiryState } from '../lib/account';
import { absoluteTime, formatCount, formatDate, formatStatCount, relativeTime } from '../lib/format';
import { useSourceGuide } from '../lib/epgRefresh';
import { isTextSource, sourceHost, sourceOrigin } from '../lib/origin';
import { isRunningPhase, useImportProgressStore, useSourceProgress } from '../lib/progress';
import { redactText } from '../lib/redact';
import { SOURCE_ERROR_KEYS, classifySourceError, sourceErrorDetail, splitErrorText } from '../lib/sourceError';
import { radioCount, statKeysOf, type FactColumns, type StatKey } from '../lib/stats';
import { hasAccountInfo } from './AccountPanel';
import { GuideProgressView } from './GuideProgressView';
import { ImportProgressView } from './ImportProgressView';
import { TechnicalDetails } from './parts';
import { SourceMonogram } from './SourceMonogram';

/**
 * Phone widths: the sheet keeps one action button, More, beside the name, and the others move into
 * its menu; three 44 px touch targets there would leave the name a few letters.
 */
const PHONE_QUERY = '(max-width: 639.98px)';

const KIND_SHORT: Record<SourceKind, string> = { m3u: 'kindM3uShort', xtream: 'kindXtreamShort', stalker: 'kindStalkerShort' };

/** The counts by the names their places have in the bar. */
const STAT_LABEL: Record<StatKey, string> = { channels: 'live:channels', radio: 'shell:railRadio', movies: 'shell:railMovies', series: 'shell:railSeries' };

/**
 * The error text grows from a 12rem basis, so on a narrow card the buttons wrap
 * below it. With `flex-1` (basis 0) everything fit on one line and the text was
 * squeezed to a column a few letters wide at 390 px (L4-settings-3).
 */
const ERROR_TEXT = 'min-w-0 grow basis-48 text-fg';

/**
 * The failed-refresh line: a translated message keyed by the error's category,
 * with the core's raw (English, OS-level) text behind a disclosure. Errors the
 * app does not recognise keep the raw text in view, since it is the only detail.
 */
export function SourceErrorText({ source }: { source: Source }) {
  const { t } = useTranslation('sources');
  const raw = source.lastError ?? '';
  const info = classifySourceError(raw, source.lastErrorCode);
  // The core may split its text into a plain message and a technical detail (B8's unreadable reply).
  const split = splitErrorText(sourceErrorDetail(raw));
  const plain = redactText(split.plain);
  const detail = redactText(split.detail ?? split.plain);
  // The classified code, for support and the README's "Error code: X" (C10).
  const codeLine = source.lastErrorCode ? (
    <p data-testid="source-error-code">{t('common:errorCode', { code: source.lastErrorCode })}</p>
  ) : null;
  if (info.kind === 'unknown') {
    return (
      <div className={ERROR_TEXT}>
        <p className="break-words">
          <span className="font-semibold">{t('lastRefreshFailed')}</span>{' '}
          <span className="text-fg-muted" data-testid="source-error-plain">
            {plain}
          </span>
        </p>
        {codeLine || split.detail ? (
          <TechnicalDetails className="mt-1">
            {split.detail ? <p data-testid="source-error-detail">{detail}</p> : null}
            {codeLine}
          </TechnicalDetails>
        ) : null}
      </div>
    );
  }
  const host = info.host ?? sourceHost(source) ?? t('sourceErrorHostFallback');
  // Sign-in advice names what this kind of source signs in with.
  const key = info.kind === 'auth' ? `sourceErrorAuth_${source.kind}` : SOURCE_ERROR_KEYS[info.kind];
  return (
    <div className={ERROR_TEXT}>
      <p className="break-words">
        <span className="font-semibold">{t('lastRefreshFailed')}</span>{' '}
        <span className="text-fg-muted" data-testid="source-error-message" data-kind={info.kind}>
          {t(key, { host })}
        </span>
      </p>
      <TechnicalDetails className="mt-1">
        <p data-testid="source-error-detail">{detail}</p>
        {codeLine}
      </TechnicalDetails>
    </div>
  );
}

export interface SourceCardProps {
  source: Source;
  index: number;
  total: number;
  refreshing: boolean;
  dragging: boolean;
  dropTarget: 'before' | 'after' | null;
  onRefresh: (s: Source) => void;
  onEdit: (s: Source) => void;
  /** Opens the subscription details (Xtream and Stalker only). */
  onAccount?: (s: Source) => void;
  /** Opens the source's hidden and renamed channels, with Reset all edits (SS-3). */
  onChannelEdits?: (s: Source) => void;
  onRemove: (s: Source) => void;
  /** Stops the running import or refresh (C8). */
  onCancelImport?: (id: string) => void;
  /** False while the list is sorted or filtered: order only changes in the manual view. */
  reorderable?: boolean;
  /** `menu`: moved from the card's menu, which takes focus back; else its grip keeps it. */
  onMove: (id: string, to: number, from?: 'menu') => void;
  onDragStart: (id: string, e: DragEvent<HTMLElement>) => void;
  onDragOver: (id: string, e: DragEvent<HTMLElement>) => void;
  onDrop: (id: string, e: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  /** Cached subscription status (Xtream and Stalker). */
  account?: AccountStatus | null;
  /** `accountExpiryWarnDays`; 0 turns the warning before the end off. */
  warnDays?: number;
  /** When the scheduled refresh runs next; absent when the source is not scheduled. */
  schedule?: ScheduleEntry;
  /**
   * The facts every card in the list has a column for (factColumnsOf), so they line up down the
   * list. Without them the card shows only its own.
   */
  columns?: FactColumns;
}

/**
 * "Next refresh in 4 hours", or "Retrying in 30 minutes" after a failure. A time already
 * passed reads as soon: the scheduler checks every 10 minutes.
 */
function nextRefreshText(entry: ScheduleEntry, lang: string, t: (k: string, o?: Record<string, unknown>) => string, now: number = Date.now()): string | undefined {
  const at = Date.parse(entry.nextRefreshAt);
  if (Number.isNaN(at)) return undefined;
  if (at <= now + 60_000) return t('nextRefreshSoon');
  const when = relativeTime(entry.nextRefreshAt, lang, now);
  return when ? t(entry.retrying ? 'nextRefreshRetry' : 'nextRefreshIn', { when }) : undefined;
}

interface FactProps {
  label: string;
  /** Nothing to say here (a count of none, a column another source needs): quiet, and left out on a narrow card. */
  quiet?: boolean;
  title?: string;
  children: ReactNode;
  'data-testid'?: string;
  'data-stat'?: StatKey;
  'data-empty'?: '';
}

/** One fact: a small name over its value. */
function Fact({ label, quiet = false, children, ...rest }: FactProps) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-0.5', quiet && '@max-3xl:hidden')} {...rest}>
      <dt className="truncate text-caption text-fg-subtle">{label}</dt>
      <dd className={cn('flex min-w-0 flex-col items-start gap-0.5 text-ui font-medium tabular', quiet ? 'text-fg-subtle' : 'text-fg')}>{children}</dd>
    </div>
  );
}

/** The actions keep their words where the card is wide enough; below that, the icon stands for them. */
const ICON_ONLY = '@max-4xl:w-9 @max-4xl:px-0';

/** The small line under a fact's value. */
const UNDER = 'text-caption font-normal text-pretty text-fg-muted';

/** The subscription's end, its trial mark and, when it is near or past, a warning that needs no color to be read. */
function SubscriptionFact({ status, warnDays }: { status: AccountStatus; warnDays: number }) {
  const { t, i18n } = useTranslation('sources');
  const lang = i18n.language;
  const state = expiryState(status, warnDays);
  const date = 'expDate' in state ? formatDate(state.expDate, lang) : undefined;
  const at = 'expDate' in state ? absoluteTime(state.expDate, lang) : undefined;
  return (
    <Fact label={t('sourceSubscription')}>
      {state.kind === 'expired' ? (
        <span className="flex items-center gap-1.5 text-danger" title={at && t('accountExpiredOn', { date: at })} data-testid="account-badge-expired">
          <CircleAlert aria-hidden size={16} className="shrink-0" />
          {t('accountBadgeExpired')}
        </span>
      ) : state.kind === 'expiring' ? (
        <span className="flex items-center gap-1.5 text-warning" title={at && t('accountExpiresOn', { date: at })} data-testid="account-badge-expiring">
          <TriangleAlert aria-hidden size={16} className="shrink-0" />
          {t('accountBadgeExpires', { when: relativeTime(state.expDate, lang) ?? '' })}
        </span>
      ) : (
        <span title={at && t('accountExpiresOn', { date: at })}>{date ?? t(state.kind === 'ok' ? 'accountNoExpiry' : 'accountUnknown')}</span>
      )}
      {date && (state.kind === 'expired' || state.kind === 'expiring') ? <span className={UNDER}>{date}</span> : null}
      {status.isTrial ? (
        <span className={UNDER} data-testid="account-badge-trial">
          {t('accountTrial')}
        </span>
      ) : null}
    </Fact>
  );
}

/**
 * One source on a sheet of its own: its mark, name and where it comes from, with what can be done
 * with it at the end; under them the plain facts, each in the list's shared column; and at the
 * foot whatever it needs a word about: an import that runs, a refresh that failed and what to do,
 * a subscription that ends, a guide that loads.
 *
 * Memoised (VD-5): its import progress and cancel state come from the progress store per source,
 * and its handlers take the source (or its id), so the page can pass the same functions to every
 * card. An import event then re-renders only the card it is about.
 */
export const SourceCard = memo(function SourceCard(props: SourceCardProps) {
  const { source: s, index, total, refreshing, reorderable = true, account, warnDays = 0 } = props;
  const { t, i18n } = useTranslation('sources');
  const progress = useSourceProgress(s.id);
  const cancelling = useImportProgressStore((st) => st.cancelling[s.id] === true);
  const lang = i18n.language;
  const busy = refreshing || isRunningPhase(progress?.phase);
  // A cancelled run lingers briefly (LINGER_MS) in place of the error strip: the old catalog and its error are unchanged.
  const cancelled = !busy && progress?.phase === 'cancelled';
  const guide = useSourceGuide(s.epg);
  // Names the source for the error strip's buttons: several cards can show "Try again" at once.
  const nameId = useId();
  const text = isTextSource(s);
  // One card has nowhere to move: no grip, and Alt+Arrow does nothing.
  const canMove = reorderable && total > 1;
  const phone = useMediaQuery(PHONE_QUERY);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // Alt+Arrow anywhere on the card, or plain arrows on the grip, move it.
    const onGrip = (e.target as HTMLElement).dataset.grip === 'true';
    if (!canMove || !(e.altKey || onGrip)) return;
    if (e.key === 'ArrowUp' && index > 0) {
      e.preventDefault();
      props.onMove(s.id, index - 1);
    } else if (e.key === 'ArrowDown' && index < total - 1) {
      e.preventDefault();
      props.onMove(s.id, index + 1);
    } else if (onGrip && e.key === 'Home' && index > 0) {
      e.preventDefault();
      props.onMove(s.id, 0);
    } else if (onGrip && e.key === 'End' && index < total - 1) {
      e.preventDefault();
      props.onMove(s.id, total - 1);
    }
  };

  // `channelCount` is live channels only; radio gets its own column when some source has any.
  const radio = radioCount(s);
  const counts: Record<StatKey, number> = { channels: s.channelCount, radio, movies: s.movieCount, series: s.seriesCount };
  const own = statKeysOf(s);
  // Never imported (a first import that failed or still runs): no count is known yet, so every
  // column is a dash rather than "0", which reads as an empty provider.
  const imported = Boolean(s.lastRefreshAt);
  const conns = connections(account);
  const full = connectionsFull(conns);
  const expiry = expiryState(account, warnDays);
  const columns = props.columns ?? { counts: own, subscription: Boolean(account), connections: conns !== null };

  const refreshed = relativeTime(s.lastRefreshAt, lang);
  const failed = s.lastError ? relativeTime(s.lastErrorAt, lang) : undefined;
  // Under a minute, "Updated: now" and "Failed now" read like commands.
  const justNow = (iso: string | undefined) => {
    const at = iso ? Date.parse(iso) : NaN;
    return Math.abs(Date.now() - at) < 60_000;
  };
  const next = s.autoRefresh && props.schedule && !busy ? nextRefreshText(props.schedule, lang, t) : undefined;

  const origin = sourceOrigin(s, t);
  const refreshLabel = t(text ? 'reimportSource' : 'refreshSource', { name: s.name });
  const removeLabel = t('lists:removeNamed', { name: s.name });
  const menu: MenuItem[] = [];
  if (phone) {
    // Plain verbs, as the menu's other items: the sheet's header names the source once.
    menu.push({ id: 'refresh', label: t(text ? 'reimport' : 'refresh'), icon: <RefreshCw aria-hidden size={18} />, disabled: busy, onSelect: () => props.onRefresh(s) });
    menu.push({ id: 'edit', label: t('common:edit'), icon: <Pencil aria-hidden size={18} />, onSelect: () => props.onEdit(s) });
  }
  if (hasAccountInfo(s) && props.onAccount) {
    menu.push({ id: 'account', label: t('accountMenu'), icon: <IdCard aria-hidden size={18} />, onSelect: () => props.onAccount?.(s) });
  }
  // Renamed channels have no other way back to their provider's names in bulk.
  if (props.onChannelEdits && (s.channelCount > 0 || radio > 0)) {
    menu.push({ id: 'edits', label: t('channelEditsMenu'), icon: <EyeOff aria-hidden size={18} />, onSelect: () => props.onChannelEdits?.(s) });
  }
  if (canMove) {
    if (menu.length > 0) menu.push({ id: 'sep-move', type: 'separator' });
    menu.push({ id: 'up', label: t('library:rowMoveUp'), icon: <ArrowUp aria-hidden size={18} />, disabled: index === 0, onSelect: () => props.onMove(s.id, index - 1, 'menu') });
    menu.push({ id: 'down', label: t('library:rowMoveDown'), icon: <ArrowDown aria-hidden size={18} />, disabled: index === total - 1, onSelect: () => props.onMove(s.id, index + 1, 'menu') });
  }
  if (phone) {
    if (menu.length > 0) menu.push({ id: 'sep', type: 'separator' });
    menu.push({ id: 'remove', label: t('removeMenu'), icon: <Trash2 aria-hidden size={18} />, danger: true, disabled: busy, onSelect: () => props.onRemove(s) });
  }

  // Up to seven short columns; the counts are narrow, the dates want more.
  const template = [...columns.counts.map(() => 'minmax(0,0.8fr)'), 'minmax(0,1.5fr)', ...(columns.subscription ? ['minmax(0,1.5fr)'] : []), ...(columns.connections ? ['minmax(0,1.1fr)'] : [])].join(' ');
  /** The strips at the foot start where the name does, from the width that has room for it. */
  const strip = 'px-5 py-4 @2xl:pe-7 @2xl:ps-24';

  return (
    <li
      data-testid="source-card"
      data-source-id={s.id}
      onKeyDown={onKeyDown}
      onDragOver={(e) => props.onDragOver(s.id, e)}
      onDrop={(e) => props.onDrop(s.id, e)}
      className={cn(SHEET, 'group/card relative', props.dragging && 'opacity-50')}
    >
      {props.dropTarget ? (
        <span
          aria-hidden
          className={cn('pointer-events-none absolute inset-x-7 h-1 rounded-full bg-accent-solid', props.dropTarget === 'before' ? '-top-2.5' : '-bottom-2.5')}
        />
      ) : null}
      {canMove ? (
        // The instructions ride on the grip (its tooltip and #sources-reorder-help), not on a line above the list.
        <Tooltip content={t('reorderHint')} describe={false} side="inline-end">
          <button
            type="button"
            draggable
            data-grip="true"
            onDragStart={(e) => props.onDragStart(s.id, e)}
            onDragEnd={props.onDragEnd}
            aria-label={t('reorderHandle', { name: s.name, position: index + 1, total })}
            aria-describedby="sources-reorder-help"
            // Not on touch screens, which cannot drag it: the menu moves the card there.
            className="absolute start-1 top-7 hidden h-11 w-6 cursor-grab items-center justify-center rounded-sm text-fg-subtle opacity-0 hover:text-fg focus-visible:opacity-100 active:cursor-grabbing group-hover/card:opacity-100 motion-safe:transition-opacity @2xl:pointer-fine:flex"
          >
            <GripVertical aria-hidden size={18} />
          </button>
        </Tooltip>
      ) : null}

      <div className="flex flex-col gap-4 px-5 py-5 @2xl:px-7 @2xl:py-6">
        <div className="flex items-center gap-4">
          <SourceMonogram source={s} className="size-13 rounded-2xl text-ui" />
          <div className="flex min-w-0 flex-1 flex-col">
            <h3 className="flex min-w-0 text-title-sm">
              <Link
                to={sourceHomePath(s)}
                id={nameId}
                dir="auto"
                title={s.name}
                className={cn('-my-0.5 min-w-0 rounded-xs py-0.5 text-fg underline-offset-4 hover:underline', TOUCH_BAND)}
                data-testid="source-name"
              >
                {/* The name is cut in a box of its own: the link's would cut its reach for a finger. */}
                <span className="block truncate">{s.name}</span>
              </Link>
            </h3>
            <p className="flex min-w-0 items-baseline text-body-sm text-fg-muted">
              <span className="shrink-0" data-testid="source-kind">
                {/* A narrow card keeps the room for the address. */}
                <span aria-hidden className="@2xl:hidden">
                  {t(KIND_SHORT[s.kind])}
                </span>
                <span className="@max-2xl:sr-only">{t(`kindLabel_${s.kind}`)}</span>
              </span>
              {origin ? (
                <>
                  <span aria-hidden className="px-1.5 text-fg-subtle">
                    ·
                  </span>
                  <span className="sr-only">, </span>
                  {/* A file has the direction of its name; a login at a host is the page's own sentence. */}
                  <span className="min-w-0 truncate" dir={s.kind === 'm3u' ? 'auto' : undefined} title={origin} data-testid="source-origin">
                    {origin}
                  </span>
                </>
              ) : null}
            </p>
          </div>

          {/* The same places on every card, so the actions line up down the list (one on a phone). */}
          <div className="-me-1.5 flex shrink-0 items-center gap-2" data-testid="source-actions">
            {phone ? null : (
              <>
                <Button
                  size="sm"
                  className={ICON_ONLY}
                  aria-label={refreshLabel}
                  title={refreshLabel}
                  icon={<RefreshCw aria-hidden size={16} className={cn(busy && 'motion-safe:animate-spin')} />}
                  disabled={busy}
                  onClick={() => props.onRefresh(s)}
                  data-testid="source-refresh"
                >
                  <span className="hidden @4xl:inline">{t(text ? 'reimport' : 'refresh')}</span>
                </Button>
                <Button
                  size="sm"
                  className={ICON_ONLY}
                  aria-label={t('editSource', { name: s.name })}
                  title={t('editSource', { name: s.name })}
                  icon={<Pencil aria-hidden size={16} />}
                  onClick={() => props.onEdit(s)}
                  data-testid="source-edit"
                >
                  <span className="hidden @4xl:inline">{t('common:edit')}</span>
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  className={ICON_ONLY}
                  aria-label={removeLabel}
                  title={removeLabel}
                  icon={<Trash2 aria-hidden size={16} />}
                  disabled={busy}
                  onClick={() => props.onRemove(s)}
                  data-testid="source-remove"
                >
                  <span className="hidden @4xl:inline">{t('removeMenu')}</span>
                </Button>
              </>
            )}
            {menu.length > 0 ? <Menu label={t('moreActionsFor', { name: s.name })} items={menu} sheetHeader={{ title: s.name }} /> : null}
          </div>
        </div>

        {/* Each fact in the list's shared column; two abreast on a phone, and only those with something to say. */}
        <dl
          className="grid grid-cols-2 gap-x-5 gap-y-3.5 @lg:grid-cols-3 @2xl:ps-17 @3xl:grid-cols-(--facts)"
          style={{ '--facts': template } as Record<string, string>}
          data-testid="source-stats"
        >
          {columns.counts.map((key) => {
            const has = imported && own.includes(key);
            const exact = formatCount(counts[key], lang);
            const short = formatStatCount(counts[key], lang);
            return (
              <Fact
                key={key}
                label={t(STAT_LABEL[key])}
                quiet={!has || (counts[key] === 0 && key !== 'channels')}
                title={has && short !== exact ? exact : undefined}
                data-testid="source-stat"
                data-stat={key}
                data-empty={has ? undefined : ''}
              >
                {has && short === exact ? (
                  exact
                ) : has ? (
                  <>
                    <span aria-hidden>{short}</span>
                    <span className="sr-only">{exact}</span>
                  </>
                ) : (
                  <>
                    {/* Nothing imported yet: no count to give (the next column or the error says why). */}
                    <span aria-hidden>–</span>
                    {imported ? <span className="sr-only">{exact}</span> : null}
                  </>
                )}
              </Fact>
            );
          })}
          <Fact label={t('sourceUpdated')}>
            {/* With an error and no good refresh yet, "Not refreshed yet" beside the error reads as a contradiction. */}
            {refreshed || !s.lastError ? (
              <span className="first-letter:uppercase" title={absoluteTime(s.lastRefreshAt, lang)} data-testid="source-refreshed">
                {refreshed ? (justNow(s.lastRefreshAt) ? t('justNow') : refreshed) : t('neverRefreshed')}
              </span>
            ) : null}
            {failed ? (
              <span className={cn(refreshed && UNDER, 'text-danger')} title={absoluteTime(s.lastErrorAt, lang)} data-testid="source-failed-at">
                {justNow(s.lastErrorAt) ? t('failedJustNow') : t('failedAgo', { when: failed })}
              </span>
            ) : null}
            {next ? (
              <span className={UNDER} title={absoluteTime(props.schedule?.nextRefreshAt, lang)} data-testid="source-next-refresh">
                {next}
              </span>
            ) : null}
            {/* A refresh on its own is the default, so the card names the exception. Pasted text has no choice. */}
            {!s.autoRefresh && !text ? (
              <span className={UNDER} data-testid="source-manual-refresh">
                {t('manualRefreshBadge')}
              </span>
            ) : null}
          </Fact>
          {account ? <SubscriptionFact status={account} warnDays={warnDays} /> : null}
          {conns ? (
            <Fact label={t('accountConnections')} title={full ? t('accountConnectionsFullHint') : undefined}>
              <span className={cn(full && 'text-warning')} data-testid="account-badge-connections" data-full={full ? 'true' : undefined}>
                {t('accountConnectionsOf', { active: conns.active, max: conns.max })}
              </span>
            </Fact>
          ) : null}
        </dl>
      </div>

      {busy || cancelled ? (
        <div className={cn('border-t border-divider', strip)}>
          <ImportProgressView
            entry={progress}
            compact
            kind={s.kind}
            // Cancel needs a running import the core knows about: wait for its first event.
            onCancel={progress && props.onCancelImport ? () => props.onCancelImport?.(s.id) : undefined}
            cancelling={cancelling}
          />
        </div>
      ) : s.lastError ? (
        <div role="alert" className={cn('flex flex-wrap items-center gap-x-4 gap-y-3 rounded-b-sheet bg-danger/12 text-body-sm @2xl:relative', strip)} data-testid="source-error">
          <CircleAlert aria-hidden size={20} className="shrink-0 self-start text-danger @2xl:absolute @2xl:start-[2.6rem] @2xl:top-4" />
          <SourceErrorText source={s} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => props.onEdit(s)} aria-describedby={nameId}>
              {t('checkSettings')}
            </Button>
            <Button size="sm" onClick={() => props.onRefresh(s)} aria-describedby={nameId} data-testid="source-error-retry">
              {t('tryAgain')}
            </Button>
          </div>
        </div>
      ) : guide ? (
        <div className={cn('border-t border-divider', strip)}>
          <GuideProgressView guide={guide} />
        </div>
      ) : expiry.kind === 'expired' || expiry.kind === 'expiring' ? (
        <p className={cn('flex items-start gap-2.5 border-t border-divider text-body-sm text-pretty text-fg-muted', strip)} data-testid="source-renew">
          <CalendarClock aria-hidden size={18} className="mt-px shrink-0" />
          <span className="min-w-0">{t('sourceRenewHint', { name: s.name, refresh: t('refresh') })}</span>
        </p>
      ) : null}
    </li>
  );
});
