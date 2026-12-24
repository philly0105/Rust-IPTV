/** Every channel that shows a game, to take another than the best one. */

import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { Dialog } from '../deps';
import type { StreamContext } from '../hooks/useStreamContext';
import type { StreamMatch } from '../lib/match';
import { matchUp } from '../lib/say';
import type { Game } from '../lib/types';
import { StreamList } from './StreamList';

export function ChannelsDialog({
  game,
  streams,
  loading,
  ctx,
  playing,
  onClose,
}: {
  /** Null while closed. */
  game: Game | null;
  streams: readonly StreamMatch[] | undefined;
  loading: boolean;
  ctx: StreamContext;
  playing: boolean;
  onClose(): void;
}) {
  const { t } = useTranslation('sports');
  // The last one stays while the dialog leaves.
  const last = useRef({ game, streams });
  if (game) last.current = { game, streams };
  const shown = last.current.game;
  const title = shown ? matchUp(shown, t) : '';
  // Something plays: the dialog has done its work.
  const closing = useMemo<StreamContext>(
    () => ({
      ...ctx,
      watch: (...args) => ctx.watch(...args).then(onClose),
      replay: (...args) => ctx.replay(...args).then(onClose),
    }),
    [ctx, onClose],
  );
  return (
    <Dialog open={game !== null} onClose={onClose} size="lg" title={t('gameChannels')} description={<bdi>{title}</bdi>} testId="sports-channels">
      {shown ? <StreamList game={shown} title={title} streams={last.current.streams} loading={loading} ctx={closing} playing={playing} /> : null}
    </Dialog>
  );
}
