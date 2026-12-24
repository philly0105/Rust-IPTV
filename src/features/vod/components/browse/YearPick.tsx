import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Dialog, Select, type SelectOption } from '@/ui';

import type { YearFilter } from '../../hooks/useYearFilter';
import { hasYearRange, yearRangeKey, type YearRange } from '../../lib/years';
import { Pick } from './Pick';

/** The option that opens the exact years. */
const CHOOSE = 'choose';

/**
 * The years to show: the newest ones by themselves, then whole decades, each with how many titles it
 * has where the app knows, and any two years in a small dialog.
 */
export function YearPick({ filter }: { filter: YearFilter }) {
  const { t } = useTranslation('vod');
  const [choosing, setChoosing] = useState(false);
  const { range, choices, loading, onRangeChange } = filter;
  const value = yearRangeKey(range);
  const options = useMemo<SelectOption[]>(() => {
    const known = choices.map((c) => ({ value: yearRangeKey(c.range), label: c.count === undefined ? c.name : `${c.name} (${c.count})` }));
    // Years from a link or from the dialog have an entry of their own.
    const own = value && !known.some((o) => o.value === value) ? [{ value, label: rangeName(range) }] : [];
    return [{ value: '', label: t('yearAll') }, ...own, ...known, { value: CHOOSE, label: t('yearChoose') }];
  }, [choices, value, range, t]);
  if (!filter.shown) return null;
  return (
    <>
      <Pick
        label={t('sort_year')}
        value={value}
        options={options}
        on={hasYearRange(range)}
        disabled={loading && options.length <= 2}
        onPick={(v) => (v === CHOOSE ? setChoosing(true) : onRangeChange(choices.find((c) => yearRangeKey(c.range) === v)?.range ?? {}))}
        testId="vod-year-filter"
      />
      {choosing && <YearsDialog filter={filter} onClose={() => setChoosing(false)} />}
    </>
  );
}

/** "1994 – 2003", "1994 –", "– 2003", "1994". */
function rangeName({ from, to }: YearRange): string {
  return from !== undefined && from === to ? String(from) : `${from ?? ''} – ${to ?? ''}`.trim();
}

function YearsDialog({ filter, onClose }: { filter: YearFilter; onClose(): void }) {
  const { t } = useTranslation('vod');
  const [draft, setDraft] = useState<YearRange>(filter.range);
  const set = (which: 'from' | 'to', raw: string) =>
    setDraft((was) => {
      const next = { ...was };
      if (raw) next[which] = Number(raw);
      else delete next[which];
      return next;
    });
  const done = () => {
    onClose();
    const { from, to } = draft;
    filter.onRangeChange(from !== undefined && to !== undefined && from > to ? { from: to, to: from } : draft);
  };
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={t('yearRange')}
      testId="vod-year-range"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" onClick={done}>
            {t('lists:done')}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Select label={t('yearFrom')} options={filter.boundOptions('from', draft)} value={draft.from === undefined ? '' : String(draft.from)} onValueChange={(v) => set('from', v)} className="tabular" />
        <Select label={t('yearTo')} options={filter.boundOptions('to', draft)} value={draft.to === undefined ? '' : String(draft.to)} onValueChange={(v) => set('to', v)} className="tabular" />
      </div>
    </Dialog>
  );
}
