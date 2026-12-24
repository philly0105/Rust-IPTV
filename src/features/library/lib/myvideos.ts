/**
 * Pure model for the offline library (/my-videos). Completed downloads become
 * movies; episodes of the same series (same `ref`) collapse into one series
 * with a season/episode list. Beside them stand the files of the recordings folder.
 */

import { itemKey, type Download, type RecordingFile } from '@/api/types';
import { plainChannelName } from '@/lib/channelName';

export interface EpisodeEntry {
  download: Download;
  season?: number;
  episode?: number;
  /** Episode name without the series title, e.g. "Pilot". May be empty. */
  name: string;
  missing: boolean;
}

export interface MovieEntry {
  kind: 'movie';
  key: string;
  title: string;
  posterUrl?: string;
  download: Download;
  missing: boolean;
  completedAt: string;
}

export interface SeriesEntry {
  kind: 'series';
  key: string;
  title: string;
  posterUrl?: string;
  /** Sorted by season, then episode, then completion time. */
  episodes: EpisodeEntry[];
  /** Most recently completed episode; its id addresses the series detail page. */
  latest: Download;
  missingCount: number;
  completedAt: string;
}

export type LibraryEntry = MovieEntry | SeriesEntry;

/** What My videos shows: all of it, one kind, or what has a file that is gone. */
export const LIBRARY_FILTERS = ['all', 'movies', 'series', 'recordings', 'missing'] as const;
export type LibraryFilter = (typeof LIBRARY_FILTERS)[number];

/** What stands under a heading: `titles` has both movies and shows. */
export type VideoSection = 'recordings' | 'movies' | 'series' | 'titles';

export type VideoRow =
  | { kind: 'header'; key: string; section: VideoSection; /** What its files take on disk. */ bytes: number; /** Not all of its rows are here. */ more: boolean }
  | { kind: 'recording'; key: string; file: RecordingFile }
  | { kind: 'title'; key: string; entry: LibraryEntry };

const CODE_PATTERNS: readonly RegExp[] = [
  /\bS(\d{1,3})\s*[.\-_ ]?\s*E(\d{1,4})\b/i,
  /\b(\d{1,2})x(\d{1,3})\b/i,
  /\bseason\s*(\d{1,3})\D{1,12}?episode\s*(\d{1,4})\b/i,
];

/** Extracts season and episode numbers from a label such as "S01E03 Pilot" or "1x03". */
export function parseEpisodeCode(text: string | undefined): { season: number; episode: number; rest: string } | undefined {
  if (!text) return undefined;
  for (const re of CODE_PATTERNS) {
    const m = re.exec(text);
    if (m?.[1] && m[2]) {
      const rest = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).replace(/^[\s\-–—:·|.,]+|[\s\-–—:·|.,]+$/g, '');
      return { season: Number(m[1]), episode: Number(m[2]), rest };
    }
  }
  return undefined;
}

/** "S01E03", or nothing for an episode whose numbers could not be read. */
export function episodeCode(ep: EpisodeEntry): string {
  if (ep.season === undefined || ep.episode === undefined) return '';
  return `S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}`;
}

export function isEpisode(d: Download): boolean {
  return d.episodeId != null || d.ref.contentType === 'series';
}

export function isMissing(d: Download): boolean {
  return d.fileAvailable === false;
}

function completedAtOf(d: Download): string {
  return d.completedAt ?? d.updatedAt;
}

/**
 * Picks the series name for a group. With several members, the string every
 * member shares (title or subtitle) is the series name. With one member, a
 * subtitle that carries the episode code means the title is the series name.
 */
export function seriesTitle(members: readonly Download[]): string {
  const first = members[0];
  if (!first) return '';
  if (members.length > 1) {
    for (const candidate of [first.title, first.subtitle]) {
      if (candidate && members.every((m) => m.title === candidate || m.subtitle === candidate)) return candidate;
    }
  }
  if (!first.subtitle || parseEpisodeCode(first.subtitle)) return first.title;
  if (parseEpisodeCode(first.title)) return first.subtitle;
  return first.title;
}

function toEpisode(d: Download, series: string): EpisodeEntry {
  const other = d.title === series ? d.subtitle : d.subtitle === series ? d.title : [d.title, d.subtitle].filter(Boolean).join(' ');
  const parsed = parseEpisodeCode(other) ?? parseEpisodeCode(d.title) ?? parseEpisodeCode(d.subtitle);
  const entry: EpisodeEntry = { download: d, name: '', missing: isMissing(d) };
  if (parsed) {
    entry.season = parsed.season;
    entry.episode = parsed.episode;
    const fromOther = other ? parseEpisodeCode(other) : undefined;
    entry.name = fromOther ? fromOther.rest : (other ?? '');
  } else {
    entry.name = other ?? '';
  }
  return entry;
}

