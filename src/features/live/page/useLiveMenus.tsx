import { CalendarClock, Circle, EyeOff, ListPlus, ListVideo, Pencil, SlidersHorizontal, Square } from 'lucide-react';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { itemKey, type Category, type Channel, type ContentType, type CustomList, type Source } from '@/api/types';
import { openAddChannels, openAddGroupToList, openManageLists } from '@/features/lists';
import { openEditListItems } from '@/features/lists/store';
import { useLockMenuItems } from '@/features/parental/lockMenu';
import { markFor, useCanRecord, useScheduleIndex, type RecordDialogs } from '@/features/recording';

import { ContextMenu, type MenuEntry, type MenuItem } from '../components/ContextMenu';
import { channelMenuHeader, useChannelMenuItems } from '../hooks/useChannelMenuItems';
import { displayChannelName, plainChannelName } from '../lib/channelName';
import { onAir, type ChannelAt } from './channelView';

type Point = { x: number; y: number };

export interface LiveMenusArgs {
  sourceId: string;
  contentType: ContentType;
  sourceOf(id: string): Source | undefined;
  now: number;
  offset: number;
  strip: boolean;
  locked(channel: Channel): boolean;
  play(channel: Channel): void;
  toggleFavorite(channel: Channel, favorite: boolean): void;
  onPrograms(channel: Channel): void;
  onMapGuide(channel: Channel): void;
  recording: RecordDialogs;
  /** Where the guide opens on a group, at a channel's row. */
  guideHref(groupId: string | undefined, channel?: Channel): string;
  onHideGroup(group: Category): void;
  onManage(): void;
}

export interface LiveMenus {
  openChannel(pos: Point, at: ChannelAt): void;
  openGroup(pos: Point, group: Category): void;
  openList(pos: Point, list: CustomList): void;
  /** To be drawn once by the page. */
  menus: ReactNode;
}

const ICON = 'size-4';

