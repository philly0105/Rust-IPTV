/**
 * /recent (every source) and /s/:sourceId/recent: what was watched, by day. A title stopped part way
 * says so on its own line and goes on from there, so it is listed once and the page needs no row of
 * them above the days.
 *
 * The keys work on the line the keyboard is at: Enter plays or opens it, Delete takes it out of the
 * history (with Undo), L puts a channel on a list, Shift+F10 opens its menu.
 */

import { History, Info, Play, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';

import { invalidate, useRpcQuery } from '@/api/query';
import { rpc } from '@/api/transport';
import { itemKey, type PlaybackPosition, type RecentEntry } from '@/api/types';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { snapshotTitle, titleOfEntry } from '@/lib/title';
import { LibraryPage } from '@/shell/LibraryPage';

import { BrowseAction, ConfirmDialog } from '../components/bits';
import { EntryLine, type EntryResume } from '../components/EntryLine';
import { KindTabs, useKinds } from '../components/KindTabs';
import { LinesSkeleton } from '../components/LinesSkeleton';
import { LINE_COLUMN, LINE_HEIGHT, LINE_SPACING } from '../components/SavedLine';
import { SourceSelect } from '../components/SourceSelect';
import { VirtualRows } from '../components/VirtualRows';
import {
  Button,
  EmptyState,
  ErrorState,
  QualityFilterNote,
  SectionHeader,
  clearSearches,
  errorDescription,
  recentSearchList,
  rememberSearch,
  useLiveQuality,
  useNoSourcesAdding,
  usePlayerStore,
  useRowHeight,
  useToast,
} from '../deps';
import { useEntryKeys } from '../hooks/useEntryKeys';
import { useEntryMenus } from '../hooks/useEntryMenus';
import { useFocusWhenEmptied } from '../hooks/useFocusWhenEmptied';
import { usePending, useSourcesById } from '../hooks/useLibraryData';
import { useNowOn } from '../hooks/useNowOn';
import { useUrlSearch } from '../hooks/useUrlSearch';
import { groupOf } from '../lib/favorites';
import { formatClock } from '../lib/format';
import { k } from '../lib/keys';
import { SourceGoneError, detailPath, openEntry, relativeTime, resumePosition, spokenEntryTitle } from '../lib/open';
import {
  buildRecentRows,
  collectHistory,
  continueForSource,
  recentKey,
  removeContinueCard,
  restoreArgs,
  restoreHistory,
  restorePositions,
  watchedFraction,
  type PositionCalls,
  type RecentRow,
} from '../lib/recent';

const positionCalls: PositionCalls = {
  forSeries: (a) => rpc('positions.forSeries', a),
  remove: (a) => rpc('positions.remove', a),
  set: (a) => rpc('positions.set', a),
};

/** A day's heading: with room above it, or at the top of the list. */
const HEADING_HEIGHT = 60;
const FIRST_HEADING_HEIGHT = 44;

const RECENT_LIMIT = 500;
/**
 * As many saved spots as the history has rows, so every half-watched row in it shows its progress
 * and resumes; a shorter list left the older ones looking and opening like plain history. The VOD
 * grids and My List ask the same, so they share one answer. The core sends at most 200
 * (CONTINUE_MAX_LIMIT).
 */
const CONTINUE_LIMIT = RECENT_LIMIT;

export function RecentPage() {
  const { t, i18n } = useTranslation('library');
  const { sourceId } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { byId: sources, isLoading: sourcesLoading } = useSourcesById();
  const { stripCountryPrefix: strip } = useDisplayPrefs();
  // Add a source's dialog is open: the no-source line stays with it (see BrowseAction).
  const adding = useNoSourcesAdding();
  const args = useMemo(() => (sourceId ? { sourceId, limit: RECENT_LIMIT } : { limit: RECENT_LIMIT }), [sourceId]);
  // Watching anything changes both lists, so they are read fresh on every visit.
  const query = useRpcQuery('recent.list', args, { staleTime: 0 });
  const cont = useRpcQuery('positions.continueWatching', { limit: CONTINUE_LIMIT }, { staleTime: 0 });
  const { pending, run } = usePending<string>();
  const [search, setSearch] = useUrlSearch();
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  // An empty history may be the Live TV quality filter's doing: it leaves out the channels it hides.
  const quality = useLiveQuality();

  // Playback in the mini player saves positions and history while this page is
  // open; when it stops or switches title, refresh so progress and finished
  // items are right.
  const playingUrl = usePlayerStore((s) => s.source?.url);
  const seenUrl = useRef(playingUrl);
  useEffect(() => {
    if (seenUrl.current === playingUrl) return;
    seenUrl.current = playingUrl;
    void invalidate('positions.');
    void invalidate('recent.');
  }, [playingUrl]);

  const entries = useMemo(() => query.data ?? [], [query.data]);
  const refs = useMemo(() => entries.map((e) => e.ref), [entries]);
  const kinds = useKinds(refs);
  const { kind } = kinds;
  const rows = useMemo(() => buildRecentRows(kind === 'all' ? entries : entries.filter((e) => groupOf(e.ref.contentType) === kind), search), [entries, kind, search]);
  // Each title's saved spot, by its history entry's key: the line shows it and goes on from it.
  const resumable = useMemo(() => new Map(continueForSource(cont.data ?? [], sourceId).map((p) => [itemKey(p.ref), p])), [cont.data, sourceId]);
  const source = sourceId ? sources.get(sourceId) : undefined;
  const count = entries.length;
  const nowOn = useNowOn(refs);
  const manySources = !sourceId && sources.size > 1;

  const remove = useCallback(
    (e: RecentEntry) => {
      void run(recentKey(e.ref), async () => {
        try {
          await rpc('recent.remove', { ref: e.ref });
          toast({
            title: t('recentRemoved', { title: spokenEntryTitle(e.ref, e.snapshot.title, strip) }),
            variant: 'info',
            action: {
              label: t('undo'),
              onClick: () => {
                // The original date goes back too (C7), so the entry returns to its old place.
                void rpc('recent.add', restoreArgs(e))
                  .catch((err: unknown) => toast({ title: t('undoFailed'), description: errorDescription(err), variant: 'error' }))
                  .finally(() => invalidate('recent.'));
              },
            },
          });
        } catch (err) {
          toast({ title: t('removeFailed'), description: errorDescription(err), variant: 'error' });
        } finally {
          await invalidate('recent.');
        }
      });
    },
    [run, strip, t, toast],
  );

  const open = useCallback(
    (e: { ref: RecentEntry['ref']; snapshot: RecentEntry['snapshot'] }) => {
      openEntry(e.ref, e.snapshot, sources.get(e.ref.sourceId), navigate).catch((err: unknown) => {
        toast({
          title: t('openFailed', { title: spokenEntryTitle(e.ref, e.snapshot.title, strip) }),
          description: err instanceof SourceGoneError ? t('sourceRemovedHint') : errorDescription(err),
          variant: 'error',
        });
      });
    },
    [navigate, sources, strip, t, toast],
  );

  // Continue means resume: play from the saved spot (the dashboard rail does
  // the same). Without a snapshot to title it, the detail page is the way in.
  const openContinue = (p: PlaybackPosition) => {
    const path = detailPath(p.ref);
    if (!p.snapshot) {
      if (path) navigate(path);
      return;
    }
    const title = snapshotTitle(p.ref, p.snapshot.title).title;
    resumePosition(p, sources.get(p.ref.sourceId)).catch((err: unknown) => {
      toast({
        title: t('openFailed', { title }),
        description: err instanceof SourceGoneError ? t('sourceRemovedHint') : errorDescription(err),
        variant: 'error',
      });
    });
  };

  const removeContinue = async (p: PlaybackPosition) => {
    try {
      const removed = await removeContinueCard(p, positionCalls);
      const label = p.snapshot ? snapshotTitle(p.ref, p.snapshot.title).title : '';
      toast({
        title: t('progressCleared', { title: label }),
        variant: 'info',
        action: {
          label: t('undo'),
          onClick: () => {
            void restorePositions(removed, positionCalls.set)
              .then((n) => {
                if (n < removed.length) toast({ title: t('undoFailed'), variant: 'error' });
              })
              .finally(() => invalidate('positions.'));
          },
        },
      });
    } catch (err) {
      toast({ title: t('removeFailed'), description: errorDescription(err), variant: 'error' });
    } finally {
      await invalidate('positions.');
    }
  };

  const undoClear = async (entries: RecentEntry[], searches: readonly string[]) => {
    // Oldest first, so the newest ends up first again.
    for (const q of [...searches].reverse()) rememberSearch(q);
    const restored = await restoreHistory(entries, (a) => rpc('recent.add', a));
    await invalidate('recent.');
    if (restored === entries.length) toast({ title: t('historyRestored'), variant: 'success' });
    else toast({ title: t('undoFailed'), description: t('historyRestorePartial', { restored, total: entries.length }), variant: 'error' });
  };

  const clearAll = async () => {
    setClearing(true);
    try {
      // Kept in memory so Undo can put every entry back with its own date.
      const before = await collectHistory((a) => rpc('recent.list', a), sourceId, sources.keys());
      await rpc('recent.clear', sourceId ? { sourceId } : {});
      // The whole history takes the search page's recent searches with it: they say what was looked
      // for as plainly as the list says what was watched. Per source, they stay (they have no source).
      const searches = sourceId ? [] : recentSearchList();
      if (!sourceId) clearSearches();
      toast({
        title: t('historyCleared'),
        variant: 'success',
        ...(before.length > 0 || searches.length > 0 ? { action: { label: t('undo'), onClick: () => void undoClear(before, searches) } } : {}),
      });
    } catch (err) {
      toast({ title: t('clearFailed'), description: errorDescription(err), variant: 'error' });
    } finally {
      setClearing(false);
      setConfirmClear(false);
      await invalidate('recent.');
    }
  };

  // A title with a saved spot goes on from it; its page stays one menu entry away.
  const activate = (e: RecentEntry) => {
    const p = resumable.get(itemKey(e.ref));
    if (p) openContinue(p);
    else open(e);
  };

  const resumeOf = (e: RecentEntry): EntryResume | undefined => {
    const p = resumable.get(itemKey(e.ref));
    if (!p) return undefined;
    return {
      progress: watchedFraction(p),
      minutesLeft: p.durationSeconds ? Math.max(1, Math.round((p.durationSeconds - p.positionSeconds) / 60)) : undefined,
      at: formatClock(p.positionSeconds),
      // A series names the episode it goes back to.
      episode: p.episodeId ? p.snapshot?.subtitle : undefined,
    };
  };

  const { openChannelMenu, openTitleMenu, menus } = useEntryMenus(sources);
  /** A channel's menu is Live TV's, with Remove from history among Organize. */
  const openMenu = (e: RecentEntry, pos: { x: number; y: number }) => {
    const gone = { id: 'remove-history', label: t('removeFromHistory'), icon: <Trash2 className="size-4" />, danger: true, onSelect: () => remove(e) };
    if (groupOf(e.ref.contentType) === 'live') {
      openChannelMenu({ pos, ref: e.ref, snapshot: e.snapshot, nowTitle: nowOn.get(itemKey(e.ref))?.title, onPlay: () => activate(e), organize: [gone] });
      return;
    }
    const p = resumable.get(itemKey(e.ref));
    openTitleMenu({
      pos,
      title: titleOfEntry(e).title,
      about: resumeOf(e)?.episode ?? t(e.ref.contentType === 'movie' ? 'typeMovie' : 'typeSeries'),
      items: [
        ...(p ? [{ id: 'resume', label: t('rowResume'), icon: <Play className="size-4" />, onSelect: () => openContinue(p) }] : []),
        { id: 'open', label: t('rowDetails'), icon: <Info className="size-4" />, onSelect: () => open(e) },
        ...(p ? [{ id: 'forget', label: t('removeFromContinue'), icon: <X className="size-4" />, onSelect: () => void removeContinue(p) }] : []),
        { id: 'sep-remove', type: 'separator' as const },
        gone,
      ],
    });
  };

  const area = t('recentTitle');
  const title = sourceId ? t('sourceRecentTitle', { source: source?.name ?? (sourcesLoading ? '' : t('sourceRemoved')) }) : area;
  useEntryKeys({
    area,
    find: (key) => entries.find((e) => recentKey(e.ref) === key),
    remove,
    removeText: t('removeFromHistory'),
    menu: openMenu,
  });

  useFocusWhenEmptied(query.isSuccess ? count : undefined);
  const lineHeight = useRowHeight(LINE_HEIGHT, LINE_SPACING);
  const headingHeight = useRowHeight(HEADING_HEIGHT, HEADING_HEIGHT - 24);
  const firstHeadingHeight = useRowHeight(FIRST_HEADING_HEIGHT, FIRST_HEADING_HEIGHT - 24);

  const renderRow = (row: RecentRow) => {
    if (row.kind === 'header') return <SectionHeader title={t(k('bucket', row.bucket))} className="h-full items-end px-2 pb-1.5" />;
    const e = row.entry;
    return (
      <EntryLine
        entryKey={row.key}
        entryRef={e.ref}
        snapshot={e.snapshot}
        now={nowOn.get(itemKey(e.ref))}
        strip={strip}
        source={manySources ? (sources.get(e.ref.sourceId)?.name ?? (sourcesLoading ? undefined : t('sourceRemoved'))) : undefined}
        watched={relativeTime(e.viewedAt, i18n.language)}
        resume={resumeOf(e)}
        stills
        busy={pending.has(row.key)}
        removeLabel={t('removeRecent', { title: spokenEntryTitle(e.ref, e.snapshot.title, strip) })}
        onOpen={() => activate(e)}
        onMenu={(pos) => openMenu(e, pos)}
        onRemove={() => remove(e)}
      />
    );
  };

  let body;
  if (query.isLoading) body = <LinesSkeleton rows={12} wide label={t('common:loading')} className="-mx-2 grid grid-cols-[repeat(auto-fill,minmax(min(32rem,100%),1fr))] gap-x-6" />;
  else if (query.isError && !query.data) body = <ErrorState error={query.error} title={t('recentLoadFailed')} onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  else if (count === 0)
    body = (
      <EmptyState
        icon={<History size={28} aria-hidden />}
        title={t('recentEmptyTitle')}
        description={!sourceId && (sources.size === 0 || adding) && !sourcesLoading ? t('recentNoSourcesBody') : t('recentEmptyBody')}
        action={
          <>
            <BrowseAction sourceId={sourceId} sources={sources} loading={sourcesLoading} />
            <QualityFilterNote quality={quality} />
          </>
        }
      />
    );
  else if (rows.length === 0)
    body = (
      <EmptyState
        title={t('noMatchTitle')}
        description={t('noMatchSearch', { query: search })}
        action={
          <Button onClick={() => setSearch('')} data-testid="library-clear-search">
            {t('clearSearch')}
          </Button>
        }
      />
    );
  else
    body = (
      <VirtualRows
        rows={rows}
        label={title}
        rowHeight={(r) => (r.kind === 'header' ? (r === rows[0] ? firstHeadingHeight : headingHeight) : lineHeight)}
        columnWidth={LINE_COLUMN}
        isFocusable={(r) => r.kind === 'item'}
        renderRow={renderRow}
        testId="recent-list"
        // The rows' padding hangs over the page's edge, so the words line up with it.
        className="-mx-2 w-auto"
        onRowKeyDown={(r, ev) => {
          if (r.kind !== 'item' || ev.key !== 'Enter' || ev.altKey || ev.ctrlKey || ev.metaKey) return;
          ev.preventDefault();
          activate(r.entry);
        }}
      />
    );

  return (
    <LibraryPage
      title={title}
      lists={`${sourceId ?? ''} ${kind} ${search}`}
      data-testid="recent-page"
      // Nothing to search in an empty history. While it loads the field is there, so it does not come in late.
      search={!query.data || count > 0 || search !== '' ? { value: search, onChange: setSearch, placeholder: t('searchRecent') } : undefined}
      tools={count > 0 && <KindTabs kinds={kinds} />}
      end={
        <>
          <SourceSelect page="recent" sourceId={sourceId} sources={sources} />
          {count > 0 && (
            <Button icon={<Trash2 aria-hidden size={18} />} onClick={() => setConfirmClear(true)} aria-label={t('clearHistory')} title={t('clearHistory')} className="shrink-0 max-xl:w-11 max-xl:px-0" data-testid="recent-clear">
              {/* The icon alone in a narrow window, where the chips need the room. */}
              <span className="max-xl:hidden">{t('clearHistory')}</span>
            </Button>
          )}
        </>
      }
    >
      {body}
      {menus}
      <ConfirmDialog
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        busy={clearing}
        danger
        title={t('clearHistoryTitle')}
        description={source ? t('clearHistorySourceBody', { source: source.name }) : t('clearHistoryBody')}
        confirmLabel={t('clearHistory')}
        // Cancel, as Watch stats' Clear stats and the app's other confirms say it.
        cancelLabel={t('common:cancel')}
        onConfirm={() => void clearAll()}
      />
    </LibraryPage>
  );
}
