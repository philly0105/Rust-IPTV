import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';

import { Tooltip, useTooltip } from './Tooltip';

afterEach(() => {
  cleanup();
});

/** How the tooltip came up: keyboard focus (a focus ring) or the pointer resting on the control. */
type Shown = 'keyboard' | 'hover';

describe('Tooltip props (84ab291a: a tooltip on a keyboard-focused control swallowed Escape)', () => {
  it('Escape always hides the tooltip; it goes on to the page exactly when the tooltip followed keyboard focus', async () => {
    const run = async (steps: Shown[]) => {
      cleanup();
      const onAncestor = vi.fn();
      render(
        <div
          onKeyDown={(e) => {
            if (e.key === 'Escape') onAncestor();
          }}
        >
          <Tooltip content="Close" delay={0}>
            <button type="button">x</button>
          </Tooltip>
        </div>,
      );
      const btn = screen.getByRole('button', { name: 'x' });
      // jsdom guesses :focus-visible from earlier events: pin it to the way the tooltip came up.
      let visible = false;
      const real = btn.matches.bind(btn);
      vi.spyOn(btn, 'matches').mockImplementation((sel: string) => (sel === ':focus-visible' ? visible && document.activeElement === btn : real(sel)));
      let reached = 0;
      for (const how of steps) {
        if (how === 'keyboard') {
          visible = true;
          if (document.activeElement === btn) act(() => btn.blur());
          act(() => btn.focus());
        } else {
          visible = false;
          if (document.activeElement === btn) act(() => btn.blur());
          fireEvent.mouseEnter(btn);
          await act(() => new Promise((r) => setTimeout(r, 5)));
        }
        expect(screen.getByRole('tooltip').textContent).toBe('Close');
        fireEvent.keyDown(btn, { key: 'Escape' });
        if (how === 'keyboard') reached++;
        expect(screen.queryByRole('tooltip')).toBeNull();
        expect(onAncestor, how).toHaveBeenCalledTimes(reached);
        if (how === 'hover') fireEvent.mouseLeave(btn);
      }
    };
    // The concrete case: a dialog's X reached by Tab, whose tooltip says Esc.
    await run(['keyboard']);
    await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom<Shown>('keyboard', 'hover'), { minLength: 1, maxLength: 5 }), run), { numRuns: 30 });
  });
});

describe('Tooltip props (84ab291a: a shown tooltip with JSX content re-rendered without end)', () => {
  it('a tooltip whose content is new JSX on every render stays up through any number of re-renders', () => {
    const run = (labels: string[]) => {
      cleanup();
      let bump: (s: string) => void = () => undefined;
      // As Segmented and IconButton do: the hook in the component that builds the content, so the
      // content is a new element on each of its renders.
      function Host() {
        const [label, setLabel] = useState(labels[0]!);
        bump = setLabel;
        const { triggerProps, tooltip } = useTooltip({ content: <span>{label}</span> });
        return (
          <>
            <button type="button" {...triggerProps}>
              go
            </button>
            {tooltip}
          </>
        );
      }
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        render(<Host />);
        const btn = screen.getByRole('button', { name: 'go' });
        // Shown by keyboard focus (focus shows a tooltip only with a focus ring).
        const real = btn.matches.bind(btn);
        vi.spyOn(btn, 'matches').mockImplementation((sel: string) => (sel === ':focus-visible' ? document.activeElement === btn : real(sel)));
        act(() => btn.focus());
        for (const l of labels) {
          act(() => bump(l));
          expect(screen.getByRole('tooltip').textContent).toBe(l);
        }
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    };
    // The concrete case: one focus, the tooltip's JSX content drawn once.
    run(['Rename']);
    fc.assert(fc.property(fc.array(fc.string({ minLength: 1, maxLength: 8 }).filter((s) => s.trim() === s && s !== ''), { minLength: 1, maxLength: 5 }), run), { numRuns: 30 });
  });
});

describe('Tooltip on a control that a press opened under the pointer', () => {
  const at = (x: number, y: number) => ({ clientX: x, clientY: y });
  const wait = () => act(() => new Promise((r) => setTimeout(r, 5)));

  /**
   * Presses at 111.4,327.5 (a mouse event there says 111,327), then opens a layer whose button has a
   * tooltip, and tells what Escape reached.
   */
  const open = async () => {
    const onLayer = vi.fn();
    const down = new MouseEvent('pointerdown', { bubbles: true });
    Object.defineProperties(down, { clientX: { value: 111.4 }, clientY: { value: 327.5 } });
    fireEvent(document.body, down);
    await wait();
    render(
      <div onKeyDown={(e) => e.key === 'Escape' && onLayer()}>
        <Tooltip content="Add to favorites" delay={0}>
          <button type="button">Favorite</button>
        </Tooltip>
      </div>,
    );
    return { btn: screen.getByRole('button', { name: 'Favorite' }), onLayer };
  };

  it('stays away while the pointer rests, so the first Escape goes to the layer', async () => {
    const { btn, onLayer } = await open();
    fireEvent.mouseEnter(btn, at(111, 327));
    await wait();
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.keyDown(btn, { key: 'Escape' });
    expect(onLayer).toHaveBeenCalledTimes(1);
  });

  it('shows once the pointer moves on it, and not after the pointer has left', async () => {
    const { btn } = await open();
    fireEvent.mouseEnter(btn, at(111, 327));
    fireEvent.mouseMove(btn, at(111, 327));
    await wait();
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.mouseMove(btn, at(113, 327));
    await wait();
    expect(screen.getByRole('tooltip').textContent).toBe('Add to favorites');
    fireEvent.keyDown(btn, { key: 'Escape' });
    fireEvent.mouseLeave(btn);
    fireEvent.mouseMove(btn, at(115, 327));
    await wait();
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('shows at once when the pointer came to it from elsewhere', async () => {
    const { btn } = await open();
    fireEvent.mouseEnter(btn, at(140, 340));
    await wait();
    expect(screen.getByRole('tooltip').textContent).toBe('Add to favorites');
  });
});
