/**
 * The guide's measures, shared by the page and its parts: its sizes, its time track, where it opens
 * and where its buttons go. Lengths are px at the 15 px root, as `useScaledPx` takes them, unless
 * they say otherwise.
 */

import { dateTimeFormat, intlLocale, relativeTimeFormat } from '@/lib/intl';

import { atWallTime, floorLocal, formatClock, formatDay, HOUR, jumpDays, localDayDiff, localDayKey, MAX_LOOKBACK_HOURS, MINUTE } from '../lib/epgTime';

/** A channel's row, 4.125rem (LG-18: the page scales it). */
export const GRID_ROW = 62;
/** The part of {@link GRID_ROW} around the two lines of text, which compact density tightens. */
export const GRID_ROW_SPACING = 24;
/** The time ruler, 2.25rem. */
export const GRID_HEADER = 33.75;
/** A channel's logo, 2.5rem. */
export const GRID_LOGO = 37.5;
/** Under the last row, 1.5rem. */
export const GRID_FOOT = 22.5;
/** Below this page width (px on screen, tokens.css's own step) the guide is a phone's. */
export const GUIDE_PHONE_PX = 640;
/** The channel column beside the page's margin, 12.5rem: a logo, the name and the number. */
const COLUMN = 187.5;
/** On a phone, 4rem: the logo alone, so the track gets the room. */
const COLUMN_PHONE = 60;

/** What the page's top keeps of itself once the grid is scrolled down, in rem: one line under the bar. */
export function topKept(phone: boolean): number {
  return phone ? 9 : 11.75;
}

/**
 * The page's side margin in px on screen (`--page-gutter`, tokens.css), for a page `width` px wide at
 * a root size of `rem` px. The channel column starts with it, so it lines up with the rest of the page.
 */
export function guideGutter(width: number, rem: number, phone: boolean): number {
  return phone ? 1.25 * rem : Math.min(Math.max(2 * rem, 0.045 * width), 7 * rem);
}

/** The channel column in px on screen, the page's margin included. */
export function guideColumn(width: number, rem: number, phone: boolean): number {
  return Math.round(guideGutter(width, rem, phone) + ((phone ? COLUMN_PHONE : COLUMN) / 15) * rem);
}

export const GRID_SLOT_MIN = 30;
const SLOT = GRID_SLOT_MIN * MINUTE;
export const GRID_WINDOW = 6 * HOUR;

/** A window `[from, to)` in epoch ms. */
export type Span = readonly [number, number];

/**
 * Grid window length for a page `width` px wide: whole 30-minute slots (`slotPx` wide, the zoom
 * step's) that fill the track beside the channel column, never less than 6 h (wide screens and
 * zoomed-out scales get a longer window, not a gap).
 */
export function gridWindowFor(width: number, channelCol: number, slotPx: number): number {
  const slots = Math.ceil(Math.max(0, width - channelCol) / slotPx);
  return Math.max(GRID_WINDOW, slots * SLOT);
}

/** The most the Earlier and Later buttons move, and the step of the data windows' edges. */
export const GRID_EXTEND = 3 * HOUR;
/** Fixed horizontal canvas: enough room for the full archive and future guide without resizing mid-gesture. */
export const GRID_TRACK_BEFORE = (MAX_LOOKBACK_HOURS + 6) * HOUR;
export const GRID_TRACK_AFTER = 14 * 24 * HOUR;
/** At rest, programme data extends at least six hours beyond either visible edge. */
export const GRID_DATA_STEP = 2 * GRID_EXTEND;
export const GRID_DATA_BEFORE = GRID_DATA_STEP;
export const GRID_DATA_LENGTH = 4 * GRID_DATA_STEP;
/** UTC-aligned data slices keep their six-hour buffer even across daylight-saving changes. */
export function guideDataStart(viewAt: number): number {
  return Math.floor(viewAt / GRID_DATA_STEP) * GRID_DATA_STEP - GRID_DATA_BEFORE;
}
export function guideDataLength(viewportMs: number): number {
  return Math.max(GRID_DATA_LENGTH, Math.ceil(viewportMs / GRID_DATA_STEP) * GRID_DATA_STEP + 2 * GRID_DATA_BEFORE + GRID_DATA_STEP);
}

