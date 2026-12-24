/**
 * Home's first-run welcome: the Sources page's box right under the lead, one privacy line (the
 * box's own), and the shell's import toasts held back while the Add source dialog reports the
 * import itself.
 */

import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { Outlet } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '@/i18n';
import { queryClient, rpcKey } from '@/api/query';
import type { AppEvent, ImportProgressEvent } from '@/api/types';
import type { AddSourceInitial } from '@/features/sources/components/AddSourceDialog';
import { useToastStore } from '@/ui';

import { makeSource, renderRoutes, rpcMock } from '../../test/harness';

const bus = vi.hoisted(() => ({
  any: new Set<(e: AppEvent) => void>(),
  typed: new Map<string, Set<(p: unknown) => void>>(),
}));

vi.mock('@/api/transport', async (orig) => ({
  ...(await orig<typeof import('@/api/transport')>()),
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
}));
vi.mock('@/api/events', () => ({
  onAppEvent: (type: string, h: (p: unknown) => void) => {
    const set = bus.typed.get(type) ?? new Set();
    bus.typed.set(type, set);
    set.add(h);
    return () => set.delete(h);
  },
  onAnyAppEvent: (h: (e: AppEvent) => void) => {
    bus.any.add(h);
    return () => bus.any.delete(h);
  },
  onConnectionState: (h: (s: string) => void) => {
    h('open');
    return () => undefined;
  },
}));
// The dialog itself (forms, import progress) is the sources feature's; a stand-in that can close
// and keeps what it was asked to open with.
const asked = vi.hoisted(() => ({ initial: undefined as AddSourceInitial | undefined }));
vi.mock('@/features/sources/components/AddSourceDialog', () => ({
  AddSourceDialog: ({ open, onClose, initial }: { open: boolean; onClose: () => void; initial?: AddSourceInitial }) =>
    ((asked.initial = initial), open) ? (
      <div role="dialog" aria-label="Add a source">
        <button type="button" onClick={onClose}>
          Close dialog
        </button>
      </div>
    ) : null,
}));

const { IMPORT_TOAST_HOLD_GRACE_MS, useShellEvents } = await import('../../effects');
const { Welcome } = await import('../Welcome');

function progress(p: ImportProgressEvent): void {
  act(() => {
    for (const h of bus.any) h({ type: 'import.progress', payload: p } as AppEvent);
    for (const h of bus.typed.get('import.progress') ?? []) h(p);
  });
}
const importToast = () => useToastStore.getState().toasts.find((t) => t.id === 'import-s1');

function EventsLayout() {
  useShellEvents();
  return <Outlet />;
}

beforeEach(() => {
  rpcMock.reset();
  useToastStore.getState().clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Home welcome', () => {
  it('says once where the logins stay: the line of the box, with no second privacy sentence under it', async () => {
    renderRoutes([{ path: '/', element: <Welcome /> }], '/');
    await screen.findByTestId('dashboard-welcome');
    expect(screen.getAllByText(/only sent to your provider/)).toHaveLength(1);
    expect(screen.queryByText(/stay on your Tsrust server|stay on this computer/)).toBeNull();
  });

  it('puts the way in right under the lead: the box, then the backup, then what the app does in three lines', async () => {
    renderRoutes([{ path: '/', element: <Welcome /> }], '/');
    const page = await screen.findByTestId('dashboard-welcome');
    const box = within(page).getByRole('form', { name: 'Add your first source' });
    const lead = within(page).getByText(/with a full TV guide/);
    const backup = within(page).getByRole('link', { name: 'Import a backup' });
    const points = within(page).getByRole('list');
    expect(lead.nextElementSibling).toBe(box);
    for (const [first, next] of [[box, backup], [backup, points]] as const) {
      expect(first.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(within(points).getAllByRole('listitem')).toHaveLength(3);
    // The picture is drawn on the spot: a first start asks nobody for one.
    expect(page.querySelectorAll('img, image')).toHaveLength(0);
  });

  it('holds the shell import toasts while its add dialog is open: no progress over it, no second success', async () => {
    renderRoutes([{ path: '/dashboard', element: <EventsLayout />, children: [{ index: true, element: <Welcome /> }] }], '/dashboard');
    queryClient.setQueryData(rpcKey('sources.list'), [makeSource('s1', { name: 'Night Portal', kind: 'm3u' })]);
    fireEvent.click(await screen.findByRole('button', { name: 'Enter the details myself' }));
    const close = await screen.findByRole('button', { name: 'Close dialog' });
    progress({ sourceId: 's1', phase: 'parsing', done: 50, total: 200 });
    progress({ sourceId: 's1', phase: 'done', done: 200 });
    expect(useToastStore.getState().toasts).toHaveLength(0);

    // Closed (Close, keep importing): after the grace the shell reports the import again.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(close);
    act(() => vi.advanceTimersByTime(IMPORT_TOAST_HOLD_GRACE_MS));
    progress({ sourceId: 's1', phase: 'parsing', done: 60, total: 200 });
    expect(importToast()?.title).toBe('Importing Night Portal');
  });

  it('adds what was pasted from right here: the dialog opens on the import, the address bar knows nothing', async () => {
    const onAddingChange = vi.fn();
    const { router } = renderRoutes([{ path: '/', element: <Welcome onAddingChange={onAddingChange} /> }], '/');
    const field = await screen.findByRole('textbox', { name: 'What your provider sent you' });
    fireEvent.change(field, { target: { value: 'Server: http://line.example.com:8080\nUsername: amber77\nPassword: s3cret-pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add source' }));
    await screen.findByRole('dialog', { name: 'Add a source' });
    expect(asked.initial).toMatchObject({ start: true, draft: { kind: 'xtream', xtream: { serverUrl: 'http://line.example.com:8080', username: 'amber77' } } });
    // Home keeps the welcome up behind the dialog, with the text, until the source is there.
    expect(onAddingChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(onAddingChange).toHaveBeenLastCalledWith(false);
    expect((field as HTMLTextAreaElement).value).toContain('amber77');
    expect(router.state.location.pathname + router.state.location.search).toBe('/');
  });
});
