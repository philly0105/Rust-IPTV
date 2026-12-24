/** The lines of /downloads: a transfer (how far it got, or what it waits for) and a finished file. */

import { k } from '../lib/keys';
import { Activity, ArrowUpToLine, Download as DownloadIcon, FolderOpen, Gauge, MonitorPlay, Pause, Play, RotateCcw, Trash2, X } from 'lucide-react';
import { memo, type CSSProperties } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import type { Download, Source } from '@/api/types';
import type { MenuEntry } from '@/features/live/components/ContextMenu';
import { dateTimeFormat, intlLocale } from '@/lib/intl';
import { cn } from '@/ui/cn';

import { ChannelLogo, Kbd, Poster, useBusyButtons, useMediaQuery, useRowHeight, useScaledPx } from '../deps';
import { etaSeconds, formatBytes, formatDuration, formatSpeed, formatSpeedLimit, percentOf } from '../lib/format';
import { useLiveProgress, useLiveStats } from '../lib/progress';
import { downloadNames, type QueueAction } from '../lib/queue';
import { countsText, latestNote, noteText, servedByOf, type NameOf } from '../lib/transferText';
import { Facts } from './Facts';
import { LINE_HEIGHT, LINE_POSTER, LINE_SPACING, LineButton, SavedLine } from './SavedLine';

/** Tailwind's `sm` breakpoint. */
export const SM_QUERY = '(min-width: 40rem)';

/** What three lines of small text take of a line at 100 %: the facts, and two for the detail. */
const THREE_LINES = 52;

/** Needs a hand: it stopped, and its line says why. */
const stopped = (d: Pick<Download, 'status'>) => d.status === 'failed' || d.status === 'canceled';

/**
 * A line's height at the UI scale and density. A failed download gives its reason two lines: the advice
 * in it is what the line is for, and a tooltip never shows on touch. On a phone every line has two, so
 * that "Waits until playback from this source stops" is not cut to "Wait...".
 */
export function useDownloadHeights(): (d: Pick<Download, 'status'>) => number {
  const wide = useMediaQuery(SM_QUERY);
  const line = useRowHeight(LINE_HEIGHT, LINE_SPACING);
  const reason = useRowHeight(94, 94 - THREE_LINES);
  const phone = useRowHeight(104, 104 - THREE_LINES);
  return (d) => (!wide ? phone : stopped(d) ? reason : line);
}

const ICONS: Record<QueueAction, typeof Pause> = {
  pause: Pause,
  // Not the play triangle: on a list of films that reads as "watch it".
  resume: DownloadIcon,
  cancel: X,
  retry: RotateCcw,
  remove: Trash2,
  reveal: FolderOpen,
  next: ArrowUpToLine,
};

/** The key for an action on the line the keyboard is at (DownloadsPage), told with its button or in the menu. */
const SHORTCUT_KEYS: Partial<Record<QueueAction, string>> = { pause: 'p', resume: 'p', retry: 'r', cancel: 'x', reveal: 'o', remove: 'delete' };

/** What moves bytes or waits to: a speed limit applies to it. */
const TRANSFER = new Set<Download['status']>(['downloading', 'queued', 'paused']);

/** The speed a transfer is held to, in words: a limit of its own, or the default it follows. */
function speedText(d: Download, globalRateLimitBps: number, t: TFunction<'library'>, lang: string): string {
  const limit = d.rateLimitBps ?? globalRateLimitBps;
  const speed = limit === 0 ? t('speedUnlimited') : formatSpeedLimit(limit, lang);
  return d.rateLimitBps === undefined ? t('speedInherited', { speed }) : speed;
}

export interface DownloadMenuOptions {
  /** What can be done with it (actionsFor); the first is its line's button, so the menu leaves it out. */
  actions: readonly QueueAction[];
  busy: boolean;
  globalRateLimitBps: number;
  t: TFunction<'library'>;
  lang: string;
  onAction: (action: QueueAction, d: Download) => void;
  onPlayCatchup: (d: Download) => void;
  onSpeedLimit: (d: Download) => void;
  onDetails: (d: Download) => void;
}

