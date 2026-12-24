import { LayoutGrid, LoaderCircle, Plus, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { itemKey } from '@/api/types';
import { ChannelLogo, ChannelName } from '@/features/live/components/ChannelLogo';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { displayChannelName, plainChannelName } from '@/features/live/lib/channelName';

import { Button, cn, EmptyState, TOUCH_TARGET } from '../deps';
import type { QuickPick } from '../quickPicks';

export interface PicksProps {
  /** Slot a pick goes into. */
  slot: number;
  /** A tile is being moved: nothing goes up meanwhile. */
  disabled: boolean;
  /** Up to three channels watched lately or kept as favorites, each one press away from the wall. */
  picks: readonly QuickPick[];
  /** Accounts with every stream in use: their picks are marked as the picker marks its rows. */
  limitedSources: ReadonlySet<string>;
  picksLoading: boolean;
  /** Key of the pick being put up, while its parental check runs. */
  pending: string | null;
  onAdd(slot: number): void;
  onPick(p: QuickPick, slot: number): void;
}

/** Widths of the placeholder names, varied like real channel names. */
const SKELETON_NAMES = ['w-24', 'w-16', 'w-20'];

/** One pick: the channel by its logo and name, on a dark pill. */
const PICK = 'flex h-9 w-full min-w-0 items-center gap-2 rounded-control ps-1.5 pe-3';

/**
 * The picks as pills. `room` has the classes that show each of them, by its place: a small free
 * place on the wall has room for one or two.
 */
function Picks({ slot, disabled, picks, limitedSources, picksLoading, pending, onPick, className, room }: Omit<PicksProps, 'onAdd'> & { className: string; room?: readonly string[] }) {
  const { t } = useTranslation('multiview');
  const { stripCountryPrefix } = useDisplayPrefs();
  if (picksLoading) {
    return (
      <div aria-hidden data-testid="multiview-quick-picks-skeleton" className={cn(className, 'motion-safe:animate-pulse')}>
        {SKELETON_NAMES.map((w, i) => (
          <div key={w} className={cn('min-w-0', room?.[i])}>
            <div className={cn(PICK, TOUCH_TARGET, 'bg-hover')}>
              <span className="size-6 shrink-0 rounded-sm bg-hover" />
              <span className={cn('h-3 rounded-sm bg-hover', w)} />
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <ul aria-label={t('quickPicksTitle')} data-testid="multiview-quick-picks" className={className}>
      {picks.map((p, i) => {
        const k = itemKey(p.ref);
        const busy = pending === k;
        // The name the picker and Live TV give the channel (settings.stripCountryPrefix).
        const name = displayChannelName(p.title, stripCountryPrefix);
        // Heard as toasts word it ("ESPN HD (US)"); the tooltip keeps the provider's name.
        const spoken = plainChannelName(p.title, stripCountryPrefix);
        const limited = limitedSources.has(p.ref.sourceId);
        return (
          <li key={k} className={cn('min-w-0', room?.[i])}>
            <button
              type="button"
              aria-label={limited ? `${t('pickerAddLabel', { name: spoken })}, ${t('errorLimitTitle')}` : t('pickerAddLabel', { name: spoken })}
              title={limited ? `${name}: ${t('errorLimitTitle')}` : name}
              aria-busy={busy || undefined}
              disabled={disabled || (pending !== null && !busy)}
              onClick={() => onPick(p, slot)}
              className={cn(
                PICK,
                TOUCH_TARGET,
                'pill-dark text-start text-sm font-semibold text-fg hover:pill-dark-hover active:bg-pressed disabled:cursor-not-allowed disabled:opacity-42',
                'motion-safe:transition-colors motion-safe:duration-(--duration-fast)',
              )}
            >
              <ChannelLogo src={p.logo} sourceId={p.ref.sourceId} name={name} size={24} className="rounded-[26%]" />
              <ChannelName name={p.title} strip={stripCountryPrefix} className="min-w-0 flex-1 truncate" />
              {busy ? (
                <LoaderCircle aria-hidden size={16} className="shrink-0 text-fg-muted motion-safe:animate-spin" />
              ) : limited ? (
                <TriangleAlert aria-hidden size={16} data-testid="multiview-quick-pick-limit" className="shrink-0 text-warning" />
              ) : (
                <Plus aria-hidden size={16} className="shrink-0 text-fg-muted" />
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Which picks a free place has room for beside "Add a channel". Every place is 16:9, so its width
 * also sets its height: the small one beside a large picture keeps two in a 1100 px window and all
 * three in a 1440 px one. On a touch screen a pick is 44 px, so each waits for a wider (so taller)
 * place. On a phone the place takes its content's height and keeps them all.
 */
const ROOM = [
  '',
  'hidden @[20rem]/slot:block pointer-fine:@[15rem]/slot:block @max-2xl/wall:block',
  'hidden @[26rem]/slot:block pointer-fine:@[19rem]/slot:block @max-2xl/wall:block',
];

/**
 * The next free place: anywhere on it opens the picker, and up to three channels watched lately or
 * kept as favorites go up with one press. Tiles fill the slots in order, so it is the only free one
 * drawn: a second would put the channel here too, not where it was pressed.
 */
export function FreeSlot({ slot, disabled, picks, picksLoading, onAdd, ...rest }: PicksProps) {
  const { t } = useTranslation('multiview');
  const offers = picksLoading || picks.length > 0;
  return (
    <div
      role="group"
      aria-label={t('tileSheetSubtitle', { slot: slot + 1 })}
      data-testid="multiview-next-slot"
      data-slot={slot + 1}
      data-next=""
      className="@container/slot group/slot relative isolate rounded-lg bg-hover text-fg-muted inset-ring inset-ring-divider has-[[data-slot-focus]:hover]:text-fg motion-safe:transition-colors"
    >
      <button
        type="button"
        data-slot-focus={slot}
        data-testid="multiview-empty-slot"
        disabled={disabled}
        aria-label={t('slotEmptyLabel', { slot: slot + 1 })}
        onClick={() => onAdd(slot)}
        className="absolute inset-0 -z-1 rounded-[inherit] hover:bg-hover active:bg-active disabled:cursor-not-allowed motion-safe:transition-colors"
      />
      <div className={cn('pointer-events-none flex size-full flex-col items-center justify-center gap-2.5 p-3', disabled && 'opacity-42')}>
        <span
          aria-hidden
          data-testid="multiview-next-slot-add"
          className={cn('flex flex-col items-center gap-2 text-center text-ui font-semibold', offers && '@[15rem]/slot:flex-row @[15rem]/slot:gap-1.5')}
        >
          <Plus size={22} strokeWidth={2.25} className="shrink-0" />
          {t('addChannel')}
        </span>
        {/* Under 15rem a pick would show a few letters of a name, and IPTV names share their first
            ones ("US| NBA TV FHD", "US| NBC FHD"): there the place only opens the picker. */}
        {offers ? (
          <div data-testid="multiview-next-slot-picks" className="pointer-events-auto hidden w-full max-w-68 @[15rem]/slot:block">
            <Picks {...rest} slot={slot} disabled={disabled} picks={picks} picksLoading={picksLoading} room={ROOM} className="grid gap-1" />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Nothing on the wall: what it is for, the way to the picker, and the picks. */
export function EmptyWall({ onAdd, ...rest }: PicksProps) {
  const { t } = useTranslation('multiview');
  const offers = rest.picksLoading || rest.picks.length > 0;
  return (
    <div className="grid w-full place-content-center justify-items-center gap-6 pb-10">
      <EmptyState
        icon={<LayoutGrid />}
        title={t('emptyTitle')}
        description={t('emptyBody')}
        className="min-h-0 pt-6 pb-0"
        action={
          <Button variant="primary" size="lg" icon={<Plus aria-hidden size={20} />} data-slot-focus={0} data-testid="multiview-add" onClick={() => onAdd(0)}>
            {t('addChannel')}
          </Button>
        }
      />
      {offers ? (
        <div className="grid w-full max-w-160 justify-items-center gap-2.5 px-6">
          <p aria-hidden className="text-body-sm text-fg-muted">
            {t('quickPicksTitle')}
          </p>
          <Picks {...rest} className="flex max-w-full flex-wrap justify-center gap-2 max-sm:w-full max-sm:flex-col" />
        </div>
      ) : null}
    </div>
  );
}
