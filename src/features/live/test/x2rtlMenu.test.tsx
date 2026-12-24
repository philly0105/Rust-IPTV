/** X2-craft: the channel context menu opens toward the reading direction. */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ContextMenu } from '../components/ContextMenu';

const items = [{ id: 'play', label: 'Play', onSelect: () => undefined }];

afterEach(() => {
  cleanup();
  document.documentElement.dir = '';
  vi.restoreAllMocks();
});

function openAt(x: number) {
  // jsdom has no layout: give the menu a measurable size.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 200, height: 100, top: 0, left: 0, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
  render(<ContextMenu pos={{ x, y: 50 }} label="Channel 1" items={items} onClose={() => undefined} />);
  return screen.getByRole('menu');
}

describe('context menu placement', () => {
  it('grows to the right of the pointer in LTR', () => {
    expect(openAt(500).style.left).toBe('500px');
  });

  it('grows to the left of the pointer in RTL', () => {
    document.documentElement.dir = 'rtl';
    expect(openAt(500).style.left).toBe('300px');
  });

  it('still stays inside the window in RTL near the left edge', () => {
    document.documentElement.dir = 'rtl';
    expect(openAt(50).style.left).toBe('8px');
  });

  describe('opened from a menu button', () => {
    const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) });

    function openFrom(button: { left: number; top: number }, menuHeight: number, at = { x: button.left, y: button.top + 44 }) {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return this.getAttribute('role') === 'menu' ? box(0, 0, 200, menuHeight) : box(button.left, button.top, 40, 40);
      });
      const view = render(<button type="button" aria-haspopup="menu" />);
      view.container.querySelector('button')!.focus();
      render(<ContextMenu pos={at} label="Channel 1" items={items} onClose={() => undefined} />);
      const { left, top } = screen.getByRole('menu', { name: 'Channel 1' }).style;
      return { left, top };
    }

    // jsdom's window is 1024 by 768.
    it('drops under it, opens over it near the bottom, and stands beside it when it fits neither way', () => {
      expect(openFrom({ left: 300, top: 100 }, 200)).toEqual({ left: '300px', top: '146px' });
      cleanup();
      expect(openFrom({ left: 300, top: 600 }, 200)).toEqual({ left: '300px', top: '394px' });
      cleanup();
      expect(openFrom({ left: 300, top: 350 }, 500)).toEqual({ left: '346px', top: '260px' });
    });

    it('a right click elsewhere keeps the pointer as its place, whichever button has the focus', () => {
      expect(openFrom({ left: 300, top: 350 }, 100, { x: 600, y: 80 })).toEqual({ left: '600px', top: '80px' });
    });
  });
});
