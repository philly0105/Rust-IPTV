import { clsx } from 'clsx';
import { ArrowDown, ArrowUp, EyeOff, ListRestart, RotateCcw } from 'lucide-react';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { SERVICE_NAMES, type ServiceId, type ServiceSummary, type StreamingSettings } from '@/api/types';
import { useServices } from '@/features/streaming/hooks/queries';
import { Button, Dialog, IconButton, Skeleton, Switch, TEXT_LINK, cn, errorDescription } from '@/ui';
import { RowMark, SETTINGS_ROW, SettingsBlock, SettingsGroup, SettingsNote, SettingsRow, SettingsSection, SwitchRow } from '../components';
import { useFinding } from '../find';
import { streamingPatch } from '../lib/patch';
import { movedOrder, tabEntries, tabKey, withHidden, type MoveDirection, type TabEntry } from '../lib/streamingTabs';
import type { SectionProps } from './types';

/**
 * Settings > Streaming: the page on or off, which tabs it shows and in what order, how it moves,
 * and the groups left out of its tabs. Every control sends the whole `streaming` object, so the
 * core never merges a half-written one; `update` is optimistic and reverts with a toast.
 */
export function StreamingSection({ settings, update }: SectionProps) {
  const { t } = useTranslation('settings');
  const streaming = settings.streaming;
  const off = !streaming.enabled;
  const tmdbOff = !settings.tmdb.enabled;
  const finding = useFinding();
  const [announcement, setAnnouncement] = useState('');
  const save = (partial: Partial<StreamingSettings>) => update(streamingPatch(settings, partial));

  return (
    <SettingsSection title={t('sectionStreaming')} testId="settings-streaming">
      {/* Moves, shows and resets said once to a screen reader; the controls only change state. Search results have none of those. */}
      {finding ? null : (
        <p role="status" aria-live="polite" className="sr-only" data-testid="streaming-announce">
          {announcement}
        </p>
      )}
      <SettingsGroup title={t('streamingPageGroup')} id="streaming-page">
        <SwitchRow
          label={t('streamingEnabled')}
          description={t('streamingEnabledHint')}
          checked={streaming.enabled}
          onChange={(enabled) => void save({ enabled })}
          testId="toggle-streaming-enabled"
        />
        {off ? <SettingsNote testId="streaming-off-note">{t('streamingOffNote')}</SettingsNote> : null}
      </SettingsGroup>

      {/* Turned off, the rest stays readable but steps down a tone and out of use, as the TMDB
          rows do while TMDB is off: the choices are kept for when the page comes back. */}
      <TabsGroup streaming={streaming} off={off} save={save} announce={setAnnouncement} />

      <SettingsGroup title={t('streamingMotionGroup')} description={t('streamingMotionHint')} id="streaming-motion">
        <SwitchRow
          label={t('streamingIdent')}
          description={t('streamingIdentHint')}
          checked={streaming.ident}
          disabled={off}
          onChange={(ident) => void save({ ident })}
          testId="toggle-streaming-ident"
        />
        <SwitchRow
          label={t('streamingHeroMotion')}
          description={t('streamingHeroMotionHint')}
          checked={streaming.heroMotion}
          disabled={off}
          onChange={(heroMotion) => void save({ heroMotion })}
          testId="toggle-streaming-hero-motion"
        />
        <SwitchRow
          label={t('streamingTrailers')}
          description={
            <>
              {t('streamingTrailersHint')}
              {tmdbOff ? (
                <>
                  {' '}
                  <span data-testid="streaming-trailers-tmdb">
                    <Trans t={t} i18nKey="streamingTrailersNeedTmdb" components={{ tmdb: <Link to="/settings/metadata" className={TEXT_LINK} /> }} />
                  </span>
                </>
              ) : null}
            </>
          }
          // Off while TMDB is off shows what the banners will really do, whatever was saved.
          checked={streaming.trailerBanners && !tmdbOff}
          disabled={off || tmdbOff}
          onChange={(trailerBanners) => void save({ trailerBanners })}
          testId="toggle-streaming-trailers"
        />
      </SettingsGroup>

      <ExcludedGroups streaming={streaming} off={off} save={save} announce={setAnnouncement} />
    </SettingsSection>
  );
}

type Save = (partial: Partial<StreamingSettings>) => Promise<boolean>;

