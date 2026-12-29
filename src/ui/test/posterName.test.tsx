/**
 * A card that nothing else names (`nameWhileLoading`) must not stay an unnamed placeholder while its
 * picture hangs on a dead host (140 s), and naming it must never give the picture up.
 */

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';
import { forgetImageFailures } from '@/api/images';
import { NameTile } from '@/ui';
import { resetOffscreenObserver } from '@/ui/offscreen';
import { forgetRevealedPosters, NAME_AFTER_MS, Poster } from '@/ui/Poster';

const ios: { cb: IntersectionObserverCallback; seen: Set<Element> }[] = [];
class FakeIO {
  private readonly me: (typeof ios)[number];
  constructor(cb: IntersectionObserverCallback) {
    this.me = { cb, seen: new Set() };
    ios.push(this.me);
  }
  observe(el: Element) {
    this.me.seen.add(el);
  }
  unobserve(el: Element) {
    this.me.seen.delete(el);
  }
  disconnect() {
    this.me.seen.clear();
  }
}

const inView = (isIntersecting: boolean) =>
  act(() => {
    for (const io of ios) for (const target of [...io.seen]) io.cb([{ target, isIntersecting } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
  });
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

const card = (n: number, named = true, width = 180) => (
  <Poster src={`http://cdn.example/${n}.jpg`} alt="" label={`Movie ${n}`} width={width} fallback={<NameTile title={`Movie ${n}`} />} nameWhileLoading={named} />
);
const tile = (c: HTMLElement) => c.querySelector('[data-name-tile]')?.textContent ?? null;
const img = (c: HTMLElement) => c.querySelector('img')!;

beforeEach(() => {
  vi.useFakeTimers();
  ios.length = 0;
  vi.stubGlobal('IntersectionObserver', FakeIO);
  resetOffscreenObserver();
  forgetRevealedPosters();
  forgetImageFailures();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetOffscreenObserver();
  forgetRevealedPosters();
  forgetImageFailures();
});

describe('nameWhileLoading', () => {
  it('names a slow card, keeps its request, and gives way to the picture', () => {
    const { container } = render(card(1));
    inView(true);
    wait(NAME_AFTER_MS - 1);
    expect(tile(container)).toBeNull();
    wait(1);
    expect(tile(container)).toBe('Movie 1');
    const before = img(container);
    const src = before.getAttribute('src');
    expect(src).toBeTruthy();

    // However late it comes, the picture is the same request and shows.
    wait(10 * 60_000);
    expect(img(container)).toBe(before);
    expect(before.getAttribute('src')).toBe(src);
    fireEvent.load(before);
    expect(tile(container)).toBeNull();
    expect(before.dataset.posterState).toBe('loaded');
    expect('instant' in before.dataset).toBe(true);
    expect(container.querySelector<HTMLElement>('[data-poster-placeholder]')!.hidden).toBe(true);
  });

  it('names the card at once when the first address fails, and goes on with the next ones', () => {
    const { container } = render(card(2));
    inView(true);
    fireEvent.error(img(container));
    expect(tile(container)).toBe('Movie 2');
    expect(img(container).getAttribute('src')).toBe('http://cdn.example/2.jpg');
    fireEvent.load(img(container));
    expect(tile(container)).toBeNull();
  });

  it('on the next visit names it from the first frame, unless the picture loaded before', () => {
    const first = render(card(3));
    inView(true);
    fireEvent.error(img(first.container));
    first.unmount();
    const again = render(card(3));
    expect(tile(again.container)).toBe('Movie 3');
    fireEvent.load(img(again.container));
    again.unmount();
    expect(tile(render(card(3)).container)).toBeNull();
  });

  it('counts only time in view, and a load in time never shows the name', () => {
    const { container } = render(card(4));
    inView(false);
    wait(60_000);
    expect(tile(container)).toBeNull();
    inView(true);
    wait(NAME_AFTER_MS - 1);
    expect(tile(container)).toBeNull();
    fireEvent.load(img(container));
    wait(60_000);
    expect(tile(container)).toBeNull();
  });

  it('a card reused for another title drops the old name', () => {
    const { container, rerender } = render(card(5));
    inView(true);
    wait(NAME_AFTER_MS);
    expect(tile(container)).toBe('Movie 5');
    rerender(card(6));
    expect(tile(container)).toBeNull();
  });

  it('still names a card in view whose width changes while its picture loads', () => {
    const { container, rerender } = render(card(8));
    inView(true);
    wait(NAME_AFTER_MS - 1);
    const before = img(container);
    // Still the same picture, and the observer has nothing new to say.
    rerender(card(8, true, 185));
    expect(img(container)).toBe(before);
    wait(NAME_AFTER_MS);
    expect(tile(container)).toBe('Movie 8');
  });

  it('is off unless asked for: a card with words beside it keeps its placeholder', () => {
    const { container } = render(card(7, false));
    inView(true);
    wait(60_000);
    fireEvent.error(img(container));
    wait(60_000);
    expect(tile(container)).toBeNull();
  });
});
