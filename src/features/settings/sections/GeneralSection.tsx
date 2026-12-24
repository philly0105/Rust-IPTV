import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isDesktop } from '@/api/transport';
import type { StartupBehavior, WindowStart } from '@/api/types';
import { LANGUAGES, applyLanguage } from '@/i18n';

import { Select, Slider } from '@/ui';
import { intlLocale } from '@/lib/intl';
import { SLIDER_ROW, SLIDER_TRACK, SLIDER_VALUE, Segmented, SettingsGroup, SettingsRow, SettingsSection, SwitchRow } from '../components';
import { clampRating } from '../lib/patch';
// account:
import { SourceRefreshGroup } from './SourceRefreshGroup';
import { parity, type SectionProps } from './types';

const LANGUAGE_OPTIONS = LANGUAGES.map((l) => ({ value: l.code, label: l.name }));

export function LanguageRow({ settings, update }: SectionProps) {
  const { t } = useTranslation('settings');
  const setLanguage = (language: string) => {
    void applyLanguage(language);
    void update({ language });
  };
  return (
    <SettingsRow label={t('language')} description={t('languageHint')}>
      {({ id, describedBy }) => (
        <Select
          id={id}
          aria-describedby={describedBy}
          className="w-auto"
          value={LANGUAGES.some((l) => l.code === settings.language) ? settings.language : 'en'}
          options={LANGUAGE_OPTIONS}
          onValueChange={setLanguage}
        />
      )}
    </SettingsRow>
  );
}

export function StartupRow({ settings, update }: SectionProps) {
  const { t } = useTranslation('settings');
  return (
    // With Home off, "Home" opens the first source (Look > Show Home): say so here.
    <SettingsRow label={t('startupBehavior')} description={settings.showDashboard === false ? t('startupBehaviorHintNoHome') : t('startupBehaviorHint')}>
      {({ id }) => (
        <Segmented<StartupBehavior>
          id={id}
          label={t('startupBehavior')}
          value={settings.startupBehavior}
          options={[
            { value: 'first-view', label: t('startupFirstView') },
            { value: 'restore-last-view', label: t('startupRestore') },
          ]}
          onChange={(startupBehavior) => void update({ startupBehavior })}
        />
      )}
    </SettingsRow>
  );
}

/** The desktop window only: a browser tab has no window to size. */
function WindowStartRow({ settings, update }: SectionProps) {
  const { t } = useTranslation('settings');
  if (!isDesktop) return null;
  return (
    <SettingsRow label={t('windowStart')} description={t('windowStartHint')}>
      {({ id }) => (
        <Segmented<WindowStart>
          id={id}
          label={t('windowStart')}
          value={settings.windowStart ?? 'normal'}
          options={[
            { value: 'normal', label: t('windowStartNormal') },
            { value: 'maximized', label: t('windowStartMaximized') },
            { value: 'fullscreen', label: t('windowStartFullscreen') },
          ]}
          onChange={(windowStart) => void update({ windowStart })}
        />
      )}
    </SettingsRow>
  );
}

export function TidyNamesRow({ settings, update }: SectionProps) {
  const { t } = useTranslation('settings');
  return (
    <SwitchRow
      label={t('stripCountryPrefix')}
      description={t('stripCountryPrefixHint')}
      checked={parity(settings).stripCountryPrefix}
      onChange={(stripCountryPrefix) => void update({ stripCountryPrefix })}
      testId="toggle-stripCountryPrefix"
    />
  );
}

export function EnglishOnlyRow({ settings, update }: SectionProps) {
  const { t } = useTranslation('settings');
  return (
    <SwitchRow
      label={t('englishOnly')}
      description={t('englishOnlyHint')}
      checked={settings.englishOnly === true}
      onChange={(englishOnly) => void update({ englishOnly })}
      testId="toggle-englishOnly"
    />
  );
}

/**
 * The lowest rating movies and series need to be listed, 0 (any) to 10. Dragging only moves the
 * local value; it saves when the pointer or key is released, or on blur.
 */
function MinRatingRow({ settings, update }: SectionProps) {
  const { t, i18n } = useTranslation('settings');
  const value = parity(settings).vodMinRating;
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const next = clampRating(draft);
    if (next !== value) void update({ vodMinRating: next });
  };
  const rating = draft.toLocaleString(intlLocale(i18n.language), { minimumFractionDigits: 1 });
  return (
    <SettingsRow label={t('vodMinRating')} description={t('vodMinRatingHint')}>
      {({ id, describedBy }) => (
        <div className={SLIDER_ROW}>
          <Slider
            id={id}
            min={0}
            max={10}
            step={0.5}
            value={draft}
            aria-describedby={describedBy}
            aria-valuetext={draft > 0 ? t('vodMinRatingValue', { value: rating }) : t('vodMinRatingOff')}
            onValueChange={setDraft}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
            className={SLIDER_TRACK}
            data-testid="input-vodMinRating"
          />
          <output htmlFor={id} className={SLIDER_VALUE} data-testid="vodMinRating-value">
            {draft > 0 ? rating : t('vodMinRatingAny')}
          </output>
        </div>
      )}
    </SettingsRow>
  );
}

export function GeneralSection(props: SectionProps) {
  const { t } = useTranslation('settings');
  return (
    <SettingsSection title={t('sectionGeneral')} testId="settings-general">
      <SettingsGroup title={t('startupGroup')}>
        <LanguageRow {...props} />
        <StartupRow {...props} />
        <WindowStartRow {...props} />
      </SettingsGroup>

      {/* account: background refresh and subscription warnings. The source cards link here. */}
      <SourceRefreshGroup {...props} />

      <SettingsGroup title={t('catalogGroup')}>
        <TidyNamesRow {...props} />
        <EnglishOnlyRow {...props} />
        <MinRatingRow {...props} />
      </SettingsGroup>
    </SettingsSection>
  );
}
