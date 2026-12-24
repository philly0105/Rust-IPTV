import { Lock } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { plainChannelName } from '@/lib/channelName';
import { Ident } from '@/shell/Ident';
import { Poster } from '@/ui/Poster';

import { cn } from '../../cn';
import { isLockedZap, usePlayerStore } from '../../store';
import { usePlayerSettings } from '../../useSettings';
import { ConnectingNotice } from '../InlinePlayer';
import { useOnAir } from '../onAir';
import { useReconnectLabel } from '../ReconnectNotice';

/** From channel to channel the last picture stays up for this long before the words come over it. */
const HELD_MS = 400;

/**
 * While something opens: whose picture is coming, by name, over its poster or its channel's own
 * card, with a line that moves until it is there. A slow start and a stream being picked up again
 * say so here too.
 */
export function Opening({ low }: { low: boolean }) {
  const { t } = useTranslation('player');
  const status = usePlayerStore((s) => s.status);
  const loading = status === 'loading';
  const source = usePlayerStore((s) => s.source);
  const locked = usePlayerStore((s) => isLockedZap(s.source));
  const strip = usePlayerSettings()?.stripCountryPrefix;
  const reconnecting = useReconnectLabel();
  const { info } = useOnAir(loading);
  const seen = useRef(false);
  const [due, setDue] = useState(false);
  useEffect(() => {
    if (!loading) {
      if (status === 'playing' || status === 'paused') seen.current = true;
      setDue(false);
      return;
    }
    if (!seen.current) {
      setDue(true);
      return;
    }
    const id = setTimeout(() => setDue(true), HELD_MS);
    return () => clearTimeout(id);
  }, [loading, status]);
  if (!loading || !due || !source) return null;
  const isChannel = !!source.isLive || !!source.catchupProgramStart;
  const name = isChannel ? plainChannelName(source.title, strip) : source.title;
  const sourceId = source.ref?.sourceId;
  return (
    <div data-testid="opening" className="player-chrome pointer-events-none absolute inset-0 z-[7] flex flex-col items-center justify-center gap-4 bg-black/60 px-6 text-center motion-safe:animate-fade-in">
      {!low &&
        (locked ? (
          <Lock size={32} aria-hidden />
        ) : isChannel ? (
          <span className="relative block aspect-video h-28 overflow-hidden rounded-lg">
            <Ident name={name} logo={info?.logoUrl ?? source.posterUrl} number={info?.number} sourceId={sourceId} />
          </span>
        ) : (
          <Poster src={source.posterUrl} sourceId={sourceId} alt="" label={name} rounded="lg" className="h-40" eager />
        ))}
      <p role="status" dir="auto" className={cn('line-clamp-2 max-w-xl font-semibold text-balance text-fg', low ? 'text-ui' : 'text-title-sm')}>
        {reconnecting ?? t('opening', { name })}
      </p>
      <span aria-hidden className="player-wait" />
      <ConnectingNotice source={source} compact={false} inFlow />
    </div>
  );
}
