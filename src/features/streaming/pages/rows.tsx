/**
 * The rows of Home, Series and Movies. Each row asks for its titles only once it comes within a
 * screen or so of the view, and holds its place with a skeleton the size of the real row until
 * they arrive, so nothing below it jumps. Rows are memoised on stable props; the shared lookups
 * (My List, resume points, locks) come from the page's TabMarksProvider.
 */

import { memo, useCallback, useMemo, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { rpcKey } from '@/api/query';
import { rpcRaw } from '@/api/transport';
import type { Channel, ItemRef, Page, ServiceGroup, ServiceId, ServiceKind, ServiceRow } from '@/api/types';
import { itemKey, SERVICE_NAMES } from '@/api/types';
import { useSourceMap } from '@/features/vod/hooks/queries';
import { playFromShell } from '@/shell/playFromShell';
import { useQueries } from '@tanstack/react-query';

import { rowTitlesArgs, useServiceContinue, useServiceGroups, useServiceMyList, useServiceTitles } from '../hooks/queries';
import { BrandTiles, ContinueRow, NumberedRow, TitleRow, continueView, secondsLeft, type BrandTileView, type TitleRowLabels, type TitleView } from '../kit/content';
import { useInView } from '../kit/content/hooks';
import { serviceBrowsePath, servicePath } from '../nav';
import { PreviewActions } from './PreviewActions';
import { brandName, useRowTitle, useTabMarks, useTitleViews, type CardCallbacks } from './shared';

/** Titles a row asks for. */
export const ROW_LIMIT = 30;
/** How far ahead of the view a row starts loading. */
export const ROW_LOAD_MARGIN = '800px 0px';
/** Live channels in the Live row, and the groups they come from. */
export const LIVE_ROW_LIMIT = 30;
export const LIVE_ROW_GROUPS = 3;

export interface RowContext {
  service: ServiceId;
  kind: ServiceKind | undefined;
  lang: string | undefined;
  labels: TitleRowLabels;
  cards: CardCallbacks;
  /** Remembers which card opened, for the way back. */
  onOpen(rowId: string, index: number): void;
}

const previewActions = (view: TitleView) => <PreviewActions view={view} />;

/** Watches a holder element and reports when it nears the view (stays true once seen). */
function useNear(): [React.RefObject<HTMLDivElement | null>, boolean] {
  const ref = useRef<HTMLDivElement>(null);
  const near = useInView(ref, { margin: ROW_LOAD_MARGIN, sticky: true });
  return [ref, near];
}

/** One row `services.rows` gave: ordinary, or the top ten beside numerals. */
export const ServiceTitleRow = memo(function ServiceTitleRow({ row, ctx, numbered, eager }: { row: ServiceRow; ctx: RowContext; numbered: boolean; eager: boolean }) {
  const { t } = useTranslation('streaming');
  const rowTitle = useRowTitle(ctx.service);
  const [ref, near] = useNear();
  const { id: rowId, kind: rowKind, facet, year, sort } = row;
  const args = useMemo(
    () => ({ ...rowTitlesArgs({ id: rowId, kind: rowKind, facet, year, sort }, { service: ctx.service, kind: ctx.kind, lang: ctx.lang }), limit: ROW_LIMIT }),
    // The row's shape, not its count: a new count must not ask again.
    [rowId, rowKind, facet, year, sort, ctx.service, ctx.kind, ctx.lang],
  );
  const q = useServiceTitles(args, { enabled: near || eager });
  const views = useTitleViews(q.data?.items);
  const onOpen = useCallback((_: TitleView, index: number) => ctx.onOpen(row.id, index), [ctx, row.id]);
  const Row = numbered ? NumberedRow : TitleRow;
  return (
    <div ref={ref} data-svc-page="row-holder" data-row-holder={row.id}>
      <Row
        id={row.id}
        title={rowTitle(row)}
        count={t('titleCount', { count: row.count })}
        seeAll={{ label: t('seeAll'), href: serviceBrowsePath(ctx.service, row.id, ctx.kind) }}
        titles={views}
        loading={!q.isError}
        empty={q.isError ? <RowFailed retry={() => void q.refetch()} /> : undefined}
        labels={ctx.labels}
        hrefFor={ctx.cards.hrefFor}
        onOpen={onOpen}
        previewActions={previewActions}
        myList={ctx.cards.myList}
        prefetch={ctx.cards.prefetch}
        eager={eager}
      />
    </div>
  );
});

function RowFailed({ retry }: { retry(): void }) {
  const { t } = useTranslation('streaming');
  return (
    <p role="alert" className="flex items-center gap-3 text-sm text-fg-muted">
      {t('rowFailed')}
      <button type="button" className="font-semibold text-accent hover:text-accent-hover" onClick={retry}>
        {t('retry')}
      </button>
    </p>
  );
}

/** Continue watching on this service (one kind on Series and Movies). */
export const ContinueSection = memo(function ContinueSection({ ctx }: { ctx: RowContext }) {
  const { t } = useTranslation('streaming');
  const q = useServiceContinue(ctx.service);
  const marks = useTabMarks();
  const views = useMemo(() => {
    if (!q.data) return undefined;
    return q.data
      .filter((p) => !p.watched && (!ctx.kind || p.ref.contentType === ctx.kind))
      .map((p) => {
        const left = secondsLeft(p);
        return { view: continueView(p, { locked: marks.locked({ ref: p.ref }), onMyList: marks.myList.has(itemKey(p.ref)) }), left };
      });
  }, [q.data, ctx.kind, marks]);
  const lefts = useMemo(() => new Map(views?.map((v) => [v.view.key, v.left])), [views]);
  const timeLeft = useCallback(
    (view: TitleView) => {
      const s = lefts.get(view.key);
      return s !== undefined && s > 0 ? t('timeLeft', { count: Math.max(1, Math.round(s / 60)) }) : undefined;
    },
    [lefts, t],
  );
  const list = useMemo(() => views?.map((v) => v.view), [views]);
  const onOpen = useCallback((_: TitleView, index: number) => ctx.onOpen('continue', index), [ctx]);
  if (q.isError || (list && list.length === 0)) return null;
  return (
    <ContinueRow
      id="continue"
      title={t('rowContinue')}
      titles={list}
      labels={ctx.labels}
      hrefFor={ctx.cards.hrefFor}
      onOpen={onOpen}
      timeLeft={timeLeft}
      myList={ctx.cards.myList}
      prefetch={ctx.cards.prefetch}
      eager
    />
  );
});

/** My List on this service, newest saves first. */
export const MyListSection = memo(function MyListSection({ ctx }: { ctx: RowContext }) {
  const { t } = useTranslation('streaming');
  const q = useServiceMyList(ctx.service);
  const marks = useTabMarks();
  const list = useMemo<TitleView[] | undefined>(
    () =>
      q.data
        ?.filter((e) => !ctx.kind || e.ref.contentType === ctx.kind)
        .map((e) => entryView(e.ref, e.snapshot.title, e.snapshot.posterUrl, { onMyList: true, watched: e.watched, locked: marks.locked({ ref: e.ref }) })),
    [q.data, ctx.kind, marks],
  );
  const onOpen = useCallback((_: TitleView, index: number) => ctx.onOpen('my-list', index), [ctx]);
  if (q.isError || (list && list.length === 0)) return null;
  return (
    <TitleRow
      id="my-list"
      title={t('rowMyList')}
      count={list ? t('titleCount', { count: list.length }) : undefined}
      seeAll={{ label: t('seeAll'), href: servicePath(ctx.service, 'my-list') }}
      titles={list}
      labels={ctx.labels}
      hrefFor={ctx.cards.hrefFor}
      onOpen={onOpen}
      previewActions={previewActions}
      myList={ctx.cards.myList}
      prefetch={ctx.cards.prefetch}
      eager
    />
  );
});

/** A card view from a saved entry's snapshot. */
export function entryView(ref: ItemRef, title: string, posterUrl: string | undefined, extras: Partial<TitleView>): TitleView {
  return { key: itemKey(ref), ref, title, ...(posterUrl ? { posterUrl } : {}), ...extras };
}

/** Disney+'s brand tiles, one per brand row (Marvel, Pixar, Star Wars, National Geographic). */
export const BrandSection = memo(function BrandSection({ rows, ctx }: { rows: readonly ServiceRow[]; ctx: RowContext }) {
  const { t } = useTranslation('streaming');
  const tiles = useMemo<BrandTileView[]>(
    () =>
      rows.flatMap((r) =>
        r.facet && (r.facet === 'marvel' || r.facet === 'star-wars' || r.facet === 'pixar' || r.facet === 'nat-geo')
          ? [{ facet: r.facet, name: brandName(r.facet), count: t('titleCount', { count: r.count }) }]
          : [],
      ),
    [rows, t],
  );
  const hrefFor = useCallback((tile: BrandTileView) => serviceBrowsePath(ctx.service, `facet-${tile.facet}`, ctx.kind), [ctx.service, ctx.kind]);
  return <BrandTiles title={t('rowBrands')} tiles={tiles} labels={{ previous: ctx.labels.previous, next: ctx.labels.next }} hrefFor={hrefFor} />;
});

/**
 * Live channels from the first live groups that name the service. A card plays its channel through
 * the player's dynamic entry; See all opens the first group in Live TV. Asks for nothing until it
 * nears the view.
 */
export const LiveSection = memo(function LiveSection({ ctx }: { ctx: RowContext }) {
  const groups = useServiceGroups(ctx.service);
  const live = useMemo<ServiceGroup[]>(() => (groups.data ?? []).filter((g) => g.contentType === 'live' && !g.hidden && !g.excluded && g.itemCount > 0).slice(0, LIVE_ROW_GROUPS), [groups.data]);
  return live.length > 0 ? <LiveRow ctx={ctx} live={live} /> : null;
});

function LiveRow({ ctx, live }: { ctx: RowContext; live: readonly ServiceGroup[] }) {
  const { t } = useTranslation('streaming');
  const sources = useSourceMap();
  const [ref, near] = useNear();
  const pages = useQueries({
    queries: live.map((g) => {
      const args = { sourceId: g.sourceId, categoryId: g.categoryId, query: { offset: 0, limit: LIVE_ROW_LIMIT, sort: 'number' as const, dir: 'asc' as const } };
      return {
        queryKey: rpcKey('catalog.channels', args),
        queryFn: async ({ signal }: { signal: AbortSignal }) => (await rpcRaw('catalog.channels', args, { signal })) as Page<Channel>,
        enabled: near,
      };
    }),
  });
  const channels = useMemo(() => {
    const out: Channel[] = [];
    for (const p of pages) for (const c of p.data?.items ?? []) if (out.length < LIVE_ROW_LIMIT) out.push(c);
    return out;
  }, [pages]);
  const byKey = useMemo(() => new Map<string, Channel>(channels.map((c) => [itemKey(c.ref), c])), [channels]);
  const views = useMemo<TitleView[] | undefined>(
    () => (pages.length > 0 && pages.every((p) => p.data !== undefined) ? channels.map((c) => entryView(c.ref, c.name, c.logoUrl, {})) : undefined),
    [pages, channels],
  );
  const play = useCallback(
    (view: TitleView) => {
      const channel = byKey.get(view.key);
      const source = channel ? sources.get(channel.ref.sourceId) : undefined;
      if (!channel || !source) return;
      void playFromShell({ ref: channel.ref, title: channel.name, isLive: true, sourceKind: source.kind, channel, categoryId: channel.categoryId, ...(channel.logoUrl ? { posterUrl: channel.logoUrl } : {}) });
    },
    [byKey, sources],
  );
  const labels = useMemo(() => ({ ...ctx.labels, ratingLabel: undefined }), [ctx.labels]);
  const first = live[0]!;
  const failed = pages.some((p) => p.isError);
  return (
    <div ref={ref} data-svc-page="row-holder" data-row-holder="live">
      <TitleRow
        id="live"
        title={t('rowLive', { service: SERVICE_NAMES[ctx.service] })}
        seeAll={{ label: t('rowLiveSeeAll'), href: `/s/${encodeURIComponent(first.sourceId)}/live/${encodeURIComponent(first.categoryId)}` }}
        titles={failed ? [] : views}
        empty={failed ? <RowFailed retry={() => pages.forEach((p) => void p.refetch())} /> : undefined}
        labels={labels}
        onOpen={play}
        art="landscape"
      />
    </div>
  );
}

/** Pseudo row ids a look's `rowOrder` may name besides the core's. */
export type SectionId = 'continue' | 'my-list' | 'brands' | 'live';

export interface Section {
  id: string;
  node: ReactNode;
}

/**
 * The viewer's own rows. Every service puts what you were watching and what you saved near the
 * top, so a look that orders the catalogue rows without naming these leaves them there.
 */
const VIEWER_SECTIONS: ReadonlySet<string> = new Set<SectionId>(['continue', 'my-list']);

/**
 * Sorts sections by the look's `rowOrder`: listed ids (or prefixes ending in '-') in that order,
 * after Continue watching and My List unless the look names those itself; the rest follow in
 * their own order.
 */
export function orderSections<T extends { id: string }>(sections: readonly T[], rowOrder: readonly string[] | undefined): T[] {
  if (!rowOrder || rowOrder.length === 0) return [...sections];
  const rank = (id: string) => {
    const i = rowOrder.findIndex((o) => (o.endsWith('-') ? id.startsWith(o) : id === o));
    if (i !== -1) return i;
    return VIEWER_SECTIONS.has(id) ? -1 : rowOrder.length;
  };
  return sections
    .map((s, i) => ({ s, i, r: rank(s.id) }))
    .sort((x, y) => x.r - y.r || x.i - y.i)
    .map((x) => x.s);
}

