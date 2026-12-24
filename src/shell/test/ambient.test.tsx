/**
 * The room follows the picture (ambient.ts): the page says what it is about, its colour goes onto
 * <html> as the app's surface and text tokens, a title that is pointed at lends its own for a moment,
 * a fixed accent and a streaming service's look are left alone, and the last room is there again at
 * the next launch.
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RoomSeed } from '@/ui/room';

/** The pictures' colours: known ones, and those a test reads when it likes. */
const art = vi.hoisted(() => ({
  known: new Map<string, { c: number; h: number } | null>(),
  asked: [] as string[],
  waiting: new Map<string, (seed: { c: number; h: number } | null) => void>(),
}));
vi.mock('@/ui/artSeed', async (orig) => ({
  ...(await orig<typeof import('@/ui/artSeed')>()),
  knownArtSeed: (url: string) => art.known.get(url),
  readArtSeed: (url: string) => {
    art.asked.push(url);
    return new Promise((resolve) => art.waiting.set(url, resolve));
  },
}));

const { applyRoomToDocument, FOCUS_IN_MS, FOCUS_OUT_MS, focusRoom, resetRoomForTests, ROOM_STORAGE_KEY, useRoom } = await import('../ambient');
const { nameSeed } = await import('@/ui/artSeed');
const { ACCENT_ROOM_SEEDS, ROOM_TOKENS, roomColors } = await import('@/ui/room');

const RED: RoomSeed = { c: 0.12, h: 25 };
const BLUE: RoomSeed = { c: 0.11, h: 250 };
const GREEN: RoomSeed = { c: 0.1, h: 140 };

/** The room on <html>: the inline tokens, or null for the default one that tokens.css has anyway. */
function room(): Record<string, string> | null {
  const { style } = document.documentElement;
  const all = ROOM_TOKENS.map((t) => [t, style.getPropertyValue(`--color-${t}`)] as const);
  if (all.every(([, v]) => v === '')) return null;
  return Object.fromEntries(all);
}
const read = async (url: string, seed: RoomSeed | null) => act(async () => art.waiting.get(url)!(seed));

type Art = Parameters<typeof useRoom>[0];
function PageOf({ about }: { about: Art }) {
  useRoom(about);
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  art.known.clear();
  art.asked.length = 0;
  art.waiting.clear();
  localStorage.clear();
  resetRoomForTests();
});
afterEach(() => {
  cleanup();
  resetRoomForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the page', () => {
  it('starts in the default room, and takes the colour of what it is about once that is read', async () => {
    render(<PageOf about={{ url: 'red.jpg', sourceId: 's1' }} />);
    expect(room()).toBeNull();
    await read('red.jpg', RED);
    expect(room()).toEqual(roomColors(RED, 'dark'));
  });

  it('a colour that is known already is there at once: a team\'s, or a picture read before', () => {
    const view = render(<PageOf about={{ seed: BLUE }} />);
    expect(room()).toEqual(roomColors(BLUE, 'dark'));
    art.known.set('red.jpg', RED);
    view.rerender(<PageOf about={{ url: 'red.jpg' }} />);
    expect(room()).toEqual(roomColors(RED, 'dark'));
    expect(art.asked).toEqual([]);
  });

  it('what has no picture, or one with nothing to read, takes the colour of its name', async () => {
    const view = render(<PageOf about={{ name: 'Harbor News' }} />);
    expect(room()).toEqual(roomColors(nameSeed('Harbor News'), 'dark'));
    view.rerender(<PageOf about={{ url: 'broken.jpg', name: 'Metro Sport' }} />);
    // Until it is read the room stays as it is.
    expect(room()).toEqual(roomColors(nameSeed('Harbor News'), 'dark'));
    await read('broken.jpg', null);
    expect(room()).toEqual(roomColors(nameSeed('Metro Sport'), 'dark'));
  });

  it('or the colour the page has for it, where there is one: a match-up is not named after its teams', async () => {
    const view = render(<PageOf about={{ name: 'Gales at Harbors', fallback: BLUE }} />);
    expect(room()).toEqual(roomColors(BLUE, 'dark'));
    view.rerender(<PageOf about={{ url: 'grey.jpg', name: 'Gales at Harbors', fallback: GREEN }} />);
    await read('grey.jpg', null);
    expect(room()).toEqual(roomColors(GREEN, 'dark'));
    // A picture with a colour of its own still comes first.
    view.rerender(<PageOf about={{ url: 'red.jpg', name: 'Gales at Harbors', fallback: GREEN }} />);
    await read('red.jpg', RED);
    expect(room()).toEqual(roomColors(RED, 'dark'));
  });

  it('that has nothing to say (Settings, Lists) keeps the room the app had', async () => {
    const view = render(<PageOf about={{ seed: RED }} />);
    view.rerender(<PageOf about={null} />);
    view.unmount();
    expect(room()).toEqual(roomColors(RED, 'dark'));
    render(<PageOf about={{ url: null, name: null }} />);
    expect(room()).toEqual(roomColors(RED, 'dark'));
  });

  it('a picture read after the page moved on does not change the room any more', async () => {
    const view = render(<PageOf about={{ url: 'slow.jpg' }} />);
    view.rerender(<PageOf about={{ seed: BLUE }} />);
    await read('slow.jpg', RED);
    expect(room()).toEqual(roomColors(BLUE, 'dark'));
  });

  it('is worked out again for another theme', () => {
    render(<PageOf about={{ seed: RED }} />);
    for (const theme of ['light', 'oled', 'dark'] as const) {
      act(() => applyRoomToDocument({ theme, accent: 'amber', off: false }));
      expect(room()).toEqual(roomColors(RED, theme));
    }
  });
});

