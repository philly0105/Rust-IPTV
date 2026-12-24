/**
 * What every page inside a Streaming tab shares: the service from the route, the tab's language
 * (remembered per service and fed into every query), the shell header with the tab's actions,
 * the card words, turning `services.titles` answers into card views with their marks, and the
 * callbacks rows and grids take (kept stable so cards do not re-render).
 */

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import type { ServiceFacet, ServiceId, ServiceRow, ServiceTitle, Settings } from '@/api/types';
import { itemKey, isServiceId, SERVICE_NAMES } from '@/api/types';
import { useMyListKeys } from '@/features/mylist/hooks/useMyList';
import type { PrefetchTarget } from '@/features/vod/hooks/prefetch';
import { resumeKey, useResumeLookup, useSourceMap } from '@/features/vod/hooks/queries';
import { useSearchLocks } from '@/features/vod/hooks/useSearchLocks';
import { useWatchedKeys } from '@/features/vod/hooks/useWatched';
import type { MyListTarget } from '@/features/vod/hooks/useMyListKey';
import { languageName, type LanguageGroup } from '@/features/vod/lib/language';
import { useShellHeader } from '@/shell';
import type { HeaderBack } from '@/shell/store';
import { useSettingsValue } from '@/shell/useSettings';

import { BRAND_FACETS } from '@/api/types';
import { titleView, viewMyListTarget, type TitleView } from '../kit/content';
import type { TitleRowLabels } from '../kit/content';
import { isServiceLangKey, readServiceLang, rememberServiceLang, serviceTitlePath } from '../nav';
import { TabActions } from './TabActions';

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------

/** The tab's service. The frame renders pages only for one of the twelve, so a fallback never shows. */
export function useServiceId(): ServiceId {
  const { serviceId } = useParams();
  return isServiceId(serviceId) ? serviceId : 'netflix';
}

// ---------------------------------------------------------------------------
// Language of a tab
// ---------------------------------------------------------------------------

const langListeners = new Set<() => void>();

/**
 * Another window of the app picked a language (or the storage was cleared): every page of every
 * tab here reads it again, so two windows on one device never show a tab in two languages.
 */
function onStorage(e: StorageEvent): void {
  if (e.key !== null && !isServiceLangKey(e.key)) return;
  for (const l of langListeners) l();
}

