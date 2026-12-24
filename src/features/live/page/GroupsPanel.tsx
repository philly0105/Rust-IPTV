import { ListPlus, ListVideo, Lock, SlidersHorizontal } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import type { Category } from '@/api/types';
import { openCreateList, openManageLists } from '@/features/lists';
import { intlLocale, numberFormat } from '@/lib/intl';
import { useRouteIntent } from '@/shell/routeIntent';
import { KEEP_SCROLL } from '@/shell/scrollMemory';
import { Button, ErrorState, SearchInput, Select, Skeleton, Switch, cn, useListVirtualizer, useRowHeight, useScaledPx } from '@/ui';

import { ChannelName } from '../components/ChannelLogo';
import { HiddenChannelsButton } from '../components/HiddenChannelsButton';
import { ToolPanel } from '../components/ToolPanel';
import { LIVE_VIEW_ID } from '../hooks/useLiveViewChannels';
import { useLongPress } from '../hooks/useLongPress';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { plainChannelName } from '../lib/channelName';
import { filterByName, foldForFilter } from '../lib/groupFilter';
import { regionLabel, type GroupRegion } from '../lib/groupRegion';
import { documentIsRtl } from '../lib/rtl';

/** 22rem on the 15 px root. */
const PANEL_WIDTH = 330;
/** A row's height at 100 %, and how much of it is air, which compact density tightens. */
const ROW = 42;
const ROW_AIR = 20;
const TOUCH_ROW = 48;
/** With this many groups a field to find one by its name comes with them. */
const FILTER_FROM = 9;
/** The rows it opens with room for, and what stands above and below them (title, field, the lists' and groups' buttons). */
const ROWS_IN_VIEW = 12;
const AROUND = 190;
/** All channels, Favorites, Recently watched. */
const VIEWS = 3;

export interface GroupsPanelProps {
  open: boolean;
  onClose(): void;
  anchor: RefObject<HTMLElement | null>;
  id: string;
  sourceId: string;
  radio: boolean;
  /** Every group of the source, the hidden ones too; undefined while they load. */
  groups: readonly Category[] | undefined;
  error: unknown;
  onRetry(): void;
  activeId: string | undefined;
  hrefFor(id?: string): string;
  isHidden(group: Category): boolean;
  onShow(group: Category, show: boolean): void;
  isLocked(id: string): boolean;
  onMenu(pos: { x: number; y: number }, group: Category): void;
  onManage(): void;
  /** The tags the groups carry before their names ("US| "), and the one the page is narrowed to. */
  regions: readonly GroupRegion[];
  region: string | null;
  onRegion(tag: string | null): void;
  /** Takes the words over to the search of the channels: they matched no group. */
  onSearchChannels(words: string): void;
  /** Brings the tools up to where they hold, for a panel with too little room under them. True while they are on their way. */
  onMakeRoom(): boolean;
}

/** Every group of the source: to open, and to show or hide. */
export function GroupsPanel(props: GroupsPanelProps) {
  const { t } = useTranslation('live');
  const room = useScaledPx(AROUND + ROW * Math.min(ROWS_IN_VIEW, (props.groups?.length ?? ROWS_IN_VIEW) + VIEWS));
  return (
    <ToolPanel
      open={props.open}
      onClose={props.onClose}
      anchor={props.anchor}
      title={t('groups')}
      width={PANEL_WIDTH}
      room={room}
      makeRoom={props.onMakeRoom}
      id={props.id}
      testId="live-groups-panel"
      focus={(panel) => panel.querySelector<HTMLElement>('input') ?? panel.querySelector<HTMLElement>('[data-group-row][tabindex="0"]')}
      className="overflow-hidden"
    >
      <Panel {...props} />
    </ToolPanel>
  );
}

