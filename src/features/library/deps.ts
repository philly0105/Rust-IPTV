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
  Menu,
  Page,
  Poster,
  PosterCellWidthContext,
  ProgressBar,
  SearchInput,
  SectionHeader,
  Skeleton,
  SkeletonGrid,
  SkeletonList,
  Tabs,
  Toggle,
  errorDescription,
  scaleRowPx,
  useBusyButtons,
  useDensity,
  usePosterWidthBox,
  useRowHeight,
  useScaledPx,
  useToast,
  useUiScale,
  TEXT_LINK,
} from '@/ui';
export type { MenuItem, TabsProps } from '@/ui';
// The shell's hooks come from their own modules: its barrel brings the whole layout.
export { useShell } from '@/shell/store';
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
export { PlayerStage, playItem, playSource, usePlayerStore } from '@/features/player';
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
  // Run 2 C5: series recording rules, listed on the Scheduled page.
  RecordingRulesPanel,
  useRecordingRules,
  // Loop 1: confirm before stopping a running recording.
  StopRecordingDialog,
  type UpcomingEntry,
} from '@/features/recording';
// vod: the catalogue's detail hero and facts sheet, so an offline title looks like the same title
// in Movies or Series (My Videos detail).
export { DetailHero, DetailHeroSkeleton, HeroActionGroup, HeroIcon } from '@/features/vod/components/detail/DetailHero';
// vod: the catalogue's detail header (Back, the section until the title scrolls away), for My videos' detail page.
export { usePageHeader as useDetailPageHeader } from '@/features/vod/hooks/usePageHeader';
export { AboutSection } from '@/features/vod/components/detail/AboutSection';
export type { DetailModel } from '@/features/vod/lib/merge';
// vod: the edge fades of a sideways scroller (the VOD chips, the cast row), for the My Videos tabs.
export { useEdgeFades } from '@/features/vod/hooks/useEdgeFades';
// vod: the search page's recent searches, which Clear history clears with the watch history.
export { clearSearches, recentSearchList, rememberSearch } from '@/features/vod/lib/recentSearches';
