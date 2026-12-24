import { CalendarRange, Play } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useInRouterContext } from 'react-router';

import { useRpcQuery } from '@/api/query';
import type { Channel, EpgProgram, ItemRef, SourceKind } from '@/api/types';
import { canCatchUp, formatClock, formatDay, HOUR, localDayDiff, MINUTE, ms, programWhen, shiftPrograms } from '@/features/live/lib/epgTime';
import { playCatchup } from '@/features/live/lib/playback';
import { ProgramActionsView, useProgramActionsShared, type ProgramActionsShared } from '@/features/recording';
import { plainChannelName } from '@/lib/channelName';
import { intlLocale, listSeparator } from '@/lib/intl';
import { Shot } from '@/shell/Ident';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { Button } from '@/ui/Button';
import { useScaledPx } from '@/ui/scale';
import { errorDescription } from '@/ui/States';
import { toast } from '@/ui/Toast';

import { cn } from '../../cn';
import { closePanel } from '../../panel';
import { isLockedZap, setPaused, usePlayerStore } from '../../store';
import { usePlayerSettings } from '../../useSettings';
import { useClock, useOnAir } from '../onAir';
import { STACKED_QUERY } from '../useNarrow';
import { useLiveChannel } from './ItemActions';
import { guidePath, InHead, PageLink, PanelGhosts, PanelNote, PanelShelf } from './panelParts';

/** How far back the row goes, for what can still be watched, and how far ahead. */
const BACK = 5 * HOUR;
const AHEAD = 14 * HOUR;
/** The row is read again as its window moves on. */
const STEP = 30 * MINUTE;
/** A card's width at 100 %. */
const CARD = 214;

/**
 * This channel's day: what it showed (to watch again, where the provider keeps it), what is on and
 * what comes, each with its reminder and its recording. All of it from the app's own guide.
 */
export function NextPanel() {
  const { t } = useTranslation('player');
  const ref = usePlayerStore((s) => (s.source?.ref?.contentType === 'live' ? s.source.ref : undefined));
  const locked = usePlayerStore((s) => isLockedZap(s.source));
  if (locked) return <PanelNote>{t('zapLocked')}</PanelNote>;
  return ref ? <Day key={`${ref.sourceId}|${ref.itemId}`} channelRef={ref} /> : null;
}

function Day({ channelRef }: { channelRef: ItemRef }) {
  const { t } = useTranslation('player');
  const { t: ts } = useTranslation('shell');
  const { t: tv } = useTranslation('vod');
  const settings = usePlayerSettings();
  const title = usePlayerStore((s) => s.source?.title) ?? '';
  const name = plainChannelName(title, settings?.stripCountryPrefix);
  const offset = settings?.epgOffsetMinutes ?? 0;
  const now = useClock(true, 30_000);
  const around = Math.floor(now / STEP) * STEP - offset * MINUTE;
  const guide = useRpcQuery('epg.programs', { ref: channelRef, from: new Date(around - BACK).toISOString(), to: new Date(around + AHEAD).toISOString() }, { staleTime: 5 * 60_000, keepPrevious: true });
  const { channel, kind } = useLiveChannel(channelRef);
  const { current, upcoming } = useOnAir();
  const list = useMemo<EpgProgram[]>(() => {
    const day = shiftPrograms(guide.data ?? [], offset);
    // Without the day (a portal's guide, which is not kept), what the player knows already.
    if (day.length === 0) return [current, upcoming].filter((p) => p !== undefined);
    return day.filter((p) => ms(p.end) > now || (!!channel && canCatchUp(p, channel, kind, now)));
  }, [guide.data, offset, current, upcoming, channel, kind, now]);
  const inRouter = useInRouterContext();
  // A phone held upright has the guide on top of the picture already.
  const guideAbove = useMediaQuery(STACKED_QUERY);
  const toGuide = !guideAbove && (
    <PageLink to={guidePath(channelRef)} icon={<CalendarRange size={16} aria-hidden />}>
      {ts('tabGuide')}
    </PageLink>
  );
  if (list.length === 0) {
    if (guide.isPending) return <PanelGhosts className="h-49 w-57" />;
    return <PanelNote>{t('nextNoGuide', { name })}</PanelNote>;
  }
  // The programme on now, or where there is a gap the next one.
  const start = list.find((p) => ms(p.end) > now);
  const cards = (shared?: ProgramActionsShared) =>
    list.map((p) => <ProgramCard key={`${p.start}|${p.title}`} program={p} now={now} first={p === start} channelRef={channelRef} name={name} channel={channel} kind={kind} shared={shared} />);
  return (
    <>
      <InHead>{toGuide}</InHead>
      <PanelShelf label={tv('upNext')} opensOn={`${channelRef.itemId}|${guide.isPending ? '' : 'day'}`} data-testid="panel-next">
        {/* Their toasts open pages. */}
        {inRouter ? <WithActions>{cards}</WithActions> : cards()}
      </PanelShelf>
    </>
  );
}

