/**
 * The room follows the picture. A page says which artwork it is about ({@link useRoom}); its colour
 * is read once it can be (src/ui/artSeed.ts), src/ui/room.ts turns it into the app's surface, line
 * and text tokens, and they are written inline on <html>, over tokens.css. Pointing at a title lends
 * the room that title's colour for a moment ({@link focusRoom}).
 *
 * - A page that shows no artwork of its own (Settings, Lists) says nothing and keeps the colour the
 *   app had, so the room changes with what is on screen, never with a click on a menu.
 * - Only the "amber" accent follows pictures. Every other accent is a room of one fixed hue.
 * - A streaming service's look brings its own colours (html[data-service]): the inline tokens go
 *   while it has the window, because they would win over them.
 * - The last page's room is kept in localStorage, and public/theme-boot.js paints it before the app
 *   loads, so a launch does not start in one colour and turn to another.
 */

import { useEffect } from 'react';

import type { Accent } from '@/api/types';
import { knownArtSeed, nameSeed, readArtSeed } from '@/ui/artSeed';
import { whenIdle } from '@/ui/image';
import { ACCENT_ROOM_SEEDS, DEFAULT_ROOM_SEED, ROOM_TOKENS, roomColors, type RoomSeed, type RoomTheme } from '@/ui/room';

/** localStorage key of the last page's room; public/theme-boot.js reads it. */
export const ROOM_STORAGE_KEY = 'tsrust.room';

/** What gives a room its colour: the first of these that has one. */
export interface RoomArt {
  /** A picture the page shows, as its own address (not a cache URL). */
  url?: string | null;
  sourceId?: string;
  /** A colour that is already known, such as a team's. */
  seed?: RoomSeed | null;
  /** The colour for want of a picture, instead of the name's: two teams have theirs. */
  fallback?: RoomSeed | null | undefined;
  /** The name of what has no picture, for the tint its monogram has. */
  name?: string | null;
}

/** What {@link ROOM_STORAGE_KEY} holds: the theme it was worked out for, the seed and the tokens. */
export interface StoredRoom {
  theme: RoomTheme;
  seed: RoomSeed;
  tokens: Record<string, string>;
}

/** How long the pointer rests on a title before the room takes its colour, and how long after it leaves the room keeps it. */
export const FOCUS_IN_MS = 140;
export const FOCUS_OUT_MS = 300;

function storedSeed(): RoomSeed | null {
  try {
    const seed = (JSON.parse(localStorage.getItem(ROOM_STORAGE_KEY) ?? 'null') as StoredRoom | null)?.seed;
    if (seed && Number.isFinite(seed.c) && Number.isFinite(seed.h)) return { c: seed.c, h: seed.h };
  } catch {
    // Storage blocked, or not ours.
  }
  return null;
}

let page: RoomSeed | null = storedSeed();
let focus: RoomSeed | null = null;
let look: { theme: RoomTheme; accent: Accent; off: boolean } = { theme: 'dark', accent: 'amber', off: false };
let painted = '';
let cancelStore: (() => void) | null = null;

function seedNow(): RoomSeed {
  if (look.accent !== 'amber') return ACCENT_ROOM_SEEDS[look.accent];
  return focus ?? page ?? DEFAULT_ROOM_SEED;
}

/** The colour the picture on screen lends, whatever accent is chosen: what "From the picture" looks like now. */
export function pictureSeed(): RoomSeed {
  return page ?? DEFAULT_ROOM_SEED;
}

function store(seed: RoomSeed, theme: RoomTheme): void {
  cancelStore?.();
  cancelStore = whenIdle(() => {
    cancelStore = null;
    try {
      const room: StoredRoom = { theme, seed, tokens: roomColors(seed, theme) };
      localStorage.setItem(ROOM_STORAGE_KEY, JSON.stringify(room));
    } catch {
      // Storage blocked: the next launch starts in the default room.
    }
  });
}

