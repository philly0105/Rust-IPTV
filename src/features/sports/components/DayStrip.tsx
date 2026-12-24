/**
 * The day picker: chips over the Eastern dates ESPN files games under, a week back and a week ahead:
 * Yesterday, Today and Tomorrow by name, the others by weekday and date, in the UI language. The
 * kit's tabs scroll sideways with faded edges and take arrows, Home and End; the picked day sits in
 * the middle, with the days either side of it in view, and the strip starts on a whole day rather
 * than half a label.
 */

import type { TFunction } from 'i18next';
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { ChipRow, FilterChip, Tabs, cn, intlLocale, motionOff } from '../deps';

const DAY_MS = 86_400_000;

function utcOf(day: string): number {
  const [y = NaN, m = NaN, d = NaN] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Midday of `day` on the viewer's calendar, so the formatter names that date whatever the zone. */
function localNoon(day: string): number {
  const [y = NaN, m = NaN, d = NaN] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 12).getTime();
}

/**
 * Scrolls a strip that is wider than its box so the picked tab sits in the middle. The kit only
 * keeps a picked tab clear of the faded edge, which on a phone opened the strip with Today at its
 * end and Tomorrow, the likeliest next pick, cut off. Physical coordinates, so RTL works as is.
 *
 * The middle is then rounded to the nearest tab's edge at the box's left, so the strip starts on a
 * whole day: centred exactly, it cut the first and last labels mid-word at 1024 and 1280 px
 * ("ct 22"), which read as a layout fault even under the fade. The picked tab moves at most half
 * a tab off the middle; the far edge keeps the kit's fade to show the strip goes on. In a box hardly
 * wider than a day (a phone with a filter's chip beside the strip) the nearest edge is the picked
 * tab's own, which would lie under the fade: there it is centred exactly.
 */
function centreTab(list: HTMLElement, smooth: boolean) {
  const tab = list.querySelector<HTMLElement>(':scope > :is([aria-selected=true],[aria-pressed=true])');
  if (!tab || list.scrollWidth - list.clientWidth <= 1) return;
  const box = list.getBoundingClientRect();
  const r = tab.getBoundingClientRect();
  if (box.width <= 0) return;
  const want = r.left + r.width / 2 - box.width / 2;
  let edge = want;
  let nearest: HTMLElement = tab;
  let best = Infinity;
  for (const t of list.querySelectorAll<HTMLElement>(':scope > button')) {
    const left = t.getBoundingClientRect().left;
    if (Math.abs(left - want) < best) {
      best = Math.abs(left - want);
      edge = left;
      nearest = t;
    }
  }
  if (nearest === tab) edge = want;
  const by = edge - box.left;
  if (Math.abs(by) < 1) return;
  if (smooth && !motionOff() && typeof list.scrollBy === 'function') list.scrollBy({ left: by, behavior: 'smooth' });
  else list.scrollLeft += by;
}

const formatters = new Map<string, { weekday: Intl.DateTimeFormat; date: Intl.DateTimeFormat; full: Intl.DateTimeFormat }>();

function formattersFor(lang: string) {
  let f = formatters.get(lang);
  if (!f) {
    // The app's language codes are not all Intl's (Moroccan Arabic formats as Arabic).
    const locale = intlLocale(lang);
    f = {
      weekday: new Intl.DateTimeFormat(locale, { weekday: 'short' }),
      date: new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }),
      full: new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'long', day: 'numeric' }),
    };
    formatters.set(lang, f);
  }
  return f;
}

/** What a day is called next to today, or null for one that goes by its weekday and date. */
function nearName(day: string, today: string, t: TFunction<'sports'>): string | null {
  const diff = Math.round((utcOf(day) - utcOf(today)) / DAY_MS);
  return diff === 0 ? t('today') : diff === -1 ? t('yesterday') : diff === 1 ? t('tomorrow') : null;
}