/** The menu of a transfer's line. */
export function downloadMenu(d: Download, { actions, busy, globalRateLimitBps, t, lang, onAction, onPlayCatchup, onSpeedLimit, onDetails }: DownloadMenuOptions): MenuEntry[] {
  const transfer = TRANSFER.has(d.status);
  const key = (a: QueueAction) => SHORTCUT_KEYS[a] && { hint: <Kbd combo={SHORTCUT_KEYS[a]} size="sm" /> };
  return [
    // An archived programme can be watched while it is still on its way.
    ...(transfer && d.ref.contentType === 'live' && d.episodeId?.startsWith('catchup:')
      ? [{ id: 'watch', label: t('actionWatchCatchup'), icon: <MonitorPlay size={16} aria-hidden />, disabled: busy, onSelect: () => onPlayCatchup(d) }]
      : []),
    ...(d.status === 'downloading' ? [{ id: 'details', label: t('detailsAction'), icon: <Activity size={16} aria-hidden />, onSelect: () => onDetails(d) }] : []),
    ...(transfer
      ? [{ id: 'speed', label: t('actionSpeed'), icon: <Gauge size={16} aria-hidden />, hint: speedText(d, globalRateLimitBps, t, lang), onSelect: () => onSpeedLimit(d) }]
      : []),
    { id: 'rule', type: 'separator' as const },
    ...actions.slice(1).map((a) => {
      const Icon = ICONS[a];
      return {
        id: a,
        label: t(k('action', a)),
        icon: <Icon size={16} aria-hidden />,
        disabled: busy,
        danger: a === 'remove' || a === 'cancel',
        ...key(a),
        onSelect: () => onAction(a, d),
      };
    }),
  ];
}

/**
 * How far a transfer got: a plain track with the fill and, while bytes move, a needle at its end. The
 * fill is light only then; a paused or waiting one is grey, so one glance finds what is running. With no
 * percent the track stays empty, unless `indeterminate` (a transfer of unknown size) sweeps a segment
 * across it; with reduced motion that segment is a faint full-width wash, so it never reads as 25 %.
 */
export function DialProgress({ percent, tone, label, indeterminate = false }: { percent: number | undefined; tone: 'accent' | 'muted' | 'danger'; label: string; indeterminate?: boolean }) {
  const fill = tone === 'accent' ? 'bg-accent-mark' : tone === 'danger' ? 'bg-danger/70' : 'bg-fg-subtle/50';
  return (
    <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="relative block h-1 w-full overflow-hidden rounded-full bg-surface-3">
      {percent === undefined ? (
        indeterminate ? (
          <span
            aria-hidden
            data-testid="dial-indeterminate"
            className={cn(
              'absolute inset-y-0 start-0 w-1/3 rounded-full motion-safe:animate-indeterminate rtl:-scale-x-100',
              'motion-reduce:inset-x-0 motion-reduce:w-auto motion-reduce:opacity-30',
              fill,
            )}
          />
        ) : null
      ) : (
        // One full-width layer slid in from the start edge: the fill and its needle move together with
        // `translate`, which the compositor animates. A width would lay out every line 4 times a second.
        <span
          aria-hidden
          data-testid="dial-fill"
          className={cn(
            'absolute inset-0 rounded-full',
            'translate-x-[calc(var(--dial)*1%_-_100%)] rtl:translate-x-[calc(100%_-_var(--dial)*1%)]',
            'motion-safe:transition-[translate] motion-safe:duration-300',
            fill,
          )}
          style={{ '--dial': percent } as CSSProperties}
        >
          {tone === 'accent' && percent > 0 && percent < 100 && <span aria-hidden data-testid="dial-needle" className="absolute -end-px inset-y-0 w-0.5 rounded-full bg-fg" />}
        </span>
      )}
    </span>
  );
}

/** LINE_POSTER's width on the 15 px root. */
const POSTER_PX = 45;

function Artwork({ download: d }: { download: Download }) {
  const width = useScaledPx(POSTER_PX);
  // An archived programme has its channel's logo, which a poster's frame would cut.
  if (d.ref.contentType === 'live') return <ChannelLogo src={d.posterUrl} name={d.title} sourceId={d.ref.sourceId} size={width} className="shrink-0" />;
  return (
    <span className={LINE_POSTER}>
      <Poster src={d.posterUrl} sourceId={d.ref.sourceId} alt="" label={d.title} aspect="poster" rounded="sm" width={width} />
    </span>
  );
}

/** What a queued row waits for: its turn, playback or a free connection on its source, or the provider. */
function waitingDetail(d: Download, t: TFunction<'library'>, lang: string): string {
  const w = d.waiting;
  const at = w?.until ? Date.parse(w.until) : NaN;
  const time = Number.isNaN(at) ? undefined : dateTimeFormat(intlLocale(lang), { hour: 'numeric', minute: '2-digit' }).format(at);
  switch (w?.reason) {
    case 'playback':
      return t('waitingForPlayback');
    case 'connection':
      return time ? t('waitingForConnectionAt', { time }) : t('waitingForConnection');
    case 'provider':
      return time ? t('waitingForProvider', { time }) : t('waitingForSlot');
    default:
      return t('waitingForSlot');
  }
}