function compareEpisodes(a: EpisodeEntry, b: EpisodeEntry): number {
  const sa = a.season ?? Number.MAX_SAFE_INTEGER;
  const sb = b.season ?? Number.MAX_SAFE_INTEGER;
  if (sa !== sb) return sa - sb;
  const ea = a.episode ?? Number.MAX_SAFE_INTEGER;
  const eb = b.episode ?? Number.MAX_SAFE_INTEGER;
  if (ea !== eb) return ea - eb;
  return completedAtOf(a.download).localeCompare(completedAtOf(b.download)) || a.download.id - b.download.id;
}

/** Builds the library from `myvideos.list`. Newest completion first. Non-completed rows are ignored. */
export function buildLibrary(downloads: readonly Download[]): LibraryEntry[] {
  const entries: LibraryEntry[] = [];
  const groups = new Map<string, Download[]>();
  for (const d of downloads) {
    if (d.status !== 'completed') continue;
    if (isEpisode(d)) {
      const key = itemKey(d.ref);
      const list = groups.get(key);
      if (list) list.push(d);
      else groups.set(key, [d]);
    } else {
      const movie: MovieEntry = {
        kind: 'movie',
        key: `m-${d.id}`,
        title: d.title,
        download: d,
        missing: isMissing(d),
        completedAt: completedAtOf(d),
      };
      if (d.posterUrl) movie.posterUrl = d.posterUrl;
      entries.push(movie);
    }
  }
  for (const [key, members] of groups) {
    const title = seriesTitle(members);
    const episodes = members.map((m) => toEpisode(m, title)).sort(compareEpisodes);
    let latest = members[0] as Download;
    for (const m of members) if (completedAtOf(m) > completedAtOf(latest)) latest = m;
    const series: SeriesEntry = {
      kind: 'series',
      key: `s-${key}`,
      title,
      episodes,
      latest,
      missingCount: episodes.filter((e) => e.missing).length,
      completedAt: completedAtOf(latest),
    };
    const poster = latest.posterUrl ?? members.find((m) => m.posterUrl)?.posterUrl;
    if (poster) series.posterUrl = poster;
    entries.push(series);
  }
  entries.sort((a, b) => b.completedAt.localeCompare(a.completedAt) || a.key.localeCompare(b.key));
  return entries;
}

/**
 * A readable name from a recording's file name, for a file the core knows no programme or channel
 * for: no extension and no trailing date or time stamp (its line says the date), so
 * "Matchday Live 2026-09-28.ts" reads "Matchday Live". A name that is only a stamp keeps it.
 */
export function fileTitle(fileName: string): string {
  const base = fileName.replace(/\.[a-z0-9]{1,5}$/i, '');
  const stamp = /[\s._-]*\(?\d{4}[-._]?\d{2}[-._]?\d{2}(?:[\sT._-]*\d{2}[-.:h]?\d{2}(?:[-.:]?\d{2})?)?\)?$/i;
  const name = base.replace(stamp, '').replace(/[\s._-]+$/, '').trim();
  return name || base || fileName;
}

/** What a recording's file is called: its programme, else its channel, else its file name. `strip`: without the provider's tag on the channel. */
export function recordingName(f: RecordingFile, strip = false): string {
  return f.title ?? (f.channelName ? plainChannelName(f.channelName, strip) : fileTitle(f.fileName));
}

/** Whether an entry has a file that is gone from disk (a series counts when any episode is). */
export function hasMissing(e: LibraryEntry): boolean {
  return e.kind === 'series' ? e.missingCount > 0 : e.missing;
}

/** How many there are of each kind, and in all. */
export function libraryCounts(library: readonly LibraryEntry[], files: readonly RecordingFile[]): Record<LibraryFilter, number> {
  const movies = library.filter((e) => e.kind === 'movie').length;
  return {
    all: library.length + files.length,
    movies,
    series: library.length - movies,
    recordings: files.length,
    missing: library.filter(hasMissing).length + files.filter((f) => !f.fileAvailable).length,
  };
}

/** The movies and shows a chip and the search leave. */
export function filterLibrary(entries: readonly LibraryEntry[], filter: LibraryFilter, search: string): LibraryEntry[] {
  const q = search.trim().toLocaleLowerCase();
  return entries.filter((e) => {
    if (filter === 'recordings') return false;
    if (filter === 'movies' && e.kind !== 'movie') return false;
    if (filter === 'series' && e.kind !== 'series') return false;
    if (filter === 'missing' && !hasMissing(e)) return false;
    if (!q || e.title.toLocaleLowerCase().includes(q)) return true;
    return e.kind === 'series' && e.episodes.some((ep) => ep.name.toLocaleLowerCase().includes(q));
  });
}

