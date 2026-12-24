import { Command as Cmdk, defaultFilter } from 'cmdk';
import type { TFunction } from 'i18next';
import {
  CalendarRange,
  Clapperboard,
  Gift,
  Keyboard,
  Layers,
  LoaderCircle,
  Lock,
  Monitor,
  MonitorPlay,
  Moon,
  Plus,
  Radio,
  Route,
  Search,
  Server,
  Settings as SettingsIcon,
  Sun,
  Terminal,
  Tv,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import { homeContinueArgs } from '@/api/bootPrefetch';
import { useRpcQuery } from '@/api/query';
import { isDesktop } from '@/api/transport';
import { SERVICE_NAMES, itemKey, type Channel, type ContentType, type ItemRef, type ItemSnapshot, type SourceKind } from '@/api/types';
// Light modules only (no guide page): programme hits and the guide link they open.
import { guideHitLink, useProgrammeSearch } from '@/features/live/guide/programmeSearch';
// Live TV's own module for a channel's logo and name, in Live's chunk.
import { ChannelLogo, ChannelName } from '@/features/live/components/ChannelLogo';
import { useDebounced } from '@/features/live/hooks/useDebounced';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { formatClock, formatDay, ms } from '@/features/live/lib/epgTime';
// Pure helpers (no React): the Search page's first-page arguments and detail paths.
import { detailHref, normalizeQuery, rankChannels, SEARCH_LIMIT, searchRequestLimit } from '@/features/vod/lib/search';
// The openers only: the store has no UI imports, so the tour and What's new stay in their own chunks.
import { servicePath } from '@/features/streaming/nav';
import { useSearchLocks } from '@/features/vod/hooks/useSearchLocks';
import { openTour, openWhatsNew } from '@/features/onboarding/store';
import { lockNow, useParentalStatus } from '@/features/parental/status';
// The Scheduled list's day words (pure helpers, no hooks), as the Search page's day headings use them.
import { dayHeading } from '@/features/recording/lib/schedule';
import { plainChannelName } from '@/lib/channelName';
import { intlLocale } from '@/lib/intl';
import { snapshotTitle } from '@/lib/title';
import { Dialog, Kbd, Poster, cn, toast, errorDescription } from '@/ui';

import { channelNumberQuery, useChannelNumberHits } from './channelNumberSearch';
import { useCommandList } from './commands';
import { fadeMask } from './fadeMask';
import { containsWords, SETTING_TARGETS, SETTINGS_SECTIONS } from './settingTargets';
import { LIBRARY_LINKS, readLastSource, watchLinks } from './navigation';
import { playFromShell, type PlayItemArgs } from './playFromShell';
import { takePaletteKeys } from './paletteKeys';
import { railLinks, routeSourceId } from './railLinks';
import { useShellStore } from './store';
import { useStreamingNav } from './streamingNav';
import { useVisibleSources } from './useVisibleSources';
import { persistTheme, useTheme } from './theme';

// Every Settings section, in page order (shared with the Search page's settings rows).
export { SETTINGS_SECTIONS } from './settingTargets';

/** Separates an item's title from its id inside the cmdk value (the id keeps values unique). */
const VALUE_SEP = '';

/**
 * Score for an item value: matches the visible title and keywords only, so internal ids
 * (`nav.*`, `settings.*`) never make unrelated items match. An item matches only when every
 * typed word appears unbroken in its title or keywords; cmdk's score then orders the matches.
 * Its loose subsequence matching alone let "bbc" find "Settings: Backup" (b..b..c across the
 * title and keywords) ahead of a "BBC News" favourite.
 */
export function paletteFilter(value: string, search: string, keywords?: string[]): number {
  const title = value.split(VALUE_SEP)[0] ?? value;
  // Title matches land in (0.5, 1], keyword-only matches in (0, 0.5], so an item
  // named for the query (a "Mock Xtream" source) outranks one that only lists it
  // as a keyword ("Add source"). Words typed out of order ("recording settings")
  // still match, with the floor score of their band.
  if (containsWords(title, search)) return 0.5 + Math.max(defaultFilter(title, search), 0.01) / 2;
  if (keywords?.length && containsWords(`${title} ${keywords.join(' ')}`, search)) {
    return Math.max(defaultFilter(title, search, keywords), 0.01) / 2;
  }
  return 0;
}

interface PaletteItem {
  id: string;
  title: string;
  group: string;
  icon?: LucideIcon;
  /**
   * A channel logo (fitted into the tile), or with `poster` a title's poster (cropped to fill it).
   * A title always has one: without a poster, or when it fails, the tile is its initials.
   */
  image?: { src?: string; sourceId: string; poster?: boolean };
  shortcut?: string;
  keywords?: string[];
  /** A channel's group, first in the quiet trailing text, drawn as Live TV's groups column draws it. */
  detailGroup?: string;
  /** Quiet trailing text: a favourite's or recent item's kind, then its source when there are several. */
  detail?: readonly string[];
  /** A channel's provider name after the details, drawn as the channel rows draw theirs (a programme's channel). */
  detailChannel?: string;
  /** One more detail from 640 px up; a phone's row keeps that room for its title. */
  wideDetail?: string;
  /**
   * The title is a channel's provider name: drawn as Live TV's rows draw it (ChannelName), the
   * place tag after the name and the strip setting applied, beside its logo or Live's monogram
   * (ChannelLogo). Matching still reads the name as it is.
   */
  channel?: boolean;
  run(): void;
}

/** Most favourites and recent items the palette lists for one query. */
const CONTENT_LIMIT = 8;

/** Home's `recent.list` arguments: the palette reads the same cache entry. */
const RECENT_ARGS = { limit: 60 } as const;

const CONTENT_ICONS: Record<ContentType, LucideIcon> = { live: Tv, radio: Radio, movie: Clapperboard, series: Layers };
const CONTENT_KIND_KEYS: Record<ContentType, string> = { live: 'liveTv', radio: 'radio', movie: 'movie', series: 'series' };

interface ContentEntry {
  ref: ItemRef;
  snapshot: ItemSnapshot;
}

/** The entries whose titles match `query`, one per item (the first copy wins), best first, at most `limit`. */
export function matchContent<E extends ContentEntry>(entries: readonly E[], query: string, limit = CONTENT_LIMIT): E[] {
  const q = query.trim();
  if (!q) return [];
  const seen = new Set<string>();
  const hits: { entry: E; score: number }[] = [];
  for (const entry of entries) {
    const key = itemKey(entry.ref);
    if (seen.has(key)) continue;
    seen.add(key);
    const score = paletteFilter(entry.snapshot.title, q);
    if (score > 0) hits.push({ entry, score });
  }
  // A stable sort: equal scores keep favourites ahead of recent items.
  return hits
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((h) => h.entry);
}

/**
 * Favourites and recently watched items that match the query, so "bbc" finds a "BBC News"
 * favourite. They read Home's own queries (same keys, so Home has them cached) and only while the
 * palette is open: no request per keystroke. A channel plays in the full window, as from a card of
 * Home; a movie or series opens its page (the paths of Home's `itemPath`, which the palette does
 * not import: its module pulls in the VOD routes, and this chunk loads with the shell).
 */
function useContentItems(query: string, open: boolean): PaletteItem[] {
  const { t } = useTranslation('shell');
  const navigate = useNavigate();
  const sources = useVisibleSources();
  const favorites = useRpcQuery('favorites.list', {}, { enabled: open });
  const recent = useRpcQuery('recent.list', RECENT_ARGS, { enabled: open });
  const strip = useDisplayPrefs().stripCountryPrefix;
  const q = query.trim();

  return useMemo(() => {
    if (!q) return [];
    const sourceById = new Map((sources.data ?? []).map((s) => [s.id, s]));
    // Items of a removed source (or one waiting out its delete-undo window) stay out.
    const entries = [...(favorites.data ?? []), ...(recent.data ?? [])].filter((e) => sourceById.has(e.ref.sourceId));
    const group = t('groupFavoritesRecent');
    return matchContent(entries, q).map(({ ref, snapshot }): PaletteItem => {
      const source = sourceById.get(ref.sourceId)!;
      const title = snapshot.title;
      const kind = t(CONTENT_KIND_KEYS[ref.contentType]);
      const live = ref.contentType === 'live' || ref.contentType === 'radio';
      const sid = encodeURIComponent(ref.sourceId);
      const iid = encodeURIComponent(ref.itemId);
      return {
        id: `content.${itemKey(ref)}`,
        title,
        group,
        icon: CONTENT_ICONS[ref.contentType],
        channel: live,
        detail: sourceById.size > 1 ? [kind, source.name] : [kind],
        run: live
          ? () =>
              void playFromShell({ ref, title, posterUrl: snapshot.posterUrl, isLive: true, isRadio: ref.contentType === 'radio', sourceKind: source.kind }).catch(
                (err: unknown) => toast({ variant: 'error', title: t('playFailed', { title: plainChannelName(title, strip) }), description: errorDescription(err) }),
              )
          : () => void navigate(`/s/${sid}/${ref.contentType}/${iid}`),
      };
    });
  }, [q, sources.data, favorites.data, recent.data, strip, t, navigate]);
}

/** Most library channels, and most library movies and series, the palette lists for one query. */
const CATALOG_LIMIT = 4;
/** Pause after the last keystroke before the library is searched (the Search page waits 100 ms). */
const CATALOG_DEBOUNCE_MS = 120;

/**
 * Channels, movies and series from the whole library (`catalog.search`), so the palette finds a
 * channel nobody has favourited or watched yet. It asks with the Search page's own first-page
 * arguments, so "See all results" opens on an answer already in the cache, after a pause in typing
 * and only while the palette is open. The core caps every type
 * at that limit (57k channels or not); the palette shows the first few that still match what is
 * typed, skipping items the favourites and recent group already lists (`skip`, by `itemKey`).
 * A channel plays in the full window, a movie or series opens its page, where a parental lock still
 * asks for the PIN.
 */
function useCatalogItems(query: string, open: boolean, skip: ReadonlySet<string>): { items: PaletteItem[]; pending: boolean } {
  const { t } = useTranslation(['shell', 'vod', 'player']);
  const navigate = useNavigate();
  const sources = useVisibleSources();
  const strip = useDisplayPrefs().stripCountryPrefix;
  const debounced = normalizeQuery(useDebounced(query, CATALOG_DEBOUNCE_MS));
  // While a newer query waits, the last answer stays and narrows by the filter below, so the
  // groups do not blink out between keystrokes.
  const catalog = useRpcQuery('catalog.search', { query: debounced, limit: searchRequestLimit(SEARCH_LIMIT) }, { enabled: open && !!debounced, staleTime: 30_000, keepPrevious: true });
  // A typed channel number ("12") finds the channel at that number in each source, listed first.
  const sourceIds = useMemo(() => (sources.data ?? []).map((s) => s.id), [sources.data]);
  const numbered = useChannelNumberHits(sourceIds, useDebounced(query, CATALOG_DEBOUNCE_MS), open);
  const q = query.trim();
  // Waiting out the pause counts: the first answer the user reads must not be "Nothing found".
  const pending = open && !!normalizeQuery(query) && (normalizeQuery(query) !== debounced || catalog.isFetching || numbered.pending);

  const items = useMemo(() => {
    const data = catalog.data;
    if (!q) return [];
    const sourceById = new Map((sources.data ?? []).map((s) => [s.id, s]));
    const many = sourceById.size > 1;
    const channels = t('vod:group_live');
    const play = (c: Channel, sourceKind: SourceKind) => () =>
      void playFromShell({
        ref: c.ref,
        title: c.name,
        posterUrl: c.logoUrl,
        isLive: true,
        isRadio: c.isRadio,
        sourceKind,
        ...(c.categoryId ? { categoryId: c.categoryId } : {}),
      }).catch((err: unknown) => toast({ variant: 'error', title: t('playFailed', { title: plainChannelName(c.name, strip) }), description: errorDescription(err) }));
    // The number is what matched, so it is the row's keyword and its detail says so.
    const typedNumber = channelNumberQuery(q);
    const byNumber = typedNumber === undefined ? [] : numbered.channels.filter((c) => sourceById.has(c.ref.sourceId) && !skip.has(itemKey(c.ref)));
    const items: PaletteItem[] = byNumber.map((c): PaletteItem => {
      const source = sourceById.get(c.ref.sourceId)!;
      return {
        id: `catalog.${itemKey(c.ref)}`,
        title: c.name,
        group: channels,
        channel: true,
        icon: c.isRadio ? Radio : Tv,
        image: c.logoUrl ? { src: c.logoUrl, sourceId: c.ref.sourceId } : undefined,
        keywords: [q],
        detail: [t('player:channelNumber', { number: typedNumber }), many ? source.name : ''].filter(Boolean),
        run: play(c, source.kind),
      };
    });
    if (!data) return items;
    const listed = new Set(byNumber.map((c) => itemKey(c.ref)));
    // The core matched words with diacritics folded and renamed channels by their provider name,
    // which the palette's own filter does not: the query an answer is for counts as its keyword,
    // so an answer for "fo" still narrows to the titles holding "fox".
    const answered = (catalog.isPlaceholderData ? '' : debounced) || undefined;
    const keywords = answered ? [answered] : undefined;
    const pick = <T extends { ref: ItemRef }>(list: readonly T[], title: (x: T) => string) =>
      list
        .filter((x) => sourceById.has(x.ref.sourceId) && !skip.has(itemKey(x.ref)) && !listed.has(itemKey(x.ref)) && paletteFilter(title(x), q, keywords) > 0)
        .slice(0, CATALOG_LIMIT);

    // As the Search page lists them: no provider heading rows, the user's region and whole-word names first.
    for (const c of pick(rankChannels(data.live, q), (c) => c.name)) {
      const source = sourceById.get(c.ref.sourceId)!;
      items.push({
        id: `catalog.${itemKey(c.ref)}`,
        title: c.name,
        group: channels,
        channel: true,
        icon: c.isRadio ? Radio : Tv,
        image: c.logoUrl ? { src: c.logoUrl, sourceId: c.ref.sourceId } : undefined,
        keywords,
        // The channel's group tells two feeds of one name apart ("FOX HD" in Sports and in Backup).
        detailGroup: c.categoryName || undefined,
        detail: many ? [source.name] : undefined,
        run: play(c, source.kind),
      });
    }
    const titles = t('vod:group_titles');
    const vod = [...pick(data.movies, (m) => m.title), ...pick(data.series, (s) => s.title)];
    for (const v of vod) {
      const source = sourceById.get(v.ref.sourceId)!;
      const kind = t(CONTENT_KIND_KEYS[v.ref.contentType]);
      items.push({
        id: `catalog.${itemKey(v.ref)}`,
        title: v.title,
        group: titles,
        icon: CONTENT_ICONS[v.ref.contentType],
        image: { src: v.posterUrl, sourceId: v.ref.sourceId, poster: true },
        keywords,
        detail: [[kind, v.year].filter(Boolean).join(' · '), many ? source.name : ''].filter(Boolean),
        run: () => void navigate(detailHref(v.ref) ?? '/search'),
      });
    }
    return items;
  }, [q, debounced, catalog.data, catalog.isPlaceholderData, numbered.channels, sources.data, skip, strip, t, navigate]);
  return { items, pending };
}

/** Recent channels the palette opens with. */
const START_CHANNELS = 5;
/** Titles to resume the palette opens with. */
const START_RESUME = 3;

/**
 * What the palette shows before anything is typed: the last few channels, the titles to resume,
 * then a few suggested actions; the destinations come after them in the main list, since the bar
 * already has them in view.
 * The channels and titles read Home's own queries (same keys), and only while the palette is open.
 */
function useStartItems(query: string, open: boolean): PaletteItem[] {
  const { t } = useTranslation('shell');
  const sources = useVisibleSources();
  const recent = useRpcQuery('recent.list', RECENT_ARGS, { enabled: open });
  const resume = useRpcQuery('positions.continueWatching', homeContinueArgs(), { enabled: open });
  const strip = useDisplayPrefs().stripCountryPrefix;
  const empty = !query.trim();

  return useMemo(() => {
    if (!empty) return [];
    const sourceById = new Map((sources.data ?? []).map((s) => [s.id, s]));
    const many = sourceById.size > 1;
    // A series episode resumes with its series queue, so the next episode follows (playFromShell).
    const play = (args: PlayItemArgs, title: string) => () =>
      void playFromShell(args).catch((err: unknown) => toast({ variant: 'error', title: t('playFailed', { title }), description: errorDescription(err) }));
    const items: PaletteItem[] = [];
    const seen = new Set<string>();
    const channels = t('groupRecentChannels');
    for (const r of recent.data ?? []) {
      if (seen.size >= START_CHANNELS) break;
      const source = sourceById.get(r.ref.sourceId);
      const live = r.ref.contentType === 'live' || r.ref.contentType === 'radio';
      if (!source || !live || seen.has(itemKey(r.ref))) continue;
      seen.add(itemKey(r.ref));
      const title = r.snapshot.title;
      const isRadio = r.ref.contentType === 'radio';
      items.push({
        id: `recent.${itemKey(r.ref)}`,
        title,
        group: channels,
        channel: true,
        icon: isRadio ? Radio : Tv,
        image: r.snapshot.posterUrl ? { src: r.snapshot.posterUrl, sourceId: r.ref.sourceId } : undefined,
        detail: many ? [source.name] : undefined,
        run: play({ ref: r.ref, title, posterUrl: r.snapshot.posterUrl, isLive: true, isRadio, sourceKind: source.kind }, plainChannelName(title, strip)),
      });
    }
    const continuing = t('railContinueWatching');
    let resumed = 0;
    for (const p of resume.data ?? []) {
      if (resumed >= START_RESUME) break;
      const source = sourceById.get(p.ref.sourceId);
      if (!source || !p.snapshot) continue;
      resumed += 1;
      const title = snapshotTitle(p.ref, p.snapshot.title).title;
      items.push({
        id: `resume.${itemKey(p.ref)}|${p.episodeId ?? ''}`,
        title,
        group: continuing,
        icon: p.ref.contentType === 'series' ? Layers : Clapperboard,
        // The title's poster, as the channel rows above show their logos; its initials without one.
        image: { src: p.snapshot.posterUrl, sourceId: p.ref.sourceId, poster: true },
        detail: p.snapshot.subtitle ? [p.snapshot.subtitle] : undefined,
        run: play(
          { ref: p.ref, episodeId: p.episodeId, title, subtitle: p.snapshot.subtitle, posterUrl: p.snapshot.posterUrl, isLive: false, isRadio: false, sourceKind: source.kind },
          title,
        ),
      });
    }
    return items;
  }, [empty, sources.data, recent.data, resume.data, strip, t]);
}

/** Most guide programmes the palette lists for one query: distinct shows, after folding. */
const PROGRAMME_LIMIT = 5;
/**
 * Hits asked of each source: the Search page's own limit (`PROGRAMME_LIMIT` in useSearchResults.ts),
 * so "See all results" opens on answers already in the cache, and enough that five distinct shows
 * remain after a show on many channels at once folds into one row.
 */
const PROGRAMME_REQUEST_LIMIT = 200;

/**
 * Programme hits folded by title and start (one show on several channels at once), in first-hit
 * order, each with how many channels carry it. Exported for tests.
 */
export function foldProgrammeHits<H extends { program: { title: string; start: string } }>(hits: readonly H[], limit: number): { hit: H; channels: number }[] {
  const rows = new Map<string, { hit: H; channels: number }>();
  for (const hit of hits) {
    const key = `${hit.program.title.trim().toLowerCase()}\u0000${ms(hit.program.start)}`;
    const row = rows.get(key);
    if (row) row.channels += 1;
    else if (rows.size < limit) rows.set(key, { hit, channels: 1 });
  }
  return [...rows.values()];
}

/** "Today" or "Tomorrow" in the UI language (capitalized), else the short date ("Mon, Nov 16"). */
function airingDay(at: number, now: number, lang: string): string {
  const heading = dayHeading(at, now, lang);
  if (!heading.date) return formatDay(at, lang);
  return heading.label.charAt(0).toLocaleUpperCase(intlLocale(lang)) + heading.label.slice(1);
}

const NO_IDS: readonly string[] = [];
const CHANNELS: readonly ContentType[] = ['live', 'radio'];

/**
 * Guide programmes whose titles match the query (`epg.search` of each source, after a pause in
 * typing, only while the palette is open). One opens the guide at the programme. A show on many
 * channels at once ("Inside the NBA" at 9:00 on six) is one row that opens the guide at the
 * first, where the others share its time column: it names that channel, so the user sees where
 * Enter goes, and from 640 px up counts them all (a phone's row has no room left for the title).
 */
function useProgrammeItems(query: string, open: boolean): { items: PaletteItem[]; pending: boolean } {
  const { t, i18n } = useTranslation('shell');
  const navigate = useNavigate();
  const sources = useVisibleSources();
  const prefs = useDisplayPrefs();
  const debounced = useDebounced(query.trim(), 200);
  const ids = useMemo(() => (sources.data ?? []).map((s) => s.id), [sources.data]);
  const search = useProgrammeSearch(ids, debounced, { enabled: open, limit: PROGRAMME_REQUEST_LIMIT, offsetMinutes: prefs.epgOffsetMinutes });
  // What is on a channel that asks for the PIN is no answer, as on the Search page.
  const { locked, pending: locksPending } = useSearchLocks(open ? ids : NO_IDS, CHANNELS);
  const hits = useMemo(() => (locksPending ? [] : search.hits.filter((h) => !locked(h))), [search.hits, locked, locksPending]);
  const pending = open && (debounced !== query.trim() || search.pending || locksPending);

  const items = useMemo(() => {
    if (!query.trim()) return [];
    const group = t('groupProgrammes');
    const lang = i18n.language;
    const now = Date.now();
    return foldProgrammeHits(hits, PROGRAMME_LIMIT).map(({ hit, channels }): PaletteItem => {
      const at = ms(hit.program.start);
      const link = guideHitLink(hit);
      return {
        id: `programme.${itemKey(hit.ref)}@${at}`,
        title: hit.program.title,
        group,
        icon: CalendarRange,
        // "Today 7:00 AM" as the Search page's day headings say it, and the channel as the channel
        // rows draw it (the place tag after the name, quiet), not the provider's "US| ESPN HD".
        detail: [`${airingDay(at, now, lang)} ${formatClock(at, lang)}`],
        detailChannel: hit.channelName,
        wideDetail: channels > 1 ? t('countChannels', { count: channels }) : undefined,
        // The core matched the title with diacritics folded ("cafe" finds "Café"), which the
        // palette's own filter does not: the typed words count as its keywords.
        keywords: [debounced],
        run: () => void navigate(link.to, { state: link.state }),
      };
    });
  }, [query, hits, debounced, t, i18n.language, navigate]);
  return { items, pending };
}

/**
 * What a settings section holds, as search words: its i18n keyword list (`settingsGeneralKeywords`
 * and so on) in the UI language and in English, so "language", "theme" or "pin" find the section
 * whatever language the app is in (L3-app-8).
 */
function settingsKeywords(key: string, section: string, t: TFunction, en: TFunction): string[] {
  const words = new Set(['settings', section]);
  for (const list of [t(`${key}Keywords`), en(`${key}Keywords`)]) {
    for (const w of list.split(',')) if (w.trim()) words.add(w.trim());
  }
  return [...words];
}

/** Built-in navigation, source, and settings commands. Exported for tests. */
export function usePaletteItems(): PaletteItem[] {
  const { t, i18n } = useTranslation(['shell', 'parental', 'settings', 'player']);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const sources = useVisibleSources();
  const setHelpOpen = useShellStore((s) => s.setHelpOpen);
  const registered = useCommandList();
  const parental = useParentalStatus();
  // Only while a PIN is set and the session is unlocked: there is nothing to lock otherwise.
  const canLockParental = !!parental.data?.enabled && !!parental.data.unlocked;
  // Live, Movies and Shows go where the bar's do: the source on show, else the one last opened.
  const preferredSource = routeSourceId(pathname) ?? readLastSource();
  const streaming = useStreamingNav();

  return useMemo(() => {
    const go = (to: string) => () => navigate(to);
    const nav = t('groupNavigation');
    // The bar's places and the Library's, in their order, with the words people search them by.
    // Keyed by path, or by section for Live, Movies and Shows, whose path follows the source.
    const NAV_EXTRA: Record<string, Pick<PaletteItem, 'keywords' | 'shortcut'>> = {
      '/dashboard': { keywords: ['home'] },
      '/search': { shortcut: 'mod+f' },
      live: { keywords: ['channels', 'tv'] },
      '/epg': { keywords: ['epg', 'tv guide', 'schedule'] },
      movies: { keywords: ['films', 'vod'] },
      series: { keywords: ['series', 'shows', 'tv shows', 'episodes'] },
      '/sports': { keywords: ['sports', 'nfl', 'nba', 'mlb', 'college football', 'cfb', 'scores', 'games'] },
      '/multiview': { keywords: ['multiview', 'wall', 'split screen', 'mosaic'] },
      '/streaming': { keywords: ['streaming', 'services', ...streaming.services.map((s) => SERVICE_NAMES[s.id])] },
      '/my-list': { keywords: ['watchlist', 'watch later'] },
      '/lists': { keywords: ['custom lists', 'channel lists', 'playlists'] },
      // Ctrl+R is the app window's; a browser keeps it for reload (SH-ctrl-r-browser).
      '/recent': { keywords: ['history'], ...(isDesktop ? { shortcut: 'mod+r' } : {}) },
      '/my-videos': { keywords: ['offline'] },
      '/scheduled': { keywords: ['recordings', 'reminders'] },
      '/stats': { keywords: ['statistics', 'time watched', 'history'] },
    };
    const NAV_IDS: Record<string, string> = {
      '/dashboard': 'dashboard',
      '/search': 'search',
      '/epg': 'guide',
      '/sports': 'sports',
      '/multiview': 'multiview',
      '/streaming': 'streaming',
      '/favorites': 'favorites',
      '/my-list': 'myList',
      '/lists': 'lists',
      '/recent': 'recent',
      '/downloads': 'downloads',
      '/my-videos': 'myVideos',
      '/scheduled': 'scheduled',
      '/stats': 'stats',
    };
    const items: PaletteItem[] = [
      ...[...watchLinks(sources.data, preferredSource, streaming.visible), ...LIBRARY_LINKS].map((l): PaletteItem => ({
        id: `nav.${l.section ?? NAV_IDS[l.to] ?? l.to}`,
        title: t(l.labelKey),
        group: nav,
        icon: l.icon,
        run: go(l.to),
        ...NAV_EXTRA[l.section ?? l.to],
      })),
      { id: 'nav.sources', title: t('manageSources'), group: nav, icon: Server, run: go('/sources'), keywords: ['playlists'] },
      { id: 'nav.addSource', title: t('addSource'), group: nav, icon: Plus, run: go('/sources?add=1'), keywords: ['playlist', 'm3u', 'xtream', 'stalker', 'portal'] },
      { id: 'nav.settings', title: t('navSettings'), group: nav, icon: SettingsIcon, run: go('/settings'), keywords: ['preferences'] },
    ];

    // A tab per streaming service, by its brand name (never translated), while the row shows.
    if (streaming.visible) {
      const group = t('groupStreaming');
      for (const s of streaming.services) {
        const name = SERVICE_NAMES[s.id];
        items.push({ id: `streaming.${s.id}`, title: name, group, icon: MonitorPlay, run: go(servicePath(s.id)), keywords: ['streaming', t('navStreaming')] });
      }
    }

    const srcGroup = t('groupSources');
    for (const s of sources.data ?? []) {
      // An M3U source lists Radio only when it has stations.
      for (const l of railLinks(s, { hasRadio: (s.radioCount ?? 0) > 0 })) {
        items.push({
          id: `source.${s.id}.${l.id}`,
          title: t('sourceSection', { source: s.name, section: t(l.labelKey) }),
          group: srcGroup,
          icon: l.icon,
          run: go(l.to),
          keywords: [s.name, s.kind, l.id],
        });
      }
    }

    const set = t('groupSettings');
    items.push(
      { id: 'theme.dark', title: t('themeDark'), group: set, icon: Moon, run: () => void persistTheme('dark'), keywords: ['theme', 'night', 'dark mode', 'night mode'] },
      { id: 'theme.light', title: t('themeLight'), group: set, icon: Sun, run: () => void persistTheme('light'), keywords: ['theme', 'day', 'light mode'] },
      { id: 'theme.system', title: t('themeSystem'), group: set, icon: Monitor, run: () => void persistTheme('system'), keywords: ['theme', 'auto', 'system mode'] },
      { id: 'help.shortcuts', title: t('keyboardShortcuts'), group: set, icon: Keyboard, shortcut: '?', run: () => setHelpOpen(true), keywords: ['keys', 'help'] },
      // Run 3 C7: replay the first-run tour, or read every release's notes.
      { id: 'help.tour', title: t('takeTour'), group: set, icon: Route, run: openTour, keywords: ['tour', 'onboarding', 'introduction', 'help', 'guide'] },
      { id: 'help.whatsNew', title: t('whatsNew'), group: set, icon: Gift, run: openWhatsNew, keywords: ['release notes', 'changelog', 'updates', 'version'] },
    );
    if (canLockParental) {
      items.push({
        id: 'parental.lockNow',
        title: t('lockParentalNow'),
        group: set,
        icon: Lock,
        shortcut: 'mod+alt+l',
        keywords: ['parental', 'pin', 'lock', 'kids'],
        run: () =>
          void lockNow().then(
            () => toast({ variant: 'success', title: t('parental:lockedNowToast') }),
            (err: unknown) => toast({ variant: 'error', title: t('parental:saveFailed'), description: errorDescription(err) }),
          ),
      });
    }
    const en = i18n.getFixedT('en', 'shell');
    // A section by the name the Settings page's own nav gives it ("Guide", not "TV guide").
    const sectionName = (section: string) => t(`settings:section${section[0]!.toUpperCase()}${section.slice(1)}`);
    for (const section of SETTINGS_SECTIONS) {
      // External players run only in the desktop app; the browser's settings page has no such section.
      if (section === 'players' && !isDesktop) continue;
      const key = `settings${section[0]!.toUpperCase()}${section.slice(1)}`;
      // Under the Settings heading the section's name alone ("Playback"), so the word that tells
      // the rows apart leads; "Settings: Playback" still finds it ("settings play").
      const full = t('settingsSection', { section: sectionName(section) });
      items.push({
        id: `settings.${section}`,
        title: sectionName(section),
        group: set,
        icon: SettingsIcon,
        run: go(`/settings/${section}`),
        keywords: [full, ...settingsKeywords(key, section, t, en)],
      });
    }
    // Single settings by their own names ("Interface size" for "font size"), opening the group
    // that holds them; the row says which section that is.
    for (const target of SETTING_TARGETS) {
      if (target.section === 'players' && !isDesktop) continue;
      items.push({
        id: `setting.${target.id}`,
        title: t(target.label),
        group: set,
        icon: SettingsIcon,
        detail: [t('settingsSection', { section: sectionName(target.section) })],
        run: go(`/settings/${target.section}#${target.id}`),
        keywords: [en(target.label), ...target.keywords],
      });
    }

    for (const c of registered) {
      items.push({ id: `cmd.${c.id}`, title: c.title, group: c.group, icon: Terminal, shortcut: c.shortcut, keywords: c.keywords, run: () => c.run() });
    }
    return items;
  }, [t, navigate, sources.data, preferredSource, setHelpOpen, registered, canLockParental, streaming.visible, streaming.services]);
}

/** The empty palette's actions, ahead of the destinations: the theme flip, a new source, the keys. */
function useSuggestedItems(query: string): PaletteItem[] {
  const { t } = useTranslation('shell');
  const navigate = useNavigate();
  const setHelpOpen = useShellStore((s) => s.setHelpOpen);
  const { resolved, toggle } = useTheme();
  const empty = !query.trim();
  return useMemo(() => {
    if (!empty) return [];
    const group = t('groupSuggested');
    return [
      {
        id: 'suggest.theme',
        title: resolved === 'dark' ? t('switchToLight') : t('switchToDark'),
        group,
        icon: resolved === 'dark' ? Sun : Moon,
        shortcut: 'mod+shift+l',
        run: toggle,
      },
      { id: 'suggest.addSource', title: t('addSource'), group, icon: Plus, run: () => navigate('/sources?add=1') },
      { id: 'suggest.shortcuts', title: t('keyboardShortcuts'), group, icon: Keyboard, shortcut: '?', run: () => setHelpOpen(true) },
    ];
  }, [empty, resolved, toggle, t, navigate, setHelpOpen]);
}

/** Groups the empty palette shows; the rest (sources, settings) wait for a query. */
const EMPTY_GROUP_IDS = ['recent.', 'resume.', 'suggest.', 'nav.'];
/** Already a suggestion in the empty palette, so its Go to group leaves it out. */
const SUGGESTED_NAV = new Set(['nav.addSource']);

export function CommandPalette() {
  const { t } = useTranslation(['shell', 'vod']);
  const open = useShellStore((s) => s.paletteOpen);
  const setOpen = useShellStore((s) => s.setPaletteOpen);
  const items = usePaletteItems();
  const prefs = useDisplayPrefs();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const start = useStartItems(query, open);
  const suggested = useSuggestedItems(query);
  const content = useContentItems(query, open);
  // A favourite or recent item the library also finds is listed once, in the group above.
  const contentKeys = useMemo(() => new Set(content.map((it) => it.id.slice('content.'.length))), [content]);
  const { items: catalog, pending: catalogPending } = useCatalogItems(query, open, contentKeys);
  const { items: programmes, pending: programmesPending } = useProgrammeItems(query, open);
  // The library or the guide is still answering: an empty list is not "nothing" yet.
  const searching = catalogPending || programmesPending;
  // The row Enter runs (cmdk's value); see the reset below.
  const [selected, setSelected] = useState('');
  // Every way of closing (Esc, the scrim, Ctrl+K again, Back) leaves the next open empty: the
  // query resets as the palette opens, during render, so no frame shows the old filter.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open && query !== '') setQuery('');
    if (open) setSelected('');
  }

  // Keys typed between Ctrl+K and the field taking focus (the dialog focused it in its own layout
  // effect, which runs before this one) are the query's start (paletteKeys.ts).
  useLayoutEffect(() => {
    if (!open) return;
    const typed = takePaletteKeys();
    if (typed) setQuery(typed);
  }, [open]);

  // Favourites and recent items lead: a tie with a command goes to the content. With nothing
  // typed, the recent channels, the titles to resume and the suggestions lead, then the
  // destinations; sources and settings come with a query.
  const groups = useMemo(() => {
    const empty = !query.trim();
    const all = empty ? [...start, ...suggested, ...items.filter((it) => EMPTY_GROUP_IDS.some((p) => it.id.startsWith(p)) && !SUGGESTED_NAV.has(it.id))] : [...content, ...catalog, ...programmes, ...items];
    const map = new Map<string, PaletteItem[]>();
    for (const it of all) {
      const list = map.get(it.group) ?? [];
      list.push(it);
      map.set(it.group, list);
    }
    return [...map.entries()];
  }, [query, start, suggested, content, catalog, programmes, items]);

  // cmdk 1.1 sorts items inside a group but never moves the groups themselves (it looks a
  // group up by its value while tracking it by an internal id), so "Go to" always led. Order
  // the groups here by their best match while a query is typed; ties keep the default order.
  const ranked = useMemo(() => {
    const q = query.trim();
    if (!q) return groups;
    const best = (list: PaletteItem[]) => Math.max(0, ...list.map((it) => paletteFilter(it.title, q, it.keywords)));
    const scored = groups.map((g) => [g, best(g[1])] as const);
    // The user's own favourites and recent items stay above the library's channels and titles:
    // "NBA 05" from League Pass starts with "nba" and outscores the "US| NBA TV FHD" they watch,
    // which then sat eighth and lost Enter. A library group scores at most what the content
    // group does, and on a tie the content (listed first, the sort is stable) leads.
    // Guide programmes come after both (w-realdata-06): "sky sports" with SKY SPORTS ACTION HD
    // among the recent channels selected a "Sky Sports News" airing. They score at most what the
    // best channel or title group does, and the sort leaves them after it on a tie.
    const own = scored.find(([g]) => g[1][0]?.id.startsWith('content.'))?.[1];
    const capped = scored.map(([g, score]) => [g, own !== undefined && g[1][0]?.id.startsWith('catalog.') ? Math.min(score, own) : score] as const);
    const library = Math.max(0, ...capped.filter(([g]) => /^(content|catalog)\./.test(g[1][0]?.id ?? '')).map(([, score]) => score));
    return capped
      .map(([g, score]) => [g, library > 0 && g[1][0]?.id.startsWith('programme.') ? Math.min(score, library) : score] as const)
      .sort((a, b) => b[1] - a[1])
      .map(([g]) => g);
  }, [groups, query]);

  // A new query re-ranks the list and cmdk selects its first item; bring the top back into
  // view so Enter never runs an item scrolled out of sight. cmdk re-sorts the DOM in its own
  // effect afterwards and scroll anchoring then nudges the list (about one group heading),
  // so the reset is repeated a frame later, before checking the selected item.
  // The library and the guide answer after a pause and can rank above the rows already shown.
  // cmdk keeps its selection on the row it had, so that row slid down and Enter no longer ran
  // the top match: until the user picks a row (the arrows, the pointer), each new answer puts
  // the selection back on the first row, as a new query does. A row picked with the arrows stays
  // picked and is brought back into view, since those answers push it down the list.
  const listRef = useRef<HTMLDivElement>(null);
  const steered = useRef<'keys' | 'pointer' | null>(null);
  const lastQuery = useRef(query);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (lastQuery.current !== query) {
      lastQuery.current = query;
      steered.current = null;
    }
    if (!list || steered.current === 'pointer') return;
    if (!steered.current) list.scrollTop = 0;
    const raf = requestAnimationFrame(() => {
      if (steered.current === 'pointer') return;
      if (!steered.current) {
        list.scrollTop = 0;
        const first = list.querySelector<HTMLElement>('[cmdk-item]')?.getAttribute('data-value');
        if (first != null) setSelected(first);
      }
      list.querySelector<HTMLElement>('[cmdk-item][data-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(raf);
  }, [query, ranked]);

  // The list fades out at its bottom edge while more of it is below, so the row the edge cuts
  // reads as continuing, not as a layout fault (the shortcut reference fades the same way).
  const [moreBelow, setMoreBelow] = useState(false);
  useEffect(() => {
    const list = listRef.current;
    if (!open || !list) return;
    const update = () => setMoreBelow(list.scrollHeight - list.clientHeight - list.scrollTop > 1);
    update();
    list.addEventListener('scroll', update, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    ro?.observe(list);
    if (list.firstElementChild) ro?.observe(list.firstElementChild);
    return () => {
      list.removeEventListener('scroll', update);
      ro?.disconnect();
    };
  }, [open, ranked]);

  const close = () => {
    setOpen(false);
    setQuery('');
  };
  const run = (fn: () => void) => {
    close();
    // Let the dialog unmount (and restore focus) before the command moves focus elsewhere.
    setTimeout(fn, 0);
  };

  const row = 'flex h-12 cursor-pointer items-center gap-3 rounded-lg px-3.5 text-ui text-fg max-sm:h-14';
  const iconTile = 'grid size-8 shrink-0 place-items-center overflow-hidden rounded-sm text-fg-muted';
  const titleText = 'min-w-0 flex-1 truncate text-match-parent max-sm:flex-none';
  // Beside the title; under it on a phone, where a line has room for one of the two.
  const details = 'flex shrink-0 gap-3 max-sm:min-w-0 max-sm:shrink max-sm:gap-2';
  const detailText = 'max-w-44 shrink-0 truncate text-body-sm text-fg-subtle max-sm:min-w-0 max-sm:shrink max-sm:text-caption';

  return (
    <Dialog
      open={open}
      onClose={close}
      title={t('commandPalette')}
      hideTitle
      hideClose
      size="lg"
      className="overflow-hidden"
      bodyClassName="p-0"
      testId="command-palette"
    >
      {/*
        vimBindings off: cmdk's Ctrl+K (move up) would claim the key, and the
        shell's mod+k must reach the registry to toggle the palette closed.
      */}
      <Cmdk
        label={t('commandPalette')}
        loop
        vimBindings={false}
        filter={paletteFilter}
        value={selected}
        onValueChange={setSelected}
        onKeyDown={(e) => {
          if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'].includes(e.key)) steered.current = 'keys';
        }}
        className="flex flex-col"
      >
        <div className="flex items-center gap-4 border-b border-divider px-6">
          <Search aria-hidden size={22} className="shrink-0 text-fg-muted" />
          <Cmdk.Input
            data-autofocus=""
            value={query}
            onValueChange={setQuery}
            placeholder={t('palettePlaceholder')}
            className="h-17 min-w-0 flex-1 bg-transparent text-title-sm font-normal text-fg outline-none placeholder:text-fg-subtle focus-visible:shadow-none focus-visible:outline-none"
          />
          <Kbd combo="escape" className="pointer-coarse:hidden" />
        </div>
        <Cmdk.List
          ref={listRef}
          onPointerMove={() => {
            steered.current = 'pointer';
          }}
          data-fade-bottom={moreBelow || undefined}
          style={fadeMask(false, moreBelow)}
          // Tall enough on a 900 px window for the first suggested action to show whole.
          className="max-h-[min(62vh,36rem)] overflow-y-auto overscroll-contain p-2.5"
        >
          {/*
            Only shows with a query, and then "Search for …" is always right under it: one quiet
            line on the group headings' inset, not a 7rem block that pushed the one row left to
            press halfway down the list.
          */}
          <Cmdk.Empty data-testid="palette-empty" className="flex items-center gap-2 px-3.5 pt-3 pb-1 text-ui text-fg-muted">
            {searching ? (
              <>
                <LoaderCircle aria-hidden size={16} className="shrink-0 motion-safe:animate-spin" />
                {t('vod:searching')}
              </>
            ) : (
              t('paletteEmpty')
            )}
          </Cmdk.Empty>
          {ranked.map(([group, list]) => (
            <Cmdk.Group key={group} heading={group}>
              {list.map((it) => {
                const Icon = it.icon;
                return (
                  <Cmdk.Item key={it.id} value={`${it.title}${VALUE_SEP}${it.id}`} keywords={it.keywords} onSelect={() => run(it.run)} className={row}>
                    {it.channel ? (
                      <span aria-hidden className="flex size-8 shrink-0">
                        <ChannelLogo src={it.image?.src} name={it.title} size={32} sourceId={it.image?.sourceId} />
                      </span>
                    ) : (
                      <span aria-hidden className={iconTile}>
                        {it.image?.poster ? (
                          <Poster src={it.image.src} sourceId={it.image.sourceId} width={32} alt="" label={it.title} aspect="square" className="size-full after:hidden" rounded="sm" />
                        ) : it.image ? (
                          <Poster src={it.image.src} sourceId={it.image.sourceId} width={32} alt="" label={it.title} aspect="square" fit="contain" kind="live" className="bg-transparent after:hidden [&_img]:p-0.5" rounded="sm" />
                        ) : (
                          Icon && <Icon size={20} />
                        )}
                      </span>
                    )}
                    <span className="flex min-w-0 flex-1 items-center gap-3 max-sm:flex-col max-sm:items-stretch max-sm:gap-0">
                      {it.channel ? (
                        <ChannelName name={it.title} strip={prefs.stripCountryPrefix} title={it.title} className={titleText} />
                      ) : (
                        <span dir="auto" title={it.title} className={titleText}>
                          {it.title}
                        </span>
                      )}
                      {/* Capped, so a long channel group or source name never squeezes the title. */}
                      {(it.detailGroup || it.detail?.length || it.detailChannel || it.wideDetail) && (
                        <span className={details}>
                          {it.detailGroup && <ChannelName name={it.detailGroup} title={it.detailGroup} className={detailText} />}
                          {it.detail?.map((d, i) => (
                            <span key={i} dir="auto" title={d} className={detailText}>
                              {d}
                            </span>
                          ))}
                          {it.detailChannel && (
                            <ChannelName name={it.detailChannel} strip={prefs.stripCountryPrefix} title={it.detailChannel} className={detailText} />
                          )}
                          {it.wideDetail && (
                            <span dir="auto" title={it.wideDetail} className={cn(detailText, 'max-sm:hidden')}>
                              {it.wideDetail}
                            </span>
                          )}
                        </span>
                      )}
                    </span>
                    {it.shortcut && <Kbd combo={it.shortcut} className="pointer-coarse:hidden" />}
                  </Cmdk.Item>
                );
              })}
            </Cmdk.Group>
          ))}
          {query.trim().length > 0 && (
            <Cmdk.Group heading={t('groupSearch')} forceMount>
              <Cmdk.Item
                value={`search-everywhere ${query}`}
                forceMount
                onSelect={() => run(() => navigate(`/search?q=${encodeURIComponent(query.trim())}`))}
                className={row}
              >
                <span aria-hidden className={iconTile}>
                  <Search size={20} />
                </span>
                {/* No Enter glyph: Enter runs the highlighted row, which the footer says. */}
                <span className="min-w-0 flex-1 truncate">{t('searchFor', { query: query.trim() })}</span>
              </Cmdk.Item>
            </Cmdk.Group>
          )}
        </Cmdk.List>
        <div className="flex items-center gap-5 border-t border-divider px-6 py-3 text-caption text-fg-muted pointer-coarse:hidden">
          <span className="flex items-center gap-1.5">
            <Kbd combo="arrowup" />
            <Kbd combo="arrowdown" />
            {t('paletteHintMove')}
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd combo="enter" />
            {t('paletteHintRun')}
          </span>
          <span className="ms-auto flex items-center gap-1.5">
            <Kbd combo="escape" />
            {t('paletteHintClose')}
          </span>
        </div>
      </Cmdk>
    </Dialog>
  );
}
