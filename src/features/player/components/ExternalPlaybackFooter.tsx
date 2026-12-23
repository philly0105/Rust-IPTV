import { ExternalLink, Square, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Settings } from '@/api/types';
import { Button, IconButton } from '@/ui/Button';

import { cn } from '../cn';
import { bindExternalEvents, stopExternalPlayback } from '../external';
import { useMediaStore } from '../media';
import { usePlayerStore } from '../store';
import { usePlayerSettings } from '../useSettings';

const PLAYER_NAMES = { mpv: 'mpv', vlc: 'VLC' } as const;

/**
 * A strip while MPV or VLC plays outside the app, in the bottom strip's look: what is playing and how to stop it.
 * Rendered once by the shell layout; hidden when no external player runs.
 */
export function ExternalPlaybackFooter({ className }: { className?: string }) {
  const { t } = useTranslation('player');
  const runs = useMediaStore((s) => s.externalRuns);
  const mode = usePlayerStore((s) => s.mode);
  // Only an external player's status shows here: the built-in player's steps (a zap's loading and
  // playing) do not re-render the shell's footer.
  const status = usePlayerStore((s) => (s.mode === 'external' ? s.status : undefined));
  const pending = usePlayerStore((s) => (s.mode === 'external' ? s.source : undefined));
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [stopping, setStopping] = useState(false);
  // `showExternalBar` (default true) lets the user hide this footer entirely.
  const settings = usePlayerSettings() as (Settings & { showExternalBar?: boolean }) | null;

  useEffect(() => bindExternalEvents(), []);

  const latest = runs[runs.length - 1];
  // Before the started event arrives, show the launch from the store.
  const shown = latest ?? (mode === 'external' && pending && status !== 'error' ? { player: null, title: pending.title, startedAt: 0 } : undefined);
  if (settings?.showExternalBar === false) return null;
  if (!shown || (latest && dismissed === latest.startedAt)) return null;
  const name = shown.player ? PLAYER_NAMES[shown.player] : 'mpv';

  return (
    <div
      role="status"
      className={cn(
        'flex min-h-16 items-center gap-4 border-t border-divider bg-deep px-(--page-gutter) py-2 text-ui text-fg room-wash motion-safe:animate-fade-in',
        className,
      )}
    >
      <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-control bg-active">
        <ExternalLink size={20} />
      </span>
      <p className="min-w-0 leading-snug">
        <span className="block truncate font-semibold" title={shown.title}>
          {shown.title}
        </span>
        <span className="flex items-center gap-2 text-sm text-fg-muted">
          {t('externalPlaying', { player: name })}
          {runs.length > 1 && <span className="rounded-control bg-active px-2 text-caption tabular-nums">{runs.length}</span>}
        </span>
      </p>
      <span className="ms-auto hidden min-w-0 truncate text-sm text-fg-muted md:inline">{t('externalStopHint', { player: name })}</span>
      <Button
        size="sm"
        className="max-md:ms-auto"
        icon={<Square size={14} className="fill-current" aria-hidden />}
        loading={stopping}
        onClick={() => {
          setStopping(true);
          void stopExternalPlayback().finally(() => setStopping(false));
        }}
      >
        {t('externalStop', { player: name })}
      </Button>
      {latest && <IconButton label={t('dismiss')} icon={<X size={20} aria-hidden />} onClick={() => setDismissed(latest.startedAt)} className="-ms-2" />}
    </div>
  );
}
