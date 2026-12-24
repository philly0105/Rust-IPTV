import { Lock, Moon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { EpgProgram } from '@/api/types';
import { formatClock, formatDay, localDayDiff, ms } from '@/features/live/lib/epgTime';
import { plainChannelName } from '@/lib/channelName';
import { intlLocale, listSeparator } from '@/lib/intl';
import { Billing } from '@/ui/Billing';

import { cn } from '../../cn';
import { fetchDescription } from '../../nowNext';
import { openPanel } from '../../panel';
import { sleepLeftText } from '../../sleepReadout';
import { useSleepTimer } from '../../sleepTimer';
import { isLockedZap, usePlayerStore } from '../../store';
import { usePlayerSettings } from '../../useSettings';
import { PlayerChannelName, TitleLogo } from '../lazyParts';
import { useClock, useOnAir } from '../onAir';

/** The first words the guide says about what is on now. */
function useDescription(program: EpgProgram | undefined): string | undefined {
  const ref = usePlayerStore((s) => (s.source?.isLive ? s.source.ref : undefined));
  const key = program && ref ? `${ref.sourceId}|${ref.itemId}|${program.start}` : undefined;
  const [found, setFound] = useState<{ key: string; text: string | undefined }>();
  useEffect(() => {
    if (!key || !ref || !program) return;
    let stale = false;
    void fetchDescription(ref, program).then((text) => {
      if (!stale) setFound({ key, text });
    });
    return () => {
      stale = true;
    };
    // `ref` and `program` are what `key` names.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return found?.key === key ? found?.text : program?.description?.trim() || undefined;
}

/** "Sleep timer, 28:12 left" while one runs; a press opens its choices. */
function SleepFact() {
  const { t } = useTranslation('player');
  const target = useSleepTimer((s) => s.target);
  const endsAt = useSleepTimer((s) => s.endsAt);
  const now = useClock(!!target, 1000);
  if (!target) return null;
  return (
    <button
      type="button"
      data-ctl="sleep"
      onClick={() => openPanel('more')}
      className="pointer-events-auto inline-flex items-center gap-1.5 rounded-sm font-medium hover:underline"
    >
      <Moon size={14} aria-hidden />
      <span className="tabular">{endsAt === null ? t('sleepChipWaiting') : t('sleepChipLabel', { time: sleepLeftText(endsAt, now) })}</span>
    </button>
  );
}

/**
 * What is on, billed like a film, at the start of the foot: a channel's programme with what follows
 * it, a title with its episode. The words let the pointer through to the picture.
 */
export function NowPlaying({ failed, oneLine }: { failed: boolean; oneLine: boolean }) {
  const { t, i18n } = useTranslation('player');
  const lang = i18n.language;
  const title = usePlayerStore((s) => s.source?.title);
  const subtitle = usePlayerStore((s) => s.source?.subtitle);
  const posterUrl = usePlayerStore((s) => s.source?.posterUrl);
  const ref = usePlayerStore((s) => s.source?.ref);
  const isLive = usePlayerStore((s) => !!s.source?.isLive);
  const airedAt = usePlayerStore((s) => (s.source?.isLive ? undefined : s.source?.catchupProgramStart));
  const locked = usePlayerStore((s) => isLockedZap(s.source));
  const strip = usePlayerSettings()?.stripCountryPrefix;
  const { info, current, upcoming, asking, now } = useOnAir();
  const description = useDescription(current);
  if (title === undefined) return null;

  const isChannel = isLive || airedAt !== undefined;
  const channelName = isChannel ? plainChannelName(title, strip) : title;
  const programme = isLive ? current?.title : isChannel ? subtitle : undefined;
  const billed = programme ?? channelName;
  // A channel without its programme is its own headline: the line over it has the number alone.
  const number = info?.number;
  // A film's line is its year, which providers write in the name as well.
  const lead = isLive ? description : airedAt ? airedText(airedAt, now, lang, t) : subtitle && !billed.includes(subtitle) ? subtitle : undefined;
  const next = isLive && upcoming && !locked ? t('nextAt', { time: formatClock(ms(upcoming.start), intlLocale(lang)), title: upcoming.title }) : undefined;
  const noGuide = isLive && !current && !upcoming && !asking && !locked && !failed;
  return (
    <div data-testid="now-playing" className={cn('grid min-w-0 flex-1 gap-2.5 [text-shadow:0_1px_0.5rem_rgb(0_0_0/0.35)]', oneLine ? 'max-w-[26rem]' : 'max-w-[44rem]')}>
      {isChannel && !oneLine && ref && (
        <p className="flex min-w-0 items-center gap-3 text-ui font-medium text-fg-muted">
          <TitleLogo channel={ref} posterUrl={posterUrl} />
          {programme !== undefined && <PlayerChannelName title={title} className="min-w-0 font-semibold text-fg" testId="now-playing-channel" />}
          {number !== undefined && <span className="shrink-0 tabular">{t('channelNumber', { number })}</span>}
          {locked && (
            <span data-testid="zap-locked" className="inline-flex shrink-0 items-center gap-1.5">
              <Lock size={16} aria-hidden />
              {t('zapLocked')}
            </span>
          )}
        </p>
      )}
      <Billing as="h2" text={billed} scale={oneLine ? 0.42 : 0.62} data-testid="player-title" className={cn(oneLine && 'line-clamp-1')} />
      {!oneLine && (
        <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-0.5 text-ui leading-6 text-fg-muted">
          {lead && (
            <p dir="auto" data-testid="player-subtitle" className="line-clamp-1 max-w-full font-semibold text-fg text-match-parent">
              {lead}
            </p>
          )}
          {next && (
            <p dir="auto" data-testid="player-next" className="line-clamp-1 max-w-full text-match-parent">
              {next}
            </p>
          )}
          {noGuide && <p>{t('zapNoGuide')}</p>}
          <SleepFact />
        </div>
      )}
      {oneLine && (lead || next) && (
        <p dir="auto" className="-mt-2 truncate text-sm text-fg-muted text-match-parent">
          {[programme !== undefined ? channelName : undefined, lead ?? next].filter(Boolean).join(listSeparator(lang))}
        </p>
      )}
    </div>
  );
}

/** When a catch-up programme aired: "Today, 8:00 PM", "Mon, Dec 21, 8:00 PM". */
function airedText(start: string, now: number, lang: string, t: (key: string) => string): string {
  const at = ms(start);
  const locale = intlLocale(lang);
  const day = localDayDiff(at, now) === 0 ? t('live:archiveToday') : formatDay(at, locale);
  return `${day}${listSeparator(lang)}${formatClock(at, locale)}`;
}
