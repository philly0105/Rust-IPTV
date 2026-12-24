import { Check, LoaderCircle, Plus, TriangleAlert, Tv } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useRpcQuery } from '@/api/query';
import { sameRef, type Channel, type Source } from '@/api/types';
import { ChannelLogo, ChannelName } from '@/features/live/components/ChannelLogo';
import { ScopePicker } from '@/features/live/components/ScopePicker';
import { nowTitleOf, SCOPE_ALL, useBrowseSections, useChannelBrowse, type BrowseScope } from '@/features/live/hooks/useChannelBrowse';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { displayChannelName, isSeparatorName, plainChannelName, separatorLabel } from '@/features/live/lib/channelName';

import { addToWall, channelInput, replaceOnWall } from '../addChannel';
import { Button, buttonClass, cn, Dialog, EmptyState, ErrorState, SearchInput, Select, SkeletonList, toast } from '../deps';
import { MAX_TILES } from '../layout';
import { useMultiviewStore } from '../store';
import { inUse, useParentalState, useSourceLoads, useSources } from '../useWallData';

/** What the picker is for: filling free slots, or changing the channel of one tile. */
export type PickerMode = { kind: 'add' } | { kind: 'replace'; key: string };

export interface ChannelPickerProps {
  open: boolean;
  mode: PickerMode;
  onClose(): void;
}

/** Channels per page when browsing a source or a group's search; "Show more" adds another page. */
export const PAGE_SIZE = 60;
const ALL = '';

/** What a press on a row does, or where its channel is on the wall. */
const END_PILL = 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-control px-3 text-sm font-semibold';

/** A line about the wall over the results: amber, without a box of its own. */
const WARNING = 'flex items-start gap-2.5 text-ui font-medium text-pretty text-warning';

/** The source the picker opened on last time (this session). */
let lastSource: string | undefined;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** Sources that have live channels, in the rail's order. */
function liveSources(list: readonly Source[] | undefined): Source[] {
  return (list ?? []).filter((s) => s.channelCount > 0).sort((a, b) => a.position - b.position);
}

/**
 * Picks live channels for the wall: browse a source, or search one or every source. In add
 * mode it stays open so several channels go up in a row (each through the parental gate);
 * in replace mode the first pick closes it.
 */
