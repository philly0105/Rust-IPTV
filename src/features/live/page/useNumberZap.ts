import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import { rpc } from '@/api/transport';
import type { Channel } from '@/api/types';
import { hideZapBanner } from '@/features/player/zapBanner';
import { errorDescription, useToast } from '@/ui';

import type { ZapFeedback } from '../components/DigitOsd';
import { useDigitEntry } from '../hooks/useDigitEntry';

/** How long "No channel 99" stands. */
const MISSING_MS = 2000;

export interface NumberZap {
  /** What the readout says: the digits so far, or that no channel has the number. */
  readout: ZapFeedback | null;
  digit(key: string): void;
  /** Plays the channel with this number, as the remote asks for it. */
  select(number: number): void;
}

/** A channel by its number, typed on the page or sent by the remote. */
export function useNumberZap({ sourceId, radio, play }: { sourceId: string; radio: boolean; play(channel: Channel): void }): NumberZap {
  const { t } = useTranslation('live');
  const { toast } = useToast();
  const [readout, setReadout] = useState<ZapFeedback | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const missing = useCallback((number: number) => {
    clearTimeout(timer.current);
    hideZapBanner();
    setReadout({ kind: 'missing', number });
    timer.current = setTimeout(() => setReadout(null), MISSING_MS);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  const select = useCallback(
    async (number: number) => {
      try {
        // The number belongs to the page: a station's number never tunes the TV channel that has it too.
        const channel = await rpc('catalog.channelByNumber', { sourceId, number, contentType: radio ? 'radio' : 'live' });
        if (!channel) {
          missing(number);
          return;
        }
        // The player's banner names what it tuned to: the readout just goes.
        clearTimeout(timer.current);
        setReadout(null);
        play(channel);
      } catch (err) {
        missing(number);
        toast({ title: t('zapFailed'), description: errorDescription(err), variant: 'error' });
      }
    },
    [sourceId, radio, missing, play, t, toast],
  );

  // The highest number, asked once digits are typed: a number that no longer one can extend is
  // tuned at once instead of waiting for the next digit.
  const [used, setUsed] = useState(false);
  const top = useRpcQuery(
    'catalog.channels',
    { sourceId, radio: radio || undefined, query: { offset: 0, limit: 1, sort: 'number', dir: 'desc' } },
    { enabled: !!sourceId && used, staleTime: 5 * 60_000 },
  );
  const highest = top.data ? (top.data.items[0]?.number ?? 0) : undefined;
  const entry = useDigitEntry((n) => void select(n), undefined, highest, missing);
  useEffect(() => {
    if (!entry.buffer) return;
    clearTimeout(timer.current);
    // The banner that follows the zap comes to the same corner.
    hideZapBanner();
    setReadout({ kind: 'typing', digits: entry.buffer });
  }, [entry.buffer]);

  const { push } = entry;
  const digit = useCallback(
    (key: string) => {
      setUsed(true);
      push(key);
    },
    [push],
  );
  return { readout, digit, select };
}
