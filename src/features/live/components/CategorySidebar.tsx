import { EllipsisVertical, EyeOff, Lock, SlidersHorizontal } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import type { Category } from '@/api/types';
import { useRouteIntent } from '@/shell/routeIntent';

import { Button, cn, ErrorState, IconButton, SearchInput, Select, Skeleton, useListVirtualizer, useRowHeight } from '@/ui';
import { intlLocale } from '@/lib/intl';
import { useLongPress } from '../hooks/useLongPress';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { groupRegion, groupRegions, readRegion, regionLabel, writeRegion } from '../lib/groupRegion';
import { documentIsRtl } from '../lib/rtl';
import { ChannelName } from './ChannelLogo';

/** A group row's slot at 100 %. */
const ROW = 36;
/**
 * The slot's vertical breathing room at 100 %, which compact density tightens:
 * 36 px less the text-sm line (1.25rem = 18.75 px at the 15 px root).
 */
const ROW_SPACING = 17;
/** A group row's slot on a touch screen: a 44 px target, as the channel rows' menus have. */
const TOUCH_ROW = 44;
/** Index of the "All channels" link in the keyboard order (the groups follow from 0). */
const ALL = -1;

export interface CategorySidebarProps {
  categories: Category[] | undefined;
  /** total categories including hidden ones (undefined while unknown) */
  hiddenCount: number;
  isLoading: boolean;
  error: unknown;
  onRetry(): void;
  activeId?: string;
  hrefFor(categoryId?: string): string;
  onManage(): void;
  onNavigate?(): void;
  totalLabel: string;
  /** Opens a group's context menu (right click, the context-menu key, Shift+F10). */
  onGroupMenu?(pos: { x: number; y: number }, category: Category): void;
  /** Parental Ask mode: the group asks for the PIN, so its row carries a lock. */
  isLocked?(categoryId: string): boolean;
  /**
   * LG-12: views pinned above "All channels" (Favorites, Recently watched). Their `id` goes through
   * `hrefFor` like a group's and is `activeId` while open; they are not filtered and have no menu.
   */
  pinned?: readonly { id: string; label: string; icon: ReactNode; count?: ReactNode }[];
  /** Drawn after the pinned views, in their row slot (`rowHeight`): Live's Hidden channels. */
  afterPinned?(rowHeight: number): ReactNode;
  /**
   * A single group holds what "All" holds: leave its row and the filter out (Radio, whose
   * playlists often file every station under one group), unless it is the open one.
   */
  hideLoneGroup?: boolean;
  /**
   * Where the region picker keeps its choice (`${sourceId}:${contentType}`). The picker shows when
   * most groups carry a country tag ("US| ", "UK: "), as in big international playlists.
   */
  regionScope?: string;
  /** Told when the user picks a region (the page reads the pick again from storage). */
  onRegionChange?(): void;
  /**
   * In the groups drawer, whose title already says "Groups": the section heading is for screen
   * readers only, and the region select takes the row, so "All regions" reads in full in every locale.
   */
  inDrawer?: boolean;
  /**
   * Takes a filter that matched no group over to the channel search (a channel's name typed into
   * the groups filter, the first search box on the page). `stations` names Radio's items.
   */
  onSearchChannels?(query: string): void;
  stations?: boolean;
}

export function linkClass(active: boolean): string {
  return `flex h-full items-center gap-2 rounded-md px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-focus ${
    active ? 'tuning-tick bg-selected font-medium text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg'
  }`;
}

/** The active row's count steps up to fg-muted with its label (both hold 4.5:1 on the selected fill). */
export function countClass(active: boolean): string {
  return `text-xs tabular-nums ${active ? 'text-fg-muted' : 'text-fg-subtle'}`;
}