export function ChannelPicker({ open, mode, onClose }: ChannelPickerProps) {
  const { t } = useTranslation(['multiview', 'common']);
  const tiles = useMultiviewStore((s) => s.tiles);
  const sourcesQ = useRpcQuery('sources.list', undefined, { enabled: open });
  const sources = useMemo(() => liveSources(sourcesQ.data), [sourcesQ.data]);
  const [source, setSource] = useState<string>(ALL);
  // LG-19: what to browse in the source: all channels, a group, the favorites, recent or a list.
  const [scope, setScope] = useState<BrowseScope>(SCOPE_ALL);
  const [query, setQuery] = useState('');
  const { stripCountryPrefix } = useDisplayPrefs();
  const display = (ch: Channel) => displayChannelName(ch.name, stripCountryPrefix);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [pending, setPending] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const q = useDebounced(query.trim(), 200);
  const replacing = mode.kind === 'replace' ? tiles.find((t) => t.key === mode.key) : undefined;
  const replaceSlot = replacing ? tiles.indexOf(replacing) + 1 : 0;
  const full = mode.kind === 'add' && tiles.length >= MAX_TILES;
  // Every connection of the chosen account is already in use: one more may be refused.
  const { byId } = useSources(open);
  const parental = useParentalState();
  const loads = useSourceLoads(tiles, byId, parental.active);
  // Sources a pick would push past their limit. Replacing a tile with a channel of its own
  // source adds no connection, so that source is left out.
  const limited = useMemo(
    () => loads.filter((l) => l.max > 0 && inUse(l) >= l.max && (mode.kind === 'add' || replacing?.ref.sourceId !== l.sourceId)),
    [loads, mode.kind, replacing?.ref.sourceId],
  );
  const limitedIds = useMemo(() => new Set(limited.map((l) => l.sourceId)), [limited]);
  // One source: its warning. All sources: every source at its limit, and its rows marked.
  const atLimit = source === ALL ? limited : limited.filter((l) => l.sourceId === source);

  // Each opening starts from a clean search, on the last source used (or the replaced tile's).
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setLimit(PAGE_SIZE);
    setPending(null);
  }, [open]);
  useEffect(() => {
    if (!open || sources.length === 0) return;
    const preferred = replacing?.ref.sourceId ?? lastSource;
    setSource((cur) => {
      if (cur !== ALL && sources.some((s) => s.id === cur)) return cur;
      return sources.find((s) => s.id === preferred)?.id ?? sources[0]!.id;
    });
    // Only on opening and when the source list arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sources]);
  useEffect(() => setLimit(PAGE_SIZE), [source, scope, q]);
  // A group belongs to its source: another source starts on all its channels. Views (favorites,
  // recent, lists) carry over.
  const changeSource = (v: string) => {
    setSource(v);
    if (!scope.startsWith('@')) setScope(SCOPE_ALL);
  };

  const searching = q.length > 0;
  const sections = useBrowseSections(source, open);
  const active = useChannelBrowse({ enabled: open, sourceId: source, scope, query: q, limit });
  const { channels, total } = active;
  const sourceName = (id: string) => sources.find((s) => s.id === id)?.name ?? '';

  const pick = async (ch: Channel) => {
    if (pending) return;
    // The tile is titled as Live names the channel (settings.stripCountryPrefix).
    const input = { ...channelInput(ch), title: display(ch) };
    const key = `${ch.ref.sourceId}|${ch.ref.itemId}`;
    setPending(key);
    lastSource = ch.ref.sourceId;
    try {
      if (mode.kind === 'replace') {
        const r = await replaceOnWall(mode.key, input);
        if (r === 'replaced') onClose();
        else if (r === 'gateFailed') toast({ variant: 'error', title: t('toastGateFailed'), description: t('toastGateFailedHint') });
        else if (r === 'missing') onClose();
        return;
      }
      const r = await addToWall(input);
      if (r === 'gateFailed') toast({ variant: 'error', title: t('toastGateFailed'), description: t('toastGateFailedHint') });
      // Filling the last slot ends the job.
      if (r === 'added' && useMultiviewStore.getState().tiles.length >= MAX_TILES) onClose();
    } finally {
      setPending(null);
    }
  };

  /** Arrow keys walk the rows; ArrowUp from the first row goes back to the search box. */
  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-picker-row]') ?? []);
    const i = rows.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLElement | undefined;
    if (e.key === 'ArrowDown') next = rows[Math.min(rows.length - 1, i + 1)];
    else if (e.key === 'ArrowUp') next = i <= 0 ? (searchRef.current ?? undefined) : rows[i - 1];
    else if (e.key === 'Home') next = rows[0];
    else if (e.key === 'End') next = rows[rows.length - 1];
    else return;
    e.preventDefault();
    e.stopPropagation();
    next?.focus();
  };
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'ArrowDown') return;
    const first = listRef.current?.querySelector<HTMLButtonElement>('button[data-picker-row]');
    if (!first) return;
    e.preventDefault();
    e.stopPropagation();
    first.focus();
  };

  const title = mode.kind === 'replace' ? t('pickerReplaceTitle', { slot: replaceSlot }) : t('pickerAddTitle');
  const sourceOptions = [
    { value: ALL, label: t('pickerAllSources') },
    ...sources.map((s) => ({ value: s.id, label: s.name })),
  ];

  let body;
  if (sourcesQ.isPending) {
    body = <SkeletonList rows={6} />;
  } else if (sourcesQ.isError) {
    body = <ErrorState size="inline" error={sourcesQ.error} onRetry={() => void sourcesQ.refetch()} />;
  } else if (sources.length === 0) {
    body = (
      <EmptyState
        size="inline"
        icon={<Tv aria-hidden className="size-5" />}
        title={t('noSourcesTitle')}
        description={t('pickerNoSources')}
        action={
          <Link to="/sources" className={buttonClass('primary', 'sm')} onClick={onClose}>
            {t('noSourcesAction')}
          </Link>
        }
      />
    );
  } else if (active.needsQuery) {
    body = <EmptyState size="inline" icon={<Tv aria-hidden className="size-5" />} title={t('pickerAllPrompt')} description={t('pickerAllPromptHint')} />;
  } else if (active.isPending) {
    body = <SkeletonList rows={6} />;
  } else if (active.isError && channels.length === 0) {
    body = <ErrorState size="inline" error={active.error} onRetry={() => void active.refetch()} />;
  } else if (channels.length === 0) {
    body = (
      <EmptyState
        size="inline"
        icon={<Tv aria-hidden className="size-5" />}
        title={searching ? t('pickerEmptySearch', { query: q }) : scope === SCOPE_ALL ? t('pickerEmptySource') : t('pickerEmptyScope')}
      />
    );
  } else {
    body = (
      <>
        <p className="sr-only" role="status">
          {t('pickerResults', { count: total })}
        </p>
        <ul ref={listRef} onKeyDown={onListKey} className="flex flex-col gap-0.5" aria-label={title} data-testid="multiview-picker-list">
          {channels.map((ch) => {
            const rowKey = `${ch.ref.sourceId}|${ch.ref.itemId}`;
            // A provider's heading row ("#### ESPN+ ####") is no channel: a quiet caption over the
            // channels it heads, as Live TV draws it, with nothing to add and passed by the arrows.
            if (isSeparatorName(ch.name)) {
              return (
                <li
                  key={rowKey}
                  dir="auto"
                  className="truncate px-2.5 pt-3 pb-1 text-caption font-semibold tracking-wide text-fg-subtle uppercase"
                  data-testid="multiview-picker-separator"
                >
                  {separatorLabel(ch.name)}
                </li>
              );
            }
            const slotOf = tiles.findIndex((tile) => sameRef(tile.ref, ch.ref));
            const onWall = slotOf >= 0;
            const isCurrent = replacing ? sameRef(replacing.ref, ch.ref) : false;
            const busy = pending === rowKey;
            const disabled = (onWall && !isCurrent) || (full && !onWall) || (pending !== null && !busy);
            // Heard as toasts word it: "ESPN HD (US)", not the provider's "US| ESPN HD".
            const name = plainChannelName(ch.name, stripCountryPrefix);
            const label = mode.kind === 'replace' ? t('pickerPickLabel', { name }) : t('pickerAddLabel', { name });
            // What is on, so a match or a show can be found by its title (LG-19); else the group.
            const nowTitle = nowTitleOf(active.nowNext, ch);
            // Under "All sources" the banner cannot say which rows it means: the rows say it.
            const rowLimited = source === ALL && !onWall && !disabled && limitedIds.has(ch.ref.sourceId);
            return (
              <li key={rowKey}>
                <button
                  type="button"
                  data-picker-row=""
                  data-testid="multiview-picker-row"
                  disabled={disabled || isCurrent}
                  aria-label={onWall ? `${name}, ${t('pickerOnSlot', { slot: slotOf + 1 })}` : rowLimited ? `${label}, ${t('errorLimitTitle')}` : label}
                  data-at-limit={rowLimited ? 'true' : undefined}
                  aria-busy={busy || undefined}
                  onClick={() => void pick(ch)}
                  className={cn(
                    'flex w-full min-w-0 items-center gap-3 rounded-lg px-2.5 py-2 text-start outline-none',
                    'hover:bg-hover active:bg-active focus-visible:bg-hover focus-visible:shadow-none focus-visible:inset-ring-[0.1875rem] focus-visible:inset-ring-focus',
                    'disabled:cursor-default disabled:hover:bg-transparent',
                    'motion-safe:transition-colors motion-safe:duration-(--duration-fast)',
                  )}
                >
                  <ChannelLogo src={ch.logoUrl} sourceId={ch.ref.sourceId} name={display(ch)} size={38} className="rounded-[26%]" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    {/* Named as Live TV's rows name it: the place tag after the name, quiet. */}
                    <span className={cn('flex min-w-0 items-baseline text-start text-ui font-semibold', disabled && !onWall ? 'text-fg-muted' : 'text-fg')}>
                      {ch.number !== undefined ? <span className="me-2 shrink-0 font-medium text-fg-muted tabular">{ch.number}</span> : null}
                      <ChannelName name={ch.name} strip={stripCountryPrefix} className="min-w-0 flex-1 truncate" />
                    </span>
                    <span className="flex min-w-0 gap-2 text-body-sm text-fg-muted">
                      <span dir="auto" className="truncate">
                        {nowTitle ?? ch.categoryName}
                      </span>
                      {source === ALL ? (
                        <span dir="auto" className="max-w-1/2 shrink-0 truncate text-fg-subtle">
                          {sourceName(ch.ref.sourceId)}
                        </span>
                      ) : null}
                      {rowLimited ? (
                        <span className="inline-flex min-w-0 items-center gap-1 text-warning" data-testid="multiview-picker-row-limit">
                          <TriangleAlert aria-hidden size={14} className="shrink-0" />
                          <span className="truncate">{t('errorLimitTitle')}</span>
                        </span>
                      ) : null}
                    </span>
                  </span>
                  {busy ? (
                    <LoaderCircle aria-hidden size={18} className="me-3 shrink-0 text-fg-muted motion-safe:animate-spin" />
                  ) : onWall ? (
                    <span className={cn(END_PILL, 'on-pale')}>
                      <Check aria-hidden size={16} />
                      {t('pickerOnSlot', { slot: slotOf + 1 })}
                    </span>
                  ) : !disabled ? (
                    <span aria-hidden className={cn(END_PILL, 'text-fg pill-dark')}>
                      <Plus size={16} />
                      {mode.kind === 'replace' ? t('pickerPick') : t('pickerAdd')}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
        {channels.length < total ? (
          <div className="flex justify-center pt-2">
            {/* A page that failed is asked again first: the pages after it would not show. */}
            <Button variant="ghost" size="sm" loading={active.isFetching} onClick={() => (active.isError ? active.refetch() : setLimit((l) => l + PAGE_SIZE))}>
              {t('pickerShowMore')}
            </Button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={mode.kind === 'add' ? t('pickerCount', { n: tiles.length, max: MAX_TILES }) : undefined}
      size="lg"
      testId="multiview-picker"
      initialFocus={searchRef}
      bodyClassName="flex min-h-0 flex-col gap-3"
      footer={
        mode.kind === 'add' ? (
          <Button variant="primary" onClick={onClose}>
            {t('pickerDone')}
          </Button>
        ) : undefined
      }
    >
      {sources.length > 0 ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Select
            label={t('pickerSource')}
            options={sourceOptions}
            value={source}
            onValueChange={changeSource}
            wrapperClassName="sm:w-48 sm:shrink-0"
          />
          <div className="flex min-w-0 flex-col gap-1.5 sm:w-48 sm:shrink-0">
            <span className="text-sm font-medium text-fg" aria-hidden>
              {t('pickerScope')}
            </span>
            <ScopePicker
              label={t('pickerScope')}
              value={scope}
              sections={sections}
              onChange={setScope}
              // Live's region select over the groups ("GR · Greece · 31 groups"), its pick shared.
              regionScope={source ? `${source}:live` : undefined}
              className="h-10"
              testId="multiview-picker-scope"
            />
          </div>
          <SearchInput
            ref={searchRef}
            value={query}
            onChange={setQuery}
            onKeyDown={onSearchKey}
            placeholder={t('pickerSearch')}
            label={t('pickerSearch')}
            className="min-w-0 flex-1"
          />
        </div>
      ) : null}
      {full ? (
        <p className={WARNING} role="status">
          <TriangleAlert aria-hidden size={18} className="mt-0.5 shrink-0" />
          {t('pickerFull')}
        </p>
      ) : atLimit.length > 0 ? (
        <div className="flex flex-col gap-2" role="status">
          {atLimit.map((l) => (
            <p key={l.sourceId} className={WARNING} data-testid="multiview-picker-limit">
              <TriangleAlert aria-hidden size={18} className="mt-0.5 shrink-0" />
              <span>
                {t('pickerAtLimit', { source: l.name || t('limitUnknownSource') })}
                {l.own > 0 ? ` ${t('limitOwn')}` : null}
              </span>
            </p>
          ))}
        </div>
      ) : null}
      {/* One height whatever the search finds: a sheet on a phone grows from its top edge, so a
          box that shrank with the results would carry the search field down under the keyboard. */}
      <div className="h-[min(26rem,55dvh)] overflow-y-auto" data-testid="multiview-picker-results">
        {body}
      </div>
    </Dialog>
  );
}