/** A day in one short piece, where it stands alone: "Today", "Fri Dec 25". */
export function useDayNames(today: string): (day: string) => string {
  const { t, i18n } = useTranslation('sports');
  const lang = i18n.language;
  return useCallback(
    (day) => {
      const f = formattersFor(lang);
      const at = localNoon(day);
      return nearName(day, today, t) ?? `${f.weekday.format(at)} ${f.date.format(at)}`;
    },
    [today, t, lang],
  );
}

export function DayStrip({
  days,
  value,
  today,
  onChange,
  panelIdPrefix,
  className,
}: {
  /** 'YYYY-MM-DD' Eastern dates, oldest first. */
  days: readonly string[];
  value: string;
  today: string;
  onChange(day: string): void;
  panelIdPrefix: string;
  className?: string;
}) {
  const { t, i18n } = useTranslation('sports');
  const lang = i18n.language;
  const boxRef = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  // On opening, and on every pick after it: the first jump is instant, a pick glides where motion is
  // welcome. From a one-shot observer, as the kit's own reveal, so it runs after the browser's layout
  // and after that reveal, and the strip opens centred in its first frame.
  useLayoutEffect(() => {
    const list = boxRef.current?.querySelector<HTMLElement>('[role=tablist]');
    if (!list) return;
    const smooth = opened.current && !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    opened.current = true;
    if (typeof ResizeObserver === 'undefined') return centreTab(list, smooth);
    const ro = new ResizeObserver(() => {
      ro.disconnect();
      centreTab(list, smooth);
    });
    ro.observe(list);
    return () => ro.disconnect();
  }, [value, days]);
  // When the strip's box changes width (on a phone, a filter chip beside it turned on shows its name),
  // the picked day is put back in the middle rather than left under the fade.
  useLayoutEffect(() => {
    const list = boxRef.current?.querySelector<HTMLElement>('[role=tablist]');
    if (!list || typeof ResizeObserver === 'undefined') return;
    let width = -1;
    const ro = new ResizeObserver(([entry]) => {
      const next = Math.round(entry?.contentRect.width ?? 0);
      if (width >= 0 && next !== width) centreTab(list, false);
      width = next;
    });
    ro.observe(list);
    return () => ro.disconnect();
  }, []);
  const items = useMemo(() => {
    const f = formattersFor(lang);
    return days.map((day) => {
      const at = localNoon(day);
      const near = nearName(day, today, t);
      return {
        id: day,
        label: (
          <span className="flex items-baseline gap-1.5" title={f.full.format(at)}>
            <span>{near ?? f.weekday.format(at)}</span>
            {/* Not drawn between the two, but it keeps the tab's name "Fri Oct 25", not "FriOct 25". */}{' '}
            <span className={near ? 'sr-only' : 'text-body-sm font-normal text-fg-subtle tabular-nums in-aria-selected:text-current'}>{f.date.format(at)}</span>
          </span>
        ),
      };
    });
  }, [days, today, t, lang]);
  return (
    <div ref={boxRef} data-testid="sports-days" className={cn('min-w-0', className)}>
      <Tabs
        items={items}
        value={value}
        onChange={onChange}
        label={t('days')}
        panelIdPrefix={panelIdPrefix}
      />
    </div>
  );
}

/** The same days as plain chips, for a sheet that has them beside the strip's own tabs. */
export function DayChips({ days, value, today, onChange }: { days: readonly string[]; value: string; today: string; onChange(day: string): void }) {
  const { t } = useTranslation('sports');
  const dayName = useDayNames(today);
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (row.current) centreTab(row.current, false);
  }, []);
  return (
    <ChipRow ref={row} role="group" aria-label={t('days')}>
      {days.map((d) => (
        <FilterChip key={d} pressed={d === value} onClick={() => onChange(d)}>
          {dayName(d)}
        </FilterChip>
      ))}
    </ChipRow>
  );
}
