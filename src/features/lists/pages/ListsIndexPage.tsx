/** `/lists`: opens the first list, or invites the user to make one. */

import { ListPlus, ListVideo } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Navigate } from 'react-router';

import { TilesSkeleton } from '@/features/library/components/ChannelTile';
import { NoSourcesState, useNoSourcesAdding } from '@/features/sources/components/NoSourcesState';
import { LibraryPage } from '@/shell/LibraryPage';

import { Button, EmptyState, ErrorState, useVisibleSources } from '../deps';
import { useLists } from '../hooks/useLists';
import { listPath } from '../paths';
import { openCreateList } from '../store';

export function ListsIndexPage() {
  const { t } = useTranslation('lists');
  const lists = useLists();
  const sources = useVisibleSources();
  // The no-source state stays while its add dialog is open: the new source is listed before its
  // import runs, and leaving the state then would close the dialog mid-import.
  const adding = useNoSourcesAdding();

  const first = lists.data?.[0];
  if (first) return <Navigate to={listPath(first.id)} replace />;

  let body;
  if (lists.error) body = <ErrorState error={lists.error} title={t('loadFailed')} hint={t('localDataHint')} onRetry={() => void lists.refetch()} />;
  else if (!lists.data || sources.isLoading) body = <TilesSkeleton label={t('loading')} />;
  // A list holds channels: with no source there is nothing to put in one yet.
  else if (sources.data?.length === 0 || adding) body = <NoSourcesState icon={<ListVideo size={28} aria-hidden />} title={t('emptyTitle')} description={t('emptyNoSources')} stateTestId="lists-no-sources" />;
  else
    body = (
      <EmptyState
        icon={<ListVideo size={28} aria-hidden />}
        title={t('emptyTitle')}
        description={t('emptyHint')}
        action={
          <Button variant="primary" icon={<ListPlus aria-hidden size={16} />} onClick={() => openCreateList({ openAfter: true })}>
            {t('createList')}
          </Button>
        }
      />
    );
  return (
    <LibraryPage title={t('title')} data-testid="lists-index">
      {body}
    </LibraryPage>
  );
}