/** The recordings a chip and the search leave: found by programme, channel or file name. */
export function filterRecordings(files: readonly RecordingFile[], filter: LibraryFilter, search: string): RecordingFile[] {
  const q = search.trim().toLocaleLowerCase();
  return files.filter((f) => {
    if (filter === 'movies' || filter === 'series') return false;
    if (filter === 'missing' && f.fileAvailable) return false;
    return !q || [f.fileName, f.channelName, f.title].some((s) => s?.toLocaleLowerCase().includes(q));
  });
}

/** How many recordings stand above the movies and shows before "See all". */
const FIRST_RECORDINGS = 4;

/** The page as rows: the recordings, then the movies and shows, each under its heading. Both inputs are newest first. */
export function buildVideoRows(library: readonly LibraryEntry[], files: readonly RecordingFile[], filter: LibraryFilter, search: string): VideoRow[] {
  const titles = filterLibrary(library, filter, search);
  const recordings = filterRecordings(files, filter, search);
  const more = filter === 'all' && !search.trim() && titles.length > 0 && recordings.length > FIRST_RECORDINGS;
  const rows: VideoRow[] = [];
  if (recordings.length > 0) {
    rows.push({ kind: 'header', key: 'h-recordings', section: 'recordings', bytes: recordings.reduce((n, f) => n + (f.fileAvailable ? f.sizeBytes : 0), 0), more });
    for (const file of more ? recordings.slice(0, FIRST_RECORDINGS) : recordings) rows.push({ kind: 'recording', key: `r-${file.id}`, file });
  }
  if (titles.length > 0) {
    const movies = titles.filter((e) => e.kind === 'movie').length;
    const section = movies === titles.length ? 'movies' : movies === 0 ? 'series' : 'titles';
    rows.push({ kind: 'header', key: 'h-titles', section, bytes: titles.reduce((n, e) => n + entrySize(e), 0), more: false });
    for (const entry of titles) rows.push({ kind: 'title', key: entry.key, entry });
  }
  return rows;
}

/** The download id a library entry's detail page is opened with. */
export function entryTargetId(e: LibraryEntry): number {
  return e.kind === 'movie' ? e.download.id : e.latest.id;
}

/** Finds the library entry that owns a download id (movie or any episode of a series). */
export function findEntry(entries: readonly LibraryEntry[], id: number): LibraryEntry | undefined {
  return entries.find((e) => (e.kind === 'movie' ? e.download.id === id : e.episodes.some((ep) => ep.download.id === id)));
}

export interface SeasonGroup {
  /** Undefined for episodes whose season could not be read. */
  season?: number;
  episodes: EpisodeEntry[];
}

/** Groups sorted episodes by season. */
export function groupBySeason(episodes: readonly EpisodeEntry[]): SeasonGroup[] {
  const out: SeasonGroup[] = [];
  for (const ep of episodes) {
    const last = out[out.length - 1];
    if (last && last.season === ep.season) last.episodes.push(ep);
    else {
      const g: SeasonGroup = { episodes: [ep] };
      if (ep.season !== undefined) g.season = ep.season;
      out.push(g);
    }
  }
  return out;
}

/** The downloads an entry stands for. */
export function entryDownloads(e: LibraryEntry): Download[] {
  return e.kind === 'movie' ? [e.download] : e.episodes.map((ep) => ep.download);
}

/** What an entry's files take on disk, in bytes. One that is gone takes nothing. */
export function entrySize(e: LibraryEntry): number {
  return entryDownloads(e).reduce((n, d) => n + (isMissing(d) ? 0 : (d.totalBytes ?? d.bytesDownloaded)), 0);
}

/**
 * What Play starts: the movie; of a show the episode that was begun last, else the one the page was
 * opened with (`id`), else the first. Nothing when every file is gone.
 */
export function playTarget(e: LibraryEntry, id?: number): Download | undefined {
  const there = entryDownloads(e).filter((d) => !isMissing(d));
  const [begun] = there.filter((d) => resumePoint(d, d.durationSeconds) !== undefined).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return begun ?? there.find((d) => d.id === id) ?? there[0];
}

/** Resume point unless the item is effectively finished (>= 95 %). */
export function resumePoint(d: Download, durationSeconds?: number): number | undefined {
  if (!d.positionSeconds || d.positionSeconds < 5) return undefined;
  if (durationSeconds && d.positionSeconds >= durationSeconds * 0.95) return undefined;
  return d.positionSeconds;
}
