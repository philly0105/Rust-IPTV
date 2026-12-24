/**
 * Every cross-feature import of Game Day and its components goes through this file, so the slice has
 * one seam to the primitives, the shell, Live's channel and guide helpers, recording, Multi-view and
 * the player. The data and matching modules (lib/, hooks/) import the few Live, parental and shell
 * helpers they need from those modules directly, so they and their tests never load the UI kit.
 *
 * Shell hooks come from their own modules rather than the `@/shell` barrel: the barrel pulls in the
 * whole layout, and tests then drive the real shortcut registry and header store. The player is
 * never imported statically: Watch and Watch again load it on the press (performance audit SH-2), so
 * the page's chunk carries none of the player's UI (tools/check-bundle.mjs).
 *
 * The row on Home (home/) takes Home's own rail from its module instead: this file would bring all of the
 * above into Home's first load.
 */

export {
  Badge,
  Billing,
  Button,
  CARD_ART,
  CARD_ROOT,
  Checkbox,
  ChipRow,
  Dialog,
  EmptyState,
  ErrorState,
  Facts,
  FilterChip,
  IconButton,
  LiveFact,
  MetaLine,
  SearchInput,
  SectionHeader,
  Skeleton,
  Switch,
  TEXT_LINK,
  Tabs,
  Toggle,
  Tooltip,
  cn,
  errorDescription,
  motionOff,
  toast,
  useToast,
} from '@/ui';
export type { RoomSeed } from '@/ui';
export { CardMenuButton, buttonMenuAnchor, menuHandlers } from '@/shell/cardMenu';
export { Hero, HeroActions, HeroText, type HeroArt } from '@/shell/Hero';
export { openPlayer } from '@/shell/playFromShell';
export { playingId, playsHere, usePlaying, type PlayingItem } from '@/shell/playing';
export { SearchEverythingLink } from '@/shell/SearchEverythingLink';
export { useShell } from '@/shell/store';
export { Tools } from '@/shell/Tools';
export { useSettingsValue } from '@/shell/useSettings';
export { useVisibleSources } from '@/shell/useVisibleSources';
export { useLongPress } from '@/features/live/hooks/useLongPress';
export { useNow } from '@/features/live/hooks/useNow';
export { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
export { displayChannelName } from '@/features/live/lib/channelName';
export { canCatchUp, formatClock, formatDay, formatTimeRange, ms } from '@/features/live/lib/epgTime';
export { ChannelLogo, ChannelName } from '@/features/live/components/ChannelLogo';
export { ContextMenu, type MenuEntry } from '@/features/live/components/ContextMenu';
export { useRecordingCapabilities, useRemindersEnabled, useScheduleActions, useScheduleIndex } from '@/features/recording/hooks';
export { markFor } from '@/features/recording/lib/schedule';
export { useLocked } from '@/features/parental/useLocked';
export { openExternalUrl } from '@/features/settings/lib/links';
export { intlLocale } from '@/lib/intl';
export { MULTIVIEW_PATH } from '@/features/multiview/paths';
export { useAccountRoom, type AccountRoom } from '@/features/multiview/streamRoom';
export { useMultiviewMenuItem } from '@/features/multiview/useMultiviewMenuItem';

/** Putting several games on the Multi-view wall, and taking that back: only behind a press. */
export const loadWall = async () => ({ ...(await import('@/features/multiview/fillWall')), ...(await import('@/features/multiview/store')) });
/** Live's playChannel and playCatchup, which load the player: only ever behind a press. */
export const loadPlayback = () => import('@/features/live/lib/playback');
/** The player store, for the zap context after a Watch. */
export const loadPlayerStore = () => import('@/features/player/store');
