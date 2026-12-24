/**
 * /scheduled: guide reminders and scheduled recordings. The recordings being written come first, then
 * the series recorded as they air, then everything to come by day, then the recordings of late with how
 * they went. Without a series that part goes last, and only tells where one is set up.
 */

import { AlarmClock, CalendarRange, Info } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useRpcQuery } from '@/api/query';
import type { RecordingFile } from '@/api/types';
import { LibraryPage } from '@/shell/LibraryPage';
import { buttonClass } from '@/ui/Button';
import { ROW_GRID } from '@/ui/rows';

import { LinesSkeleton } from '../components/LinesSkeleton';
import { FinishedLine, RecordingNowLine, UpcomingLine, type Padding } from '../components/ScheduledLines';
import {
  EmptyState,
  ErrorState,
  NoSourcesActions,
  RecordingRulesPanel,
  SectionHeader,
  dayHeading,
  dayLabel,
  finishedRecordings,
  groupByDay,
  recordingNow,
  upcoming,
  useNoSourcesAdding,
  useRecordingCapabilities,
  useRecordingRules,
  useRecordings,
  useReminders,
  type UpcomingEntry,
} from '../deps';
import { useClock } from '../hooks/useClock';
import { useSourcesById } from '../hooks/useLibraryData';

export function ScheduledPage() {
  const { t, i18n } = useTranslation('library');
  const lang = i18n.language;
  const reminders = useReminders();
  const recordings = useRecordings();
  const caps = useRecordingCapabilities();
  const rules = useRecordingRules();
  const { byId: sources, isLoading: sourcesLoading } = useSourcesById();
  // With no source there is no guide to schedule from: the page says what every Library page says
  // then, and keeps saying it while its add dialog is open (the new source is listed before its
  // import runs).
  const adding = useNoSourcesAdding();
  const noSources = sources.size === 0 || adding;
  // Only the day headings read the page's clock ("today", "tomorrow"); a line that records now runs
  // its own by the second, so the page does not build every line again each second.
  const now = useClock(60_000);

  const title = t('scheduledTitle');
  const running = useMemo(() => recordingNow(recordings.data), [recordings.data]);
  const next = useMemo(() => upcoming(reminders.data, recordings.data), [reminders.data, recordings.data]);
  const done = useMemo(() => finishedRecordings(recordings.data).slice(0, 50), [recordings.data]);
  // The files of finished recordings (My videos' query), so a line can play its own.
  const library = useRpcQuery('recordings.library', undefined, { staleTime: 10_000, enabled: done.length > 0 });
  const files = useMemo(() => firstFiles(library.data), [library.data]);
  // The padding most of them share, said once under the heading; a line whose padding differs
  // (scheduled before the setting changed) says its own.
  const padding = useMemo(() => commonPadding(next), [next]);

  // Series count toward loading, so the lists appear with that part already in its place.
  const loading = reminders.isLoading || recordings.isLoading || rules.isLoading || sourcesLoading;
  const error = reminders.error ?? recordings.error;
  // Above Upcoming when there is a series, since the lists after it grow with every airing; otherwise
  // last (also while loading, so its query keeps one observer: mounting it again after an error would
  // ask again, and again).
  const rulesPanel = <RecordingRulesPanel />;
  let rulesAboveUpcoming = false;
  // On an empty page the empty state points to the guide, series included. The page keeps watching the
  // rules, so that part appears with the first one.
  let showRules = true;

  let body;
  if (loading) {
    body = <LinesSkeleton wide rows={5} label={t('common:loading')} className="-mx-2" />;
  } else if (error) {
    body = (
      <ErrorState
        error={error}
        retrying={reminders.isFetching || recordings.isFetching}
        onRetry={() => {
          void reminders.refetch();
          void recordings.refetch();
        }}
      />
    );
  } else if (running.length + next.length + done.length === 0) {
    showRules = !rules.data || rules.data.length > 0;
    body = (
      <EmptyState
        icon={<AlarmClock size={28} aria-hidden />}
        title={t('scheduledEmptyTitle')}
        // Without recording support the guide offers Remind me only; the hint names just that.
        description={t(noSources ? 'scheduledNoSourcesBody' : caps.data?.supported === false ? 'scheduledEmptyBodyNoRecord' : 'scheduledEmptyBody')}
        action={
          noSources ? (
            <NoSourcesActions testId="scheduled-add-source" />
          ) : (
            <Link to="/epg" className={buttonClass('primary', 'md')}>
              <CalendarRange size={16} aria-hidden />
              {t('scheduledOpenGuide')}
            </Link>
          )
        }
      />
    );
  } else {
    rulesAboveUpcoming = (rules.data?.length ?? 0) > 0;
    body = (
      <>
        {running.length > 0 && (
          <Section title={t('scheduledNow')} count={running.length} testId="scheduled-now">
            <Lines>
              {running.map((r) => (
                <li key={r.id}>
                  <RecordingNowLine recording={r} />
                </li>
              ))}
            </Lines>
          </Section>
        )}
        {rulesAboveUpcoming && rulesPanel}
        <Section title={t('scheduledUpcoming')} count={next.length} testId="scheduled-upcoming">
          {padding && (
            <p className="-mt-2 text-body-sm text-fg-muted" data-testid="scheduled-upcoming-hint">
              {t('scheduledPaddingAll', padding)}
            </p>
          )}
          {next.length === 0 && <p className="text-body-sm text-fg-muted">{t('scheduledUpcomingEmpty')}</p>}
          {groupByDay(next).map((g) => {
            const heading = dayHeading(g.day, now, lang);
            return (
              <div key={g.day} role="group" aria-label={dayLabel(g.day, now, lang)} className="flex flex-col gap-1.5 not-first:mt-1">
                <p className="flex items-baseline gap-2 text-body-sm">
                  <span className="font-semibold text-fg first-letter:uppercase">{heading.label}</span>
                  {heading.date && <span className="text-fg-muted">{heading.date}</span>}
                </p>
                <Lines>
                  {g.entries.map((e) => (
                    <li key={`${e.type}:${e.id}`}>
                      <UpcomingLine entry={e} padding={padding} />
                    </li>
                  ))}
                </Lines>
              </div>
            );
          })}
        </Section>
        {done.length > 0 && (
          // Where their files are kept, once beside the heading.
          <Section title={t('scheduledFinished')} count={done.length} seeAll={{ to: '/my-videos?filter=recordings', label: t('scheduledShowFiles') }} testId="scheduled-finished">
            <Lines>
              {done.map((r) => (
                <li key={r.id}>
                  <FinishedLine recording={r} file={files.get(r.id)} />
                </li>
              ))}
            </Lines>
          </Section>
        )}
      </>
    );
  }

  return (
    <LibraryPage title={title} className="gap-8" data-testid="scheduled-page">
      {caps.data && !caps.data.supported && (
        // One quiet line with an info mark: it explains why Record is missing and needs no action, so it
        // must not outweigh the reminders under it.
        <p role="note" className="-mb-4 flex min-w-0 items-start gap-2 text-body-sm text-fg-muted" data-testid="scheduled-no-recording">
          <Info size={16} aria-hidden className="mt-0.5 shrink-0 text-fg-subtle" />
          <span className="min-w-0">{t('scheduledServerNoMpv')}</span>
        </p>
      )}
      {body}
      {!rulesAboveUpcoming && showRules && rulesPanel}
    </LibraryPage>
  );
}

