import { Check, ChevronDown, LayoutGrid, LayoutList, ListVideo, SlidersHorizontal } from 'lucide-react';
import { memo, useId, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';

import { LIVE_LIST_PREFIX } from '@/api/bootPrefetch';
import type { Category, CustomList, Source } from '@/api/types';
import { useRouteIntent } from '@/shell/routeIntent';
import { KEEP_SCROLL } from '@/shell/scrollMemory';
import { Tools } from '@/shell/Tools';
import { ChipRow, Menu, SearchInput, SegmentedControl, buttonClass, chipClass, cn, type MenuItem } from '@/ui';
import { chipFadePx } from '@/ui/ChipRow';

import { ChannelName } from '../components/ChannelLogo';
import { QualityFilterButton, type LiveQuality } from '../components/QualityFilterButton';
import { LIVE_VIEW_ID } from '../hooks/useLiveViewChannels';
import { GroupsPanel, type GroupsPanelProps } from './GroupsPanel';
import type { LiveLayout } from './layout';

/** As many groups as a row of chips can be looked through; the Groups panel has all of them. */
export const CHIPS_MAX = 24;

export interface FindField {
  value: string;
  ref: RefObject<HTMLInputElement | null>;
  onChange(value: string): void;
  /** Leave the field for the list: Down, Enter, or Escape with nothing typed. */
  onLeave(): void;
}

export interface LiveToolsProps {
  radio: boolean;
  sourceId: string;
  sources: readonly Source[];
  source: Source | undefined;
  /** The groups to show, in their order. */
  groups: readonly Category[];
  lists: readonly CustomList[];
  /** The group, view or list that is open; undefined for all channels. */
  activeId: string | undefined;
  /** Words are being looked for: what is under the tools is then no group's. */
  searching: boolean;
  hrefFor(id?: string): string;
  onChoose(): void;
  find: FindField;
  quality: LiveQuality;
  layout: LiveLayout;
  onLayout(layout: LiveLayout): void;
  onListMenu(pos: { x: number; y: number }, list: CustomList): void;
  panel: Omit<GroupsPanelProps, 'anchor' | 'id'> & { onToggle(): void };
}

const Chip = memo(function Chip({ id, to, on, onChoose, title, children }: { id?: string; to: string; on: boolean; onChoose(): void; title?: string | undefined; children: ReactNode }) {
  // A rest on the chip reads its first channels ahead, so a press shows them at once.
  const intent = useRouteIntent(to);
  return (
    <Link {...intent} to={to} state={KEEP_SCROLL} onClick={onChoose} title={title} data-chip={id} aria-current={on ? 'page' : undefined} className={chipClass(on, 'max-w-60')}>
      {children}
    </Link>
  );
});

/** All channels, the user's favorites, the groups and the user's lists, in one row that scrolls sideways. */
function Chips({ radio, groups, lists, activeId, searching, hrefFor, onChoose, onListMenu, onGroupMenu, onMore }: Pick<LiveToolsProps, 'radio' | 'groups' | 'lists' | 'activeId' | 'searching' | 'hrefFor' | 'onChoose' | 'onListMenu'> & {
  onGroupMenu: GroupsPanelProps['onMenu'];
  onMore(): void;
}) {
  const { t } = useTranslation('live');
  const row = useRef<HTMLDivElement>(null);
  const many = groups.length > CHIPS_MAX;
  // The open group has its chip wherever it is in the list.
  const chosen = many ? groups.slice(CHIPS_MAX).find((g) => g.id === activeId) : undefined;
  const chips = many ? [...groups.slice(0, CHIPS_MAX), ...(chosen ? [chosen] : [])] : groups;

  // The chosen chip is in view, on arrival and when it was chosen elsewhere. Only the row moves.
  useLayoutEffect(() => {
    const list = row.current;
    const chip = searching ? null : list?.querySelector<HTMLElement>('[aria-current]');
    if (!list || !chip) return;
    const edge = chipFadePx(list);
    const l = list.getBoundingClientRect();
    const c = chip.getBoundingClientRect();
    if (c.left < l.left + edge) list.scrollLeft -= l.left + edge - c.left;
    else if (c.right > l.right - edge) list.scrollLeft += c.right - l.right + edge;
  }, [activeId, searching, chips.length]);

  // The menu of the group's or the list's heading.
  const onContextMenu = (e: MouseEvent) => {
    const id = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-chip]')?.dataset['chip'] : undefined;
    const group = groups.find((g) => g.id === id);
    const list = lists.find((l) => listViewId(l.id) === id);
    if (!group && !list) return;
    e.preventDefault();
    const pos = { x: e.clientX, y: e.clientY };
    if (group) onGroupMenu(pos, group);
    else if (list) onListMenu(pos, list);
  };

  const own = lists.map((l) => (
    <Chip key={`list-${l.id}`} id={listViewId(l.id)} to={hrefFor(listViewId(l.id))} on={!searching && activeId === listViewId(l.id)} onChoose={onChoose} title={l.name}>
      <ListVideo aria-hidden size={16} className="-ms-1 shrink-0" />
      <span dir="auto" className="truncate">
        {l.name}
      </span>
    </Chip>
  ));
  const on = (id: string | undefined) => !searching && activeId === id;
  const recent = (
    <Chip to={hrefFor(LIVE_VIEW_ID.recent)} on={on(LIVE_VIEW_ID.recent)} onChoose={onChoose}>
      {t(radio ? 'recentStationsGroup' : 'recentGroup')}
    </Chip>
  );
  return (
    <ChipRow ref={row} role="group" aria-label={t('groups')} data-testid="live-chips" wrapperClassName="flex-1" onContextMenu={onContextMenu}>
      <Chip to={hrefFor()} on={on(undefined)} onChoose={onChoose}>
        {t(radio ? 'allStations' : 'allChannels')}
      </Chip>
      <Chip to={hrefFor(LIVE_VIEW_ID.favorites)} on={on(LIVE_VIEW_ID.favorites)} onChoose={onChoose}>
        {t('favoritesGroup')}
      </Chip>
      {/* What they made themselves stays in reach of a provider with hundreds of groups. */}
      {many && own}
      {many && recent}
      {chips.map((g) => (
        <Chip key={g.id} id={g.id} to={hrefFor(g.id)} on={on(g.id)} onChoose={onChoose} title={g.name}>
          <ChannelName name={g.name} className="truncate" />
        </Chip>
      ))}
      {!many && own}
      {!many && recent}
      {many && (
        <button type="button" onClick={onMore} className={chipClass(false)} data-testid="live-more-groups">
          {t('allGroups')}
        </button>
      )}
    </ChipRow>
  );
}