function WithActions({ children }: { children(shared: ProgramActionsShared): ReactNode }) {
  return children(useProgramActionsShared());
}

function ProgramCard({
  program,
  now,
  first,
  channelRef,
  name,
  channel,
  kind,
  shared,
}: {
  program: EpgProgram;
  now: number;
  first: boolean;
  channelRef: ItemRef;
  name: string;
  channel: Channel | undefined;
  kind: SourceKind | undefined;
  shared: ProgramActionsShared | undefined;
}) {
  const { t, i18n } = useTranslation('player');
  const { t: ts } = useTranslation('shell');
  const { t: tl } = useTranslation('live');
  const lang = i18n.language;
  const locale = intlLocale(lang);
  const width = useScaledPx(CARD);
  const watching = usePlayerStore((s) => s.source?.catchupProgramStart);
  const at = ms(program.start);
  const when = programWhen(program, now);
  const replays = when === 'past' && !!channel && !!kind;
  const time = formatClock(at, locale);
  const day = localDayDiff(at, now);
  const stamp = when === 'now' ? ts('railOnNow') : day === 0 ? time : `${day === -1 ? tl('archiveYesterday') : formatDay(at, locale)}${listSeparator(lang)}${time}`;
  const watch = (): void => {
    if (!channel || !kind) return;
    closePanel();
    if (watching !== undefined && ms(watching) === at) return setPaused(false);
    void playCatchup(channel, kind, program, Date.now(), name).catch((err: unknown) =>
      toast({ title: tl('catchupFailed'), description: errorDescription(err), variant: 'error' }),
    );
  };
  return (
    <article role="listitem" data-panel-at={first ? '' : undefined} data-when={when} className="flex w-57 shrink-0 flex-col" aria-label={`${stamp}${listSeparator(lang)}${program.title}`}>
      <Shot still={program.icon} name={name} logo={channel?.logoUrl} number={channel?.number} sourceId={channelRef.sourceId} width={width} className="mb-2 aspect-[2.2] rounded-lg" />
      <p className="flex items-center gap-1.5 text-sm leading-5 text-fg-muted tabular">
        {when === 'now' && <span aria-hidden className="size-2 rounded-full bg-live-dot" />}
        {stamp}
      </p>
      <h3 dir="auto" title={program.title} className="line-clamp-1 text-ui leading-6 font-semibold text-fg text-match-parent">
        {program.title}
      </h3>
      <div className={cn('mt-1 flex min-h-9 flex-wrap items-center gap-x-1', !replays && '-ms-3')}>
        {replays ? (
          <Button size="sm" icon={<Play size={14} className="fill-current" aria-hidden />} onClick={watch}>
            {t('watchAgain')}
          </Button>
        ) : (
          shared && <ProgramActionsView channelRef={channelRef} channelName={name} program={program} now={now} shared={shared} series={false} explainNoRecording={false} />
        )}
      </div>
    </article>
  );
}
