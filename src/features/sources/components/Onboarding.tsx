import { ChevronRight, DatabaseBackup, KeyRound, ListVideo, Router, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import type { SourceKind } from '@/api/types';
import { Badge, SHEET, buttonClass, cn } from '@/ui';

const KINDS: { kind: SourceKind; icon: LucideIcon; title: string; body: string; needs: string }[] = [
  { kind: 'xtream', icon: KeyRound, title: 'onboardXtreamTitle', body: 'onboardXtreamBody', needs: 'onboardXtreamNeeds' },
  { kind: 'm3u', icon: ListVideo, title: 'onboardM3uTitle', body: 'onboardM3uBody', needs: 'onboardM3uNeeds' },
  { kind: 'stalker', icon: Router, title: 'onboardStalkerTitle', body: 'onboardStalkerBody', needs: 'onboardStalkerNeeds' },
];

/** What needs a source, for someone the bar's Live, Movies or Shows sent here (`/sources?for=`). */
const LEAD_FOR: Partial<Record<string, string>> = { live: 'onboardLeadLive', movies: 'onboardLeadMovies', series: 'onboardLeadSeries' };

export function leadFor(section: string | null, t: (key: string) => string): string | undefined {
  const key = LEAD_FOR[section ?? ''];
  return key && t(key);
}

/**
 * The three kinds of source, one row each, for someone who knows which one they have: its name,
 * what it gives, and what the provider has to have sent. Xtream comes first and is marked as the
 * most common, since most providers sell that login. A narrow row leaves the sentence on what the
 * kind is to screen readers, so all three fit on a phone.
 */
export function SourceKindRows({ onPick, className }: { onPick: (kind: SourceKind) => void; className?: string }) {
  const { t } = useTranslation('sources');
  return (
    <ul className={cn(SHEET, 'divide-y divide-divider', className)}>
      {KINDS.map(({ kind, icon: Icon, title, body, needs }) => (
        <li key={kind} className="group/row">
          <button
            type="button"
            onClick={() => onPick(kind)}
            data-testid={`onboard-${kind}`}
            className="flex min-h-17 w-full items-center gap-4 px-5 py-3 text-start group-first/row:rounded-t-sheet group-last/row:rounded-b-sheet hover:bg-hover focus-visible:outline-offset-[-3px] active:bg-active motion-safe:transition-colors @2xl:px-8"
          >
            <Icon aria-hidden size={22} className="shrink-0 text-fg-muted" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <span className="text-body font-semibold text-fg">{t(title)}</span>
                {kind === 'xtream' ? <Badge>{t('onboardMostCommon')}</Badge> : null}
              </span>
              <span className="sr-only text-body-sm text-fg-muted @2xl:not-sr-only">{t(body)}</span>
              <span className="text-body-sm text-fg-muted @2xl:hidden">{t(needs)}</span>
            </span>
            <span className="hidden w-64 shrink-0 flex-col gap-0.5 @2xl:flex">
              <span className="text-caption text-fg-subtle">{t('onboardYouNeed')}</span>
              <span className="text-body-sm text-fg">{t(needs)}</span>
            </span>
            <ChevronRight aria-hidden size={20} className="shrink-0 text-fg-subtle rtl:-scale-x-100" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** "Moving from another install?" and the way there. */
export function BackupHint({ className }: { className?: string }) {
  const { t } = useTranslation('sources');
  return (
    <p className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 text-body-sm text-fg-muted', className)}>
      {t('onboardBackupLead')}
      <Link to="/settings/backup" className={buttonClass('secondary', 'sm')}>
        <DatabaseBackup aria-hidden size={16} />
        {t('onboardBackupLink')}
      </Link>
    </p>
  );
}

/** Under the box while there is no source: the same thing by kind, and the way back in for someone with a backup. */
export function Onboarding({ onPick }: { onPick: (kind: SourceKind) => void }) {
  const { t } = useTranslation('sources');
  return (
    <section aria-labelledby="sources-onboarding-title" className="flex flex-col gap-4" data-testid="sources-onboarding">
      <h2 id="sources-onboarding-title" className="text-title text-fg">
        {t('addSourceLead')}
      </h2>
      <SourceKindRows onPick={onPick} />
      <BackupHint className="mt-2 px-1" />
    </section>
  );
}
