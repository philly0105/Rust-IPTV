/**
 * The Live TV quality filter (`liveMinQuality`, `liveHideUntagged`). Both are settings the core
 * applies wherever live channels are listed (lists, counts, the guide, search, zapping, favorites,
 * recently watched, custom lists); quality is read from the provider's channel name. Radio has no
 * picture and is never filtered, so the page leaves the button out there.
 *
 * QualityFilterButton is a round button among Live's tools; while a minimum is set it is pale and
 * names it ("1080p+"), so a filter set weeks ago is never a mystery. It opens a small panel with the
 * lowest quality to list and a switch for channels whose name carries no quality tag.
 *
 * No player imports here: the guide's route chunk reads QualityEmptyState from this file, and the
 * custom list, Favorites and Recently watched pages read QualityFilterNote. Live adds
 * QualityFilterBar over its channels while a minimum is set.
 */

import { useQueryClient, type Query } from '@tanstack/react-query';
import { Hd, SlidersHorizontal } from 'lucide-react';
import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';

import type { ChannelQuality, Settings } from '@/api/types';
import { useUpdateSettings } from '@/features/settings/lib/useUpdateSettings';
import { useSettingsValue } from '@/shell/useSettings';
import { Button, buttonClass, cn, EmptyState, RadioGroup, Toggle, Tooltip, TOUCH_TARGET_SQUARE } from '@/ui';

import { PageNote } from './PageNote';
import { ToolPanel } from './ToolPanel';

/** What the filter writes: `liveMinQuality: null` turns it off. */
export type QualityPatch = Partial<Pick<Settings, 'liveMinQuality' | 'liveHideUntagged'>>;

type Choice = 'any' | ChannelQuality;

/** The panel's choices and their live.json labels. 'sd' would hide nothing tagged, so it is not offered. */
const CHOICES: readonly { value: Choice; key: string; short?: string }[] = [
  { value: 'any', key: 'qualityAny' },
  { value: 'hd', key: 'qualityHd', short: 'qualityShortHd' },
  { value: 'fhd', key: 'qualityFhd', short: 'qualityShortFhd' },
  { value: 'uhd', key: 'qualityUhd', short: 'qualityShortUhd' },
];

const selectMin = (s: Settings) => s.liveMinQuality ?? null;
const selectHideUntagged = (s: Settings) => s.liveHideUntagged === true;

/** What the core filters by quality and an empty state may stand for: read again by `loosen`. */
const FILTERED = ['catalog.', 'favorites.', 'recent.', 'lists.'] as const;
const isFiltered = (q: Query) => {
  const head = q.queryKey[0];
  return typeof head === 'string' && FILTERED.some((p) => head.startsWith(p));
};

/** The filter as set and the writes that change it. */
export interface LiveQuality {
  /** The lowest quality listed; null = off. */
  min: ChannelQuality | null;
  hideUntagged: boolean;
  /** The picker's write: optimistic, as every settings write. */
  update(patch: QualityPatch): void;
  /**
   * An empty state's write. "Show all qualities" turns the filter off on screen at once, but the
   * list's answer stays the filtered one until it is read again, so the page would show its plain
   * empty state ("No channels in this source") in between. `clearing` holds the quality one up
   * until the core has saved the change and the lists on screen are read again, whatever they
   * hold then, or until the route changes.
   */
  loosen(patch: QualityPatch): void;
  clearing: boolean;
  /** A minimum is set, or "Show all qualities" is still on its way: an empty list may be the filter's doing. */
  filtering: boolean;
}

export function useLiveQuality(): LiveQuality {
  const min = useSettingsValue(selectMin).data ?? null;
  const hideUntagged = useSettingsValue(selectHideUntagged).data ?? false;
  const updateSettings = useUpdateSettings();
  const queryClient = useQueryClient();
  const { pathname, search } = useLocation();
  const route = pathname + search;
  const [clearingAt, setClearingAt] = useState<string | null>(null);
  const clears = useRef(0);
  const update = useCallback((patch: QualityPatch) => void updateSettings(patch), [updateSettings]);
  const loosen = useCallback(
    (patch: QualityPatch) => {
      if (patch.liveMinQuality !== null) {
        update(patch);
        return;
      }
      const run = ++clears.current;
      setClearingAt(route);
      // Read after the save, so the answers are the unfiltered ones (a refetch the settings.changed
      // echo starts meanwhile takes this one's place, and this waits for it).
      void updateSettings(patch)
        .then((saved) => (saved ? queryClient.refetchQueries({ predicate: isFiltered, type: 'active' }) : undefined))
        .finally(() => {
          if (clears.current === run) setClearingAt(null);
        });
    },
    [queryClient, route, update, updateSettings],
  );
  const clearing = clearingAt === route;
  // The same object while nothing about it changes: Live's lists draw again with it.
  return useMemo(() => ({ min, hideUntagged, update, loosen, clearing, filtering: min !== null || clearing }), [min, hideUntagged, update, loosen, clearing]);
}

/** The panel's width at 100 % UI scale. */
const PANEL_WIDTH = 288;

export interface QualityFilterButtonProps {
  min: ChannelQuality | null;
  hideUntagged: boolean;
  onChange(patch: QualityPatch): void;
}

