// Tour card geometry: under the anchor, then over it, then beside it, clamped
// into the window; centred when nothing fits.
import { describe, expect, it } from 'vitest';

import { CARD_GAP, centred, placeCard, spotlightBox, SPOTLIGHT_EDGE, SPOTLIGHT_PAD, VIEWPORT_MARGIN } from '../tour/placement';

const CARD = { width: 384, height: 224 };

describe('placeCard', () => {
  it('goes under the bar at the top, centred on it', () => {
    const p = placeCard({ top: 4, left: 320, width: 800, height: 62 }, CARD, 1440, 900);
    expect(p).toEqual({ side: 'bottom', top: 4 + 62 + CARD_GAP, left: 720 - CARD.width / 2 });
  });

  it('keeps the card inside the window under an anchor near its edge', () => {
    // Home's white button at the start of the page, and Search near the end of the bar.
    const start = placeCard({ top: 420, left: 60, width: 190, height: 62 }, CARD, 1440, 900);
    expect(start.side).toBe('bottom');
    expect(start.left).toBe(VIEWPORT_MARGIN);
    const end = placeCard({ top: 4, left: 1180, width: 90, height: 62 }, CARD, 1280, 800);
    expect(end.side).toBe('bottom');
    expect(end.left + CARD.width).toBe(1280 - VIEWPORT_MARGIN);
  });

  it('goes over the tabs at the foot of a phone', () => {
    const p = placeCard({ top: 780, left: 4, width: 382, height: 60 }, { width: 366, height: 240 }, 390, 844);
    expect(p.side).toBe('top');
    expect(p.top).toBe(780 - CARD_GAP - 240);
    expect(p.left).toBe(VIEWPORT_MARGIN);
  });

  it('stands beside the anchor in a window too low for either, at its end first: the left in right-to-left', () => {
    const anchor = { top: 100, left: 460, width: 80, height: 100 };
    const ltr = placeCard(anchor, CARD, 1000, 300);
    expect(ltr.side).toBe('end');
    expect(ltr.left).toBe(460 + 80 + CARD_GAP);
    // Centred on the anchor along the other axis.
    expect(ltr.top).toBe(150 - CARD.height / 2);
    const rtl = placeCard(anchor, CARD, 1000, 300, true);
    expect(rtl.side).toBe('end');
    expect(rtl.left).toBe(460 - CARD_GAP - CARD.width);
  });

  it('falls back to the other side when its end has no room', () => {
    const p = placeCard({ top: 100, left: 900, width: 80, height: 100 }, CARD, 1000, 300);
    expect(p.side).toBe('start');
    expect(p.left).toBe(900 - CARD_GAP - CARD.width);
  });

  it('centres the card when no side fits', () => {
    const p = placeCard({ top: 150, left: 150, width: 90, height: 100 }, { width: 366, height: 224 }, 390, 400);
    expect(p).toEqual(centred({ width: 366, height: 224 }, 390, 400));
    expect(p.side).toBe('center');
  });
});

describe('spotlightBox', () => {
  it('leaves room around the anchor, and stops short of the window edge', () => {
    expect(spotlightBox({ top: 300, left: 60, width: 180, height: 52 }, 1440, 900)).toEqual({
      top: 300 - SPOTLIGHT_PAD,
      left: 60 - SPOTLIGHT_PAD,
      width: 180 + 2 * SPOTLIGHT_PAD,
      height: 52 + 2 * SPOTLIGHT_PAD,
    });
    // A phone's tabs run from edge to edge at the very foot.
    const tabs = spotlightBox({ top: 784, left: 0, width: 390, height: 60 }, 390, 844);
    expect(tabs.left).toBe(SPOTLIGHT_EDGE);
    expect(tabs.left + tabs.width).toBe(390 - SPOTLIGHT_EDGE);
    expect(tabs.top + tabs.height).toBe(844 - SPOTLIGHT_EDGE);
  });
});
