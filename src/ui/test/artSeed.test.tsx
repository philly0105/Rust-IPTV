/**
 * Reading the colour of a picture (artSeed.ts): always from the small copy the app's own image cache
 * holds, so no provider gets a request more; once per picture; two at a time, what is on screen now
 * first; and nothing at all from an address that could not be read back.
 */

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { knownArtSeed, nameSeed, readArtSeed, resetArtSeeds, useArtSeed } from '../artSeed';
import { flatterSeed, seedOfPixels } from '../room';
import { nameHue } from '../tint';

type Answer = readonly [number, number, number] | 'error' | 'unreadable';

/** Every picture asked for, in order. A test answers each when it likes. */
const asked: FakeImage[] = [];
class FakeImage {
  crossOrigin = '';
  decoding = '';
  fetchPriority = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  pixels: Answer = 'error';
  private address = '';
  get src() {
    return this.address;
  }
  set src(v: string) {
    this.address = v;
    asked.push(this);
  }
}

const RED = [200, 40, 30] as const;
const BLUE = [30, 60, 190] as const;
const filled = ([r, g, b]: readonly [number, number, number]) => {
  const data = new Uint8ClampedArray(24 * 24 * 4);
  for (let i = 0; i < data.length; i += 4) data.set([r, g, b, 255], i);
  return data;
};
async function answer(index: number, what: Answer): Promise<void> {
  const img = asked[index]!;
  img.pixels = what;
  await act(async () => {
    if (what === 'error') img.onerror?.();
    else img.onload?.();
  });
}

const poster = (n: number) => `http://img.test/poster-${n}.jpg`;

beforeEach(() => {
  asked.length = 0;
  resetArtSeeds();
  vi.stubGlobal('Image', FakeImage);
  let drawn: FakeImage | null = null;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    clearRect() {},
    drawImage: (img: FakeImage) => void (drawn = img),
    getImageData: () => {
      const { pixels } = drawn!;
      if (typeof pixels === 'string') throw new DOMException('The canvas has been tainted by cross-origin data.', 'SecurityError');
      return { data: filled(pixels) };
    },
  } as never);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('readArtSeed', () => {
  it("asks the app's own image cache for its smallest copy, after everything else", async () => {
    const read = readArtSeed(poster(1), 's1');
    await act(async () => {});
    expect(asked).toHaveLength(1);
    const url = new URL(asked[0]!.src, window.location.href);
    expect(url.origin).toBe(window.location.origin);
    expect(url.pathname).toBe('/api/img');
    expect(url.searchParams.get('url')).toBe(poster(1));
    expect(url.searchParams.get('sourceId')).toBe('s1');
    expect(url.searchParams.get('w')).toBe('64');
    expect(asked[0]!.crossOrigin).toBe('anonymous');
    expect(asked[0]!.fetchPriority).toBe('low');
    await answer(0, RED);
    expect(await read).toEqual(seedOfPixels(filled(RED)));
  });

  it('reads a picture once, however many ask, and remembers it', async () => {
    const both = [readArtSeed(poster(1)), readArtSeed(poster(1))];
    await act(async () => {});
    expect(asked).toHaveLength(1);
    // Not read yet is not the same as nothing to read.
    expect(knownArtSeed(poster(1))).toBeUndefined();
    await answer(0, BLUE);
    const [a, b] = await Promise.all(both);
    expect(a).toEqual(b);
    expect(knownArtSeed(poster(1))).toEqual(a);
    expect(await readArtSeed(poster(1))).toEqual(a);
    expect(asked).toHaveLength(1);
  });

  it('two at a time; of those that wait, the last one asked for goes first', async () => {
    const reads = [1, 2, 3, 4].map((n) => readArtSeed(poster(n)));
    await act(async () => {});
    const names = () => asked.map((i) => new URL(i.src, window.location.href).searchParams.get('url'));
    expect(names()).toEqual([poster(1), poster(2)]);
    await answer(0, RED);
    // A list scrolled past does not hold up what is on screen now.
    expect(names()).toEqual([poster(1), poster(2), poster(4)]);
    await answer(1, RED);
    expect(names()).toEqual([poster(1), poster(2), poster(4), poster(3)]);
    await answer(2, RED);
    await answer(3, RED);
    expect((await Promise.all(reads)).every((s) => s !== null)).toBe(true);
  });

  it.each<[string, Answer]>([
    ['that does not load', 'error'],
    ['that cannot be read back', 'unreadable'],
  ])('a picture %s has no colour, and is not asked for again', async (_, what) => {
    const read = readArtSeed(poster(9));
    await act(async () => {});
    await answer(0, what);
    expect(await read).toBeNull();
    expect(knownArtSeed(poster(9))).toBeNull();
    expect(await readArtSeed(poster(9))).toBeNull();
    expect(asked).toHaveLength(1);
  });

  it('a picture the page holds itself is read as it is; another origin that is not the cache is left alone', async () => {
    void readArtSeed('data:image/png;base64,AAAA');
    void readArtSeed('/logo.png');
    await act(async () => {});
    expect(asked.map((i) => i.src)).toEqual(['data:image/png;base64,AAAA', '/logo.png']);
    asked.length = 0;
    expect(await readArtSeed('http://asset.localhost/x.png')).toBeNull();
    for (const none of [null, undefined, '']) expect(await readArtSeed(none)).toBeNull();
    expect(asked).toEqual([]);
  });
});

describe('useArtSeed', () => {
  function Probe({ src }: { src: string | null }) {
    const seed = useArtSeed(src);
    return <p>{seed === undefined ? 'not read' : JSON.stringify(seed)}</p>;
  }

  it('says nothing until the picture is read, then its colour, and follows the picture', async () => {
    const view = render(<Probe src={poster(1)} />);
    await act(async () => {});
    expect(screen.getByText('not read')).toBeTruthy();
    await answer(0, RED);
    const red = JSON.stringify(seedOfPixels(filled(RED)));
    expect(screen.getByText(red)).toBeTruthy();
    view.rerender(<Probe src={poster(2)} />);
    await act(async () => {});
    expect(screen.getByText('not read')).toBeTruthy();
    // Back at the first: known, at once.
    view.rerender(<Probe src={poster(1)} />);
    expect(screen.getByText(red)).toBeTruthy();
    view.rerender(<Probe src={null} />);
    expect(screen.getByText('null')).toBeTruthy();
    expect(asked).toHaveLength(2);
  });

  it('a card that goes before its picture is read hears nothing more', async () => {
    const view = render(<Probe src={poster(3)} />);
    await act(async () => {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    view.unmount();
    await answer(0, RED);
    expect(errors).not.toHaveBeenCalled();
    // The reading is kept all the same: the next card has it at once.
    expect(knownArtSeed(poster(3))).toEqual(seedOfPixels(filled(RED)));
  });
});

describe('nameSeed', () => {
  it("is the hue of the name's own monogram, the same every time, as strong as a room can take", () => {
    for (const name of ['Harbor News', 'Мир', '東京', '']) {
      expect(nameSeed(name)).toEqual(nameSeed(name));
      expect(nameSeed(name)).toEqual(flatterSeed({ c: 0.07, h: nameHue(name) }));
    }
    const hues = new Set(['Harbor News', 'Metro Sport', 'Quiet Coast', 'Night Train', 'Fresh Arrival'].map((n) => Math.round(nameSeed(n).h)));
    expect(hues.size).toBeGreaterThan(2);
  });
});
