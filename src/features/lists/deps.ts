/**
 * What the lists take from the primitives, the shell, Home's rails, Live TV and
 * the player goes through this file, so there is one seam to them.
 *
 * Shell hooks come from their own modules rather than the `@/shell` barrel:
 * the barrel pulls in the whole layout, and tests then drive the real
 * shortcut registry and header store.
 */

export {
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  ErrorState,
  IconButton,
  Input,
  ROW,
  ROW_ACTIONS,
  ROW_LINE,
  ROW_TEXT,
  SearchInput,
  SectionHeader,
  Select,
  Skeleton,
  SkeletonList,
  SourceMonogram,
  TOUCH_TARGET_SQUARE,
  Tabs,
  Tooltip,
  buttonClass,
  chipClass,
  cn,
  errorDescription,
  fieldClass,
  toast,
  useListVirtualizer,
  useRowHeight,
  useScaledPx,
  useToast,
} from '@/ui';
export type { MenuAction } from '@/ui';
export { useShortcut } from '@/shell/shortcuts';
export { useVisibleSources } from '@/shell/useVisibleSources';
export { swallowDoubleClick } from '@/shell/playFromShell';
export { DashboardRail } from '@/shell/dashboard/DashboardRail';
export { usePendingRemovals } from '@/features/sources/lib/pendingRemoval';
export { ChannelCard } from '@/shell/dashboard/cards';
export { WIDE_CARD, WIDE_CARD_PHONE } from '@/shell/dashboard/cardWidths';
export { airingNow, programmeMinutesLeft, programmeProgress } from '@/shell/dashboard/onAir';
export { ChannelLogo, ChannelName } from '@/features/live/components/ChannelLogo';
export { ContextMenu, type MenuEntry, type MenuItem } from '@/features/live/components/ContextMenu';
export { EpgMappingDialog } from '@/features/live/components/EpgMappingDialog';
export { ScopePicker } from '@/features/live/components/ScopePicker';
export { QualityFilterNote, useLiveQuality } from '@/features/live/components/QualityFilterButton';
export { channelMenuHeader, useChannelMenuItems } from '@/features/live/hooks/useChannelMenuItems';
export { nowTitleOf, SCOPE_ALL, scopeOfList, useBrowseSections, useChannelBrowse, type BrowseScope } from '@/features/live/hooks/useChannelBrowse';
export { CHANNEL_PAGE_SIZE, type PagedChannels } from '@/features/live/hooks/usePagedChannels';
export { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
export { buildLocks, locksShown, type ParentalLocks, type ParentalLocksState } from '@/features/live/hooks/useParentalLocks';
export { useNow } from '@/features/live/hooks/useNow';
export { displayChannelName, isSeparatorName, plainChannelName, separatorLabel } from '@/features/live/lib/channelName';
export { canCatchUp } from '@/features/live/lib/epgTime';
export { playCatchup, playChannel } from '@/features/live/lib/playback';
export { archiveText, onAir } from '@/features/live/page/channelView';
export { ProgramsSheet } from '@/features/live/page/ProgramsSheet';
export { useFavoriteToggles } from '@/features/live/page/useFavoriteToggles';
export { useParentalStatus } from '@/features/parental/status';
export { useLocked } from '@/features/parental/useLocked';
export { usePlayerStore } from '@/features/player';
export { canZap, sourceKindOf } from '@/features/player/store';
