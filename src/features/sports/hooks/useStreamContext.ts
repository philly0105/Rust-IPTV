/**
 * What every card, tile and channel row of the page shares: the clock, the settings that decide what can be
 * done about a game, what plays, and the presses themselves. Built once per page. The player loads on the
 * press, never with the page.
 */

import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';

import { sameRef, type EpgProgram, type ItemRef, type Reminder, type Settings } from '@/api/types';
import { plainChannelName } from '@/lib/channelName';

import {
  displayChannelName,
  errorDescription,
  loadPlayback,
  loadPlayerStore,
  markFor,
  openPlayer,
  playsHere,
  useDisplayPrefs,
  usePlaying,
  useRecordingCapabilities,
  useRemindersEnabled,
  useScheduleActions,
  useScheduleIndex,
  useSettingsValue,
  useToast,
  type PlayingItem,
} from '../deps';
import type { StreamMatch } from '../lib/match';
import type { Game } from '../lib/types';

export interface StreamContext {
  now: number;
  /** Channel names under `settings.stripCountryPrefix`. */
  strip: boolean;
  /** More than one source: rows name theirs. */
  multiSource: boolean;
  canRecord: boolean;
  /** Guide reminders are on (Settings, Recording): a game to come offers Remind me. */
  remindersOn: boolean;
  /** Live TV's quality filter or the page's "1080p+" is on, so a missing channel may be its doing. */
  qualityFiltered: boolean;
  /** Part of the channel index failed: a game with no channel may have one that wasn't looked through. */
  streamsFailed: boolean;
  /** What the player plays, and the game a press here started it for. */
  playing: PlayingItem | null;
  started: string | null;
  /** The channel's name in a line of text, on screen or read out: "ESPN HD (US)" where the country's tag is kept. */
  nameOf(match: StreamMatch): string;
  /** A recording is waiting or running for this programme on this channel. */
  isRecording(ref: ItemRef, program: EpgProgram): boolean;
  /** The pending reminder for this programme on this channel. */
  reminderFor(ref: ItemRef, program: EpgProgram): Reminder | undefined;
  /** Watches the channel; the full window for one that is on already. `title`: "Away at Home". Whether it plays. */
  watch(game: Game, match: StreamMatch, title: string): Promise<boolean>;
  /** Plays the programme from the channel's archive: a game that is over, or one on now from its start. Whether it plays. */
  replay(game: Game, match: StreamMatch, program: EpgProgram): Promise<boolean>;
  record(match: StreamMatch, program: EpgProgram): Promise<boolean>;
  /** Sets a reminder for the programme, or removes `existing`. */
  remind(match: StreamMatch, program: EpgProgram, existing: Reminder | undefined): Promise<void>;
}

/**
 * The game the last Watch here was for. Two games can share a channel, and an archive says nothing about what
 * it plays; it outlives the page, which someone leaves and comes back to while the game is still on. `from`:
 * when the archive it plays began. A channel's archive has every programme of days in it.
 */
const useStarted = create<{ game: string; ref: ItemRef; from?: string | undefined } | { game: null }>(() => ({ game: null }));

/** Tests: nothing has been started here. */
export function forgetStartedForTests(): void {
  useStarted.setState({ game: null }, true);
}

const selectMinQuality = (s: Settings) => s.liveMinQuality ?? null;

/** The name a channel goes by in the player, on the wall and in a recording, as when Live TV starts one. */
export const givenName = (m: StreamMatch, strip: boolean): string => displayChannelName(m.channel.name, strip) || m.channel.name;

