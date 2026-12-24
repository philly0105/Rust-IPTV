/**
 * Every cross-feature import of the lists slice goes through this file, so the
 * slice has one seam to the primitives, the shell, the dashboard rail kit, the
 * Live channel list and the player.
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
  Page,
  SearchInput,
  Select,
  Skeleton,
  SkeletonList,
  SourceMonogram,
  Toggle,
  Tooltip,
  buttonClass,
  cn,
  errorDescription,
  toast,
  useListVirtualizer,
  useRowHeight,
  useToast,
} from '@/ui';
export type { MenuAction } from '@/ui';
export { useShell } from '@/shell/store';
export { useShortcut } from '@/shell/shortcuts';
export { useVisibleSources } from '@/shell/useVisibleSources';
export { swallowDoubleClick } from '@/shell/playFromShell';
export { DashboardRail } from '@/shell/dashboard/DashboardRail';
export { usePendingRemovals } from '@/features/sources/lib/pendingRemoval';
export { ChannelCard } from '@/shell/dashboard/cards';
export { WIDE_CARD, WIDE_CARD_PHONE } from '@/shell/dashboard/cardWidths';
export { airingNow, programmeMinutesLeft, programmeProgress } from '@/shell/dashboard/onAir';
export { ChannelList } from '@/features/live/components/ChannelList';
export { ChannelLogo, ChannelName } from '@/features/live/components/ChannelLogo';
export { CHANNEL_ROW_HEIGHT, CHANNEL_ROW_SPACING, RowSkeleton } from '@/features/live/components/ChannelRow';
export { ContextMenu, type MenuEntry, type MenuItem } from '@/features/live/components/ContextMenu';
export { ScopePicker } from '@/features/live/components/ScopePicker';
export { QualityFilterNote, useLiveQuality } from '@/features/live/components/QualityFilterButton';
export { channelMenuHeader, useChannelMenuItems } from '@/features/live/hooks/useChannelMenuItems';
export { nowTitleOf, SCOPE_ALL, scopeOfList, useBrowseSections, useChannelBrowse, type BrowseScope } from '@/features/live/hooks/useChannelBrowse';
export { CHANNEL_PAGE_SIZE, type PagedChannels } from '@/features/live/hooks/usePagedChannels';
export { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
export { useMediaQuery } from '@/features/live/hooks/useMediaQuery';
export { buildLocks, locksShown, type ParentalLocks, type ParentalLocksState } from '@/features/live/hooks/useParentalLocks';
export { useNow } from '@/features/live/hooks/useNow';
export { displayChannelName, isSeparatorName, plainChannelName, separatorLabel } from '@/features/live/lib/channelName';
export { playChannel } from '@/features/live/lib/playback';
export { useParentalStatus } from '@/features/parental/status';
export { PlayerStage, usePlayerStore } from '@/features/player';
export { canZap, sourceKindOf } from '@/features/player/store';
