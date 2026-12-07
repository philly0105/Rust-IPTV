/** Property tests for the virtual card grid's keys (VirtualCardGrid.tsx). */
import { cleanup, fireEvent, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { installDomStubs } from '../test/harness';
import { VirtualCardGrid } from './VirtualCardGrid';

beforeAll(installDomStubs);
afterEach(cleanup);

const KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter'];
/** Alt, Ctrl or Meta, at least one of them, with or without Shift. */
const modifiers = fc
  .record({ altKey: fc.boolean(), ctrlKey: fc.boolean(), metaKey: fc.boolean(), shiftKey: fc.boolean() })
  .filter((m) => m.altKey || m.ctrlKey || m.metaKey);

describe('VirtualCardGrid', () => {
  it('passes a modified key on a card to the page (My List: Alt+arrow reorder) and neither moves nor opens', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 30 }), fc.nat({ max: 4 }), fc.constantFrom(...KEYS), modifiers, (count, at, key, mods) => {
        cleanup();
        const items = Array.from({ length: count }, (_, i) => `t${i}`);
        const index = Math.min(at, count - 1);
        const onCardKeyDown = vi.fn();
        const onActivate = vi.fn();
        const { container } = render(
          <VirtualCardGrid<string>
            items={items}
            itemKey={(s) => s}
            label="Titles"
            cardLabel={(s) => s}
            onActivate={onActivate}
            onCardKeyDown={onCardKeyDown}
            render={(s) => <span>{s}</span>}
          />,
        );
        const card = container.querySelector<HTMLElement>(`[data-card-index="${index}"]`)!;
        card.focus();
        const handled = !fireEvent.keyDown(card, { key, code: key, ...mods });
        expect(onCardKeyDown).toHaveBeenCalledTimes(1);
        expect(onCardKeyDown.mock.calls[0]![0]).toBe(items[index]);
        expect(onActivate).not.toHaveBeenCalled();
        // The grid left the key to the page: it did not mark it handled itself.
        expect(handled).toBe(false);
      }),
      { examples: [[3, 0, 'ArrowDown', { altKey: true, ctrlKey: false, metaKey: false, shiftKey: false }]] },
    );
  });
});
