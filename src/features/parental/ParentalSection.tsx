import {
  ChevronDown,
  Clapperboard,
  EyeOff,
  Film,
  FolderLock,
  KeyRound,
  ListChecks,
  Lock,
  LockOpen,
  Radio,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Tv,
  X,
} from 'lucide-react';
import { useId, useLayoutEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import { rpc, RpcError } from '@/api/transport';
import type { ContentType, ParentalLock, ParentalLockTarget, ParentalMode, ParentalStatus, Source } from '@/api/types';
import { SectionError, SectionSkeleton, Segmented, SettingsBlock, SettingsGroup, SettingsRow, SettingsSection, SwitchRow } from '@/features/settings/components';
import type { SectionProps } from '@/features/settings/sections/types';
import { Badge, Button, EmptyState, ErrorState, IconButton, ProgressBar, Select, Skeleton, cn, toast, errorDescription } from '@/ui';

import { LockGroupsDialog, contentCounts } from './LockGroupsDialog';
import { PinDialog } from './PinDialog';
import { SetPinDialog } from './SetPinDialog';
import { UNLOCK_CHOICES, useDurationText, useLockKindText } from './labels';
import { formatCountdown } from './pin';
import { afterLockChange, applyStatus, lockNow, unlockRemainingMs, useParentalStatus } from './status';
import { formatDay, formatUntil, useNow } from './time';

type ConfigurePatch = { mode?: ParentalMode; autoAdult?: boolean; unlockMinutes?: number };

/** Lock rows shown per source before "Show all". */
const ROWS_COLLAPSED = 50;

const lockKey = (l: ParentalLock): string => `${l.sourceId}|${l.contentType}|${l.kind}|${l.targetId}|${l.createdAt}`;
const toTarget = ({ sourceId, contentType, kind, targetId, name }: ParentalLock): ParentalLockTarget => ({
  sourceId,
  contentType,
  kind,
  targetId,
  name,
});

/**
 * Settings section `parental` (C2): the PIN, Hide or Ask mode, automatic
 * adult-group locks, how long an unlock lasts, Lock now, and every lock
 * grouped by source. Settings changes and lock removals need the PIN unless
 * the session is unlocked; adding locks never does.
 */
export function ParentalSection(_props: SectionProps): JSX.Element {
  const { t } = useTranslation('parental');
  const status = useParentalStatus();

  if (status.isPending) return <SectionSkeleton />;
  if (status.error) {
    if (status.error.code === 'unsupported') {
      return (
        <SettingsSection title={t('title')} description={t('intro')} testId="settings-parental">
          <EmptyState icon={<ShieldOff aria-hidden size={28} />} title={t('unavailableTitle')} description={t('unavailableText')} />
        </SettingsSection>
      );
    }
    return <SectionError error={status.error} onRetry={() => void status.refetch()} />;
  }
  return <ParentalSettings status={status.data} />;
}

type Dialog =
  | { kind: 'setPin'; mode: 'first' | 'change' }
  | { kind: 'unlock' }
  | { kind: 'disable' }
  | { kind: 'configure'; patch: ConfigurePatch }
  | { kind: 'remove'; lock: ParentalLock; onDone: () => void }
  | { kind: 'groups'; source: Source };

function ParentalSettings({ status }: { status: ParentalStatus }) {
  const { t } = useTranslation(['parental', 'settings']);
  const durationText = useDurationText();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState<'lock' | 'config' | null>(null);
  /** Locks removed here, hidden until the list refetches. */
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const close = () => setDialog(null);

  const fail = (err: unknown) => toast({ variant: 'error', title: t('saveFailed'), description: errorDescription(err) });

  const configure = async (patch: ConfigurePatch) => {
    if (busy === 'config') return;
    if (!status.unlocked) {
      setDialog({ kind: 'configure', patch });
      return;
    }
    setBusy('config');
    try {
      applyStatus(await rpc('parental.configure', patch));
    } catch (err) {
      // The unlock ran out in the meantime.
      if (RpcError.from(err).code === 'auth') setDialog({ kind: 'configure', patch });
      else fail(err);
    } finally {
      setBusy(null);
    }
  };

  const lockNowClick = async () => {
    setBusy('lock');
    try {
      await lockNow();
      toast({ variant: 'success', title: t('lockedNowToast') });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  const removeLock = async (lock: ParentalLock, onDone: () => void) => {
    if (status.enabled && !status.unlocked) {
      setDialog({ kind: 'remove', lock, onDone });
      return;
    }
    try {
      await rpc('parental.setLocked', { target: toTarget(lock), locked: false });
      lockRemoved(lock);
      onDone();
    } catch (err) {
      if (RpcError.from(err).code === 'auth' && status.enabled) setDialog({ kind: 'remove', lock, onDone });
      else fail(err);
    }
  };

  const lockRemoved = (lock: ParentalLock) => {
    setRemoved((prev) => new Set(prev).add(lockKey(lock)));
    afterLockChange();
    toast({ variant: 'success', title: t('lockRemovedToast', { name: lock.name }) });
  };

  const unlockOptions = useMemo(() => {
    const values: number[] = [...UNLOCK_CHOICES];
    if (!values.includes(status.unlockMinutes)) values.push(status.unlockMinutes);
    return values.sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b)).map((m) => ({ value: String(m), label: durationText(m) }));
  }, [status.unlockMinutes, durationText]);

  return (
    <SettingsSection title={t('title')} description={t('intro')} testId="settings-parental">
      <StatusPanel
        status={status}
        locking={busy === 'lock'}
        onSetPin={() => setDialog({ kind: 'setPin', mode: 'first' })}
        onUnlock={() => setDialog({ kind: 'unlock' })}
        onLockNow={() => void lockNowClick()}
      />

      {status.enabled ? (
        <SettingsGroup title={t('behaviourTitle')} description={status.unlocked ? undefined : t('behaviourPinNote')}>
          <SettingsRow label={t('modeLabel')} description={status.mode === 'hide' ? t('modeHideText') : t('modeAskText')}>
            {({ id }) => (
              <Segmented<ParentalMode>
                id={id}
                label={t('modeLabel')}
                value={status.mode}
                options={[
                  { value: 'hide', label: t('modeHide') },
                  { value: 'ask', label: t('modeAsk') },
                ]}
                onChange={(mode) => void configure({ mode })}
              />
            )}
          </SettingsRow>
          <SwitchRow
            label={t('autoAdult')}
            description={t('autoAdultText')}
            checked={status.autoAdult}
            disabled={busy === 'config'}
            onChange={(autoAdult) => void configure({ autoAdult })}
            testId="parental-auto-adult"
          />
          <SettingsRow label={t('unlockLength')} description={t('unlockLengthText')}>
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                className="w-auto"
                value={String(status.unlockMinutes)}
                options={unlockOptions}
                disabled={busy === 'config'}
                onValueChange={(v) => void configure({ unlockMinutes: Number(v) })}
                data-testid="parental-unlock-minutes"
              />
            )}
          </SettingsRow>
        </SettingsGroup>
      ) : null}

      <LocksGroup status={status} removed={removed} onRemove={removeLock} onChooseGroups={(source) => setDialog({ kind: 'groups', source })} />

      {status.enabled ? (
        <SettingsGroup title={t('pinTitle')}>
          <SettingsRow label={t('changePin')} description={t('changePinText')}>
            {({ id, describedBy }) => (
              <Button id={id} aria-describedby={describedBy} icon={<KeyRound aria-hidden size={18} />} onClick={() => setDialog({ kind: 'setPin', mode: 'change' })} data-testid="parental-change-pin">
                {t('changePin')}
              </Button>
            )}
          </SettingsRow>
        </SettingsGroup>
      ) : null}

      {/* The Settings danger zone, last on the page: a secondary button that opens the PIN
          confirm, which keeps the solid red (as Reset settings and Clear all guide data do). */}
      {status.enabled ? (
        <SettingsGroup title={t('settings:dangerZone')} tone="danger">
          <SettingsRow label={t('turnOff')} description={t('turnOffText')}>
            {({ id, describedBy }) => (
              <Button id={id} aria-describedby={describedBy} icon={<ShieldOff aria-hidden size={18} />} onClick={() => setDialog({ kind: 'disable' })} data-testid="parental-turn-off">
                {t('turnOffButton')}
              </Button>
            )}
          </SettingsRow>
        </SettingsGroup>
      ) : null}

      {dialog?.kind === 'setPin' ? (
        <SetPinDialog
          open
          mode={dialog.mode}
          onCancel={close}
          onDone={() => {
            close();
            toast(
              dialog.mode === 'first'
                ? { variant: 'success', title: t('pinSetToast'), description: t('pinSetToastText') }
                : { variant: 'success', title: t('pinChangedToast') },
            );
          }}
        />
      ) : null}

      {dialog?.kind === 'unlock' ? (
        <PinDialog
          open
          title={t('unlockTitle')}
          description={t('unlockSettingsText')}
          footnote={status.unlockMinutes === 0 ? t('unlockUntilRestart') : t('unlockFor', { duration: durationText(status.unlockMinutes) })}
          confirmLabel={t('unlock')}
          onSubmit={async (pin) => {
            applyStatus(await rpc('parental.unlock', { pin }));
            close();
          }}
          onCancel={close}
          testId="parental-unlock"
        />
      ) : null}

      {dialog?.kind === 'disable' ? (
        <PinDialog
          open
          danger
          title={t('turnOffTitle')}
          description={t('turnOffConfirmText')}
          confirmLabel={t('turnOffButton')}
          onSubmit={async (pin) => {
            applyStatus(await rpc('parental.disable', { pin }));
            close();
            toast({ variant: 'success', title: t('turnedOffToast'), description: t('turnedOffToastText') });
          }}
          onCancel={close}
          testId="parental-disable"
        />
      ) : null}

      {dialog?.kind === 'configure' ? (
        <PinDialog
          open
          title={t('confirmChangeTitle')}
          description={t('confirmChangeText')}
          confirmLabel={t('saveChange')}
          onSubmit={async (pin) => {
            applyStatus(await rpc('parental.configure', { ...dialog.patch, pin }));
            close();
          }}
          onCancel={close}
          testId="parental-configure"
        />
      ) : null}

      {dialog?.kind === 'remove' ? (
        <PinDialog
          open
          title={t('removeLockTitle')}
          description={t('removeLockText', { name: dialog.lock.name })}
          confirmLabel={t('removeLock')}
          onSubmit={async (pin) => {
            await rpc('parental.setLocked', { target: toTarget(dialog.lock), locked: false, pin });
            lockRemoved(dialog.lock);
            dialog.onDone();
            close();
          }}
          onCancel={close}
          testId="parental-remove"
        />
      ) : null}

      {dialog?.kind === 'groups' ? <GroupsDialogLoader source={dialog.source} status={status} onClose={close} /> : null}
    </SettingsSection>
  );
}