export interface DownloadRowProps {
  /** The persisted row; the live transfer sample comes from the progress store. */
  download: Download;
  source: Source | undefined;
  /** The page mixes sources: each row names its own. When every row shares one, none does. */
  showSource?: boolean;
  actions: readonly QueueAction[];
  busy: boolean;
  /** The row is the list's keyboard tab stop: its buttons come after it in the Tab order. */
  tabbable?: boolean;
  onAction: (action: QueueAction, d: Download) => void;
  /** Opens the menu with everything but the first action. */
  onMenu?: (d: Download, pos: { x: number; y: number }) => void;
  /** A source's name by id, for "From <source>" and the note line (mirrors are other sources). */
  nameOf?: NameOf;
}

function DownloadRowImpl({ download: d, source, showSource = true, actions, busy, tabbable = false, onAction, onMenu, nameOf }: DownloadRowProps) {
  const { t, i18n } = useTranslation('library');
  const progress = useLiveProgress(d);
  const stats = useLiveStats(d);
  const busyButton = useBusyButtons(busy);
  const wide = useMediaQuery(SM_QUERY);
  const lang = i18n.language;
  const pct = percentOf(progress.bytesDownloaded, progress.totalBytes);
  const running = d.status === 'downloading';
  const names = downloadNames(d);
  const nameFor: NameOf = nameOf ?? ((id) => (id === d.ref.sourceId && source ? source.name : t('sourceRemoved')));
  const size = progress.totalBytes
    ? t('bytesOf', { done: formatBytes(progress.bytesDownloaded, lang), total: formatBytes(progress.totalBytes, lang) })
    : progress.bytesDownloaded > 0
      ? formatBytes(progress.bytesDownloaded, lang)
      : '';

  let detail: string;
  // The transfer's latest note (a mirror dropped, a probe refused): status in a quieter tone, never an error.
  let note = '';
  if (running) {
    const servedBy = servedByOf(d, stats);
    const eta = etaSeconds(progress.bytesDownloaded, progress.totalBytes, progress.bytesPerSecond);
    detail = progress.bytesPerSecond
      ? [
          formatSpeed(progress.bytesPerSecond, lang),
          eta !== undefined ? t('etaLeft', { time: formatDuration(eta, { locale: lang, t: (key, vars) => i18n.t(`vod:${key}`, vars) }) }) : '',
          countsText(t, progress.connections, progress.sources),
          servedBy ? t('transferServedBy', { name: nameFor(servedBy) }) : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : t('stalled');
    const latest = latestNote(stats);
    note = latest ? noteText(t, latest, nameFor) : '';
  } else if (d.status === 'queued') detail = waitingDetail(d, t, lang);
  else if (d.status === 'paused') detail = t('pausedHint');
  else if (d.status === 'failed') detail = d.errorMessage ?? t('failedHint');
  else detail = t('canceledHint');

  const over = stopped(d);
  const [first] = actions;
  const Icon = first && ICONS[first];
  return (
    <SavedLine
      testId="download-row"
      entryKey={`d-${d.id}`}
      contentType={d.ref.contentType}
      data-download-id={d.id}
      data-status={d.status}
      name={names.title}
      title={<span className="block truncate">{names.title}</span>}
      picture={<Artwork download={d} />}
      facts={[
        names.subtitle && <span title={names.subtitle}>{names.subtitle}</span>,
        showSource && <span data-testid="download-source">{source?.name ?? t('sourceRemoved')}</span>,
        // A limit of its own is worth saying; the default, on every line, is not.
        TRANSFER.has(d.status) && d.rateLimitBps !== undefined && (
          <span data-testid="download-speed-limit">{`${t('speedOverride')} ${speedText(d, 0, t, lang)}`}</span>
        ),
        over && size,
      ]}
      foot={
        over ? (
          <span className={cn('mt-0.5 line-clamp-2 text-caption', d.status === 'failed' ? 'text-danger' : 'text-fg-muted')} title={detail} data-testid="download-detail">
            {detail}
          </span>
        ) : (
          <span className="mt-1.5 grid gap-1">
            <DialProgress percent={pct} tone={running ? 'accent' : 'muted'} indeterminate={running && pct === undefined} label={t('progressFor', { title: names.title })} />
            <span className={cn('tabular text-caption text-fg-muted', wide ? 'truncate' : 'line-clamp-2')}>
              <Facts
                parts={[
                  pct !== undefined && <span className="font-semibold text-fg">{`${pct}%`}</span>,
                  size,
                  <span key="detail" title={note ? `${detail} · ${note}` : detail} data-testid="download-detail">
                    {detail}
                    {note && ' · '}
                    {note && (
                      <span className="text-fg-subtle" data-testid="download-note">
                        {note}
                      </span>
                    )}
                  </span>,
                ]}
              />
            </span>
          </span>
        )
      }
      action={
        first &&
        Icon && (
          <LineButton
            icon={<Icon size={16} aria-hidden />}
            aria-label={t(k('action', first) + 'Aria', { title: names.title })}
            shortcut={SHORTCUT_KEYS[first]}
            tabbable={tabbable}
            // One width for Pause and Resume, so that neither the bar nor the menu moves when one becomes the other.
            className="sm:min-w-28"
            data-action={first}
            {...busyButton(first, () => onAction(first, d))}
          >
            {t(k('action', first))}
          </LineButton>
        )
      }
      tabbable={tabbable}
      onMenu={onMenu && ((pos) => onMenu(d, pos))}
    />
  );
}

export const DownloadRow = memo(DownloadRowImpl);

export interface FinishedRowProps {
  download: Download;
  /** Named when the page mixes sources. */
  source?: Source | undefined;
  busy: boolean;
  tabbable?: boolean;
  onPlay: (d: Download) => void;
  onRedownload: (d: Download) => void;
}

/**
 * A finished download under the queue: where it ended up, so that the one who started it finds it here,
 * with Play (or Download again when its file is gone). A press leads to its page in My videos.
 */
function FinishedRowImpl({ download: d, source, busy, tabbable = false, onPlay, onRedownload }: FinishedRowProps) {
  const { t, i18n } = useTranslation('library');
  const lang = i18n.language;
  const names = downloadNames(d);
  const missing = d.fileAvailable === false;
  const at = Date.parse(d.completedAt ?? d.updatedAt);
  const wide = useMediaQuery(SM_QUERY);
  return (
    <SavedLine
      testId="finished-row"
      entryKey={`d-${d.id}`}
      contentType={d.ref.contentType}
      data-download-id={d.id}
      data-status={d.status}
      name={names.title}
      title={<span className="block truncate">{names.title}</span>}
      picture={<Artwork download={d} />}
      facts={[names.subtitle && <span title={names.subtitle}>{names.subtitle}</span>, source?.name]}
      foot={
        // On a phone the file name has a line of its own.
        <span className={cn('mt-0.5 min-w-0 text-caption text-fg-muted', wide ? 'flex' : 'grid')}>
          {d.fileName && <FileName name={d.fileName} path={d.filePath} alone={!wide} />}
          <span className="tabular shrink-0">
            <Facts
              parts={[
                missing && <span className="text-warning">{t('fileMissing')}</span>,
                formatBytes(d.totalBytes ?? d.bytesDownloaded, lang),
                !Number.isNaN(at) && dateTimeFormat(intlLocale(lang), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(at),
              ]}
            />
          </span>
        </span>
      }
      openLabel={t('showInMyVideosAria', { title: names.title })}
      to={`/my-videos/${d.id}`}
      tabbable={tabbable}
      action={
        missing ? (
          <LineButton icon={<RotateCcw size={16} aria-hidden />} aria-label={t('episodeRedownloadAria', { title: names.title })} loading={busy} tabbable={tabbable} data-action="redownload" onClick={() => onRedownload(d)}>
            {t('redownload')}
          </LineButton>
        ) : (
          <LineButton icon={<Play size={14} aria-hidden className="fill-current" />} aria-label={t('playTitle', { title: names.title })} disabled={busy} tabbable={tabbable} data-action="play" onClick={() => onPlay(d)}>
            {t('playOffline')}
          </LineButton>
        )
      }
    />
  );
}

/** A file name on one line, cut before its extension when it does not fit ("Ember Protoc….mkv"). `alone`: nothing follows it there. */
function FileName({ name, path, alone }: { name: string; path: string | undefined; alone: boolean }) {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 6 ? name.slice(dot) : '';
  return (
    <span className="flex min-w-0">
      <span dir="auto" className="flex min-w-0" title={path ?? name} data-testid="finished-file">
        <span className="min-w-0 truncate">{ext ? name.slice(0, dot) : name}</span>
        {ext && <span className="shrink-0">{ext}</span>}
      </span>
      {!alone && <span className="shrink-0 whitespace-pre">{' · '}</span>}
    </span>
  );
}

export const FinishedRow = memo(FinishedRowImpl);
