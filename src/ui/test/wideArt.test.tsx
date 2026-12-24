/**
 * A title's picture in a wide frame (WideArt.tsx): the wide picture where there is one, the poster
 * whole over its own colours where there is not, and never an empty frame.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { forgetImageFailures } from '@/api/images';

import { NameTile, WideArt } from '..';

const pictures = () => [...document.querySelectorAll('img')];
/** The picture's own address and the width asked for, out of the cache's. */
const asked = (img: HTMLImageElement) => {
  const url = new URL(img.src, window.location.href);
  return { of: url.searchParams.get('url') ?? img.src, w: Number(url.searchParams.get('w')) || undefined, source: url.searchParams.get('sourceId') };
};
/** Fails every attempt at a picture: the copy, the original, and the copy again. */
function failAll(of: string): void {
  for (let i = 0; i < 4; i++) {
    const img = pictures().find((p) => asked(p).of === of);
    if (!img) return;
    fireEvent.error(img);
  }
}

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', undefined);
  forgetImageFailures();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const WIDE = 'http://img.test/wide.jpg';
const POSTER = 'http://img.test/poster.jpg';

describe('WideArt', () => {
  it('fills its frame with the wide picture, through the cache, at the width it is drawn', () => {
    render(<WideArt title="Fathom" wide={WIDE} poster={POSTER} sourceId="s1" width={480} />);
    expect(pictures().map((p) => asked(p).of)).toEqual([WIDE]);
    expect(asked(pictures()[0]!).source).toBe('s1');
    expect(asked(pictures()[0]!).w).toBeGreaterThanOrEqual(480);
  });

  it('falls back to the poster when the wide picture does not load, and to the initials without either', () => {
    render(<WideArt title="Quiet Coast" wide={WIDE} poster={POSTER} />);
    failAll(WIDE);
    expect(pictures().map((p) => asked(p).of)).toContain(POSTER);
    failAll(POSTER);
    expect(pictures()).toEqual([]);
    expect(document.body.textContent).toContain('QC');
  });

  it('a poster alone stands whole at one side over a field of its own colours, both from one small copy', () => {
    const view = render(<WideArt title="Fathom" poster={POSTER} width={320} />);
    const [field, upright] = pictures() as [HTMLImageElement, HTMLImageElement];
    expect(pictures()).toHaveLength(2);
    // The provider is asked once: the same address twice is one request.
    expect(field.src).toBe(upright.src);
    // 2:3 in a 16:9 frame of 320: 120 wide.
    expect(asked(field).w).toBeGreaterThanOrEqual(120);
    expect(asked(field).w).toBeLessThanOrEqual(320);
    expect(field.className).toContain('blur');
    expect(upright.closest('.start-0')).not.toBeNull();
    view.rerender(<WideArt title="Fathom" poster={POSTER} width={320} posterAt="end" />);
    expect(pictures()[1]!.closest('.end-0')).not.toBeNull();
  });

  it('`none` leaves only the colours, `fill` crops the poster to the frame', () => {
    const view = render(<WideArt title="Fathom" poster={POSTER} width={320} posterAt="none" />);
    expect(pictures()).toHaveLength(1);
    expect(pictures()[0]!.className).toContain('blur');
    view.rerender(<WideArt title="Fathom" poster={POSTER} width={96} posterAt="fill" />);
    expect(pictures()).toHaveLength(1);
    expect(pictures()[0]!.className).not.toContain('blur');
  });

  it('says nothing of its own to a screen reader, and carries what is laid over it', () => {
    render(
      <WideArt title="Fathom" poster={POSTER}>
        <button type="button">over it</button>
      </WideArt>,
    );
    expect(screen.queryByRole('img')).toBeNull();
    for (const img of pictures()) expect(img.alt).toBe('');
    expect(screen.getByText('over it')).toBeTruthy();
  });
});

describe('NameTile', () => {
  it('is the title as a poster, in its own colour and direction, and read from the card it is on', () => {
    render(<NameTile title="شريط الأخبار" />);
    const tile = document.querySelector<HTMLElement>('[data-name-tile]')!;
    expect(tile.getAttribute('aria-hidden')).toBe('true');
    expect(tile.textContent).toBe('شريط الأخبار');
    expect(tile.querySelector('[dir="auto"]')).not.toBeNull();
    const colour = tile.getAttribute('style');
    cleanup();
    render(<NameTile title="Metro Sport" />);
    expect(document.querySelector('[data-name-tile]')!.getAttribute('style')).not.toBe(colour);
  });
});
