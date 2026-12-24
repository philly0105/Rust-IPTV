import { Check, Ellipsis, Eraser, Grid2x2, LayoutPanelLeft, Maximize, Minimize, Plus, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { glassButton } from '@/features/player/components/glassButton';

import { Button, cn, IconButton, Menu, SegmentedControl, Slider, type MenuItem } from '../deps';
import { layoutFits, LAYOUTS, MAX_TILES, sameSizeLayout } from '../layout';
import type { MultiviewLayout } from '../types';

/** i18n key of each layout's name. */
export const LAYOUT_LABEL_KEYS: Record<MultiviewLayout, string> = {
  '1x2': 'layout1x2',
  '2x2': 'layout2x2',
  '1+3': 'layout1p3',
};

/** Where a control stands: on the page, or on the pictures (full screen, a short window), on a dark pill of its own. */
export type ControlTone = 'page' | 'picture';

interface LayoutProps {
  layout: MultiviewLayout;
  count: number;
  tone: ControlTone;
  onLayout(l: MultiviewLayout): void;
}

/** One picture large or all the same size: the choice there is once two channels are up. */
export function LayoutSwitch({ layout, count, tone, onLayout }: LayoutProps) {
  const { t } = useTranslation('multiview');
  if (count < 2) return null;
  return (
    <SegmentedControl<'large' | 'same'>
      label={t('layoutLabel')}
      // A phone on its side has room for the pictures of the layouts alone.
      {...(tone === 'picture' ? { tone: 'glass', className: 'cine-plate @max-5xl/stage:[&_button>span]:sr-only' } : {})}
      value={layout === '1+3' ? 'large' : 'same'}
      onChange={(v) => onLayout(v === 'large' ? '1+3' : sameSizeLayout(count))}
      options={[
        { value: 'large', label: t('layoutLarge'), icon: <LayoutPanelLeft aria-hidden size={16} className="rtl:-scale-x-100" />, testId: 'multiview-layout-large' },
        { value: 'same', label: t('layoutSame'), icon: <Grid2x2 aria-hidden size={16} />, testId: 'multiview-layout-same' },
      ]}
    />
  );
}

/**
 * The wall's menu: each layout by name (a grid of four can be wanted with two channels on it), and
 * Clear wall. A layout that cannot hold the channels stays in the list and says why.
 */
export function WallMenu({ layout, count, tone, onLayout, onClear }: LayoutProps & { onClear(): void }) {
  const { t } = useTranslation(['multiview', 'common']);
  if (count === 0) return null;
  const items: MenuItem[] = LAYOUTS.map((l) => {
    const fits = layoutFits(l, count);
    return {
      id: l,
      // Room for the tick on every row, so the names line up.
      icon: <Check aria-hidden size={16} className={cn(l !== layout && 'invisible')} />,
      label: (
        <>
          <span className="block truncate">{t(LAYOUT_LABEL_KEYS[l])}</span>
          {fits ? null : <span className="block text-caption whitespace-normal">{t('layout1x2Disabled')}</span>}
        </>
      ),
      disabled: !fits,
      onSelect: () => onLayout(l),
    };
  });
  items.push({ id: 'line', type: 'separator' }, { id: 'clear', label: t('clearWall'), icon: <Eraser aria-hidden size={16} />, onSelect: onClear });
  const label = t('common:moreActions');
  return tone === 'page' ? (
    <Menu items={items} label={label} />
  ) : (
    <Menu
      items={items}
      label={label}
      tooltip={label}
      trigger={<Ellipsis aria-hidden strokeWidth={3} className="size-5! rotate-90" />}
      triggerClassName={cn(glassButton('secondary', 'md'), 'w-11 px-0 pointer-coarse:min-w-[calc(44rem/15)]')}
    />
  );
}

/** The way to the picker. With every place taken it says so. */
export function AddChannel({ count, tone, icon = false, onAdd }: { count: number; tone: ControlTone; /** A round key with the plus alone (a phone's bar). */ icon?: boolean; onAdd(): void }) {
  const { t } = useTranslation('multiview');
  const full = count >= MAX_TILES;
  const label = full ? t('wallFull') : t('addChannel');
  if (icon) return <IconButton variant="primary" label={label} icon={<Plus aria-hidden size={18} />} disabled={full} onClick={onAdd} data-testid="multiview-add" />;
  if (tone === 'page') {
    return (
      <Button variant={full ? 'secondary' : 'primary'} icon={full ? undefined : <Plus aria-hidden size={18} />} disabled={full} onClick={onAdd} data-testid="multiview-add">
        {label}
      </Button>
    );
  }
  return (
    // And for the plus alone.
    <button
      type="button"
      className={cn(glassButton('secondary', 'md'), 'pointer-coarse:min-w-[calc(44rem/15)] @max-5xl/stage:w-11 @max-5xl/stage:px-0')}
      disabled={full}
      onClick={onAdd}
      data-testid="multiview-add"
    >
      <Plus aria-hidden className={cn(full && 'hidden @max-5xl/stage:block')} />
      <span className="@max-5xl/stage:sr-only">{label}</span>
    </button>
  );
}

export interface WallSoundProps {
  muted: boolean;
  volume: number;
  fullscreen: boolean;
  fullscreenSupported: boolean;
  tone: ControlTone;
  onToggleMute(): void;
  onVolume(v: number): void;
  onToggleFullscreen(): void;
}

/** The sound of the whole wall, and full screen. */
export function WallSound({ muted, volume, fullscreen, fullscreenSupported, tone, onToggleMute, onVolume, onToggleFullscreen }: WallSoundProps) {
  const { t } = useTranslation('multiview');
  const volumeId = useId();
  const percent = muted ? 0 : Math.round(volume * 100);
  const VolumeIcon = percent === 0 ? VolumeX : percent < 50 ? Volume1 : Volume2;
  const FullIcon = fullscreen ? Minimize : Maximize;
  const key = tone === 'page' ? ({ variant: 'secondary', size: 'lg' } as const) : ({ variant: 'secondary', className: 'cine-ctl' } as const);
  return (
    <div className={cn('flex shrink-0 items-center gap-3', tone === 'page' && 'max-sm:w-full')}>
      <IconButton
        {...key}
        label={muted ? t('unmuteAll') : t('muteAll')}
        icon={<VolumeIcon aria-hidden size={20} strokeWidth={2.25} />}
        shortcut="m"
        pressed={muted}
        onClick={onToggleMute}
        data-testid="multiview-mute"
      />
      <label htmlFor={volumeId} className="sr-only">
        {t('volume')}
      </label>
      <span className={cn('flex items-center', tone === 'picture' ? 'cine-plate h-11 rounded-control px-4' : 'max-sm:flex-1')}>
        <Slider
          id={volumeId}
          min={0}
          max={100}
          step={5}
          value={percent}
          aria-valuetext={`${percent}%`}
          onValueChange={(v) => onVolume(v / 100)}
          className={cn('w-26', tone === 'page' && 'max-sm:w-full')}
          data-testid="multiview-volume"
        />
      </span>
      <IconButton
        {...key}
        label={fullscreen ? t('exitFullscreen') : t('fullscreen')}
        icon={<FullIcon aria-hidden size={20} strokeWidth={2.25} />}
        // Where the window cannot fill the screen the key stays, off, and its tooltip says why.
        {...(fullscreenSupported ? { shortcut: 'f', onClick: onToggleFullscreen } : { tooltip: t('fullscreenUnavailable'), 'aria-disabled': true })}
        data-testid="multiview-fullscreen"
      />
    </div>
  );
}
