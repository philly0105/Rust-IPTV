/**
 * "Groups in this tab": every playlist group that feeds the tab, under Series, Movies and Live,
 * each with its source, title count, facets and language, and a switch that leaves it out of the
 * tab (`settings.streaming.excludedGroups`). The switch flips at once (the settings cache changes
 * before the answer) and the tab's queries refetch. Groups hidden in Movies, Series or Live TV
 * never feed a tab; they are listed as hidden with a link to where they are unhidden.
 *
 * A filter field narrows the list; a long list is virtualized against the sheet's own scroller.
 */

import { EyeOff } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { invalidate } from '@/api/query';
import type { ServiceGroup, ServiceId, Settings } from '@/api/types';
import { DEFAULT_SETTINGS, SERVICE_NAMES, serviceGroupKey } from '@/api/types';
import { useUpdateSettings } from '@/features/settings/lib/useUpdateSettings';
import { useSourceMap } from '@/features/vod/hooks/queries';
import { useSettingsValue } from '@/shell/useSettings';
import { Badge, Button, Dialog, SearchInput, Skeleton, Switch, cn, useListVirtualizer, useRowHeight } from '@/ui';

import { useServiceGroups } from '../hooks/queries';
import { isBrandFacet, brandName, useLanguageNamer } from './shared';

/** Above this many lines the list is virtualized; below it every row is in the document. */
export const GROUPS_VIRTUAL_FROM = 60;
const ROW_H = 64;
const HEAD_H = 40;

type Kind = ServiceGroup['contentType'];
const KIND_ORDER: readonly Kind[] = ['series', 'movie', 'live'];

type Line = { type: 'head'; kind: Kind; count: number } | { type: 'group'; group: ServiceGroup; key: string };

const selectStreaming = (s: Settings) => s.streaming ?? DEFAULT_SETTINGS.streaming;

export function GroupsSheet({ service, open, onClose }: { service: ServiceId; open: boolean; onClose(): void }) {
  const { t } = useTranslation('streaming');
  const groups = useServiceGroups(service, { enabled: open });
  const streaming = useSettingsValue(selectStreaming).data ?? DEFAULT_SETTINGS.streaming;
  const update = useUpdateSettings();
  const [filter, setFilter] = useState('');
  const excluded = useMemo(() => new Set(streaming.excludedGroups), [streaming.excludedGroups]);

  // Latest settings for the write: two quick switches must not undo each other.
  const latest = useRef(streaming);
  latest.current = streaming;
  const setIncluded = useCallback(
    async (key: string, include: boolean) => {
      const cur = latest.current;
      const next = include ? cur.excludedGroups.filter((k) => k !== key) : [...cur.excludedGroups.filter((k) => k !== key), key];
      const ok = await update({ streaming: { ...cur, excludedGroups: next } });
      if (ok) void invalidate('services.');
    },
    [update],
  );

  const lines = useMemo<Line[]>(() => {
    const q = filter.trim().toLowerCase();
    const all = (groups.data ?? []).filter((g) => !q || g.name.toLowerCase().includes(q));
    const out: Line[] = [];
    for (const kind of KIND_ORDER) {
      const of = all.filter((g) => g.contentType === kind);
      if (of.length === 0) continue;
      out.push({ type: 'head', kind, count: of.length });
      for (const g of of) out.push({ type: 'group', group: g, key: serviceGroupKey(g) });
    }
    return out;
  }, [groups.data, filter]);

  const total = groups.data?.length ?? 0;
  const name = SERVICE_NAMES[service];

  let body: ReactNode;
  if (groups.isError && !groups.data) {
    body = (
      <div role="alert" className="flex flex-col items-start gap-3 py-6">
        <p className="font-medium text-fg">{t('groupsFailedTitle')}</p>
        <Button variant="secondary" onClick={() => void groups.refetch()} loading={groups.isFetching}>
          {t('retry')}
        </Button>
      </div>
    );
  } else if (!groups.data) {
    body = (
      <div aria-hidden className="flex flex-col gap-3 py-2">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full rounded-md" />
        ))}
      </div>
    );
  } else {
    body = (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <p className="text-sm text-fg-muted" data-testid="streaming-groups-description">
          {t('groupsDescription', { count: total, service: name })}
        </p>
        <SearchInput value={filter} onChange={setFilter} placeholder={t('groupsFilter')} size="sm" data-autofocus="" />
        {lines.length === 0 ? (
          <p className="py-6 text-sm text-fg-muted">{t('groupsNone', { query: filter.trim() })}</p>
        ) : (
          <GroupLines lines={lines} excluded={excluded} onToggle={setIncluded} />
        )}
      </div>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      placement="end"
      className="w-[min(92vw,32rem)]"
      bodyClassName="flex min-h-0 flex-1 flex-col pt-4"
      title={t('groupsTitle')}
      testId="streaming-groups-sheet"
    >
      {body}
    </Dialog>
  );
}

