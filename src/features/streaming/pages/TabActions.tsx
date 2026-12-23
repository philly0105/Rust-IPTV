/**
 * The tab's own controls at the end of the top bar: the language menu and the "Groups in this tab"
 * button. Both live in the shell header's `actions`, so every page of the tab carries them.
 */

import { Check, Languages, Layers } from 'lucide-react';
import { lazy, Suspense, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { ServiceId } from '@/api/types';
import { IconButton, Menu, type MenuItem } from '@/ui';

import { useServiceGroups } from '../hooks/queries';
import { langToRemember, setServiceLang, useLanguageNamer, useTabLanguage } from './shared';

const GroupsSheet = lazy(async () => ({ default: (await import('./GroupsSheet')).GroupsSheet }));

export function TabActions({ service }: { service: ServiceId }) {
  const { t } = useTranslation('streaming');
  const [groupsOpen, setGroupsOpen] = useState(false);
  return (
    <div className="flex items-center gap-1" data-svc-page="tab-actions">
      <LanguageMenu service={service} />
      <IconButton variant="ghost" label={t('groupsButton')} icon={<Layers aria-hidden size={18} />} onClick={() => setGroupsOpen(true)} data-testid="streaming-groups-button" />
      {groupsOpen && (
        <Suspense fallback={null}>
          <GroupsSheet service={service} open={groupsOpen} onClose={() => setGroupsOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}

/**
 * English (the default while English only is on), All languages, then each language the tab's
 * groups carry. The choice is remembered per tab and reaches every query of the tab; a choice
 * other than what the app-wide setting gives says so in the menu.
 */
export function LanguageMenu({ service }: { service: ServiceId }) {
  const { t } = useTranslation('streaming');
  const name = useLanguageNamer();
  const { effective, lang, englishOnly } = useTabLanguage(service);
  const groups = useServiceGroups(service);

  const choices = useMemo(() => {
    const seen = new Set<string>();
    for (const g of groups.data ?? []) {
      if (g.hidden || g.excluded || g.contentType === 'live' || !g.lang || g.lang === 'en') continue;
      seen.add(g.lang);
    }
    // The tab's current choice stays listed even when its groups have gone.
    if (effective !== 'en' && effective !== 'all') seen.add(effective);
    const rest = [...seen].map((code) => ({ code, label: name(code) })).sort((a, b) => a.label.localeCompare(b.label));
    return [
      { code: 'en', label: name('en') },
      { code: 'all', label: name('all') },
      ...rest,
    ];
  }, [groups.data, effective, name]);

  const items: MenuItem[] = choices.map((c) => ({
    id: `lang-${c.code}`,
    label:
      c.code === effective ? (
        <>
          {c.label}
          <span className="sr-only"> {t('languageCurrent')}</span>
        </>
      ) : (
        c.label
      ),
    icon: c.code === effective ? <Check aria-hidden size={16} /> : <span aria-hidden className="inline-block size-4" />,
    onSelect: () => setServiceLang(service, langToRemember(c.code, englishOnly)),
  }));
  if (lang !== undefined) {
    items.push({ id: 'lang-sep', type: 'separator' });
    items.push({
      id: 'lang-differs',
      label: (
        <span className="flex max-w-64 flex-col gap-0.5 whitespace-normal">
          <span>{t('languageFollowsSetting')}</span>
          <span className="text-xs text-fg-muted">{englishOnly ? t('languageDiffersOn') : t('languageDiffersOff')}</span>
        </span>
      ),
      onSelect: () => setServiceLang(service, undefined),
    });
  }

  const current = name(effective);
  return (
    <Menu
      items={items}
      label={t('languageMenuLabel', { language: current })}
      tooltip={t('languageMenuLabel', { language: current })}
      align="end"
      triggerClassName="inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-fg-muted hover:bg-hover hover:text-fg"
      trigger={
        <span className="inline-flex items-center gap-1.5" data-testid="streaming-language-trigger" data-differs={lang !== undefined || undefined}>
          <Languages aria-hidden size={18} />
          <span className="hidden max-w-32 truncate sm:inline">{current}</span>
          {lang !== undefined && <span aria-hidden className="size-1.5 rounded-full bg-accent-solid" />}
        </span>
      }
    />
  );
}