/** A custom list's id in the page's address, beside the groups' own. */
const listViewId = (listId: string): string => LIVE_LIST_PREFIX + listId;
export const listIdOf = (id: string | undefined): string | undefined => (id?.startsWith(LIVE_LIST_PREFIX) ? id.slice(LIVE_LIST_PREFIX.length) : undefined);

/** The provider whose channels are on show, where there are several. */
function SourcePicker({ sources, sourceId, radio }: { sources: readonly Source[]; sourceId: string; radio: boolean }) {
  const { t } = useTranslation('live');
  const navigate = useNavigate();
  const current = sources.find((s) => s.id === sourceId);
  const items: MenuItem[] = sources.map((s) => ({
    id: s.id,
    label: <span dir="auto">{s.name}</span>,
    // Room for the tick on every row, so the names line up.
    icon: <Check aria-hidden size={16} className={cn(s.id !== sourceId && 'invisible')} />,
    onSelect: () => void navigate(`/s/${encodeURIComponent(s.id)}/${radio && (s.radioCount ?? 0) > 0 ? 'radio' : 'live'}`),
  }));
  return (
    <Menu
      items={items}
      align="start"
      passArrows
      label={current ? t('sourceNamed', { name: current.name }) : t('guideSource')}
      triggerClassName={buttonClass('secondary', 'md', 'max-w-52 min-w-0 shrink-0')}
      trigger={
        <>
          <span dir="auto" className="truncate">
            {current?.name ?? t('guideSource')}
          </span>
          <ChevronDown aria-hidden size={16} className="-me-1 shrink-0 text-fg-muted" />
        </>
      }
    />
  );
}

/**
 * Live's tools: whose channels, which group, all the groups, a field to find one, and how they are
 * laid out. One line under the bar; two where the window is too narrow for it, three on a phone.
 */
