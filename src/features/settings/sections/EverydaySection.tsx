import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useParentalStatus } from '@/features/parental/status';
import { buttonClass } from '@/ui';

import { SettingsGroup, SettingsRow, SettingsSection } from '../components';
import { ThemeRow, UiScaleRow } from './AppearanceSection';
import { EnglishOnlyRow, LanguageRow, StartupRow, TidyNamesRow } from './GeneralSection';
import { NextEpisodeRow } from './PlaybackSection';
import { CaptionsRow } from './SubtitlesSection';
import type { SectionProps } from './types';

/** The way to the PIN: setting it, and choosing what it locks, is a page of its own. */
function PinRow() {
  const { t } = useTranslation(['settings', 'parental']);
  const status = useParentalStatus();
  // No PIN in this version of the app, or no answer yet: no row that would lead nowhere.
  if (!status.data) return null;
  return (
    <SettingsRow label={t('parental:pinTitle')} description={t('everydayPinHint')}>
      {({ describedBy }) => (
        <Link to="/settings/parental" aria-describedby={describedBy} className={buttonClass('secondary')} data-testid="everyday-pin">
          {status.data.enabled ? t('remoteOpen') : t('parental:setPin')}
        </Link>
      )}
    </SettingsRow>
  );
}

/**
 * Settings > Everyday: the few settings most people change, each the same row as in its own section
 * (nothing here has logic of its own). Links and the search lead to those sections, never here.
 */
export function EverydaySection(props: SectionProps) {
  const { t } = useTranslation('settings');
  return (
    <SettingsSection title={t('sectionEveryday')} testId="settings-everyday">
      <SettingsGroup>
        <LanguageRow {...props} />
        <StartupRow {...props} />
        <TidyNamesRow {...props} />
        <EnglishOnlyRow {...props} />
        <ThemeRow {...props} />
        <UiScaleRow {...props} />
        <NextEpisodeRow {...props} />
        <CaptionsRow {...props} />
        <PinRow />
      </SettingsGroup>
    </SettingsSection>
  );
}