export function useStreamContext(now: number, sourceCount: number, hdOnly = false, streamsFailed = false): StreamContext {
  const { t } = useTranslation('sports');
  const { toast } = useToast();
  const strip = useDisplayPrefs().stripCountryPrefix;
  const canRecord = useRecordingCapabilities().data?.supported === true;
  const remindersOn = useRemindersEnabled();
  const index = useScheduleIndex();
  const { record: schedule, toggleReminder } = useScheduleActions();
  const qualityFiltered = useSettingsValue(selectMinQuality).data != null || hdOnly;
  const playing = usePlaying((s) => s.item);
  const started = useStarted((s) => (s.game !== null && playing && s.from === playing.archive?.start && sameRef(s.ref, playing.ref) ? s.game : null));

  const nameOf = useCallback((m: StreamMatch) => plainChannelName(m.channel.name, strip) || m.channel.name, [strip]);

  const watch = useCallback(
    async (game: Game, m: StreamMatch, title: string) => {
      const { ref } = m.channel;
      try {
        const now = usePlaying.getState().item;
        if (now?.isLive && playsHere(now) && sameRef(now.ref, ref)) {
          // On already: another start would ask the provider for a second stream.
          useStarted.setState({ game: game.key, ref }, true);
          await openPlayer();
          return true;
        }
        const [{ playChannel }, { usePlayerStore }] = await Promise.all([loadPlayback(), loadPlayerStore()]);
        await playChannel(m.channel, m.sourceKind, title, givenName(m, strip));
        // Channel up and down then walk the channel's group, not the last Live category. Only when this
        // channel is the one playing: a refused PIN leaves what played alone, which may be its archive.
        const { source } = usePlayerStore.getState();
        if (!source?.isLive || !sameRef(source.ref, ref)) return false;
        useStarted.setState({ game: game.key, ref }, true);
        usePlayerStore.setState({ zapContext: { sourceId: m.sourceId, ...(m.channel.categoryId ? { categoryId: m.channel.categoryId } : {}) } });
        return true;
      } catch (err) {
        toast({ variant: 'error', title: t('playFailed', { name: nameOf(m) }), description: errorDescription(err) });
        return false;
      }
    },
    [t, toast, strip, nameOf],
  );

  const replay = useCallback(
    async (game: Game, m: StreamMatch, program: EpgProgram) => {
      const { ref } = m.channel;
      try {
        const now = usePlaying.getState().item;
        const last = useStarted.getState();
        const from = playsHere(now) && sameRef(now?.ref, ref) ? now?.archive?.start : undefined;
        // On already, whether it was started here or as the programme it is, in the guide or on Live.
        if (from !== undefined && (from === program.start || (last.game === game.key && last.from === from))) {
          useStarted.setState({ game: game.key, ref, from }, true);
          await openPlayer();
          return true;
        }
        const [{ playCatchup }, { usePlayerStore }] = await Promise.all([loadPlayback(), loadPlayerStore()]);
        await playCatchup(m.channel, m.sourceKind, program, Date.now(), givenName(m, strip));
        // Only the archive asked for: a refused PIN leaves what played alone.
        const { source } = usePlayerStore.getState();
        if (source?.catchupProgramStart !== program.start || !sameRef(source.ref, ref)) return false;
        useStarted.setState({ game: game.key, ref, from: program.start }, true);
        return true;
      } catch (err) {
        toast({ variant: 'error', title: t('replayFailed'), description: errorDescription(err) });
        return false;
      }
    },
    [t, toast, strip],
  );

  const target = useCallback((m: StreamMatch, { title, start, end }: EpgProgram) => ({ ref: m.channel.ref, channelName: givenName(m, strip), program: { title, start, end } }), [strip]);
  const record = useCallback((m: StreamMatch, program: EpgProgram) => schedule(target(m, program)), [schedule, target]);
  const remind = useCallback((m: StreamMatch, program: EpgProgram, existing: Reminder | undefined) => toggleReminder(target(m, program), existing), [toggleReminder, target]);
  const isRecording = useCallback((ref: ItemRef, program: EpgProgram) => !!markFor(index, ref, program).recording, [index]);
  const reminderFor = useCallback((ref: ItemRef, program: EpgProgram) => markFor(index, ref, program).reminder, [index]);

  const multiSource = sourceCount > 1;
  return useMemo(
    () => ({ now, strip, multiSource, canRecord, remindersOn, qualityFiltered, streamsFailed, playing, started, nameOf, isRecording, reminderFor, watch, replay, record, remind }),
    [now, strip, multiSource, canRecord, remindersOn, qualityFiltered, streamsFailed, playing, started, nameOf, isRecording, reminderFor, watch, replay, record, remind],
  );
}

/**
 * The game on screen that plays: the one a press here started, else the one on now that the channel in the
 * player shows. An archive somebody started elsewhere could be any programme's. A stream that failed shows none.
 */
export function playingGame(ctx: Pick<StreamContext, 'playing' | 'started'>, games: readonly Game[], streamsOf: (game: Game) => readonly StreamMatch[] | undefined): string | null {
  const { playing, started } = ctx;
  if (!playing || playing.failed) return null;
  const own = started === null ? undefined : games.find((g) => g.key === started);
  // The channel may have gone on to its next game since, or to a game of another day.
  if (own && !(playing.isLive && own.phase === 'final')) return own.key;
  if (!playing.isLive) return null;
  return games.find((g) => g.phase === 'live' && streamsOf(g)?.some((m) => sameRef(m.channel.ref, playing.ref)))?.key ?? null;
}
