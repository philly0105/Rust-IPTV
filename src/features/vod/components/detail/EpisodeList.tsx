import { CircleCheck, Ellipsis } from 'lucide-react';
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { Episode } from '@/api/types';
import { useLongPress } from '@/features/live/hooks/useLongPress';
import { buttonMenuAnchor, menuHandlers } from '@/shell/dashboard/cards';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { CARD_ROOT, IconButton, cn, useListVirtualizer, usePageScroll, useRowHeight, useScaledPx } from '@/ui';

import { targetIndex } from '../../lib/gridNav';
import { DownloadButton } from './actions';
import { downloadedHref, useEpisodeFacts, type EpisodeFacts, type EpisodesProps } from './episodeFacts';
import { EpisodeLine } from './EpisodeLine';
import { EpisodePicture } from './EpisodePicture';

/** A row at 100 % scale: the picture beside the name, the line under it and two lines of plot. */
const ROW_H = 112;
/** The part of ROW_H that is Tailwind spacing, which compact density tightens: all but the words, so they never clip. */
const ROW_SPACING = 20;
/** A phone's row: the picture, a name of up to two lines and the line under it. */
const ROW_H_PHONE = 88;
const ROW_SPACING_PHONE = 16;
/** The picture's width, `w-28 sm:w-40`: 28 or 40 spacing steps of 3.75 px at 100 % scale. */
const PICTURE = 150;
const PICTURE_PHONE = 105;

export interface EpisodeListProps extends EpisodesProps {
  canDownload: boolean;
  /** The episode whose download is being started. */
  pendingDownload: string | null;
  onDownload: (ep: Episode) => void;
  onToggleWatched: (ep: Episode) => void;
}

/**
 * A season as a list, one episode per line, for a season too long for a row of cards and for whoever
 * likes to read the plots. It scrolls with the page, and only the rows near the view are there. The
 * arrow keys walk the rows, Home and End jump to its ends, a page at a time with Page up and Page down.
 */
export function EpisodeList({ canDownload, pendingDownload, onDownload, onToggleWatched, ...props }: EpisodeListProps) {
  const { episodes, downloads, onPlay, onMenu } = props;
  const { t } = useTranslation('vod');
  const facts = useEpisodeFacts(props);
  const list = useRef<HTMLDivElement>(null);
  const page = usePageScroll(list, true);
  const wide = useMediaQuery('(width >= 40rem)');
  const width = useScaledPx(wide ? PICTURE : PICTURE_PHONE, true);
  const wideRow = useRowHeight(ROW_H, ROW_SPACING);
  const phoneRow = useRowHeight(ROW_H_PHONE, ROW_SPACING_PHONE);
  const row = wide ? wideRow : phoneRow;
  const count = episodes.length;
  const v = useListVirtualizer({
    count,
    getScrollElement: page.scroller,
    estimateSize: () => row,
    overscan: 6,
    scrollMargin: page.margin,
    inPage: true,
  });
  const drawnAt = useRef(row);
  useLayoutEffect(() => {
    if (drawnAt.current === row) return;
    drawnAt.current = row;
    v.measure();
  }, [row, v]);

  const wanted = useRef<number | null>(null);
  const playAt = (index: number) => list.current?.querySelector<HTMLElement>(`[data-grid-index="${index}"]`);
  // A row that was not there yet takes the focus once the scroll has drawn it.
  useLayoutEffect(() => {
    const el = wanted.current === null ? null : playAt(wanted.current);
    if (!el) return;
    wanted.current = null;
    el.focus({ preventScroll: true });
  });
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.key === 'ArrowLeft' || e.key === 'ArrowRight') return;
    const at = Number((e.target as HTMLElement).closest<HTMLElement>('[data-grid-index]')?.dataset['gridIndex'] ?? NaN);
    const to = Number.isInteger(at) ? targetIndex(e.key, at, 1, count, Math.max(1, Math.floor(page.page() / row) - 1)) : null;
    if (to === null) return;
    e.preventDefault();
    page.reveal(to * row, (to + 1) * row);
    const el = playAt(to);
    if (el) el.focus({ preventScroll: true });
    else wanted.current = to;
  };

  return (
    <div ref={list} role="list" aria-label={t('episodes')} onKeyDown={onKeyDown} className="relative -mx-2" style={{ height: v.getTotalSize() }} data-testid="vod-episode-list">
      {v.getVirtualItems().map((item) => {
        const ep = episodes[item.index];
        if (!ep) return null;
        const f = facts(ep);
        return (
          <div key={ep.id} role="listitem" className="absolute inset-x-0 top-0 py-0.5" style={{ height: row, transform: `translateY(${item.start - v.options.scrollMargin}px)` }}>
            <EpisodeRow
              ep={ep}
              index={item.index}
              facts={f}
              width={width}
              onPlay={onPlay}
              onMenu={onMenu}
              actions={
                // On a phone they are in the row's menu: the name keeps the room.
                wide && (
                  <>
                    <IconButton
                      size="sm"
                      label={t(f.watched ? 'markEpisodeUnwatched' : 'markEpisodeWatched', { code: f.code })}
                      icon={<CircleCheck aria-hidden size={18} className={cn(f.watched && 'text-pale')} />}
                      onClick={() => onToggleWatched(ep)}
                      data-testid="episode-watched-toggle"
                    />
                    {canDownload && (
                      <DownloadButton
                        label={`${f.code} ${ep.title}`}
                        download={downloads.get(ep.id)}
                        pending={pendingDownload === ep.id}
                        onStart={() => onDownload(ep)}
                        downloadedHref={downloadedHref(f)}
                      />
                    )}
                  </>
                )
              }
            />
          </div>
        );
      })}
    </div>
  );
}

