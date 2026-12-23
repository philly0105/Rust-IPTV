/**
 * `/streaming`: opens the tab the user had open last, else the first tab. With no tab to open it
 * stays inside the normal app frame and says why, with the way forward: no service found in the
 * playlists (to the sources), or the page turned off (to Settings > Streaming).
 */

import { MonitorPlay, MonitorX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router';

import type { Settings, StreamingSettings } from '@/api/types';
import { useShellHeader } from '@/shell';
import { useSettingsValue } from '@/shell/useSettings';
import { buttonClass, EmptyState, ErrorState, Skeleton } from '@/ui';

import { useServices, visibleServices } from '../hooks/queries';
import { readLastService, servicePath } from '../nav';

const selectStreaming = (s: Settings): StreamingSettings | undefined => s.streaming;

export function StreamingIndex() {
  const { t } = useTranslation('streaming');
  const title = t('title');
  useShellHeader({ title }, [title]);
  const settings = useSettingsValue(selectStreaming);
  const streaming = settings.data;
  const off = streaming?.enabled === false;
  // Asked once settings say the page is on: turned off, the core is asked nothing.
  const list = useServices({ enabled: streaming?.enabled === true });

  let body;
  if (off) {
    body = (
      <EmptyState
        icon={<MonitorX aria-hidden />}
        title={t('offTitle')}
        description={t('offText')}
        action={
          <Link to="/settings/streaming" className={buttonClass('primary')}>
            {t('offAction')}
          </Link>
        }
      />
    );
  } else if (list.isError && !list.data) {
    body = (
      <ErrorState
        error={list.error}
        title={t('listFailedTitle')}
        hint={t('listFailedText')}
        onRetry={() => void list.refetch()}
        retrying={list.isFetching}
      />
    );
  } else if (streaming && list.data) {
    const tabs = visibleServices(list.data, streaming);
    const last = readLastService();
    const open = tabs.find((s) => s.id === last) ?? tabs[0];
    if (open) return <Navigate to={servicePath(open.id)} replace />;
    body = (
      <EmptyState
        icon={<MonitorPlay aria-hidden />}
        title={t('noneTitle')}
        description={t('noneText')}
        action={
          <Link to="/sources" className={buttonClass('primary')}>
            {t('noneAction')}
          </Link>
        }
      />
    );
  } else {
    body = (
      <div role="status" aria-label={t('loadingTabs')} className="flex flex-1 flex-col items-center justify-center gap-4 py-16">
        <Skeleton className="size-16 rounded-full" />
        <Skeleton className="h-5 w-64 max-w-full" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-1 flex-col px-(--page-gutter)" data-testid="streaming-index">
      <h1 className="sr-only">{title}</h1>
      {body}
    </div>
  );
}