function GroupLines({ lines, excluded, onToggle }: { lines: readonly Line[]; excluded: ReadonlySet<string>; onToggle(key: string, include: boolean): void }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowH = useRowHeight(ROW_H);
  const headH = useRowHeight(HEAD_H);
  const virtual = lines.length > GROUPS_VIRTUAL_FROM;
  const v = useListVirtualizer({
    count: virtual ? lines.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (lines[i]?.type === 'head' ? headH : rowH),
    overscan: 8,
  });
  // A new UI scale, density or filter changes the heights: drop the sizes laid out before.
  useEffect(() => v.measure(), [rowH, headH, lines, v]);

  const draw = (line: Line) => (line.type === 'head' ? <KindHeading kind={line.kind} count={line.count} /> : <GroupRow group={line.group} groupKey={line.key} excluded={excluded.has(line.key)} onToggle={onToggle} />);

  return (
    <div ref={scrollRef} className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1" data-testid="streaming-groups-list" data-virtual={virtual || undefined}>
      {virtual ? (
        <div style={{ height: v.getTotalSize(), position: 'relative' }}>
          {v.getVirtualItems().map((row) => {
            const line = lines[row.index];
            if (!line) return null;
            return (
              <div key={line.type === 'head' ? `head-${line.kind}` : line.key} className="absolute start-0 w-full" style={{ top: row.start, height: line.type === 'head' ? headH : rowH }}>
                {draw(line)}
              </div>
            );
          })}
        </div>
      ) : (
        lines.map((line) => (
          <div key={line.type === 'head' ? `head-${line.kind}` : line.key} style={{ minHeight: line.type === 'head' ? headH : rowH }}>
            {draw(line)}
          </div>
        ))
      )}
    </div>
  );
}

function KindHeading({ kind, count }: { kind: Kind; count: number }) {
  const { t } = useTranslation('streaming');
  const label = kind === 'series' ? t('groupsSectionSeries') : kind === 'movie' ? t('groupsSectionMovies') : t('groupsSectionLive');
  return (
    <h3 className="flex h-full items-end gap-2 pb-1.5 text-sm font-semibold text-fg">
      {label}
      <span className="tabular text-xs font-normal text-fg-subtle">{count}</span>
    </h3>
  );
}

function GroupRow({ group, groupKey, excluded, onToggle }: { group: ServiceGroup; groupKey: string; excluded: boolean; onToggle(key: string, include: boolean): void }) {
  const { t } = useTranslation('streaming');
  const sources = useSourceMap();
  const langName = useLanguageNamer();
  const source = sources.get(group.sourceId)?.name;
  const count = group.contentType === 'live' ? t('channelCount', { count: group.itemCount }) : t('titleCount', { count: group.itemCount });
  const included = !excluded;
  const section = group.contentType === 'live' ? t('sectionLiveTv') : group.contentType === 'movie' ? t('sectionMovies') : t('sectionSeries');
  const sectionPath = `/s/${encodeURIComponent(group.sourceId)}/${group.contentType === 'movie' ? 'movies' : group.contentType === 'series' ? 'series' : 'live'}`;

  return (
    <div
      className={cn('flex h-full items-center gap-3 border-b border-divider py-2', group.hidden || excluded ? 'text-fg-muted' : 'text-fg')}
      data-testid="streaming-group-row"
      data-group={groupKey}
      data-hidden={group.hidden || undefined}
      data-excluded={excluded || undefined}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span dir="auto" className="truncate text-sm font-medium">
          {group.name}
        </span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted">
          {source && <span className="truncate">{source}</span>}
          <span className="tabular">{count}</span>
          {group.lang && <Badge variant="outline">{langName(group.lang)}</Badge>}
          {group.facets
            .filter((f) => f !== 'hevc' && f !== 'dolby-audio')
            .map((f) => (
              <Badge key={f} variant="neutral">
                {isBrandFacet(f) ? brandName(f) : t(`facet_${f}`)}
              </Badge>
            ))}
          {group.hidden && (
            <span className="inline-flex items-center gap-1">
              <EyeOff aria-hidden size={12} />
              {t('groupsHiddenNote', { section })}{' '}
              <Link to={sectionPath} className="text-accent underline-offset-2 hover:underline">
                {t('groupsHiddenLink', { section })}
              </Link>
            </span>
          )}
          {!group.hidden && excluded && <span>{t('groupsLeftOut')}</span>}
        </span>
      </div>
      {!group.hidden && <Switch checked={included} onCheckedChange={(on) => onToggle(groupKey, on)} aria-label={t('groupsShow', { group: group.name })} />}
    </div>
  );
}