function EpisodeRow({
  ep,
  index,
  facts,
  width,
  actions,
  onPlay,
  onMenu,
}: {
  ep: Episode;
  index: number;
  facts: EpisodeFacts;
  width: number;
  actions: ReactNode;
} & Pick<EpisodesProps, 'onPlay' | 'onMenu'>) {
  const { t } = useTranslation('shell');
  const openMenu = (pos: { x: number; y: number }) => onMenu(ep, pos);
  const longPress = useLongPress((x, y) => openMenu({ x, y }));
  return (
    <div className={cn('flex h-full items-center gap-2 rounded-[1.125rem] px-2 hover:bg-hover motion-safe:transition-colors', facts.playing && 'bg-active')} data-testid="episode-row">
      <button
        type="button"
        data-grid-index={index}
        onClick={() => onPlay(ep)}
        {...menuHandlers<HTMLButtonElement>(openMenu)}
        {...longPress}
        aria-label={facts.label}
        aria-current={facts.playing ? 'true' : undefined}
        className={cn(CARD_ROOT, 'flex h-full min-w-0 flex-1 items-center gap-3 rounded-lg text-start sm:gap-4 pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]')}
      >
        <EpisodePicture ep={ep} facts={facts} width={width} small className="w-28 sm:w-40" />
        <span className="grid min-w-0 flex-1">
          <span dir="auto" title={facts.name} className="line-clamp-2 text-match-parent text-ui leading-5.5 font-semibold [overflow-wrap:anywhere] text-fg sm:line-clamp-1" data-testid="episode-title">
            {facts.name}
          </span>
          <EpisodeLine facts={facts} />
          {ep.plot && (
            <span dir="auto" title={ep.plot} className="line-clamp-2 max-w-[58rem] text-match-parent text-body-sm leading-5 text-fg-subtle max-sm:hidden">
              {ep.plot}
            </span>
          )}
        </span>
      </button>
      <span className="flex shrink-0 items-center gap-0.5 sm:gap-1" data-testid="episode-actions">
        {actions}
        <IconButton
          size="sm"
          label={t('moreActionsFor', { title: `${facts.code} ${ep.title}` })}
          tooltip={t('common:moreActions')}
          icon={<Ellipsis aria-hidden size={18} />}
          aria-haspopup="menu"
          onClick={(e) => openMenu(buttonMenuAnchor(e.currentTarget))}
          data-testid="episode-more"
        />
      </span>
    </div>
  );
}