function subscribeLang(listener: () => void): () => void {
  if (langListeners.size === 0 && typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  langListeners.add(listener);
  return () => {
    langListeners.delete(listener);
    if (langListeners.size === 0 && typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

/** Remembers a tab's language and tells every page of the tab at once. */
export function setServiceLang(service: ServiceId, lang: string | undefined): void {
  rememberServiceLang(service, lang);
  for (const l of langListeners) l();
}

const selectEnglishOnly = (s: Settings) => s.englishOnly;

export interface TabLanguage {
  /** What the queries get: the remembered choice, or undefined to follow the English-only setting. */
  lang: string | undefined;
  /** What the tab shows: 'en', 'all' or a group's language. */
  effective: string;
  englishOnly: boolean;
}

export function useTabLanguage(service: ServiceId): TabLanguage {
  const stored = useSyncExternalStore(subscribeLang, () => readServiceLang(service));
  const englishOnly = useSettingsValue(selectEnglishOnly).data ?? false;
  return { lang: stored, effective: stored ?? (englishOnly ? 'en' : 'all'), englishOnly };
}

/** The value to remember for a choice: none when it is what the setting gives anyway. */
export function langToRemember(choice: string, englishOnly: boolean): string | undefined {
  return choice === (englishOnly ? 'en' : 'all') ? undefined : choice;
}

const LANGUAGE_GROUPS: ReadonlySet<string> = new Set<LanguageGroup>(['multisub', 'scandinavian', 'african', 'indian', 'southIndian', 'exYu']);

function isLanguageGroup(value: string): value is LanguageGroup {
  return LANGUAGE_GROUPS.has(value);
}

/** Names a tab language in the UI's language: English, All languages, French, Multi-sub. */
export function useLanguageNamer(): (lang: string) => string {
  const { t, i18n } = useTranslation(['streaming', 'vod']);
  return useCallback(
    (lang: string) => {
      if (lang === 'all') return t('streaming:languageAll');
      if (lang === 'en') return t('streaming:languageEnglish');
      const item = isLanguageGroup(lang) ? { code: lang, group: lang } : { code: lang.toUpperCase(), tag: lang };
      try {
        return languageName(item, i18n.language, (g) => t(`vod:languageGroup_${g}`));
      } catch {
        // A tag the browser cannot name (Intl.DisplayNames throws on a malformed one) reads as its code.
        return item.code;
      }
    },
    [t, i18n.language],
  );
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

/**
 * The shell header of a page in the tab: the top bar shows `title` (and Back when given), the
 * window reads "<page> · <service>" (Home is the service alone), and the tab's language menu and
 * groups button sit at the bar's end.
 */
export function useTabHeader(service: ServiceId, page: string | undefined, back?: HeaderBack, actions = true): void {
  const { t } = useTranslation('streaming');
  const name = SERVICE_NAMES[service];
  const title = page ?? name;
  const documentTitle = page ? t('pageTitle', { page, service: name }) : name;
  useShellHeader(
    {
      title,
      documentTitle,
      ...(back ? { back } : {}),
      ...(actions ? { actions: <TabActions service={service} /> } : {}),
    },
    [title, documentTitle, back?.onClick, actions, service],
  );
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** The card and row words, one object per language. */
export function useRowLabels(): TitleRowLabels {
  const { t } = useTranslation('streaming');
  return useMemo(
    () => ({
      previous: t('rowPrevious'),
      next: t('rowNext'),
      watched: t('cardWatched'),
      onMyList: t('cardOnMyList'),
      locked: t('cardLocked'),
      progress: (f: number) => t('cardProgress', { percent: Math.round(f * 100) }),
      ratingLabel: (v: number) => t('cardRating', { rating: v.toFixed(1) }),
    }),
    [t],
  );
}

const BRAND_NAMES: Readonly<Record<(typeof BRAND_FACETS)[number], string>> = {
  marvel: 'Marvel',
  'star-wars': 'Star Wars',
  pixar: 'Pixar',
  'nat-geo': 'National Geographic',
};

export function isBrandFacet(facet: ServiceFacet | undefined): facet is (typeof BRAND_FACETS)[number] {
  return facet !== undefined && (BRAND_FACETS as readonly string[]).includes(facet);
}

export function brandName(facet: (typeof BRAND_FACETS)[number]): string {
  return BRAND_NAMES[facet];
}

/** A row's heading: New on Netflix, Top rated, Kids and family, Marvel, From 2025. */
export function useRowTitle(service: ServiceId): (row: Pick<ServiceRow, 'id' | 'facet' | 'year'>) => string {
  const { t } = useTranslation('streaming');
  const name = SERVICE_NAMES[service];
  return useCallback(
    (row) => {
      if (row.id === 'new') return t('rowNew', { service: name });
      if (row.id === 'top') return t('rowTop');
      if (row.id === 'new-series') return t('rowNewSeries');
      if (row.id === 'new-movies') return t('rowNewMovies');
      if (row.facet) return isBrandFacet(row.facet) ? brandName(row.facet) : t(`facet_${row.facet}`);
      if (row.year !== undefined) return t('rowYear', { year: row.year });
      return row.id;
    },
    [t, name],
  );
}

// ---------------------------------------------------------------------------
// Card views
// ---------------------------------------------------------------------------

/** Group of each title seen, for the parental gate when one plays from a banner or a preview. */
const categoryOf = new Map<string, string>();
const CATEGORY_MEMORY = 20_000;

export function categoryIdOf(view: Pick<TitleView, 'key'>): string | undefined {
  return categoryOf.get(view.key);
}

function noteCategory(entry: ServiceTitle): void {
  if (categoryOf.size > CATEGORY_MEMORY) categoryOf.clear();
  categoryOf.set(itemKey(entry.item.ref), entry.item.categoryId);
}

export interface TabMarks {
  myList: ReadonlySet<string>;
  resume: ReadonlyMap<string, number>;
  locked(item: { ref: ServiceTitle['item']['ref']; categoryId?: string }): boolean;
  badges(facets: readonly ServiceFacet[]): string[] | undefined;
}

const MarksContext = /* @__PURE__ */ createContext<TabMarks | null>(null);

/**
 * The lookups every card of a tab shares: My List, resume points and, in Ask mode, the locks of
 * every source the tab draws from. One subscription each for the whole page.
 */
export function TabMarksProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation('streaming');
  const myList = useMyListKeys();
  const resume = useResumeLookup();
  const sources = useSourceMap();
  const sourceIds = useMemo(() => [...sources.keys()], [sources]);
  const { locked } = useSearchLocks(sourceIds);
  const badges = useCallback(
    (facets: readonly ServiceFacet[]) => {
      if (facets.includes('dolby-vision')) return [t('badgeDolbyVision')];
      if (facets.includes('uhd')) return [t('badgeUhd')];
      return undefined;
    },
    [t],
  );
  const value = useMemo<TabMarks>(() => ({ myList, resume, locked, badges }), [myList, resume, locked, badges]);
  return <MarksContext.Provider value={value}>{children}</MarksContext.Provider>;
}

const NO_MARKS: TabMarks = { myList: new Set(), resume: new Map(), locked: () => false, badges: () => undefined };

export function useTabMarks(): TabMarks {
  return useContext(MarksContext) ?? NO_MARKS;
}

const NO_TITLES: readonly ServiceTitle[] = [];

/** One answer's titles as card views, with watched, My List, progress, lock and quality marks. */
export function useTitleViews(items: readonly ServiceTitle[] | undefined): TitleView[] | undefined {
  const marks = useTabMarks();
  const watched = useWatchedKeys(useMemo(() => (items ?? NO_TITLES).map((e) => e.item), [items]));
  return useMemo(() => {
    if (!items) return undefined;
    return items.map((entry) => {
      noteCategory(entry);
      const ref = entry.item.ref;
      const key = itemKey(ref);
      const progress = marks.resume.get(resumeKey(ref));
      const badges = marks.badges(entry.facets);
      return titleView(entry, {
        watched: watched.has(key),
        onMyList: marks.myList.has(key),
        locked: marks.locked({ ref, categoryId: entry.item.categoryId }),
        ...(progress !== undefined ? { progress } : {}),
        ...(badges ? { badges } : {}),
      });
    });
  }, [items, marks, watched]);
}

// ---------------------------------------------------------------------------
// Stable callbacks for rows and grids
// ---------------------------------------------------------------------------

export interface CardCallbacks {
  hrefFor(view: TitleView): string | undefined;
  prefetch(view: TitleView): PrefetchTarget | null;
  myList(view: TitleView): MyListTarget | undefined;
}

export function useCardCallbacks(service: ServiceId): CardCallbacks {
  const sources = useSourceMap();
  const hrefFor = useCallback((view: TitleView) => serviceTitlePath(service, view.ref), [service]);
  const prefetch = useCallback(
    (view: TitleView): PrefetchTarget | null => {
      const source = sources.get(view.ref.sourceId);
      if (!source) return null;
      return {
        ref: view.ref,
        sourceKind: source.kind,
        ...(view.posterUrl ? { posterUrl: view.posterUrl } : {}),
        ...(view.backdropUrl ? { backdropUrl: view.backdropUrl } : {}),
      };
    },
    [sources],
  );
  const myList = useCallback((view: TitleView) => (view.ref.contentType === 'movie' || view.ref.contentType === 'series' ? viewMyListTarget(view) : undefined), []);
  return useMemo(() => ({ hrefFor, prefetch, myList }), [hrefFor, prefetch, myList]);
}
