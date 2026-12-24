import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { BackgroundChoice, ColorChoice, PositionSlider, SizeChoice, SubtitlePreview } from '@/features/player/components/SubtitleStyleFields';
import { styleFromSettings } from '@/features/player/subtitles/style';

import { SettingsBlock, SettingsGroup, SettingsRow, SettingsSection } from '../components';
import { ToggleRow } from './PlaybackSection';
import type { SectionProps } from './types';

export function CaptionsRow(props: SectionProps) {
  return <ToggleRow {...props} setting="showCaptions" label="showCaptions" hint="showCaptionsHint" />;
}

/**
 * Settings > Subtitles: whether they show, then their look for both players (C6), with a preview
 * that follows every change at once.
 */
export function SubtitlesSection(props: SectionProps) {
  const { settings, update } = props;
  const { t } = useTranslation(['player', 'settings']);
  // The slider's position while it moves; saved when the drag or key press ends.
  const [draftPosition, setDraftPosition] = useState<number | null>(null);
  const saved = styleFromSettings(settings);
  const style = draftPosition === null ? saved : { ...saved, position: draftPosition };
  return (
    <SettingsSection title={t('settings:sectionSubtitles')} testId="settings-subtitles">
      <SettingsGroup>
        <CaptionsRow {...props} />
        <SettingsBlock className="py-6">
          <div className="mx-auto w-full max-w-xl">
            <SubtitlePreview style={style} />
          </div>
        </SettingsBlock>
        <SettingsRow label={t('subtitleStyle.size')} description={t('subtitleStyle.sizeHint')}>
          {({ id, describedBy }) => (
            <SizeChoice tone="page" id={id} describedBy={describedBy} value={style.size} onChange={(subtitleSize) => void update({ subtitleSize })} />
          )}
        </SettingsRow>
        <SettingsRow label={t('subtitleStyle.color')} description={t('subtitleStyle.colorHint')}>
          {({ id, describedBy }) => (
            <ColorChoice tone="page" id={id} describedBy={describedBy} value={style.color} onChange={(subtitleColor) => void update({ subtitleColor })} />
          )}
        </SettingsRow>
        <SettingsRow label={t('subtitleStyle.background')} description={t('subtitleStyle.backgroundHint')}>
          {({ id, describedBy }) => (
            <BackgroundChoice
              tone="page"
              id={id}
              describedBy={describedBy}
              value={style.background}
              color={style.color}
              onChange={(subtitleBackground) => void update({ subtitleBackground })}
            />
          )}
        </SettingsRow>
        <SettingsRow label={t('subtitleStyle.position')} description={t('subtitleStyle.positionHint')}>
          {({ id, describedBy }) => (
            <PositionSlider
              tone="page"
              id={id}
              describedBy={describedBy}
              value={saved.position}
              onPreview={setDraftPosition}
              onCommit={(subtitlePosition) => {
                setDraftPosition(null);
                if (subtitlePosition !== saved.position) void update({ subtitlePosition });
              }}
            />
          )}
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  );
}
