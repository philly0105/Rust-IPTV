import { Settings as SettingsIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { isDesktop } from '@/api/transport';
import { containsWords, SETTING_TARGETS, SETTINGS_SECTIONS } from '@/shell/settingTargets';
import { SectionHeader, buttonClass } from '@/ui';

/** Most settings listed for one query. */
const SETTING_ROWS = 5;

export interface SettingRow {
  key: string;
  title: string;
  to: string;
  detail: string | undefined;
}

/**
 * Settings whose names or keywords match the query: the palette's settings rows, for the phone, where
 * the palette has no way in, and for whoever searched here. The sections ("Settings: Playback") and the
 * single settings ("Interface size", opening the group that holds it), names first, then keywords.
 */
export function useSettingMatches(query: string, enabled: boolean): readonly SettingRow[] {
  const { t, i18n } = useTranslation(['shell', 'settings', 'player']);
  return useMemo(() => {
    if (!enabled || !query) return [];
    const en = i18n.getFixedT('en', ['shell', 'settings', 'player']);
    const cap = (section: string) => `${section[0]!.toUpperCase()}${section.slice(1)}`;
    const sectionName = (section: string) => t(`settings:section${cap(section)}`);
    const words = (list: string) => list.split(',').map((w) => w.trim());
    const all = [
      ...SETTINGS_SECTIONS.filter((section) => isDesktop || section !== 'players').map((section) => ({
        key: `settings.${section}`,
        title: t('settingsSection', { section: sectionName(section) }),
        to: `/settings/${section}`,
        detail: undefined as string | undefined,
        keywords: [section, ...words(t(`settings${cap(section)}Keywords`)), ...words(en(`settings${cap(section)}Keywords`))].join(' '),
      })),
      ...SETTING_TARGETS.filter((s) => isDesktop || s.section !== 'players').map((s) => ({
        key: `setting.${s.id}`,
        title: t(s.label),
        to: `/settings/${s.section}#${s.id}`,
        detail: sectionName(s.section),
        keywords: [en(s.label), ...s.keywords].join(' '),
      })),
    ];
    const named = all.filter((r) => containsWords(r.title, query));
    const found = all.filter((r) => !named.includes(r) && containsWords(`${r.title} ${r.keywords}`, query));
    return [...named, ...found].slice(0, SETTING_ROWS);
  }, [query, enabled, t, i18n]);
}

export function SettingsMatches({ rows }: { rows: readonly SettingRow[] }) {
  const { t } = useTranslation('shell');
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="search-settings" data-testid="search-settings">
      <SectionHeader id="search-settings" title={t('navSettings')} />
      <ul className="mt-2 flex flex-wrap gap-2">
        {rows.map((r) => (
          <li key={r.key} className="min-w-0 max-w-full">
            <Link to={r.to} className={buttonClass('secondary', 'md', 'max-w-full')}>
              <SettingsIcon aria-hidden size={16} className="shrink-0 text-fg-muted" />
              <span dir="auto" className="min-w-0 truncate">
                {r.title}
              </span>
              {r.detail && (
                <span dir="auto" className="min-w-0 shrink-[2] truncate font-normal text-fg-muted">
                  {r.detail}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
