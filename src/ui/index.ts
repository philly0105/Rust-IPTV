/**
 * UI primitives. Hand-rolled, Radix-free, styled with the design tokens.
 * Import from `@/ui` only; file layout inside this folder may change.
 */

export { cn } from './cn';
export { Button, IconButton, TOUCH_BAND, TOUCH_TARGET, TOUCH_TARGET_SQUARE, buttonClass, useBusyButtons } from './Button';
export type { ButtonProps, ButtonSize, ButtonVariant, IconButtonProps } from './Button';
export { Checkbox, Input, Radio, RadioGroup, Select, Slider, Switch, Textarea, Toggle, fieldClass } from './Field';
export type {
  CheckboxProps,
  InputProps,
  RadioGroupOption,
  RadioGroupProps,
  RadioProps,
  SelectOption,
  SelectProps,
  SliderProps,
  SwitchProps,
  TextareaProps,
  ToggleProps,
} from './Field';
export { SearchInput } from './SearchInput';
export type { SearchInputProps } from './SearchInput';
export { SEGMENT_TRACK, SegmentedControl, segmentClass } from './Segmented';
export type { SegmentedControlProps, SegmentedOption, SegmentedSize, SegmentedTone } from './Segmented';
export { BackButton, PAGE_COLUMN, Page, PageHeader, SEE_ALL_LINK, SectionHeader } from './Page';
export { BrandMark } from './BrandMark';
export type { BrandMarkProps } from './BrandMark';
export type { BackButtonProps, PageHeaderProps, PageProps, PageWidth, SectionHeaderProps } from './Page';
export { Billing, Facts, LiveFact, billScale } from './Billing';
export type { BillingProps, FactsProps } from './Billing';
export { Dialog } from './Dialog';
export type { DialogProps, DialogSize } from './Dialog';
export { Tabs, tabPanelProps } from './Tabs';
export { ChipRow, useChipInView } from './ChipRow';
export type { ChipRowProps } from './ChipRow';
export type { TabItem, TabsProps } from './Tabs';
export { Skeleton, SkeletonGrid, SkeletonList } from './Skeleton';
export type { SkeletonGridProps, SkeletonListProps, SkeletonProps } from './Skeleton';
export { EmptyState, ErrorState, ERROR_HINT_KEYS, ERROR_TITLE_KEYS, errorDescription } from './States';
export type { EmptyStateProps, ErrorStateProps } from './States';
export { VirtualList } from './VirtualList';
export type { VirtualItemState, VirtualListProps } from './VirtualList';
export { VirtualGrid, aspectRatio, gridLayout } from './VirtualGrid';
export { useListVirtualizer } from './virtualizer';
export { PAGE_SCROLLER, scrollerOf, usePageScroll } from './pageScroll';
export type { PageScroll } from './pageScroll';
export type { GridAspect, VirtualGridProps } from './VirtualGrid';
export { ToastViewport, dismissToast, focusToasts, toast, useToast, useToastStore } from './Toast';
export type { ToastOptions, ToastRecord, ToastVariant } from './Toast';
export { Badge, FilterChip, Kbd, LivePill, LockedChip, MetaLine, ProgressBar, TEXT_LINK, WatchedChip, chipClass, comboKeys, filterChipClass } from './Misc';
export type { BadgeProps, BadgeVariant, FilterChipProps, KbdProps, LivePillProps, MetaLineProps, ProgressBarProps, WatchedChipProps } from './Misc';
export { Poster, PosterCellWidthContext, PosterWidthContext, initialsOf, usePosterWidthBox } from './Poster';
export { TINT, hueOf, nameHue, oklchHex, tintFill, tintOf, tintVars, withAlpha, type Tint } from './tint';
export { identTones, type RoomSeed } from './room';
export { nameSeed, useArtSeed } from './artSeed';
export { motionOff } from './motion';
export type { PosterAspect, PosterProps } from './Poster';
export { NameTile } from './NameTile';
export { ShelfArrows, shelfStep, stepShelf } from './Shelf';
export type { ShelfArrowsProps } from './Shelf';
export { OpenCard, OpenLayer } from './OpenCard';
export type { OpenCardProps } from './OpenCard';
export { OPEN_REST_MS, useOpenRow } from './openRow';
export type { OpenAt, OpenBox, OpenCards, OpenRow, OpenRowOptions } from './openRow';
export { WideArt } from './WideArt';
export type { WideArtProps } from './WideArt';
export { SourceMonogram } from './SourceMonogram';
export type { SourceMonogramProps } from './SourceMonogram';
export { QUARTER_BLUR, useImageChain, whenIdle } from './image';
export type { ImageChain } from './image';
export { gateImage, pageIsScrolling } from './imageGate';
export { pauseWhenOffscreen } from './offscreen';
export { MENU_BOX, MENU_DANGER, MENU_ITEM, MENU_ITEM_PLAIN, MENU_SHEET_QUERY, Menu } from './Menu';
export type { MenuAction, MenuItem, MenuProps, MenuSeparator, MenuSheetHeader } from './Menu';
export { Tooltip, mergeRefs, useMergedRef, useTooltip } from './Tooltip';
export type { TooltipOptions, TooltipPlacement, TooltipProps, TooltipTone } from './Tooltip';
export { usePresence } from './presence';
export { focusableIn, isTypingTarget } from './focus';
export { DENSITY_FACTOR, scalePx, scaleRowPx, setUiScaleState, useDensity, useRowHeight, useScaledPx, useUiScale } from './scale';
export { CARD_ART, CARD_ART_CURSOR, CARD_ROOT } from './card';
export { ROW, ROW_ACTIONS, ROW_GRID, ROW_HIT, ROW_LINE, ROW_PICTURE, ROW_TEXT, ROW_TITLE, SHEET } from './rows';