describe('pointing at a title', () => {
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  it('lends the room its colour after a moment, and gives it back a moment after the pointer left', () => {
    render(<PageOf about={{ seed: RED }} />);
    focusRoom({ seed: BLUE });
    wait(FOCUS_IN_MS - 1);
    expect(room()).toEqual(roomColors(RED, 'dark'));
    wait(1);
    expect(room()).toEqual(roomColors(BLUE, 'dark'));
    focusRoom(null);
    wait(FOCUS_OUT_MS - 1);
    expect(room()).toEqual(roomColors(BLUE, 'dark'));
    wait(1);
    expect(room()).toEqual(roomColors(RED, 'dark'));
  });

  it('a pointer that crosses a row of cards changes it once, for the one it rests on', () => {
    render(<PageOf about={{ seed: RED }} />);
    const writes = vi.spyOn(document.documentElement.style, 'setProperty');
    for (const seed of [BLUE, GREEN, BLUE, GREEN]) {
      focusRoom({ seed });
      wait(FOCUS_IN_MS - 20);
    }
    expect(writes).not.toHaveBeenCalled();
    wait(20);
    expect(room()).toEqual(roomColors(GREEN, 'dark'));
    expect(writes).toHaveBeenCalledTimes(ROOM_TOKENS.length);
    // From one card to the next the room does not fall back in between.
    focusRoom(null);
    wait(FOCUS_OUT_MS / 2);
    focusRoom({ seed: BLUE });
    wait(FOCUS_IN_MS);
    expect(room()).toEqual(roomColors(BLUE, 'dark'));
  });

  it('a picture read after the pointer left it comes too late', async () => {
    render(<PageOf about={{ seed: RED }} />);
    focusRoom({ url: 'slow.jpg' });
    wait(FOCUS_IN_MS);
    focusRoom(null);
    await read('slow.jpg', BLUE);
    wait(FOCUS_OUT_MS);
    expect(room()).toEqual(roomColors(RED, 'dark'));
  });
});

describe('what does not follow pictures', () => {
  it('an accent of its own is one room, whatever the page or the pointer is on', () => {
    act(() => applyRoomToDocument({ theme: 'dark', accent: 'teal', off: false }));
    expect(room()).toEqual(roomColors(ACCENT_ROOM_SEEDS.teal, 'dark'));
    render(<PageOf about={{ seed: RED }} />);
    focusRoom({ seed: BLUE });
    act(() => vi.advanceTimersByTime(1000));
    expect(room()).toEqual(roomColors(ACCENT_ROOM_SEEDS.teal, 'dark'));
    // Back to "From the picture": the page's own, which it had said all along.
    act(() => applyRoomToDocument({ theme: 'dark', accent: 'amber', off: false }));
    expect(room()).toEqual(roomColors(RED, 'dark'));
  });

  it('a streaming service\'s look: the inline tokens would win over its colours, so they go while it has the window', () => {
    render(<PageOf about={{ seed: RED }} />);
    act(() => applyRoomToDocument({ theme: 'dark', accent: 'amber', off: true }));
    expect(room()).toBeNull();
    act(() => applyRoomToDocument({ theme: 'dark', accent: 'amber', off: false }));
    expect(room()).toEqual(roomColors(RED, 'dark'));
  });
});

describe('the next launch', () => {
  const stored = () => JSON.parse(localStorage.getItem(ROOM_STORAGE_KEY) ?? 'null') as { theme: string; seed: RoomSeed; tokens: Record<string, string> } | null;

  it('finds the last page\'s room, not one a pointer had lent, and only what is worth keeping', () => {
    render(<PageOf about={{ seed: RED }} />);
    // Written when the browser has nothing better to do.
    expect(stored()).toBeNull();
    act(() => vi.advanceTimersByTime(3000));
    expect(stored()).toEqual({ theme: 'dark', seed: RED, tokens: roomColors(RED, 'dark') });
    focusRoom({ seed: BLUE });
    act(() => vi.advanceTimersByTime(3000));
    expect(room()).toEqual(roomColors(BLUE, 'dark'));
    expect(stored()!.seed).toEqual(RED);
  });

  it('starts from it before any page has said something', async () => {
    localStorage.setItem(ROOM_STORAGE_KEY, JSON.stringify({ theme: 'dark', seed: GREEN, tokens: {} }));
    vi.resetModules();
    const again = await import('../ambient');
    act(() => again.applyRoomToDocument({ theme: 'light', accent: 'amber', off: false }));
    expect(room()).toEqual(roomColors(GREEN, 'light'));
    again.resetRoomForTests();
  });

  it.each(['not json', '{}', '{"seed":{"c":"x","h":1}}', 'null'])('is the default one when what is kept is not a room: %s', async (kept) => {
    localStorage.setItem(ROOM_STORAGE_KEY, kept);
    vi.resetModules();
    const again = await import('../ambient');
    act(() => again.applyRoomToDocument({ theme: 'dark', accent: 'amber', off: false }));
    expect(room()).toBeNull();
    again.resetRoomForTests();
  });

  it('a browser that keeps nothing still has its room', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    render(<PageOf about={{ seed: RED }} />);
    expect(() => act(() => vi.advanceTimersByTime(3000))).not.toThrow();
    expect(room()).toEqual(roomColors(RED, 'dark'));
  });
});
