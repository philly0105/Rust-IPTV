/**
 * The colour a picture carries (src/ui/room.ts), read from a 64 px copy of it through the app's own
 * image cache: the room of a page (src/shell/ambient.ts), and a channel's card when a programme has
 * no picture.
 *
 * The cache already holds, or is fetching, every picture a page shows, so a reading adds no request
 * to the provider. Another site's original cannot be read back from a canvas and is not asked for.
 * On desktop the copy comes from the loopback image listener, another origin than the page, which
 * answers the webview's CORS request (crates/iptv-tauri/src/proxy.rs).
 */

import { useEffect, useState } from 'react';

import { imageUrl, isImageCacheUrl } from '@/api/images';

import { flatterSeed, seedOfPixels, type RoomSeed } from './room';
import { nameHue } from './tint';

/** The canvas a copy is drawn on, a side. The colour of a picture needs no more. */
const SIDE = 24;
/** Readings at once: they share the browser's few connections with the artwork itself. */
const MAX_ACTIVE = 2;
const KEEP = 600;

/** Reading per copy address; null for a picture with nothing to read. */
const seeds = new Map<string, RoomSeed | null>();
const running = new Map<string, Promise<RoomSeed | null>>();
const waiting: (() => void)[] = [];
let active = 0;
let canvas: CanvasRenderingContext2D | null | undefined;

/** The address of the small copy, or undefined for a picture that cannot be read. */
function copyUrl(src: string | null | undefined, sourceId?: string): string | undefined {
  // One CSS px lands in the smallest width the cache makes.
  const url = imageUrl(src, sourceId, 1);
  if (!url || isImageCacheUrl(url) || /^(?:data|blob):/i.test(url)) return url;
  try {
    return new URL(url, window.location.href).origin === window.location.origin ? url : undefined;
  } catch {
    return undefined;
  }
}

function keep(url: string, seed: RoomSeed | null): void {
  if (seeds.size >= KEEP) {
    const oldest = seeds.keys().next().value;
    if (oldest !== undefined) seeds.delete(oldest);
  }
  seeds.set(url, seed);
}

function pixelsOf(img: HTMLImageElement): Uint8ClampedArray | null {
  if (canvas === undefined) {
    const el = document.createElement('canvas');
    el.width = el.height = SIDE;
    canvas = el.getContext('2d', { willReadFrequently: true });
  }
  if (!canvas) return null;
  canvas.clearRect(0, 0, SIDE, SIDE);
  canvas.drawImage(img, 0, 0, SIDE, SIDE);
  return canvas.getImageData(0, 0, SIDE, SIDE).data;
}

function load(url: string): Promise<RoomSeed | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = 'low';
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const data = pixelsOf(img);
        resolve(data && seedOfPixels(data));
      } catch {
        resolve(null); // not readable after all
      }
    };
    img.src = url;
  });
}

async function turn(): Promise<void> {
  if (active >= MAX_ACTIVE) await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
}

function read(url: string): Promise<RoomSeed | null> {
  let job = running.get(url);
  if (!job) {
    job = turn()
      .then(() => load(url))
      .then((seed) => {
        keep(url, seed);
        return seed;
      })
      .finally(() => {
        active--;
        running.delete(url);
        // The last one asked for is what is on screen now: a list scrolled past does not hold it up.
        waiting.pop()?.();
      });
    running.set(url, job);
  }
  return job;
}

/** What is known of a picture's colour now: undefined while it has not been read, null when it has none. */
export function knownArtSeed(src: string | null | undefined, sourceId?: string): RoomSeed | null | undefined {
  const url = copyUrl(src, sourceId);
  return url ? seeds.get(url) : null;
}

/** Reads a picture's colour, once per picture and session. Null for one that cannot be read. */
export function readArtSeed(src: string | null | undefined, sourceId?: string): Promise<RoomSeed | null> {
  const url = copyUrl(src, sourceId);
  if (!url) return Promise.resolve(null);
  const known = seeds.get(url);
  return known === undefined ? read(url) : Promise.resolve(known);
}

/** {@link readArtSeed} for a component: undefined until it is read. */
export function useArtSeed(src: string | null | undefined, sourceId?: string): RoomSeed | null | undefined {
  const [, setRead] = useState(0);
  const known = knownArtSeed(src, sourceId);
  const unread = known === undefined;
  useEffect(() => {
    if (!unread) return;
    let live = true;
    void readArtSeed(src, sourceId).then(() => {
      if (live) setRead((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [unread, src, sourceId]);
  return known;
}

/** The colour of a name, for something with no picture at all: the hue its monogram has (tint.ts). */
export function nameSeed(name: string): RoomSeed {
  return flatterSeed({ c: 0.07, h: nameHue(name) });
}

/** Test hook: forget every reading. */
export function resetArtSeeds(): void {
  seeds.clear();
  running.clear();
  waiting.length = 0;
  active = 0;
  canvas = undefined;
}
