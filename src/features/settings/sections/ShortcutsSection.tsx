import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useShortcutList } from '@/shell';
import { ShortcutColumns, shortcutReference } from '@/shell/ShortcutOverlay';

import { SettingsBlock, SettingsNote, SettingsSection } from '../components';
import type { SectionProps } from './types';

/** Settings > Keyboard shortcuts: the ? overlay's whole reference, on a page of its own. */
export function ShortcutsSection(_props: SectionProps) {
  const { t } = useTranslation('settings');
  // The reference names its keys as the shell does.
  const { t: tShell } = useTranslation('shell');
  const registered = useShortcutList();
  const groups = useMemo(() => shortcutReference(registered, tShell), [registered, tShell]);
  return (
    <SettingsSection title={t('sectionShortcuts')} testId="settings-shortcuts">
      <SettingsNote>{t('shortcutsNote')}</SettingsNote>
      <SettingsBlock className="pb-0">
        <ShortcutColumns groups={groups} />
      </SettingsBlock>
    </SettingsSection>
  );
}
