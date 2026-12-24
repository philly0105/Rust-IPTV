import { useTranslation } from 'react-i18next';

import type { GroupRegion } from '@/features/live/lib/groupRegion';

import { itemLanguage, languageName } from '../../lib/language';
import { Pick } from './Pick';

/**
 * The language a provider files its categories under, as Live's picker for the countries of its groups.
 * Closed it reads the tag alone, "FR".
 */
export function LanguagePick({ regions, value, onPick }: { regions: readonly GroupRegion[]; value: string | null; onPick(tag: string | null): void }) {
  const { t, i18n } = useTranslation('vod');
  // The tag's language in the app's own ("SE · Swedish"); one that no name is known for stays as the provider wrote it.
  const named = (tag: string) => {
    const lang = itemLanguage('', `${tag} |`);
    const name = lang ? languageName(lang, i18n.language, (g) => t(`languageGroup_${g}`)) : tag;
    return name === tag ? tag : `${tag} · ${name}`;
  };
  return (
    <Pick
      label={t('detailLanguage')}
      value={value ?? ''}
      on={value !== null}
      options={[{ value: '', label: t('allLanguages') }, ...regions.map((r) => ({ value: r.tag, label: r.tag === value ? r.tag : `${named(r.tag)} (${r.groups})` }))]}
      onPick={(v) => onPick(v || null)}
      testId="vod-category-region"
    />
  );
}
