/**
 * Every cross-feature import of the library slice goes through this file, so
 * the slice has one seam to the shell (C16), the primitives (C11) and the
 * player (C8).
 */

export {
  Badge,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  IconButton,
  Kbd,
  Page,
  Poster,
  SectionHeader,
  Skeleton,
  Tabs,
  Toggle,
  errorDescription,
  useBusyButtons,
  useRowHeight,
  useScaledPx,
  useToast,
  TEXT_LINK,
} from '@/ui';
// The shell's hooks come from their own modules: its barrel brings the whole layout.
export { useShortcut } from '@/shell/shortcuts';
export { useSettings } from '@/shell/useSettings';
// The rail's rule for which sections a source has, so an empty page links only to one the rail shows.
export { railLinkIds } from '@/shell/railLinks';
// sources: the one set of actions a page offers while there is no source (adds in place, or restores a backup).
export { NoSourcesActions, useNoSourcesAdding } from '@/features/sources/components/NoSourcesState';
export { useMediaQuery } from '@/features/live/hooks/useMediaQuery';
// live: a channel's logo tile (or monogram), so Favorites and Recently watched draw a channel as Live TV does.
export { ChannelLogo } from '@/features/live/components/ChannelLogo';
// live: the quality filter leaves out the live favorites and history entries it hides.
export { QualityFilterNote, useLiveQuality } from '@/features/live/components/QualityFilterButton';
export { playItem, playSource, usePlayerStore } from '@/features/player';
// parental: when Hide mode's filter last changed, so the download watcher does not announce the rows it let back in.
export { hideFilterChangedAt } from '@/features/parental/status';
// recording:
export {
  clockDuration,
  clockRange,
  clockTime,
  dayHeading,
  dayLabel,
  elapsedSeconds,
  finishedRecordings,
  groupByDay,
  recordingFraction,
  recordingNow,
  recordingStartedAt,
  stoppedEarly,
  upcoming,
  useCancelPending,
  useRecordingCapabilities,
  useRecordingProgress,
  useRecordings,
  useReminders,
  useScheduleActions,
  // Series recording rules, listed on the Scheduled page.
  RecordingRulesPanel,
  useRecordingRules,
  // Asks before stopping a running recording.
  StopRecordingDialog,
  type UpcomingEntry,
} from '@/features/recording';
// vod: a title's page, so a downloaded one looks and behaves like the same title in Movies or Shows.
export { TitleHero, TitleHeroSkeleton } from '@/features/vod/components/detail/TitleHero';
export { AboutSection } from '@/features/vod/components/detail/AboutSection';
export { useFocusOnOpen } from '@/features/vod/components/detail/useFocusOnOpen';
export { useEscapeBack } from '@/features/vod/hooks/useBackKey';
export { useFormatRuntime } from '@/features/vod/hooks/useFormatRuntime';
export { usePageHeader as useDetailPageHeader } from '@/features/vod/hooks/usePageHeader';
export { usePageScroller, usePageScrollMemory } from '@/features/vod/hooks/usePageScroller';
export { useWatchState } from '@/features/vod/hooks/useWatchState';
export type { DetailModel } from '@/features/vod/lib/merge';
// vod: the search page's recent searches, which Clear history clears with the watch history.
export { clearSearches, recentSearchList, rememberSearch } from '@/features/vod/lib/recentSearches';
