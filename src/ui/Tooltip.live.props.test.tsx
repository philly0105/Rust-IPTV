/**
 * A tooltip the pointer brought up closes on Escape wherever focus is, and claims that press, so the
 * page's Escape-back or a dialog under it waits for the next one (WCAG 1.4.13). It closed only with
 * focus on its own trigger, so on a VOD page the tooltip stayed up and Escape went Back instead.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/api/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/transport')>()),
  rpc: async () => undefined,
  rpcRaw: async () => undefined,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

const { Tooltip } = await import('./Tooltip');

vi.setConfig({ testTimeout: 60_000 });
afterEach(cleanup);

describe('hover tooltip and Escape (property)', () => {
  it('closes on the first Escape wherever focus is, and leaves the next press to the page', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('body', 'field', 'other button'),
        fc.stringMatching(/^[A-Z][a-z]{2,10}( [a-z]{2,8}){0,3}$/),
        fc.integer({ min: 0, max: 40 }),
        async (focus, content, delay) => {
          cleanup();
          // What useEscapeBack does: go Back on an Escape nothing else claimed.
          let back = 0;
          const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !e.defaultPrevented) back++;
          };
          document.addEventListener('keydown', onKey);
          try {
            render(
              <div>
                <input aria-label="Name" />
                <button type="button">Other</button>
                <Tooltip content={content} delay={delay}>
                  <button type="button">Trigger</button>
                </Tooltip>
              </div>,
            );
            const target = focus === 'body' ? document.body : focus === 'field' ? screen.getByRole('textbox', { name: 'Name' }) : screen.getByRole('button', { name: 'Other' });
            act(() => (target === document.body ? (document.activeElement as HTMLElement | null)?.blur() : target.focus()));
            fireEvent.mouseEnter(screen.getByRole('button', { name: 'Trigger' }));
            await act(() => new Promise((r) => setTimeout(r, delay + 20)));
            expect(screen.getByRole('tooltip').textContent).toContain(content);
            const label = `focus on ${focus}, delay ${delay}`;
            fireEvent.keyDown(target, { key: 'Escape' });
            expect(screen.queryByRole('tooltip'), label).toBeNull();
            expect(back, `${label}: the first press went on to the page`).toBe(0);
            fireEvent.keyDown(target, { key: 'Escape' });
            expect(back, label).toBe(1);
          } finally {
            document.removeEventListener('keydown', onKey);
          }
        },
      ),
      { numRuns: 20, examples: [['body', 'Save to My List', 0]] },
    );
  });
});
