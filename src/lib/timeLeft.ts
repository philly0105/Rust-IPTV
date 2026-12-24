/**
 * How long something runs or has left, as a person says it: "48m", "1h 48m left". Whole minutes,
 * never under one, so nothing on air ever has "0m left".
 */

import type { TFunction } from 'i18next';

import { formatDurationParts } from './duration';

/** Minutes as the language writes a length of time ("1h 48m", "1 Std. und 48 Min."). */
export function minutesText(minutes: number, t: TFunction, language: string): string {
  const whole = Math.max(1, Math.round(minutes));
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  return formatDurationParts(hours > 0 ? { hours, minutes: rest } : { minutes: rest }, {
    locale: language,
    t: (key, vars) => t(`vod:${key}`, vars),
  });
}

/** "1h 48m left". */
export function timeLeftText(minutes: number, t: TFunction, language: string): string {
  return t('common:timeLeft', { time: minutesText(minutes, t, language) });
}