/** Case- and accent-insensitive form for the group filter: "espana" finds "España", "ÉCOLE" finds "ecole". */
export function foldForFilter(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

const NO_GROUPS: Category[] = [];
const groupName = (c: Category) => c.name;

/** Ends each folded name in {@link FoldedNames.text}; a typed filter holding it is compared name by name. */
const NAME_END = '\u0000';

interface FoldedNames {
  /** Every name folded by {@link foldForFilter}, each followed by NAME_END. */
  text: string;
  /** Where each name starts in `text`, and `text.length` last. */
  starts: Int32Array;
  /** The last filter searched for and the names holding it: a filter typed on from it searches only those. */
  last?: { q: string; hits: number[] };
}

/** Per list: its names folded for the filter, and their regions, each worked out on first use. */
const nameIndexes = new WeakMap<readonly object[], { folded?: FoldedNames; regions?: (string | null)[] }>();

function foldNames<T>(list: readonly T[], nameOf: (item: T) => string): FoldedNames {
  const starts = new Int32Array(list.length + 1);
  let text = '';
  for (let i = 0; i < list.length; i++) {
    starts[i] = text.length;
    text += foldForFilter(nameOf(list[i]!)) + NAME_END;
  }
  starts[list.length] = text.length;
  return { text, starts };
}

/**
 * Indices of the names holding `q`, in order: one search through all the names, which skips to
 * the next name after a hit, or through the last filter's hits only when `q` holds that filter.
 */
function namesHolding(names: FoldedNames, q: string): number[] {
  const { text, starts, last } = names;
  if (last?.q === q) return last.hits;
  const out: number[] = [];
  const count = starts.length - 1;
  if (q.includes(NAME_END)) {
    for (let i = 0; i < count; i++) if (text.slice(starts[i]!, starts[i + 1]! - 1).includes(q)) out.push(i);
  } else {
    // The names to search, in order: every name, or the last filter's hits when `q` holds it.
    const from = last && q.includes(last.q) ? last.hits : undefined;
    const total = from ? from.length : count;
    const nameAt = (k: number) => (from ? from[k]! : k);
    // Each search finds the next hit at or after the next name to search; the names it passed hold none.
    for (let k = 0; k < total; k++) {
      const at = text.indexOf(q, starts[nameAt(k)]!);
      if (at < 0) break;
      while (k + 1 < total && starts[nameAt(k + 1)]! <= at) k++;
      const i = nameAt(k);
      if (at < starts[i + 1]!) out.push(i);
    }
  }
  names.last = { q, hits: out };
  return out;
}

/**
 * The items of `list` whose name holds `q` (already folded by {@link foldForFilter}) and, with
 * `region`, whose name carries that region's tag ({@link groupRegion}) or that `keep` names, in
 * order. A list's names are folded and their regions read once, and a keystroke then searches them
 * as one text: folding 20,000 group names on each keystroke took 7 ms. Read a list with one `nameOf` only.
 */
export function filterByName<T extends object>(list: readonly T[], nameOf: (item: T) => string, q: string, region: string | null, keep?: (item: T) => boolean): T[] {
  if (!q && !region) return list.slice();
  let index = nameIndexes.get(list);
  if (!index) {
    index = {};
    nameIndexes.set(list, index);
  }
  const regions = region ? (index.regions ??= list.map((item) => groupRegion(nameOf(item)))) : undefined;
  const inRegion = (i: number) => !regions || regions[i] === region || !!keep?.(list[i]!);
  const out: T[] = [];
  if (q) {
    for (const i of namesHolding((index.folded ??= foldNames(list, nameOf)), q)) if (inRegion(i)) out.push(list[i]!);
  } else {
    for (let i = 0; i < list.length; i++) if (inRegion(i)) out.push(list[i]!);
  }
  return out;
}

export function CategorySidebar(props: CategorySidebarProps) {
  const { t, i18n } = useTranslation('live');
  const fmt = useMemo(() => new Intl.NumberFormat(intlLocale(i18n.language)), [i18n.language]);
  const [filter, setFilter] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  // Rows follow the UI scale, and compact density tightens them. A finger gets the 44 px target.
  const coarse = useMediaQuery('(pointer: coarse)', false);
  const rowHeight = useRowHeight(coarse ? TOUCH_ROW : ROW, coarse ? ROW_SPACING + TOUCH_ROW - ROW : ROW_SPACING);

  const lone = !!props.hideLoneGroup && props.categories?.length === 1 && props.categories[0]!.id !== props.activeId;
  const regions = useMemo(() => groupRegions((props.categories ?? []).map((c) => c.name)), [props.categories]);
  // The pick of the scope on show: the sidebar stays mounted when Live TV moves to another source or
  // to Radio, so the stored pick is read again for the new scope in the same render.
  const [picked, setPicked] = useState(() => ({ scope: props.regionScope, tag: readRegion(props.regionScope) }));
  let regionPick = picked.tag;
  if (picked.scope !== props.regionScope) {
    regionPick = readRegion(props.regionScope);
    setPicked({ scope: props.regionScope, tag: regionPick });
  }
  // A tag the playlist no longer has shows every group.
  const region = regionPick && regions.some((r) => r.tag === regionPick) ? regionPick : null;
  const visible = useMemo(() => {
    if (lone) return [];
    const q = foldForFilter(filter.trim());
    // The open group stays listed whatever the region, so the list never loses the page on show.
    return filterByName(props.categories ?? NO_GROUPS, groupName, q, region, (c) => c.id === props.activeId);
  }, [props.categories, filter, lone, region, props.activeId]);
  const allCount = useMemo(() => (props.categories ?? []).reduce((n, c) => n + c.itemCount, 0), [props.categories]);

  // The open group is in view on arrival, even when it is row 1500 of a virtualized list:
  // the first paint already starts a few rows above it, and later changes scroll to it.
  const activeIndex = useMemo(() => (props.activeId ? visible.findIndex((c) => c.id === props.activeId) : -1), [visible, props.activeId]);
  const initialTop = activeIndex > 3 ? (activeIndex - 3) * rowHeight : 0;
  const virtualizer = useListVirtualizer({
    count: visible.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
    // No initialRect: the window's size stands in until the sidebar's own comes in after the first
    // layout (P2-LIVE-1). A 600 px guess rendered the groups again before a tall window's first paint.
    initialOffset: initialTop,
  });
  // A new scale or density: drop the cached row sizes so every row takes the new height.
  const measuredHeight = useRef(rowHeight);
  useLayoutEffect(() => {
    if (measuredHeight.current === rowHeight) return;
    measuredHeight.current = rowHeight;
    virtualizer.measure();
  }, [rowHeight, virtualizer]);
  const scrolledFor = useRef<string | undefined>(activeIndex >= 0 ? props.activeId : undefined);
  useLayoutEffect(() => {
    // initialOffset placed the virtualizer; make the element agree with it.
    if (initialTop > 0 && scrollRef.current) scrollRef.current.scrollTop = initialTop;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (activeIndex < 0 || scrolledFor.current === props.activeId) return;
    scrolledFor.current = props.activeId;
    virtualizer.scrollToIndex(activeIndex, { align: 'auto' });
  }, [activeIndex, props.activeId, virtualizer]);

  const pinnedCount = props.pinned?.length ?? 0;
  // Roving focus: one tab stop for the pinned views, All channels and the groups (the open one,
  // else All channels), and the arrows move between them. Each was a Tab stop of its own.
  const [cursor, setCursor] = useState<number | null>(null);
  const pinnedOpen = props.pinned?.findIndex((p) => p.id === props.activeId) ?? -1;
  const openStop = pinnedOpen >= 0 ? ALL - pinnedCount + pinnedOpen : activeIndex >= 0 ? activeIndex : ALL;
  const tabStop = cursor !== null && cursor >= ALL - pinnedCount && cursor < visible.length ? cursor : openStop;
  const focusPending = useRef<number | null>(null);
  useEffect(() => {
    const i = focusPending.current;
    if (i === null) return;
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-cat-index="${i}"]`);
    if (el) {
      el.focus({ preventScroll: true });
      focusPending.current = null;
    }
  });
  const moveTo = (i: number) => {
    const next = Math.max(ALL - pinnedCount, Math.min(visible.length - 1, i));
    if (next <= ALL) setCursor(next);
    if (next === ALL) {
      navRef.current?.querySelector<HTMLElement>('[data-cat-index="all"]')?.focus();
      return;
    }
    if (next < ALL) {
      // The pinned views sit above All channels, in order.
      navRef.current?.querySelector<HTMLElement>(`[data-cat-index="pin-${next - ALL + pinnedCount}"]`)?.focus();
      return;
    }
    focusPending.current = next;
    setCursor(next);
    virtualizer.scrollToIndex(next, { align: 'auto' });
    // Already rendered (the common case): focus now; the effect covers rows still off screen.
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-cat-index="${next}"]`);
    if (el) {
      el.focus({ preventScroll: true });
      focusPending.current = null;
    }
  };
  const indexOf = (el: EventTarget): number | null => {
    if (!(el instanceof HTMLElement)) return null;
    const raw = el.dataset.catIndex;
    if (raw === undefined) return null;
    if (raw.startsWith('pin-')) return ALL - pinnedCount + Number(raw.slice(4));
    return raw === 'all' ? ALL : Number(raw);
  };
  /** The group menu for the focused link, anchored near its inline start (its right edge in RTL). */
  const openGroupMenu = (target: EventTarget, at: number): boolean => {
    const c = at === ALL ? undefined : visible[at];
    if (!c || !props.onGroupMenu || !(target instanceof HTMLElement)) return false;
    const r = target.getBoundingClientRect();
    props.onGroupMenu({ x: documentIsRtl() ? r.right - 32 : r.left + 32, y: r.bottom - 4 }, c);
    return true;
  };
  const onListKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const at = indexOf(e.target);
    if (at === null) return;
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      if (openGroupMenu(e.target, at)) e.preventDefault();
      return;
    }
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 480) / rowHeight) - 1);
    switch (e.key) {
      case 'ArrowDown':
        moveTo(at + 1);
        break;
      case 'ArrowUp':
        moveTo(at - 1);
        break;
      case 'PageDown':
        moveTo(at + page);
        break;
      case 'PageUp':
        moveTo(Math.max(0, at - page));
        break;
      case 'Home':
        moveTo(ALL - pinnedCount);
        break;
      case 'End':
        moveTo(visible.length - 1);
        break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        // Toward the inline end: over to the channel list's cursor row (a remote has arrows and OK,
        // no Tab). Not from the drawer, which covers the list.
        if (e.shiftKey || e.key !== (documentIsRtl() ? 'ArrowLeft' : 'ArrowRight') || navRef.current?.closest('[role="dialog"]')) return;
        const row = document.querySelector<HTMLElement>('[data-testid="channel-list"] [data-row-index][tabindex="0"]');
        if (!row) return;
        row.focus();
        break;
      }
      default:
        return;
    }
    e.preventDefault();
  };

  // Read once for every row (P2-LIVE-3): a `useTranslation` per row subscribed each to i18next.
  const lockedLabel = t('locked');
  const menuLabel = t('groupMenu');
  // One handler for every row, so the memoized rows re-render only when their own props change: new
  // closures per row re-rendered every group on screen (with its link and route intent) whenever
  // the sidebar did, as on each group switch.
  // (A local ref, not guide/useStable: a Live import of that shared module moved it into another
  // chunk, and Search then loaded the player's controls; pnpm size:check caught it.)
  const onGroupMenu = useRef(props.onGroupMenu);
  onGroupMenu.current = props.onGroupMenu;
  const groupMenu = useCallback((pos: { x: number; y: number }, c: Category, index: number) => {
    setCursor(index);
    onGroupMenu.current?.(pos, c);
  }, []);
  const allHidden = !props.isLoading && !props.error && (props.categories?.length ?? 0) === 0 && props.hiddenCount > 0;
  const allActive = !props.activeId;

  return (
    <nav ref={navRef} aria-label={t('groups')} className="flex h-full min-h-0 flex-col" onKeyDown={onListKey} data-testid="group-nav">
      <div className="flex items-center gap-1 px-3 pt-3 pb-2">
        {/* The drawer's own title already says Groups, to sight and to screen readers. */}
        {props.inDrawer ? null : <h2 className="flex-1 text-sm font-semibold text-fg">{t('groups')}</h2>}
        {regions.length > 0 && !lone ? (
          <Select
            aria-label={t('region')}
            title={t('region')}
            // The toolbar's one height: 30 px, as the Manage button beside it.
            className={cn('h-8 ps-2 pe-7', props.inDrawer ? 'min-w-0 flex-1' : 'w-auto max-w-28')}
            value={region ?? ''}
            onValueChange={(v) => {
              const next = v || null;
              writeRegion(props.regionScope, next);
              setPicked({ scope: props.regionScope, tag: next });
              setCursor(null);
              props.onRegionChange?.();
            }}
            options={[
              // In the column's narrow header the closed select says "All" ("Todas las regiones"
              // did not fit 105 px); the drawer has the room for the full words.
              { value: '', label: t(!region && !props.inDrawer ? 'allRegionsShort' : 'allRegions') },
              // "UK · United Kingdom · 3 groups" in the list (a bare 3 read as a count of channels);
              // the picked one reads "UK" alone, which is what the closed select shows in its narrow header.
              ...regions.map((r) => ({
                value: r.tag,
                label: r.tag === region ? r.tag : t('regionOption', { region: regionLabel(r.tag, intlLocale(i18n.language)), count: r.groups }),
              })),
            ]}
            data-testid="group-region"
          />
        ) : null}
        <IconButton size="sm" label={t('manageCategories')} icon={<SlidersHorizontal className="size-4" />} onClick={props.onManage} className="ms-auto" />
      </div>
      {lone ? null : (
        <div className="px-3 pb-2">
          <SearchInput
            size="sm"
            value={filter}
            onChange={(v) => {
              setFilter(v);
              setCursor(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && filter) {
                e.preventDefault();
                e.stopPropagation();
                setFilter('');
              } else if (e.key === 'ArrowDown' && visible.length > 0) {
                // Down from the filter goes straight to the first match.
                e.preventDefault();
                e.stopPropagation();
                moveTo(0);
              }
            }}
            placeholder={t('filterGroups')}
            label={t('filterGroups')}
          />
        </div>
      )}

      {props.pinned?.map((p, k) => {
        const on = props.activeId === p.id;
        return (
          <div key={p.id} className="px-2" style={{ height: rowHeight }}>
            <ViewLink
              to={props.hrefFor(p.id)}
              onClick={props.onNavigate}
              onFocus={() => setCursor(ALL - pinnedCount + k)}
              data-cat-index={`pin-${k}`}
              tabIndex={tabStop === ALL - pinnedCount + k ? 0 : -1}
              aria-current={on ? 'page' : undefined}
              className={linkClass(on)}
            >
              <span aria-hidden className={`flex shrink-0 ${on ? 'text-accent' : 'text-fg-subtle'}`}>
                {p.icon}
              </span>
              <span className="flex-1 truncate">{p.label}</span>
              {p.count === undefined ? null : <span className={countClass(on)}>{p.count}</span>}
            </ViewLink>
          </div>
        );
      })}
      {props.afterPinned?.(rowHeight)}
      <div className="px-2" style={{ height: rowHeight }}>
        {/* Plain links with an explicit aria-current: radio groups differ only in `?category=`, which NavLink ignores. */}
        <ViewLink
          to={props.hrefFor(undefined)}
          onClick={props.onNavigate}
          onFocus={() => setCursor(ALL)}
          data-cat-index="all"
          tabIndex={tabStop === ALL ? 0 : -1}
          aria-current={allActive ? 'page' : undefined}
          className={linkClass(allActive)}
        >
          <span className="flex-1 truncate">{props.totalLabel}</span>
          <span className={countClass(allActive)}>{props.categories ? fmt.format(allCount) : ''}</span>
        </ViewLink>
      </div>

      {props.error ? (
        // Sized for the 14 px rows of this column, and says what failed (the channel list still works).
        <ErrorState size="inline" title={t('groupsLoadFailed')} error={props.error} onRetry={props.onRetry} />
      ) : props.isLoading ? (
        <div className="flex flex-col px-2 pt-0.5" aria-busy="true" aria-label={t('loadingGroups')}>
          {Array.from({ length: 10 }, (_, i) => (
            // One slot per row, like the loaded links, so the column does not shift.
            <div key={i} className="flex items-center px-2.5" style={{ height: rowHeight }}>
              <Skeleton className="h-3.5 flex-1" />
            </div>
          ))}
        </div>
      ) : allHidden ? (
        <div className="flex flex-col items-start gap-2 px-4 pt-3 text-sm text-fg-muted">
          <EyeOff className="size-4" aria-hidden />
          <p>{t('allGroupsHidden')}</p>
          <Button size="sm" onClick={props.onManage}>
            {t('showGroups')}
          </Button>
        </div>
      ) : visible.length === 0 && filter ? (
        <div className="flex flex-col items-start gap-2 px-4 pt-3 text-sm text-fg-muted">
          <p>{t('noGroupsMatch', { query: filter })}</p>
          {props.onSearchChannels ? (
            <Button
              size="sm"
              variant="primary"
              // The whole query on two lines if it must, never cut: it is what the button carries over.
              className="h-auto min-h-8 max-w-full py-1.5 text-start break-words whitespace-normal"
              onClick={() => {
                const q = filter.trim();
                setFilter('');
                props.onSearchChannels?.(q);
              }}
              data-testid="group-filter-search-channels"
            >
              {t(props.stations ? 'searchStationsFor' : 'searchChannelsFor', { query: filter.trim() })}
            </Button>
          ) : null}
          <Button size="sm" onClick={() => setFilter('')}>
            {t('clearSearch')}
          </Button>
        </div>
      ) : (
        // tabIndex -1: with the roving stop on a pinned row above, Chrome made the scroller its own
        // unnamed Tab stop (w-a11y-01); the arrows reach every group from that stop.
        <div ref={scrollRef} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3" data-testid="group-list">
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((v) => {
              const c = visible[v.index]!;
              const active = props.activeId === c.id;
              const locked = props.isLocked?.(c.id) ?? false;
              return (
                <div
                  key={c.id}
                  className="group/grp flex min-w-0 items-center"
                  style={{ position: 'absolute', top: 0, left: 0, right: 0, height: v.size, transform: `translateY(${v.start}px)` }}
                >
                  <GroupLink
                    category={c}
                    index={v.index}
                    to={props.hrefFor(c.id)}
                    active={active}
                    locked={locked}
                    tabbable={v.index === tabStop}
                    count={fmt.format(c.itemCount)}
                    lockedLabel={lockedLabel}
                    menuLabel={menuLabel}
                    onNavigate={props.onNavigate}
                    onFocus={setCursor}
                    onMenu={props.onGroupMenu ? groupMenu : undefined}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
      {props.hiddenCount > 0 && !allHidden ? (
        <button
          type="button"
          onClick={props.onManage}
          className="mx-3 mb-3 flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-fg-subtle outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
        >
          <EyeOff className="size-3.5" aria-hidden />
          {t('hiddenGroupsCount', { count: props.hiddenCount })}
        </button>
      ) : null}
    </nav>
  );
}

/**
 * A pinned view's link or All channels. A rest of the pointer or focus on it asks for the view's
 * first data (`useRouteIntent`), as on a group's link.
 */
function ViewLink({ to, onFocus, ...rest }: ComponentProps<typeof Link> & { to: string }) {
  const intent = useRouteIntent(to);
  return (
    <Link
      {...intent}
      to={to}
      onFocus={(e) => {
        onFocus?.(e);
        intent.onFocus(e);
      }}
      {...rest}
    />
  );
}

/** Made once, so a group row's re-render skips its icon (P2-LIVE-3). */
const GROUP_MENU_ICON = <EllipsisVertical size={16} />;

/**
 * A group's row: its link, and its menu (LG-13) from a right click, the context-menu key (the
 * list's own handler), a long press, or on touch a ⋮ button. iOS Safari fires no `contextmenu` on
 * a long press, so "Add all to list…" and "Open in TV guide" were out of reach on an iPhone or
 * iPad. The button, not the link, says it opens a menu: the link navigates.
 */
const GroupLink = memo(function GroupLink({
  category: c,
  index,
  to,
  active,
  locked,
  tabbable,
  count,
  lockedLabel,
  menuLabel,
  onNavigate,
  onFocus,
  onMenu,
}: {
  category: Category;
  index: number;
  to: string;
  active: boolean;
  locked: boolean;
  tabbable: boolean;
  count: string;
  /** `t('locked')` and `t('groupMenu')`, from the sidebar. */
  lockedLabel: string;
  menuLabel: string;
  onNavigate?(): void;
  /** Told the row's index (the list's roving cursor). */
  onFocus(index: number): void;
  onMenu?(pos: { x: number; y: number }, category: Category, index: number): void;
}) {
  const longPress = useLongPress((x, y) => onMenu?.({ x, y }, c, index));
  // A rest on the link asks for the group's first page with its now/next and favourite flags, so
  // a click shows complete rows at once. Rows that scroll under a still pointer do not count.
  const intent = useRouteIntent(to);
  // Inside the row's slot (a flex row): the link, then the ⋮ (over the row's end with a mouse).
  return (
    <>
      <Link
        {...intent}
        to={to}
        onClick={onNavigate}
        onFocus={(e) => {
          onFocus(index);
          intent.onFocus(e);
        }}
        data-cat-index={index}
        tabIndex={tabbable ? 0 : -1}
        aria-current={active ? 'page' : undefined}
        onContextMenu={
          onMenu
            ? (e) => {
                e.preventDefault();
                onMenu({ x: e.clientX, y: e.clientY }, c, index);
              }
            : undefined
        }
        {...(onMenu ? longPress : undefined)}
        // No callout or text selection on a long press (iOS would offer to open the link).
        className={cn(
          linkClass(active),
          'min-w-0 flex-1',
          // The row stays lit while the pointer is on its ⋮.
          onMenu && 'touch-manipulation select-none [-webkit-touch-callout:none]',
          onMenu && !active && 'group-hover/grp:bg-hover group-hover/grp:text-fg',
        )}
        title={locked ? `${c.name} (${lockedLabel})` : c.name}
      >
        {/* Drawn as a channel row draws its name: "PRIME ᴿᴬᵂ" and a quiet "US" after it (w-realdata-13). */}
        <ChannelName name={c.name} className="min-w-0 flex-1 truncate text-match-parent" />
        {locked ? <Lock data-testid="group-locked" className="size-3.5 shrink-0 text-fg-subtle" role="img" aria-label={lockedLabel} /> : null}
        <span className={countClass(active)}>{count}</span>
      </Link>
      {onMenu ? (
        <IconButton
          size="sm"
          tabIndex={-1}
          label={menuLabel}
          aria-haspopup="menu"
          icon={GROUP_MENU_ICON}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            // Under the button from its inline start, as a channel row's ⋮ opens.
            onMenu({ x: documentIsRtl() ? r.right : r.left, y: r.bottom + 2 }, c, index);
          }}
          // With a mouse it floats over the row's end on hover, and while the row has keyboard focus,
          // as a channel row's ⋮ does (w-walkthrough-12): the right click was the only way in. It
          // fits the row at any density. On touch it sits in the row's flow, always shown, 44 px
          // wide and the row's own height, so it never reaches into the next row.
          className={cn(
            'absolute inset-y-0.5 end-1 h-auto w-7 rounded-md border border-edge bg-surface-2 opacity-0 shadow-2',
            'group-hover/grp:opacity-100 group-has-[:focus-visible]/grp:opacity-100',
            'pointer-coarse:static pointer-coarse:h-full pointer-coarse:min-h-0 pointer-coarse:shrink-0 pointer-coarse:rounded-md pointer-coarse:border-transparent pointer-coarse:bg-transparent pointer-coarse:opacity-100 pointer-coarse:shadow-none',
          )}
          data-testid="group-menu-button"
        />
      ) : null}
    </>
  );
});