/** The menus of Live's channels, groups and lists. */
export function useLiveMenus(p: LiveMenusArgs): LiveMenus {
  const { t } = useTranslation(['live', 'lists']);
  const navigate = useNavigate();
  const { sourceId, contentType, now, offset, strip, recording, guideHref, onHideGroup, onManage } = p;
  const radio = contentType === 'radio';
  const [channelMenu, setChannelMenu] = useState<{ pos: Point; at: ChannelAt } | null>(null);
  const [groupMenu, setGroupMenu] = useState<{ pos: Point; group: Category } | null>(null);
  const [listMenu, setListMenu] = useState<{ pos: Point; list: CustomList } | null>(null);

  // ---- a channel's
  const at = channelMenu?.at;
  const channel = at?.channel ?? null;
  const shownName = channel ? displayChannelName(channel.name, strip) : '';
  // What is on a locked channel waits for the PIN, here as on its card.
  const cur = at && channel ? onAir(at.nowNext, now, offset, p.locked(channel)).cur : undefined;
  const schedule = useScheduleIndex();
  const canRecord = useCanRecord();
  const record = useMemo((): MenuItem[] => {
    if (!channel) return [];
    const running = (cur && markFor(schedule, channel.ref, cur).recording) ?? schedule.recordingChannels.get(itemKey(channel.ref));
    if (running) {
      const label = running.status === 'recording' ? t('stopRecording') : t('cancelRecording');
      return [{ id: 'record-stop', label, icon: <Square className={ICON} />, onSelect: () => recording.stop(running) }];
    }
    if (!canRecord) return [];
    return [{ id: 'record', label: t('recordEllipsis'), icon: <Circle className={`${ICON} fill-live text-live`} />, onSelect: () => recording.ask({ ref: channel.ref, channelName: shownName, program: cur }) }];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `recording` is made anew on every render; what it calls stays
  }, [channel, cur, schedule, canRecord, shownName, t]);
  const guide = useMemo(
    () => (channel && !radio ? { label: t('openGroupInGuide'), icon: <CalendarClock className={ICON} />, onSelect: () => void navigate(guideHref(channel.categoryId || undefined, channel)) } : undefined),
    [channel, radio, t, navigate, guideHref],
  );
  const channelItems = useChannelMenuItems(channel, {
    source: channel ? p.sourceOf(channel.ref.sourceId) : undefined,
    favorite: at?.favorite,
    onPlay: p.play,
    onToggleFavorite: p.toggleFavorite,
    onMapGuide: p.onMapGuide,
    ...(radio ? undefined : { onPrograms: p.onPrograms }),
    record,
    ...(guide ? { guide } : undefined),
    editHints: true,
    // The page's clock: the hook's own would make new entries on every render.
    now,
  });

  // ---- a group's
  const group = groupMenu?.group;
  const lockItems = useLockMenuItems(group ? { sourceId, contentType, kind: 'category', targetId: group.id, name: group.name } : null);
  const groupItems = useMemo((): MenuEntry[] => {
    if (!group) return [];
    return [
      {
        id: 'group-add-to-list',
        label: t('addGroupToList'),
        icon: <ListPlus className={ICON} />,
        disabled: group.itemCount === 0,
        onSelect: () => openAddGroupToList({ sourceId, contentType: radio ? 'radio' : 'live', categoryId: group.id, name: group.name, count: group.itemCount }),
      },
      ...(radio ? [] : [{ id: 'group-guide', label: t('openGroupInGuide'), icon: <CalendarClock className={ICON} />, onSelect: () => void navigate(guideHref(group.id)) }]),
      { id: 'sep-hide', type: 'separator' },
      { id: 'group-hide', label: t('hideGroup'), icon: <EyeOff className={ICON} />, onSelect: () => onHideGroup(group) },
      { id: 'group-manage', label: t('manageCategoriesEllipsis'), icon: <SlidersHorizontal className={ICON} />, onSelect: onManage },
      { id: 'sep-lock', type: 'separator' },
      ...lockItems,
    ];
  }, [group, lockItems, sourceId, radio, t, navigate, guideHref, onHideGroup, onManage]);

  // ---- a list's
  const list = listMenu?.list;
  const listItems = useMemo((): MenuEntry[] => {
    if (!list) return [];
    return [
      { id: 'list-add', label: t('lists:addChannels'), icon: <ListPlus className={ICON} />, onSelect: () => openAddChannels(list.id) },
      { id: 'list-edit', label: t('lists:editChannels'), icon: <Pencil className={ICON} />, disabled: list.itemCount === 0, onSelect: () => openEditListItems(list.id) },
      { id: 'list-manage', label: t('lists:manageLists'), icon: <ListVideo className={ICON} />, onSelect: () => openManageLists(list.id) },
    ];
  }, [list, t]);

  const closeChannel = useCallback(() => setChannelMenu(null), []);
  const closeGroup = useCallback(() => setGroupMenu(null), []);
  const closeList = useCallback(() => setListMenu(null), []);
  return {
    openChannel: useCallback((pos: Point, of: ChannelAt) => setChannelMenu({ pos, at: of }), []),
    openGroup: useCallback((pos: Point, of: Category) => setGroupMenu({ pos, group: of }), []),
    openList: useCallback((pos: Point, of: CustomList) => setListMenu({ pos, list: of }), []),
    menus: (
      <>
        <ContextMenu
          pos={channelMenu?.pos ?? null}
          items={channelItems}
          {...(channel ? { header: channelMenuHeader(channel, shownName, cur?.title) } : undefined)}
          // Spoken as the page draws it, not as the provider writes it ("US| ").
          label={plainChannelName(channel?.name, strip)}
          onClose={closeChannel}
        />
        <ContextMenu pos={groupMenu?.pos ?? null} items={groupItems} label={group ? plainChannelName(group.name, false) : ''} onClose={closeGroup} />
        <ContextMenu pos={listMenu?.pos ?? null} items={listItems} label={list?.name ?? ''} onClose={closeList} />
      </>
    ),
  };
}