function Section({ title, count, seeAll, testId, children }: { title: string; count: number; seeAll?: { to: string; label: string }; testId: string; children: ReactNode }) {
  const id = `${testId}-title`;
  return (
    <section aria-labelledby={id} data-testid={testId} className="flex min-w-0 flex-col gap-2">
      <SectionHeader id={id} title={title} count={count} {...(seeAll ? { seeAll } : {})} />
      {children}
    </section>
  );
}

function Lines({ children }: { children: ReactNode }) {
  return <ul className={ROW_GRID}>{children}</ul>;
}

/** The padding most upcoming programme recordings share, or undefined when none is padded. */
export function commonPadding(entries: readonly UpcomingEntry[]): Padding | undefined {
  const counts = new Map<string, { p: Padding; n: number }>();
  for (const e of entries) {
    if (e.type !== 'recording' || e.recording.kind !== 'programme') continue;
    const p = { before: e.recording.paddingBeforeMinutes, after: e.recording.paddingAfterMinutes };
    if (p.before <= 0 && p.after <= 0) continue;
    const key = `${p.before}|${p.after}`;
    const c = counts.get(key);
    if (c) c.n += 1;
    else counts.set(key, { p, n: 1 });
  }
  let best: { p: Padding; n: number } | undefined;
  for (const c of counts.values()) if (!best || c.n > best.n) best = c;
  return best?.p;
}

/** Each recording's first file still on disk (its lowest part), by recording id. */
function firstFiles(files: readonly RecordingFile[] | undefined): Map<string, RecordingFile> {
  const out = new Map<string, RecordingFile>();
  for (const f of files ?? []) {
    if (!f.recordingId || !f.fileAvailable || f.status === 'recording') continue;
    const had = out.get(f.recordingId);
    if (!had || (f.part ?? 0) < (had.part ?? 0)) out.set(f.recordingId, f);
  }
  return out;
}
