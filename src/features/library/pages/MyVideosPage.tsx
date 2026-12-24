/**
 * /my-videos: what plays without a connection. The recordings (the player's record button, scheduled
 * ones), then the finished downloads, an episode under its show, each newest first. The chip and the
 * search are in the URL.
 */

import { Disc3, Download as DownloadIcon, FolderOpen, HardDriveDownload, Play, Trash2 } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';

import { isDesktop } from '@/api/transport';
import type { Download, RecordingFile } from '@/api/types';
import { ContextMenu, type MenuEntry } from '@/features/live/components/ContextMenu';
import { useDisplayPrefs } from '@/features/live/hooks/useDisplayPrefs';
import { intlLocale, numberFormat } from '@/lib/intl';
import { LibraryPage } from '@/shell/LibraryPage';
import { buttonClass } from '@/ui/Button';

import { BrowseMoviesAction } from '../components/bits';
import { LinesSkeleton } from '../components/LinesSkeleton';
import { RecordingLine } from '../components/RecordingLine';
import { LINE_COLUMN } from '../components/SavedLine';
import { VideoLine } from '../components/VideoLine';
import { VirtualRows } from '../components/VirtualRows';
import { Button, EmptyState, ErrorState, Kbd, SectionHeader, Tabs, useShortcut } from '../deps';
import { useActiveDownloads } from '../hooks/useActiveDownloads';
import { useDownloadActions } from '../hooks/useDownloadActions';
import { useFocusWhenEmptied } from '../hooks/useFocusWhenEmptied';
import { useMyVideos, useSourcesById } from '../hooks/useLibraryData';
import { useLineHeights } from '../hooks/useLineHeights';
import { useMenuKeys } from '../hooks/useMenuKeys';
import { usePlayVideo } from '../hooks/usePlayVideo';
import { usePlayRecording, useRecordingFileActions, useVisibleRecordingFiles } from '../hooks/useRecordingFiles';
import { useUrlChoice } from '../hooks/useUrlChoice';
import { useUrlSearch } from '../hooks/useUrlSearch';
import { entryAtFocus } from '../lib/entryFocus';
import { formatBytes } from '../lib/format';
import { LIBRARY_FILTERS, buildLibrary, buildVideoRows, entryDownloads, entryTargetId, libraryCounts, recordingName, type LibraryEntry, type LibraryFilter, type VideoRow } from '../lib/myvideos';
import { saveFile } from '../lib/saveFile';

/** What a chip is called, and a heading over nothing but its kind. */
const KIND_TEXT: Record<LibraryFilter, string> = { all: 'filterAll', movies: 'filterMovies', series: 'filterSeries', recordings: 'filterRecordings', missing: 'filterMissing' };

