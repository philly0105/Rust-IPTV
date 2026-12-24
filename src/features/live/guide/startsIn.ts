import type { TFunction } from 'i18next';

import { formatDurationParts } from '@/lib/duration';

import { MINUTE } from '../lib/epgTime';

/** How long until a programme starts, in whole minutes rounded up ("2h 40m"; days and hours from a day). */
export function startsIn(leftMs: number, lang: string, t: TFunction): string {
  const mins = Math.max(1, Math.ceil(leftMs / MINUTE));
  const parts = mins >= 24 * 60 ? { days: Math.floor(mins / (24 * 60)), hours: Math.floor(mins / 60) % 24 } : { hours: Math.floor(mins / 60), minutes: mins % 60 };
  return formatDurationParts(parts, { locale: lang, t: (key, vars) => t(key, { ns: 'vod', ...vars }) });
}
