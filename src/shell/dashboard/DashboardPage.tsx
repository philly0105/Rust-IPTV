import { CloudOff } from 'lucide-react';
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { HOME_RAIL_LIMIT, homeContinueArgs, homeFavoritesArgs, homeRecentArgs, homeRecentlyAddedArgs } from '@/api/bootPrefetch';
import { useRpcQuery } from '@/api/query';
import { itemKey, type EpgProgram, type ItemRef, type RecentEntry, type SeriesItem, type Source, type VodItem } from '@/api/types';
import { useLists } from '@/features/lists/hooks/useLists';
import { CustomListRails } from '@/features/lists/rails';
import { MyListRail } from '@/features/mylist/components/MyListRail';
import { useMyList } from '@/features/mylist/hooks/useMyList';
import { useLocked } from '@/features/parental/useLocked';
import { usePendingRemovals } from '@/features/sources/lib/pendingRemoval';
import { GameDayRow } from '@/features/sports/home/GameDayRow';
import { isDesktop, RpcError } from '@/api/transport';
import { EmptyState, ErrorState, scalePx, useDensity, useToast, useUiScale, errorDescription } from '@/ui';

import { useOffline } from '../connection';
import { PHONE_QUERY, readLastSource, vodTarget } from '../navigation';
import { playFromShell } from '../playFromShell';
import { usePlaying } from '../playing';
import { useShell } from '../store';
import { useVisibleSources } from '../useVisibleSources';
import { useSettings } from '../useSettings';
import { useMediaQuery } from '../useMediaQuery';
// account:
import { AccountAlerts } from './AccountAlerts';
import { CardFacts } from './cards';
import { WIDE_CARD, WIDE_CARD_PHONE } from './cardWidths';
import { ChannelMenuHost } from './ChannelCardMenu';
import { RailDeferContext, railLeastHeight, sectionsBelowFold, useFirstScreenSettled, useFreshFirstScreen, type FoldSection } from './firstScreen';
import { GetStarted } from './GetStarted';
import { continueMenu, halfTitle } from './HalfCard';
import { HomeHero, HomeHeroSkeleton } from './HomeHero';
import { FavoriteTitlesRow, NewMoviesRow, NewShowsRow, RecentLiveRow, SourceChannelsRow, SourcesRow, TrendingRow, UpNextRow } from './homeRows';
import { airingNow, firstProgrammeEnd, liveCandidates, onNowItems } from './onAir';
import { OnNow, onNowPlaceholders, useOnNowSize } from './OnNow';
import type { TitlePick } from './picks';
import type { PlayFn } from './play';
import { readRailEmpty, writeRailEmpty } from './railEmpty';
import { StableNavigateProvider, useStableNavigate } from './stableNavigate';
import { favoriteItems, halfItems, takingTurns } from './upNext';
import { useHomePicks } from './useHomePicks';

// First run only: the welcome brings the Sources page's box and the add flow with it, in
// a chunk of its own, so a returning user's Home never downloads them.
const Welcome = lazy(() => import('./Welcome').then((m) => ({ default: m.Welcome })));

const RAIL_LIMIT = HOME_RAIL_LIMIT;

// The rows that read their own queries, memoized here (SH-4): Home's re-renders for other rows'
// answers pass them by.
const HomeMyListRail = memo(MyListRail);
const HomeCustomListRails = memo(CustomListRails);

const NO_AIRING: ReadonlyMap<string, EpgProgram> = new Map();

/** Sources ordered by latest activity in `recent`, then refresh/creation time. */
export function rankSources(sources: readonly Source[], recent: readonly RecentEntry[]): Source[] {
  const lastUse = new Map<string, string>();
  for (const r of recent) {
    const prev = lastUse.get(r.ref.sourceId);
    if (!prev || r.viewedAt > prev) lastUse.set(r.ref.sourceId, r.viewedAt);
  }
  const stamp = (s: Source) => lastUse.get(s.id) ?? '';
  const fallback = (s: Source) => s.lastRefreshAt ?? s.updatedAt ?? s.createdAt ?? '';
  return [...sources].sort((a, b) => {
    const ua = stamp(a);
    const ub = stamp(b);
    if (ua !== ub) return ua < ub ? 1 : -1;
    const fa = fallback(a);
    const fb = fallback(b);
    return fa === fb ? a.position - b.position : fa < fb ? 1 : -1;
  });
}

/** Movies and series interleaved by `added`, newest first. */
export function mergeRecentlyAdded(movies: readonly VodItem[], series: readonly SeriesItem[], limit: number): (VodItem | SeriesItem)[] {
  return [...movies, ...series]
    .sort((a, b) => ((a.added ?? '') < (b.added ?? '') ? 1 : (a.added ?? '') > (b.added ?? '') ? -1 : 0))
    .slice(0, limit);
}

/** Identity of an error for "same failure" checks: its RpcError code and message. */
function errorSignature(err: unknown): string {
  const e = RpcError.from(err);
  return `${e.code}|${e.message}`;
}