export function MyVideosPage() {
  const { t, i18n } = useTranslation('library');
  const lang = i18n.language;
  const location = useLocation();
  const downloads = useMyVideos();
  const { query: recorded, files } = useVisibleRecordingFiles();
  const { byId: sources, isLoading: sourcesLoading } = useSourcesById();
  const queue = useActiveDownloads();
  const { stripCountryPrefix } = useDisplayPrefs();
  const [asked, choose] = useUrlChoice('filter', LIBRARY_FILTERS);
  const [search, setSearch] = useUrlSearch();
  const { pending, redownload } = useDownloadActions();
  const play = usePlayVideo();
  const playRecording = usePlayRecording();
  const { reveal, remove } = useRecordingFileActions();

  const library = useMemo(() => buildLibrary(downloads.data ?? []), [downloads.data]);
  const counts = useMemo(() => libraryCounts(library, files), [library, files]);
  // A chip that has nothing any more (the last missing file is back) gives way to All. The page is also
  // opened at its recordings, and then says that there are none yet.
  const filter = counts[asked] > 0 || asked === 'recordings' ? asked : 'all';
  const rows = useMemo(() => buildVideoRows(library, files, filter, search), [library, files, filter, search]);

  // The recording whose menu is open, by id: the menu offers what fits the file as it is now.
  const [menu, setMenu] = useState<{ id: string; pos: { x: number; y: number } } | null>(null);
  const openMenu = useCallback((f: RecordingFile, pos: { x: number; y: number }) => setMenu({ id: f.id, pos }), []);
  const onPlay = useCallback((d: Download) => void play(d), [play]);
  const onPlayRecording = useCallback((f: RecordingFile) => void playRecording(f), [playRecording]);
  const onRedownload = useCallback((e: LibraryEntry) => void redownload(entryDownloads(e), e.title), [redownload]);

  const title = t('myVideosTitle');
  const fileOf = (key: string | undefined) => files.find((f) => `r-${f.id}` === key);
  const focusedFile = () => fileOf(entryAtFocus());
  // What is still being written stays.
  const removable = (f: RecordingFile | undefined) => !!f && f.status !== 'recording';
  useShortcut('delete', () => remove(focusedFile()!), { description: t('common:delete'), area: title, when: () => removable(focusedFile()) });
  useMenuKeys({ area: title, has: (key) => !!fileOf(key)?.fileAvailable, open: (key, pos) => openMenu(fileOf(key)!, pos) });

  const height = useLineHeights();
  const loading = downloads.isLoading || recorded.isLoading;
  const empty = !loading && counts.all === 0;
  useFocusWhenEmptied(downloads.isSuccess && recorded.isSuccess ? rows.length : undefined);

  const menuItems = (f: RecordingFile): MenuEntry[] => [
    { id: 'play', label: t('playOffline'), icon: <Play className="size-4" />, onSelect: () => onPlayRecording(f) },
    { id: 'sep-file', type: 'separator' },
    ...(isDesktop
      ? [{ id: 'reveal', label: t('actionReveal'), icon: <FolderOpen className="size-4" />, onSelect: () => reveal(f) }]
      : // In a browser the file is on the server: this copies it to the device in hand.
        f.status !== 'recording'
        ? [{ id: 'save', label: t('saveToDevice'), icon: <DownloadIcon className="size-4" />, onSelect: () => saveFile(`/api/recordings/${encodeURIComponent(f.id)}`, f.fileName) }]
        : []),
    { id: 'sep-delete', type: 'separator' },
    { id: 'delete', label: t('common:delete'), icon: <Trash2 className="size-4" />, danger: true, disabled: !removable(f), hint: <Kbd combo="delete" size="sm" />, onSelect: () => remove(f) },
  ];
  const menuFile = menu ? files.find((f) => f.id === menu.id) : undefined;

  const heading = ({ section, bytes, more }: Extract<VideoRow, { kind: 'header' }>) => (
    <div className="flex h-full flex-col justify-end px-2">
      <SectionHeader
        title={t(section === 'recordings' ? 'filterRecordings' : section === 'titles' ? 'myVideosTitlesHeading' : KIND_TEXT[section])}
        meta={bytes > 0 && <span className="tabular shrink-0 text-ui text-fg-subtle">{formatBytes(bytes, lang)}</span>}
        {...(more ? { seeAll: { to: '/my-videos?filter=recordings' } } : {})}
      />
    </div>
  );

  // The detail page's Back returns here, on the same chip and search.
  const state = { back: `/my-videos${location.search}` };
  const failed = [downloads, recorded].find((q) => q.isError);
  const error = failed && (
    <ErrorState
      error={failed.error}
      size={rows.length > 0 ? 'inline' : 'page'}
      retrying={failed.isFetching}
      onRetry={() => {
        if (downloads.isError) void downloads.refetch();
        if (recorded.isError) void recorded.refetch();
      }}
    />
  );

  let body;
  if (loading) body = <LinesSkeleton label={t('common:loading')} className="-mx-2" />;
  else if (rows.length > 0)
    body = (
      <VirtualRows
        rows={rows}
        label={title}
        rowHeight={(r) => height(r.kind !== 'header' ? 'line' : r === rows[0] ? 'first' : 'heading')}
        columnWidth={LINE_COLUMN}
        isFocusable={(r) => r.kind !== 'header'}
        testId="my-videos-list"
        // The rows' padding hangs over the page's edge, so the words line up with it.
        className="-mx-2 w-auto"
        onRowKeyDown={(r, e) => {
          if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          if (r.kind === 'recording') {
            if (r.file.fileAvailable) onPlayRecording(r.file);
            return;
          }
          // By way of the link, which Back then finds again.
          const link = e.currentTarget.querySelector<HTMLElement>('a[data-action="open"]');
          link?.focus();
          link?.click();
        }}
        renderRow={(r, info) =>
          r.kind === 'header' ? (
            heading(r)
          ) : r.kind === 'recording' ? (
            <RecordingLine file={r.file} tabbable={info.tabStop} onPlay={onPlayRecording} onRemove={remove} onMenu={openMenu} />
          ) : (
            <VideoLine
              entry={r.entry}
              busy={entryDownloads(r.entry).some((d) => pending.has(d.id))}
              tabbable={info.tabStop}
              to={`/my-videos/${entryTargetId(r.entry)}`}
              state={state}
              onPlay={onPlay}
              onRedownload={onRedownload}
            />
          )
        }
      />
    );
  else if (error) body = null;
  else if (filter === 'recordings' && !search)
    body = (
      <EmptyState
        icon={<Disc3 size={28} aria-hidden />}
        title={t('recordingsEmptyTitle')}
        description={t('recordingsEmptyBody')}
        action={
          <Link to="/epg" className={buttonClass('primary', 'md')} data-testid="library-empty-guide">
            {t('scheduledOpenGuide')}
          </Link>
        }
      />
    );
  else if (empty)
    body = (
      <EmptyState
        icon={<HardDriveDownload size={28} aria-hidden />}
        title={t('libraryEmptyTitle')}
        description={t('libraryEmptyBody')}
        action={
          // While something downloads, waits or could not be fetched, that is where it shows. Otherwise the
          // catalogue, where downloads start.
          queue.active + queue.paused + queue.attention > 0 ? (
            <Link to="/downloads" className={buttonClass('primary', 'md')} data-testid="library-empty-queue">
              {t('openQueue')}
            </Link>
          ) : (
            <BrowseMoviesAction sources={sources} loading={sourcesLoading} />
          )
        }
      />
    );
  else
    body = (
      <EmptyState
        title={t('noMatchTitle')}
        description={t('noMatchSearch', { query: search })}
        action={
          <Button onClick={() => setSearch('')} data-testid="library-clear-search">
            {t('clearSearch')}
          </Button>
        }
      />
    );

  const nf = numberFormat(intlLocale(lang));
  const kinds = LIBRARY_FILTERS.filter((f) => f !== 'all' && (counts[f] > 0 || f === filter));
  // One kind alone has one chip, which says what there is.
  const chips = kinds.length > 1 ? (['all', ...kinds] as const) : kinds;
  return (
    <LibraryPage
      title={title}
      lists={`${filter} ${search}`}
      data-testid="my-videos-page"
      tools={
        !loading &&
        counts.all > 0 && (
          <Tabs
            label={t('filterLabel')}
            value={kinds.length > 1 ? filter : chips[0]!}
            onChange={(id) => choose(id as LibraryFilter)}
            className="min-w-0"
            items={chips.map((f) => ({ id: f, label: t(KIND_TEXT[f]), badge: nf.format(counts[f]) }))}
          />
        )
      }
      // Nothing to search in an empty library. While it loads the field is there, so it does not come in late.
      search={empty && search === '' ? undefined : { value: search, onChange: setSearch, placeholder: t('searchLibrary') }}
    >
      {error}
      {body}
      <ContextMenu
        pos={menuFile ? menu!.pos : null}
        items={menuFile ? menuItems(menuFile) : []}
        label={menuFile ? t('entryMenu', { title: recordingName(menuFile, stripCountryPrefix) }) : ''}
        {...(menuFile ? { header: { title: recordingName(menuFile, stripCountryPrefix), subtitle: menuFile.fileName } } : {})}
        onClose={() => setMenu(null)}
      />
    </LibraryPage>
  );
}