export function LiveTools(p: LiveToolsProps) {
  const { t } = useTranslation('live');
  const navigate = useNavigate();
  const groupsButton = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const { find, radio, sourceId, panel } = p;
  const hasRadio = radio || (p.source?.radioCount ?? 0) > 0;
  const several = p.sources.length > 1;
  // Words for both providers and both kinds take a third of a laptop's line, so the chips get their own sooner.
  const crowded = several || hasRadio;
  // With both, a phone's line of them has room for the picture of the Groups button only.
  const tight = several && hasRadio;

  const onFindKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.nativeEvent.isComposing)) {
      e.preventDefault();
      find.onLeave();
    } else if (e.key === 'Escape') {
      // The first Escape clears the words, the second goes back to the list.
      e.preventDefault();
      e.stopPropagation();
      if (find.value) find.onChange('');
      else find.onLeave();
    }
  };
  const layouts = useMemo(
    () => [
      { value: 'cards' as const, label: t('cardsView'), icon: <LayoutGrid aria-hidden size={16} /> },
      { value: 'list' as const, label: t('listView'), icon: <LayoutList aria-hidden size={16} /> },
    ],
    [t],
  );

  return (
    <Tools className={cn('mt-2 max-[60rem]:flex-wrap', crowded && 'max-[88rem]:flex-wrap')} data-testid="live-tools">
      {/* The line of its own comes first: flex-basis fills it and the rest wraps under it. */}
      <div className={cn('order-2 flex min-w-0 flex-1 max-[60rem]:order-first max-[60rem]:basis-full', crowded && 'max-[88rem]:order-first max-[88rem]:basis-full')}>
        <Chips radio={radio} groups={p.groups} lists={p.lists} activeId={p.activeId} searching={p.searching} hrefFor={p.hrefFor} onChoose={p.onChoose} onListMenu={p.onListMenu} onGroupMenu={panel.onMenu} onMore={panel.onToggle} />
      </div>
      {several && (
        <div className={cn('order-1 flex min-w-0 max-sm:[&>*]:flex-1', tight ? 'max-sm:flex-[1_1_6rem]' : 'max-sm:flex-[1_1_40%]')} data-testid="live-source">
          <SourcePicker sources={p.sources} sourceId={sourceId} radio={radio} />
        </div>
      )}
      {hasRadio && (
        <SegmentedControl
          value={radio ? 'radio' : 'live'}
          options={[
            { value: 'live', label: t('tv'), testId: 'live-kind-tv' },
            { value: 'radio', label: t('radio'), testId: 'live-kind-radio' },
          ]}
          label={t('tvOrRadio')}
          onChange={(kind) => void navigate(`/s/${encodeURIComponent(sourceId)}/${kind}`)}
          className="order-1 shrink-0"
        />
      )}
      <button
        ref={groupsButton}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={panel.open}
        aria-controls={panel.open ? panelId : undefined}
        aria-keyshortcuts="Control+B"
        onClick={panel.onToggle}
        className={buttonClass('secondary', 'md', cn('order-3 shrink-0', tight ? 'max-sm:aspect-square max-sm:px-0' : 'max-sm:flex-[1_1_40%]'))}
        data-testid="live-groups-toggle"
      >
        <SlidersHorizontal aria-hidden size={16} />
        <span className={cn(tight && 'max-sm:sr-only')}>{t('groups')}</span>
      </button>
      <SearchInput
        // On a phone it leaves room beside it for the two buttons that follow, and for no more.
        className={cn(
          'order-4 w-56 max-[60rem]:w-auto max-[60rem]:min-w-40 max-[60rem]:flex-1 max-sm:min-w-24 max-sm:flex-[1_1_calc(100%-11.5rem)]',
          crowded && 'max-[88rem]:w-auto max-[88rem]:min-w-40 max-[88rem]:flex-1',
        )}
        value={find.value}
        onChange={find.onChange}
        onKeyDown={onFindKey}
        ref={find.ref}
        // Ctrl+F and "/" land here (the shell's page-search rule).
        data-page-search=""
        aria-keyshortcuts="Control+F /"
        placeholder={t(radio ? 'searchStations' : 'searchChannels')}
        label={t(radio ? 'searchStations' : 'searchChannels')}
      />
      {/* A station has no picture to judge. */}
      {!radio && (
        <span className="order-5 inline-flex shrink-0">
          <QualityFilterButton min={p.quality.min} hideUntagged={p.quality.hideUntagged} onChange={p.quality.update} />
        </span>
      )}
      <SegmentedControl<LiveLayout>
        value={p.layout}
        options={layouts.map(({ value, label, icon }) => ({
          value,
          label,
          content: (
            <span className="inline-flex items-center gap-2">
              {icon}
              <span className={cn('max-[75rem]:sr-only', !crowded && 'max-[60rem]:not-sr-only')}>{label}</span>
            </span>
          ),
          testId: `live-layout-${value}`,
        }))}
        label={t('showAs')}
        onChange={p.onLayout}
        className="order-6 shrink-0"
      />
      <GroupsPanel {...panel} anchor={groupsButton} id={panelId} />
    </Tools>
  );
}
