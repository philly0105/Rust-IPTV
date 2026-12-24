import { Play, SkipForward, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Episode } from '@/api/types';
import { Button, CARD_ART, CARD_ROOT, IconButton, WideArt, cn, useScaledPx } from '@/ui';

import { episodeCode } from '../../lib/format';

/** The still's width at 100 % scale: 7.5rem. */
const STILL = 112;

/**
 * While an episode plays: the one after it, at the foot of the moving picture. A press goes on to it at
 * once. The rest of the season is right below, so it names no more than one.
 */
export function UpNextCard({ next, onPlay }: { next: Episode; onPlay: () => void }) {
  const { t } = useTranslation('vod');
  const width = useScaledPx(STILL);
  const code = episodeCode(next.season, next.episode);
  return (
    <button
      type="button"
      onClick={onPlay}
      aria-label={`${t('upNext')}: ${code} ${next.title}`}
      className={cn(CARD_ROOT, 'flex max-w-[min(23rem,100%)] items-center gap-3.5 rounded-[1.125rem] bg-deep p-2 pe-5 text-start hover:bg-surface-2 motion-safe:transition-colors')}
      data-testid="vod-up-next"
    >
      <span className={cn(CARD_ART, 'block aspect-video shrink-0 rounded-md bg-surface-2')} style={{ width }}>
        <WideArt title={next.title || code} wide={next.posterUrl} sourceId={next.seriesRef.sourceId} width={width} />
      </span>
      <span className="grid min-w-0 flex-1">
        <span className="text-body-sm text-fg-muted">{t('upNext')}</span>
        <span dir="auto" className="line-clamp-2 text-match-parent text-ui leading-5 font-semibold text-fg">
          {next.title}
        </span>
      </span>
    </button>
  );
}

export const AUTOPLAY_SECONDS = 8;

/**
 * When an episode has ended and the player has none of its own to go on to: counts down to the next one
 * and plays it. With autoplay off it only offers it, and the cross stops it.
 */
export function NextEpisodeCard({
  next,
  autoplay,
  onPlay,
  onDismiss,
}: {
  next: Episode;
  autoplay: boolean;
  onPlay: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation('vod');
  const [left, setLeft] = useState(AUTOPLAY_SECONDS);
  const play = useRef(onPlay);
  play.current = onPlay;

  useEffect(() => {
    if (!autoplay) return;
    if (left <= 0) {
      play.current();
      return;
    }
    const h = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(h);
  }, [autoplay, left]);

  const code = episodeCode(next.season, next.episode);
  return (
    <div className="flex w-96 max-w-full flex-wrap items-center gap-3 rounded-[1.125rem] bg-deep py-3 ps-5 pe-3">
      {/* VL-next-episode-live: the live region says it once (the countdown's start); the number that
          ticks every second is hidden from screen readers. */}
      <span role="status" aria-live="polite" className="sr-only">
        {`${autoplay ? t('nextEpisodeIn', { seconds: AUTOPLAY_SECONDS }) : t('nextEpisode')}: ${code} ${next.title}`}
      </span>
      <SkipForward aria-hidden size={18} className="shrink-0 text-fg-muted" />
      <div aria-hidden className="grid min-w-0 flex-1">
        <span className="text-body-sm text-fg-muted tabular">{autoplay ? t('nextEpisodeIn', { seconds: left }) : t('nextEpisode')}</span>
        <span dir="auto" className="truncate text-match-parent text-ui font-semibold text-fg">
          {next.title}
        </span>
      </div>
      <Button size="sm" variant="primary" icon={<Play aria-hidden size={14} className="fill-current" />} onClick={onPlay}>
        {t('playNow')}
      </Button>
      <IconButton size="sm" label={t('cancelAutoplay')} icon={<X aria-hidden size={16} />} onClick={onDismiss} />
    </div>
  );
}
