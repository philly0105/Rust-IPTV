/**
 * Home, Series and Movies of a tab: a banner over rows. Home's order is Continue watching, My List,
 * the rows `services.rows` gives (the top rated row drawn as the top ten beside numerals when the
 * look asks for it), Disney+'s brand tiles and the Live row; a look's `layout.rowOrder` may move
 * any of them, and Continue watching and My List stay first unless it names them. Series and
 * Movies are the same shape for one kind, with a smaller banner and no Live row.
 *
 * The page owns its scroller and comes back to the same place, and the same card, on Back.
 */

import { Languages, SearchX, TriangleAlert } from 'lucide-react';
import { lazy, Suspense, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useNavigationType } from 'react-router';

import type { ServiceKind } from '@/api/types';
import { SERVICE_NAMES } from '@/api/types';
import { rememberSpot, useScrollMemory, type ScrollSpot } from '@/features/vod/hooks/useScrollMemory';

import { useServiceRows } from '../hooks/queries';
import { EmptyPanel, ErrorPanel, useServiceTheme } from '../kit';
import { RowSkeleton } from '../kit/content';
import { servicePath, streamingExitTarget } from '../nav';
import { Banner } from './Banner';
import { BrandSection, ContinueSection, LiveSection, MyListSection, orderSections, ServiceTitleRow, type RowContext, type Section } from './rows';
import { isBrandFacet, langToRemember, setServiceLang, TabMarksProvider, useCardCallbacks, useLanguageNamer, useRowLabels, useServiceId, useTabHeader, useTabLanguage } from './shared';

const GroupsSheet = lazy(async () => ({ default: (await import('./GroupsSheet')).GroupsSheet }));

/** Rows that load at once, without waiting to near the view. */
const EAGER_ROWS = 2;

