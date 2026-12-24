import { ArrowDownWideNarrow, Ellipsis, Eye, EyeOff, LayoutList, ListChecks, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import { SERVICE_NAMES, type Category, type ServiceId, type SourceKind } from '@/api/types';
import { useUpdateSettings } from '@/features/settings/lib/useUpdateSettings';
import { intlLocale } from '@/lib/intl';
import { KEEP_SCROLL } from '@/shell/scrollMemory';
import { Tools } from '@/shell/Tools';
import { Kbd, Menu, Tooltip, buttonClass, cn, errorDescription, useToast } from '@/ui';

import type { Categories } from '../../hooks/useCategories';
import type { SourceServices } from '../../hooks/useSourceServices';
import type { VodLocks } from '../../hooks/useVodLocks';
import type { YearFilter } from '../../hooks/useYearFilter';
import { FROM_LANDING, keptPicks, ratingSteps, serviceHref, sortPickOf, sortPicks, withRating, withSort } from '../../lib/browse';
import { ALL_CATEGORIES, readGridParams, type VodKind } from '../../lib/paging';
import { yearRangeKey } from '../../lib/years';
import { CategoryPickerDialog } from '../CategoryPickerDialog';
import { HiddenCategoriesDialog } from '../HiddenCategoriesDialog';
import { CategoryChips } from './CategoryChips';
import { LanguagePick } from './LanguagePick';
import { Pick } from './Pick';
import { YearPick } from './YearPick';

export interface BrowseToolsProps {
  kind: VodKind;
  sourceId: string;
  sourceKind: SourceKind | undefined;
  categories: Categories;
  /** The categories with a chip, where they are not all of the picked language's (a service's own). */
  chips?: readonly Category[] | undefined;
  locks: VodLocks;
  services: SourceServices;
  /** The category on show; undefined on Movies or Series itself. */
  current?: string | undefined;
  /** The service the page is narrowed to. */
  service?: ServiceId | undefined;
  /** The picks of the grid on show, from its address. */
  params: URLSearchParams;
  /** Another order, other years, another rating: the grid's new address, or on Movies and Series the grid to open. */
  onParams(next: URLSearchParams): void;
  years: YearFilter;
  minRating: number;
  /** The lowest rating from Settings. */
  minRatingSetting: number;
  hideWatched: boolean;
  /** The section's search, where the page has no head with a field in it: "Search movies". */
  search?: { label: string; onOpen(): void } | undefined;
  /** The list of all categories is open. */
  listOpen: boolean;
  onList(open: boolean): void;
}

/**
 * The tools of Movies, Series and their categories, one row under the bar: which category, and which
 * of its titles (service, years, rating) in which order. Where the row is too narrow for both, the
 * categories take a line of their own.
 */
export function BrowseTools({
  kind,
  sourceId,
  sourceKind,
  categories,
  chips,
  locks,
  services,
  current,
  service,
  params,
  onParams,
  years,
  minRating,
  minRatingSetting,
  hideWatched,
  search,
  listOpen,
  onList,
}: BrowseToolsProps) {
  const { t, i18n } = useTranslation('vod');
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [managing, setManaging] = useState(false);
  const updateSettings = useUpdateSettings();
  const sectionHref = `/s/${encodeURIComponent(sourceId)}/${kind === 'movie' ? 'movies' : 'series'}`;

  // From one category to the next the picks go along, and the page stays where it is scrolled to.
  const inGrid = current !== undefined;
  const picks = inGrid ? keptPicks(params) : '';
  const hrefFor = useMemo(() => (id: string) => `${sectionHref}/c/${encodeURIComponent(id)}${picks}`, [sectionHref, picks]);
  const state = useMemo(() => (inGrid ? { ...(location.state as object | null), ...KEEP_SCROLL } : FROM_LANDING), [inGrid, location.state]);

  const rated = useMemo(() => {
    const fmt = new Intl.NumberFormat(intlLocale(i18n.language), { maximumFractionDigits: 1 });
    return [
      { value: '0', label: t('ratingAll') },
      ...ratingSteps(minRatingSetting, minRating).map((r) => ({ value: String(r), label: t('ratingAndUp', { rating: fmt.format(r) }) })),
    ];
  }, [minRatingSetting, minRating, i18n.language, t]);

  const orders = sortPicks(sourceKind);
  const order = sortPickOf(orders, readGridParams(params));

  const pickService = (value: string) => {
    if (!value) return void navigate(inGrid ? hrefFor(ALL_CATEGORIES) : sectionHref, { state, replace: inGrid });
    const id = value as ServiceId;
    void services
      .groupsOf(id)
      // One group is its own page; several are rows on Movies or Series, each with its See all.
      .then((ids) => (ids.length === 1 ? navigate(hrefFor(ids[0]!), { state, replace: inGrid }) : navigate(serviceHref(sectionHref, id), { replace: inGrid })))
      .catch((err: unknown) => toast({ title: t('pageLoadFailed'), description: errorDescription(err), variant: 'error' }));
  };

  const shown = chips ?? categories.picked ?? [];
  const total = categories.shown?.length;
  const manageLabel = categories.hiddenCount > 0 ? t('manageCategoriesHidden', { count: categories.hiddenCount }) : t('manageCategories');
  return (
    <>
      <Tools className="peer/tools flex-wrap" data-testid="vod-tools">
        <div className="flex min-w-0 flex-[1_1_20rem] items-center gap-2.5">
          <CategoryChips
            kind={kind}
            categories={shown}
            loading={categories.query.isPending}
            total={categories.titles}
            current={current}
            partly={service !== undefined}
            locked={locks.categoryLocked}
            hrefFor={hrefFor}
            state={state}
            replace={inGrid}
            beside={[services.services.length > 0 && (service ?? 'all'), years.shown && yearRangeKey(years.range), minRating, order.value].join()}
          />
          <Tooltip content={t('allCategories')} describe={false}>
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={total === undefined ? t('allCategories') : `${t('allCategories')}, ${t('categoryCount', { count: total })}`}
              onClick={() => onList(true)}
              className={buttonClass('secondary', 'md', 'w-11 px-0 pointer-coarse:min-w-[calc(44rem/15)]')}
              data-testid="vod-category-picker"
            >
              <LayoutList aria-hidden size={18} />
            </button>
          </Tooltip>
          <Menu
            label={hideWatched ? `${t('common:moreActions')}, ${t('hideWatched')}` : t('common:moreActions')}
            tooltip={t('common:moreActions')}
            triggerClassName={cn(buttonClass('secondary', 'md', 'w-11 px-0 pointer-coarse:min-w-[calc(44rem/15)]'), hideWatched && 'on-pale shadow-none hover:on-pale hover:halo')}
            trigger={<Ellipsis aria-hidden size={18} />}
            items={[
              ...(search ? [{ id: 'search', label: search.label, icon: <Search aria-hidden size={16} />, hint: <Kbd combo="mod+f" size="sm" />, onSelect: search.onOpen }] : []),
              {
                id: 'watched',
                label: hideWatched ? t('showWatched') : t('hideWatched'),
                icon: hideWatched ? <Eye aria-hidden size={16} /> : <EyeOff aria-hidden size={16} />,
                hint: <Kbd combo="shift+w" size="sm" />,
                onSelect: () => void updateSettings({ vodHideWatched: !hideWatched }),
              },
              { id: 'manage', label: manageLabel, icon: <ListChecks aria-hidden size={16} />, onSelect: () => setManaging(true) },
            ]}
          />
        </div>
        <div className="flex min-w-0 items-center gap-2.5 max-sm:w-full max-sm:grid max-sm:grid-cols-2 max-sm:[&>:last-child:nth-child(odd)]:col-span-2">
          {!inGrid && categories.regions.length > 0 && <LanguagePick regions={categories.regions} value={categories.region} onPick={categories.pickRegion} />}
          {services.services.length > 0 && (
            <Pick
              label={t('serviceLabel')}
              value={service ?? ''}
              on={service !== undefined}
              options={[{ value: '', label: t('serviceAll') }, ...services.services.map((id) => ({ value: id, label: SERVICE_NAMES[id] }))]}
              onPick={pickService}
              testId="vod-service"
            />
          )}
          <YearPick filter={years} />
          <Pick
            label={t('sort_rating')}
            value={String(minRating)}
            on={minRating > 0}
            options={rated}
            onPick={(v) => onParams(withRating(params, Number(v), minRatingSetting))}
            testId="vod-rating-filter"
          />
          <Pick
            label={t('sortBy')}
            value={order.value}
            options={orders.map((o) => ({ value: o.value, label: t(o.text) }))}
            icon={<ArrowDownWideNarrow size={16} />}
            onPick={(v) => onParams(withSort(params, orders.find((o) => o.value === v) ?? order))}
            testId="vod-sort"
          />
        </div>
      </Tools>
      <CategoryPickerDialog
        open={listOpen}
        onClose={() => onList(false)}
        kind={kind}
        categories={categories}
        current={current}
        hrefFor={hrefFor}
        state={state}
        replace={inGrid}
        locked={locks.categoryLocked}
        onManage={() => {
          onList(false);
          setManaging(true);
        }}
        manageLabel={manageLabel}
      />
      <HiddenCategoriesDialog open={managing} onClose={() => setManaging(false)} sourceId={sourceId} contentType={kind} />
    </>
  );
}