/** The state at a glance (off, locked, unlocked with time left) and its one action. */
function StatusPanel({
  status,
  locking,
  onSetPin,
  onUnlock,
  onLockNow,
}: {
  status: ParentalStatus;
  locking: boolean;
  onSetPin: () => void;
  onUnlock: () => void;
  onLockNow: () => void;
}) {
  const { t, i18n } = useTranslation('parental');
  // When the core reported the lockout, so its countdown runs from there.
  const { dataUpdatedAt } = useParentalStatus();
  const timed = status.enabled && status.unlocked && !!status.unlockedUntil;
  const lockout = status.enabled && !status.unlocked && !!status.retryAfterSeconds;
  const now = useNow(timed || lockout ? 1000 : null);
  const left = unlockRemainingMs(status, now);

  let state: 'off' | 'locked' | 'unlocked';
  if (!status.enabled) state = 'off';
  else if (status.unlocked) state = 'unlocked';
  else state = 'locked';

  const Icon = { off: ShieldOff, locked: ShieldCheck, unlocked: LockOpen }[state];

  let title: string;
  let text: ReactNode;
  let action: ReactNode;
  if (state === 'off') {
    // The off card below draws its own button.
    title = t('statusOff');
    text = t('statusOffText');
    action = null;
  } else if (state === 'locked') {
    title = t('statusLocked');
    text = status.mode === 'hide' ? t('statusLockedHide') : t('statusLockedAsk');
    action = (
      <Button icon={<LockOpen aria-hidden size={18} />} onClick={onUnlock} data-testid="parental-unlock-button">
        {t('unlock')}
      </Button>
    );
  } else {
    title = t('statusUnlocked');
    text = status.unlockedUntil ? t('unlockedUntil', { time: formatUntil(status.unlockedUntil, i18n.language, now) }) : t('unlockedUntilRestart');
    action = (
      <Button icon={<Lock aria-hidden size={18} />} onClick={onLockNow} loading={locking} data-testid="parental-lock-now">
        {t('lockNow')}
      </Button>
    );
  }

  const total = status.unlockMinutes * 60_000;
  const lockoutLeft = lockout ? Math.max(0, (status.retryAfterSeconds ?? 0) * 1000 - (Math.max(now, Date.now()) - dataUpdatedAt)) : 0;

  // Off: the whole page is this, so it says what turning controls on gives, with the one next step
  // as the page's primary button.
  if (state === 'off') {
    const benefits = [
      { icon: FolderLock, title: t('offBenefitLockTitle'), text: t('offBenefitLockText') },
      { icon: EyeOff, title: t('offBenefitModeTitle'), text: t('offBenefitModeText') },
      { icon: ShieldAlert, title: t('offBenefitAdultTitle'), text: t('offBenefitAdultText') },
    ];
    return (
      <SettingsBlock className="py-6">
        <div className="flex flex-col gap-7" data-testid="parental-status" data-state={state}>
          {/* A phone-width column puts the shield above the title, so the text keeps the full width. */}
          <div className="flex flex-col gap-4 @md:flex-row @md:items-center @md:gap-5">
            <span aria-hidden className="flex size-14 shrink-0 items-center justify-center rounded-full bg-hover text-fg">
              <ShieldCheck size={28} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="text-title text-fg" role="status">
                {title}
              </p>
              <p className="max-w-[38rem] text-ui text-pretty text-fg-muted">{text}</p>
            </div>
          </div>
          <ul className="grid gap-x-8 gap-y-5 @2xl:grid-cols-3" data-testid="parental-benefits">
            {benefits.map(({ icon: BenefitIcon, title: bt, text: bx }) => (
              <li key={bt} className="flex items-start gap-3">
                <BenefitIcon aria-hidden size={20} className="mt-0.5 shrink-0 text-fg-muted" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-body font-medium text-fg">{bt}</span>
                  <span className="text-body-sm text-pretty text-fg-muted">{bx}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <Button variant="primary" icon={<KeyRound aria-hidden size={18} />} onClick={onSetPin} data-testid="parental-set-pin">
              {t('setPin')}
            </Button>
            <span className="text-body-sm text-fg-subtle">{t('offPinNote')}</span>
          </div>
        </div>
      </SettingsBlock>
    );
  }

  return (
    <SettingsBlock className="py-5">
      <div className="flex flex-col gap-4 @xl:flex-row @xl:items-center @xl:gap-5" data-testid="parental-status" data-state={state}>
        <span
          aria-hidden
          className={cn(
            'flex size-14 shrink-0 items-center justify-center rounded-full',
            state === 'locked' && 'bg-success/15 text-success',
            state === 'unlocked' && 'bg-warning/15 text-warning',
          )}
        >
          <Icon size={28} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="text-title text-fg" role="status">
            {title}
          </p>
          <p className="max-w-[38rem] text-ui text-pretty text-fg-muted">{text}</p>
          {state === 'unlocked' && left !== null && total > 0 ? (
            <div className="mt-2 flex max-w-sm items-center gap-3">
              <ProgressBar value={left} max={Math.max(total, left)} size="xs" label={t('unlockTimeLeft')} className="flex-1" />
              <span className="text-body-sm text-fg-muted tabular" data-testid="parental-unlock-left">
                {formatCountdown(left / 1000)}
              </span>
            </div>
          ) : null}
          {lockout && lockoutLeft > 0 ? (
            <p className="text-ui font-medium text-danger" data-testid="parental-status-lockout">
              {t('lockoutActive', { time: formatCountdown(lockoutLeft / 1000) })}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">{action}</div>
      </div>
    </SettingsBlock>
  );
}

/** Every lock, grouped by source, with "Choose groups" per source. */
function LocksGroup({
  status,
  removed,
  onRemove,
  onChooseGroups,
}: {
  status: ParentalStatus;
  removed: ReadonlySet<string>;
  onRemove: (lock: ParentalLock, onDone: () => void) => Promise<void>;
  onChooseGroups: (source: Source) => void;
}) {
  const { t } = useTranslation('parental');
  const sources = useRpcQuery('sources.list', undefined);
  const locks = useRpcQuery('parental.locks', {});

  const bySource = useMemo(() => {
    const map = new Map<string, ParentalLock[]>();
    for (const l of locks.data ?? []) {
      if (removed.has(lockKey(l))) continue;
      const list = map.get(l.sourceId) ?? [];
      list.push(l);
      map.set(l.sourceId, list);
    }
    for (const list of map.values())
      list.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'category' ? -1 : 1));
    return map;
  }, [locks.data, removed]);

  const known = new Set((sources.data ?? []).map((s) => s.id));
  const orphans = [...bySource.entries()].filter(([id]) => !known.has(id)).flatMap(([, list]) => list);
  const total = [...bySource.values()].reduce((n, l) => n + l.length, 0);

  let body: ReactNode;
  if (sources.error || locks.error) {
    const err = sources.error ?? locks.error;
    body = (
      <div className="px-5 py-4 @md:px-7">
        <ErrorState
          size="inline"
          error={err}
          onRetry={() => {
            void sources.refetch();
            void locks.refetch();
          }}
        />
      </div>
    );
  } else if (!sources.data || !locks.data) {
    body = (
      <div className="flex flex-col gap-4 px-5 py-5 @md:px-7" role="status" aria-busy="true" aria-label={t('loadingLocks')}>
        {['w-48', 'w-64', 'w-40'].map((width) => (
          <Skeleton key={width} className={cn('h-5 max-w-full rounded-control', width)} />
        ))}
      </div>
    );
  } else if (sources.data.length === 0 && total === 0) {
    body = (
      <div className="px-5 py-4 @md:px-7">
        <EmptyState size="inline" icon={<FolderLock aria-hidden size={24} />} title={t('noSourcesTitle')} description={t('noSourcesText')} />
      </div>
    );
  } else {
    body = (
      <>
        {sources.data.map((s) => (
          <SourceLocks
            key={s.id}
            name={s.name}
            source={s}
            locks={bySource.get(s.id) ?? []}
            status={status}
            onRemove={onRemove}
            onChooseGroups={() => onChooseGroups(s)}
          />
        ))}
        {orphans.length > 0 ? <SourceLocks name={t('removedSource')} locks={orphans} status={status} onRemove={onRemove} /> : null}
      </>
    );
  }

  // With controls off and nothing locked, the panel's "Set a PIN" is the only next step.
  // Kept locks show once loaded; no skeleton meanwhile, so the page does not jump when there are none.
  if (!status.enabled && total === 0 && !sources.error && !locks.error) return null;

  return (
    <SettingsGroup
      title={t('lockedContentTitle')}
      description={status.enabled ? t('lockedContentText') : total > 0 ? t('locksKeptText') : t('lockedContentText')}
    >
      {body}
    </SettingsGroup>
  );
}

const TYPE_ICON: Record<ContentType, typeof Tv> = { live: Tv, radio: Radio, movie: Film, series: Clapperboard };
const CONTENT_TYPES = Object.keys(TYPE_ICON) as ContentType[];

function SourceLocks({
  name,
  source,
  locks,
  status,
  onRemove,
  onChooseGroups,
}: {
  name: string;
  /** The source, when it still exists (not for locks of removed sources). */
  source?: Source;
  locks: readonly ParentalLock[];
  status: ParentalStatus;
  onRemove: (lock: ParentalLock, onDone: () => void) => Promise<void>;
  onChooseGroups?: () => void;
}) {
  const { t, i18n } = useTranslation('parental');
  const kindText = useLockKindText();
  const [expanded, setExpanded] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const focusIndex = useRef<number | null>(null);
  const sourceId = source?.id ?? locks[0]?.sourceId ?? '';

  // Adult groups, per content type: for the badges on group locks, and for the count of
  // groups the automatic rule locks on top of the list (only while it applies). The count
  // loads when the user opens it, so the page does not ask for every type of every source.
  const autoApplies = status.enabled && status.autoAdult && !!source;
  const [autoOpen, setAutoOpen] = useState(false);
  const autoId = useId();
  const counts = source ? contentCounts(source) : null;
  const wantCount = (ct: ContentType) => autoApplies && autoOpen && (counts?.[ct] ?? 0) > 0;
  const wantAdult = (ct: ContentType) => locks.some((l) => l.kind === 'category' && l.contentType === ct) || wantCount(ct);
  const adultLive = useRpcQuery('parental.adultCategories', { sourceId, contentType: 'live' }, { enabled: wantAdult('live') });
  const adultRadio = useRpcQuery('parental.adultCategories', { sourceId, contentType: 'radio' }, { enabled: wantAdult('radio') });
  const adultMovie = useRpcQuery('parental.adultCategories', { sourceId, contentType: 'movie' }, { enabled: wantAdult('movie') });
  const adultSeries = useRpcQuery('parental.adultCategories', { sourceId, contentType: 'series' }, { enabled: wantAdult('series') });
  const adult: Record<ContentType, readonly string[] | undefined> = {
    live: adultLive.data,
    radio: adultRadio.data,
    movie: adultMovie.data,
    series: adultSeries.data,
  };

  // Adult groups locked by the rule alone: not also in the list as a group lock.
  let autoCount = 0;
  let autoLoading = false;
  if (autoApplies && autoOpen) {
    for (const ct of CONTENT_TYPES) {
      if (!wantCount(ct)) continue;
      const ids = adult[ct];
      if (!ids) {
        autoLoading = true;
        continue;
      }
      const explicit = new Set(locks.filter((l) => l.kind === 'category' && l.contentType === ct).map((l) => l.targetId));
      autoCount += ids.filter((id) => !explicit.has(id)).length;
    }
  }

  const shown = expanded ? locks : locks.slice(0, ROWS_COLLAPSED);

  // After a removal, focus moves to the row that took its place (or the one before, or "Choose groups").
  useLayoutEffect(() => {
    const i = focusIndex.current;
    if (i === null) return;
    focusIndex.current = null;
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('[data-remove-lock]');
    const next = buttons?.[Math.min(i, buttons.length - 1)];
    (next ?? chooseRef.current)?.focus();
  }, [locks]);

  return (
    <div className="flex flex-col gap-2 px-5 py-4 @md:px-7" data-testid="parental-source-locks">
      {/* The name wraps rather than truncates (a phone leaves it little room beside the button); the count sits under it. */}
      <div className="flex items-center gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h4 className="text-body font-medium text-fg [overflow-wrap:anywhere]" dir="auto">
            <span className="text-match-parent">{name}</span>
          </h4>
          {locks.length > 0 ? <span className="text-body-sm text-fg-muted tabular">{t('lockCount', { count: locks.length })}</span> : null}
        </div>
        {onChooseGroups ? (
          <Button ref={chooseRef} size="sm" icon={<ListChecks aria-hidden size={16} />} onClick={onChooseGroups} data-testid="parental-choose-groups">
            {t('chooseGroups')}
          </Button>
        ) : null}
      </div>
      {autoApplies ? (
        <div className="flex flex-col items-start gap-1">
          <Button
            size="sm"
            variant="ghost"
            className="-ms-3.5"
            icon={<ShieldAlert aria-hidden size={16} className="text-danger" />}
            iconRight={<ChevronDown aria-hidden size={14} className={cn('motion-safe:transition-transform', autoOpen && 'rotate-180')} />}
            aria-expanded={autoOpen}
            aria-controls={autoId}
            onClick={() => setAutoOpen((v) => !v)}
            data-testid="parental-auto-adult-toggle"
          >
            {t('autoAdultRule')}
          </Button>
          <div id={autoId} hidden={!autoOpen} aria-live="polite" className="ps-6 text-body-sm text-fg-muted">
            {!autoOpen ? null : autoLoading ? (
              <div aria-busy="true">
                <Skeleton className="h-5 w-56 max-w-full" />
                <span className="sr-only">{t('loadingGroups')}</span>
              </div>
            ) : (
              <p data-testid="parental-auto-adult-count">{autoCount > 0 ? t('autoAdultCount', { count: autoCount }) : t('autoAdultNone')}</p>
            )}
          </div>
        </div>
      ) : null}
      {locks.length === 0 ? (
        autoApplies ? null : <p className="text-body-sm text-fg-subtle">{t('sourceNoLocks')}</p>
      ) : (
        <ul ref={listRef} className="flex flex-col divide-y divide-divider" aria-label={t('locksIn', { source: name })}>
          {shown.map((l, i) => {
            const TypeIcon = l.kind === 'category' ? FolderLock : TYPE_ICON[l.contentType];
            const isAdult = l.kind === 'category' && !!adult[l.contentType]?.includes(l.targetId);
            return (
              <li key={lockKey(l)} className="flex min-h-14 items-center gap-4 py-1.5" data-testid="parental-lock-row">
                <TypeIcon aria-hidden size={20} className="shrink-0 text-fg-muted" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-ui text-fg text-match-parent" dir="auto" title={l.name}>
                    {l.name}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-2 text-caption text-fg-subtle">
                    <span>{kindText(l.kind, l.contentType)}</span>
                    {formatDay(l.createdAt, i18n.language) ? <span>{t('lockedOn', { date: formatDay(l.createdAt, i18n.language) })}</span> : null}
                  </span>
                </div>
                {isAdult ? (
                  <Badge variant={status.autoAdult ? 'danger' : 'outline'} title={status.autoAdult ? t('adultAutoHint') : t('adultOffHint')}>
                    <ShieldAlert aria-hidden size={12} />
                    {t('adultBadge')}
                  </Badge>
                ) : null}
                <IconButton
                  label={t('removeLockNamed', { name: l.name })}
                  icon={<X aria-hidden size={16} />}
                  size="sm"
                  data-remove-lock=""
                  data-testid="parental-remove-lock"
                  onClick={() => void onRemove(l, () => (focusIndex.current = i))}
                />
              </li>
            );
          })}
        </ul>
      )}
      {locks.length > ROWS_COLLAPSED ? (
        <Button size="sm" variant="ghost" className="self-start" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
          {expanded ? t('showFewer') : t('showAllLocks', { count: locks.length })}
        </Button>
      ) : null}
    </div>
  );
}

/** Loads this source's locks for the groups dialog, so it opens with them ticked. */
function GroupsDialogLoader({ source, status, onClose }: { source: Source; status: ParentalStatus; onClose: () => void }) {
  const locks = useRpcQuery('parental.locks', {});
  const mine = useMemo(() => (locks.data ?? []).filter((l) => l.sourceId === source.id), [locks.data, source.id]);
  if (!locks.data) return null;
  return <LockGroupsDialog source={source} status={status} locks={mine} onClose={onClose} />;
}
