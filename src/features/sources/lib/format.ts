/** Locale-aware number and relative-time helpers (no date-fns locale bundles needed). */

import { dateTimeFormat, intlLocale, numberFormat, relativeTimeFormat } from '@/lib/intl';
import { formatCount } from '@/lib/numbers';

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];

export function relativeTime(iso: string | undefined, lang: string, now: number = Date.now()): string | undefined {
  if (!iso) return undefined;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return undefined;
  const diff = Math.round((t - now) / 1000);
  const abs = Math.abs(diff);
  let rtf: Intl.RelativeTimeFormat;
  try {
    rtf = relativeTimeFormat(intlLocale(lang), { numeric: 'auto' });
  } catch {
    rtf = relativeTimeFormat('en', { numeric: 'auto' });
  }
  for (const [unit, secs] of UNITS) {
    if (abs >= secs) return rtf.format(Math.round(diff / secs), unit);
  }
  return rtf.format(0, 'second');
}

export function absoluteTime(iso: string | undefined, lang: string): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  try {
    return dateTimeFormat(intlLocale(lang), { dateStyle: 'medium', timeStyle: 'short' }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

/** The day alone: "Mar 3, 2027". */
export function formatDate(iso: string | undefined, lang: string): string | undefined {
  const at = iso ? new Date(iso) : undefined;
  if (!at || Number.isNaN(at.getTime())) return undefined;
  try {
    return dateTimeFormat(intlLocale(lang), { dateStyle: 'medium' }).format(at);
  } catch {
    return at.toLocaleDateString();
  }
}

/**
 * "12 hours", "7 days" in the UI language, without plural keys. Through the formatter cache
 * (P2-BOOT-4): the Sources page's two source dialogs format the auto-refresh hint on every render
 * while closed, and the refresh settings once per choice.
 */
export function formatUnit(value: number, unit: 'hour' | 'day', lang: string): string {
  try {
    return numberFormat(intlLocale(lang), { style: 'unit', unit, unitDisplay: 'long' }).format(value);
  } catch {
    return numberFormat('en', { style: 'unit', unit, unitDisplay: 'long' }).format(value);
  }
}

/**
 * A count in a source card's column: compact from 10,000 ("57K"), so a big account's numbers keep
 * their columns apart; exact below. Callers give the exact count to screen readers and the tooltip.
 */
export function formatStatCount(n: number, lang: string): string {
  if (n < 10_000) return formatCount(n, lang);
  try {
    return numberFormat(intlLocale(lang), { notation: 'compact' }).format(n);
  } catch {
    return formatCount(n, lang);
  }
}

// Lives in @/lib/numbers so the shell's entry chunk can format counts without this whole module.
export { formatCount } from '@/lib/numbers';