export function QualityFilterButton({ min, hideUntagged, onChange }: QualityFilterButtonProps) {
  const { t } = useTranslation('live');
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  const current = CHOICES.find((c) => c.value === (min ?? 'any'));
  const currentLabel = current ? t(current.key) : '';
  const name = t('qualityFilter');
  const options = CHOICES.map((c) => ({ value: c.value, label: t(c.key), testId: `live-quality-${c.value}` }));
  const tip = (
    <span className="flex flex-col">
      <span>{name}</span>
      {currentLabel ? <span className="opacity-80">{currentLabel}</span> : null}
    </span>
  );

  return (
    <>
      <Tooltip content={open ? null : tip} describe={false}>
        <button
          ref={trigger}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          data-testid="live-quality-filter"
          onClick={() => setOpen((o) => !o)}
          // An attribute, not a class of its own: pale has to win over the dark button's pointer and open states.
          data-on={min ? '' : undefined}
          className={buttonClass('secondary', 'md', cn('data-on:on-pale data-on:shadow-none data-on:hover:halo', min ? 'px-4' : ['w-11 px-0', TOUCH_TARGET_SQUARE]))}
        >
          <Hd aria-hidden size={20} className="shrink-0" />
          {min && current?.short ? <span aria-hidden>{t(current.short)}</span> : null}
          <span className="sr-only">{currentLabel ? `${name}, ${currentLabel}` : name}</span>
        </button>
      </Tooltip>
      <ToolPanel
        open={open}
        onClose={() => setOpen(false)}
        anchor={trigger}
        title={name}
        width={PANEL_WIDTH}
        id={panelId}
        testId="live-quality-panel"
        // Straight to the chosen quality, as a menu goes to its first item.
        focus={(panel) => {
          const radios = [...panel.querySelectorAll<HTMLInputElement>('[role="radiogroup"] input')];
          return radios.find((r) => r.checked) ?? radios[0];
        }}
      >
        <RadioGroup<Choice> label={name} value={min ?? 'any'} options={options} onValueChange={(v) => onChange({ liveMinQuality: v === 'any' ? null : v })} />
        <div className="mt-2 border-t border-divider px-3 pt-3 pb-2">
          <Toggle label={t('qualityHideUntagged')} checked={hideUntagged} disabled={min === null} onChange={(on) => onChange({ liveHideUntagged: on })} />
        </div>
        <p className="px-3 pb-2 text-caption text-fg-muted">{t('qualityFilterHint')}</p>
      </ToolPanel>
    </>
  );
}

/** Show all qualities, and Show untagged channels while they are hidden. */
function QualityActions({ quality }: { quality: LiveQuality }) {
  const { t } = useTranslation('live');
  return (
    <>
      <Button size="sm" loading={quality.clearing} onClick={() => quality.loosen({ liveMinQuality: null })} data-testid="live-quality-show-all">
        {t('qualityShowAll')}
      </Button>
      {quality.hideUntagged ? (
        <Button size="sm" onClick={() => quality.loosen({ liveHideUntagged: false })} data-testid="live-quality-show-untagged">
          {t('qualityShowUntagged')}
        </Button>
      ) : null}
    </>
  );
}

/**
 * The empty state of a live list the quality filter left empty (a group, All channels, a pinned
 * view, the guide): it says so and offers to show every quality, or the untagged channels again.
 */
export function QualityEmptyState({ quality }: { quality: LiveQuality }) {
  const { t } = useTranslation('live');
  return (
    <EmptyState
      icon={<SlidersHorizontal className="size-6" />}
      title={t('qualityEmpty')}
      description={t(quality.hideUntagged ? 'qualityEmptyHintUntagged' : 'qualityEmptyHint')}
      action={<QualityActions quality={quality} />}
    />
  );
}

/**
 * The line over Live's channels while a minimum is set and some are left (walkthrough-02): the
 * filter is a setting every page and device shares, and a press of a chip on Sports could set it, so
 * the list says it is filtered in words, with one press to show every channel again. An emptied list
 * says so in QualityEmptyState instead.
 */
export function QualityFilterBar({ quality }: { quality: LiveQuality }) {
  const { t } = useTranslation('live');
  if (!quality.min) return null;
  const short = CHOICES.find((c) => c.value === quality.min)?.short;
  return (
    <PageNote testId="live-quality-bar" action={t('qualityShowAll')} actionTestId="live-quality-bar-show-all" onAction={() => quality.loosen({ liveMinQuality: null })}>
      {t('qualityNote', { quality: short ? t(short) : quality.min.toUpperCase() })}
    </PageNote>
  );
}

/**
 * What the empty state of a custom list, Favorites or Recently watched adds while the filter is on,
 * on a line of its own under the page's actions. Those lists leave out the live channels the
 * filter hides, and the page cannot tell such a list from an empty one, so it keeps its own empty
 * state and says the filter may be why. Nothing while the filter is off.
 */
export function QualityFilterNote({ quality }: { quality: LiveQuality }) {
  const { t } = useTranslation('live');
  if (!quality.filtering) return null;
  return (
    <div className="flex basis-full flex-col items-center gap-2 pt-2" data-testid="live-quality-note">
      <p className="text-sm text-fg-muted">{t('qualityMayHide')}</p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <QualityActions quality={quality} />
      </div>
    </div>
  );
}