function Panel(p: GroupsPanelProps) {
  const { t, i18n } = useTranslation('live');
  const locale = intlLocale(i18n.language);
  const format = numberFormat(locale);
  const [typed, setTyped] = useState('');
  const words = typed.trim();
  const scroller = useRef<HTMLDivElement>(null);
  const coarse = useMediaQuery('(pointer: coarse)', false);
  const height = useRowHeight(coarse ? TOUCH_ROW : ROW, ROW_AIR);
  const { groups, activeId } = p;

  const shown = useMemo(
    () => filterByName(groups ?? NO_GROUPS, (g) => g.name, foldForFilter(words), p.region, (g) => g.id === activeId),
    [groups, words, p.region, activeId],
  );
  // The page's own views lead the list, except while a name is looked for.
  const views: readonly { id: string | undefined; label: string }[] = words
    ? []
    : [
        { id: undefined, label: t(p.radio ? 'allStations' : 'allChannels') },
        { id: LIVE_VIEW_ID.favorites, label: t('favoritesGroup') },
        { id: LIVE_VIEW_ID.recent, label: t(p.radio ? 'recentStationsGroup' : 'recentGroup') },
      ];
  const lead = views.length;
  const count = shown.length + lead;
  const total = useMemo(() => (groups ?? NO_GROUPS).reduce((n, g) => (p.isHidden(g) ? n : n + g.itemCount), 0), [groups, p]);
  const hidden = (groups ?? NO_GROUPS).filter(p.isHidden).length;
  const viewAt = views.findIndex((v) => v.id === activeId);
  const at = viewAt >= 0 ? viewAt : shown.findIndex((g) => g.id === activeId) + lead;

  const virtualizer = useListVirtualizer({
    count,
    getScrollElement: () => scroller.current,
    estimateSize: () => height,
    overscan: 8,
    initialOffset: at > 4 ? (at - 3) * height : 0,
  });
  const measured = useRef(height);
  useLayoutEffect(() => {
    if (measured.current === height) return;
    measured.current = height;
    virtualizer.measure();
  }, [height, virtualizer]);
  useLayoutEffect(() => {
    if (at > 4 && scroller.current) scroller.current.scrollTop = (at - 3) * height;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- where it opens
  }, []);

  // One Tab stop, which the arrow keys move.
  const [cursor, setCursor] = useState<number | null>(null);
  const stop = cursor !== null && cursor < count ? cursor : Math.max(0, Math.min(at, count - 1));
  const wanted = useRef<{ index: number; part: string } | null>(null);
  useEffect(() => {
    const want = wanted.current;
    const el = want && scroller.current?.querySelector<HTMLElement>(`[data-row="${want.index}"] ${want.part}`);
    if (!el) return;
    wanted.current = null;
    el.focus({ preventScroll: true });
  });
  const moveTo = (index: number, part = ROW_LINK) => {
    const to = Math.max(0, Math.min(count - 1, index));
    wanted.current = { index: to, part };
    setCursor(to);
    virtualizer.scrollToIndex(to, { align: 'auto' });
    const el = scroller.current?.querySelector<HTMLElement>(`[data-row="${to}"] ${part}`) ?? scroller.current?.querySelector<HTMLElement>(`[data-row="${to}"] ${ROW_LINK}`);
    if (!el) return;
    wanted.current = null;
    el.focus({ preventScroll: true });
  };
  const onListKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !(e.target instanceof HTMLElement)) return;
    const row = e.target.closest<HTMLElement>('[data-row]');
    const index = Number(row?.dataset['row']);
    if (!row || !Number.isInteger(index)) return;
    const part = e.target.matches(ROW_SWITCH) ? ROW_SWITCH : ROW_LINK;
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 360) / height) - 1);
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      const group = shown[index - lead];
      if (!group || index < lead) return;
      const box = row.getBoundingClientRect();
      p.onMenu({ x: documentIsRtl() ? box.right - 32 : box.left + 32, y: box.bottom - 4 }, group);
    } else if (e.key === 'ArrowDown') moveTo(index + 1, part);
    else if (e.key === 'ArrowUp') moveTo(index - 1, part);
    else if (e.key === 'PageDown') moveTo(index + page, part);
    else if (e.key === 'PageUp') moveTo(index - page, part);
    else if (e.key === 'Home') moveTo(0, part);
    else if (e.key === 'End') moveTo(count - 1, part);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const toSwitch = (e.key === 'ArrowRight') !== documentIsRtl();
      row.querySelector<HTMLElement>(toSwitch ? ROW_SWITCH : ROW_LINK)?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  let list: ReactNode;
  if (p.error && !groups) {
    list = <ErrorState size="inline" title={t('groupsLoadFailed')} error={p.error} onRetry={p.onRetry} />;
  } else if (!groups) {
    list = (
      <div role="status" aria-busy="true" aria-label={t('loadingGroups')} className="grid px-3">
        {Array.from({ length: 8 }, (_, i) => (
          <span key={i} className="flex items-center gap-4" style={{ height }}>
            <Skeleton className="h-3.5 flex-1" />
            <Skeleton className="h-6 w-11 rounded-full" />
          </span>
        ))}
      </div>
    );
  } else if (groups.length === 0) {
    list = <p className="px-3 py-6 text-center text-body-sm text-fg-muted">{t('noGroups')}</p>;
  } else if (words && shown.length === 0) {
    list = (
      <div className="grid justify-items-start gap-3 px-3 py-3 text-body-sm text-fg-muted">
        <p className="[overflow-wrap:anywhere]">{t('noGroupsMatch', { query: words })}</p>
        <Button size="sm" variant="primary" className="h-auto min-h-9 max-w-full py-1.5 text-start break-words whitespace-normal" onClick={() => p.onSearchChannels(words)} data-testid="group-filter-search-channels">
          {t(p.radio ? 'searchStationsFor' : 'searchChannelsFor', { query: words })}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setTyped('')}>
          {t('clearSearch')}
        </Button>
      </div>
    );
  } else {
    list = (
      // Its rows are the way in for the keyboard, not the box that scrolls them.
      <div ref={scroller} tabIndex={-1} onKeyDown={onListKey} className="-mx-2.5 min-h-24 flex-1 overflow-y-auto overscroll-contain px-2.5" data-testid="group-list">
        <ul style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((v) => {
            const group = shown[v.index - lead];
            const view = views[v.index];
            const common = { index: v.index, tabbable: v.index === stop, onFocus: setCursor, onClose: p.onClose };
            return (
              <li key={view ? (view.id ?? '@all') : group?.id} data-row={v.index} className="absolute inset-x-0 top-0 flex items-center gap-2" style={{ height: v.size, transform: `translateY(${v.start}px)` }}>
                {view ? (
                  <Row {...common} to={p.hrefFor(view.id)} active={activeId === view.id} count={view.id ? undefined : format.format(total)}>
                    <span className="truncate">{view.label}</span>
                  </Row>
                ) : (
                  group && <GroupRow {...common} group={group} to={p.hrefFor(group.id)} active={group.id === activeId} count={format.format(group.itemCount)} hidden={p.isHidden(group)} locked={p.isLocked(group.id)} onShow={p.onShow} onMenu={p.onMenu} />
                )}
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(e) => {
        // The page's key that opens the panel closes it too, wherever the focus is in it.
        if (e.key.toLowerCase() !== 'b' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
        e.preventDefault();
        e.stopPropagation();
        p.onClose();
        p.anchor.current?.focus({ preventScroll: true });
      }}
    >
      {/* On a phone the sheet's own title says it. */}
      <div className="flex items-baseline gap-3 px-3 pt-1.5 pb-2.5 max-sm:pt-0">
        <h2 className="text-title-sm max-sm:hidden">{t('groups')}</h2>
        {hidden > 0 && <span className="text-body-sm text-fg-muted tabular sm:ms-auto">{t('hiddenGroupsCount', { count: hidden })}</span>}
      </div>
      {(groups?.length ?? 0) >= FILTER_FROM && (
        <div className="flex items-center gap-2 pb-2.5">
          <SearchInput
            size="sm"
            className="min-w-0 flex-1"
            value={typed}
            onChange={(v) => {
              setTyped(v);
              setCursor(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && count > 0) {
                e.preventDefault();
                e.stopPropagation();
                moveTo(0);
              }
            }}
            placeholder={t('filterGroups')}
            label={t('filterGroups')}
          />
          {p.regions.length > 0 && (
            <Select
              aria-label={t('region')}
              title={t('region')}
              className="h-9 w-auto max-w-32"
              value={p.region ?? ''}
              onValueChange={(v) => p.onRegion(v || null)}
              options={[
                { value: '', label: t('allRegions') },
                ...p.regions.map((r) => ({
                  value: r.tag,
                  label: r.tag === p.region ? r.tag : t('regionOption', { region: regionLabel(r.tag, locale), count: r.groups }),
                })),
              ]}
              data-testid="group-region"
            />
          )}
        </div>
      )}
      {list}
      <div className="mt-2 flex flex-wrap gap-1 border-t border-divider pt-2">
        {!p.radio && (
          <>
            <Button size="sm" variant="ghost" icon={<ListPlus aria-hidden size={16} />} onClick={() => openCreateList({ openAfter: false })}>
              {t('lists:newList')}
            </Button>
            <Button size="sm" variant="ghost" icon={<ListVideo aria-hidden size={16} />} onClick={() => openManageLists()}>
              {t('lists:manageLists')}
            </Button>
          </>
        )}
        <Button size="sm" variant="ghost" icon={<SlidersHorizontal aria-hidden size={16} />} onClick={p.onManage}>
          {t('manageCategoriesEllipsis')}
        </Button>
        <HiddenChannelsButton sourceId={p.sourceId} />
      </div>
    </div>
  );
}

const NO_GROUPS: readonly Category[] = [];
const ROW_LINK = '[data-group-row]';
const ROW_SWITCH = '[role=switch]';

interface RowProps {
  index: number;
  to: string;
  active: boolean;
  tabbable: boolean;
  count: string | undefined;
  onFocus(index: number): void;
  onClose(): void;
}

function Row({ index, to, active, tabbable, count, onFocus, onClose, off = false, title, children, menu }: RowProps & { off?: boolean; title?: string; children: ReactNode; menu?: object }) {
  // A rest on the link reads its first channels ahead, so a press shows them at once.
  const intent = useRouteIntent(to);
  return (
    <Link
      {...intent}
      to={to}
      state={KEEP_SCROLL}
      data-group-row=""
      data-autofocus={active ? '' : undefined}
      tabIndex={tabbable ? 0 : -1}
      aria-current={active ? 'page' : undefined}
      title={title}
      onClick={onClose}
      onFocus={(e) => {
        onFocus(index);
        intent.onFocus(e);
      }}
      {...menu}
      className={cn(
        'flex h-full min-w-0 flex-1 touch-manipulation items-center gap-2 rounded-lg px-3 text-ui select-none [-webkit-touch-callout:none]',
        active ? 'on-pale font-semibold' : 'hover:bg-hover',
        off && 'text-fg-subtle',
      )}
    >
      {children}
      {count && <span className={cn('ms-auto shrink-0 ps-2 text-body-sm font-normal tabular', active ? 'text-current' : 'text-fg-subtle')}>{count}</span>}
    </Link>
  );
}

const GroupRow = memo(function GroupRow({
  group,
  hidden,
  locked,
  onShow,
  onMenu,
  ...row
}: RowProps & { group: Category; hidden: boolean; locked: boolean; onShow(group: Category, show: boolean): void; onMenu(pos: { x: number; y: number }, group: Category): void }) {
  const { t } = useTranslation('live');
  const longPress = useLongPress((x, y) => onMenu({ x, y }, group));
  const name = plainChannelName(group.name, false);
  return (
    <>
      <Row
        {...row}
        off={hidden}
        title={group.name}
        menu={{
          ...longPress,
          onContextMenu: (e: MouseEvent) => {
            e.preventDefault();
            onMenu({ x: e.clientX, y: e.clientY }, group);
          },
        }}
      >
        <ChannelName name={group.name} className="min-w-0 truncate text-match-parent" />
        {locked && <Lock size={13} role="img" aria-label={t('locked')} className="shrink-0" data-testid="group-locked" />}
      </Row>
      <Switch tabIndex={row.tabbable ? 0 : -1} checked={!hidden} onCheckedChange={(on) => onShow(group, on)} aria-label={t('showGroup', { group: name })} className="me-1" />
    </>
  );
});
