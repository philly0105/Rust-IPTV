/**
 * The scope picker's "All channels" (value `''`) is an option like any other from the keyboard: it is
 * highlighted when current, the arrows stop on it, and Enter picks it as `''`. cmdk never highlights
 * an empty item value, so the arrows skipped it and Enter picked nothing while it was current.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/api/transport', () => ({
  rpc: async () => undefined,
  rpcRaw: async () => undefined,
  isDesktop: false,
  RpcError: class RpcError extends Error {},
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

const { i18n, installDomStubs } = await import('../test/harness');
const { preloadScopePickerList, ScopePicker } = await import('./ScopePicker');

vi.setConfig({ testTimeout: 20_000 });
// The popover's list is its own chunk; with it in, the picker opens it at once.
beforeAll(async () => {
  installDomStubs();
  await preloadScopePickerList();
});
afterEach(cleanup);

describe('scope picker from the keyboard (property)', () => {
  it('moves through every option, All channels included, and Enter picks the one reached', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 14 }).chain((groups) => fc.tuple(fc.constant(groups), fc.integer({ min: 0, max: groups }))),
        fc.array(fc.constantFrom('ArrowDown', 'ArrowUp'), { maxLength: 12 }),
        ([groups, start], keys) => {
          cleanup();
          const values = ['', ...Array.from({ length: groups }, (_, i) => `g${i}`)];
          const sections = [
            { id: 'all', options: [{ value: '', label: 'All channels' }] },
            { id: 'groups', heading: 'Groups', options: values.slice(1).map((v, i) => ({ value: v, label: `G${i} news`, count: i })) },
          ];
          const onChange = vi.fn();
          render(
            <I18nextProvider i18n={i18n}>
              <ScopePicker label="Group" value={values[start]!} sections={sections} onChange={onChange} />
            </I18nextProvider>,
          );
          const trigger = screen.getByRole('combobox', { name: 'Group' });
          fireEvent.keyDown(trigger, { key: 'Enter' });
          const field = document.activeElement as HTMLElement;
          // The list loops at both ends.
          let at = start;
          for (const key of keys) {
            fireEvent.keyDown(field, { key });
            at = (at + (key === 'ArrowDown' ? 1 : -1) + values.length) % values.length;
          }
          const label = `${groups} groups, from ${JSON.stringify(values[start])}, ${keys.join(' ') || 'no keys'}`;
          const names = ['All channels', ...values.slice(1).map((_, i) => `G${i} news`)];
          const highlighted = screen.getAllByRole('option').filter((o) => o.getAttribute('aria-selected') === 'true');
          expect(
            highlighted.map((o) => o.textContent),
            label,
          ).toEqual([expect.stringMatching(new RegExp(`^${names[at]}(\\d+)?$`))]);
          fireEvent.keyDown(field, { key: 'Enter' });
          // Enter picks and closes; picking the current choice again changes nothing.
          expect(trigger.getAttribute('aria-expanded'), label).toBe('false');
          expect(onChange.mock.calls, label).toEqual(at === start ? [] : [[values[at]]]);
        },
      ),
      { numRuns: 30, examples: [[[12, 0], []], [[12, 3], ['ArrowUp', 'ArrowUp', 'ArrowUp']]] },
    );
  });
});
