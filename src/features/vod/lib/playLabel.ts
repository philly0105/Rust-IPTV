import type { TFunction } from 'i18next';

import { timeLeftText } from '@/lib/timeLeft';

import type { TitleAtHand } from '../hooks/useStartTitle';
import { episodeCode } from './format';

/** What Play does for a title: "Play", "Play S1 E3", "Resume · 42 min left". `t` reads the vod texts. */
export function playLabel(start: TitleAtHand['start'], t: TFunction<'vod'>, language: string): string {
  const code = start?.season !== undefined && start.episode !== undefined ? episodeCode(start.season, start.episode) : undefined;
  return [
    [start?.resume ? t('resume') : t('play'), code].filter(Boolean).join(' '),
    start?.resume && start.minutesLeft && !code ? timeLeftText(start.minutesLeft, t, language) : undefined,
  ]
    .filter(Boolean)
    .join(' · ');
}