/** The service rows, with the strip's places, a Show switch and the two move buttons. */
function TabsGroup({
  streaming,
  off,
  save,
  announce,
}: {
  streaming: StreamingSettings;
  off: boolean;
  save: Save;
  announce: (text: string) => void;
}) {
  const { t } = useTranslation('settings');
  const list = useServices();
  // An answer that is not a list (a mismatched server) lists no tabs rather than breaking the page.
  const entries = useMemo(() => (Array.isArray(list.data) ? tabEntries(list.data, streaming) : []), [list.data, streaming]);
  const visibleCount = entries.filter((e) => !e.hidden).length;
  const groupRef = useRef<HTMLDivElement>(null);
  // The button pressed last, so focus follows its row to the new place (a keyed row that React
  // moves in the DOM loses focus on the way).
  const pendingFocus = useRef<{ id: ServiceId; dir: MoveDirection } | null>(null);

  useLayoutEffect(() => {
    const want = pendingFocus.current;
    if (!want) return;
    pendingFocus.current = null;
    const find = (dir: MoveDirection) => groupRef.current?.querySelector<HTMLButtonElement>(`button[data-move="${dir}"][data-service-id="${want.id}"]`);
    // At the end it just reached, the pressed button is out of use: the other one takes focus.
    const same = find(want.dir);
    const target = same && !same.disabled ? same : find(want.dir === 'up' ? 'down' : 'up');
    target?.focus();
  }, [entries]);

  const move = (entry: TabEntry, dir: MoveDirection) => {
    if (!Array.isArray(list.data)) return;
    const order = movedOrder(list.data, streaming, entry.id, dir);
    if (!order) return;
    pendingFocus.current = { id: entry.id, dir };
    const position = (entry.position ?? 1) + (dir === 'up' ? -1 : 1);
    announce(t('streamingMoved', { name: SERVICE_NAMES[entry.id], position, total: visibleCount }));
    void save({ order });
  };

  const show = (entry: TabEntry, visible: boolean) => {
    announce(t(visible ? 'streamingTabShown' : 'streamingTabHidden', { name: SERVICE_NAMES[entry.id] }));
    void save({ hidden: withHidden(streaming, entry.id, !visible) });
  };

  const resetOrder = () => {
    announce(t('streamingOrderReset'));
    void save({ order: [] });
  };

  return (
    <SettingsGroup
      title={t('streamingTabsGroup')}
      description={t('streamingTabsHint')}
      id="streaming-tabs"
      actions={
        streaming.order.length > 0 && entries.length > 1 ? (
          <Button size="sm" variant="ghost" icon={<ListRestart aria-hidden size={16} />} disabled={off} onClick={resetOrder} data-testid="streaming-order-reset">
            {t('streamingResetOrder')}
          </Button>
        ) : null
      }
    >
      <SettingsBlock flush>
        {list.isPending ? (
          <div role="status" aria-busy="true" aria-label={t('streamingTabsLoading')} className="flex flex-col divide-y divide-divider">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className={cn(SETTINGS_ROW, 'gap-4')}>
                <Skeleton className="size-8 rounded-control" />
                <Skeleton className="h-4 w-32 rounded-control" />
                <Skeleton className="ms-auto h-8 w-14 rounded-control" />
              </div>
            ))}
          </div>
        ) : list.isError ? (
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 @md:px-7" data-testid="streaming-tabs-error">
            <p className="min-w-0 text-body-sm text-fg-muted">
              {t('streamingTabsError')} <span className="text-fg-subtle">{errorDescription(list.error)}</span>
            </p>
            <Button size="sm" variant="secondary" icon={<RotateCcw aria-hidden size={16} />} onClick={() => void list.refetch()}>
              {t('retry')}
            </Button>
          </div>
        ) : entries.length === 0 ? (
          <SettingsNote testId="streaming-no-services">
            <Trans t={t} i18nKey="streamingNoServices" components={{ sources: <Link to="/sources" className={TEXT_LINK} /> }} />
          </SettingsNote>
        ) : (
          <div ref={groupRef} className="flex flex-col divide-y divide-divider" data-testid="streaming-tabs">
            {entries.map((entry, i) => (
              <TabRow
                key={entry.id}
                entry={entry}
                off={off}
                canUp={!entry.hidden && i > 0}
                canDown={!entry.hidden && i < visibleCount - 1}
                onShow={(v) => show(entry, v)}
                onMove={(dir) => move(entry, dir)}
              />
            ))}
            {visibleCount === 0 ? <SettingsNote testId="streaming-all-hidden">{t('streamingAllHidden')}</SettingsNote> : null}
          </div>
        )}
      </SettingsBlock>
    </SettingsGroup>
  );
}

/** Movies plus series, the count `services.list` orders the tabs by. */
function titleCount(summary: ServiceSummary | undefined): number {
  return summary ? summary.movies + summary.series : 0;
}

/**
 * One service: its place in the strip (the digit that opens it), its brand name and title count,
 * and its controls on the same line at every width, so twelve rows stay twelve lines on a phone.
 */
