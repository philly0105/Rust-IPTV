/**
 * `/streaming` with every tab hidden. The playlists do have services, so the frame's "no services
 * in your playlists yet, add a source" would send the user the wrong way: this says the tabs are
 * hidden and leads to Settings > Streaming, where they come back. Every other case (a tab to open,
 * no service at all, the page turned off, a failure, loading) is the frame's own index page.
 *
 * Loaded on its own by the route, not through the pages barrel, so opening `/streaming` does not
 * fetch every page of a tab. It reads the same two queries as the index, so nothing is asked twice.
 */

import { EyeOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import type { Settings, StreamingSettings } from '@/api/types';
import { useShellHeader } from '@/shell';
import { useSettingsValue } from '@/shell/useSettings';
import { buttonClass, EmptyState } from '@/ui';

import { StreamingIndex } from '../frame/StreamingIndex';
import { useServices, visibleServices } from '../hooks/queries';

const selectStreaming = (s: Settings): StreamingSettings | undefined => s.streaming;

export function StreamingStart() {
  const streaming = useSettingsValue(selectStreaming).data;
  const list = useServices({ enabled: streaming?.enabled === true });
  const found = Array.isArray(list.data) && list.data.length > 0;
  if (streaming?.enabled === true && found && visibleServices(list.data, streaming).length === 0) return <AllTabsHidden />;
  return <StreamingIndex />;
}

function AllTabsHidden() {
  const { t } = useTranslation('streaming');
  const title = t('title');
  useShellHeader({ title }, [title]);
  return (
    <div className="flex min-h-full flex-1 flex-col px-(--page-gutter)" data-testid="streaming-index">
      <h1 className="sr-only">{title}</h1>
      <EmptyState
        icon={<EyeOff aria-hidden />}
        title={t('allHiddenTitle')}
        description={t('allHiddenText')}
        action={
          <Link to="/settings/streaming" className={buttonClass('primary')} data-testid="streaming-all-hidden-settings">
            {t('offAction')}
          </Link>
        }
      />
    </div>
  );
}