export function ServiceLanding({ kind }: { kind?: ServiceKind }) {
  const { t } = useTranslation('streaming');
  const service = useServiceId();
  const look = useServiceTheme();
  const navigate = useNavigate();
  const navType = useNavigationType();
  const name = SERVICE_NAMES[service];
  const tab = useTabLanguage(service);
  const langName = useLanguageNamer();
  const page = kind === 'series' ? t('sectionSeries') : kind === 'movie' ? t('sectionMovies') : undefined;
  useTabHeader(service, page);

  const rows = useServiceRows(service, { kind, lang: tab.lang });
  // Nothing in the tab's language: asked once under every language, to tell "nothing in French"
  // (offer all languages) from a tab whose groups are gone (offer the way out). Offering the
  // language switch for a gone tab would only store 'all' as the tab's language by the way.
  const narrowed = tab.effective !== 'all';
  const everyLang = useServiceRows(service, { kind, lang: 'all' }, { enabled: narrowed && rows.data?.length === 0 });
  const emptyInLang = narrowed && (everyLang.isError || (everyLang.data?.length ?? 0) > 0);
  const labels = useRowLabels();
  const cards = useCardCallbacks(service);
  const { pathname, search } = useLocation();
  const key = pathname + search;
  const onOpen = useCallback((rowId: string, index: number) => rememberSpot(key, { section: rowId, index }), [key]);
  const ctx = useMemo<RowContext>(() => ({ service, kind, lang: tab.lang, labels, cards, onOpen }), [service, kind, tab.lang, labels, cards, onOpen]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const [slides, setSlides] = useState<number | null>(null);
  const [groupsOpen, setGroupsOpen] = useState(false);
  useScrollMemory({
    key,
    getScroller: () => scrollRef.current,
    ready: rows.data !== undefined && slides !== null,
    restore: navType === 'POP',
    onRestored: (spot, scroller) => focusCard(scroller, spot),
  });

  const exit = useCallback(() => navigate(streamingExitTarget()), [navigate]);
  const heading = page ? t('pageTitle', { page, service: name }) : t('homeHeading', { service: name });

  const sections = useMemo<Section[]>(() => {
    if (!rows.data) return [];
    const brandRows = service === 'disney-plus' ? rows.data.filter((r) => isBrandFacet(r.facet)) : [];
    const plain = rows.data.filter((r) => !brandRows.includes(r));
    const out: Section[] = [
      { id: 'continue', node: <ContinueSection ctx={ctx} /> },
      { id: 'my-list', node: <MyListSection ctx={ctx} /> },
      ...plain.map((r, i) => ({
        id: r.id,
        node: <ServiceTitleRow row={r} ctx={ctx} numbered={r.id === 'top' && look.layout.topRow === 'numbered'} eager={i < EAGER_ROWS} />,
      })),
    ];
    if (brandRows.length > 0) out.push({ id: 'brands', node: <BrandSection rows={brandRows} ctx={ctx} /> });
    if (!kind) out.push({ id: 'live', node: <LiveSection ctx={ctx} /> });
    return orderSections(out, look.layout.rowOrder);
  }, [rows.data, service, ctx, look.layout.topRow, look.layout.rowOrder, kind]);

  let body;
  if (rows.isError && !rows.data) {
    body = (
      <ErrorPanel
        icon={<TriangleAlert aria-hidden size={28} />}
        title={t('rowsFailedTitle', { service: name })}
        description={t('rowsFailedText')}
        retry={{ label: t('retry'), onClick: () => void rows.refetch(), busy: rows.isFetching }}
        action={{ label: t('exitTab', { service: name }), onClick: exit }}
      />
    );
  } else if (!rows.data || (rows.data.length === 0 && narrowed && everyLang.isPending)) {
    body = (
      <div aria-hidden data-svc-page="rows-loading">
        <RowSkeleton />
        <RowSkeleton />
      </div>
    );
  } else if (rows.data.length === 0) {
    if (emptyInLang) {
      const language = langName(tab.effective);
      body = (
        <EmptyPanel
          icon={<Languages aria-hidden size={28} />}
          title={t('emptyLangTitle', { language, service: name })}
          description={t('emptyLangText', { language, service: name })}
          action={{ label: t('emptyLangAction'), onClick: () => setServiceLang(service, langToRemember('all', tab.englishOnly)) }}
        />
      );
    } else if (kind) {
      body = (
        <EmptyPanel
          icon={<SearchX aria-hidden size={28} />}
          title={kind === 'series' ? t('emptySeriesTitle', { service: name }) : t('emptyMoviesTitle', { service: name })}
          description={kind === 'series' ? t('emptySeriesText') : t('emptyMoviesText')}
          action={{ label: t('emptyKindAction', { service: name }), onClick: () => navigate(servicePath(service)) }}
        />
      );
    } else {
      body = (
        <EmptyPanel
          icon={<SearchX aria-hidden size={28} />}
          title={t('goneTitle', { service: name })}
          description={t('goneText')}
          action={{ label: t('exitTab', { service: name }), onClick: exit }}
          secondaryAction={{ label: t('goneGroups'), onClick: () => setGroupsOpen(true) }}
        />
      );
    }
  } else {
    body = sections.map((s) => (
      <div key={s.id} data-svc-page="section" data-section={s.id}>
        {s.node}
      </div>
    ));
  }

  const showBanner = !(rows.data && rows.data.length === 0) && !(rows.isError && !rows.data);
  return (
    <div ref={scrollRef} data-own-scroll-memory="" data-svc-page="landing" data-kind={kind ?? 'all'} className="absolute inset-0 overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]">
      <h1 className="sr-only">{heading}</h1>
      <TabMarksProvider>
        {showBanner && <Banner service={service} kind={kind} lang={tab.lang} compact={!!kind} onSlides={setSlides} />}
        <div data-svc-page="rows" className="flex flex-col pb-12" style={!showBanner || slides === 0 ? { paddingTop: 'var(--svc-top-bar-offset)' } : undefined}>
          {body}
        </div>
      </TabMarksProvider>
      {groupsOpen && (
        <Suspense fallback={null}>
          <GroupsSheet service={service} open={groupsOpen} onClose={() => setGroupsOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}

/** Back on a landing: the card that was opened takes focus again, once its row has drawn it. */
function focusCard(scroller: HTMLElement, spot: ScrollSpot): void {
  if (!spot.section || spot.index === undefined) return;
  const selector = `[data-section="${spot.section}"] [data-grid-index="${spot.index}"]`;
  let tries = 0;
  const attempt = () => {
    const el = scroller.querySelector<HTMLElement>(selector);
    if (el) {
      el.focus({ preventScroll: true });
      return;
    }
    if (++tries < 20) requestAnimationFrame(attempt);
  };
  attempt();
}
