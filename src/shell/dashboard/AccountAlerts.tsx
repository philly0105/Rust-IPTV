import { CircleAlert, TriangleAlert, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useRpcQuery } from '@/api/query';
import type { Source } from '@/api/types';
import { DEFAULT_SETTINGS } from '@/api/types';
import { expiryAlerts, loadDismissed, loadLastAlerts, saveDismissed, saveLastAlerts, type ExpiryAlert } from '@/features/sources/lib/account';
import { absoluteTime, relativeTime } from '@/features/sources/lib/format';

import { IconButton, buttonClass, cn } from '@/ui';

import { useKeepFocus } from './keepFocus';

/**
 * account: subscriptions that expired or expire within `accountExpiryWarnDays`, one row per
 * source above the dashboard rails. Each row links to the source's subscription details and
 * can be dismissed; a dismissal holds for that expiry date only, so a renewal that is about
 * to run out again warns again. Those of last time are there from the start: coming in a moment
 * later, they would push every row down under a press.
 */
export function AccountAlerts({ sources }: { sources: readonly Source[] }) {
  const { t, i18n } = useTranslation('shell');
  const lang = i18n.language;
  const settings = useRpcQuery('settings.get', undefined, { staleTime: Infinity });
  const warnDays = settings.data?.accountExpiryWarnDays ?? DEFAULT_SETTINGS.accountExpiryWarnDays;
  const hasAccounts = sources.some((s) => s.kind !== 'm3u');
  const wanted = hasAccounts && warnDays > 0;
  // Waits for the settings: with warnings off there is nothing to ask.
  const statuses = useRpcQuery('account.statusAll', undefined, { enabled: wanted && settings.isSuccess });
  const [last] = useState(loadLastAlerts);
  const [dismissed, setDismissed] = useState(loadDismissed);

  const byId = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);
  const known = useMemo(() => {
    const at = { dismissed: new Set<string>(), sourceIds: new Set(byId.keys()) };
    if (statuses.data) return expiryAlerts(statuses.data, { ...at, warnDays });
    return settings.data && !wanted ? [] : expiryAlerts(last, { ...at, warnDays: Infinity });
  }, [statuses.data, settings.data, wanted, warnDays, last, byId]);
  const settled = !!statuses.data || (!!settings.data && !wanted);
  useEffect(() => {
    if (settled) saveLastAlerts(known);
  }, [settled, known]);
  const alerts = known.filter((a) => !dismissed.has(a.key));
  const list = useRef<HTMLElement>(null);
  // Dismissing one with the keyboard goes on to the next.
  const keepFocus = useKeepFocus((_, at) => {
    const buttons = list.current?.querySelectorAll<HTMLElement>('[data-testid="account-alert-dismiss"]') ?? [];
    return buttons[Math.min(Math.max(at, 0), buttons.length - 1)];
  });
  if (alerts.length === 0) return null;

  const dismiss = (a: ExpiryAlert) => {
    const next = new Set(dismissed).add(a.key);
    saveDismissed(next);
    setDismissed(next);
  };

  return (
    // The page gutter, as the hero copy and every rail use it (SH-alerts-gutter).
    <section ref={list} {...keepFocus} aria-label={t('accountAlertsLabel')} className="mx-(--page-gutter) flex flex-col gap-2" data-testid="account-alerts">
      {alerts.map((a) => {
        const name = byId.get(a.sourceId)?.name ?? '';
        const expired = a.state.kind === 'expired';
        const Icon = expired ? CircleAlert : TriangleAlert;
        const title =
          a.state.kind === 'expired'
            ? t('accountAlertExpiredTitle', { name })
            : t('accountAlertExpiringTitle', { name, when: relativeTime(a.state.expDate, lang) ?? '' });
        const date = absoluteTime(a.state.expDate, lang);
        return (
          <div
            key={a.key}
            // On a phone the button goes under the words, which would have a column of two words beside it.
            className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 rounded-2xl bg-deep/72 py-3 ps-5 pe-3 inset-ring inset-ring-edge max-sm:ps-4 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] sm:gap-x-2 sm:py-2"
            data-testid="account-alert"
            data-kind={a.state.kind}
            data-source-id={a.sourceId}
          >
            <Icon aria-hidden size={20} className={cn('sm:me-2', expired ? 'text-danger' : 'text-warning')} />
            <div className="flex min-w-0 flex-col gap-x-3 gap-y-0.5 lg:flex-row lg:items-baseline">
              <p id={`${a.key}-title`} className="text-body font-semibold text-fg" dir="auto" title={date}>
                {title}
              </p>
              <p className="text-body-sm text-fg-muted">{expired ? t('accountAlertExpiredBody') : t('accountAlertExpiringBody')}</p>
            </div>
            <Link
              to={`/sources?account=${encodeURIComponent(a.sourceId)}`}
              className={buttonClass('secondary', 'sm', 'max-sm:col-start-2 max-sm:row-start-2 max-sm:justify-self-start')}
              aria-describedby={`${a.key}-title`}
              data-testid="account-alert-open"
            >
              {t('accountAlertOpen')}
            </Link>
            <IconButton
              label={t('accountAlertDismiss', { name })}
              icon={<X aria-hidden size={16} />}
              size="sm"
              variant="ghost"
              onClick={() => dismiss(a)}
              className="max-sm:col-start-3 max-sm:row-start-1"
              data-testid="account-alert-dismiss"
            />
          </div>
        );
      })}
    </section>
  );
}
