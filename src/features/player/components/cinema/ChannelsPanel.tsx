import { CalendarClock } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { rpc } from '@/api/transport';
import { itemKey, sameRef, type Channel } from '@/api/types';
import { canBrowseArchive, archivePath } from '@/features/live/lib/archive';
import { ms } from '@/features/live/lib/epgTime';
import { plainChannelName } from '@/lib/channelName';
import { timeLeftText } from '@/lib/timeLeft';
import { NowTile } from '@/shell/NowTile';
import { Button } from '@/ui/Button';
import { ChipRow } from '@/ui/ChipRow';
import { SearchInput } from '@/ui/SearchInput';
import { chipClass } from '@/ui/Misc';
import { useRowHeight, useScaledPx } from '@/ui/scale';
import { useListVirtualizer } from '@/ui/virtualizer';

import { cn } from '../../cn';
import { focusIsLost } from '../../format';
import { currentLiveKey, playHistoryEntry, setHistoryOpen, useHistoryStore } from '../../history';
import { airedShare } from '../../nowNext';
import { closePanel } from '../../panel';
import { playChannel, usePlayerStore } from '../../store';
import { usePlayerSettings } from '../../useSettings';
import { fetchChannelInfo } from '../../zapBanner';
import { PanelNowLines } from '../ChannelPanelGuide';
import { locateChannel } from '../channelPanelLocate';
import { useClock } from '../onAir';
import { PAGE, pageArgs, scopeKey, scopeOf, useChannelPages, useScopeNames, useWholeList, zapContextFor, type ChannelScope } from './channelPages';
import { useLiveChannel } from './ItemActions';
import { InHead, PageLink } from './panelParts';

/** A tile's slot at 100 %: its picture, its padding and the gap under it. */
const ROW = 66;
const ROW_SPACING = 14;
/** The narrowest a tile gets before a column goes. */
const MIN_TILE = 278;
/** Groups offered as chips. A provider can have a thousand; the rest are a search away, and all of them on Live TV. */
const MAX_GROUPS = 60;
const SEARCH_DELAY_MS = 200;

const nameOf = (s: ChannelScope): string => (s.kind === 'group' || s.kind === 'list' ? s.id : '');

/** The groups to offer: the first ones, with the chosen one always among them. */
function shownGroups<T extends { id: string }>(groups: readonly T[], chosen: string): T[] {
  const first = groups.slice(0, MAX_GROUPS);
  const own = groups.find((g) => g.id === chosen);
  return own && !first.includes(own) ? [own, ...first] : first;
}

/**
 * The channels, with what is on each, under the picture: a press changes the picture and the panel
 * stays for the next. It opens on the list channel up and down walk, at the channel that plays.
 */