/** A guide opened on now shows this much of what ran up to it. */
export const NOW_LEAD_MIN = 12;
/** Half the ruler's time tag ("12:42 PM") with a margin, in px: the channel column never cuts it. */
export const NOW_TAG_LEAD_PX = 38;

/**
 * Where the track scrolls to when the guide opens on now (or Now is pressed), in px from the
 * window's `start`: a little before now, so what is on starts near the channels and the time left
 * gets the room. On a narrow track that is at most a quarter of it (`view` px wide; 0: not measured yet).
 */
export function nowScroll(now: number, start: number, pxPerMin: number, view: number): number {
  const lead = Math.max(NOW_LEAD_MIN * pxPerMin, NOW_TAG_LEAD_PX);
  return Math.max(0, Math.round(((now - start) / MINUTE) * pxPerMin - (view > 0 ? Math.min(lead, view / 4) : lead)));
}

/** Half an hour before the current local :00/:30 slot (local, so +5:45 zones get :00/:30 columns too). */
export function defaultStart(now: number): number {
  return floorLocal(now, GRID_SLOT_MIN) - SLOT;
}

/**
 * The time at the left edge of a guide opened on now once its first layout has scrolled it there
 * (`view`: the track's width in px, 0 if not measured yet). The page's first request and the
 * return-visit prefetch ask for the data block this time is in, not the default start's: right
 * after a 6-hour block line the two differ, and the page would ask twice.
 */
export function liveViewAt(now: number, pxPerMin: number, view: number): number {
  const from = defaultStart(now);
  return from + (nowScroll(now, from, pxPerMin, view) / pxPerMin) * MINUTE;
}

/** The times under the visible track, rounded outward to five minutes for a steady label. */
export function visibleGuideTime(start: number, scroll: number, width: number, channelCol: number, pxPerMin: number, end: number): Span {
  if (width <= channelCol) return [start, end];
  const step = 5 * MINUTE;
  const first = start + (Math.max(0, scroll) / pxPerMin) * MINUTE;
  const last = Math.min(end, first + ((width - channelCol) / pxPerMin) * MINUTE);
  return [Math.floor(first / step) * step, Math.min(end, Math.ceil(last / step) * step)];
}

/** The slot line nearest to `t`: a step from a view that rests between two lines ends on one. */
export function nearestSlot(t: number): number {
  return floorLocal(t + SLOT / 2, GRID_SLOT_MIN);
}

/**
 * How far Earlier and Later go in a track showing `viewMs`: whole half hours that leave at least
 * half an hour of what was on screen, from one hour to three.
 */
export function guideStep(viewMs: number): number {
  return Math.min(GRID_EXTEND, Math.max(2 * SLOT, Math.floor((viewMs - SLOT) / SLOT) * SLOT));
}

/** "Yesterday", "Today" or "Tomorrow" in the UI language, capitalised. */
function relativeDay(diff: -1 | 0 | 1, lang: string): string {
  const rel = relativeTimeFormat(intlLocale(lang), { numeric: 'auto' }).format(diff, 'day');
  return `${rel.charAt(0).toLocaleUpperCase(lang)}${rel.slice(1)}`;
}

/** The day `at` is in, as people say it: "Today", else with its date ("Sat, Dec 26"). */
export function dayName(at: number, now: number, lang: string): string {
  const diff = localDayDiff(at, now);
  return diff < -1 || diff > 1 ? formatDay(at, lang) : relativeDay(diff as -1 | 0 | 1, lang);
}

/** One of the row's jumps: now, this evening, or the evening of a day. */
export interface GuideJump {
  id: 'yesterday' | 'now' | 'tonight' | 'tomorrow' | 'day2' | 'day3';
  at: number;
}

/** Days other than today are entered in their evening. */
const EVENING = 18 * 60;
const TONIGHT = 20 * 60;

/**
 * The jumps of the tools row, in the order of time. Tonight is eight o'clock, or the next full hour
 * once that is near or past (the one after it with less than 20 minutes to go), and gone after eleven.
 */
