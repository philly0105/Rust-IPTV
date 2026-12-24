import { SearchX } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import type { CatalogSearchResult } from '@/api/rpc';
import { splitPlaceTag } from '@/lib/channelName';
import { Button, EmptyState } from '@/ui';

import { searchRequestLimit, SEARCH_LIMIT } from '../../lib/search';
import { nearMisses, nearProbes } from '../../lib/searchAnswer';

const namesOf = (r: CatalogSearchResult | undefined) =>
  r ? [...r.movies.map((m) => m.titleBase || m.title), ...r.series.map((s) => s.titleBase || s.title), ...r.live.map((c) => splitPlaceTag(c.name).name)] : [];

/**
 * What was most likely meant by a query that found nothing: names in the library on this device a slip
 * or two away. It is asked for the beginning of the longest word, and for its end only when that gave
 * nothing, so a slip anywhere in the word is found.
 */
export function useNearMisses(query: string, sourceId: string | undefined): readonly string[] {
  const [head, tail] = nearProbes(query);
  const args = (probe: string | undefined) => ({ query: probe ?? '', ...(sourceId ? { sourceId } : {}), limit: searchRequestLimit(SEARCH_LIMIT) });
  const first = useRpcQuery('catalog.search', args(head), { enabled: !!head, staleTime: 60_000 });
  const near = nearMisses(query, namesOf(first.data));
  const second = useRpcQuery('catalog.search', args(tail), { enabled: !!tail && first.isFetched && near.length === 0, staleTime: 60_000 });
  return near.length > 0 ? near : nearMisses(query, namesOf(second.data));
}

export interface NothingFoundProps {
  query: string;
  sourceId: string | undefined;
  title: string;
  hint: string;
  /** Other places to look: every source, the search of everything. */
  action?: ReactNode;
  onPick: (query: string) => void;
  /** Smaller, over something that is said under it. */
  inline?: boolean;
}

/** No results, said plainly, with what was most likely meant and the other places to look. */
export function NothingFound({ query, sourceId, title, hint, action, onPick, inline }: NothingFoundProps) {
  const { t } = useTranslation('vod');
  const near = useNearMisses(query, sourceId);
  return (
    <EmptyState
      size={inline ? 'inline' : 'page'}
      icon={<SearchX size={28} />}
      title={title}
      description={near.length > 0 ? t('didYouMean') : hint}
      action={
        near.length > 0 || action ? (
          <>
            {near.map((name) => (
              <Button key={name} onClick={() => onPick(name)} className="max-w-full" data-testid="search-near-miss">
                <span dir="auto" className="min-w-0 truncate">
                  {name}
                </span>
              </Button>
            ))}
            {action}
          </>
        ) : undefined
      }
    />
  );
}