function paint(): void {
  if (typeof document === 'undefined') return;
  const seed = seedNow();
  const id = look.off ? '' : `${look.theme}|${seed.c}|${seed.h}`;
  if (id === painted) return;
  painted = id;
  const { style } = document.documentElement;
  // The default room is what tokens.css says anyway.
  if (look.off || seed === DEFAULT_ROOM_SEED) {
    for (const token of ROOM_TOKENS) style.removeProperty(`--color-${token}`);
    return;
  }
  const colors = roomColors(seed, look.theme);
  for (const token of ROOM_TOKENS) style.setProperty(`--color-${token}`, colors[token]);
  if (!focus) store(seed, look.theme);
}

/**
 * The theme and accent the room is worked out for, from the theme provider; `off` while a streaming
 * service's look has the window.
 */
export function applyRoomToDocument(next: { theme: RoomTheme; accent: Accent; off: boolean }): void {
  look = next;
  paint();
}

/** The colour of what has no picture, or one that did not load. */
const plainSeed = (art: RoomArt): RoomSeed | null => art.fallback ?? (art.name ? nameSeed(art.name) : null);

/** The colour an art has now, or undefined while its picture has not been read. */
function seedOf(art: RoomArt): RoomSeed | null | undefined {
  if (art.seed) return art.seed;
  if (art.url) {
    const known = knownArtSeed(art.url, art.sourceId);
    if (known !== null) return known;
  }
  return plainSeed(art);
}

/** Runs `use` with the art's colour, now or once its picture has been read. Returns the cancel function. */
function withSeed(art: RoomArt, use: (seed: RoomSeed) => void): () => void {
  let live = true;
  const seed = seedOf(art);
  if (seed) use(seed);
  else if (seed === undefined) {
    void readArtSeed(art.url, art.sourceId).then((read) => {
      const late = read ?? plainSeed(art);
      if (live && late) use(late);
    });
  }
  return () => {
    live = false;
  };
}

/**
 * The page's own colour, from the art it is about: its hero, the title of a detail page, the channel
 * that plays. Null while it is not known yet, or for a page without one: the room stays as it is.
 */
export function useRoom(art: RoomArt | null | undefined): void {
  const url = art?.url ?? null;
  const sourceId = art?.sourceId;
  const name = art?.name ?? null;
  const c = art?.seed?.c;
  const h = art?.seed?.h;
  const fallbackC = art?.fallback?.c;
  const fallbackH = art?.fallback?.h;
  useEffect(() => {
    if (!url && !name && c === undefined && fallbackC === undefined) return;
    const seed = c !== undefined && h !== undefined ? { c, h } : null;
    const fallback = fallbackC !== undefined && fallbackH !== undefined ? { c: fallbackC, h: fallbackH } : null;
    return withSeed({ url, name, seed, fallback, ...(sourceId ? { sourceId } : {}) }, (next) => {
      page = next;
      paint();
    });
  }, [url, sourceId, name, c, h, fallbackC, fallbackH]);
}

let focusTimer: ReturnType<typeof setTimeout> | null = null;
let cancelFocus: (() => void) | null = null;

/**
 * While someone points at a title, the room takes that title's colour; null gives it back. Both a
 * moment later, so a pointer that crosses a row of cards does not make the room flicker.
 */
export function focusRoom(art: RoomArt | null): void {
  if (focusTimer) clearTimeout(focusTimer);
  cancelFocus?.();
  cancelFocus = null;
  // A fixed hue has nothing to follow.
  if (look.accent !== 'amber' || (!art && !focus)) return;
  focusTimer = setTimeout(
    () => {
      focusTimer = null;
      if (!art) {
        focus = null;
        paint();
        return;
      }
      cancelFocus = withSeed(art, (seed) => {
        focus = seed;
        paint();
      });
    },
    art ? FOCUS_IN_MS : FOCUS_OUT_MS,
  );
}

/** Test hook: back to the default room, nothing pending. */
export function resetRoomForTests(): void {
  if (focusTimer) clearTimeout(focusTimer);
  focusTimer = null;
  cancelFocus?.();
  cancelFocus = null;
  cancelStore?.();
  cancelStore = null;
  page = null;
  focus = null;
  look = { theme: 'dark', accent: 'amber', off: false };
  painted = '-';
  paint();
}
