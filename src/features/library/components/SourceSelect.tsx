import { ListFilter } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import type { Source } from '@/api/types';
import { Select } from '@/ui';

/**
 * Whose favorites or history a page shows: those of every source (`/favorites`) or of one, which has the
 * page for itself (`/s/:sourceId/favorites`). Nothing with one source, whose are all there are.
 */
export function SourceSelect({ page, sourceId, sources }: { page: 'favorites' | 'recent'; sourceId: string | undefined; sources: ReadonlyMap<string, Source> }) {
  const { t } = useTranslation('library');
  const navigate = useNavigate();
  const { search } = useLocation();
  const gone = sourceId !== undefined && !sources.has(sourceId);
  if (sources.size < 2 && !gone) return null;
  return (
    <Select
      aria-label={t('aboutSource')}
      options={[{ value: '', label: t('vod:allSources') }, ...[...sources.values()].map((s) => ({ value: s.id, label: s.name })), ...(gone ? [{ value: sourceId, label: t('sourceRemoved') }] : [])]}
      value={sourceId ?? ''}
      // What the page is narrowed to otherwise stays.
      onValueChange={(id) => void navigate({ pathname: id ? `/s/${encodeURIComponent(id)}/${page}` : `/${page}`, search }, { replace: true })}
      phoneIcon={<ListFilter aria-hidden size={18} />}
      className="w-auto max-w-60 truncate"
      data-testid="library-source"
    />
  );
}
