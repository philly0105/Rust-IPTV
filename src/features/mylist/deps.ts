/**
 * Every cross-feature import of the My List slice goes through this file, so
 * the slice has one seam to the primitives, the shell, the dashboard rail kit
 * and the library's list and watched helpers.
 *
 * Shell hooks come from their own modules rather than the `@/shell` barrel:
 * the barrel pulls in the whole layout, and tests then drive the real
 * shortcut registry and header store.
 */

export { Button, EmptyState, ErrorState, FilterChip, IconButton, Poster, PosterCellWidthContext, SectionHeader, Select, SkeletonGrid, Tabs, Tooltip, TEXT_LINK, buttonClass, cn, errorDescription, usePosterWidthBox, useRowHeight, useScaledPx, useToast } from '@/ui';
export type { MenuAction } from '@/ui';
export { useShortcut } from '@/shell/shortcuts';
export { useSettingsValue } from '@/shell/useSettings';
export { useVisibleSources } from '@/shell/useVisibleSources';
export { LibraryPage } from '@/shell/LibraryPage';
export { ContinueRow } from '@/shell/dashboard/ContinueRow';
export { LocksContext } from '@/shell/dashboard/cards';
export { DashboardRail } from '@/shell/dashboard/DashboardRail';
export { usePendingRemovals } from '@/features/sources/lib/pendingRemoval';
export { useLocked } from '@/features/parental/useLocked';
export { LINE_HEIGHT, LINE_POSTER, LINE_SPACING, LineButton, SavedLine } from '@/features/library/components/SavedLine';
export { Marked, lockedLook } from '@/features/library/components/ChannelMarks';
export { LinesSkeleton } from '@/features/library/components/LinesSkeleton';
export { TitleGrid, type TitleLook } from '@/features/library/components/TitleGrid';
export { ViewSwitch } from '@/features/library/components/ViewSwitch';
export { VirtualRows } from '@/features/library/components/VirtualRows';
export { useFocusWhenEmptied } from '@/features/library/hooks/useFocusWhenEmptied';
export { useSavedView } from '@/features/library/hooks/useSavedView';
export { landingIndex, useRowDrag, type DragHandlers, type DropSide } from '@/features/library/hooks/useRowDrag';
export { entryAtFocus, menuAtFocus } from '@/features/library/lib/entryFocus';
export { captureWatched, undoWatched } from '@/features/library/lib/watchedUndo';
export { useCoverWidth } from '@/features/vod/hooks/useCoverWidth';
export { invalidateWatched } from '@/features/vod/lib/watchedQueries';
