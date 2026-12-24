import { useTranslation } from 'react-i18next';

import { SettingsGroup, SettingsSection } from '../components';
import { DownloadConnectionsRows, DownloadMaxConnectionsRow, DownloadMirrorRows } from './DownloadConnectionsRows';
import { DownloadSourcesRows } from './DownloadSourcesRows';
import { DownloadSpeedRow } from './DownloadSpeedRow';
import { DownloadsFolderRow } from './DownloadsFolderRow';
import type { SectionProps } from './types';

/** Settings > Downloads: where they are saved, how fast they go, and what they may use of each source. */
export function DownloadsSection({ settings, update }: SectionProps) {
  const { t } = useTranslation('settings');
  return (
    <SettingsSection title={t('sectionDownloads')} testId="settings-downloads">
      <SettingsGroup title={t('downloadsBasicsGroup')}>
        <DownloadsFolderRow custom={Boolean(settings.downloadsDir?.trim())} />
        <DownloadSpeedRow settings={settings} />
      </SettingsGroup>
      <SettingsGroup title={t('downloadsFasterGroup')}>
        <DownloadMaxConnectionsRow settings={settings} update={update} />
        <DownloadConnectionsRows settings={settings} update={update} />
        <DownloadMirrorRows settings={settings} update={update} />
      </SettingsGroup>
      {/* Xtream and Stalker sources only: testing for more connections than the account reports. */}
      <DownloadSourcesRows settings={settings} update={update} />
    </SettingsSection>
  );
}
