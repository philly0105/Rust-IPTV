/**
 * Home rails for custom lists: one rail per list switched to "Show on Home",
 * in the lists' order, with the channels' now-playing programme. Playing a
 * card zaps within that list. Loaded lazily by `CustomListRails` (rails.tsx).
 */

import { X } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useRpcQuery } from '@/api/query';
import { itemKey, type Channel, type CustomList } from '@/api/types';
import { intlLocale } from '@/lib/intl';
import { timeLeftText } from '@/lib/timeLeft';

import { ChannelCard, DashboardRail, WIDE_CARD, WIDE_CARD_PHONE, airingNow, displayChannelName, errorDescription, plainChannelName, programmeMinutesLeft, programmeProgress, swallowDoubleClick, toast, useDisplayPrefs, useLocked, useNow, usePendingRemovals, useVisibleSources } from '../deps';
import { useListActions } from '../hooks/useListActions';
import { useListItems } from '../hooks/useLists';
import { playFromList } from '../lib/play';
import { listPath } from '../paths';

/** Cards per rail; "See all" opens the list. */
export const LIST_RAIL_LIMIT = 24;

function ListRail({ list, sourceName }: { list: CustomList; sourceName: Map<string, string> }) {
  const { t, i18n } = useTranslation('lists');
  const { t: tl } = useTranslation('live');
  const { t: ts } = useTranslation('shell');
  const prefs = useDisplayPrefs();
  const items = useListItems(list.id);
  const { removeEntries } = useListActions();
  // Channels of a source in its delete-undo window are already gone, as on the other Home rails.
  const removingSources = usePendingRemovals((s) => s.ids);
  const entries = useMemo(
    () => (removingSources.size === 0 ? items.data : items.data?.filter((e) => !removingSources.has(e.ref.sourceId))),
    [items.data, removingSources],
  );
  const channels = useMemo(
    () => (entries ?? []).flatMap((e) => (e.available && e.channel ? [e.channel] : [])).slice(0, LIST_RAIL_LIMIT),
    [entries],
  );
  const itemCount = list.itemCount - ((items.data?.length ?? 0) - (entries?.length ?? 0));
  const refs = useMemo(() => channels.map((c) => c.ref), [channels]);
  const offset = prefs.epgOffsetMinutes;
  // The cards show the title and progress only: no descriptions, about half the bytes (L3-serve-ui-7).
  const nowNext = useRpcQuery(
    'epg.nowNext',
    offset ? { refs, offsetMinutes: offset, withDescription: false } : { refs, withDescription: false },
    { enabled: refs.length > 0, staleTime: 60_000 },
  );
  const now = useNow(60_000);
  const locked = useLocked(refs);
  const airing = useMemo(() => airingNow(nowNext.data, offset, now, locked), [nowNext.data, offset, now, locked]);
  const fmt = new Intl.NumberFormat(intlLocale(i18n.language));

  return (
    <DashboardRail<Channel>
      id={`list-${list.id}`}
      title={list.name}
      items={items.data ? channels : undefined}
      // An empty list skips the skeleton: it would only collapse again and shift Home (L3-vod-x4).
      loading={items.isPending && list.itemCount > 0}
      loaded={items.isSuccess}
      error={items.error ?? undefined}
      errorHint={t('localDataHint')}
      onRetry={() => void items.refetch()}
      seeAll={{ to: listPath(list.id) }}
      meta={<span className="shrink-0 text-ui text-fg-subtle tabular max-sm:hidden">{t('channelCount', { count: itemCount, formatted: fmt.format(itemCount) })}</span>}
      getKey={(c) => itemKey(c.ref)}
      cardWidth={WIDE_CARD}
      phoneCardWidth={WIDE_CARD_PHONE}
      skeletonAspect={16 / 9}
      drawWhenNear
      renderCard={(c, rail) => {
        const programme = airing.get(itemKey(c.ref));
        const minutes = programmeMinutesLeft(programme?.end, 0, now);
        const name = displayChannelName(c.name, prefs.stripCountryPrefix);
        // Read aloud and in toasts: the cleaned name ("ESPN HD (US)"), as the list page names it.
        const plain = plainChannelName(c.name, prefs.stripCountryPrefix);
        return (
          <ChannelCard
            rail={rail}
            // The provider's name: the card draws its country tag quietly, or hides it by the setting.
            name={c.name}
            logoUrl={c.logoUrl}
            now={programme?.title}
            still={programme?.icon}
            nowProgress={programmeProgress(programme?.start, programme?.end, 0, now)}
            left={minutes === undefined ? undefined : timeLeftText(minutes, t, i18n.language)}
            sourceName={sourceName.get(c.ref.sourceId)}
            isRadio={c.ref.contentType === 'radio'}
            locked={locked(itemKey(c.ref))}
            ariaLabel={ts('playTitle', { title: plain })}
            // Right click, the context-menu key and Shift+F10: Home's channel menu (its Play plays from the list too).
            channel={c}
            // Taken out of the list from Home, with the list page's Undo.
            menuExtra={[
              {
                id: 'remove-from-list',
                label: t('removeFromList'),
                icon: <X className="size-4" />,
                onSelect: () => {
                  const entry = entries?.find((e) => e.channel === c);
                  if (entry) removeEntries(list, [entry], plain);
                },
              },
            ]}
            onPlay={() => {
              swallowDoubleClick();
              void playFromList(c, list.id, programme?.title, name).catch((err: unknown) =>
                toast({ title: tl('playFailed', { name: plain }), description: errorDescription(err), variant: 'error' }),
              );
            }}
          />
        );
      }}
    />
  );
}

/** The rails of `lists` (those with Show on Home), loaded lazily by `CustomListRails`. */
export function ListRails({ lists }: { lists: readonly CustomList[] }) {
  const sources = useVisibleSources();
  // With one source its name under every card says nothing (and read like a programme): the card
  // says Live TV or Radio, as Home's other channel rails do.
  const sourceName = useMemo(() => {
    const all = sources.data ?? [];
    return new Map(all.length > 1 ? all.map((s) => [s.id, s.name]) : []);
  }, [sources.data]);
  return (
    <>
      {lists.map((l) => (
        <ListRail key={l.id} list={l} sourceName={sourceName} />
      ))}
    </>
  );
}
