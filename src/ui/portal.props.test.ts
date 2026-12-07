import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import { portalContainer } from './portal';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('portalContainer props (71f11953: tooltips went under the window-fill player)', () => {
  it('overlays portal into the window-fill layer while it shows, and back to <body> once it hides or goes', () => {
    const run = (depth: number, steps: ('show' | 'hide' | 'remove')[]) => {
      document.body.innerHTML = '';
      let parent: HTMLElement = document.body;
      for (let i = 0; i < depth; i++) parent = parent.appendChild(document.createElement('div'));
      const layer = document.createElement('div');
      layer.setAttribute('data-player-window-layer', '');
      layer.hidden = true;
      parent.appendChild(layer);
      for (const step of steps) {
        if (step === 'show') layer.hidden = false;
        else if (step === 'hide') layer.hidden = true;
        else layer.remove();
        const expected = layer.isConnected && !layer.hidden ? layer : document.body;
        expect(portalContainer().parentNode).toBe(expected);
      }
    };
    // The concrete case: window fill opens over the page.
    run(0, ['show']);
    fc.assert(fc.property(fc.nat(3), fc.array(fc.constantFrom('show' as const, 'hide' as const, 'remove' as const), { minLength: 1, maxLength: 6 }), run));
  });
});