function TabRow({
  entry,
  off,
  canUp,
  canDown,
  onShow,
  onMove,
}: {
  entry: TabEntry;
  off: boolean;
  canUp: boolean;
  canDown: boolean;
  onShow: (visible: boolean) => void;
  onMove: (dir: MoveDirection) => void;
}) {
  const { t } = useTranslation('settings');
  const id = useId();
  const descId = `${id}-desc`;
  const name = SERVICE_NAMES[entry.id];
  const count = titleCount(entry.summary);
  const quiet = off || entry.hidden;
  const key = tabKey(entry.position);
  return (
    <div
      data-settings-row={id}
      data-testid="streaming-tab-row"
      data-service={entry.id}
      data-hidden={entry.hidden || undefined}
      className={cn(SETTINGS_ROW, 'gap-4 @max-md:gap-2.5 @max-md:ps-4 @max-md:pe-3')}
    >
      {/* Brand names are never translated (SERVICE_NAMES). The badge is the key that opens the tab
          on the Streaming page: 1 to 9, 0 for the tenth, and an empty slot past it, since the
          digit row has no more keys. A hidden tab has none. */}
      <span
        aria-hidden
        className={clsx(
          'flex size-8 shrink-0 items-center justify-center rounded-lg text-body-sm font-semibold tabular-nums',
          entry.hidden ? 'text-fg-subtle' : key !== undefined ? 'bg-active text-fg' : '',
        )}
        data-testid="streaming-tab-place"
      >
        {entry.hidden ? <EyeOff size={18} /> : key}
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <label htmlFor={id} dir="auto" className={clsx('truncate text-body font-medium text-match-parent', quiet ? 'text-fg-muted' : 'text-fg')}>
          {name}
        </label>
        <p id={descId} className={clsx('truncate text-body-sm', quiet ? 'text-fg-subtle' : 'text-fg-muted')}>
          {entry.summary ? t('streamingTabTitles', { count }) : t('streamingTabNoTitles')}
          {entry.hidden ? <span className="sr-only">{`, ${t('streamingTabHiddenState')}`}</span> : null}
        </p>
      </div>
      <span className="relative inline-flex shrink-0">
        <Switch
          id={id}
          checked={!entry.hidden}
          onCheckedChange={onShow}
          disabled={off}
          aria-label={t('streamingShowTab', { name })}
          aria-describedby={descId}
          data-testid={`streaming-show-${entry.id}`}
        />
        <RowMark rowId={id} />
      </span>
      <div className="flex shrink-0 items-center">
        <IconButton
          size="sm"
          label={t('streamingMoveUp', { name })}
          icon={<ArrowUp aria-hidden size={16} />}
          disabled={off || !canUp}
          onClick={() => onMove('up')}
          data-move="up"
          data-service-id={entry.id}
          data-testid={`streaming-up-${entry.id}`}
        />
        <IconButton
          size="sm"
          label={t('streamingMoveDown', { name })}
          icon={<ArrowDown aria-hidden size={16} />}
          disabled={off || !canDown}
          onClick={() => onMove('down')}
          data-move="down"
          data-service-id={entry.id}
          data-testid={`streaming-down-${entry.id}`}
        />
      </div>
    </div>
  );
}

/** How many groups are left out of their tabs, and a way to bring them all back. */
function ExcludedGroups({ streaming, off, save, announce }: { streaming: StreamingSettings; off: boolean; save: Save; announce: (text: string) => void }) {
  const { t } = useTranslation('settings');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const count = streaming.excludedGroups.length;

  const confirm = async () => {
    setBusy(true);
    const ok = await save({ excludedGroups: [] });
    setBusy(false);
    setOpen(false);
    if (ok) announce(t('streamingGroupsRestored', { count }));
  };

  return (
    <SettingsGroup title={t('streamingGroupsGroup')} id="streaming-groups">
      <SettingsRow label={count > 0 ? t('streamingExcluded', { count }) : t('streamingExcludedNone')} description={t('streamingExcludedHint')} dimmed={off}>
        {/* No id: the row's name (how many are out) would replace what the button says it does. */}
        {({ describedBy }) => (
          <Button
            aria-describedby={describedBy}
            icon={<RotateCcw aria-hidden size={18} />}
            disabled={off || count === 0}
            onClick={() => setOpen(true)}
            data-testid="streaming-groups-reset"
          >
            {t('streamingResetGroups')}
          </Button>
        )}
      </SettingsRow>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={t('streamingResetGroupsTitle')}
        description={t('streamingResetGroupsBody', { count })}
        size="sm"
        testId="streaming-groups-dialog"
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t('cancel')}
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void confirm()} data-testid="streaming-groups-reset-confirm">
              {t('streamingResetGroupsConfirm')}
            </Button>
          </>
        }
      />
    </SettingsGroup>
  );
}
