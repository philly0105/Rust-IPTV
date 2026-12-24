import { AlertTriangle, ExternalLink, RotateCcw, Square, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useInRouterContext } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import type { Settings } from '@/api/types';
import { Button, buttonClass, IconButton } from '@/ui/Button';

import { cn } from '../cn';
import { bindExternalEvents, PLAYER_SETTINGS_PATH, stopExternalPlayback } from '../external';
import { useMediaStore } from '../media';
import { usePlayerStore, type PlayerState } from '../store';
import { usePlayerSettings } from '../useSettings';

const PLAYER_NAMES = { mpv: 'mpv', vlc: 'VLC' } as const;

type Session = Partial<Pick<PlayerState, 'status' | 'error' | 'externalPlayer'>> & { title?: string };
const NO_SESSION: Session = {};
/** What the store says of the item it handed to MPV or VLC. The built-in player's steps re-render nothing here. */
const selectSession = (s: PlayerState): Session =>
  s.mode === 'external' && s.source ? { title: s.source.title, status: s.status, error: s.error, externalPlayer: s.externalPlayer } : NO_SESSION;

/** Hands what the session is about to the same player again, one that did not start or that was closed on it. */
function openAgain(): Promise<void> {
  const { source, queue, play } = usePlayerStore.getState();
  return source ? play(source, { mode: 'external', queue }) : Promise.resolve();
}

/**
 * A strip while MPV or VLC plays outside the app, in the bottom strip's look: what is playing, and how
 * to stop it or open it again. A player that did not start says why here, whichever page asked for it.
 * Rendered once by the shell layout; hidden when no external player runs.
 */
export function ExternalPlaybackFooter({ className }: { className?: string }) {
  const { t } = useTranslation('player');
  const runs = useMediaStore((s) => s.externalRuns);
  const session = usePlayerStore(useShallow(selectSession));
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [stopping, setStopping] = useState(false);
  // What the pressed button said: it stays, busy and with the focus, while the player opens.
  const [pressed, setPressed] = useState<string>();
  const inRouter = useInRouterContext();
  // `showExternalBar` (default true) lets the user hide this footer entirely, though not a failure.
  const settings = usePlayerSettings() as (Settings & { showExternalBar?: boolean }) | null;

  useEffect(() => bindExternalEvents(), []);

  const held = session.title !== undefined;
  const failed = session.status === 'error';
  const opening = session.status === 'loading';
  // The last player started, unless another start came after it: that one has no event of its own yet.
  const run = failed || opening ? undefined : runs[runs.length - 1];
  if (settings?.showExternalBar === false && !failed) return null;
  if ((!run && !held) || (run && dismissed === run.startedAt)) return null;
  const title = run?.title ?? session.title;
  const player = PLAYER_NAMES[run?.player ?? session.externalPlayer ?? 'mpv'];
  const Icon = failed ? AlertTriangle : ExternalLink;
  const again = failed ? t('retry') : t('externalReopen', { player });

  return (
    <div
      role={failed ? 'alert' : 'status'}
      data-testid="external-footer"
      data-state={failed ? 'failed' : undefined}
      className={cn(
        'flex min-h-16 items-center gap-4 border-t border-divider bg-deep px-(--page-gutter) py-2 text-ui text-fg room-wash motion-safe:animate-fade-in max-md:flex-wrap max-md:gap-y-2',
        className,
      )}
    >
      <span aria-hidden className={cn('flex size-11 shrink-0 items-center justify-center rounded-control bg-active', failed && 'text-warning')}>
        <Icon size={20} />
      </span>
      <p className="min-w-0 leading-snug max-md:flex-1">
        <span dir="auto" className="block truncate text-match-parent font-semibold" title={title}>
          {title}
        </span>
        <span className="flex items-center gap-2 text-sm text-fg-muted">
          {failed ? t('externalFailed') : t(opening ? 'externalOpening' : 'externalPlaying', { player })}
          {run && runs.length > 1 && <span className="rounded-control bg-active px-2 text-caption tabular-nums">{runs.length}</span>}
        </span>
      </p>
      {failed ? (
        // The core's own words, which name what is missing.
        <span dir="auto" className="ms-auto line-clamp-3 min-w-0 text-sm break-words text-fg-muted max-md:order-last max-md:ms-0 max-md:basis-full">
          {session.error}
        </span>
      ) : (
        <span className="ms-auto hidden min-w-0 truncate text-sm text-fg-muted md:inline">{t('externalStopHint', { player })}</span>
      )}
      {failed && inRouter && (
        <Link to={PLAYER_SETTINGS_PATH} className={buttonClass('ghost', 'sm')}>
          {t('shell:settingsSection', { section: t('shell:settingsPlayers') })}
        </Link>
      )}
      {held && (pressed || !opening) && (
        <Button
          size="sm"
          variant={failed ? 'primary' : 'secondary'}
          icon={<RotateCcw size={14} aria-hidden />}
          loading={!!pressed}
          onClick={() => {
            setPressed(again);
            void openAgain().finally(() => setPressed(undefined));
          }}
        >
          {pressed ?? again}
        </Button>
      )}
      {!failed && (
        <Button
          size="sm"
          icon={<Square size={14} className="fill-current" aria-hidden />}
          loading={stopping}
          onClick={() => {
            setStopping(true);
            void stopExternalPlayback().finally(() => setStopping(false));
          }}
        >
          {t('externalStop', { player })}
        </Button>
      )}
      {(run || failed) && (
        <IconButton
          label={t('dismiss')}
          icon={<X size={20} aria-hidden />}
          onClick={() => (run ? setDismissed(run.startedAt) : usePlayerStore.getState().stop())}
          className="-ms-2"
        />
      )}
    </div>
  );
}