export function ChannelsPanel() {
  const { t, i18n } = useTranslation('player');
  const { t: tl } = useTranslation('live');
  const zap = usePlayerStore((s) => s.zapContext);
  const current = usePlayerStore((s) => s.source?.ref);
  const strip = usePlayerSettings()?.stripCountryPrefix;
  const watchedBefore = useHistoryStore((s) => s.open);
  const hasHistory = useHistoryStore((s) => s.entries.length > 1);
  const channelSource = zap?.sourceId ?? current?.sourceId;
  const [picked, setPicked] = useState<ChannelScope>(() => scopeOf(zap, channelSource));
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  /** A search that found nothing in a group or list was widened to the whole source. */
  const [everywhere, setEverywhere] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setQuery(search.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(id);
  }, [search]);
  useEffect(() => {
    if (!query) setEverywhere(false);
  }, [query]);

  const searching = query !== '';
  const chosen: ChannelScope = watchedBefore ? { kind: 'recent' } : picked;
  const scope: ChannelScope = everywhere && searching ? { kind: 'all' } : chosen;
  const whole = scope.kind === 'all' || scope.kind === 'group' ? null : scope;
  const list = useWholeList(whole, query);
  const pages = useChannelPages(channelSource, scope.kind === 'group' ? scope.id : undefined, query, !whole);
  const { cache } = whole ? list : pages;
  const failed = whole ? list.failed : pages.failed;
  const { ensure, seed } = pages;
  const { groups, listName } = useScopeNames(channelSource, picked.kind === 'list' ? picked.id : undefined);
  const choose = (next: ChannelScope): void => {
    setHistoryOpen(next.kind === 'recent');
    if (next.kind !== 'recent') setPicked(next);
  };

  // ------------------------------------------------------------------ the grid
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = (): void => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const minTile = useScaledPx(MIN_TILE);
  const columns = Math.max(1, Math.floor(width / minTile));
  const total = cache.total ?? 0;
  const rowHeight = useRowHeight(ROW, ROW_SPACING);
  const virtualizer = useListVirtualizer({
    count: Math.ceil(total / columns),
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    // A row is several channels wide, and each without a guide of its own is a question to its provider.
    overscan: 1,
  });
  const measured = useRef(rowHeight);
  useLayoutEffect(() => {
    if (measured.current === rowHeight) return;
    measured.current = rowHeight;
    virtualizer.measure();
  }, [rowHeight, virtualizer]);
  const rows = virtualizer.getVirtualItems();
  const first = (rows[0]?.index ?? 0) * columns;
  const last = Math.min(Math.max(0, total - 1), ((rows[rows.length - 1]?.index ?? 0) + 1) * columns - 1);
  useEffect(() => {
    if (!whole) ensure(0);
  }, [whole, ensure]);
  useEffect(() => {
    if (whole || cache.total === null) return;
    for (let p = Math.floor(first / PAGE); p <= Math.floor(last / PAGE); p++) if (!cache.pages.has(p)) ensure(p);
  }, [whole, first, last, cache, ensure]);
  const at = useMemo(
    () =>
      (i: number): Channel | undefined =>
        cache.pages.get(Math.floor(i / PAGE))?.[i % PAGE],
    [cache],
  );

  // ------------------------------------------------------------------ where the playing channel is
  const place = `${scopeKey(scope)}|${channelSource}|${current ? itemKey(current) : ''}`;
  const [found, setFound] = useState<{ place: string; index: number } | null>(null);
  const cacheNow = useRef(cache);
  cacheNow.current = cache;
  useEffect(() => {
    if (searching) return;
    if (!current) return setFound({ place, index: -1 });
    const loaded = (): number => {
      for (const [p, items] of cacheNow.current.pages) {
        const i = items.findIndex((c) => sameRef(c.ref, current));
        if (i >= 0) return p * PAGE + i;
      }
      return -1;
    };
    if (whole) {
      if (list.cache.total !== null) setFound({ place, index: loaded() });
      return;
    }
    const index = loaded();
    if (index >= 0 || !channelSource || current.sourceId !== channelSource) return setFound({ place, index });
    let stale = false;
    const category = scope.kind === 'group' ? scope.id : undefined;
    void fetchChannelInfo(current)
      .then((info) => locateChannel((p) => rpc('catalog.channels', pageArgs(channelSource, category, '', p)), current, info.number, PAGE))
      .then(
        (hit) => {
          if (stale) return;
          if (hit) seed(hit.page, hit.items, hit.total);
          setFound({ place, index: hit ? hit.index : -1 });
        },
        () => {
          if (!stale) setFound({ place, index: -1 });
        },
      );
    return () => {
      stale = true;
    };
    // `current`, the scope and the source are named by `place`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching, place, list.cache, seed]);
  const target = searching ? -1 : found?.place === place ? found.index : null;

  // ------------------------------------------------------------------ focus
  /** The tile that takes Tab and the arrows; null until one is chosen. */
  const [active, setActive] = useState<number | null>(null);
  /** Focus follows `active` once its tile is drawn (its page may still be loading). */
  const focusTile = useRef(false);
  /** Opened, or another list was chosen: the grid goes to the playing channel, once. */
  const arriving = useRef<'open' | 'scope' | null>('open');
  const lastScope = useRef(scopeKey(scope));
  useEffect(() => {
    if (lastScope.current === scopeKey(scope)) return;
    lastScope.current = scopeKey(scope);
    arriving.current = 'scope';
    virtualizer.scrollToOffset(0);
    setActive(null);
  }, [scope, virtualizer]);
  useEffect(() => setActive(null), [query]);
  useEffect(() => {
    // The grid holds the focus while the playing channel is looked up, so the arrows work at once.
    const id = requestAnimationFrame(() => {
      if (arriving.current === 'open' && takesFocus(scroller.current)) scroller.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, []);
  useEffect(() => {
    if (!arriving.current || target === null) return;
    const free = arriving.current === 'open' && takesFocus(scroller.current);
    arriving.current = null;
    if (target < 0 || target >= total) {
      if (free) field.current?.focus({ preventScroll: true });
      return;
    }
    virtualizer.scrollToIndex(Math.floor(target / columns), { align: 'center' });
    setActive(target);
    focusTile.current = free;
  }, [target, total, columns, virtualizer]);
  const tile = (i: number): HTMLElement | null | undefined => scroller.current?.querySelector<HTMLElement>(`[data-index="${i}"]`);
  useEffect(() => {
    if (!focusTile.current || active === null) return;
    const el = tile(active);
    if (!el) return;
    focusTile.current = false;
    el.focus({ preventScroll: true });
  });
  const moveTo = (i: number): void => {
    setActive(i);
    virtualizer.scrollToIndex(Math.floor(i / columns), { align: 'auto' });
    const el = tile(i);
    focusTile.current = !el;
    el?.focus({ preventScroll: true });
  };

  const start = active ?? (target !== null && target >= 0 ? target : -1);
  /** The arrows, Page Up and Down, Home and End walk the tiles as they lie; typing searches. */
  const onGridKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.altKey || e.ctrlKey || e.metaKey || total === 0) return;
    const end = total - 1;
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const shown = Math.max(1, Math.floor((scroller.current?.clientHeight ?? rowHeight) / rowHeight) - 1) * columns;
    const from = Math.max(0, start);
    let to: number;
    switch (e.key) {
      case 'ArrowDown':
        to = start < 0 ? 0 : Math.min(end, start + columns);
        break;
      case 'ArrowUp':
        if (start < columns) {
          e.preventDefault();
          e.stopPropagation();
          field.current?.focus();
          return;
        }
        to = start - columns;
        break;
      case 'ArrowRight':
      case 'ArrowLeft':
        to = Math.min(end, Math.max(0, from + ((e.key === 'ArrowRight') !== rtl ? 1 : -1)));
        break;
      case 'PageDown':
        to = Math.min(end, from + shown);
        break;
      case 'PageUp':
        to = Math.max(0, from - shown);
        break;
      case 'Home':
        to = 0;
        break;
      case 'End':
        to = end;
        break;
      default:
        if (e.key.length === 1 && e.key !== ' ') {
          e.stopPropagation();
          field.current?.focus();
        }
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    moveTo(to);
  };

  const play = (c: Channel): void => {
    // The one that plays: back to it.
    if (isCurrent(c)) return void closePanel();
    if (scope.kind === 'recent') {
      const entry = useHistoryStore.getState().entries.find((e) => sameRef(e.ref, c.ref));
      if (entry) void playHistoryEntry(entry).catch(() => undefined);
      return;
    }
    const context = zapContextFor(scope, c.ref.sourceId);
    playChannel(c, undefined, { keepList: true }).then(
      () => {
        // Only once it plays: a refused PIN leaves what played, and its zapping, alone.
        if (context && sameRef(usePlayerStore.getState().source?.ref, c.ref)) usePlayerStore.setState({ zapContext: context });
      },
      () => undefined,
    );
  };
  /** Down goes into the grid, Enter on a search plays its first result. */
  const onFieldKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if ((e.key !== 'ArrowDown' && e.key !== 'Enter') || e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing || total === 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Enter' && searching) {
      const top = at(0);
      if (top) play(top);
      return;
    }
    const inView = Math.min(total - 1, Math.ceil((scroller.current?.scrollTop ?? 0) / rowHeight) * columns);
    moveTo(start >= 0 ? start : inView);
  };

  const isCurrent = (c: Channel): boolean => !!current && sameRef(c.ref, current) && currentLiveKey() !== undefined;
  const tabStop = start >= 0 ? start : first;
  const now = useClock(true, 30_000);
  const chip = (s: ChannelScope, label: string) => {
    const on = scopeKey(s) === scopeKey(chosen);
    return (
      <button key={scopeKey(s)} type="button" aria-pressed={on} onClick={() => choose(s)} className={chipClass(on, 'max-w-72')}>
        <span dir="auto" className="truncate" title={label}>
          {label}
        </span>
      </button>
    );
  };

  return (
    <>
      <InHead>
        <ArchiveLink />
        <SearchInput
          ref={field}
          value={search}
          onChange={setSearch}
          onKeyDown={onFieldKeyDown}
          label={t('searchChannels')}
          placeholder={t('searchChannels')}
          className="cine-find [&_input]:text-ellipsis"
        />
      </InHead>
      <ChipRow role="group" aria-label={tl('groups')} wrapperClassName="mx-(--cine-side) mb-2 shrink-0" data-testid="panel-scopes">
        {/* Asked for by its key it is there even with nothing before the playing channel in it. */}
        {(hasHistory || watchedBefore) && chip({ kind: 'recent' }, tl('recentGroup'))}
        {picked.kind === 'list' && chip(picked, listName ?? ' ')}
        {chip(picked.kind === 'favorites' ? picked : { kind: 'favorites', sourceId: channelSource }, tl('favoritesGroup'))}
        {chip({ kind: 'all' }, tl('allChannels'))}
        {shownGroups(groups, nameOf(picked)).map((g) => chip({ kind: 'group', id: g.id }, g.name))}
      </ChipRow>
      <div
        ref={scroller}
        role="listbox"
        aria-label={t('channels')}
        tabIndex={-1}
        onKeyDown={onGridKeyDown}
        className="min-h-0 flex-1 overflow-y-auto px-[calc(var(--cine-side)-0.5rem)] pb-3 outline-none"
      >
        {failed ? (
          <p role="status" className="px-2 py-4 text-ui text-fg-muted">
            {t('channelsFailed')}
          </p>
        ) : cache.total === 0 ? (
          <div className="flex flex-col items-start gap-3 px-2 py-4">
            <p role="status" className="text-ui [overflow-wrap:anywhere] text-fg-muted">
              {searching ? t('noChannelsMatch', { query }) : t('noChannelsInList')}
            </p>
            {/* The search looked in one group or list: one press looks in every channel. */}
            {searching && scope.kind !== 'all' && channelSource && (
              <Button size="sm" onClick={() => setEverywhere(true)}>
                {t('searchAllChannels')}
              </Button>
            )}
          </div>
        ) : cache.total === null ? (
          <div aria-busy className="grid gap-1" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {Array.from({ length: columns * 3 }, (_, i) => (
              <span key={i} aria-hidden className="m-1 h-13 rounded-[1.125rem] bg-white/8 motion-safe:animate-pulse" />
            ))}
          </div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            <PanelNowLines sourceId={channelSource} first={first} last={last} rowAt={at}>
              {(nowFor) =>
                rows.map((r) => (
                  <div
                    key={r.key}
                    className="absolute inset-x-0 grid gap-x-1"
                    style={{ top: r.start, height: rowHeight, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
                  >
                    {Array.from({ length: Math.min(columns, total - r.index * columns) }, (_, n) => {
                      const i = r.index * columns + n;
                      const c = at(i);
                      if (!c) return <span key={i} aria-hidden className="m-1 h-13 rounded-[1.125rem] bg-white/8" />;
                      const name = plainChannelName(c.name, strip);
                      const programme = nowFor(c.ref);
                      const line = [c.number, programme ? name : undefined].filter((x) => x !== undefined && x !== '').join('  ');
                      return (
                        <NowTile
                          key={i}
                          data-index={i}
                          role="option"
                          aria-selected={isCurrent(c)}
                          current={isCurrent(c)}
                          tabIndex={i === tabStop ? 0 : -1}
                          title={programme?.title ?? name}
                          line={line}
                          left={programme ? timeLeftText(Math.max(1, Math.round((ms(programme.end) - now) / 60_000)), t, i18n.language) : undefined}
                          progress={programme ? airedShare(programme, now) : undefined}
                          still={programme?.icon}
                          name={name}
                          logo={c.logoUrl}
                          number={c.number}
                          sourceId={c.ref.sourceId}
                          onFocus={() => {
                            if (active !== i) setActive(i);
                          }}
                          onClick={() => play(c)}
                          className={cn('h-full py-1', isCurrent(c) && 'on-pale aria-[current]:bg-pale hover:bg-pale')}
                        />
                      );
                    })}
                  </div>
                ))
              }
            </PanelNowLines>
          </div>
        )}
      </div>
    </>
  );
}

/** Opening the panel may take the focus: the player has it, or nothing has. */
function takesFocus(el: HTMLElement | null): boolean {
  const active = document.activeElement;
  return focusIsLost() || active === el || !!el?.closest('[data-player-host]')?.contains(active);
}

/** The playing channel's archive, a page of its own. */
function ArchiveLink() {
  const { t } = useTranslation('player');
  const ref = usePlayerStore((s) => (s.source?.isLive && s.source.ref?.contentType === 'live' ? s.source.ref : undefined));
  const { channel, kind } = useLiveChannel(ref);
  if (!ref || !channel || !canBrowseArchive(channel, kind)) return null;
  return (
    <span data-testid="panel-browse-archive" className="contents">
      <PageLink to={archivePath(ref)} icon={<CalendarClock size={16} aria-hidden />}>
        <span className="cine-tool-word">{t('browseArchive')}</span>
      </PageLink>
    </span>
  );
}