export function guideJumps(now: number): GuideJump[] {
  const [yesterday, today, tomorrow, day2, day3] = jumpDays(now, 1, 3) as [number, number, number, number, number];
  const eight = atWallTime(today, TONIGHT);
  const hour = floorLocal(now + HOUR - 1, 60);
  const next = hour - now < 20 * MINUTE ? hour + HOUR : hour;
  const tonight = now < eight - HOUR ? eight : Math.min(Math.max(next, eight), atWallTime(today, 23 * 60));
  return [
    { id: 'yesterday', at: atWallTime(yesterday, EVENING) },
    { id: 'now', at: now },
    ...(tonight > now ? [{ id: 'tonight' as const, at: tonight }] : []),
    { id: 'tomorrow', at: atWallTime(tomorrow, EVENING) },
    { id: 'day2', at: atWallTime(day2, EVENING) },
    { id: 'day3', at: atWallTime(day3, EVENING) },
  ];
}

/** The time a view starting at `from` is named by: a last half hour of the day before does not count. */
export function viewLead(from: number): number {
  return from + 25 * MINUTE;
}

/** Which of the jumps the time on screen `[from, to)` is: now while it is in the first part of it, else its day. */
export function currentJump(jumps: readonly GuideJump[], [from, to]: Span, now: number): GuideJump['id'] | null {
  if (now > from - 5 * MINUTE && now < from + (to - from) * 0.6) return 'now';
  const at = viewLead(from);
  const day = jumps.find((j) => j.id !== 'now' && j.id !== 'tonight' && localDayKey(j.at) === localDayKey(at));
  if (day) return day.id;
  const tonight = jumps.find((j) => j.id === 'tonight');
  return tonight && at > now && Math.abs(at - tonight.at) < 2 * HOUR ? 'tonight' : null;
}

/** A jump's day by name, for those a word of the app's own does not name: "Yesterday", "Friday". */
export function jumpDayName(at: number, now: number, lang: string): string {
  const diff = localDayDiff(at, now);
  if (diff >= -1 && diff <= 1) return relativeDay(diff as -1 | 0 | 1, lang);
  const day = dateTimeFormat(intlLocale(lang), { weekday: 'long' }).format(at);
  return `${day.charAt(0).toLocaleUpperCase(lang)}${day.slice(1)}`;
}

/** Column labels: the day where the local date changes (midnight, or the first slot after a DST jump over it), else the time. */
export function slotLabels(slots: readonly number[], locale: string): string[] {
  return slots.map((s, i) => (i > 0 && localDayKey(s) !== localDayKey(slots[i - 1]!) ? formatDay(s, locale) : formatClock(s, locale)));
}

/** Text width at `size` px: `perChar` em for Latin figures and letters, a full em for CJK and kana. */
function textPx(text: string, size: number, perChar: number): number {
  let em = 0;
  for (const ch of text) em += ch.codePointAt(0)! >= 0x2e80 ? 1 : perChar;
  return em * size;
}

/**
 * The label starts (px from the track's start) at which the time tag covers a ruler label: open
 * interval `[from, to]`. The edge label that sticks past the channel column starts at the scroll
 * position rather than its slot line, so the sticky-title tracker checks it against this range
 * too. `scale` is the UI scale the ruler is drawn at.
 */
export function rulerLabelCoverRange(nowX: number, tag: string, label: string, scale = 1): [number, number] {
  // The tag's text at 0.8125rem with 0.625rem beside it, the label's at 0.875rem; tabular figures are
  // about 0.6 em wide, and a few px keep the two apart.
  const half = (textPx(tag, 12.2, 0.6) / 2 + 9.4 + 4) * scale;
  const width = (2 + textPx(label, 13.1, 0.6)) * scale;
  return [nowX - half - width, nowX + half];
}

/** Whether the time tag (`tag`, centred on `nowX`) covers a ruler label (`label`, starting at `labelX`). */
export function rulerLabelCovered(nowX: number, tag: string, labelX: number, label: string, scale = 1): boolean {
  const [from, to] = rulerLabelCoverRange(nowX, tag, label, scale);
  return labelX > from && labelX < to;
}
