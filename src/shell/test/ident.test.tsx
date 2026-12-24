/** The logo on a channel's own card (Ident.tsx) loads as every other picture does: a few at a time, and none for cards that are only passed by. */

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { forgetImageFailures } from '@/api/images';

vi.mock('@/ui/artSeed', async (orig) => ({ ...(await orig<typeof import('@/ui/artSeed')>()), useArtSeed: () => null }));

const { Ident } = await import('../Ident');
const { MAX_ACTIVE, resetImageGate, SETTLE_MS } = await import('@/ui/imageGate');

let tell: IntersectionObserverCallback;
class Seen {
  constructor(cb: IntersectionObserverCallback) {
    tell = cb;
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

const cards = (n: number) => render(<>{Array.from({ length: n }, (_, i) => <Ident key={i} name={`Channel ${i}`} logo={`http://logos.test/${i}.png`} sourceId="s1" />)}</>);
const logos = () => [...document.querySelectorAll('img')];
/** The logos asked for so far, by number. */
const asked = () => logos().flatMap((el, i) => (el.hasAttribute('src') ? [i] : []));
const inView = (...which: number[]) =>
  act(() => {
    const all = logos();
    tell(which.map((i) => ({ target: all[i]!, isIntersecting: true }) as unknown as IntersectionObserverEntry), {} as IntersectionObserver);
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IntersectionObserver', Seen);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  forgetImageFailures();
  resetImageGate();
});
afterEach(() => {
  cleanup();
  resetImageGate();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a channel card's logo", () => {
  it(`is one of at most ${MAX_ACTIVE} asked for at a time`, () => {
    cards(MAX_ACTIVE + 2);
    expect(asked()).toEqual([0, 1, 2, 3]);
    fireEvent.load(logos()[1]!);
    expect(asked()).toEqual([0, 1, 2, 3, 4]);
  });

  it('waits for the scroll to rest', () => {
    // The gate listens for scrolls from its first picture on.
    cards(1).unmount();
    fireEvent.scroll(document);
    cards(2);
    inView(0, 1);
    expect(asked()).toEqual([]);
    act(() => void vi.advanceTimersByTime(SETTLE_MS + 20));
    expect(asked()).toEqual([0, 1]);
  });

  it('at the top of a page is asked for at once', () => {
    cards(1).unmount();
    fireEvent.scroll(document);
    render(<Ident hero name="Harbor One" logo="http://logos.test/hero.png" sourceId="s1" />);
    expect(asked()).toEqual([0]);
  });
});
