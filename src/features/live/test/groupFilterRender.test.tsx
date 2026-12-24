/**
 * Typing into the field of Live TV's Groups panel on a 20,000-group playlist (the bench's names):
 * prints how long each keystroke's render of the panel takes (React Profiler) and how many times it
 * renders, with and without a region picked. Checks that the panel lists what the filter keeps.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/api/query';
import type { Category } from '@/api/types';
import { stripCountryPrefix } from '@/lib/channelName';

import { foldForFilter } from '../lib/groupFilter';
import { groupRegion, groupRegions } from '../lib/groupRegion';
import { GroupsPanel } from '../page/GroupsPanel';
import { groupNames } from './groupNames';
import { i18n, installDomStubs, settings } from './harness';

vi.mock('@/api/transport', () => ({
  rpc: async (cmd: string) => (cmd === 'settings.get' ? settings() : null),
  rpcRaw: async () => null,
  isDesktop: false,
  RpcError: class RpcError extends Error {},
  proxiedUrl: (s: { url: string }) => s.url,
}));
vi.mock('@/api/events', () => ({ onAppEvent: () => () => undefined, onAnyAppEvent: () => () => undefined }));

const GROUPS = 20_000;
const categories: Category[] = groupNames(GROUPS).map((name, i) => ({
  id: `g${i}`,
  sourceId: 'src1',
  contentType: 'live',
  name,
  hidden: false,
  itemCount: 10,
  position: i,
}));

const regions = groupRegions(categories.map((c) => c.name));
const anchor = { current: document.body };
const no = () => false;
const nothing = () => undefined;

const log = (line: string) => console.log(`[group filter render] ${line}`);

beforeAll(() => installDomStubs());
beforeEach(() => {
  localStorage.clear();
  queryClient.clear();
});
afterEach(cleanup);

function mount(region: string | null, onRender: (ms: number) => void) {
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <Profiler id="groups" onRender={(_id, _phase, actual) => onRender(actual)}>
            <GroupsPanel
              open
              onClose={nothing}
              anchor={anchor}
              id="groups"
              sourceId="src1"
              radio={false}
              groups={categories}
              error={null}
              onRetry={nothing}
              activeId={undefined}
              hrefFor={(id) => `/s/src1/live${id ? `/${id}` : ''}`}
              isHidden={no}
              onShow={nothing}
              isLocked={no}
              onMenu={nothing}
              onManage={nothing}
              regions={regions}
              region={region}
              onRegion={nothing}
              onSearchChannels={nothing}
              onMakeRoom={() => false}
            />
          </Profiler>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

const KEYS = ['s', 'sp', 'spo', 'spor', ''];
const ROUNDS = 6;

/** Types KEYS into the filter ROUNDS times; the first round warms up, the rest are measured. */
async function typeFilter(region: string | null) {
  const renders: number[] = [];
  mount(region, (ms) => renders.push(ms));
  const field = await screen.findByRole('searchbox', { name: 'Filter groups' });
  const panel: number[] = [];
  const wall: number[] = [];
  let most = 0;
  for (let round = 0; round < ROUNDS; round++) {
    for (const text of KEYS) {
      renders.length = 0;
      const t = performance.now();
      await act(async () => {
        fireEvent.change(field, { target: { value: text } });
      });
      if (round === 0) continue;
      wall.push(performance.now() - t);
      panel.push(renders.reduce((a, b) => a + b, 0));
      most = Math.max(most, renders.length);
    }
    if (round === 0) {
      fireEvent.change(field, { target: { value: 'spor' } });
      const expected = categories.filter((c) => (!region || groupRegion(c.name) === region) && foldForFilter(c.name).includes('spor'));
      const first = document.querySelector<HTMLElement>('[data-group-row]');
      expect(first?.textContent).toContain(stripCountryPrefix(expected[0]!.name));
      fireEvent.change(field, { target: { value: '' } });
    }
  }
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;
  log(
    `${region ? `region ${region}` : 'no region'}, ${GROUPS.toLocaleString('en')} groups, ${panel.length} keystrokes: ` +
      `median ${median(panel).toFixed(2)} ms rendering the panel (max ${Math.max(...panel).toFixed(2)}), ` +
      `median ${median(wall).toFixed(2)} ms wall, at most ${most} render(s) per keystroke`,
  );
}

describe(`the group filter on ${GROUPS.toLocaleString('en')} groups`, () => {
  it('filters without a region', async () => {
    await typeFilter(null);
  });

  it('filters with a region picked', async () => {
    await typeFilter('US');
  });
});
