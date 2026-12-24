import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { ItemRef } from '@/api/types';
import { intlLocale, numberFormat } from '@/lib/intl';
import { Tabs } from '@/ui';

import { useUrlChoice } from '../hooks/useUrlChoice';
import { FAVORITE_GROUPS, groupOf, type FavoriteGroup } from '../lib/favorites';

export type EntryKind = FavoriteGroup | 'all';

const CHOICES: readonly EntryKind[] = ['all', ...FAVORITE_GROUPS];

/** What a kind is called, on its chip and over its part of a page. */
export const KIND_TEXT: Record<FavoriteGroup, string> = { live: 'live:channels', movies: 'groupMovies', series: 'groupSeries' };

export interface Kinds {
  /** The one that is on; `all` also when the URL asks for one the page has nothing of. */
  kind: EntryKind;
  choose: (kind: EntryKind) => void;
  /** How many there are of each, and in all. */
  counts: Readonly<Record<EntryKind, number>>;
}

/** Channels, movies or shows among a page's entries: which of them it shows is in the URL (`?type=`). */
export function useKinds(refs: readonly ItemRef[]): Kinds {
  const [asked, choose] = useUrlChoice('type', CHOICES);
  const counts = useMemo(() => {
    const out: Record<EntryKind, number> = { all: refs.length, live: 0, movies: 0, series: 0 };
    for (const ref of refs) out[groupOf(ref.contentType)] += 1;
    return out;
  }, [refs]);
  return { kind: counts[asked] > 0 ? asked : 'all', choose, counts };
}

/** The kinds a page has something of, as chips with their counts. One kind alone has one chip, which says what there is. */
export function KindTabs({ kinds: { kind, choose, counts } }: { kinds: Kinds }) {
  const { t, i18n } = useTranslation('library');
  const nf = numberFormat(intlLocale(i18n.language));
  const has = FAVORITE_GROUPS.filter((g) => counts[g] > 0);
  if (has.length === 0) return null;
  return (
    <Tabs
      label={t('filterByType')}
      value={has.length > 1 ? kind : has[0]!}
      onChange={(id) => choose(id as EntryKind)}
      className="min-w-0"
      items={[...(has.length > 1 ? [{ id: 'all', label: t('filterAll'), badge: nf.format(counts.all) }] : []), ...has.map((g) => ({ id: g, label: t(KIND_TEXT[g]), badge: nf.format(counts[g]) }))]}
    />
  );
}
