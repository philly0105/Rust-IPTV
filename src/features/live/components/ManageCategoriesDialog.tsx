import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { invalidate, useRpcQuery } from '@/api/query';
import { rpc } from '@/api/transport';
import type { ContentType } from '@/api/types';
import { intlLocale } from '@/lib/intl';
import { Button, Checkbox, Dialog, ErrorState, SearchInput, Select, Skeleton, cn, errorDescription, useListVirtualizer, useRowHeight, useToast } from '@/ui';

import { filterByName, foldForFilter } from '../lib/groupFilter';
import { groupRegions, regionLabel } from '../lib/groupRegion';

/** A group's row at 100 %, as in the Groups panel, and how much of it is air, which compact density tightens. */
const ROW = 42;
const ROW_SPACING = 20;

const groupName = (c: { name: string }) => c.name;

export function ManageCategoriesDialog({
  open,
  onClose,
  sourceId,
  contentType,
}: {
  open: boolean;
  onClose(): void;
  sourceId: string;
  contentType: ContentType;
}) {
  const { t, i18n } = useTranslation('live');
  const fmt = useMemo(() => new Intl.NumberFormat(intlLocale(i18n.language)), [i18n.language]);
  const { toast } = useToast();
  const all = useRpcQuery('catalog.categories', { sourceId, contentType, includeHidden: true }, { enabled: open });
  const [visibleIds, setVisibleIds] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  // The Groups panel's region picker, here too: "hide every group outside the US" is a region and
  // Hide these, not 900 boxes.
  const [region, setRegion] = useState('');
  const [saving, setSaving] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowHeight = useRowHeight(ROW, ROW_SPACING);

  // Seed the checkboxes once per opening: a background refetch (an import finishing) must not wipe
  // the choices made so far. Groups that appear meanwhile start visible, as the core shows them.
  const seeded = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!open) {
      setFilter('');
      setRegion('');
      seeded.current = null;
      return;
    }
    if (!all.data) return;
    if (!seeded.current) {
      seeded.current = new Set(all.data.map((c) => c.id));
      setVisibleIds(new Set(all.data.filter((c) => !c.hidden).map((c) => c.id)));
      return;
    }
    const known = seeded.current;
    const fresh = all.data.filter((c) => !known.has(c.id));
    if (fresh.length === 0) return;
    for (const c of fresh) known.add(c.id);
    setVisibleIds((prev) => {
      const next = new Set(prev);
      for (const c of fresh) if (!c.hidden) next.add(c.id);
      return next;
    });
  }, [open, all.data]);

  const regions = useMemo(() => groupRegions((all.data ?? []).map((c) => c.name)), [all.data]);
  const shown = useMemo(() => {
    const q = foldForFilter(filter.trim());
    const list = all.data ?? [];
    return q || region ? filterByName(list, groupName, q, region) : list;
  }, [all.data, filter, region]);
  // The bulk buttons act on the rows shown: "all" only while every group is.
  const narrowed = !!filter.trim() || !!region;

  const virtualizer = useListVirtualizer({
    count: shown.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
    initialRect: { width: 480, height: 360 },
  });
  // A new UI scale or density changes the row height: drop the sizes laid out for the old one.
  useEffect(() => virtualizer.measure(), [rowHeight, virtualizer]);

  const setMany = (on: boolean) =>
    setVisibleIds((prev) => {
      const next = new Set(prev);
      for (const c of shown) (on ? next.add(c.id) : next.delete(c.id));
      return next;
    });

  const save = async () => {
    if (!all.data) return;
    setSaving(true);
    try {
      const hiddenIds = all.data.filter((c) => !visibleIds.has(c.id)).map((c) => c.id);
      await rpc('catalog.setCategoriesHidden', { sourceId, contentType, hiddenIds });
      await invalidate('catalog.');
      toast({ title: t('groupsSaved'), variant: 'success' });
      onClose();
    } catch (err) {
      toast({ title: t('groupsSaveFailed'), description: errorDescription(err), variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const total = all.data?.length ?? 0;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('manageCategories')}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={saving} disabled={!all.data}>
            {t('saveGroups')}
          </Button>
        </>
      }
    >
      <p className="mb-4 text-ui text-fg-muted">{t('manageCategoriesHint')}</p>
      {/* The filter on its own line, the region and the bulk buttons under it: in one row a long
          "All regions" (de, el, es) squeezed the field to its icon and drew over it. The two buttons
          wrap as one pair, never one of them alone. */}
      <div className="flex flex-wrap items-center gap-x-1 gap-y-2.5">
        <SearchInput className="basis-full" value={filter} onChange={setFilter} placeholder={t('filterGroups')} label={t('filterGroups')} />
        {regions.length > 0 ? (
          <Select
            aria-label={t('region')}
            className="me-1.5 h-9 w-auto max-w-52"
            value={region}
            onValueChange={setRegion}
            options={[
              { value: '', label: t('allRegions') },
              ...regions.map((r) => ({ value: r.tag, label: t('regionOption', { region: regionLabel(r.tag, intlLocale(i18n.language)), count: r.groups }) })),
            ]}
            data-testid="manage-groups-region"
          />
        ) : null}
        <div className={cn('flex gap-1', regions.length === 0 && '-ms-3.5')}>
          <Button size="sm" variant="ghost" onClick={() => setMany(true)}>
            {t(narrowed ? 'showThese' : 'selectAll')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMany(false)}>
            {t(narrowed ? 'hideThese' : 'selectNone')}
          </Button>
        </div>
        <p className="ms-auto text-body-sm text-fg-muted tabular" aria-live="polite">
          {t('groupsVisibleOf', { visible: visibleIds.size, total })}
        </p>
      </div>
      {all.error ? (
        <ErrorState error={all.error} onRetry={() => void all.refetch()} />
      ) : !all.data ? (
        <div className="mt-4 grid gap-5" aria-busy="true">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-5" />
          ))}
        </div>
      ) : total === 0 ? (
        <p className="py-8 text-center text-ui text-fg-muted">{t('noGroups')}</p>
      ) : (
        <div ref={scrollRef} className="-mx-3.5 mt-2.5 h-[min(24rem,50vh)] overflow-y-auto overscroll-contain">
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((v) => {
              const c = shown[v.index]!;
              const checked = visibleIds.has(c.id);
              return (
                <label
                  key={c.id}
                  style={{ position: 'absolute', top: 0, left: 0, right: 0, height: rowHeight, transform: `translateY(${v.start}px)` }}
                  className="flex cursor-pointer items-center gap-3.5 rounded-lg px-3.5 text-ui hover:bg-hover"
                >
                  <Checkbox
                    checked={checked}
                    onChange={() =>
                      setVisibleIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(c.id)) next.delete(c.id);
                        else next.add(c.id);
                        return next;
                      })
                    }
                  />
                  <span dir="auto" title={c.name} className={cn('min-w-0 flex-1 truncate text-match-parent', checked ? 'font-medium text-fg' : 'text-fg-subtle')}>
                    {c.name}
                  </span>
                  <span className="text-body-sm text-fg-subtle tabular">{fmt.format(c.itemCount)}</span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </Dialog>
  );
}
