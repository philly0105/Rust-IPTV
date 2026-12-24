/**
 * UI audit 2026-11-16, Live list lane: the Manage dialog's region filter and the quality button. The
 * list's lines are in liveLines.test.tsx.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import type { Category } from '@/api/types';

import { ManageCategoriesDialog } from '../components/ManageCategoriesDialog';
import { QualityFilterButton } from '../components/QualityFilterButton';
import { i18n, installDomStubs, settings } from './harness';

const rpcMock = vi.hoisted(() => {
  const handlers: Record<string, (args: unknown) => unknown> = {};
  return { handlers, call: async (cmd: string, args?: unknown) => handlers[cmd]!(args) };
});
vi.mock('@/api/transport', () => ({
  rpc: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  rpcRaw: (cmd: string, args?: unknown) => rpcMock.call(cmd, args),
  isDesktop: false,
  RpcError: class RpcError extends Error {},
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

beforeAll(() => installDomStubs());
beforeEach(() => {
  rpcMock.handlers['settings.get'] = () => settings();
  queryClient.clear();
  queryClient.setDefaultOptions({ queries: { retry: false, gcTime: 0 } });
});
afterEach(cleanup);

function wrap(node: ReactNode) {
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>{node}</MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

const groups: Category[] = [
  { id: 'g1', name: 'UK| NEWS', itemCount: 3 },
  { id: 'g2', name: 'UK| SPORTS', itemCount: 4 },
  { id: 'g3', name: 'US| NEWS', itemCount: 5 },
  { id: 'g4', name: 'US| SPORTS', itemCount: 6 },
] as Category[];

describe('Manage visible groups (live-10)', () => {
  it('filters by region, and its bulk buttons say they act on the rows shown', async () => {
    rpcMock.handlers['catalog.categories'] = () => groups;
    wrap(<ManageCategoriesDialog open onClose={() => undefined} sourceId="src1" contentType="live" />);
    const region = (await screen.findByTestId('manage-groups-region')) as HTMLSelectElement;
    expect(screen.getByRole('button', { name: 'Show all' })).toBeTruthy();
    await act(async () => {
      fireEvent.change(region, { target: { value: 'US' } });
    });
    expect(screen.getByRole('button', { name: 'Show these' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide these' }));
    expect(screen.getByText('2 of 4 groups visible')).toBeTruthy();
  });
});

describe('the quality filter button (live-09)', () => {
  it('is a quiet icon at rest and names the floor once one is set', () => {
    const { rerender } = wrap(<QualityFilterButton min={null} hideUntagged={false} onChange={() => undefined} />);
    const button = screen.getByTestId('live-quality-filter');
    expect(button.textContent).toBe('Channel quality, Any quality');
    expect(button.hasAttribute('data-on')).toBe(false);
    rerender(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <MemoryRouter>
            <QualityFilterButton min="fhd" hideUntagged={false} onChange={() => undefined} />
          </MemoryRouter>
        </I18nextProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('live-quality-filter').textContent).toContain('1080p+');
    expect(screen.getByTestId('live-quality-filter').hasAttribute('data-on')).toBe(true);
  });
});
