import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { menuFrameStyle, SHEET_BELOW_PX, type MenuFit } from './menuFrame';

vi.mock('@/api/transport', async (orig) => ({ ...(await orig<typeof import('@/api/transport')>()), isDesktop: false }));

const { roomAbove } = await import('./Controls');

const rect = (top: number, bottom: number): DOMRect => ({ top, bottom, left: 0, right: 400, width: 400, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

afterEach(() => {
  document.body.innerHTML = '';
});

describe('menu frame props (9ae29e08: the channel history grew past the top of the stage after a few zaps)', () => {
  it('a menu growing up from the bar is capped at the room up to the player top and the app header, or opens as a sheet when that is short', () => {
    const run = (headerBottom: number, hostTop: number, barTop: number) => {
      document.body.innerHTML = '<div data-testid="shell-header"></div><div data-player-host><div id="frame"></div></div>';
      const header = document.querySelector<HTMLElement>('[data-testid="shell-header"]')!;
      const host = document.querySelector<HTMLElement>('[data-player-host]')!;
      const frame = document.getElementById('frame')!;
      header.getBoundingClientRect = () => rect(0, headerBottom);
      host.getBoundingClientRect = () => rect(hostTop, barTop + 48);
      frame.getBoundingClientRect = () => rect(barTop, barTop);
      const room = roomAbove(frame);
      expect(room).not.toBeNull();
      const fit: MenuFit = { room, sheet: room! < SHEET_BELOW_PX };
      const style = menuFrameStyle(fit);
      if (fit.sheet) {
        expect(style).toBeUndefined();
        return;
      }
      expect(style?.maxHeight, `room ${room}`).toBe(`${room}px`);
      // The popover's top edge stays below the player's top and the header.
      expect(barTop - room!).toBeGreaterThanOrEqual(Math.max(hostTop, headerBottom));
    };
    // The concrete case: a 300 px stage under a 56 px header; the history may take 236 px, not 420.
    run(56, 56, 356);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 120 }), fc.integer({ min: 0, max: 400 }), fc.integer({ min: 1, max: 900 }), (headerBottom, hostTop, extra) => run(headerBottom, hostTop, Math.max(headerBottom, hostTop) + extra)),
    );
  });
});