/**
 * The single error to show instead of per-rail errors, or undefined. When
 * every rail query on screen failed (two or more) and they all failed the same
 * way (typically the server is gone), five identical error panels say nothing
 * one panel would not; the dashboard collapses them into one with one retry.
 * Any rail still loading or loaded keeps per-rail errors.
 */
export function sharedRailError(errors: readonly unknown[]): unknown {
  if (errors.length < 2) return undefined;
  const first = errors[0];
  if (first === null || first === undefined) return undefined;
  const sig = errorSignature(first);
  return errors.every((e) => e !== null && e !== undefined && errorSignature(e) === sig) ? first : undefined;
}

/**
 * The page's single <h1> (sr-only; the header shows the visible title) in every state, and the
 * card menus (Run 2 C2, CB-CONTINUE-MENU) for every card below, custom list rails included.
 */
export function DashboardPage() {
  const { t } = useTranslation('shell');
  return (
    // A navigation that starts re-renders no card (stableNavigate.tsx).
    <StableNavigateProvider>
      <ChannelMenuHost>
        <h1 className="sr-only">{t('navDashboard')}</h1>
        <DashboardBody />
      </ChannelMenuHost>
    </StableNavigateProvider>
  );
}

function DashboardBody() {
  const { t } = useTranslation('shell');
  const shell = useShell();
  const navigate = useStableNavigate();
  const { toast } = useToast();
  const offline = useOffline();

  const settings = useSettings();
  const rails = settings.data?.dashboardRails;
  const show = (k: keyof NonNullable<typeof rails>) => rails?.[k] ?? true;
  const tmdbEnabled = settings.data?.tmdb.enabled ?? false;
  // On now and the channels row are live TV on Home, so they follow the live favourites
  // switch until they get one of their own (a core setting).
  const liveOn = show('liveFavorites');
  const halfOn = show('continueWatching');
  const heroOn = show('hero');

  useFreshFirstScreen();
  const sources = useVisibleSources();
  const hasSources = (sources.data?.length ?? 0) > 0;
  // The welcome stays while its add dialog is open: the core announces a new source before its
  // import runs, and the dashboard taking over then would unmount the dialog with its progress,
  // its Cancel button and the move to the new source's page.
  const [welcomeAdding, setWelcomeAdding] = useState(false);
  // Home plays streams: with something to play, warm hls.js and mpegts.js once the browser is idle
  // (preloadEngines waits for it), so the first play from here does not fetch them after the click.
  // Behind import(), like playItem below (performance audit SH-2): Rollup puts the small
  // enginePreload module in the player store's chunk, and a static import made Home's route chunk
  // wait for about 97 kB of player code before its first render. The module itself, not the
  // barrel: the barrel mocks in tests leave it alone.
  useEffect(() => {
    if (!hasSources) return;
    void import('@/features/player/enginePreload').then((m) => m.preloadEngines()).catch(() => undefined);
  }, [hasSources]);
  const sourceById = useMemo(() => new Map((sources.data ?? []).map((s) => [s.id, s])), [sources.data]);
  // Hover prefetch targets (C4) need each card's source kind.
  const sourceKinds = useMemo(() => new Map((sources.data ?? []).map((s) => [s.id, s.kind])), [sources.data]);
  // The cards tell same-named channels and titles apart by source once there is more than one.
  const manySources = (sources.data?.length ?? 0) > 1;
  const sourceName = useCallback((id: string) => (manySources ? sourceById.get(id)?.name : undefined), [manySources, sourceById]);

  // The arguments come from bootPrefetch, which asks for the same queries at boot (SH-3).
  const continueWatching = useRpcQuery('positions.continueWatching', homeContinueArgs(), { enabled: hasSources });
  const favorites = useRpcQuery('favorites.list', homeFavoritesArgs(), { enabled: hasSources });
  const recent = useRpcQuery('recent.list', homeRecentArgs(), { enabled: hasSources });
  // The top picture offers new arrivals too, so it loads them even when their rows are off.
  const wantAdded = hasSources && (heroOn || show('recentlyAdded'));
  const addedMovies = useRpcQuery('catalog.recentlyAdded', homeRecentlyAddedArgs('movie'), { enabled: wantAdded });
  const addedSeries = useRpcQuery('catalog.recentlyAdded', homeRecentlyAddedArgs('series'), { enabled: wantAdded });
  // The shared My List query its rail reads (C3): one fetch, so the quiet state, the
  // pending check and the shared retry below see the same list the rail shows.
  const myList = useMyList({ enabled: hasSources });
  // The custom list rails read this same query; the quiet state counts the lists they show.
  const customLists = useLists();
  const customListsShown = (customLists.data ?? []).some((l) => l.onDashboard && l.itemCount > 0);
  const trending = useRpcQuery('tmdb.trending', undefined, {
    enabled: hasSources && tmdbEnabled && show('tmdbTrending'),
    staleTime: 60 * 60_000,
  });

  // Sources in their delete-undo window are already gone from the rail and the palette
  // (useVisibleSources); every row and the top picture drop their titles too, as My List does.
  const removingSources = usePendingRemovals((s) => s.ids);
  const keep = <T extends { ref: ItemRef }>(rows: readonly T[] | undefined): T[] =>
    removingSources.size === 0 ? [...(rows ?? [])] : (rows ?? []).filter((r) => !removingSources.has(r.ref.sourceId));
  const continueRows = useMemo(() => keep(continueWatching.data), [continueWatching.data, removingSources]);
  const favoriteRows = useMemo(() => keep(favorites.data), [favorites.data, removingSources]);
  const recentRows = useMemo(() => keep(recent.data), [recent.data, removingSources]);
  const movieRows = useMemo(() => keep(addedMovies.data as VodItem[] | undefined), [addedMovies.data, removingSources]);
  const seriesRows = useMemo(() => keep(addedSeries.data as SeriesItem[] | undefined), [addedSeries.data, removingSources]);
  const savedRows = useMemo(() => keep(myList.data), [myList.data, removingSources]);

  const allLiveFavorites = useMemo(() => favoriteRows.filter((f) => f.ref.contentType === 'live' || f.ref.contentType === 'radio'), [favoriteRows]);
  const liveFavorites = useMemo(() => allLiveFavorites.slice(0, RAIL_LIMIT), [allLiveFavorites]);
  const vodFavorites = useMemo(
    () => favoriteRows.filter((f) => f.ref.contentType === 'movie' || f.ref.contentType === 'series').slice(0, RAIL_LIMIT),
    [favoriteRows],
  );
  const recentLive = useMemo(
    () => recentRows.filter((r) => r.ref.contentType === 'live' || r.ref.contentType === 'radio').slice(0, RAIL_LIMIT),
    [recentRows],
  );
  const rankedSources = useMemo(() => rankSources(sources.data ?? [], recentRows), [sources.data, recentRows]);
  const recentlyAdded = useMemo(() => mergeRecentlyAdded(movieRows, seriesRows, RAIL_LIMIT), [movieRows, seriesRows]);

  // Live TV on Home. The most used source with channels fills in when favourites and history
  // are short. It is ranked by history, so it waits for that answer (one request, not two).
  const topLiveSource = rankedSources.find((s) => s.channelCount > 0);
  const recentSettled = recent.isSuccess || recent.isError;
  const fillArgs = { sourceId: topLiveSource?.id ?? '', query: { offset: 0, limit: RAIL_LIMIT } };
  const fillWanted = hasSources && liveOn && !!topLiveSource;
  const fill = useRpcQuery('catalog.channels', fillArgs, { enabled: fillWanted && recentSettled, staleTime: 5 * 60_000 });
  const fillSettled = !fillWanted || fill.isSuccess || fill.isError;
  const fillChannels = useMemo(() => (fill.data?.items ?? []).filter((c) => !c.isRadio && !removingSources.has(c.ref.sourceId)), [fill.data, removingSources]);
  // What is on now, on the user's own channels first (the favourites, then the ones they watched
  // last), then on the source's first channels, which only ever fill up the lines.
  const recentLiveOn = show('recentlyWatchedLive');
  const candidates = useMemo(
    () => (liveOn ? liveCandidates([...liveFavorites, ...recentLive], fillChannels) : []),
    [liveOn, liveFavorites, recentLive, fillChannels],
  );
  // One answer for every row that shows a programme, stations with a guide included. Only while
  // Home's live rows are on: with them off nothing here shows a programme.
  const nowRefs = useMemo(() => {
    if (!liveOn) return [];
    const refs = new Map<string, ItemRef>();
    for (const f of liveFavorites) refs.set(itemKey(f.ref), f.ref);
    for (const c of candidates) refs.set(itemKey(c.ref), c.ref);
    return [...refs.values()];
  }, [liveOn, liveFavorites, candidates]);
  const epgOffset = settings.data?.epgOffsetMinutes ?? 0;
  // One call once the lists it asks about have all answered, so it is not made again with each.
  // The cards read only the programme's title and times: no descriptions, about half the bytes
  // (L3-serve-ui-8). Refreshed each minute while the window shows (a programme ends, the next starts).
  const nowNext = useRpcQuery(
    'epg.nowNext',
    epgOffset ? { refs: nowRefs, offsetMinutes: epgOffset, withDescription: false } : { refs: nowRefs, withDescription: false },
    // keepPrevious: a channel played (history changed) asks again for one more channel; the
    // rows keep what they show meanwhile instead of dropping back to their skeletons.
    { enabled: nowRefs.length > 0 && !favorites.isPending && recentSettled && fillSettled, staleTime: 60_000, keepPrevious: true },
  );
  // A minute tick while the window shows moves the progress bars on. The guide is asked again
  // only once a programme in the answer has ended (most change on the hour and the half hour),
  // not every minute. One timer a minute, nothing while hidden.
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60_000));
  const refetchNowNext = nowNext.refetch;
  const nowNextOn = nowRefs.length > 0;
  const nextChange = useMemo(() => firstProgrammeEnd(nowNext.data, epgOffset), [nowNext.data, epgOffset]);
  const nextChangeRef = useRef(nextChange);
  nextChangeRef.current = nextChange;
  useEffect(() => {
    if (!nowNextOn) return;
    const id = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      setMinute(Math.floor(Date.now() / 60_000));
      if (nextChangeRef.current !== undefined && Date.now() >= nextChangeRef.current) void refetchNowNext();
    }, 60_000);
    return () => clearInterval(id);
  }, [nowNextOn, refetchNowNext]);
  // What asks for the PIN keeps its card, and what is on it, to itself (cards.tsx).
  const rowRefs = useMemo(
    () => [continueRows, liveFavorites, vodFavorites, recentLive, movieRows, seriesRows, savedRows.slice(0, RAIL_LIMIT), fillChannels].flatMap((rows) => rows.map((e: { ref: ItemRef }) => e.ref)),
    [continueRows, liveFavorites, vodFavorites, recentLive, movieRows, seriesRows, savedRows, fillChannels],
  );
  const locked = useLocked(rowRefs);
  const openChannels = useMemo(() => fillChannels.filter((c) => locked(itemKey(c.ref)) === false), [fillChannels, locked]);
  // The rows of channels wait for that answer. Later, one more channel in the lists leaves them as they
  // are, and comes in once it is known to be open.
  const unknown = nowRefs.filter((ref) => locked(itemKey(ref)) === undefined).length;
  const allAsked = useRef(false);
  if (unknown === 0) allAsked.current = true;
  else if (unknown === nowRefs.length) allAsked.current = false;
  const onNowPending = liveOn && (favorites.isPending || !recentSettled || !fillSettled || (nowRefs.length > 0 && nowNext.isPending) || (unknown > 0 && !allAsked.current));
  // Every question behind it was answered, so nothing on means that nothing is on (railEmpty.ts).
  const onNowLoaded = favorites.isSuccess && recent.isSuccess && (!fillWanted || fill.isSuccess) && (nowRefs.length === 0 || nowNext.isSuccess);
  // What each channel airs, at the times the app shows. `minute` is in the lists below, so what has
  // ended goes and the shares and minutes left are worked out again on each tick.
  const airing = useMemo(
    () => (!liveOn ? NO_AIRING : onNowPending ? undefined : airingNow(nowNext.data, epgOffset, Date.now(), locked)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [liveOn, onNowPending, nowNext.data, epgOffset, locked, minute],
  );

  // The top of the page: what they most likely want, and a few others (picks.ts). What asks for the
  // PIN stays out of it: its name and picture would fill the window for everyone in the room.
  const playing = usePlaying((s) => s.item);
  const myListOn = show('myList');
  const saved = useMemo(() => savedRows.slice(0, RAIL_LIMIT), [savedRows]);
  const none = useMemo(() => [], []);
  const hero = useHomePicks(
    {
      playing,
      half: continueWatching.isPending ? undefined : continueRows,
      offerHalf: halfOn,
      favorites: !liveOn ? none : favorites.isPending ? undefined : liveFavorites,
      saved: !myListOn ? none : myList.isPending ? undefined : saved,
      recent: !liveOn ? none : recentSettled ? recentLive : undefined,
      arrivals: addedMovies.isPending || addedSeries.isPending ? undefined : recentlyAdded,
      channels: !fillWanted ? none : fillSettled ? fillChannels : undefined,
      airing,
      sources: sourceById,
    },
    heroOn,
  );

  // Rail queries actually on screen (each query once), for the shared-error collapse.
  const railQueries = [
    ...(heroOn || halfOn ? [continueWatching] : []),
    ...(liveOn || show('favoriteMoviesAndSeries') ? [favorites] : []),
    ...(recentLiveOn ? [recent] : []),
    ...(show('recentlyAdded') ? [addedMovies, addedSeries] : []),
    ...(show('tmdbTrending') && tmdbEnabled ? [trending] : []),
  ];
  const sharedError = hasSources ? sharedRailError(railQueries.map((q) => q.error)) : undefined;
  const showSharedError = sharedError !== undefined;

  // The first row. The one that filled the window when they came stays out of it, and the row stays
  // as it is when another one takes its place there. One that comes after the rows have drawn (it waited
  // for a slow list) takes no card away from them, and without the picture (the shared error is in its
  // place) every one of them has its card.
  const inRows = useRef(new Set<string>());
  const lead = heroOn && !showSharedError && hero.lead !== null && !inRows.current.has(hero.lead) ? hero.lead : null;
  const halfNext = useMemo(() => (halfOn ? halfItems(continueRows, lead) : []), [halfOn, continueRows, lead]);
  const liveNext = useMemo(() => (liveOn ? favoriteItems(liveFavorites, lead, airing) : []), [liveOn, liveFavorites, lead, airing]);
  const upNext = useMemo(() => takingTurns(halfNext, liveNext), [halfNext, liveNext]);
  const upNextPending = (halfOn && continueWatching.isPending) || (liveOn && favorites.isPending) || (heroOn && hero.leadPending);

  const phone = useMediaQuery(PHONE_QUERY);
  const onNowSize = useOnNowSize(phone);
  // No channel is on two rows: On now leaves out what the first row shows, and the recent channels
  // what either shows. The whole history stays on Recently watched (the row's See all). Kept as one
  // string while the keys hold (SH-4: the minute tick).
  const nextKeys = [...liveNext.map((n) => n.key), ...(lead ? [lead] : [])].join('\u0000');
  const onNow = useMemo(() => {
    const drop = new Set(nextKeys.split('\u0000'));
    return onNowItems(candidates.filter((c) => !drop.has(itemKey(c.ref)) && locked(itemKey(c.ref)) === false), nowNext.data, epgOffset, Date.now(), onNowSize.limit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidates, nextKeys, nowNext.data, epgOffset, onNowSize.limit, locked, minute]);
  const shownKeys = liveOn ? [nextKeys, ...onNow.map((c) => itemKey(c.ref))].join('\u0000') : '';
  const recentShown = useMemo(() => {
    // Undefined while On now still waits, so no card shows here and then moves up.
    if ((onNowPending || upNextPending) && recentLive.length > 0) return undefined;
    const drop = new Set(shownKeys.split('\u0000'));
    return recentLive.filter((r) => !drop.has(itemKey(r.ref)));
  }, [onNowPending, upNextPending, recentLive, shownKeys]);
  // Mostly nothing: what is on air is in On now. The row then stays as it is on the minute tick (SH-4).
  const recentAiring = useMemo(() => (airing && recentShown?.some((r) => airing.has(itemKey(r.ref))) ? airing : NO_AIRING), [airing, recentShown]);
  useEffect(() => {
    if (upNextPending) return;
    for (const p of halfNext) inRows.current.add(itemKey(p.position.ref));
    for (const n of liveNext) inRows.current.add(n.key);
    if (!onNowPending) for (const c of onNow) inRows.current.add(itemKey(c.ref));
    for (const r of recentShown ?? []) inRows.current.add(itemKey(r.ref));
  }, [upNextPending, onNowPending, halfNext, liveNext, onNow, recentShown]);
  // No guide data and nothing personal yet: the most used source's channels themselves.
  const showChannels = liveOn && !onNowPending && onNow.length === 0 && liveFavorites.length === 0 && recentLive.length === 0 && openChannels.length > 0;

  // My List stays out of the shared error: an empty list draws no rail, so its answer must not
  // split one shared error back into five; it still counts as a rail for the quiet state.
  const anyRailError = railQueries.some((q) => q.isError) || (myListOn && myList.isError);
  /** Per-rail error, hidden when the dashboard shows the shared one. */
  const railError = (err: unknown) => (sharedError ? undefined : err);
  const uiScale = useUiScale();
  const density = useDensity();
  const firstScreenDone = useFirstScreenSettled(false);
  const drawnSections = useRef(new Set<string>());
  const retryAllRails = () => {
    // What On now is made of fails with the rest, and no row says so.
    for (const q of [...railQueries, fill, nowNext]) if (q.isError) void q.refetch();
    // Its rail hides its own error behind the shared one, so the shared retry covers it too.
    if (myListOn && myList.isError) void myList.refetch();
  };
  const retryNext = useCallback(() => {
    if (continueWatching.isError) void continueWatching.refetch();
    if (favorites.isError) void favorites.refetch();
  }, [continueWatching.isError, continueWatching.refetch, favorites.isError, favorites.refetch]);

  // Stable while the sources hold, so the memoized rows keep their render (SH-4).
  const play = useCallback<PlayFn>(
    (args) => {
      const source = sourceById.get(args.ref.sourceId);
      if (!source) {
        toast({ variant: 'error', title: t('sourceMissing'), description: t('sourceMissingHint') });
        return;
      }
      const isLive = args.ref.contentType === 'live' || args.ref.contentType === 'radio';
      // The player loads on the click (as the command palette does), not with Home's chunk (SH-2).
      // A series episode (Up next, the top picture's Resume) also gets its series queue.
      playFromShell({
        ...args,
        isLive,
        isRadio: args.ref.contentType === 'radio',
        sourceKind: source.kind,
      }).catch((err: unknown) => {
        toast({ variant: 'error', title: t('playFailed', { title: args.title }), description: errorDescription(err) });
      });
    },
    [sourceById, toast, t],
  );
  const pickMenu = useCallback((pick: TitlePick) => (pick.position ? continueMenu(pick.position, pick.name || halfTitle(pick.position, t), navigate, t) : undefined), [navigate, t]);
  const favoriteKeys = useMemo(() => (favorites.isSuccess ? new Set(favoriteRows.map((f) => itemKey(f.ref))) : undefined), [favorites.isSuccess, favoriteRows]);
  const lastSource = useMemo(readLastSource, []);

  // A top picture that came back empty last time (sources with nothing in them yet) skips its
  // placeholder, so nothing tall shows and collapses on every start (SH-hero-skeleton-flash).
  const [heroWasEmpty] = useState(() => readRailEmpty('hero'));
  const heroLoading = sources.isPending || settings.isPending || hero.loading;
  const heroLoaded = !anyRailError && (!liveOn || onNowLoaded) && addedMovies.isSuccess && addedSeries.isSuccess;
  useEffect(() => {
    if (hero.picks.length > 0) writeRailEmpty('hero', false);
    else if (heroOn && hasSources && !heroLoading && heroLoaded) writeRailEmpty('hero', true);
  }, [hero.picks.length, heroOn, hasSources, heroLoading, heroLoaded]);
  const heroShown = heroOn && !showSharedError && !sources.isError && (hero.picks.length > 0 || (heroLoading && !heroWasEmpty));

  const welcome = (sources.isSuccess && !hasSources) || welcomeAdding;
  useLayoutEffect(() => {
    // The picture stands in for the page's head, under the bar, and so does the first start's.
    shell.setHeader({ title: t('navDashboard'), bare: welcome || heroShown });
  }, [shell, t, welcome, heroShown]);

  // First run: nothing to show yet.
  if (welcome) {
    return (
      <Suspense fallback={null}>
        <Welcome onAddingChange={setWelcomeAdding} />
      </Suspense>
    );
  }
  if (settings.isPending) {
    return (
      <div className="relative isolate flex flex-col gap-10" aria-busy="true" data-testid="dashboard-loading">
        {heroWasEmpty ? <div className="h-6" /> : <HomeHeroSkeleton />}
      </div>
    );
  }
  if (sources.isError) {
    // The shell's offline strip already says the server is gone (SH-offline-stack): wait quietly.
    if (offline) {
      return (
        <EmptyState
          icon={<CloudOff size={28} />}
          title={t('dashboardWaitingTitle')}
          description={t('dashboardWaitingBody')}
          className="min-h-[60vh]"
        />
      );
    }
    return <ErrorState error={sources.error} onRetry={() => void sources.refetch()} />;
  }

  const newMovies = show('recentlyAdded') ? movieRows : [];
  const newShows = show('recentlyAdded') ? seriesRows : [];
  // Only rows the user has switched on count: hidden rows with data must not suppress the quiet state.
  const anyRailVisible =
    (heroOn && hero.picks.length > 0) ||
    upNext.length > 0 ||
    (myListOn && savedRows.length > 0) ||
    customListsShown ||
    (liveOn && onNow.length > 0) ||
    showChannels ||
    (recentLiveOn && (recentShown?.length ?? 0) > 0) ||
    (show('favoriteMoviesAndSeries') && vodFavorites.length > 0) ||
    newMovies.length > 0 ||
    newShows.length > 0 ||
    (show('tmdbTrending') && tmdbEnabled && (trending.data?.length ?? 0) > 0);
  // Wait for every row on screen (and a top picture still waiting for its lists), so
  // "Nothing to show yet" never flashes above content still loading.
  const anyRailPending =
    railQueries.some((q) => q.isPending) || (myListOn && myList.isPending) || customLists.isPending || (heroOn && heroLoading) || onNowPending;

  // Layout stability: nothing renders below the first section still loading. A skeleton
  // that collapses (empty rail, shared error) or a flagged rail that appears then moves
  // nothing, because everything after it is inserted only once it has settled.
  const sections = [
    // Its placeholder is as tall as the picture. Without one (empty last time) the rows wait for the answer.
    ['hero', heroOn, sources.isPending || (heroWasEmpty && heroLoading)],
    ['upNext', halfOn || liveOn, upNextPending],
    // On now waits for the lists it reads and the guide's answer; its own skeleton holds its place.
    ['onNow', liveOn, false],
    // Off until it is switched on (Game Day), and it keeps its own place while it loads.
    ['gameDay', hasSources, false],
    ['recentlyAdded', show('recentlyAdded'), addedMovies.isPending || addedSeries.isPending],
    // My List loads inside its own rail (skeleton first), so it never holds back the rest.
    ['myList', myListOn, false],
    // It waits for On now too, which takes its channels on air.
    ['recentlyWatchedLive', recentLiveOn, recent.isPending || !recentShown],
    ['favoriteMoviesAndSeries', show('favoriteMoviesAndSeries'), favorites.isPending],
    ['tmdbTrending', show('tmdbTrending') && tmdbEnabled, tmdbEnabled && trending.isPending],
    // Last: a shortcut to manage sources, not something to watch. With one source its one tile only
    // repeats what the bar opens.
    ['recentSources', show('recentSources') && manySources, sources.isPending],
  ] as const satisfies readonly (readonly [string, boolean, boolean])[];
  type Slot = (typeof sections)[number][0];
  const firstPending = sections.findIndex(([, on, pending]) => on && pending);
  /** The section is on and nothing above it is still loading. */
  const visible = (k: Slot) => {
    const at = sections.findIndex(([x]) => x === k);
    return sections[at]![1] && (firstPending < 0 || at <= firstPending);
  };
  // Under the shared error no placeholder: what it waits for is about to fail too, and it would only go again.
  const onNowShown = visible('onNow') && !(showSharedError && (onNowPending || upNextPending));

  // Until Home has painted once, the rows below the window's foot draw their skeletons
  // (firstScreen.ts). Their tops are worked out from the least height of each section above them
  // that is sure to draw, so a row on screen is never one of them. A row drawn once stays drawn.
  const fold = (() => {
    if (firstScreenDone || typeof window === 'undefined') return undefined;
    const px = (n: number) => scalePx(n, uiScale, density, true);
    const rail = (on: boolean, base: number, aspect: number) => (on ? railLeastHeight(px(base), aspect) : 0);
    const wide = (on: boolean) => rail(on, phone ? WIDE_CARD_PHONE : WIDE_CARD, 16 / 9);
    // The narrowest a poster gets, whatever the cover size.
    const poster = (on: boolean) => rail(on, 108, 2 / 3);
    // A row still loading draws its skeleton, as tall as its cards, unless it came back empty last time.
    const skeleton = (id: string) => !readRailEmpty(id);
    const rem = 15 * uiScale;
    const lines = Math.ceil((onNowPending ? onNowPlaceholders(onNowSize.limit) : onNow.length) / onNowSize.columns);
    const folds: FoldSection[] = [
      { key: 'upNext', height: wide(visible('upNext') && (upNextPending ? skeleton('up-next') : upNext.length > 0)) },
      { key: 'onNow', height: onNowShown && (onNowPending ? skeleton('on-now') : lines > 0) ? Math.floor(lines * 4 * rem) + 40 : 0 },
      // Unknown here (their own queries): counted as drawing nothing, a lower bound.
      { key: 'customLists', height: 0 },
      { key: 'newMovies', height: poster(visible('recentlyAdded') && newMovies.length > 0) },
      { key: 'newShows', height: wide(visible('recentlyAdded') && newShows.length > 0) },
      { key: 'myList', height: poster(visible('myList') && savedRows.length > 0) },
      { key: 'recentlyWatchedLive', height: wide(visible('recentlyWatchedLive') && (recentShown?.length ?? 0) > 0) },
      { key: 'favoriteMoviesAndSeries', height: poster(visible('favoriteMoviesAndSeries') && vodFavorites.length > 0) },
      { key: 'tmdbTrending', height: 0 },
      { key: 'recentSources', height: wide(visible('recentSources')) },
    ];
    // The picture's least height (HEIGHT.home in Hero.tsx); on a phone it is at least as wide as 16:9.
    const vh = window.innerHeight / 100;
    const vw = window.innerWidth / 100;
    const heroLeast = phone ? 56 * vw : Math.min(Math.max(25.5 * rem, Math.min(62 * vh, 54 * vw)), 58 * rem);
    return { below: sectionsBelowFold(folds, heroShown ? heroLeast : 0, px(40), window.innerHeight), folds };
  })();
  // A section that has drawn its cards keeps them (a later answer above it must not turn it back
  // into a skeleton).
  for (const { key, height } of fold?.folds ?? []) if (height > 0 && !fold?.below.has(key)) drawnSections.current.add(key);
  /** The section waits for Home's first paint (RailDeferContext). */
  const deferred = (k: string) => !!fold?.below.has(k) && !drawnSections.current.has(k);

  return (
    <CardFacts kinds={sourceKinds} locked={locked}>
      {/* gap-10 follows density through --spacing. The picture runs under the bar; the head keeps the space without one. */}
      <div className="relative isolate flex flex-col gap-10 pb-16" data-testid="dashboard">
        {/*
          The shared error takes the picture's place in the normal flow. With the picture on,
          an invisible placeholder shares its grid cell, so the slot keeps at least the
          loading state's height and the content below doesn't jump up under it.
        */}
        {showSharedError && (
          <div className="grid" data-testid="dashboard-error-slot">
            {visible('hero') && (
              <div aria-hidden className="invisible col-start-1 row-start-1" data-hero-spacer="">
                <HomeHeroSkeleton />
              </div>
            )}
            <div className="col-start-1 row-start-1 mx-(--page-gutter) flex self-start rounded-xl bg-surface" data-testid="dashboard-error">
              <ErrorState
                error={sharedError}
                size="inline"
                className="flex-1"
                title={t('dashboardLoadFailed')}
                hint={t(isDesktop ? 'dashboardLocalDataHint' : 'dashboardServerDataHint')}
                onRetry={retryAllRails}
              />
            </div>
          </div>
        )}
        {/* There while it is on, so that it hands the focus on when it goes with the last thing it offered. */}
        {heroOn && (
          <HomeHero
            picks={heroShown ? hero.picks : none}
            chosen={hero.chosen}
            onChoose={hero.choose}
            loading={heroShown && hero.picks.length === 0}
            more={hero.pending}
            sourceById={sourceById}
            favorites={favoriteKeys}
            play={play}
            menuFor={pickMenu}
          />
        )}

        {/* account: subscription expiry alerts, before anything else they could press. */}
        {hasSources && <AccountAlerts sources={sources.data ?? []} />}

        {visible('upNext') && (
          <UpNextRow
            items={upNext}
            seeAll={halfOn ? '/recent' : '/favorites'}
            loading={upNextPending}
            loaded={(!halfOn || continueWatching.isSuccess) && (!liveOn || favorites.isSuccess)}
            error={railError((halfOn && continueWatching.error) || (liveOn && favorites.error) || undefined)}
            refetch={retryNext}
            sourceName={sourceName}
            play={play}
          />
        )}

        {onNowShown && <OnNow items={onNowPending || upNextPending ? undefined : onNow} loaded={onNowLoaded} columns={onNowSize.columns} limit={onNowSize.limit} sourceName={sourceName} play={play} />}
        {visible('onNow') && showChannels && topLiveSource && <SourceChannelsRow source={topLiveSource} items={openChannels} play={play} />}
        {visible('gameDay') && <GameDayRow />}

        {/* Run 2 C3: one rail per custom list with "Show on Home" on, in list order. */}
        <RailDeferContext.Provider value={deferred('customLists')}>
          <HomeCustomListRails />
        </RailDeferContext.Provider>

        {visible('recentlyAdded') && (
          <>
            <RailDeferContext.Provider value={deferred('newMovies')}>
              <NewMoviesRow
                items={movieRows}
                seeAll={vodTarget(sources.data, 'movies', lastSource)}
                loading={addedMovies.isPending}
                loaded={addedMovies.isSuccess}
                error={railError(addedMovies.error)}
                refetch={addedMovies.refetch}
                sourceName={sourceName}
              />
            </RailDeferContext.Provider>
            <RailDeferContext.Provider value={deferred('newShows')}>
              <NewShowsRow
                items={seriesRows}
                seeAll={vodTarget(sources.data, 'series', lastSource)}
                loading={addedSeries.isPending}
                loaded={addedSeries.isSuccess}
                error={railError(addedSeries.error)}
                refetch={addedSeries.refetch}
                sourceName={sourceName}
              />
            </RailDeferContext.Provider>
          </>
        )}

        {/* My List (C3): the rail checks settings.dashboardRails.myList and its own emptiness itself. */}
        {visible('myList') && (
          <RailDeferContext.Provider value={deferred('myList')}>
            <HomeMyListRail hideError={showSharedError} />
          </RailDeferContext.Provider>
        )}

        {visible('recentlyWatchedLive') && (
          <RailDeferContext.Provider value={deferred('recentlyWatchedLive')}>
            <RecentLiveRow
              items={recentShown}
              airing={recentAiring}
              loading={recent.isPending || !recentShown}
              loaded={recent.isSuccess}
              error={railError(recent.error)}
              refetch={recent.refetch}
              sourceName={sourceName}
              play={play}
            />
          </RailDeferContext.Provider>
        )}

        {visible('favoriteMoviesAndSeries') && (
          <RailDeferContext.Provider value={deferred('favoriteMoviesAndSeries')}>
            <FavoriteTitlesRow
              items={vodFavorites}
              loading={favorites.isPending}
              loaded={favorites.isSuccess}
              // Up next reads the same query: only one of them shows its error.
              error={liveOn ? undefined : railError(favorites.error)}
              refetch={favorites.refetch}
            />
          </RailDeferContext.Provider>
        )}

        {visible('tmdbTrending') && (
          <RailDeferContext.Provider value={deferred('tmdbTrending')}>
            <TrendingRow items={trending.data} loading={trending.isPending} loaded={trending.isSuccess} error={railError(trending.error)} refetch={trending.refetch} sourceName={sourceName} />
          </RailDeferContext.Provider>
        )}

        {visible('recentSources') && (
          <RailDeferContext.Provider value={deferred('recentSources')}>
            <SourcesRow items={rankedSources} loading={sources.isPending} />
          </RailDeferContext.Provider>
        )}

        {hasSources && !anyRailVisible && !anyRailError && !anyRailPending && <GetStarted source={rankedSources[0]} hasLive={rankedSources.some((s) => s.channelCount > 0)} />}
      </div>
    </CardFacts>
  );
}
