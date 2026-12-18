/**
 * The pages inside a Streaming tab. These are stand-ins that hold each route's place (a heading,
 * the window title and a skeleton in the page's shape) until the real pages replace them under
 * the same names. Each reads its service and params from the router; none takes props but the
 * browse page's kind.
 */

import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import type { ServiceId, ServiceKind } from '@/api/types';
import { isServiceId, SERVICE_NAMES } from '@/api/types';
import { useShellHeader } from '@/shell';
import { Skeleton } from '@/ui';

function useServiceParam(): ServiceId | null {
  const { serviceId } = useParams();
  return isServiceId(serviceId) ? serviceId : null;
}

/**
 * The header and heading of a page: the window reads "<section> · <service>" (Home is the
 * service's name alone), and the route announcer says the same.
 */
function Placeholder({ section, shape }: { section?: string; shape: 'home' | 'grid' | 'title' }) {
  const service = useServiceParam();
  const name = service ? SERVICE_NAMES[service] : '';
  const title = section ?? name;
  const documentTitle = section ? `${section} · ${name}` : name;
  useShellHeader({ title, documentTitle }, [title, documentTitle]);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-hidden px-(--page-gutter) py-6" aria-busy="true" data-streaming-placeholder="">
      <h1 className="sr-only">{documentTitle}</h1>
      {shape === 'home' && (
        <>
          <Skeleton className="aspect-[21/9] max-h-[60vh] w-full rounded-lg" />
          <Rows />
        </>
      )}
      {shape === 'grid' && (
        <div aria-hidden className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-4">
          {Array.from({ length: 12 }, (_, i) => (
            <Skeleton key={i} className="aspect-[2/3] w-full rounded-md" />
          ))}
        </div>
      )}
      {shape === 'title' && (
        <>
          <Skeleton className="aspect-[16/7] max-h-[50vh] w-full rounded-lg" />
          <Skeleton className="h-6 w-64 max-w-full" />
          <Skeleton className="h-4 w-full max-w-xl" />
        </>
      )}
    </div>
  );
}

function Rows() {
  return (
    <div aria-hidden className="flex flex-col gap-6">
      {Array.from({ length: 2 }, (_, row) => (
        <div key={row} className="flex flex-col gap-3">
          <Skeleton className="h-5 w-40" />
          <div className="flex gap-3 overflow-hidden">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="aspect-[2/3] w-36 shrink-0 rounded-md" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function ServiceHomePage() {
  return <Placeholder shape="home" />;
}

export function ServiceBrowsePage({ kind }: { kind: ServiceKind }) {
  const { t } = useTranslation('streaming');
  return <Placeholder section={kind === 'series' ? t('sectionSeries') : t('sectionMovies')} shape="home" />;
}

export function ServiceMyListPage() {
  const { t } = useTranslation('streaming');
  return <Placeholder section={t('sectionMyList')} shape="grid" />;
}

export function ServiceSearchPage() {
  const { t } = useTranslation('streaming');
  const service = useServiceParam();
  return <Placeholder section={t('searchLabel', { service: service ? SERVICE_NAMES[service] : '' })} shape="grid" />;
}

export function ServiceGridPage() {
  const { rowId = '' } = useParams();
  return <Placeholder section={rowId} shape="grid" />;
}

export function ServiceMoviePage() {
  const { t } = useTranslation('streaming');
  return <Placeholder section={t('sectionMovies')} shape="title" />;
}

export function ServiceSeriesPage() {
  const { t } = useTranslation('streaming');
  return <Placeholder section={t('sectionSeries')} shape="title" />;
}
