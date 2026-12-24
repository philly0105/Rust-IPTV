/**
 * All there is to say and do about one programme: its whole description, and what the top of the page
 * has no room for (the archive, a download, a link, the series). A dialog; on a phone, where a press
 * on a programme opens it, a sheet.
 */

import { CalendarClock, Copy, Download, History, Play } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import type { Channel, EpgProgram, Source } from '@/api/types';
import { ProgramActions } from '@/features/recording';
import { Button, Dialog, Skeleton } from '@/ui';

import { useDisplayPrefs } from '../hooks/useDisplayPrefs';
import { useProgrammeActions } from '../hooks/useProgrammeActions';
import { archivePath, canBrowseArchive } from '../lib/archive';
import { displayChannelName, plainChannelName } from '../lib/channelName';
import { canCatchUp, formatRange, hasUsableArchive, MINUTE, ms, programWhen } from '../lib/epgTime';
import { dayName } from './layout';
import { useProgramDescription } from './programDescription';
import { startsIn } from './startsIn';

export interface ProgrammeRef {
  channel: Channel;
  program: EpgProgram;
}

export interface GuideDetailsProps {
  /** The programme it is open on. */
  programme: ProgrammeRef | null;
  /** The channel's source, once known: without it nothing can be played. */
  source: Source | undefined;
  now: number;
  onWatch(channel: Channel): void;
  onCatchup(channel: Channel, program: EpgProgram): void;
  /** Receives a link the clipboard refused. */
  onProgrammeLink(url: string, programme: EpgProgram): void;
  onClose(): void;
}

export function GuideDetails({ programme, ...rest }: GuideDetailsProps) {
  const { i18n } = useTranslation('live');
  const lang = i18n.language;
  // Kept while the dialog closes.
  const [shown, setShown] = useState(programme);
  if (programme && programme !== shown) setShown(programme);
  const { stripCountryPrefix } = useDisplayPrefs();
  const name = shown ? plainChannelName(shown.channel.name, stripCountryPrefix) : '';
  return (
    <Dialog
      open={!!programme}
      onClose={rest.onClose}
      title={<span dir="auto">{shown?.program.title}</span>}
      description={
        shown ? (
          <>
            <bdi>{name}</bdi>
            {' · '}
            {dayName(ms(shown.program.start), rest.now, lang)}
            {' · '}
            <bdi>{formatRange(shown.program, lang)}</bdi>
          </>
        ) : undefined
      }
      size="md"
      testId="program-details"
    >
      {shown ? <Details key={shown.program.start} {...shown} {...rest} /> : null}
    </Dialog>
  );
}

function Details({ channel, program, source, now, onWatch, onCatchup, onProgrammeLink, onClose }: ProgrammeRef & Omit<GuideDetailsProps, 'programme'>) {
  const { t, i18n } = useTranslation('live');
  const navigate = useNavigate();
  const location = useLocation(); // the archive's Back returns here
  const { stripCountryPrefix, epgOffsetMinutes } = useDisplayPrefs();
  const kind = source?.kind;
  const when = programWhen(program, now);
  const catchupOk = canCatchUp(program, channel, kind, now);
  // The grid comes without descriptions: this one is asked for when the detail opens.
  const { description, pending } = useProgramDescription(channel.ref, program, epgOffsetMinutes * MINUTE);
  const actions = useProgrammeActions(channel, source, program, now, onProgrammeLink);
  const act = (run: () => void) => () => {
    onClose();
    run();
  };
  return (
    <div className="flex flex-col gap-4">
      {program.category || program.fromProvider ? (
        <p className="flex flex-wrap gap-x-4 text-body-sm text-fg-subtle">
          {program.category ? <span dir="auto">{program.category}</span> : null}
          {/* guide: programmes from the provider's own guide, not XMLTV. */}
          {program.fromProvider ? <span data-testid="program-from-provider">{t('fromProvider')}</span> : null}
        </p>
      ) : null}
      {description ? (
        <p dir="auto" data-testid="program-description" className="text-body text-pretty text-match-parent text-fg-muted motion-safe:animate-fade-in">
          {description}
        </p>
      ) : pending ? (
        // Two lines held while the description is asked for, so the actions below rarely move.
        <div aria-hidden data-testid="program-description-pending" className="flex flex-col gap-2.5 py-1.5">
          <Skeleton className="h-3.5 w-full" />
          <Skeleton className="h-3.5 w-2/3" />
        </div>
      ) : null}
      {when === 'future' ? (
        <p className="text-body-sm text-fg-subtle">{t('startsIn', { duration: startsIn(ms(program.start) - now, i18n.language, t) })}</p>
      ) : when === 'past' && !catchupOk ? (
        // A channel without catch-up has no window for the programme to fall out of.
        <p className="text-body-sm text-fg-subtle">{t(hasUsableArchive(channel, kind) ? 'noCatchup' : 'noCatchupChannel')}</p>
      ) : null}
      {/* The main action first and focused, so Enter on a programme and Enter again watches. */}
      <div className="flex flex-wrap gap-2">
        {when === 'now' ? (
          <Button size="sm" variant="primary" icon={<Play aria-hidden size={16} className="fill-current" />} disabled={!source} onClick={act(() => onWatch(channel))} data-autofocus>
            {t('watchLive')}
          </Button>
        ) : null}
        {catchupOk ? (
          <Button size="sm" variant={when === 'now' ? 'secondary' : 'primary'} icon={<History aria-hidden size={16} />} onClick={act(() => onCatchup(channel, program))} data-autofocus={when !== 'now' || undefined}>
            {when === 'now' ? t('startOver') : t('watchCatchup')}
          </Button>
        ) : null}
        <ProgramActions channelRef={channel.ref} channelName={displayChannelName(channel.name, stripCountryPrefix)} program={program} now={now} />
        {when !== 'now' ? (
          // A short label; the channel is named above, and in the button's accessible name.
          <Button
            size="sm"
            icon={<Play aria-hidden size={16} />}
            disabled={!source}
            onClick={act(() => onWatch(channel))}
            aria-label={t('playChannel', { name: plainChannelName(channel.name, stripCountryPrefix) })}
            data-autofocus={!catchupOk || undefined}
          >
            {t('watchChannel')}
          </Button>
        ) : null}
        {/* Not on a programme that has not aired: there is nothing of it to catch up on yet. */}
        {when !== 'future' && canBrowseArchive(channel, kind) ? (
          <Button
            size="sm"
            variant="ghost"
            icon={<CalendarClock aria-hidden size={16} />}
            onClick={() => void navigate(archivePath(channel.ref), { state: { from: location.pathname + location.search } })}
            data-testid="program-browse-archive"
          >
            {t('browseArchive')}
          </Button>
        ) : null}
        {when === 'past' && actions.download ? (
          <Button size="sm" variant="ghost" icon={<Download aria-hidden size={16} />} onClick={actions.download} data-testid="program-download">
            {t('download', { ns: 'vod' })}
          </Button>
        ) : null}
        {when === 'past' && actions.copy ? (
          <Button size="sm" variant="ghost" icon={<Copy aria-hidden size={16} />} onClick={actions.copy} data-testid="program-copy-link">
            {t('copyLink')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
