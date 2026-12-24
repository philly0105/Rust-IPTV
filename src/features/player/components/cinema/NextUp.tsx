import { Play } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { Poster } from '@/ui/Poster';

import { cn } from '../../cn';
import { focusIfPlayerOwnsFocus } from '../../format';
import { useMediaStore } from '../../media';
import { cancelUpNext, playUpNextNow } from '../../store';
import { glassButton } from '../glassButton';
import { useUpNextCountdown } from '../stripState';

/**
 * The next episode in the last seconds of this one, where the actions were: its picture, how soon
 * it starts, Play now and Cancel. `small`: words and buttons on one line, for a low window.
 */
export function NextUp({ small }: { small: boolean }) {
  const { t } = useTranslation('player');
  const next = useUpNextCountdown();
  const posterUrl = useMediaStore((s) => s.upNext?.source.posterUrl);
  const sourceId = useMediaStore((s) => s.upNext?.source.ref?.sourceId);
  const playNow = useRef<HTMLButtonElement>(null);
  const due = !!next;
  // Only when the player has the focus: a page's own list must not lose it to an episode's end.
  useEffect(() => {
    if (due) focusIfPlayerOwnsFocus(playNow.current);
  }, [due]);
  if (!next) return null;
  return (
    <div
      role="status"
      aria-label={t('nextEpisode')}
      data-testid="up-next"
      className="cine-plate pointer-events-auto relative flex w-96 max-w-full shrink-0 items-center gap-4 overflow-hidden rounded-lg p-3 motion-safe:animate-pop-in"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        cancelUpNext();
      }}
    >
      {!small && <Poster src={posterUrl} sourceId={sourceId} alt="" label={next.series ?? next.lead} rounded="md" className="w-20 shrink-0" eager />}
      <div className={cn('min-w-0 flex-1', small && 'flex items-center gap-3')}>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-fg-muted tabular">{t('nextEpisodeIn', { count: next.left })}</p>
          <p dir="auto" data-testid="up-next-title" className="truncate text-body font-semibold text-match-parent" title={next.name}>
            {next.lead}
          </p>
          {next.series && !small && (
            <p dir="auto" data-testid="up-next-series" className="truncate text-sm text-fg-muted text-match-parent">
              {next.series}
            </p>
          )}
        </div>
        <div className={cn('flex shrink-0 gap-2', !small && 'mt-3')}>
          <button ref={playNow} type="button" data-ctl="play-now" onClick={playUpNextNow} className={glassButton('primary', 'sm')}>
            <Play className="fill-current" aria-hidden />
            {t('playNow')}
          </button>
          <button type="button" data-ctl="cancel-next" onClick={cancelUpNext} className={glassButton('secondary', 'sm')}>
            {t('cancel')}
          </button>
        </div>
      </div>
      <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.75 bg-white/16">
        <span className="block h-full bg-accent-solid motion-safe:transition-[width] motion-safe:duration-300" style={{ width: `${next.progress * 100}%` }} />
      </span>
    </div>
  );
}
