import { ListChecks, Lock } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { ChannelName } from '@/features/live/components/ChannelLogo';
import { intlLocale } from '@/lib/intl';
import { Button, Dialog, EmptyState, ErrorState, SearchInput, Skeleton, cn, useListVirtualizer, useRowHeight } from '@/ui';

import { inRegion, type Categories } from '../hooks/useCategories';
import { sectionlessCategoryName } from '../lib/categoryName';
import { handleGridKeyDown } from '../lib/gridNav';
import { ALL_CATEGORIES, type VodKind } from '../lib/paging';
import { LanguagePick } from './browse/LanguagePick';

/** A row's slot at 100 % scale: its h-12 link, which is all Tailwind spacing, so density tightens all of it. */
const ROW_H = 45;

export interface CategoryPickerDialogProps {
  open: boolean;
  onClose(): void;
  kind: VodKind;
  categories: Categories;
  /** The category on show, marked; undefined on Movies or Series itself. */
  current: string | undefined;
  hrefFor(id: string): string;
  /** History state for the grid that opens. */
  state: unknown;
  /** From one category to another: Back still leads out of them. */
  replace: boolean;
  locked(id: string): boolean;
  /** Opens the list to hide and show them in. */
  onManage(): void;
  manageLabel: string;
}

/**
 * Every category of the section, however many a provider has: with a field to find one, the language
 * they are filed under, how many titles each has and which are locked. A sheet on a phone.
 */
export function CategoryPickerDialog({ open, onClose, kind, categories, current, hrefFor, state, replace, locked, onManage, manageLabel }: CategoryPickerDialogProps) {
  const { t, i18n } = useTranslation('vod');
  const [filter, setFilter] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowH = useRowHeight(ROW_H, ROW_H);
  const fmt = useMemo(() => new Intl.NumberFormat(intlLocale(i18n.language)), [i18n.language]);
  const { query, shown, regions, region, titles } = categories;
  const entries = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = (region ? inRegion(shown ?? [], region) : (shown ?? []))
      .filter((c) => !q || c.name.toLowerCase().includes(q))
      .map((c) => ({ id: c.id, name: c.name, label: sectionlessCategoryName(c.name, kind), count: c.itemCount }));
    return q ? list : [{ id: ALL_CATEGORIES, name: '', label: kind === 'movie' ? t('allMovies') : t('allSeries'), count: titles ?? 0 }, ...list];
  }, [shown, region, filter, kind, t, titles]);
  // Sized to the whole list up to the cap, not to what the filter leaves, so the field holds still
  // while typing (the phone sheet is anchored at the bottom). Half a row at the end says there are more.
  const listHeight = Math.min((shown?.length ?? 0) + 1, 10.5) * rowH;
  // On touch the filter would raise the keyboard over the list the user came to tap (v-vod-06):
  // focus goes to the list there, and the filter is one tap away.
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const v = useListVirtualizer({ count: entries.length, getScrollElement: () => scrollRef.current, estimateSize: () => rowH, overscan: 8 });
  // A new UI scale or density changes the row height: drop the sizes laid out for the old one.
  useEffect(() => v.measure(), [rowH, v]);
  // Opens at the one on show, which may be far down.
  const at = open && !filter && current !== undefined ? entries.findIndex((e) => e.id === current) : -1;
  useEffect(() => {
    if (at > 4) v.scrollToIndex(at, { align: 'center' });
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const close = () => {
    setFilter('');
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      size="md"
      title={t('allCategories')}
      testId="vod-category-list"
      footer={
        <Button variant="ghost" icon={<ListChecks aria-hidden size={16} />} onClick={onManage} className="me-auto">
          {manageLabel}
        </Button>
      }
    >
      {query.isError && !shown ? (
        <ErrorState size="inline" error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2.5">
            <SearchInput value={filter} onChange={setFilter} placeholder={t('filterCategories')} className="min-w-0 flex-1" data-autofocus={coarse ? undefined : ''} />
            {regions.length > 0 && <LanguagePick regions={regions} value={region} onPick={categories.pickRegion} />}
          </div>
          {!shown ? (
            <div role="status" aria-busy="true" className="grid gap-2">
              <span className="sr-only">{t('loading')}</span>
              {Array.from({ length: 8 }, (_, i) => (
                <Skeleton key={i} className="h-10 rounded-lg" />
              ))}
            </div>
          ) : (
            <div
              ref={scrollRef}
              role="list"
              aria-label={t('categories')}
              tabIndex={coarse ? -1 : undefined}
              data-autofocus={coarse ? '' : undefined}
              className="-mx-2 max-h-[calc(round(down,57vh,--spacing(12))-(--spacing(6)))] overflow-y-auto px-2 outline-none"
              style={{ height: listHeight }}
              onKeyDown={(e) => handleGridKeyDown(e, { count: entries.length })}
            >
              <div style={{ height: v.getTotalSize(), position: 'relative' }}>
                {v.getVirtualItems().map((row) => {
                  const c = entries[row.index];
                  if (!c) return null;
                  const on = c.id === current;
                  const isLocked = c.id !== ALL_CATEGORIES && locked(c.id);
                  return (
                    <div key={c.id} role="listitem" className="absolute start-0 w-full" style={{ top: row.start, height: rowH }}>
                      <Link
                        to={hrefFor(c.id)}
                        replace={replace}
                        state={state}
                        onClick={close}
                        data-grid-index={row.index}
                        aria-current={on ? 'page' : undefined}
                        title={c.name || undefined}
                        className={cn('flex h-12 items-center gap-3 rounded-lg px-4 text-ui font-medium', on ? 'on-pale font-semibold' : 'text-fg hover:bg-hover active:bg-active')}
                      >
                        {/* "EN | ACTION" as group names read: the name, its language's tag after it, quiet. */}
                        <ChannelName name={c.label} className="min-w-0 flex-1 truncate text-match-parent" />
                        {isLocked && <Lock size={16} className="shrink-0 text-fg-subtle" role="img" aria-label={t('locked')} />}
                        {c.count > 0 && <span className="text-body-sm font-normal text-fg-subtle tabular">{fmt.format(c.count)}</span>}
                      </Link>
                    </div>
                  );
                })}
              </div>
              {entries.length === 0 && (
                <EmptyState
                  size="inline"
                  title={t('noCategoryMatch')}
                  action={
                    <Button size="sm" onClick={() => setFilter('')}>
                      {t('clearFilter')}
                    </Button>
                  }
                />
              )}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
