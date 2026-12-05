import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { epgOffsetMinutesOf } from '@/api/bootPrefetch';
import { useRpcQuery } from '@/api/query';
import { absoluteProxyUrl } from '@/api/transport';
import type { Source } from '@/api/types';
import { ChannelLogo } from '@/features/live/components/ChannelLogo';
import { usePagedChannels } from '@/features/live/hooks/usePagedChannels';
import { displayChannelName } from '@/features/live/lib/channelName';
import { openChannelSource, playChannel } from '@/features/live/lib/playback';
import { useSettings } from '@/shell/useSettings';
import { useVisibleSources } from '@/shell/useVisibleSources';
import { useListVirtualizer } from '@/ui/virtualizer';

import { nativeBridge, nativePlay, registerTvPageApi, type NativePlayerEvent } from './bridge';
import { INITIAL_FOCUS, moveFocus, normalizeFocus, tvColumns, tvKeyOf, zapIndex, type TvColumn, type TvCounts, type TvFocus } from './focus';

/**
 * TV mode: Live TV for a remote, 3 to 4 metres away. `/tv` sits outside the desktop shell,
 * so there is no rail, no header and no mouse chrome: sources (when there are several), groups and
 * channels in columns, driven by the D-pad through {@link moveFocus}. OK plays the focused channel:
 * in the Fire TV app through the native player (bridge.ts), in a browser through the web player on
 * the regular Live page.
 *
 * Everything scales with the screen's height (the root font size is a thirtieth of it while TV mode
 * is open), so the same layout fits a 960x540 WebView and a 1080p browser.
 */
export function TvPage() {
  const rootPx = useTvScale();
  const { t } = useTranslation(['live', 'common']);
  const sources = useVisibleSources();
  const live = useMemo(() => (sources.data ?? []).filter((s) => s.channelCount > 0), [sources.data]);

  if (sources.isPending) return <TvMessage testId="tv-loading">{t('common:loading')}</TvMessage>;
  if (sources.error) return <TvMessage testId="tv-error">{sources.error.message}</TvMessage>;
  if (live.length === 0) return <TvMessage testId="tv-no-sources">{t('live:tvNoSources')}</TvMessage>;
  return <TvBrowser sources={live} rootPx={rootPx} />;
}

interface Group {
  id: string | undefined;
  name: string;
}

interface Notice {
  kind: 'locked' | 'error';
  text: string;
}

