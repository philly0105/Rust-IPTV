import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { shortcutRegistry } from './shortcuts';

const opts = { description: 'test', area: 'Test' };

function press(target: EventTarget, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
}

beforeEach(() => shortcutRegistry.reset());
afterEach(() => {
  shortcutRegistry.reset();
  document.body.replaceChildren();
});

const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'] as const;
/** Widgets that move or adjust with the arrow keys themselves. */
const ARROW_ROLES = ['listbox', 'option', 'grid', 'gridcell', 'menu', 'menuitem', 'menuitemradio', 'tab', 'tablist', 'radiogroup', 'radio', 'tree', 'treeitem'] as const;

describe('shortcut registry props (354cf684: F-PLAYBACK-KEYS, arrows in lists and radio groups)', () => {
  it('a bare arrow, Home, End or Page key in a radio input or an arrow widget is left to that widget', () => {
    const run = (key: (typeof ARROWS)[number], widget: { input: true } | { role: (typeof ARROW_ROLES)[number] }) => {
      shortcutRegistry.reset();
      document.body.replaceChildren();
      const fn = vi.fn();
      shortcutRegistry.register(key.toLowerCase(), fn, opts);
      let el: HTMLElement;
      if ('input' in widget) {
        el = document.createElement('input');
        el.setAttribute('type', 'radio');
      } else {
        el = document.createElement('div');
        el.setAttribute('role', widget.role);
        el.tabIndex = 0;
      }
      document.body.appendChild(el);
      expect(press(el, key).defaultPrevented).toBe(false);
      expect(fn).not.toHaveBeenCalled();
    };
    // The concrete case: Arrow Down in a radio group of the settings.
    run('ArrowDown', { input: true });
    fc.assert(
      fc.property(
        fc.constantFrom(...ARROWS),
        fc.oneof(fc.constant({ input: true as const }), fc.constantFrom(...ARROW_ROLES).map((role) => ({ role }))),
        run,
      ),
    );
  });
});

describe('shortcut registry props (354cf684: F-MODAL-SHORTCUTS, mod combos passed modals)', () => {
  it('while a modal is open a mod+ combo that did not opt in does not fire and leaves the key alone', () => {
    const run = (letter: string, shift: boolean) => {
      shortcutRegistry.reset();
      document.body.replaceChildren();
      const modal = document.createElement('div');
      modal.setAttribute('aria-modal', 'true');
      document.body.appendChild(modal);
      const fn = vi.fn();
      shortcutRegistry.register(`${shift ? 'shift+' : ''}mod+${letter}`, fn, opts);
      const e = press(document.body, shift ? letter.toUpperCase() : letter, { code: `Key${letter.toUpperCase()}`, ctrlKey: true, shiftKey: shift });
      expect(fn).not.toHaveBeenCalled();
      expect(e.defaultPrevented).toBe(false);
    };
    // The concrete case: Ctrl+R over a dialog.
    run('r', false);
    fc.assert(fc.property(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'.split('')), fc.boolean(), run));
  });
});

describe('shortcut registry props (354cf684: F-MULTIVIEW-KEYS, a newer playback key beat the wall)', () => {
  it('the highest priority entry for a combo wins, wherever it was registered among the others', () => {
    const run = (letter: string, others: number, at: number) => {
      shortcutRegistry.reset();
      const calls: string[] = [];
      const slot = at % (others + 1);
      for (let i = 0; i <= others; i++) {
        if (i === slot) shortcutRegistry.register(letter, () => calls.push('page'), { ...opts, priority: 1 });
        else shortcutRegistry.register(letter, () => calls.push(`other-${i}`), opts);
      }
      press(document.body, letter, { code: `Key${letter.toUpperCase()}` });
      expect(calls).toEqual(['page']);
    };
    // The concrete case: the wall's L registered first, playback's L after it.
    run('l', 1, 0);
    fc.assert(fc.property(fc.constantFrom('f', 'm', 'l', 'k', 'x'), fc.integer({ min: 1, max: 5 }), fc.nat(10), run));
  });
});