function TvBrowser({ sources, rootPx }: { sources: Source[]; rootPx: number }) {
  const { t } = useTranslation(['live', 'shell']);
  const navigate = useNavigate();
  const settings = useSettings().data;
  const strip = settings?.stripCountryPrefix;
  const [focus, setFocus] = useState<TvFocus>(() => ({ ...INITIAL_FOCUS, column: 'channels' }));
  const [notice, setNotice] = useState<Notice | null>(null);
  const source = sources[Math.min(focus.sources, sources.length - 1)] as Source;

  const categories = useRpcQuery('catalog.categories', { sourceId: source.id, contentType: 'live' });
  const groups = useMemo<Group[]>(
    () => [
      { id: undefined, name: t('live:allChannels') },
      ...(categories.data ?? []).filter((c) => !c.hidden && c.itemCount > 0).map((c) => ({ id: c.id, name: c.name })),
    ],
    [categories.data, t],
  );
  const group = groups[Math.min(focus.groups, groups.length - 1)];
  const channels = usePagedChannels({
    sourceId: source.id,
    categoryId: group?.id,
    withExtras: true,
    epgOffsetMinutes: epgOffsetMinutesOf(settings),
  });

  const counts: TvCounts = { sources: sources.length, groups: groups.length, channels: channels.total ?? 0 };
  const columns = tvColumns(counts);
  // Still counting: an empty list here is not yet known to be empty.
  const counting = categories.isLoading || channels.total === undefined;

  // A list that shrank (a refresh, a group that emptied) never leaves focus past its end.
  useEffect(() => {
    if (!counting) setFocus((f) => normalizeFocus(f, counts));
  }, [counting, counts.sources, counts.groups, counts.channels]);

  // The channel the native player shows, so a zap moves on from it even after focus moved.
  const playing = useRef<number | null>(null);
  // A zap or play that landed on a row whose page is still loading: played once it arrives.
  const pending = useRef<number | null>(null);

  const play = useCallback(
    async (index: number) => {
      const channel = channels.getChannel(index);
      if (!channel) {
        pending.current = index;
        channels.setVisibleRange(index, index + 1);
        return;
      }
      pending.current = null;
      setNotice(null);
      const name = displayChannelName(channel.name, strip);
      const nowTitle = channels.getNowNext(index)?.now?.title;
      const bridge = nativeBridge();
      if (!bridge) {
        // A browser: the web player, on the Live page of this group.
        await playChannel(channel, source.kind, nowTitle, name);
        void navigate(group?.id ? `/s/${source.id}/live/${encodeURIComponent(group.id)}` : `/s/${source.id}/live`);
        return;
      }
      try {
        // The parental gate: with no PIN dialog in TV mode, a locked channel is refused (fails closed).
        const src = await openChannelSource(channel, source, name);
        if (!src) {
          setNotice({ kind: 'locked', text: t('live:tvLocked') });
          return;
        }
        playing.current = index;
        nativePlay(bridge, {
          url: absoluteProxyUrl({ ...src, ref: src.ref ?? channel.ref }),
          kind: src.kind,
          title: name,
          ...(nowTitle ? { subtitle: nowTitle } : {}),
          ...(channel.number !== undefined ? { channelNumber: channel.number } : {}),
        });
      } catch (err) {
        setNotice({ kind: 'error', text: `${t('live:tvPlayFailed')}${err instanceof Error && err.message ? ` (${err.message})` : ''}` });
      }
    },
    [channels, strip, source, group, navigate, t],
  );

  useEffect(() => {
    const index = pending.current;
    if (index !== null && channels.getChannel(index)) void play(index);
  }, [channels.loaded, play]);

  // The latest state for the key handler and the app's callbacks, which are registered once.
  const latest = useRef({ focus, counts, play });
  latest.current = { focus, counts, play };

  const onKey = useCallback((e: KeyboardEvent) => {
    const key = tvKeyOf(e);
    if (!key) return;
    const { focus: f, counts: c, play: p } = latest.current;
    e.preventDefault();
    if (key === 'ok' && f.column === 'channels') {
      if (c.channels > 0) void p(f.channels);
      return;
    }
    setFocus(moveFocus(f, key, c));
  }, []);

  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onKey]);

  useEffect(
    () =>
      registerTvPageApi({
        zap(step: number) {
          const { focus: f, counts: c, play: p } = latest.current;
          if (c.channels === 0) return;
          const index = zapIndex(playing.current ?? f.channels, step, c.channels);
          setFocus({ ...f, column: 'channels', channels: index });
          void p(index);
        },
        back() {
          const { focus: f, counts: c } = latest.current;
          const next = moveFocus(f, 'back', c);
          if (next === f) return false;
          setFocus(next);
          return true;
        },
        onPlayer(event: NativePlayerEvent) {
          if (event.state === 'error') {
            setNotice({ kind: 'error', text: `${t('live:tvPlayFailed')}${event.message ? ` (${event.message})` : ''}` });
          } else if (event.state === 'closed') {
            playing.current = null;
          }
        },
      }),
    [t],
  );

  return (
    <div data-testid="tv-page" className="fixed inset-0 flex cursor-none flex-col gap-4 bg-bg p-8 text-fg">
      <div className="flex min-h-0 flex-1 gap-4">
        {columns.includes('sources') && (
          <TvColumnList
            column="sources"
            label={t('shell:sources')}
            count={sources.length}
            focus={focus}
            rowPx={Math.round(2.5 * rootPx)}
            className="w-1/5"
            renderRow={(i) => <span className="truncate">{sources[i]?.name}</span>}
          />
        )}
        <TvColumnList
          column="groups"
          label={t('live:groups')}
          count={groups.length}
          focus={focus}
          rowPx={Math.round(2.5 * rootPx)}
          className={columns.includes('sources') ? 'w-1/4' : 'w-1/3'}
          renderRow={(i) => <span className="truncate">{groups[i]?.name}</span>}
        />
        <TvColumnList
          column="channels"
          label={group?.name ?? ''}
          count={counts.channels}
          focus={focus}
          rowPx={Math.round(3.25 * rootPx)}
          className="min-w-0 flex-1"
          empty={channels.isLoading ? undefined : t('live:tvNoChannels')}
          onRange={channels.setVisibleRange}
          renderRow={(i) => {
            const channel = channels.getChannel(i);
            if (!channel) return <span className="h-4 w-1/2 rounded bg-surface-2" aria-hidden />;
            const now = channels.getNowNext(i)?.now;
            return (
              <>
                <span className="w-12 shrink-0 text-right text-fg-subtle tabular-nums">{channel.number ?? ''}</span>
                <ChannelLogo src={channel.logoUrl} name={channel.name} size={Math.round(2.2 * rootPx)} sourceId={channel.ref.sourceId} />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-semibold">{displayChannelName(channel.name, strip)}</span>
                  {now && <span className="truncate text-[0.8em] text-fg-muted">{now.title}</span>}
                </span>
              </>
            );
          }}
        />
      </div>
      <div className="flex items-center justify-between text-[0.8em] text-fg-subtle">
        <span>{t('live:tvHint')}</span>
        {notice && (
          <span role="status" data-testid="tv-notice" data-kind={notice.kind} className={notice.kind === 'error' ? 'text-danger' : 'text-warning'}>
            {notice.text}
          </span>
        )}
      </div>
    </div>
  );
}

interface TvColumnListProps {
  column: TvColumn;
  label: string;
  count: number;
  focus: TvFocus;
  /** Row height in px (a multiple of the root font size, which follows the screen: {@link useTvScale}). */
  rowPx: number;
  className?: string;
  empty?: string;
  renderRow(index: number): ReactNode;
  onRange?(start: number, end: number): void;
}

/**
 * One column: a virtualized list that keeps its focused row in view. The focused row of the active
 * column gets the focus ring; the other columns mark their chosen row.
 */
function TvColumnList({ column, label, count, focus, rowPx, className, empty, renderRow, onRange }: TvColumnListProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const index = focus[column];
  const active = focus.column === column;
  const virtualizer = useListVirtualizer<HTMLDivElement, HTMLDivElement>({
    count,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowPx,
    overscan: 6,
  });

  useLayoutEffect(() => {
    if (count > 0) virtualizer.scrollToIndex(Math.min(index, count - 1), { align: 'auto' });
  }, [index, count, virtualizer]);

  const items = virtualizer.getVirtualItems();
  const first = items[0]?.index;
  const last = items[items.length - 1]?.index;
  useEffect(() => {
    if (onRange && first !== undefined && last !== undefined) onRange(first, last + 1);
  }, [first, last, onRange]);

  return (
    <section className={`flex min-h-0 flex-col gap-2 ${className ?? ''}`} data-testid={`tv-column-${column}`} data-active={active || undefined}>
      <h2 className={`truncate px-3 text-[0.8em] font-semibold tracking-wide uppercase ${active ? 'text-accent' : 'text-fg-subtle'}`}>{label}</h2>
      <div
        ref={scroller}
        role="listbox"
        aria-label={label}
        aria-activedescendant={count > 0 ? `tv-${column}-${index}` : undefined}
        className="min-h-0 flex-1 overflow-hidden rounded-lg bg-surface"
      >
        {count === 0 && empty ? (
          <p className="p-4 text-fg-muted">{empty}</p>
        ) : (
          <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
            {items.map((item) => {
              const focused = item.index === index;
              return (
                <div
                  key={item.key}
                  id={`tv-${column}-${item.index}`}
                  role="option"
                  aria-selected={focused}
                  data-testid={`tv-${column}-row`}
                  data-focused={focused && active ? 'true' : undefined}
                  className={`absolute inset-x-0 flex items-center gap-3 rounded-md px-3 ${
                    focused ? (active ? 'bg-accent-solid text-accent-solid-fg ring-4 ring-focus' : 'bg-selected') : ''
                  }`}
                  style={{ top: item.start, height: rowPx }}
                >
                  {renderRow(item.index)}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

function TvMessage({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <div data-testid={testId} className="fixed inset-0 flex items-center justify-center bg-bg p-12 text-center text-fg">
      <p className="max-w-[40em] text-[1.2em]">{children}</p>
    </div>
  );
}

/** Rows of root-font-size text that fit the screen's height in TV mode. */
const TV_ROOT_LINES = 30;

/**
 * While TV mode is open, the root font size is a thirtieth of the screen's height (18 px in a
 * 960x540 WebView, 36 px at 1080p), so every rem-sized thing scales with the TV. Returns that size
 * in px, for the virtualized rows, which need their height in px.
 */
function useTvScale(): number {
  const [px, setPx] = useState(() => window.innerHeight / TV_ROOT_LINES);
  useLayoutEffect(() => {
    const root = document.documentElement;
    const before = root.style.fontSize;
    root.style.fontSize = `calc(100vh / ${TV_ROOT_LINES})`;
    const onResize = () => setPx(window.innerHeight / TV_ROOT_LINES);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      root.style.fontSize = before;
    };
  }, []);
  return px;
}
